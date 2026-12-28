/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A seed run that would write into a table frozen by an approval request is
 * refused before it writes anything, in any table.
 *
 * The lock refuses the frozen table's first row on its own, but by then the
 * tables before it in seed order are written: a partial seed. So in `if-empty`
 * and `upsert` the run lists the tables it would write (in `if-empty` a table
 * already holding rows is skipped, so it is not listed; `--table` has already
 * narrowed the plan) and refuses the run when any of them is frozen, naming the
 * first in seed order. `replace` empties the tables it seeds, which ends their
 * freeze (`seed-reset-record-locks.ts`), so it is never refused here.
 */

import { tablesFrozenAmong } from '@/infrastructure/database/seed-reset-record-locks'
import { countRows } from './table-rows'
import { SeedWriteError } from './write-error'
import type { SeedPlan } from '@/application/use-cases/seed/seed-plan'
import type { SeedMode } from '@/domain/models/seed'
import type { TenantDatabase } from '@/infrastructure/database/table-queries/statement/tenant-relation'

/** The refusal of a run that would write into the frozen table `name`. */
export const frozenTableRefusal = (name: string): string =>
  `Table '${name}' is awaiting approval, so nothing was seeded. Cancel the run that raised the request, or seed with --mode replace.`

/** The tables the run would write, in seed order. */
const tablesWritten = async (
  database: TenantDatabase,
  plan: SeedPlan,
  mode: SeedMode
): Promise<readonly string[]> => {
  if (mode !== 'if-empty') return plan.order
  const counts = await Promise.all(plan.order.map((name) => countRows(database, name)))
  return plan.order.filter((_, index) => counts[index] === 0)
}

/**
 * Refuse the run, before its first write, when a table it would write is
 * frozen. Throws {@link SeedWriteError}; resolves when the run may go ahead.
 */
export const refuseFrozenTables = async (
  database: TenantDatabase,
  plan: SeedPlan,
  mode: SeedMode
): Promise<void> => {
  // Replacing the rows of one organisation leaves the table's freeze as it is.
  if (mode === 'replace' && database.dialect.reach.kind !== 'one') return
  const written = await tablesWritten(database, plan, mode)
  const frozen = await tablesFrozenAmong(database, written)
  const first = written.find((name) => frozen.has(name))
  if (first !== undefined) throw new SeedWriteError(frozenTableRefusal(first))
}
