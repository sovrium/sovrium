/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// @ts-expect-error - Plugin lacks proper TypeScript definitions for flat config
import drizzlePlugin from 'eslint-plugin-drizzle'
import type { Linter } from 'eslint'

// Type workaround for flat config compatibility
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const drizzle = drizzlePlugin as any

/**
 * The identifiers a Drizzle database handle goes by in this repo.
 *
 * With no `drizzleObjectName` the plugin treats EVERY `.delete(...)` as a
 * Drizzle delete — `map.delete(k)`, `searchParams.delete(k)`, a port's
 * `repo.delete(id)`. Naming the handles makes the rule fire on Drizzle only.
 *
 * Derived from an AST census of `src/`: every Drizzle `.delete(...)` receiver
 * is `db`; transaction callbacks are uniformly `(tx) =>`. The plugin matches
 * the receiver's identifier, or the last property of a member receiver
 * (`this.db.delete` → `db`). A handle under any OTHER name (`database`, `trx`,
 * a cast alias like `const writer = tx as …`) is NOT checked — add the name
 * here rather than renaming the variable around the rule.
 * `eslint/drizzle.config.test.ts` imports this list, so the positive control
 * runs against the shipped option.
 *
 * `enforce-update-with-where` keeps the unrestricted default: its matcher
 * already requires a `.set(...)` chain, so it has no `Map`-style false
 * positives to remove.
 */
export const DRIZZLE_HANDLE_NAMES: readonly string[] = ['db', 'tx']

/** One file still admitted to open a raw `db.transaction(…)`, and why. */
export interface RawTransactionAllowance {
  readonly file: string
  /** Why the site is still raw. */
  readonly reason: string
}

/**
 * The files `sovrium/no-raw-db-transaction` still admits. Each is a raw site
 * that needs a seam it does not have; a NEW raw site anywhere else fails lint
 * on the commit that adds it.
 *
 * The list only shrinks: `eslint/drizzle.config.test.ts` fails a row whose file
 * is gone or no longer holds a raw transaction, so a drained site must take its
 * row with it. `transaction.ts` is not a row — it IS the door.
 */
export const RAW_TRANSACTION_ALLOWANCES: readonly RawTransactionAllowance[] = [
  {
    file: 'src/infrastructure/database/read-write-sweep.ts',
    reason:
      '2026-10-29: the Promise primitive behind six cron retention sweeps, with no caller fiber to run an Effect in yet',
  },
  {
    file: 'src/infrastructure/database/legacy-run-scrub.ts',
    reason:
      '2026-10-29: a boot-time Promise step over an injected `database` seam, not the shared client',
  },
  {
    file: 'src/infrastructure/storage/bytea-upload.ts',
    reason:
      '2026-10-29: runs through the `ByteaTransactor` seam that bytea-upload.pg.test.ts drives; withTransaction takes the `Database` service',
  },
]

export default [
  // Drizzle ORM - Safety rules to prevent catastrophic database operations
  // Enforces WHERE clauses in DELETE and UPDATE to prevent accidental mass operations
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {
      drizzle,
    },
    rules: {
      // Prevent accidental deletion of all rows - require WHERE clause
      'drizzle/enforce-delete-with-where': [
        'error',
        { drizzleObjectName: [...DRIZZLE_HANDLE_NAMES] },
      ],

      // Prevent accidental update of all rows - require WHERE clause
      'drizzle/enforce-update-with-where': 'error',
    },
  },
  // One transaction door: a transaction is opened by `withTransaction` in
  // `src/infrastructure/database/transaction.ts`, never by a raw
  // `db.transaction(…)` / `database.transaction(…)`. The named allowances above
  // are the sites still raw, each with its reason.
  {
    files: ['src/**/*.ts'],
    ignores: [
      '**/*.test.ts',
      'src/infrastructure/database/transaction.ts',
      ...RAW_TRANSACTION_ALLOWANCES.map((allowance) => allowance.file),
    ],
    rules: {
      'sovrium/no-raw-db-transaction': 'error',
    },
  },
  // ADR-074 D6: the table read queries read several statements on one snapshot
  // with `readInOneSnapshot`, never through the transaction door, which on
  // SQLite holds the server's own connection. ENFORCING with no suppression.
  {
    files: [
      'src/infrastructure/database/table-queries/crud/**/*.ts',
      'src/infrastructure/database/table-queries/query-helpers/**/*.ts',
    ],
    ignores: ['**/*.test.ts'],
    rules: {
      'sovrium/no-transaction-on-read-path': 'error',
    },
  },
  // Disable drizzle rules for E2E specs - they use Playwright's request.delete() for HTTP requests,
  // not Drizzle's db.delete(), which causes false positives
  {
    files: ['specs/**/*.{ts,tsx}'],
    rules: {
      'drizzle/enforce-delete-with-where': 'off',
      'drizzle/enforce-update-with-where': 'off',
    },
  },
] satisfies Linter.Config[]
