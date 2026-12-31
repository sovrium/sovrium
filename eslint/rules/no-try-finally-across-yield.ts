/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-try-finally-across-yield`
 *
 * Bans a `try { … } finally { … }` whose `try` block contains a `yield*`
 * belonging to an Effect generator (`Effect.gen`, `Effect.fn`,
 * `Effect.fnUntraced`).
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * In Effect 4 a generator body is driven step by step by the fiber. When the
 * effect a `yield*` delegates to FAILS, or the fiber is INTERRUPTED while
 * suspended on it, the fiber simply stops resuming the generator: it neither
 * throws into it nor calls `iterator.return()`. The JavaScript `finally` block
 * therefore never runs. With
 * `try { yield* Effect.fail('boom') } finally { ran = true }`, `ran` stays
 * `false`; the same holds when the yield is cut short by `Effect.timeout`.
 *
 * The shape reads as correct cleanup, and its release runs on the happy path
 * only. A finalizer that must run on every exit is an Effect finalizer —
 * `Effect.acquireRelease` (acquire + release, inside a scope) or
 * `Effect.ensuring` / `Effect.onExit` on the effect being guarded.
 *
 * WHAT IT MATCHES
 * ---------------
 * A `TryStatement` with a `finalizer`, whose `block` contains a delegating
 * `yield*` whose NEAREST enclosing function is a generator passed as an
 * argument to `Effect.gen(…)`, `Effect.fn(…)`, `Effect.fnUntraced(…)`, or the
 * curried `Effect.fn('name')(…)`. A `yield*` inside a nested generator belongs
 * to that generator and is judged against it, not against the outer one.
 *
 * A plain `yield` (no `*`) is not matched: inside an Effect generator it is a
 * type error in practice. A `try/finally` with no `yield*` in its block is
 * synchronous and runs normally, so it is left alone.
 *
 * Lexical only: a generator built elsewhere and passed by name is not
 * followed.
 */

import type { Rule } from 'eslint'

/** Any ESTree node, typed structurally (see `no-partial-escape`). */
type AnyNode = {
  readonly type: string
  readonly parent?: AnyNode | null
  readonly [key: string]: unknown
}

/** The `Effect.*` members whose generator argument is driven by a fiber. */
export const EFFECT_GENERATOR_MEMBERS: ReadonlySet<string> = new Set(['gen', 'fn', 'fnUntraced'])

const isEffectMember = (node: AnyNode | undefined): boolean =>
  node?.type === 'MemberExpression' &&
  node['computed'] !== true &&
  (node['object'] as AnyNode).type === 'Identifier' &&
  (node['object'] as AnyNode)['name'] === 'Effect' &&
  EFFECT_GENERATOR_MEMBERS.has(String((node['property'] as AnyNode)['name']))

/**
 * Is `fn` a generator handed to an Effect generator runner? Covers
 * `Effect.gen(function* …)`, `Effect.gen(this, function* …)`,
 * `Effect.fn(function* …)` and the curried `Effect.fn('name')(function* …)`.
 */
export const isEffectGenerator = (fn: AnyNode): boolean => {
  if (fn.type !== 'FunctionExpression' || fn['generator'] !== true) return false
  const call = fn.parent
  if (call === null || call?.type !== 'CallExpression') return false
  if (!(call['arguments'] as readonly AnyNode[]).includes(fn)) return false
  const callee = call['callee'] as AnyNode
  if (isEffectMember(callee)) return true
  return callee.type === 'CallExpression' && isEffectMember(callee['callee'] as AnyNode)
}

const FUNCTION_TYPES: ReadonlySet<string> = new Set([
  'FunctionExpression',
  'FunctionDeclaration',
  'ArrowFunctionExpression',
])

const nearestFunction = (node: AnyNode): AnyNode | undefined => {
  const parent = node.parent
  if (parent === undefined || parent === null) return undefined
  return FUNCTION_TYPES.has(parent.type) ? parent : nearestFunction(parent)
}

/** Is `node` inside `ancestor` (walking parents)? */
const isInside = (node: AnyNode, ancestor: AnyNode): boolean => {
  const parent = node.parent
  if (parent === undefined || parent === null) return false
  return parent === ancestor || isInside(parent, ancestor)
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow `try { yield* … } finally { … }` inside an Effect generator: the `finally` never runs when the yielded effect fails or is interrupted.',
      recommended: true,
    },
    schema: [],
    messages: {
      tryFinallyAcrossYield:
        'This `finally` guards a `yield*` inside an Effect generator, and it does NOT run when the yielded effect fails or the fiber is interrupted — the fiber just stops resuming the generator (Effect 4). Cleanup here leaks on every failure path. Use `Effect.acquireRelease` for acquire/release pairs, or `Effect.ensuring` / `Effect.onExit` on the guarded effect.',
    },
  },

  create(context) {
    // A stack of open `try … finally` blocks would need enter/exit bookkeeping;
    // instead, judge each delegating yield against every enclosing try.
    const reported = new Set<unknown>()
    return {
      YieldExpression(node) {
        const yieldNode = node as unknown as AnyNode
        if (yieldNode['delegate'] !== true) return
        const owner = nearestFunction(yieldNode)
        if (owner === undefined || !isEffectGenerator(owner)) return

        const visit = (current: AnyNode | null | undefined): void => {
          if (current === undefined || current === null || current === owner) return
          if (
            current.type === 'TryStatement' &&
            current['finalizer'] !== null &&
            current['finalizer'] !== undefined &&
            isInside(yieldNode, current['block'] as AnyNode) &&
            !reported.has(current)
          ) {
            reported.add(current)
            context.report({
              node: current['finalizer'] as unknown as Rule.Node,
              messageId: 'tryFinallyAcrossYield',
            })
          }
          visit(current.parent)
        }
        visit(yieldNode.parent)
      },
    }
  },
}

export default rule
