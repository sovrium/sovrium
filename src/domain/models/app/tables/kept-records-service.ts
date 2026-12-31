/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { storedLinksAmong, type StoredLink } from '../auth/organization-erasure-service'
import { legalKeepPlanOf, type LegalKeepPlan } from './legal-keep-service'

/** The records of a table the law keeps for some years, as the erasure of an account reads them. */
export interface KeptRecords {
  readonly plan: LegalKeepPlan
  /** The links they hold to records of the app's own tables. */
  readonly links: readonly StoredLink[]
}

/**
 * What the law keeps of `tableName`; `undefined` for a table stating nothing,
 * and for one living in an outside database, where an erasure deletes nothing.
 */
export const keptRecordsOf = (
  tables: Parameters<typeof storedLinksAmong>[0] | undefined,
  tableName: string
): KeptRecords | undefined => {
  const stored = (tables ?? []).filter((table) => table.source === undefined)
  const plan = legalKeepPlanOf(stored.find(({ name }) => name === tableName))
  if (plan === undefined) return undefined
  return { plan, links: storedLinksAmong(stored).filter(({ from }) => from === tableName) }
}
