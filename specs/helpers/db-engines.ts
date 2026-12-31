/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { requestedE2eDatabase } from '../../scripts/lib/e2e-database'

/**
 * The database engines a spec can opt into via the `databaseEngine` option of
 * `startServerWithSchema`.
 *
 * Use this constant to drive cross-engine spec loops so a single behavioral
 * assertion is verified against both PostgreSQL and SQLite without duplicating
 * the test body:
 *
 * @example
 * ```typescript
 * import { DB_ENGINES } from '@/specs/helpers/db-engines'
 *
 * for (const engine of DB_ENGINES) {
 *   test(`records round-trip on ${engine}`, async ({ startServerWithSchema }) => {
 *     await startServerWithSchema({ name: 'app', tables: [...] }, { databaseEngine: engine })
 *     // ...assertions identical for both engines
 *   })
 * }
 * ```
 *
 * Cross-engine loops are strictly opt-in: the default `databaseEngine` remains
 * `'postgres'`, so a spec that does not import this constant is unaffected.
 */
export const DB_ENGINES = ['postgres', 'sqlite'] as const

/**
 * A single database engine literal — `'postgres'` or `'sqlite'`.
 *
 * @public The companion type of {@link DB_ENGINES}, for a test body that loops over
 * both engines.
 */
export type DbEngine = (typeof DB_ENGINES)[number]

/**
 * How a test that loops over {@link DB_ENGINES} in an in-process file boots `engine`.
 *
 * The engine is always named, so `E2E_DATABASE` moves neither turn of the loop. A worker's own
 * process is bound to the first engine it boots, so only the default one boots inside it.
 */
export const bootNaming = (engine: DbEngine) =>
  engine === (requestedE2eDatabase(process.env) ?? 'postgres')
    ? { databaseEngine: engine }
    : { databaseEngine: engine, mode: 'spawn' as const }
