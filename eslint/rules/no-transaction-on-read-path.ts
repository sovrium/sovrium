/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-transaction-on-read-path`
 *
 * The table read queries (`table-queries/crud/**`, `table-queries/query-helpers/**`)
 * never open a transaction to read several statements on one snapshot: they
 * call `readInOneSnapshot` (`src/infrastructure/database/read-in-one-snapshot.ts`).
 *
 * WHY THIS RULE EXISTS (ADR-074 D6)
 * ----------------------------------------
 * On SQLite a transaction runs on the server's own connection: every other
 * request waits behind it, so a grouping or a calendar period that read its
 * statements in one would hold the server. `readInOneSnapshot` reads them on
 * one snapshot beside the server (a reader connection on SQLite, a transaction
 * on PostgreSQL). Its callers are `crud-group.ts` and `crud-day-window.ts`;
 * this rule keeps it out of the trees where reads live.
 *
 * WHAT IT MATCHES (purely syntactic)
 * ---------------------------------
 * - an import, export-from or dynamic import whose specifier is the
 *   transaction module: `@/infrastructure/database/transaction`, or a relative
 *   specifier ending in `/database/transaction` or reaching
 *   `../../transaction` from `table-queries/<dir>/`;
 * - a call of `withTransaction` or `withPromiseTransaction` by name, which a
 *   re-export or an alias would otherwise carry past the import check.
 *
 * NOT MATCHED: the write helpers (`mutation-helpers/*-transaction.ts`), which
 * `crud-write.ts` calls on purpose: a write is one transaction. A raw
 * `db.transaction(…)` is `sovrium/no-raw-db-transaction`'s.
 *
 * STATUS: ENFORCING, no suppression (`eslint/drizzle.config.ts`).
 */

import type { Rule } from 'eslint'

type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** The transaction door's helpers, by name. */
export const TRANSACTION_HELPERS: ReadonlySet<string> = new Set([
  'withTransaction',
  'withPromiseTransaction',
])

/** Whether `specifier` names the transaction module. Exported for unit tests. */
export const isTransactionModule = (specifier: string): boolean =>
  specifier === '@/infrastructure/database/transaction' ||
  specifier.endsWith('/database/transaction') ||
  specifier === '../../transaction'

const specifierOf = (node: AnyNode): string | undefined => {
  const source = node['source'] as AnyNode | null | undefined
  return source?.type === 'Literal' && typeof source['value'] === 'string'
    ? (source['value'] as string)
    : undefined
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Table read queries read several statements on one snapshot with `readInOneSnapshot`, never a transaction',
    },
    schema: [],
    messages: {
      transactionOnReadPath:
        "A transaction on the read path runs on the server's own connection on SQLite and holds every other request behind it (SC3.4, ADR-074 D6). Read several statements on one snapshot with `readInOneSnapshot` from `@/infrastructure/database/read-in-one-snapshot`; a write belongs in `mutation-helpers/`.",
    },
  },
  create(context) {
    const check = (node: AnyNode): void => {
      const specifier = specifierOf(node)
      if (specifier !== undefined && isTransactionModule(specifier))
        context.report({ node: node as unknown as Rule.Node, messageId: 'transactionOnReadPath' })
    }
    return {
      ImportDeclaration: (node) => check(node as unknown as AnyNode),
      ExportNamedDeclaration: (node) => check(node as unknown as AnyNode),
      ExportAllDeclaration: (node) => check(node as unknown as AnyNode),
      ImportExpression: (node) => check(node as unknown as AnyNode),
      CallExpression(node) {
        const callee = node.callee as unknown as AnyNode
        if (callee.type === 'Identifier' && TRANSACTION_HELPERS.has(callee['name'] as string))
          context.report({ node, messageId: 'transactionOnReadPath' })
      },
    }
  },
}

export default rule
