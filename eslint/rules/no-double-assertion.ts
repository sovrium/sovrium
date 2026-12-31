/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-double-assertion`
 *
 * Bans the double assertion `x as unknown as T` (and its angle-bracket twin
 * `<T><unknown>x`).
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * A single `as T` is checked: TypeScript refuses it when neither type is
 * assignable to the other (TS2352). Routing the value through `unknown` first
 * switches that check off — `unknown` is assignable from everything and to
 * everything by assertion — so the pair asserts ANY type onto ANY value. It is
 * the one cast the compiler can never object to, which is exactly why it is the
 * one a reviewer cannot trust: it reads like a cast and behaves like `any`.
 *
 * The honest replacements, in order of preference:
 *
 *   - decode the value (`Schema.decodeUnknown…`) when it crosses a trust
 *     boundary — a request body, a JSON column, a parsed file;
 *   - narrow it with a type guard when the shape is checkable at runtime;
 *   - fix the declaration that forced the cast (a too-narrow return type, a
 *     missing generic) when the value is in fact already the right type.
 *
 * WHAT IT MATCHES (syntactic only — no type information)
 * ------------------------------------------------------
 * A `TSAsExpression` or `TSTypeAssertion` whose OPERAND is itself an assertion
 * to the `unknown` keyword. Parentheses are not nodes in ESTree, so
 * `(x as unknown) as T` is the same shape and is flagged too. `as unknown`
 * alone (widening to `unknown`, which is always sound) is silent, and so is a
 * chain through any other type (`x as A as B`), which TS2352 still checks at
 * each step.
 *
 * Frozen, not drained: the existing sites are grandfathered in
 * `eslint-suppressions.json`, so a NEW double assertion fails while the backlog
 * drains (`bun run lint:prune-suppressions`).
 */

import type { Rule } from 'eslint'

/** Any ESTree/TSESTree node, typed structurally (see `no-partial-escape`). */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

const isAssertion = (node: AnyNode | undefined): boolean =>
  node?.type === 'TSAsExpression' || node?.type === 'TSTypeAssertion'

/**
 * True when `node` is an assertion whose operand is an assertion to `unknown`.
 *
 * Exported for direct unit testing of the shape, independent of a parser.
 */
export const isDoubleAssertionThroughUnknown = (node: AnyNode): boolean => {
  if (!isAssertion(node)) return false
  const inner = node['expression'] as AnyNode | undefined
  if (!inner || !isAssertion(inner)) return false
  const innerType = inner['typeAnnotation'] as AnyNode | undefined
  return innerType?.type === 'TSUnknownKeyword'
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow `x as unknown as T`: a double assertion through `unknown` disables the assignability check a single `as` performs.',
      recommended: true,
    },
    schema: [],
    messages: {
      doubleAssertion:
        '`as unknown as` asserts any type onto any value — it switches off the TS2352 check a single `as` performs, so it reads like a cast and behaves like `any`. Decode the value with Effect Schema when it crosses a trust boundary, narrow it with a type guard, or fix the declaration that forced the cast. If the cast is genuinely the right tool, disable this line with `-- <reason>`.',
    },
  },

  create(context) {
    const check = (node: unknown): void => {
      if (isDoubleAssertionThroughUnknown(node as AnyNode)) {
        context.report({ node: node as never, messageId: 'doubleAssertion' })
      }
    }
    return {
      TSAsExpression: check,
      TSTypeAssertion: check,
    } as Rule.RuleListener
  },
}

export default rule
