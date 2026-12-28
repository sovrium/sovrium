/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The write-side half of a `user` field's `candidates`: a write that newly
 * names an account whose stored role is not listed, or a banned one, is
 * refused before anything is written. It runs inside the one link check every
 * write road shares (`refuseUnreadableLinkTargets`), so the records API's
 * create, update, batch and upsert, a form's submission and an automation's
 * record step are judged alike, an administrator included: the rule is the
 * business's, not a permission.
 *
 * Only what the write NEWLY names is judged. The account a record already
 * holds — one id, or any id of a held list — is kept, even when that person is
 * no longer a candidate, so an edit form that sends every field back saves.
 *
 * The refusal is the one a missing account receives (`ForeignKeyViolationError`
 * naming the field, answered `400 VALIDATION_ERROR`): a writer cannot tell an
 * account outside the field's roles from one that does not exist, so the
 * write is no oracle for anyone's role.
 *
 * Cost: one read of the stored roles and one of who may act, for every account
 * the whole write names (a batch included), in bounded chunks; the held row is
 * read only for a write that would otherwise be refused.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DatabaseError, ForeignKeyViolationError } from '@/domain/errors'
import {
  candidateFieldsOf,
  isCandidateAccount,
  newlyNamedAccounts,
  type CandidateField,
} from '@/domain/models/app/tables/fields/field-types/user/user-field-candidates-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import type { LinkTargetWrite } from './link-target-check'
import type { TableReadError } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

/** How many account ids one standing read names, far below both engines' parameter ceilings. */
const STANDING_CHUNK = 500

/** An account's standing as the rule judges it. */
type Standing = { readonly role: string | undefined; readonly active: boolean }

/** The stored role and whether each of `ids` may still act, in bounded chunks. */
const standingsOf = (
  ids: readonly string[]
): Effect.Effect<ReadonlyMap<string, Standing>, DatabaseError, AuthRepository> =>
  Effect.gen(function* () {
    const auth = yield* AuthRepository
    const chunks = Array.from({ length: Math.ceil(ids.length / STANDING_CHUNK) }, (_, i) =>
      ids.slice(i * STANDING_CHUNK, (i + 1) * STANDING_CHUNK)
    )
    const read = yield* Effect.forEach(chunks, (chunk) =>
      Effect.all([auth.getUserRoles(chunk), auth.activeUserIdsOf(chunk)])
    ).pipe(
      Effect.mapError(
        (error) => new DatabaseError('Failed to check who a user field may name', error)
      )
    )
    return new Map(
      read.flatMap(([roles, active]) =>
        [...active].map((id) => [id, { role: roles.get(id), active: true }] as const)
      )
    )
  })

/** The accounts `write` names under `field` that are not candidates, the held value aside. */
const outsiders = (
  write: LinkTargetWrite,
  field: CandidateField,
  standings: ReadonlyMap<string, Standing>,
  held: Readonly<Record<string, unknown>> | null | undefined
): readonly string[] =>
  Object.hasOwn(write.fields, field.name)
    ? newlyNamedAccounts(write.fields[field.name], held?.[field.name]).filter(
        (id) => !isCandidateAccount(field.roles, standings.get(id))
      )
    : []

/** The first candidate field `write` names an outsider in, the row it changes read only if needed. */
const refusedFieldOf = (
  write: LinkTargetWrite,
  fields: readonly CandidateField[],
  standings: ReadonlyMap<string, Standing>
): Effect.Effect<string | undefined, TableReadError, OrganizationBoundary> =>
  Effect.gen(function* () {
    const suspects = fields.filter(
      (field) => outsiders(write, field, standings, undefined).length > 0
    )
    if (suspects.length === 0) return undefined
    const held = write.held === undefined ? undefined : yield* write.held
    return suspects.find((field) => outsiders(write, field, standings, held).length > 0)?.name
  })

/**
 * Refuse the write when a `user` field limiting who it may hold
 * (`candidates`) is newly given an account outside its roles, or a banned
 * one. Reads nothing when the table has no such field or the write names none.
 */
export const refuseNonCandidateAccounts = (
  app: App,
  tableName: string,
  writes: readonly LinkTargetWrite[]
): Effect.Effect<
  void,
  ForeignKeyViolationError | DatabaseError | TableReadError,
  AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const fields = candidateFieldsOf(findTableByName(app.tables, tableName)?.fields)
    if (fields.length === 0) return
    const ids = [
      ...new Set(
        writes.flatMap((write) =>
          fields.flatMap((field) =>
            Object.hasOwn(write.fields, field.name)
              ? newlyNamedAccounts(write.fields[field.name], undefined)
              : []
          )
        )
      ),
    ]
    if (ids.length === 0) return
    const standings = yield* standingsOf(ids)
    const refused = yield* Effect.forEach(writes, (write) =>
      refusedFieldOf(write, fields, standings)
    )
    const field = refused.find((name) => name !== undefined)
    if (field === undefined) return
    return yield* Effect.fail(
      new ForeignKeyViolationError(`referenced ${field} does not exist`, field)
    )
  }).pipe(Effect.withSpan('tables.refuse-non-candidate-accounts'))
