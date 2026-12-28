/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { OnlinePeople } from '@/application/ports/services/online-people'
import { listDirectoryPage } from '@/application/use-cases/auth/user-directory-page'
import { lastSeenOfProgram } from '@/application/use-cases/auth/user-presence-programs'
import {
  getUserAccessRoles,
  getUserGroups,
  tableEffectiveRoles,
} from '@/application/use-cases/tables/user-groups'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { parseJsonRecord } from '@/domain/kernel/format/json-text'
import { userDirectoryResponseSchema } from '@/domain/models/api/admin/user-directory'
import { ApiErrorCode } from '@/domain/models/api/error'
import { SEARCH_TERM_MAX_LENGTH } from '@/domain/models/api/search-term'
import { LIST_PARAMETER_MAX_LENGTH } from '@/domain/models/api/tables/list-parameter-bounds'
import { EXACT_MATCH_MAX_LENGTH } from '@/domain/models/api/text-parameter-bounds'
import {
  hasCreatePermissionForRoles,
  hasUpdatePermissionForRoles,
} from '@/domain/models/app/auth/permission-evaluator-service'
import { seesPresence } from '@/domain/models/app/auth/presence-audience-service'
import { forbiddenWriteFields } from '@/domain/models/app/tables/field-write-permission-service'
import {
  appListsUserDirectory,
  pickedPersonFieldNames,
} from '@/domain/models/app/tables/fields/field-types/user/user-directory-need-service'
import { candidateRolesOf } from '@/domain/models/app/tables/fields/field-types/user/user-field-candidates-service'
import { logError } from '@/infrastructure/logging/logger'
import { callerAdministers } from '@/presentation/api/runtime/administrator-door'
import { errorBody, notFound, unauthorized } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext, requestLogAttributes } from '@/presentation/api/runtime/context-helpers'
import { respondWith, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import { queryBoundsRefusal } from '@/presentation/api/runtime/text-parameter-refusal'
import type { App } from '@/domain/models/app'
import type { Context, Hono } from 'hono'

/**
 * `GET /api/users/directory` — the candidate source for a `user` field picker.
 *
 * A `user` field holds Better Auth account ids; the only candidate
 * configuration it declares is `candidates.roles`, which a picker reaches by
 * naming its field (below). Before this endpoint the
 * SSR `UserInput` rendered an EMPTY `<select>` under a JSDoc promising that
 * "the runtime populates `<option>` entries on hydration" — no consumer of that
 * marker existed. This is that runtime.
 *
 * ## What it returns, and what it refuses to return
 *
 * `{ id, name, image }`. **Never `email`.**
 *
 * `name` is user-supplied and non-unique, so two people called "Jean Martin"
 * are indistinguishable from the label alone. `image` is the disambiguator:
 * it is already on the user row, it is nullable, and it fails SOFT — two
 * identical names with no avatars are merely ambiguous. Email fails HARD: it
 * would make every signed-in account's address readable by every other signed-in
 * account, permanently, to solve a display problem. A picker needs a label, not
 * an address.
 *
 * A `user` field is unusable without this list, so the exposure — a signed-in
 * user who may pick a person can enumerate display names — is the price of the
 * feature, and it is exactly why the body must not carry email.
 *
 * ## Who it answers
 *
 * Only a caller with a NEED to pick a person: she may create or update records
 * of a table holding a `user` field she may write — her field permissions
 * honoured, as the records API honours them — or her role is shown presence,
 * or a page of the app lists the directory (a need every signed-in caller
 * shares). A `created-by` or `updated-by` field gives no such need: the engine
 * fills it. Anyone else signed in is answered the standard `404`, as if the
 * list did not exist for her.
 *
 * ## Whom it lists
 *
 * In an app that declares `auth.scopeTables`, a caller whose role is not
 * admin-equivalent is listed only the accounts sharing at least one record of
 * the same scope table with her through their `user_access` assignments —
 * herself included when she holds one; a caller holding none is listed no one.
 * The narrowing is part of the query, so the presence filter and `?q=` search
 * reach no one outside it either. An admin-equivalent role, and every caller of
 * an app without scope tables, is listed every pickable account.
 *
 * In an app that declares `auth.organizations`, a caller working in one is
 * listed the people of that organisation alone, one working in none nobody,
 * and staff everybody: a condition of the same query.
 *
 * A picker serving one field names it, `?table=<table>&field=<field>`: the
 * listing then narrows to that field's `candidates` roles, inside whatever the
 * caller may list. Naming a field she may not write, a field that is not a
 * `user` field, or a table or field the app does not have is answered the
 * 404, before anyone is read. Entries never carry a role.
 *
 * ## Where the query lives
 *
 * In `UserDirectoryRepositoryLive`, not here. Which accounts are pickable
 * (agents excluded, banned excluded), whose
 * organisation they belong to, and why the case-insensitive match is spelled
 * `lower(…) LIKE lower(…)` rather than `ILIKE` are all documented with the
 * implementation, because they are statements about the store's rows.
 *
 * This route keeps only what a route owns: the session gate, the `?limit=`
 * bound, and the status code.
 *
 * ## The cap is PERFORMANCE, not a security control
 *
 * `?limit=` is bounded and `?q=` searches server-side purely so a large
 * directory costs one small page instead of the whole table. Neither is a
 * confidentiality measure and neither should ever be cited as one: a caller who
 * may read one page may read every page by asking again. Documenting a page cap
 * as a safeguard is how a false guarantee gets built on top of it. Search is
 * net-neutral for exposure — it trades bulk dumping for targeted probing.
 *
 * ## 401, not 404
 *
 * An unauthenticated caller gets **401**, checked first, so a visitor learns
 * only that the list needs a session. A signed-in caller with no need gets the
 * 404 above.
 */

/** Default page size. Performance, not a boundary — see the module docblock. */
const DEFAULT_LIMIT = 20

/** Ceiling on `?limit=`. Performance, not a boundary — see the module docblock. */
const MAX_LIMIT = 100

function resolveLimit(raw: string | undefined): number {
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_LIMIT
  return Math.min(Math.floor(parsed), MAX_LIMIT)
}

/** One person's presence facts as a reader shown presence reads them. */
type PresenceFacts = { readonly online: boolean; readonly lastSeen?: string | null }

/** Whether the reader's role is in `auth.presence.visibleTo`, so she is shown presence. */
const isShownPresence = (app: App, readerId: string) =>
  Effect.gen(function* () {
    if (app.auth?.presence === undefined) return false
    const role = yield* Effect.result(getUserRole(readerId, app))
    return role._tag === 'Success' && seesPresence(app, { role: role.success, signedIn: true })
  })

/**
 * Whether the reader may write at least one of the `user` fields `fieldsOf`
 * names in one of `tables`: she may create or update records of the table —
 * judged by the records API's own evaluators, over her role, her groups and,
 * under row-level rules, her assignment roles for the table — and her role and
 * groups may write the field. A reader whose identity cannot be read may write
 * none.
 */
const writesPersonField = (
  app: App,
  readerId: string,
  tables: readonly NonNullable<App['tables']>[number][],
  fieldsOf: (table: NonNullable<App['tables']>[number]) => readonly string[]
) =>
  Effect.gen(function* () {
    if (tables.length === 0) return false
    const underRowRules = tables.some((table) => table.rowLevelPermissions !== undefined)
    // effect-swallow: a caller whose identity cannot be read shows no need; she is answered the 404.
    const identity = yield* Effect.result(
      Effect.all([
        getUserRole(readerId, app),
        getUserGroups(readerId),
        underRowRules ? getUserAccessRoles(readerId) : Effect.succeed([] as readonly string[]),
      ])
    )
    if (identity._tag === 'Failure') return false
    const [role, groups, accessRoles] = identity.success
    return tables.some((table) => {
      const roles = tableEffectiveRoles(table, { role, groups, accessRoles })
      const writesRecords =
        hasCreatePermissionForRoles(table, roles, app) ||
        hasUpdatePermissionForRoles(table, roles, app)
      return (
        writesRecords &&
        fieldsOf(table).some(
          (field) =>
            forbiddenWriteFields(app, table.name, { role, groups }, { [field]: true }).length === 0
        )
      )
    })
  })

/**
 * Whether the reader needs the directory to pick a person, other than through
 * presence: a page of the app lists it, or she may write a `user` field of a
 * table ({@link writesPersonField}).
 */
const needsDirectory = (app: App, readerId: string) =>
  Effect.gen(function* () {
    if (appListsUserDirectory(app)) return true
    const tables = (app.tables ?? []).filter((table) => pickedPersonFieldNames(table).length > 0)
    return yield* writesPersonField(app, readerId, tables, pickedPersonFieldNames)
  })

/**
 * The narrowing a picker asks for with `?table=<table>&field=<field>`: the
 * candidate roles of that `user` field (`undefined` when it names none),
 * `'refused'` when the table or the field does not exist, the field is no
 * `user` field, or the reader may not write it — answered the 404, before
 * anyone is read — and `'none'` when the request names no field. Naming a
 * field only ever narrows: it never lists anyone the reader could not list.
 */
const fieldNarrowingOf = (c: Context, app: App, readerId: string) =>
  Effect.gen(function* () {
    const tableName = c.req.query('table')
    const fieldName = c.req.query('field')
    if (tableName === undefined && fieldName === undefined) return 'none' as const
    const table = (app.tables ?? []).find((candidate) => candidate.name === tableName)
    const field = table?.fields.find((candidate) => candidate.name === fieldName)
    if (table === undefined || field === undefined || field.type !== 'user') {
      return 'refused' as const
    }
    const writes = yield* writesPersonField(app, readerId, [table], () => [field.name])
    return writes ? { roles: candidateRolesOf(field) } : ('refused' as const)
  })

/**
 * The scope narrowing of the reader's listing: in an app declaring
 * `auth.scopeTables`, the accounts sharing a scope record with her — unless she
 * administers the app (`callerAdministers`). `undefined` when the listing is not narrowed. A
 * role that cannot be read narrows: the listing then shows only who shares a
 * record with her, never more.
 */
const scopeOf = (c: Context, app: App, readerId: string) =>
  Effect.gen(function* () {
    const tableSlugs = app.auth?.scopeTables ?? []
    if (tableSlugs.length === 0) return undefined
    // effect-swallow: an unreadable role is judged not an administrator's, so the listing narrows.
    const role = yield* Effect.result(getUserRole(readerId, app))
    if (role._tag === 'Success' && callerAdministers(c, role.success, app)) return undefined
    return { userId: readerId, tableSlugs }
  })

/**
 * The presence facts of the listed people, for a reader shown presence:
 * whether each is online, and, under `lastSeen`, when she was last seen (null
 * while she is online, or when she never was). Any other reader gets none, so
 * her entries carry neither key.
 */
const presenceFactsFor = (
  app: App,
  input: { readonly shown: boolean; readonly userIds: readonly string[] }
) =>
  Effect.gen(function* () {
    const presence = app.auth?.presence
    if (presence === undefined || !input.shown) return new Map<string, PresenceFacts>()
    const seen =
      presence.lastSeen === true
        ? yield* Effect.result(lastSeenOfProgram(input.userIds))
        : undefined
    if (seen?._tag === 'Failure') logError('[users] last-seen read failed', seen.failure)
    const lastSeen = seen?._tag === 'Success' ? seen.success : new Map<string, Date>()
    const people = yield* OnlinePeople
    return new Map<string, PresenceFacts>(
      input.userIds.map((userId) => {
        const online = people.isOnline(app.name, userId)
        const last = online ? null : (lastSeen.get(userId)?.toISOString() ?? null)
        return [userId, { online, ...(presence.lastSeen === true && { lastSeen: last }) }] as const
      })
    )
  })

/**
 * The presence the `?filter=` expression asks for — `true` for people
 * connected, `false` for the others — read off its `{ field: online, operator:
 * eq }` condition, the one a filter bar's Online / Offline choice publishes.
 * `undefined` when it names none; other conditions are not this route's.
 */
function onlineAskedBy(raw: string | undefined): boolean | undefined {
  if (raw === undefined || raw === '') return undefined
  // A filter that is not a JSON object narrows nothing here.
  const parsed = parseJsonRecord(raw)
  if (parsed === undefined) return undefined
  const { and } = parsed
  const leaves: readonly unknown[] = Array.isArray(and) ? and : [parsed]
  const leaf = leaves.find(
    (candidate: unknown): candidate is { readonly value: unknown } =>
      typeof candidate === 'object' &&
      candidate !== null &&
      (candidate as Record<string, unknown>)['field'] === 'online' &&
      (candidate as Record<string, unknown>)['operator'] === 'eq'
  )
  return leaf === undefined ? undefined : String(leaf.value) === 'true'
}

/** The longest text each directory parameter takes: a search, a filter, a table and a field name. */
const DIRECTORY_QUERY_BOUNDS = {
  q: SEARCH_TERM_MAX_LENGTH,
  filter: LIST_PARAMETER_MAX_LENGTH,
  table: EXACT_MATCH_MAX_LENGTH,
  field: EXACT_MATCH_MAX_LENGTH,
} as const

/** A reader the directory is not for keeps her 404; the bounds come after it. */
const directoryRefusal = (c: Context, needed: boolean): Response | undefined =>
  needed ? queryBoundsRefusal(c, DIRECTORY_QUERY_BOUNDS) : notFound(c)

/**
 * `GET /api/users/directory?q=&limit=&filter=&table=&field=`
 */
const handleDirectory = (c: Context, app: App): Promise<Response> | Response => {
  const session = getSessionContext(c)
  if (!session) return unauthorized(c)
  return runHandlerEffect(c, directoryProgram(c, app, session.userId))
}

/** Who asks decides who is listed; what is listed leaves through the directory's contract. */
const directoryProgram = (c: Context, app: App, readerId: string) =>
  Effect.gen(function* () {
    const narrowing = yield* fieldNarrowingOf(c, app, readerId)
    if (narrowing === 'refused') return notFound(c)
    const shown = yield* isShownPresence(app, readerId)
    const needed = narrowing !== 'none' || shown || (yield* needsDirectory(app, readerId))
    const refused = directoryRefusal(c, needed)
    if (refused) return refused

    const term = c.req.query('q')?.trim()
    const limit = resolveLimit(c.req.query('limit'))
    // Asked who is (or is not) online, a reader shown presence gets exactly those
    // people; any other reader gets no one, so the answer never tells her who is
    // connected.
    const online = onlineAskedBy(c.req.query('filter'))
    if (online !== undefined && !shown) {
      return yield* respondWith(c, Effect.succeed({ users: [] }), userDirectoryResponseSchema)
    }

    const scope = yield* scopeOf(c, app, readerId)
    const listed = yield* Effect.result(
      listDirectoryPage({
        appName: app.name,
        term,
        limit,
        scope,
        roles: narrowing === 'none' ? undefined : narrowing.roles,
        online,
      })
    )
    if (listed._tag === 'Failure') {
      logError('[users] directory read failed', listed.failure, requestLogAttributes(c))
      return c.json(
        errorBody({
          error: 'Failed to read the user directory',
          code: ApiErrorCode.INTERNAL_ERROR,
        }),
        500
      )
    }

    const facts = yield* presenceFactsFor(app, {
      shown,
      userIds: listed.success.map((user) => user.id),
    })
    return yield* respondWith(
      c,
      Effect.succeed({
        users: listed.success.map((user) => ({ ...user, ...facts.get(user.id) })),
      }),
      userDirectoryResponseSchema
    )
  })

/**
 * Chain the user-directory route onto a Hono app.
 *
 * **Authentication**: `authMiddleware` is applied to `/api/users/*` in
 * `middleware/api-auth-guards.ts` when `app.auth` is configured, so `getSessionContext` can
 * resolve the caller. The handler returns 401 itself when no session is
 * attached, so the route behaves the same whether or not auth is wired.
 */
export function chainUserDirectoryRoutes(honoApp: Hono, app: App): Hono {
  return honoApp.get('/api/users/directory', (c) => handleDirectory(c, app))
}
