/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whom a `user` field may name in an app serving several customer
 * organisations: the write-side half of what a picker offers. A write that
 * newly names somebody of another organisation is refused exactly as one naming
 * an account nobody has, before anything is written, so the answer never says
 * that the account exists. It runs inside the one link check every write road
 * shares (`refuseUnreadableLinkTargets`).
 *
 * - A person names herself and the people of the organisation she works in.
 * - Staff who belong to no organisation are not offered to a customer, so she
 *   does not name them on her own records. The engine's own work does (an
 *   automation nobody started by hand), and so may anyone on a record of a
 *   shared table, which staff read.
 * - What the record already holds stays: an edit form sending every field back
 *   saves, whoever has left since.
 *
 * Cost: one read for every account the whole write names (a batch included);
 * the roles and the held row are read only for a write that would be refused.
 * An app serving no organisation, and a caller nothing limits, read nothing.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { DatabaseError, ForeignKeyViolationError } from '@/domain/errors'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { newlyNamedAccounts } from '@/domain/models/app/tables/fields/field-types/user/user-field-candidates-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { isUserListField } from '@/domain/models/app/tables/user-list-field-service'
import type { LinkTargetWrite } from './link-target-check'
import type { AuthDatabaseError } from '@/application/ports/repositories/auth/auth-repository'
import type { TableReadError } from '@/application/ports/repositories/tables/table-repository'
import type { App } from '@/domain/models/app'

/** How many account ids one read names, far below both engines' parameter ceilings. */
const PEOPLE_CHUNK = 500

/** People a write may name beside those its writer may: staff, or the owner of what she opens. */
export interface AlsoNameable {
  readonly people: readonly string[]
  /** Whether it may name anybody of staff. */
  readonly staff: boolean
}

/** The write whose people are judged. */
interface PeopleOfWrite {
  readonly app: App
  readonly tableName: string
  /** The account the write runs as, who may always name herself. */
  readonly userId: string
  /** Whether a person asks for it, rather than the engine on its own. */
  readonly byPerson: boolean
  /** Whom it may name besides; absent for every write but the opening of an organisation. */
  readonly also?: AlsoNameable | undefined
}

const personFieldsOf = (app: App, tableName: string) =>
  (findTableByName(app.tables, tableName)?.fields ?? []).filter((field) => field.type === 'user')

/** `read` over `ids` in bounded chunks. */
const inChunks = <A, E, R>(
  ids: readonly string[],
  read: (chunk: readonly string[]) => Effect.Effect<A, E, R>
): Effect.Effect<readonly A[], E, R> =>
  Effect.forEach(
    Array.from({ length: Math.ceil(ids.length / PEOPLE_CHUNK) }, (_, i) =>
      ids.slice(i * PEOPLE_CHUNK, (i + 1) * PEOPLE_CHUNK)
    ),
    read
  )

/** Those of `ids` whose role in the app is the administrator's. */
const staffAmong = Effect.fnUntraced(function* (app: App, ids: readonly string[]) {
  const auth = yield* AuthRepository
  const roles = yield* inChunks(ids, auth.getUserRoles)
  return roles
    .flatMap((read) => [...read])
    .flatMap(([id, role]) => (isAdminEquivalent(role, app) ? [id] : []))
})

const unreadPeople = (error: unknown) =>
  new DatabaseError('Failed to check which people are named', error)

/** Who names or writes to people: a person, or the engine on her behalf or on its own. */
interface PeopleCaller {
  readonly app: App
  /** The account it is done as, who always reaches herself. */
  readonly userId: string | undefined
  /** Whether a person asks for it, rather than the engine on its own. */
  readonly byPerson: boolean
}

/**
 * Those of `ids` inside the organisation the caller works in, staff with them
 * where `withStaff` says so, or `'all'` when nothing limits the caller. THE one
 * rule of whom a customer's person, and a run of hers, may name or write to.
 */
const peopleInside = Effect.fnUntraced(function* (
  { app, userId, byPerson }: PeopleCaller,
  ids: readonly string[],
  withStaff: (tables: ReadonlySet<string>) => boolean
) {
  const reach = yield* OrganizationBoundary
  const limited = reach.kind === 'one' || (reach.kind === 'none' && byPerson)
  const others = [...new Set(ids)].filter((id) => id !== userId)
  if (!limited || others.length === 0) return 'all' as const
  const auth = yield* AuthRepository
  const colleagues = yield* inChunks(others, auth.colleaguesAmong)
  const own = userId === undefined ? [] : [userId]
  const known = new Set([...own, ...colleagues.flatMap((read) => [...read])])
  const rest = others.filter((id) => !known.has(id))
  if (rest.length === 0 || !withStaff(reach.tables)) return known
  return new Set([...known, ...(yield* staffAmong(app, rest))])
}, Effect.mapError(unreadPeople))

/** Those of `ids` the write may name, or `'all'` when nothing limits it. */
const nameableAmong = (write: PeopleOfWrite, ids: readonly string[]) => {
  const also = write.also?.people ?? []
  return peopleInside(
    write,
    ids.filter((id) => !also.includes(id)),
    (tables) =>
      !write.byPerson ||
      write.also?.staff === true ||
      !tables.has(sanitizeTableName(write.tableName))
  ).pipe(Effect.map((inside) => (inside === 'all' ? inside : new Set([...inside, ...also]))))
}

/**
 * Those of `ids` a run writes to (a notification): the people of the
 * organisation it works in and staff, who read every record. Everybody where
 * nothing limits it: an app serving no organisation, a job serving every one,
 * and an automation nobody started that works in none. Staff and nobody else,
 * wherever it works, where it writes about a closed organisation's record.
 *
 * Cost: one read for all of `ids`, and one more for the roles of those who are
 * not of the organisation. Nothing is read where nothing limits it, and the
 * roles alone where it writes to staff only.
 */
export const keepPeopleWrittenTo = Effect.fn('tables.keep-people-written-to')(function* (
  caller: PeopleCaller & { readonly staffAlone: boolean },
  ids: readonly string[]
) {
  if (caller.staffAlone) {
    return yield* staffAmong(caller.app, ids).pipe(Effect.mapError(unreadPeople))
  }
  const reached = yield* peopleInside(caller, ids, () => true)
  return reached === 'all' ? ids : ids.filter((id) => reached.has(id))
})

type Fields = Readonly<Record<string, unknown>>

/** The accounts `fields` newly names under `name`, those `held` already names aside. */
const peopleNamed = (fields: Fields, name: string, held?: Fields | null): readonly string[] =>
  Object.hasOwn(fields, name) ? newlyNamedAccounts(fields[name], held?.[name]) : []

/** The first field `write` names an outsider in, the row it changes read only if needed. */
const refusedFieldOf = (
  write: LinkTargetWrite,
  names: readonly string[],
  nameable: ReadonlySet<string>
): Effect.Effect<string | undefined, TableReadError, OrganizationBoundary> =>
  Effect.gen(function* () {
    const namesOutsider = (name: string, held?: Fields | null): boolean =>
      peopleNamed(write.fields, name, held).some((id) => !nameable.has(id))
    const suspects = names.filter((name) => namesOutsider(name))
    if (suspects.length === 0 || write.held === undefined) return suspects[0]
    const held = yield* write.held
    return suspects.find((name) => namesOutsider(name, held))
  })

/**
 * Refuse the write when a `user` field is newly given somebody its writer may
 * not name, with the failure an account nobody has receives.
 */
export const refusePeopleOutside = (
  input: PeopleOfWrite & { readonly writes: readonly LinkTargetWrite[] }
): Effect.Effect<
  void,
  ForeignKeyViolationError | DatabaseError | TableReadError,
  AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const { app, tableName, writes } = input
    const names = personFieldsOf(app, tableName).map(({ name }) => name)
    const ids = writes.flatMap(({ fields }) => names.flatMap((name) => peopleNamed(fields, name)))
    if (ids.length === 0) return
    const nameable = yield* nameableAmong(input, ids)
    if (nameable === 'all') return
    const refused = yield* Effect.forEach(writes, (write) => refusedFieldOf(write, names, nameable))
    const field = refused.find((name) => name !== undefined)
    if (field === undefined) return
    return yield* Effect.fail(
      new ForeignKeyViolationError(`referenced ${field} does not exist`, field)
    )
  }).pipe(Effect.withSpan('tables.refuse-people-outside'))

/**
 * `rows` without the people their writer may not name: what a copy may carry,
 * judged as {@link refusePeopleOutside} refuses a write by, so copying a record
 * that names somebody who has left copies the rest of it.
 */
export const keepNameablePeople = (
  input: PeopleOfWrite & { readonly rows: readonly Fields[] }
): Effect.Effect<readonly Fields[], DatabaseError, AuthRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    const { app, tableName, rows } = input
    const fields = personFieldsOf(app, tableName)
    const ids = rows.flatMap((row) => fields.flatMap(({ name }) => peopleNamed(row, name)))
    const nameable = ids.length === 0 ? 'all' : yield* nameableAmong(input, ids)
    if (nameable === 'all') return rows
    return rows.map((row) =>
      fields.reduce<Fields>((kept, field) => {
        const { name } = field
        const people = peopleNamed(kept, name)
        const named = people.filter((id) => nameable.has(id))
        if (named.length === people.length) return kept
        // A single person she may not name is left out, as a create omitting it leaves it.
        return isUserListField(field)
          ? { ...kept, [name]: named }
          : Object.fromEntries(Object.entries(kept).filter(([key]) => key !== name))
      }, row)
    )
  }).pipe(Effect.withSpan('tables.keep-nameable-people'))

/**
 * Those of `people` who may read a record of the organisation the caller works
 * in: its own people, and staff. Everybody on a shared table, whose records are
 * nobody's, and wherever nothing limits the caller.
 */
export const keepPeopleOfRecord = <P extends { readonly id: string }>(
  { app, table }: { readonly app: App; readonly table: { readonly name: string } },
  people: readonly P[],
  roleOf: (userId: string) => string
): Effect.Effect<readonly P[], AuthDatabaseError, AuthRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    const reach = yield* OrganizationBoundary
    if (reach.kind !== 'one' || !reach.tables.has(sanitizeTableName(table.name))) return people
    const judged = people.filter(({ id }) => !isAdminEquivalent(roleOf(id), app))
    if (judged.length === 0) return people
    const auth = yield* AuthRepository
    const inside = yield* auth.colleaguesAmong(judged.map(({ id }) => id))
    return people.filter((person) => !judged.includes(person) || inside.has(person.id))
  }).pipe(Effect.withSpan('tables.keep-people-of-record'))
