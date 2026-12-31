/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { translateFormulaToSqlite } from './formula-sqlite-translation'
import { translateFormulaToPostgres } from './formula-utils'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * The dialect seam for formula SQL.
 *
 * A formula-to-SQL path calling `translateFormulaToPostgres` directly is
 * Postgres-only BY CONSTRUCTION: it has no SQLite arm to reach and no branch
 * that could reach one. On the zero-config default engine that produces SQL
 * SQLite cannot execute.
 *
 * Routing every call site through this function means adding an engine is a
 * change to ONE dispatch, and no formula path silently assumes Postgres.
 *
 * Reachability of the four call sites:
 *
 *   - `view-formula-generators.ts` — reachable on BOTH dialects. View-computed
 *     formulas (those referencing a rollup/lookup/count) are rendered into the
 *     `CREATE VIEW` on either engine. This is the site the SQLite arm exists for.
 *   - `formula-trigger-generators.ts` (×2) — Postgres-only, because
 *     `table-features.ts` skips the whole advanced-trigger block on SQLite (it
 *     emits PL/pgSQL). Dispatching anyway means a SQLite trigger path would
 *     inherit the right translation.
 *   - `sql-column-generators.ts` — Postgres-only, because
 *     `formulaEmitsPlainColumn` short-circuits on SQLite (no `GENERATED ALWAYS
 *     AS`). Same reasoning.
 *
 * @throws {UnsupportedInSqliteError} on SQLite, when the formula calls a
 * function that engine does not provide — raised at DDL-generation time rather
 * than left to fail at the first write.
 */
export const translateFormula = (
  dialect: DatabaseDialect,
  formula: string,
  allFields?: readonly { name: string; type: string }[]
): string =>
  dialect === 'sqlite'
    ? translateFormulaToSqlite(formula, allFields)
    : translateFormulaToPostgres(formula, allFields)
