/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/button-recipe-anatomy`
 *
 * An element drawn with a button recipe carries the button anatomy: shadcn's
 * `data-slot="button"` and a `data-size` naming the size its recipe draws, or
 * another anatomy slot (DEC-1310, decision 4 and amendment 1).
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * `design.density.controls: scaled` re-sizes controls with CSS keyed on
 * `[data-slot="button"][data-size=…]`, so a button drawn with the recipe but
 * without its stamp keeps its built-in size while every other button follows
 * the scale. A button with the slot and a missing or wrong size is the likelier
 * mistake, and a slot-only check would not see it, so this rule checks the size
 * too.
 *
 * WHAT IT RECOGNISES AS A RECIPE
 * ------------------------------
 * A call to `computeButtonDefaultClasses`, `computeSubmitButtonClasses`,
 * `computePartButtonClasses` or `joinPartButtonClasses` found in a JSX
 * element's `className`: directly, inside a template literal, a conditional,
 * a `+`, or the arguments of another call (`resolveClasses(recipe, …)`,
 * `part('submit', recipe)`), or through a `const` declared IN THE SAME FILE
 * whose initialiser contains one (`const CLEAR = computePartButtonClasses(…)`,
 * then `className={CLEAR}`), followed two levels deep.
 *
 * WHAT IT ACCEPTS
 * ---------------
 * - Any `{...spread}` other than a literal `buttonSlotAttributes(…)` call: a
 *   hoisted stamp (`{...SUBMIT_BUTTON_PARTS}`, `{...SMALL}`) may be defined in
 *   another file, and a per-file rule cannot resolve it, so it is trusted.
 * - A `data-slot` other than `"button"` (`popover-trigger`,
 *   `alert-dialog-action`, `reorderable-list-handle`, `data-table-view-options`
 *   …), or a non-literal one: those carry another anatomy the scaled block
 *   lists by name, and the deliberate exceptions of DEC-1310 all carry one.
 * - A `data-size` that differs from the recipe's size when the className adds
 *   classes to the recipe: an element whose class raises a small recipe to
 *   another height names the size that height belongs to (the table toolbar),
 *   and only a CSS resolver could tell which height wins.
 *
 * WHAT IT REPORTS
 * ---------------
 * - `missingAnatomy`: no slot at all.
 * - `missingSize`: `data-slot="button"` with no `data-size` on an element
 *   whose recipe literally draws a size other than `default` (an absent size
 *   reads as the default one, as the scaled block reads it).
 * - `wrongSize`: the className is the recipe call and nothing else, its size is
 *   a literal (or the default), and the stamped size is a different literal.
 *
 * WHAT IT CANNOT SEE — read before treating it as sufficient
 * ----------------------------------------------------------
 * - A recipe string built in ANOTHER file and imported
 *   (`comment-button-classes.ts`, `filter-bar-default-classes.ts`,
 *   `*-default-classes.ts` composers, a props builder's `classes.submit`): the
 *   element looks like any other `className={X}`.
 * - A recipe spelled out instead of called: `islands/parts/report-read.ts`
 *   keeps its own copies of the strings (`BUTTON_BASE`, `SIZE_DEFAULT`,
 *   `SIZE_SM`) to stay out of the shared chunk.
 * - Imperative DOM code (`btn.setAttribute('data-slot', 'button')` in
 *   `confirm-gate-runtime.ts`) and HTML strings: no JSX, nothing to read.
 * - Whether a trusted spread actually carries the right size.
 * Those need a scan of the RENDERED markup (every element whose class list
 * contains the recipe's base string must carry the anatomy), which is not a
 * lint rule: it is `Rendered Button Anatomy`
 * (`scripts/drift/check-rendered-button-anatomy.ts`), which renders every page
 * of the design-system reference apps and the templates and reports the same
 * three findings on the markup.
 */

import type { Rule, Scope } from 'eslint'

/** Any ESTree/JSX node, typed structurally (the JSX node types are not in `estree`). */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** How each recipe names its size. */
const RECIPES: Readonly<Record<string, 'options' | 'default' | 'join'>> = {
  computeButtonDefaultClasses: 'options',
  computePartButtonClasses: 'options',
  computeSubmitButtonClasses: 'default',
  joinPartButtonClasses: 'join',
}

/** The size string constants `joinPartButtonClasses` is called with, and their size. */
const JOIN_SIZE_CONSTANTS: Readonly<Record<string, string>> = { PART_BUTTON_SM: 'sm' }

/** How deep a `const` that holds a recipe is followed. */
const MAX_RESOLVE_DEPTH = 2

const calleeName = (call: AnyNode): string | undefined => {
  const callee = call['callee'] as AnyNode | undefined
  return callee?.type === 'Identifier' ? (callee['name'] as string) : undefined
}

const stringLiteral = (node: AnyNode | undefined): string | undefined =>
  node?.type === 'Literal' && typeof node['value'] === 'string'
    ? (node['value'] as string)
    : node?.type === 'TemplateLiteral' && (node['expressions'] as readonly AnyNode[]).length === 0
      ? (((node['quasis'] as readonly AnyNode[])[0]?.['value'] as { cooked?: string })?.cooked ??
        undefined)
      : undefined

/**
 * The size a recipe call draws, when it is written literally: `'default'` for
 * no options or no `size`, the `size` literal otherwise. `undefined` when the
 * size is computed, the options are not an object literal, or the variant is
 * `fab` (a 56px circle at every size). Exported for direct unit testing.
 */
export const recipeSize = (call: AnyNode): string | undefined => {
  const name = calleeName(call)
  const kind = name === undefined ? undefined : RECIPES[name]
  const args = (call['arguments'] ?? []) as readonly AnyNode[]
  if (kind === 'default') return 'default'
  if (kind === 'join') {
    const size = args[1]
    return size?.type === 'Identifier' ? JOIN_SIZE_CONSTANTS[size['name'] as string] : undefined
  }
  if (kind !== 'options') return undefined
  const options = args[0]
  if (options === undefined) return 'default'
  if (options.type !== 'ObjectExpression') return undefined
  const properties = options['properties'] as readonly AnyNode[]
  if (properties.some((p) => p.type !== 'Property')) return undefined
  const valueOf = (key: string): AnyNode | undefined =>
    properties.find((p) => {
      const k = p['key'] as AnyNode
      return !p['computed'] && k.type === 'Identifier' && k['name'] === key
    })?.['value'] as AnyNode | undefined
  const variant = valueOf('variant')
  if (variant !== undefined && stringLiteral(variant) === undefined) {
    // A computed variant may be `fab`, whose size ignores `size` (button recipe only).
    if (name === 'computeButtonDefaultClasses') return undefined
  }
  if (stringLiteral(variant) === 'fab') return undefined
  const size = valueOf('size')
  if (size === undefined) return 'default'
  return stringLiteral(size)
}

/** What a className expression holds, as far as this rule can read it. */
export interface RecipeReading {
  /** Every recipe call reached. */
  readonly calls: readonly AnyNode[]
  /** True when the expression is one recipe call and nothing else. */
  readonly bare: boolean
}

/**
 * The recipe calls in a className expression. `resolve` maps an identifier to
 * the initialiser of the same-file `const` it names (or `undefined`).
 * Exported for direct unit testing.
 */
export const readRecipes = (
  expression: AnyNode,
  resolve: (identifier: AnyNode) => AnyNode | undefined
): RecipeReading => {
  const calls: AnyNode[] = []
  const walk = (node: AnyNode | undefined, depth: number): void => {
    if (node === undefined || node === null) return
    switch (node.type) {
      case 'CallExpression': {
        const name = calleeName(node)
        if (name !== undefined && RECIPES[name] !== undefined) {
          calls.push(node)
          return
        }
        for (const arg of node['arguments'] as readonly AnyNode[]) walk(arg, depth)
        return
      }
      case 'TemplateLiteral':
        for (const e of node['expressions'] as readonly AnyNode[]) walk(e, depth)
        return
      case 'ConditionalExpression':
        walk(node['consequent'] as AnyNode, depth)
        walk(node['alternate'] as AnyNode, depth)
        return
      case 'LogicalExpression':
      case 'BinaryExpression':
        walk(node['left'] as AnyNode, depth)
        walk(node['right'] as AnyNode, depth)
        return
      case 'Identifier': {
        if (depth >= MAX_RESOLVE_DEPTH) return
        walk(resolve(node), depth + 1)
        return
      }
      default:
        return
    }
  }
  walk(expression, 0)

  // Bare: the expression (through same-file consts) is exactly one recipe call.
  const unwrap = (node: AnyNode | undefined, depth: number): AnyNode | undefined =>
    node?.type === 'Identifier' && depth < MAX_RESOLVE_DEPTH
      ? unwrap(resolve(node), depth + 1)
      : node
  const root = unwrap(expression, 0)
  const bare = calls.length === 1 && root === calls[0]
  return { calls, bare }
}

/** A JSX attribute's static string value, `null` when present but computed, `undefined` when absent. */
const attributeValue = (
  attributes: readonly AnyNode[],
  name: string
): string | null | undefined => {
  const attribute = attributes.find((a) => {
    if (a.type !== 'JSXAttribute') return false
    const n = a['name'] as AnyNode
    return n.type === 'JSXIdentifier' && n['name'] === name
  })
  if (attribute === undefined) return undefined
  const value = attribute['value'] as AnyNode | null
  if (value === null) return null
  if (value.type === 'Literal') return typeof value['value'] === 'string' ? value['value'] : null
  if (value.type === 'JSXExpressionContainer') {
    return stringLiteral(value['expression'] as AnyNode) ?? null
  }
  return null
}

/** The `{...buttonSlotAttributes(size)}` spread's size, or what else the spreads say. */
type SpreadReading =
  | { readonly kind: 'none' }
  | { readonly kind: 'trusted' }
  | { readonly kind: 'stamp'; readonly size: string | undefined }

const readSpreads = (attributes: readonly AnyNode[]): SpreadReading => {
  const spreads = attributes.filter((a) => a.type === 'JSXSpreadAttribute')
  if (spreads.length === 0) return { kind: 'none' }
  const stamps = spreads.map((s) => s['argument'] as AnyNode)
  const isStamp = (n: AnyNode): boolean =>
    n.type === 'CallExpression' && calleeName(n) === 'buttonSlotAttributes'
  if (!stamps.every(isStamp)) return { kind: 'trusted' }
  const last = stamps.at(-1) as AnyNode
  const arg = (last['arguments'] as readonly AnyNode[])[0]
  return { kind: 'stamp', size: arg === undefined ? 'default' : stringLiteral(arg) }
}

/** The initialiser of the same-file `const` an identifier names. */
const resolverFor =
  (scope: Scope.Scope) =>
  (identifier: AnyNode): AnyNode | undefined => {
    const name = identifier['name'] as string
    for (let s: Scope.Scope | null = scope; s !== null; s = s.upper) {
      const variable = s.set.get(name)
      if (variable === undefined) continue
      const definition = variable.defs[0]
      if (definition?.type !== 'Variable') return undefined
      const declaration = definition.parent as unknown as AnyNode
      if (declaration['kind'] !== 'const') return undefined
      return ((definition.node as unknown as AnyNode)['init'] ?? undefined) as AnyNode | undefined
    }
    return undefined
  }

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require an element drawn with a button recipe to carry the button anatomy (data-slot="button" and the data-size its recipe draws) or another anatomy slot.',
      recommended: true,
    },
    schema: [],
    messages: {
      missingAnatomy:
        'This element is drawn with `{{recipe}}` but carries no anatomy slot, so `design.density.controls: scaled` cannot reach it (DEC-1310). Spread `buttonSlotAttributes({{size}})` from `@/presentation/design/button-default-classes`, or stamp `data-slot="button" data-size="…"`, or the anatomy slot of the component that owns it.',
      missingSize:
        'This element carries `data-slot="button"` but no `data-size`; the scaled block keys on both, so it keeps its built-in size (DEC-1310). Add `data-size="{{size}}"` (the size `{{recipe}}` draws), or spread `buttonSlotAttributes({{size}})`.',
      wrongSize:
        "This element is drawn with `{{recipe}}` at size '{{expected}}' but stamped `data-size` '{{actual}}', so the scaled block sizes it as the wrong control (DEC-1310). Stamp the size the recipe draws.",
    },
  },

  create(context) {
    return {
      JSXOpeningElement(node: unknown) {
        const element = node as AnyNode
        const attributes = (element['attributes'] ?? []) as readonly AnyNode[]
        const className = attributes.find((a) => {
          if (a.type !== 'JSXAttribute') return false
          const n = a['name'] as AnyNode
          return n.type === 'JSXIdentifier' && n['name'] === 'className'
        })
        const container = className?.['value'] as AnyNode | null | undefined
        if (container?.type !== 'JSXExpressionContainer') return

        const scope = context.sourceCode.getScope(node as never)
        const reading = readRecipes(container['expression'] as AnyNode, resolverFor(scope))
        if (reading.calls.length === 0) return

        const first = reading.calls[0] as AnyNode
        const recipe = `${calleeName(first) ?? 'a button recipe'}()`
        const sizes = new Set(reading.calls.map(recipeSize))
        const drawn = sizes.size === 1 ? [...sizes][0] : undefined
        const sizeArg = drawn === undefined || drawn === 'default' ? '' : `'${drawn}'`

        const spreads = readSpreads(attributes)
        if (spreads.kind === 'trusted') return

        const slot = spreads.kind === 'stamp' ? 'button' : attributeValue(attributes, 'data-slot')
        if (slot === undefined) {
          context.report({
            node: element as never,
            messageId: 'missingAnatomy',
            data: { recipe, size: sizeArg },
          })
          return
        }
        if (slot !== 'button') return

        const stamped =
          spreads.kind === 'stamp' ? spreads.size : attributeValue(attributes, 'data-size')
        // An absent size is the default size (DEC-1310: "absent or `default`
        // for an eight-step button"), so only a recipe known to draw another
        // size needs one.
        if (stamped === undefined && spreads.kind !== 'stamp') {
          if (drawn === undefined || drawn === 'default') return
          context.report({
            node: element as never,
            messageId: 'missingSize',
            data: { recipe, size: drawn ?? '…' },
          })
          return
        }
        if (
          reading.bare &&
          drawn !== undefined &&
          typeof stamped === 'string' &&
          stamped !== drawn
        ) {
          context.report({
            node: element as never,
            messageId: 'wrongSize',
            data: { recipe, expected: drawn, actual: stamped },
          })
        }
      },
    } as Rule.RuleListener
  },
}

export default rule
