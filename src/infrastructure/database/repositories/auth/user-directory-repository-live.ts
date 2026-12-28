/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, asc, inArray, isNull, not, notInArray, or, sql } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import {
  UserDirectoryRepository,
  UserDirectoryDatabaseError,
  type UserDirectoryEntry,
  type UserDirectoryQuery,
} from '@/application/ports/repositories/auth/user-directory-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import {
  authTeamMembersTable,
  authUsersTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { Database } from '@/infrastructure/database/drizzle/layer'
import {
  notAnAgentAccount,
  worksWithCaller,
} from '@/infrastructure/database/sql/auth-user-predicates'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { containsInsensitive } from '@/infrastructure/database/sql/dialect-sql-helpers'
import {
  isMissingUserAccessTable,
  userAccessTableSql,
} from '@/infrastructure/database/sql/user-access-rows'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'
import type { SQL } from 'drizzle-orm'

/** Wrap a DB promise, adapting failures to UserDirectoryDatabaseError. */
const wrap = makeDbWrap((error) => new UserDirectoryDatabaseError({ cause: error }))

/** The two exclusions every directory read applies: agent accounts and banned ones. */
function pickable(users: Readonly<ReturnType<typeof authUsersTable>>) {
  return [notAnAgentAccount(users.email), or(isNull(users.banned), not(users.banned))] as const
}

/** The query's id narrowing as a condition, or none when it narrows nothing. */
function amongIdsCondition(
  users: Readonly<ReturnType<typeof authUsersTable>>,
  ids: UserDirectoryQuery['ids']
) {
  if (ids === undefined || ids.ids.length === 0) return undefined
  const distinct = [...new Set(ids.ids)]
  return ids.within ? inArray(users.id, distinct) : notInArray(users.id, distinct)
}

/**
 * The query's audience narrowing as a condition — a stored role among the
 * reading roles, or a group membership when groups can widen — or none when it
 * narrows nothing. `false` when it admits no one.
 */
function audienceCondition(
  db: PortableDb,
  users: Readonly<ReturnType<typeof authUsersTable>>,
  audience: UserDirectoryQuery['audience']
) {
  if (audience === undefined) return undefined
  const teamMembers = authTeamMembersTable()
  const arms = [
    ...(audience.roles.length > 0 ? [inArray(users.role, [...new Set(audience.roles)])] : []),
    ...(audience.teamMembers
      ? [inArray(users.id, db.select({ id: teamMembers.userId }).from(teamMembers))]
      : []),
  ]
  return arms.length === 0 ? false : or(...arms)
}

/**
 * The candidate narrowing of a `user` field's picker: the accounts whose stored
 * role is among `roles`, every role a bound parameter. An empty list admits no
 * one; no list narrows nothing.
 */
function rolesCondition(
  users: Readonly<ReturnType<typeof authUsersTable>>,
  roles: UserDirectoryQuery['roles']
) {
  if (roles === undefined) return undefined
  return roles.length === 0 ? false : inArray(users.role, [...new Set(roles)])
}

/**
 * The query's scope narrowing as a condition — the account holds a
 * `user_access` assignment of a scope table naming at least one record that an
 * assignment of `scope.userId` on the same table names too — or none when it
 * narrows nothing. `false` when it admits no one.
 *
 * Postgres stores `record_ids` as `TEXT[]` and tests the overlap with `&&`;
 * SQLite stores a JSON array and expands both sides with `json_each`. Every
 * value is bound; the aliases are fixed identifiers.
 */
function scopeCondition(
  dialect: Dialect,
  users: Readonly<ReturnType<typeof authUsersTable>>,
  scope: UserDirectoryQuery['scope']
) {
  if (scope === undefined) return undefined
  const slugs = [...new Set(scope.tableSlugs)]
  if (slugs.length === 0) return false
  const table = userAccessTableSql(dialect)
  const peer = sql.identifier('directory_scope_peer')
  const self = sql.identifier('directory_scope_self')
  const col = (alias: typeof peer, name: string) => sql`${alias}.${sql.identifier(name)}`
  const shared = sql`${col(peer, 'user_id')} = ${users.id} AND ${col(self, 'user_id')} = ${scope.userId} AND ${col(peer, 'table_slug')} = ${col(self, 'table_slug')} AND ${col(peer, 'table_slug')} IN (${sql.join(
    slugs.map((slug) => sql`${slug}`),
    sql`, `
  )})`
  return dialect.sql.byEngine({
    sqlite: () => {
      const peerIds = sql.identifier('directory_scope_peer_ids')
      const selfIds = sql.identifier('directory_scope_self_ids')
      return sql`EXISTS (SELECT 1 FROM ${table} AS ${peer}, json_each(${col(peer, 'record_ids')}) AS ${peerIds}, ${table} AS ${self}, json_each(${col(self, 'record_ids')}) AS ${selfIds} WHERE ${shared} AND ${peerIds}.${sql.identifier('value')} = ${selfIds}.${sql.identifier('value')})`
    },
    postgres: () =>
      sql`EXISTS (SELECT 1 FROM ${table} AS ${peer}, ${table} AS ${self} WHERE ${shared} AND ${col(peer, 'record_ids')} && ${col(self, 'record_ids')})`,
  })()
}

/**
 * The conditions a directory page adds to the pickable exclusions: the term,
 * the keyset cursor, the id, audience and scope narrowings, and whom the caller
 * works with — or `undefined` when one of them admits no one.
 */
function pageConditions(
  {
    db,
    dialect,
    reach,
  }: { readonly db: PortableDb; readonly dialect: Dialect; readonly reach: OrganizationReach },
  users: Readonly<ReturnType<typeof authUsersTable>>,
  { term, after, ids, audience, scope, roles }: UserDirectoryQuery
) {
  // Within no one is no one.
  if (ids?.within === true && ids.ids.length === 0) return undefined
  const narrowings = [
    audienceCondition(db, users, audience),
    scopeCondition(dialect, users, scope),
    rolesCondition(users, roles),
  ]
  const colleagues = worksWithCaller(db, reach)
  if (narrowings.includes(false) || colleagues === 'nobody') return undefined
  // Keyset on the ORDER BY: strictly after `(lower(name), id)` of the previous
  // page's last entry. Both values are bound parameters.
  const afterCursor = after
    ? sql`(lower(${users.name}) > lower(${after.name}) OR (lower(${users.name}) = lower(${after.name}) AND ${users.id} > ${after.id}))`
    : undefined
  return [
    term ? containsInsensitive(users.name, term) : undefined,
    afterCursor,
    amongIdsCondition(users, ids),
    ...narrowings,
    colleagues,
  ].filter((condition): condition is SQL => condition !== undefined && condition !== false)
}

/** One page of the directory, as the caller `on` reaches it. */
async function readPage(
  on: { readonly db: PortableDb; readonly dialect: Dialect; readonly reach: OrganizationReach },
  query: UserDirectoryQuery
): Promise<readonly UserDirectoryEntry[]> {
  const users = authUsersTable()
  const conditions = pageConditions(on, users, query)
  // A narrowing that admits no one is answered without touching the store.
  if (conditions === undefined) return []
  try {
    const rows = await on.db
      .select({ id: users.id, name: users.name, image: users.image })
      .from(users)
      .where(and(...pickable(users), ...conditions))
      .orderBy(asc(sql`lower(${users.name})`), asc(users.id))
      .limit(query.limit)
    return rows.map(toEntry)
  } catch (error) {
    // A scope narrowing over a store with no assignments table shares
    // no record with anyone, so it lists no one.
    if (query.scope !== undefined && isMissingUserAccessTable(error)) return []
    throw error
  }
}

function toEntry(row: {
  readonly id: unknown
  readonly name: string | null
  readonly image: string | null
}): UserDirectoryEntry {
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    image: row.image ?? null,
  }
}

/**
 * User Directory Repository Implementation.
 *
 * One Drizzle query-builder select, shaped by five predicates:
 *
 *   - **not an agent** ({@link notAnAgentAccount}). AI agents are mirrored into
 *     the auth user table with `@agents.sovrium.local` addresses so they inherit
 *     RBAC. They are accounts, not people, and a naive directory leaks them into
 *     a human picker. The rule and its rationale now live in one shared module
 *     because two sibling admin reads went to the auth table directly and each
 *     had to remember it independently — one of them did not.
 *   - **not banned.** A banned account keeps its row; offering it as an assignee
 *     would name someone who can no longer act. `banned` is nullable, so the
 *     NULL arm is explicit — `not(banned)` alone would drop every account that
 *     never had the column written.
 *   - **matches the term**, when one was supplied.
 *   - **shares a scope record**, when the caller asks for it
 *     ({@link scopeCondition}): in an app declaring `auth.scopeTables`, a
 *     non-admin reader is listed only the accounts whose `user_access`
 *     assignments name a record of a scope table her own assignments name too.
 *     That is the app's own partition, read from its assignments.
 *   - **works where the caller does** ({@link worksWithCaller}), in an app
 *     serving several customer organisations (`auth.organizations`): a person is
 *     offered the people of the organisation she works in, somebody working in
 *     none is offered nobody, and staff everybody.
 *
 * An app without that key has no membership filter, on purpose. The one
 * organisation it holds is the engine's, for its groups: every account is
 * enrolled in it at sign-up, and an enrolment that fails is swallowed. A filter
 * on it would limit nothing, and would leave out of every picker, silently, the
 * person whose enrolment had failed. It would not leave the agents out either:
 * they are enrolled like everyone else.
 *
 * `email` is never selected. See the port's {@link UserDirectoryEntry}.
 */
export const UserDirectoryRepositoryLive = Layer.effect(
  UserDirectoryRepository,
  Effect.map(Database, ({ client: db, dialect }) =>
    UserDirectoryRepository.of({
      listPickableUsers: (query) =>
        Effect.flatMap(OrganizationBoundary, (reach) =>
          wrap(() => readPage({ db, dialect, reach }, query))
        ),
      findPickableUsersByIds: (ids) =>
        wrap(async (): Promise<readonly UserDirectoryEntry[]> => {
          if (ids.length === 0) return []
          const users = authUsersTable()
          const rows = await db
            .select({ id: users.id, name: users.name, image: users.image })
            .from(users)
            .where(and(...pickable(users), inArray(users.id, [...new Set(ids)])))
          return rows.map(toEntry)
        }),
    })
  )
)
