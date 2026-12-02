/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mapStringsDeep } from '@/domain/kernel/config-parsing/map-strings-deep'
import { visibilityOf } from '@/domain/models/app/pages/component-session-visibility-service'
import { withInputsInSchemaOrder } from '@/domain/models/app/pages/template-input-order-service'
import {
  expandTemplateInputs,
  substitutableInputsOf,
} from '@/domain/models/app/pages/template-input-service'
import { logWarningOnce } from '@/infrastructure/logging/logger'
import {
  componentField,
  rewriteComponent,
  synthesizedComponent,
} from '@/presentation/render/resolve/component-rewrite'
import {
  encoderForTemplate,
  startsAsMarkup,
} from '@/presentation/render/resolve/html-template-values'
import {
  fillTagAddresses,
  holdPassedAddresses,
  leadingPlaceholderOf,
} from '@/presentation/render/resolve/record-address-attributes'
import { withPlainTextPin } from '@/presentation/render/resolve/record-substitution'
import {
  substituteActiveMarker,
  substituteVariableValues,
  substituteChildrenVariables,
  substituteOptionValues,
  substitutePropsVariables,
} from '../i18n/variable-substitution'
import type { Components } from '@/domain/models/app/components'
import type { Component } from '@/domain/models/app/pages/components'

/**
 * Template keys this resolver builds explicitly below. Everything else the
 * template declares is carried through with its text substituted.
 *
 * `name` is template-only metadata (it becomes the returned `name`, never a
 * component field), as are `render` and `inputs`, which say how the template
 * is placed and travel on the expansion marker instead; the other four are
 * re-derived with variable substitution.
 */
const EXPLICITLY_RESOLVED_KEYS: ReadonlySet<string> = new Set([
  'name',
  'render',
  'inputs',
  'type',
  'element',
  'props',
  'children',
  'content',
])

/**
 * Resolves a component reference to a Component with optional variable substitution
 *
 * Pure function that finds a component template by name, converts it to a Component,
 * and applies variable substitution if vars are provided.
 *
 * @param componentName - Name of the component template to resolve
 * @param components - Array of available component templates
 * @param vars - Optional variables for substitution
 * @returns Resolved component and name, or undefined if not found
 *
 * @example
 * ```typescript
 * const components = [
 *   { name: 'hero', type: 'section', content: '$title' }
 * ]
 * const resolved = resolveComponent('hero', components, { title: 'Welcome' })
 * // { component: { type: 'section', content: 'Welcome' }, name: 'hero' }
 * ```
 */
export function resolveComponent(
  componentName: string,
  components?: Components,
  vars?: Record<string, unknown>
): { readonly component: Component; readonly name: string } | undefined {
  const template = components?.find((b) => b.name === componentName)
  if (!template) {
    // A placement naming no template is refused at boot
    // (`component-reference-validation.ts`); one reaching here comes from a
    // tree that validation did not walk, such as a documented app's specimen.
    logWarningOnce(`Component not found: ${componentName}`)
    return undefined
  }

  const inputs = substitutableInputsOf(template)
  if (inputs !== undefined) {
    return { component: resolveWithInputs(template, inputs, vars), name: template.name }
  }

  // Cast template.children to Component children type for type compatibility
  const templateChildren = template.children as ReadonlyArray<Component | string> | undefined

  // A component template is the FULL component union plus `name`, so its
  // type-specific fields live at the TOP level beside `props`: a
  // `navigation-menu` template carries `navItems`, a `dropdown-menu` carries
  // `menuItems`/`triggerLabel`, a `table` carries its columns. Building
  // the resolved component from a fixed five-key list silently dropped every
  // one of them, so `{ component: 'main-nav' }` rendered an EMPTY menu while
  // the identical inline component rendered its links — the reference lost the
  // data, not the schema. Carry the rest of the template through.
  //
  // Every string of those options takes the placement's variables, at any
  // depth (`substituteOptionValues`, the walk a template declaring inputs goes
  // through), so a `filename: $file` or a `columns[].label: $label` fills like
  // `props` and `content` do. `guidance` is the template's own note: as written.
  const passthroughFields = Object.fromEntries(
    Object.entries(template as Record<string, unknown>).filter(
      ([key]) => !EXPLICITLY_RESOLVED_KEYS.has(key)
    )
  )
  const options = Object.fromEntries(
    Object.entries(passthroughFields).filter(([key]) => key !== 'guidance')
  )

  // The template instantiated for this placement: decoded at boot as a template,
  // so the copy is a component of the template's own type.
  const component = synthesizedComponent({
    ...passthroughFields,
    ...substituteOptionValues(options, vars),
    // The current-item marker compares the placement's vars, so it takes them.
    ...substituteActiveMarker(template, vars),
    type: template.type,
    ...('element' in template && template.element !== undefined
      ? { element: template.element }
      : {}),
    props: substitutePropsVariables(template.props, vars),
    children: substituteChildrenVariables(templateChildren, vars),
    content:
      typeof template.content === 'string'
        ? (substituteVariableValues(template.content, vars) as string)
        : template.content,
  })

  return { component, name: template.name }
}

/** What the renderer does with a reference the page pipeline never expanded. */
export type UnexpandedReferenceResolution =
  | { readonly kind: 'missing' }
  | { readonly kind: 'withheld' }
  | { readonly kind: 'drawn'; readonly component: Component; readonly name: string }

/**
 * A reference resolved at DRAW time: one the page pipeline did not expand at
 * the front (`component-reference-expansion.ts`), so none of the page passes
 * that follow the expansion ever saw the template it names. The renderer takes
 * the two decisions those passes would have taken, from the template alone:
 *
 *  - a template any node of which carries a `visibility` block (its root, a
 *    child at any depth, a slot, a breakpoint) is drawn for nobody. The gates
 *    are judged on the expanded tree, before the draw; a gated node reaching
 *    here was judged by none of them, and drawing it would serve it to every
 *    reader;
 *  - the placement's values reach every `content` the substitution fills, at
 *    any depth, as the page passes would put them there: HTML-escaped into a
 *    template written as HTML, verbatim into one written as text, with the
 *    content pinned to text when the result would otherwise read as markup
 *    (`html-template-values.ts`). By draw time a value may have been filled
 *    from a record, and the author's template is the only thing that still
 *    tells markup from data;
 *  - an address the template opens on one of those values (`href: $link`, in
 *    its options or its `props`, at any depth) is held to the address check
 *    (`holdPassedAddresses`), as an address a record begins is: a value a
 *    record filled would otherwise open any scheme it holds.
 */
export function resolveUnexpandedReference(
  componentName: string,
  components?: Components,
  vars?: Record<string, unknown>
): UnexpandedReferenceResolution {
  const template = components?.find((b) => b.name === componentName)
  if (template !== undefined && carriesGate(template)) return { kind: 'withheld' }
  const resolved = resolveComponent(componentName, components, vars)
  if (resolved === undefined || template === undefined) return { kind: 'missing' }
  return {
    kind: 'drawn',
    name: resolved.name,
    component: withAddressesAsAuthored(
      template,
      withContentAsAuthored(template, resolved.component, vars),
      vars
    ),
  }
}

/** {@link resolveUnexpandedReference}'s address rule, over the whole resolved tree. */
function withAddressesAsAuthored(
  template: Components[number],
  component: Component,
  vars: Record<string, unknown> | undefined
): Component {
  if (vars === undefined) return component
  return holdPassedAddresses(template, component, new Set(Object.keys(vars))) as Component
}

/**
 * Whether `value` holds a `visibility` block anywhere: on any object at any
 * depth, in either position {@link visibilityOf} reads. Key-agnostic on
 * purpose, so a slot, a breakpoint or a card template is never a place a gate
 * can sit unseen.
 */
function carriesGate(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(carriesGate)
  if (typeof value !== 'object' || value === null) return false
  return visibilityOf(value) !== undefined || Object.values(value).some(carriesGate)
}

/**
 * The resolved component with its `content` filled by the author's template's
 * rule (see {@link resolveUnexpandedReference}), and each of its `children`
 * the same way against the authored child at the same position (the
 * substitution maps a list in order). A template declaring `inputs` fills its
 * own `content` (`template-input-service`), its children's too, and is only pinned.
 */
function withContentAsAuthored(
  template: Components[number],
  component: Component,
  vars: Record<string, unknown> | undefined,
  filledByInputs: boolean = substitutableInputsOf(template) !== undefined
): Component {
  if (vars === undefined) return component
  const own = withOwnContentAsAuthored(template, component, vars, filledByInputs)
  const authoredChildren = (template as { readonly children?: unknown }).children
  const { children } = own
  if (!Array.isArray(authoredChildren) || !Array.isArray(children)) return own
  const walked = children.map((child, index) => {
    const authored: unknown = authoredChildren[index]
    return typeof child === 'object' && child !== null && typeof authored === 'object'
      ? withContentAsAuthored(
          authored as Components[number],
          child as Component,
          vars,
          filledByInputs
        )
      : child
  })
  return walked.every((child, index) => child === children[index])
    ? own
    : rewriteComponent(own, { children: walked })
}

/** {@link withContentAsAuthored} for one node's own `content`. */
function withOwnContentAsAuthored(
  template: Components[number],
  component: Component,
  vars: Record<string, unknown>,
  filledByInputs: boolean
): Component {
  const authored = (template as { readonly content?: unknown }).content
  if (typeof authored !== 'string') return component
  const encode = encoderForTemplate(authored)
  if (encode !== undefined && !filledByInputs) {
    return rewriteComponent(component, { content: fillPassedValues(authored, vars, encode) })
  }
  return encode === undefined && startsAsMarkup(componentField(component, 'content'))
    ? rewriteComponent(component, { props: withPlainTextPin(component.props, true) })
    : component
}

/**
 * An HTML template's `content` filled from a placement's values as the page
 * passes fill one (`fillTagAddresses`): each value encoded for where it lands,
 * an address a value begins (`href="$link"`) held to the address check.
 */
function fillPassedValues(
  authored: string,
  vars: Record<string, unknown>,
  encode: (value: string) => string
): string {
  const fill = (text: string, encodeValue?: (value: string) => string): string =>
    String(
      substituteVariableValues(
        text,
        encodeValue === undefined
          ? vars
          : Object.fromEntries(
              // At any depth: a path into a passed object (`$site.url`) writes
              // the string it reaches, encoded for its place like any other.
              Object.entries(vars).map(([name, value]) => [
                name,
                mapStringsDeep(value, encodeValue),
              ])
            )
      )
    )
  const passed = (name: string): boolean => Object.hasOwn(vars, name)
  return fillTagAddresses(authored, { fill, held: passed, lead: leadingPlaceholderOf }, encode)
}

/**
 * Each placement's expansion, by template and by the placement's own values.
 * Both are the decoded config's objects, the same on every render, so a page's
 * placements are expanded (and their values decoded) once, not on every request.
 */
const expansions = new WeakMap<object, WeakMap<object, Component>>()

/**
 * A template that declares `inputs`: ONE pass over every field, for the
 * declared names only (see `template-input-service`). The text between them
 * keeps the substitution every template has, with the placement's undeclared
 * values, so an undeclared `$token` reads as it always did, and nothing a value
 * inserts is read a second time. Each value passed whole is then put in the
 * order the page schema writes its keys (`template-input-order-service`), so
 * the placement draws exactly what the same tree written inline draws.
 */
function resolveWithInputs(
  template: Components[number],
  inputs: NonNullable<ReturnType<typeof substitutableInputsOf>>,
  vars: Record<string, unknown> | undefined
): Component {
  const cached = vars === undefined ? undefined : expansions.get(template)?.get(vars)
  if (cached !== undefined) return cached
  const undeclared = Object.fromEntries(
    Object.entries(vars ?? {}).filter(([name]) => !inputs.has(name))
  )
  const { node, drawn } = expandTemplateInputs(
    template as Record<string, unknown>,
    inputs,
    vars,
    (text) => substituteVariableValues(text, undeclared) as string
  )
  const component = synthesizedComponent(
    Object.fromEntries(
      Object.entries(withInputsInSchemaOrder(node, drawn)).filter(
        ([key]) => key !== 'name' && key !== 'render' && key !== 'inputs'
      )
    )
  )
  if (vars !== undefined) {
    const byVars = expansions.get(template) ?? new WeakMap<object, Component>()
    byVars.set(vars, component)
    expansions.set(template, byVars)
  }
  return component
}
