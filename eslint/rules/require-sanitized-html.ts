/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/require-sanitized-html`
 *
 * Standing rule S2: markup handed to `dangerouslySetInnerHTML` is either fixed
 * in source or produced by the canonical sanitizer.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * `dangerouslySetInnerHTML` is the one React door that turns a string into
 * live DOM. Whatever reaches it from a record, a config value or a request is
 * stored XSS unless it went through `sanitizeRichTextHTML`
 * (`@/domain/kernel/sanitize/html-sanitization`). Many current sites pass
 * markup the SERVER rendered (an island re-mounting its own SSR output), and
 * that may well be safe — but the safety lives in a comment, and nothing
 * notices the day a record value is threaded into the same variable.
 *
 * WHAT IS ACCEPTED as the `__html` value
 * --------------------------------------
 *   - a string literal, or a template literal with no interpolation;
 *   - a call to `sanitizeRichTextHTML(…)` or `serializeJsonForScript(…)`
 *     (the two `kernel/sanitize/` producers whose output is safe in HTML);
 *   - an identifier bound by a single same-file `const` to one of the above.
 *
 * Everything else reports — including a value a reviewer KNOWS is server
 * markup. Those sites are frozen in `eslint-suppressions.json` and drained
 * one judgement at a time (route them through the sanitizer, or restructure
 * so the island never receives markup as a string). A NEW site fails on the
 * commit that adds it.
 *
 * Both spellings are read: the JSX attribute
 * `dangerouslySetInnerHTML={{ __html: x }}` and the props-object property
 * `{ dangerouslySetInnerHTML: { __html: x } }` passed to `createElement`.
 *
 * THE TWO MARKUP COMPONENTS — `{ recognizeMarkupComponents: true }`, OFF today
 * --------------------------------------------------------------------------
 * Most suppressions of this rule fall in two classes: markup produced by `renderToStaticMarkup(…)` (14) and an
 * engine-authored script or string CONSTANT (14 with the hoisted literals).
 * Two components would replace them, and this rule already recognises them, so the
 * change that adds them only has to create them:
 *
 *   <StaticMarkup html={renderToStaticMarkup(x)} />   html: a `renderToStaticMarkup`
 *                                                      call imported from
 *                                                      `react-dom/server`, inline or
 *                                                      through a same-file `const`
 *   <InlineScript source={RUNTIME_SCRIPT} />          source: a literal, a same-file
 *                                                      `const` bound to one, or an
 *                                                      IMPORTED SCREAMING_CASE constant
 *
 * Recognition is by ELEMENT NAME and IMPORT SOURCE together — a local component
 * that happens to be called `StaticMarkup` proves nothing — and the prop's
 * provenance is then checked at the call site, which is where the proof lives.
 * Inside each component's own file (`MARKUP_COMPONENTS[].file`), `__html` may be
 * the component's prop, since every caller was checked. Both files are planned
 * in `PLANNED_FILES` (`eslint/layout-policy.ts`).
 *
 * The option defaults to OFF. The `bun run lint:proposals` census runs the rule
 * with it ON. `eslint/security.config.ts` is where it is set.
 */

import { findVariable, resolveInitializer } from './no-unguarded-navigation'
import type { Rule, Scope } from 'eslint'

type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** One trusted markup component: where it lives, how it is imported, which prop it renders. */
export interface MarkupComponent {
  readonly name: string
  /** Repo-relative path of the defining file. */
  readonly file: string
  /** The import specifier a caller names it by. */
  readonly module: string
  /** The prop whose value becomes `__html`. */
  readonly prop: string
  /** What the prop must be at a call site. */
  readonly accepts: 'render-to-static-markup' | 'constant'
}

/**
 * The two components, in `presentation/design/` (render AND islands use them).
 * */
export const MARKUP_COMPONENTS: readonly MarkupComponent[] = [
  {
    name: 'StaticMarkup',
    file: 'src/presentation/design/static-markup.tsx',
    module: '@/presentation/design/static-markup',
    prop: 'html',
    accepts: 'render-to-static-markup',
  },
  {
    name: 'InlineScript',
    file: 'src/presentation/design/inline-script.tsx',
    module: '@/presentation/design/inline-script',
    prop: 'source',
    accepts: 'constant',
  },
]

/** Producers whose output is safe to place as HTML. */
export const SAFE_HTML_PRODUCERS: ReadonlySet<string> = new Set([
  'sanitizeRichTextHTML',
  'serializeJsonForScript',
])

const isLiteralMarkup = (node: AnyNode): boolean =>
  (node.type === 'Literal' && typeof node['value'] === 'string') ||
  (node.type === 'TemplateLiteral' &&
    ((node['expressions'] as readonly unknown[] | undefined) ?? []).length === 0)

const isSafeProducerCall = (node: AnyNode): boolean => {
  if (node.type !== 'CallExpression') return false
  const callee = node['callee'] as AnyNode | undefined
  return callee?.type === 'Identifier' && SAFE_HTML_PRODUCERS.has(callee['name'] as string)
}

/** Whether an `__html` value is provably fixed or sanitized. */
export const isSafeMarkup = (
  node: AnyNode | undefined,
  scope: Scope.Scope | null | undefined
): boolean => {
  if (node === undefined) return false
  if (isLiteralMarkup(node) || isSafeProducerCall(node)) return true
  if (node.type === 'Identifier') {
    const init = resolveInitializer(node['name'] as string, scope)
    return init !== undefined && (isLiteralMarkup(init) || isSafeProducerCall(init))
  }
  return false
}

/** The source of the import that binds `name` in `scope`, or `undefined`. */
const importSourceOf = (
  name: string,
  scope: Scope.Scope | null | undefined
): string | undefined => {
  const definition = findVariable(name, scope)?.defs[0]
  if (definition?.type !== 'ImportBinding') return undefined
  const declaration = definition.parent as unknown as AnyNode | undefined
  return (declaration?.['source'] as AnyNode | undefined)?.['value'] as string | undefined
}

/** `renderToStaticMarkup(…)` with the function imported from `react-dom/server`. */
const isStaticRender = (
  node: AnyNode | undefined,
  scope: Scope.Scope | null | undefined
): boolean => {
  if (node?.type !== 'CallExpression') return false
  const callee = node['callee'] as AnyNode
  return (
    callee.type === 'Identifier' &&
    callee['name'] === 'renderToStaticMarkup' &&
    importSourceOf('renderToStaticMarkup', scope) === 'react-dom/server'
  )
}

const SCREAMING = /^[A-Z][A-Z0-9_]*$/

/** Whether a markup component's prop value is the provenance it requires. Exported for tests. */
export const isProvenProp = (
  component: MarkupComponent,
  value: AnyNode | undefined,
  scope: Scope.Scope | null | undefined
): boolean => {
  if (value === undefined) return false
  const bound =
    value.type === 'Identifier' ? resolveInitializer(value['name'] as string, scope) : undefined
  if (component.accepts === 'render-to-static-markup') {
    return isStaticRender(value, scope) || isStaticRender(bound, scope)
  }
  if (isLiteralMarkup(value) || (bound !== undefined && isLiteralMarkup(bound))) return true
  return (
    value.type === 'Identifier' &&
    SCREAMING.test(value['name'] as string) &&
    importSourceOf(value['name'] as string, scope) !== undefined
  )
}

/** Inside a component's own file, `__html` may be that component's prop. */
const isOwnProp = (component: MarkupComponent, value: AnyNode | undefined): boolean =>
  (value?.type === 'Identifier' && value['name'] === component.prop) ||
  (value?.type === 'MemberExpression' &&
    (value['property'] as AnyNode | undefined)?.['name'] === component.prop)

/** The `__html` value inside a `{ __html: … }` object, or `undefined`. */
const htmlValueOf = (object: AnyNode | undefined): AnyNode | undefined => {
  if (object?.type !== 'ObjectExpression') return undefined
  const properties = (object['properties'] as readonly AnyNode[] | undefined) ?? []
  const html = properties.find(
    (property) =>
      property.type === 'Property' &&
      ((property['key'] as AnyNode | undefined)?.['name'] === '__html' ||
        (property['key'] as AnyNode | undefined)?.['value'] === '__html')
  )
  return html?.['value'] as AnyNode | undefined
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'dangerouslySetInnerHTML receives a literal or the output of the canonical sanitizer (S2)',
    },
    schema: [
      {
        type: 'object',
        properties: { recognizeMarkupComponents: { type: 'boolean' } },
        additionalProperties: false,
      },
    ],
    messages: {
      unsanitizedHtml:
        '`dangerouslySetInnerHTML` receives markup that is neither a literal nor the output of `sanitizeRichTextHTML` (`@/domain/kernel/sanitize/html-sanitization`). Sanitize it, or bind a same-file `const` to the sanitizer call (S2).',
      unprovenMarkupProp:
        '`<{{component}} {{prop}}={…}>` renders its `{{prop}}` as HTML, so the value must be {{requirement}} (S2).',
    },
  },
  create(context) {
    const options = (context.options[0] ?? {}) as { readonly recognizeMarkupComponents?: boolean }
    const recognize = options.recognizeMarkupComponents === true
    const filename = context.filename.split('\\').join('/')
    const ownComponent = recognize
      ? MARKUP_COMPONENTS.find((component) => filename.endsWith(component.file))
      : undefined
    const check = (node: Rule.Node, container: AnyNode | undefined): void => {
      // A non-object container (`dangerouslySetInnerHTML={props}`) hides the
      // value entirely, so it is reported like an unsanitized one.
      const value = htmlValueOf(container)
      if (ownComponent !== undefined && isOwnProp(ownComponent, value)) return
      if (!isSafeMarkup(value, context.sourceCode.getScope(node))) {
        context.report({ node, messageId: 'unsanitizedHtml' })
      }
    }
    const checkComponent = (node: Rule.Node): void => {
      const element = node as unknown as AnyNode
      const name = (element['name'] as AnyNode | undefined)?.['name']
      const component = MARKUP_COMPONENTS.find((candidate) => candidate.name === name)
      if (component === undefined) return
      const scope = context.sourceCode.getScope(node)
      if (importSourceOf(component.name, scope) !== component.module) return
      const attribute = ((element['attributes'] as readonly AnyNode[] | undefined) ?? []).find(
        (candidate) =>
          candidate.type === 'JSXAttribute' &&
          (candidate['name'] as AnyNode | undefined)?.['name'] === component.prop
      )
      const container = attribute?.['value'] as AnyNode | undefined
      const value =
        container?.type === 'JSXExpressionContainer'
          ? (container['expression'] as AnyNode)
          : container
      if (isProvenProp(component, value, scope)) return
      context.report({
        node,
        messageId: 'unprovenMarkupProp',
        data: {
          component: component.name,
          prop: component.prop,
          requirement:
            component.accepts === 'render-to-static-markup'
              ? 'a `renderToStaticMarkup(…)` call from `react-dom/server`, inline or through a same-file `const`'
              : 'a literal, a same-file `const` bound to one, or an imported SCREAMING_CASE constant',
        },
      })
    }
    return {
      ...(recognize ? { JSXOpeningElement: checkComponent } : {}),
      JSXAttribute(node: Rule.Node) {
        const attribute = node as unknown as AnyNode
        if ((attribute['name'] as AnyNode | undefined)?.['name'] !== 'dangerouslySetInnerHTML') {
          return
        }
        const value = attribute['value'] as AnyNode | undefined
        check(node, value?.['expression'] as AnyNode | undefined)
      },
      Property(node) {
        const property = node as unknown as AnyNode
        const key = property['key'] as AnyNode | undefined
        if (
          key?.['name'] !== 'dangerouslySetInnerHTML' &&
          key?.['value'] !== 'dangerouslySetInnerHTML'
        ) {
          return
        }
        check(node, property['value'] as AnyNode | undefined)
      },
    }
  },
}

export default rule
