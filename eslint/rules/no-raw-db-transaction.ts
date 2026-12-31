/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-raw-db-transaction`
 *
 * A database transaction is opened through `withTransaction`
 * (`src/infrastructure/database/transaction.ts`), never by calling
 * `db.transaction(async (tx) => …)` on the client.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * A raw transaction runs a PROMISE body without the `InTransactionBody`
 * service, without a span and without interruption reaching the body — and
 * correctness depends on bodies staying inside the transaction. One door means
 * one place where the SQLite serialisation path and the Postgres one are
 * handled.
 *
 * WHAT IT MATCHES (purely syntactic)
 * ---------------------------------
 * A call `<receiver>.transaction(…)` whose receiver is an identifier named
 * `db` or `database`, or a member expression ending in `.db` / `.database`
 * (`this.db`, `ctx.database`). The name is the signal on purpose: a raw site
 * spells the client one of those two ways, while `transaction` as a method on
 * anything else (a Better Auth adapter, an IndexedDB handle) is not this
 * concern.
 *
 * STATUS — ENFORCING
 * -------------------------------------------
 * At `error` in `eslint/drizzle.config.ts` over `src/**`, exempting
 * `transaction.ts` (the door itself) and the files named in
 * `RAW_TRANSACTION_ALLOWANCES`, each with a reason. That list only shrinks.
 */

import type { Rule } from 'eslint'

type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** The client spellings a raw transaction is opened on. */
export const CLIENT_NAMES: ReadonlySet<string> = new Set(['db', 'database'])

const nameOf = (node: AnyNode | undefined): string | undefined => {
  if (node?.type === 'Identifier') return node['name'] as string
  if (node?.type === 'MemberExpression' && node['computed'] !== true) {
    const property = node['property'] as AnyNode
    return property.type === 'Identifier' ? (property['name'] as string) : undefined
  }
  return undefined
}

/** Whether `callee` is `<db-client>.transaction`. Exported for unit tests. */
export const isRawTransaction = (callee: AnyNode): boolean => {
  if (callee.type !== 'MemberExpression' || nameOf(callee) !== 'transaction') return false
  const receiver = nameOf(callee['object'] as AnyNode | undefined)
  return receiver !== undefined && CLIENT_NAMES.has(receiver)
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Open a transaction with `withTransaction` (`src/infrastructure/database/transaction.ts`), not a raw `db.transaction(…)`',
    },
    schema: [],
    messages: {
      rawTransaction:
        'A raw `.transaction(…)` runs a Promise body with no `InTransactionBody` service, no span and no interruption. Use `withTransaction` from `@/infrastructure/database/transaction` so the body is an Effect inside the one transaction door.',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (isRawTransaction(node.callee as unknown as AnyNode)) {
          context.report({ node, messageId: 'rawTransaction' })
        }
      },
    }
  },
}

export default rule
