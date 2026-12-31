/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Cross-dialect parameterization helper for `@regression` workflows.
 *
 * Generates two sibling `test.describe` blocks (one per dialect) from a single
 * spec body. Each block runs against a fresh database engine and the spec body
 * receives the dialect param so it can thread `{ databaseEngine: dialect }`
 * into `startServerWithSchema(schema, opts)`.
 *
 * ADR-016 alignment: SQLite dynamic-table default ids are `INTEGER PRIMARY KEY
 * AUTOINCREMENT`, matching Postgres `SERIAL`, so `WHERE id = 1` style assertions hold
 * on both dialects.
 *
 * Scope: wrap only `@regression` workflows. Individual `@spec` tests are not
 * parameterized: each wrapped test runs twice, and the `@spec` tests are too
 * many to double within the CI runtime budget.
 *
 * Usage:
 * ```ts
 * import { eachDialect } from '@/specs/fixtures'
 *
 * eachDialect('My feature workflow', (dialect) => {
 *   test('APP-MY-FEATURE-REGRESSION: ...', { tag: ['@regression', '@domain:x'] },
 *     async ({ startServerWithSchema, request }) => {
 *       await startServerWithSchema(
 *         { name: 'test-app', tables: [...] },
 *         { databaseEngine: dialect }
 *       )
 *       // assertions...
 *     })
 * })
 * ```
 */

import { test } from '../fixtures'

export type DatabaseDialect = 'postgres' | 'sqlite'

const DIALECTS: readonly DatabaseDialect[] = ['postgres', 'sqlite']

export const eachDialect = (title: string, build: (dialect: DatabaseDialect) => void): void => {
  for (const dialect of DIALECTS) {
    // Block-form arrow (not `() => build(dialect)`) — Playwright's
    // `playwright/valid-describe-callback` lint rule forbids implicit returns
    // from describe callbacks (a Promise return would silently break test
    // discovery; the rule guards against accidental async describe bodies).
    test.describe(`${title} [${dialect}]`, () => {
      build(dialect)
    })
  }
}
