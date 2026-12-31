/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import {
  OAuthConnectionError,
  OAuthConnectionRepository,
  type OAuthClientRecord,
  type OAuthConnectionKey,
  type OAuthConnectionRecord,
} from '@/application/ports/repositories/auth/oauth-connection-repository'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import {
  storedConnectionAccess,
  type ConnectionAccess,
} from '@/domain/models/app/auth/oauth-connection-access-service'
import { PASSKEY_SIGN_IN_METHOD } from '@/domain/models/app/auth/passkeys-service'
import { oauthStoredTokenKey } from '@/infrastructure/auth/better-auth/oauth-stored-token-key'
import {
  layerOverDatabase,
  type Dialect,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** Wrap a DB promise, adapting failures to `OAuthConnectionError`. */
const wrap = makeDbWrap((cause) => new OAuthConnectionError({ cause }))

/** An instant bound in the column's own storage: `timestamptz` on PostgreSQL, milliseconds on SQLite. */
const instantOn = (dialect: Dialect, at: Readonly<Date>): SQL => dialect.sql.bindInstantIso(at)

/**
 * The client's redirect addresses as JSON text: the stored text on SQLite,
 * `text[]` turned to JSON on PostgreSQL (an array otherwise reaches a raw
 * query as an array literal).
 */
const redirectUrisOf = (dialect: Dialect, column: SQL): SQL =>
  dialect.sql.byEngine({ sqlite: column, postgres: sql`array_to_json(${column})::text` })

/**
 * The consent `k` is given for the organisation `organizationId`, to which its
 * person still belongs; for one naming none, a consent given for none.
 */
const consentedFor = (dialect: Dialect, organizationId: string | undefined): SQL =>
  organizationId === undefined
    ? sql`(k.reference_id IS NULL OR k.reference_id = '')`
    : sql`k.reference_id = ${organizationId} AND ${belongsTo(dialect, sql`k.user_id`, sql`${organizationId}`)}`

/** Whether the person has a membership of the organisation now. */
const belongsTo = (dialect: Dialect, userId: SQL, organizationId: SQL): SQL =>
  sql`EXISTS (SELECT 1 FROM ${dialect.sql.authTableRef('member')} m WHERE m.user_id = ${userId} AND m.organization_id = ${organizationId})`

/**
 * Whether the connection's person consented to its client no later than `issuedAt`. The
 * library stores a consent's `created_at` on a whole second, the same
 * precision as a token's `iat`, so a token minted in the second its consent
 * was given compares equal and stands.
 */
export const connectionStandsQuery = (
  dialect: Dialect,
  { userId, clientId, organizationId }: OAuthConnectionKey,
  issuedAt: Readonly<Date>
): SQL =>
  sql`SELECT 1 AS stands FROM ${dialect.sql.authTableRef('oauth_consent')} k WHERE k.user_id = ${userId} AND k.client_id = ${clientId} AND k.created_at <= ${instantOn(dialect, issuedAt)} AND ${consentedFor(dialect, organizationId)} LIMIT 1`

/**
 * The access recorded on the newest consent {@link connectionStandsQuery} finds: no row when none stands, `access` null when the
 * consent recorded no choice.
 */
export const connectionAccessQuery = (
  dialect: Dialect,
  { userId, clientId, organizationId }: OAuthConnectionKey,
  issuedAt: Readonly<Date>
): SQL =>
  sql`SELECT k.access AS access FROM ${dialect.sql.authTableRef('oauth_consent')} k WHERE k.user_id = ${userId} AND k.client_id = ${clientId} AND k.created_at <= ${instantOn(dialect, issuedAt)} AND ${consentedFor(dialect, organizationId)} ORDER BY k.created_at DESC LIMIT 1`

/**
 * Record `access` on every consent `userId` holds for `clientId`, or on the one
 * given for `organizationId`; answers the changed rows' ids.
 */
export const setConnectionAccessQuery = (
  dialect: Dialect,
  { userId, clientId, organizationId }: OAuthConnectionKey,
  access: ConnectionAccess
): SQL => {
  const only = organizationId === undefined ? sql`` : sql` AND reference_id = ${organizationId}`
  return sql`UPDATE ${dialect.sql.authTableRef('oauth_consent')} SET access = ${access} WHERE user_id = ${userId} AND client_id = ${clientId}${only} RETURNING id`
}

/**
 * Record `access` only on the consents `userId` holds for `clientId` whose
 * stored access reads otherwise, read as {@link storedConnectionAccess} does
 * (`full` only when `full` is stored); answers the changed rows' ids.
 */
export const changeConnectionAccessQuery = (
  dialect: Dialect,
  userId: string,
  clientId: string,
  access: ConnectionAccess
): SQL =>
  sql`UPDATE ${dialect.sql.authTableRef('oauth_consent')} SET access = ${access} WHERE user_id = ${userId} AND client_id = ${clientId} AND (CASE WHEN access = 'full' THEN 'full' ELSE 'read' END) <> ${access} RETURNING id`

/** The two tables an opaque token the provider issued is stored in. */
export type StoredTokenTable = 'oauth_access_token' | 'oauth_refresh_token'

/**
 * The stored row of a token whose stored key is `key`, judged against its
 * connection in one read: the person it names (`user_id`), whether its client
 * skips consent (`skip_consent`), and whether the person holds a consent for
 * that client, for the organisation the token names and still belongs to, given
 * no later than the token was created (`covered`). Both
 * instants are compared in the engine's own storage of the two columns.
 */
export const storedTokenStandingQuery = (
  dialect: Dialect,
  table: StoredTokenTable,
  key: string
): SQL =>
  sql`SELECT t.user_id AS user_id, c.skip_consent AS skip_consent, (SELECT 1 FROM ${dialect.sql.authTableRef('oauth_consent')} k WHERE k.user_id = t.user_id AND k.client_id = t.client_id AND k.created_at <= t.created_at AND COALESCE(k.reference_id, '') = COALESCE(t.reference_id, '') AND (COALESCE(t.reference_id, '') = '' OR ${belongsTo(dialect, sql`t.user_id`, sql`t.reference_id`)}) LIMIT 1) AS covered FROM ${dialect.sql.authTableRef(table)} t LEFT JOIN ${dialect.sql.authTableRef('oauth_client')} c ON c.client_id = t.client_id WHERE t.token = ${key} LIMIT 1`

/**
 * Whether one row of {@link storedTokenStandingQuery} stands: a row naming no
 * person does not; a client that skips consent holds no connection to judge,
 * so its token stands on its row; any other stands only on a consent covering it.
 */
export const storedTokenRowStands = (row: Readonly<Record<string, unknown>>): boolean => {
  if (typeof row['user_id'] !== 'string' || row['user_id'] === '') return false
  const skipsConsent = row['skip_consent']
  if (skipsConsent === true || skipsConsent === 1) return true
  return row['covered'] !== null && row['covered'] !== undefined
}

/**
 * Whether the opaque token `token` stands on its connection, read from its
 * stored row in the access token table, else the refresh token table. A token
 * with no stored row in either does not stand.
 */
const storedTokenStandsOn = async (
  db: PortableDb,
  dialect: Dialect,
  token: string
): Promise<boolean> => {
  const key = oauthStoredTokenKey(token)
  const [access] = await executeRawOn(
    dialect.kind,
    db,
    storedTokenStandingQuery(dialect, 'oauth_access_token', key)
  )
  if (access !== undefined) return storedTokenRowStands(access)
  const [refresh] = await executeRawOn(
    dialect.kind,
    db,
    storedTokenStandingQuery(dialect, 'oauth_refresh_token', key)
  )
  return refresh !== undefined && storedTokenRowStands(refresh)
}

/**
 * The three deletes that end a connection, consents first: her consents, then
 * her refresh tokens, then the access tokens stored for her. The token
 * endpoint refuses a grant no consent covers (`plugins/oauth-grant-standing.ts`),
 * so a failure part way, or a refresh landing between the deletes, leaves only
 * grants that are refused at their next use. Only the first answers its rows:
 * the clients whose consent it removed.
 */
export const endConnectionStatements = (
  dialect: Dialect,
  userId: string,
  clientId: string | undefined
): readonly SQL[] => {
  const ofClient = clientId === undefined ? sql`` : sql` AND client_id = ${clientId}`
  const from = (table: string) =>
    sql`DELETE FROM ${dialect.sql.authTableRef(table)} WHERE user_id = ${userId}${ofClient}`
  return [
    sql`${from('oauth_consent')} RETURNING client_id`,
    from('oauth_refresh_token'),
    from('oauth_access_token'),
  ]
}

/**
 * Run {@link endConnectionStatements} on `db`, in their order, and answer the
 * connections that ended: each read before its consent went, kept only when
 * the delete removed it. Also the ban routine's (`account-ban.ts`) and the
 * account deletion's, which end every connection of an account outside this port.
 */
export const endConnectionsOn = async (
  db: PortableDb,
  dialect: Dialect,
  userId: string,
  clientId?: string
): Promise<ReadonlyArray<OAuthConnectionRecord>> => {
  const standing = distinctConnections(
    await executeRawOn(dialect.kind, db, listConnectionsQuery(dialect, userId, false))
  ).filter((record) => clientId === undefined || record.clientId === clientId)
  const [consents, refresh, access] = endConnectionStatements(dialect, userId, clientId)
  const removed = new Set(
    (await executeRawOn(dialect.kind, db, consents!)).map((row) => String(row['client_id']))
  )
  await executeRawOn(dialect.kind, db, refresh!)
  await executeRawOn(dialect.kind, db, access!)
  return standing.filter((record) => removed.has(record.clientId))
}

/** The stored row of the client whose OAuth `client_id` is `clientId`, as a list reads it. */
export const findClientQuery = (dialect: Dialect, clientId: string): SQL => {
  const redirectUris = redirectUrisOf(dialect, sql`redirect_uris`)
  return sql`SELECT id AS client_row_id, client_id, name, client_discovery_id, ${redirectUris} AS redirect_uris FROM ${dialect.sql.authTableRef('oauth_client')} WHERE client_id = ${clientId} LIMIT 1`
}

/** One row of {@link findClientQuery} as a client record; `undefined` for a row missing its keys. */
export const clientRecordOf = (
  row: Readonly<Record<string, unknown>> | undefined
): OAuthClientRecord | undefined => {
  const clientRowId = textOf(row?.['client_row_id'])
  const clientId = textOf(row?.['client_id'])
  if (row === undefined || clientRowId === undefined || clientId === undefined) return undefined
  return {
    clientRowId,
    clientId,
    name: textOf(row['name']),
    clientDiscoveryId: textOf(row['client_discovery_id']),
    redirectUris: decodeStoredList(row['redirect_uris']),
  }
}

/**
 * Every consent beside the client it names, newest first, with the newest
 * token stored for the pair. The redirect addresses are read as JSON text on
 * PostgreSQL (`text[]` otherwise reaches a raw query as an array literal).
 * Ending a connection asks no `signIn`: it must not depend on the sessions being readable.
 */
export const listConnectionsQuery = (dialect: Dialect, userId?: string, signIn = true): SQL => {
  const consent = dialect.sql.authTableRef('oauth_consent')
  const client = dialect.sql.authTableRef('oauth_client')
  const newest = (table: string) =>
    sql`(SELECT MAX(t.created_at) FROM ${dialect.sql.authTableRef(table)} t WHERE t.user_id = k.user_id AND t.client_id = k.client_id)`
  const byPasskey = (table: string) =>
    sql`EXISTS (SELECT 1 FROM ${dialect.sql.authTableRef(table)} t JOIN ${dialect.sql.authTableRef('session')} s ON s.id = t.session_id WHERE t.user_id = k.user_id AND t.client_id = k.client_id AND t.reference_id IS NULL AND t.revoked IS NULL AND s.sign_in_method = ${PASSKEY_SIGN_IN_METHOD})`
  const fromPasskey = signIn
    ? sql`, (${byPasskey('oauth_refresh_token')} OR ${byPasskey('oauth_access_token')}) AS from_passkey`
    : sql``
  const redirectUris = redirectUrisOf(dialect, sql`c.redirect_uris`)
  const ofUser = userId === undefined ? sql`` : sql` WHERE k.user_id = ${userId}`
  return sql`SELECT c.id AS client_row_id, c.client_id AS client_id, c.name AS name, c.client_discovery_id AS client_discovery_id, ${redirectUris} AS redirect_uris, k.user_id AS user_id, k.created_at AS connected_at, k.access AS access, k.reference_id AS organization_id, o.name AS organization, ${newest('oauth_refresh_token')} AS last_refresh, ${newest('oauth_access_token')} AS last_access${fromPasskey} FROM ${consent} k JOIN ${client} c ON c.client_id = k.client_id LEFT JOIN ${dialect.sql.authTableRef('organization')} o ON o.id = k.reference_id${ofUser} ORDER BY k.created_at DESC, c.id`
}

/** A stored list value, decoded as often as it was encoded (SQLite stores the library's JSON text as JSON). */
export const decodeStoredList = (value: unknown): ReadonlyArray<string> => {
  const decoded = [0, 1, 2].reduce<unknown>(
    (current) => (typeof current === 'string' ? parseJsonText(current) : current),
    value
  )
  return Array.isArray(decoded)
    ? decoded.filter((entry): entry is string => typeof entry === 'string')
    : []
}

/** A timestamp as a raw query hands it back: a `Date`, epoch milliseconds, or text. */
const instantOf = (value: unknown): Date | undefined => {
  if (value === null || value === undefined) return undefined
  const date =
    value instanceof Date
      ? value
      : new Date(typeof value === 'number' ? value : String(value).replace(' ', 'T'))
  return Number.isNaN(date.getTime()) ? undefined : date
}

const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/** The newer of two instants, either of which may be absent. */
const newer = (a: Date | undefined, b: Date | undefined): Date | undefined =>
  a === undefined ? b : b === undefined || a.getTime() >= b.getTime() ? a : b

/** One row of {@link listConnectionsQuery} as a record; `undefined` for a row missing its keys. */
export const connectionRecordOf = (
  row: Readonly<Record<string, unknown>>
): OAuthConnectionRecord | undefined => {
  const userId = textOf(row['user_id'])
  const clientRowId = textOf(row['client_row_id'])
  const clientId = textOf(row['client_id'])
  const connectedAt = instantOf(row['connected_at'])
  if (userId === undefined || clientRowId === undefined || clientId === undefined) return undefined
  if (connectedAt === undefined) return undefined
  return {
    userId,
    clientRowId,
    clientId,
    name: textOf(row['name']),
    clientDiscoveryId: textOf(row['client_discovery_id']),
    redirectUris: decodeStoredList(row['redirect_uris']),
    connectedAt,
    lastActiveAt: newer(instantOf(row['last_refresh']), instantOf(row['last_access'])),
    access: storedConnectionAccess(row['access']),
    ...(Number(row['from_passkey']) === 1 ? { fromPasskey: true } : {}),
  }
}

/**
 * The records of a listing, one per person and client: a person may hold more
 * than one consent for a client (one per reference), which is one connection,
 * kept at its newest consent, with the widest access of them, the name of every
 * organisation it works in, and each consent once one names an organisation.
 */
export const distinctConnections = (
  rows: ReadonlyArray<Readonly<Record<string, unknown>>>
): ReadonlyArray<OAuthConnectionRecord> => {
  const records = rows.flatMap((row) => {
    const record = connectionRecordOf(row)
    if (record === undefined) return []
    const organizationId = textOf(row['organization_id'])
    return [{ record, organization: textOf(row['organization']), organizationId }]
  })
  const byConnection = Map.groupBy(records, ({ record }) =>
    JSON.stringify([record.userId, record.clientRowId])
  )
  return [...byConnection.values()].map((consents) => {
    const [newest] = consents
    const organizations = consents.flatMap(({ organization }) => organization ?? [])
    const given = consents.map(({ record: { access, fromPasskey }, organizationId }) => {
      return { organizationId, access, ...(fromPasskey === true ? { fromPasskey } : {}) }
    })
    const widest = consents.some(({ record }) => record.access === 'full') ? 'full' : 'read'
    return {
      ...newest!.record,
      access: widest,
      ...(organizations.length === 0 ? {} : { organizations }),
      ...(given.some(({ organizationId }) => organizationId !== undefined)
        ? { consents: given }
        : {}),
    }
  })
}

const members: MembersOverDatabase<typeof OAuthConnectionRepository> = {
  connectionStands: (db, dialect) => (connection, issuedAt) =>
    wrap(
      async () =>
        (await executeRawOn(dialect.kind, db, connectionStandsQuery(dialect, connection, issuedAt)))
          .length > 0
    ),
  connectionAccess: (db, dialect) => (connection, issuedAt) =>
    wrap(async () => {
      const [row] = await executeRawOn(
        dialect.kind,
        db,
        connectionAccessQuery(dialect, connection, issuedAt)
      )
      return row === undefined ? undefined : storedConnectionAccess(row['access'])
    }),
  setConnectionAccess: (db, dialect) => (userId, clientId, access, organizationId) =>
    wrap(
      async () =>
        (
          await executeRawOn(
            dialect.kind,
            db,
            setConnectionAccessQuery(dialect, { userId, clientId, organizationId }, access)
          )
        ).length
    ),
  changeConnectionAccess: (db, dialect) => (userId, clientId, access) =>
    wrap(
      async () =>
        (
          await executeRawOn(
            dialect.kind,
            db,
            changeConnectionAccessQuery(dialect, userId, clientId, access)
          )
        ).length
    ),
  storedTokenStands: (db, dialect) => (token) =>
    wrap(() => storedTokenStandsOn(db, dialect, token)),
  endConnections: (db, dialect) => (userId, clientId) =>
    wrap(() => endConnectionsOn(db, dialect, userId, clientId)),
  findClient: (db, dialect) => (clientId) =>
    wrap(async () =>
      clientRecordOf((await executeRawOn(dialect.kind, db, findClientQuery(dialect, clientId)))[0])
    ),
  listConnections: (db, dialect) => (userId) =>
    wrap(async () =>
      distinctConnections(
        await executeRawOn(dialect.kind, db, listConnectionsQuery(dialect, userId))
      )
    ),
}

/**
 * Drizzle implementation of the connection port, on both engines
 * (`auth.<table>` on PostgreSQL, `auth_<table>` on SQLite).
 */
export const OAuthConnectionRepositoryLive = layerOverDatabase(OAuthConnectionRepository, members)
