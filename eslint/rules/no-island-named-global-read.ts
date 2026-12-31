/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-island-named-global-read`
 *
 * Island code never reads a value the page left on the global object under a
 * NAME (`(window as X).sovriumTyping`); it reads it under a symbol key
 * (`globalThis[Symbol.for('sovrium-…')]`), as the runtime's own holders do.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * A named property of `window` that the platform does not define is also the
 * name of any element whose `id` (or form `name`) equals it: the browser's
 * named access hands back the ELEMENT when the script has not set the value
 * yet, or when the page's markup carries that id. Config authors write ids,
 * and record data reaches attributes, so a page can put an element called
 * `sovriumTyping` before the script that should own it, and the island then
 * reads an element where it expected its data (DOM clobbering). A symbol key
 * cannot be an element id.
 *
 * WHAT IT REPORTS (syntactic, no type information)
 * ------------------------------------------------
 * TypeScript refuses `window.foo` for a name the platform does not declare,
 * so every such read in typed island code is spelt through an assertion. The
 * rule reports, for a receiver `window`, `globalThis` or `self`:
 *
 * - a READ of a named member through an assertion: `(window as X).name`,
 *   `(<X>window).name`, `(window as X)['name']`;
 * - an assertion to an object type literal that names a property, held in a
 *   binding to read later: `const w = window as { __flag?: boolean }`.
 *
 * NOT REPORTED: a computed member with a non-literal key
 * (`(globalThis as Holder)[KEY]`, the symbol idiom); a write that PUBLISHES a
 * value under a name for other scripts (`(window as X).SovriumSearch = …`), a
 * deliberate public surface; a platform member read without an assertion
 * (`window.location`). An alias of the receiver (`const g = window; g.foo`)
 * is not seen.
 *
 * SCOPE: `src/presentation/islands/**`.
 */

import type { Rule } from 'eslint'

type AnyNode = { readonly type: string; readonly parent?: AnyNode; readonly [key: string]: unknown }

/** The receivers that are the global object in a browser. */
export const GLOBAL_RECEIVERS: ReadonlySet<string> = new Set(['window', 'globalThis', 'self'])

const ASSERTIONS: ReadonlySet<string> = new Set([
  'TSAsExpression',
  'TSTypeAssertion',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
])

/** Whether `node` is the global object behind an assertion. Exported for unit tests. */
export const isAssertedGlobal = (node: AnyNode | undefined): boolean => {
  if (node === undefined || !ASSERTIONS.has(node.type)) return false
  const inner = node['expression'] as AnyNode | undefined
  if (inner?.type === 'Identifier') return GLOBAL_RECEIVERS.has(inner['name'] as string)
  return isAssertedGlobal(inner)
}

const namedKey = (member: AnyNode): boolean => {
  const property = member['property'] as AnyNode
  if (member['computed'] !== true) return property.type === 'Identifier'
  return property.type === 'Literal' && typeof property['value'] === 'string'
}

/** Whether a member access is the target of an assignment (a write, not a read). */
const isWritten = (member: AnyNode): boolean => {
  const parent = member.parent
  return parent?.type === 'AssignmentExpression' && parent['left'] === member
}

const literalNamesProperty = (assertion: AnyNode): boolean => {
  const annotation = assertion['typeAnnotation'] as AnyNode | undefined
  if (annotation?.type !== 'TSTypeLiteral') return false
  const members = (annotation['members'] as readonly AnyNode[] | undefined) ?? []
  return members.some(
    (member) => member.type === 'TSPropertySignature' && member['computed'] !== true
  )
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Island code reads a page-held global under a symbol key, never under a name an element id can stand in for',
    },
    schema: [],
    messages: {
      namedGlobalRead:
        "A named global the platform does not define can be an element with that `id` (DOM clobbering): the island may read an element instead of its data. Hold the value under a symbol key, `globalThis[Symbol.for('sovrium-…')]`, on both the writing and the reading side.",
    },
  },
  create(context) {
    return {
      MemberExpression(node) {
        const member = node as unknown as AnyNode
        if (!isAssertedGlobal(member['object'] as AnyNode)) return
        if (!namedKey(member) || isWritten(member)) return
        context.report({ node, messageId: 'namedGlobalRead' })
      },
      'TSAsExpression, TSTypeAssertion'(node: Rule.Node) {
        const assertion = node as unknown as AnyNode
        const inner = assertion['expression'] as AnyNode
        if (inner.type !== 'Identifier' || !GLOBAL_RECEIVERS.has(inner['name'] as string)) return
        if (assertion.parent?.type !== 'VariableDeclarator') return
        if (literalNamesProperty(assertion)) context.report({ node, messageId: 'namedGlobalRead' })
      },
    }
  },
}

export default rule
