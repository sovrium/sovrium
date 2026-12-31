/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whose each record is, said to staff who read those of every customer: the
 * names beside the records of an answer, and the one organisation a list is
 * kept to. Nothing here reads a statement for anyone else, on a table every
 * organisation shares, or in an app serving none.
 */

import { Effect } from 'effect'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { ERASED_ORGANIZATIONS } from '@/domain/models/app/auth/erased-organizations-service'
import { isStaffAmongCustomers } from '@/domain/models/app/auth/organization-reach-service'
import {
  ORGANIZATION_COLUMN,
  ORGANIZATION_RECORD_KEY,
} from '@/domain/models/app/auth/organizations-service'

/** A record as an answer carries it, its organisation among its fields. */
interface AnsweredRecord {
  readonly fields: Readonly<Record<string, unknown>>
}

/** The name of each organisation of an answer, by its id; `null` once it is erased. */
export type OrganizationNames = Readonly<Record<string, string | null>>

const idsOf = (records: readonly AnsweredRecord[]): readonly string[] => [
  ...new Set(
    records.flatMap(({ fields }) => {
      const id = fields[ORGANIZATION_RECORD_KEY]
      return typeof id === 'string' && id !== '' ? [id] : []
    })
  ),
]

/**
 * The name of each organisation `records` belong to, read as it is now in one
 * statement, or `undefined` for a caller who is told none.
 */
export const organizationNamesOf = Effect.fn('tables.organization-names-of')(function* (
  tableName: string,
  records: readonly AnsweredRecord[]
) {
  if (!isStaffAmongCustomers(yield* OrganizationBoundary, tableName)) return undefined
  const ids = idsOf(records)
  if (ids.length === 0) return {} satisfies OrganizationNames
  const names = yield* OrganizationRepository.use((repository) => repository.namesOf(ids))
  return Object.fromEntries(ids.map((id) => [id, names.get(id) ?? null])) as OrganizationNames
})

/** The condition keeping a list to one organisation, as a filter's leaf. */
export interface OrganizationCondition {
  readonly field: string
  readonly operator: 'equals' | 'in'
  readonly value: string | readonly string[]
}

/**
 * The condition `asked` puts on a list of `tableName`: the id of an
 * organisation, or {@link ERASED_ORGANIZATIONS}. `undefined`, so no condition,
 * for a caller who does not read those of every organisation.
 */
export const organizationConditionOf = Effect.fn('tables.organization-condition-of')(function* (
  tableName: string,
  asked: string | undefined
) {
  if (asked === undefined || asked === '') return undefined
  if (!isStaffAmongCustomers(yield* OrganizationBoundary, tableName)) return undefined
  if (asked !== ERASED_ORGANIZATIONS) {
    return { field: ORGANIZATION_COLUMN, operator: 'equals', value: asked } as OrganizationCondition
  }
  const erased = yield* OrganizationRepository.use((repository) => repository.listErasedIds)
  return { field: ORGANIZATION_COLUMN, operator: 'in', value: erased } as OrganizationCondition
})
