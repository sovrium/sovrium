/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-shared-db-in-transaction`
 *
 * Bans naming the OUTER database handle inside a transaction body: inside the
 * callback of `X.transaction(cb)` or `withTransaction(X, cb, …)`, every
 * statement must go through the callback's own `tx`, never through `X` and
 * never through an imported `db`.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * A statement issued on the shared handle while a transaction is open is not
 * part of that transaction. On PostgreSQL it runs on another pooled connection:
 * it does not see the transaction's uncommitted writes and survives its
 * rollback — a silent atomicity hole. On SQLite there is one connection; once
 * statements on the shared handle are serialised behind an open transaction
 * (so that autocommit work cannot interleave with it), a body that awaits the
 * shared handle waits for its OWN transaction to finish — a self-deadlock that
 * exists on one dialect only and therefore passes every PostgreSQL run.
 *
 * WHAT IT CANNOT SEE — READ THIS BEFORE TRUSTING A GREEN RUN
 * ---------------------------------------------------------
 * This is a LEXICAL rule. It catches the direct form only: an identifier that
 * resolves to the transaction's receiver, or to an imported `db` / `Database`,
 * appearing inside the callback. A body that calls a helper which uses the
 * shared `db` internally (an activity logger, an audit writer, a cache read) is
 * the same defect one call away and is INVISIBLE here. The guard for it is a runtime one: see
 * `docs/infrastructure/quality/eslint.md` ("Ratchet rules", transaction bodies).
 *
 * WHAT IT MATCHES
 * ---------------
 *   - `<recv>.transaction(cb)`, `cb` an inline function: references inside `cb`
 *     to the variable `<recv>` resolves to (when `<recv>` is an identifier);
 *   - `withTransaction(<recv>, cb, …)`: the same, with `cb` the 2nd argument;
 *   - in both, references inside `cb` to an imported `db` or `Database` binding
 *     (`Database` is the Effect service whose value is the same shared client,
 *     so `yield* Database` inside an Effect body is the direct form too).
 *
 * A callback passed by name (`db.transaction(runBody)`) is not followed — the
 * body lives elsewhere and the rule does not do inter-procedural analysis.
 */

import type { Rule, Scope } from 'eslint'

/** Any ESTree node, typed structurally (see `no-partial-escape`). */
type AnyNode = {
  readonly type: string
  readonly range?: readonly [number, number]
  readonly [key: string]: unknown
}

const isFunction = (node: AnyNode | undefined): node is AnyNode =>
  node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression'

/** The receiver expression and inline callback of a transaction call, if it is one. */
export const transactionPartsOf = (
  call: AnyNode
): { readonly receiver: AnyNode; readonly body: AnyNode } | undefined => {
  const callee = call['callee'] as AnyNode
  const args = call['arguments'] as readonly AnyNode[]
  if (
    callee.type === 'MemberExpression' &&
    callee['computed'] !== true &&
    (callee['property'] as AnyNode)['name'] === 'transaction' &&
    isFunction(args[0])
  ) {
    return { receiver: callee['object'] as AnyNode, body: args[0] }
  }
  if (
    callee.type === 'Identifier' &&
    callee['name'] === 'withTransaction' &&
    args[0] !== undefined &&
    isFunction(args[1])
  ) {
    return { receiver: args[0], body: args[1] }
  }
  return undefined
}

const findVariable = (scope: Scope.Scope | null, name: string): Scope.Variable | undefined => {
  if (scope === null) return undefined
  return scope.set.get(name) ?? findVariable(scope.upper, name)
}

/**
 * The imported bindings that ARE the shared client: the `db` instance, and the
 * `Database` Effect service whose value is that same client (`yield* Database`
 * inside an Effect body is the shared handle by another name).
 */
export const SHARED_HANDLE_IMPORTS: ReadonlySet<string> = new Set(['db', 'Database'])

const isImportedSharedHandle = (variable: Scope.Variable): boolean =>
  SHARED_HANDLE_IMPORTS.has(variable.name) &&
  variable.defs.some((def) => def.type === 'ImportBinding')

const within = (inner: AnyNode, outer: AnyNode): boolean => {
  const [start, end] = inner.range ?? [0, -1]
  const [outerStart, outerEnd] = outer.range ?? [0, -1]
  return start >= outerStart && end <= outerEnd
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow using the outer database handle (or an imported `db`) inside a transaction body; use the callback’s `tx`.',
      recommended: true,
    },
    schema: [],
    messages: {
      sharedDbInTransaction:
        '`{{name}}` is the shared database handle, used inside a transaction body. That statement is NOT part of the transaction: on PostgreSQL it runs on another connection (no view of the uncommitted writes, survives the rollback), and on SQLite it waits behind the very transaction it is inside — a deadlock on one dialect only. Use the callback’s `tx` (and pass `tx` to any helper that writes).',
    },
  },

  create(context) {
    const sourceCode = context.sourceCode
    return {
      CallExpression(node) {
        const parts = transactionPartsOf(node as unknown as AnyNode)
        if (parts === undefined) return
        const scope = sourceCode.getScope(node)
        const candidates = new Set<Scope.Variable>()
        if (parts.receiver.type === 'Identifier') {
          const receiver = findVariable(scope, parts.receiver['name'] as string)
          if (receiver !== undefined) candidates.add(receiver)
        }
        SHARED_HANDLE_IMPORTS.forEach((name) => {
          const imported = findVariable(scope, name)
          if (imported !== undefined && isImportedSharedHandle(imported)) candidates.add(imported)
        })

        candidates.forEach((variable) => {
          variable.references
            .filter((reference) => within(reference.identifier as unknown as AnyNode, parts.body))
            .forEach((reference) => {
              context.report({
                node: reference.identifier,
                messageId: 'sharedDbInTransaction',
                data: { name: variable.name },
              })
            })
        })
      },
    }
  },
}

export default rule
