/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/jsx-key-before-spread`
 *
 * Reports a JSX `key` written AFTER a `{...spread}` attribute on the same
 * element: `<button {...parts} key={id} />`.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * The automatic JSX runtime (`jsx()`/`jsxs()`) takes `key` as a separate
 * argument, which it can only do when the key provably does not depend on a
 * spread that might also carry one. With a spread first, the transform falls
 * back to the classic `createElement(type, { ...spread, key })` call, which
 * the automatic runtime does not import. `bun check`, eslint, `bun fmt` and
 * the bundler all accept that; only `scanImports` throws, inside
 * `server-factory-live.test.ts`, far from the line at fault.
 *
 * `react/jsx-key` has a `checkKeyMustBeforeSpread` option, but it only looks
 * at elements in an iterator or array literal (and enabling `jsx-key` brings
 * its missing-key reports with it). The fallback happens on ANY element, so
 * this rule checks every JSX opening element.
 *
 * The fix is to move `key` before the first spread.
 */

import type { Rule } from 'eslint'

/** Any ESTree/JSX node, typed structurally (the JSX node types are not in `estree`). */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** The attribute name of a JSXAttribute, or undefined for a spread or a namespaced name. */
const attributeName = (attribute: AnyNode): string | undefined => {
  if (attribute.type !== 'JSXAttribute') return undefined
  const name = attribute['name'] as AnyNode | undefined
  return name?.type === 'JSXIdentifier' ? (name['name'] as string) : undefined
}

/**
 * The `key` attribute that follows a spread in `attributes`, or undefined.
 * Exported for direct unit testing.
 */
export const keyAfterSpread = (attributes: readonly AnyNode[]): AnyNode | undefined => {
  const firstSpread = attributes.findIndex((a) => a.type === 'JSXSpreadAttribute')
  if (firstSpread === -1) return undefined
  return attributes.slice(firstSpread + 1).find((a) => attributeName(a) === 'key')
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require a JSX `key` to come before any `{...spread}` on the same element; after one, the JSX transform falls back to `createElement`.',
      recommended: true,
    },
    fixable: undefined,
    schema: [],
    messages: {
      keyAfterSpread:
        '`key` is written after a `{...spread}` on this element, so the JSX transform falls back to the classic `createElement` call, which the automatic runtime never imports (it surfaced as `scanImports` throwing in server-factory-live.test.ts on 2026-11-09). Move `key` before the first spread.',
    },
  },

  create(context) {
    return {
      JSXOpeningElement(node: unknown) {
        const attributes = ((node as AnyNode)['attributes'] ?? []) as readonly AnyNode[]
        const key = keyAfterSpread(attributes)
        if (key !== undefined) {
          context.report({ node: key as never, messageId: 'keyAfterSpread' })
        }
      },
    } as Rule.RuleListener
  },
}

export default rule
