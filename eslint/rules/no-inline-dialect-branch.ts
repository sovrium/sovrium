/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-inline-dialect-branch`
 *
 * A repository does not branch on the database engine: what differs between
 * SQLite and PostgreSQL is a method of `DialectSqlStrategy`
 * (`src/infrastructure/database/sql/dialect-sql-strategy.ts`), and the
 * repository calls it (`docs/architecture/patterns/database-access-strategy.md`
 * § The dialect seam). Every private `dialect.kind === 'sqlite' ? …: …` for the
 * same few differences (a timestamp's binding, a JSON value's binding, the
 * schema-qualified table name, `now()`) is a place where the two engines can
 * drift apart, and SQLite's arm is the one the `@spec` suite does not run.
 *
 * WHAT IT REPORTS: a comparison (`===`, `!==`, `==`, `!=`) with the string
 * `'sqlite'`, `'postgres'` or `'postgresql'` on either side, and a `case`
 * of a `switch` with one of those strings. This matches `dialect.kind`,
 * a bare `kind`, `dialect` itself and a parsed config's `.dialect` alike:
 * the literal is what makes it an engine branch.
 *
 * WHERE: every non-test file under `src/infrastructure/database/repositories/`
 * and `src/infrastructure/database/table-queries/`. On `repositories/` every
 * difference is on the strategy: ZERO baseline, so no entry for a repository
 * may be added to `eslint-suppressions.json`. `table-queries/` is FROZEN (its
 * existing sites suppressed, drain only). A new difference is a new strategy
 * method. A repository that is PostgreSQL-only by nature (pgvector, FTS) still
 * asks the strategy whether the feature exists rather than naming the engine.
 *
 * WHAT IT DOES NOT SEE: a lookup keyed by the engine (`TABLES[dialect.kind]`),
 * a comparison against a constant holding the name, and an engine branch
 * outside those two trees (the strategy itself, the layers, migrations).
 */

import type { Rule } from 'eslint'

/** A node read structurally (no `estree` dependency). */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

export const ENGINE_NAMES: ReadonlySet<string> = new Set(['sqlite', 'postgres', 'postgresql'])
const EQUALITY = new Set(['===', '!==', '==', '!='])

const isEngineName = (node: unknown): boolean => {
  const n = node as AnyNode | null | undefined
  return n?.type === 'Literal' && typeof n['value'] === 'string' && ENGINE_NAMES.has(n['value'])
}

const DOC = 'docs/architecture/patterns/database-access-strategy.md § The dialect seam'

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'A repository or table-queries builder asks DialectSqlStrategy for what differs between engines, never branches on the engine name',
    },
    schema: [],
    messages: {
      dialectBranch:
        'This branches on the database engine inside a repository or a table-queries builder. Put the difference behind a ' +
        '`DialectSqlStrategy` method (`infrastructure/database/sql/dialect-sql-strategy.ts`), reached as `dialect.sql`, and ' +
        `call it, so both engines have one spelling and the SQLite arm is not a private copy (${DOC}).`,
    },
  },
  create(context) {
    return {
      BinaryExpression(node) {
        if (!EQUALITY.has(node.operator)) return
        if (isEngineName(node.left) || isEngineName(node.right)) {
          context.report({ node, messageId: 'dialectBranch' })
        }
      },
      SwitchCase(node) {
        if (isEngineName(node.test)) context.report({ node, messageId: 'dialectBranch' })
      },
    }
  },
}

export default rule
