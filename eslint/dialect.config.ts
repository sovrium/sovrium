/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Linter } from 'eslint'

/**
 * Dual-dialect SQL portability.
 *
 * Sovrium ships two engines and the default is the quiet one: SQLite is what
 * every `sovrium init` and every self-hoster without `DATABASE_URL` runs, while
 * the `@spec` suite runs on Postgres and `eachDialect` coverage is
 * `@regression`-only for CI budget. A new query's SQLite arm is therefore
 * usually unexercised, so a Postgres-only spelling reaches users before it
 * reaches a test.
 *
 * An unconditional `ilike` predicate answers **500 on every request** on SQLite
 * and works on Postgres, and neither the typecheck nor a Postgres-only spec
 * sees it.
 *
 * SCOPE — `src/**`, minus the module that must name `ilike` to explain what it
 * replaces. The rule is narrow on purpose: `ILIKE` only. A wider one
 * flags only correct single-dialect code (pgvector, FTS, a TIMESTAMPTZ
 * reconciler, pg-core schema declarations, a self-skipping agent sync), which
 * would make it an allowlist with a rule attached. The reasoning, and why
 * unqualified `LIKE` is left out, are in the rule's own header.
 *
 * Tests are excluded: `dialect-sql-helpers.test.ts` asserts on the emitted SQL
 * of both engines and necessarily writes the string it is asserting is absent.
 */
export default [
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: [
      // THE dialect module — `containsInsensitive` is defined here and its doc
      // comment names `ilike` to say what it replaces. Banning the word in the
      // file that exists to replace it would be circular.
      'src/infrastructure/database/sql/dialect-sql-helpers.ts',
      '**/*.test.ts',
      '**/*.test.tsx',
    ],
    rules: {
      // `error`, not `warn`. `bun run lint` and the quality gate both refuse a
      // warning, so the severity changes no verdict; `error` says what the
      // finding is, a query the default engine cannot run.
      //
      // `src/` holds no violation, so the rule is preventive: it refuses the
      // next `ilike`.
      'sovrium/no-dialect-specific-sql': 'error',
    },
  },

  // ── Transaction bodies use their `tx`, never the shared handle ────────────
  //
  // A statement on the shared `db` inside a transaction body is outside that
  // transaction: on PostgreSQL it misses the uncommitted writes and survives
  // the rollback; on SQLite, where shared-handle statements wait while a
  // transaction is open, it waits on its own transaction. Lexical, so it sees
  // only the DIRECT form (the receiver, an imported `db`, or `yield* Database`
  // inside the callback); a helper that uses `db` internally is invisible to
  // it. There is no baseline.
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: ['**/*.test.ts', '**/*.test.tsx'],
    rules: {
      'sovrium/no-shared-db-in-transaction': 'error',
    },
  },
] satisfies Linter.Config[]
