/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { NotFoundError } from '@/domain/errors'
import {
  mayCreateIn,
  mayDeleteIn,
  mayWriteBeside,
} from '@/domain/models/app/auth/organization-reach-service'

/**
 * Refuse a create whose caller works in no organisation: the operator's staff
 * read every one and write in none, a person of no organisation has nowhere to
 * file a record, and an automation serving every organisation names one first.
 * Answered as a record that is not there. The engine fills the organisation of
 * every record it creates, so there is nothing a caller could send instead.
 *
 * Every program that inserts a row of an app's table asks it, before it reads
 * or writes anything. Free for an app serving no organisation.
 */
export const refuseUnownedCreate = (
  tableName: string
): Effect.Effect<void, NotFoundError, OrganizationBoundary> =>
  Effect.flatMap(OrganizationBoundary, (reach) =>
    mayCreateIn(reach, tableName)
      ? Effect.void
      : Effect.fail(new NotFoundError(`No organisation to create a record of "${tableName}" in`))
  ).pipe(Effect.withSpan('tables.refuse-unowned-create', { attributes: { tableName } }))

/**
 * Whether the caller may add something about a record of `tableName` (a comment,
 * a share): staff, who read the records of every organisation, may not. Answered
 * by its callers as a record that is not there.
 */
export const writesBesideRecordsOf = (
  tableName: string
): Effect.Effect<boolean, never, OrganizationBoundary> =>
  Effect.map(OrganizationBoundary, (reach) => mayWriteBeside(reach, tableName)).pipe(
    Effect.withSpan('tables.writes-beside-records-of', { attributes: { tableName } })
  )

/**
 * Whether the records of `tableName` may be deleted on their own. The one
 * describing an organisation goes with it, so deleting it finds no record,
 * whoever asks. Every program that deletes a row of an app's table asks it.
 */
export const deletesRecordsOf = (
  tableName: string
): Effect.Effect<boolean, never, OrganizationBoundary> =>
  Effect.map(OrganizationBoundary, (reach) => mayDeleteIn(reach, tableName)).pipe(
    Effect.withSpan('tables.deletes-records-of', { attributes: { tableName } })
  )
