/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createCipheriv, createHash, randomBytes, scryptSync } from 'node:crypto'
import {
  SENTINEL_ACCESS_TOKEN,
  SENTINEL_REFRESH_TOKEN,
} from '@/infrastructure/connections/sentinel-tokens'
import { encryptToken } from '@/infrastructure/crypto/token-encrypt'
import type { ExecuteQueryFn } from './types'

/**
 * E2E seeding of per-user OAuth2 connection tokens, done by the HARNESS.
 *
 * E2E specs cannot drive a real provider's authorize round-trip, yet they assert properties
 * of an "as if authorized" token state: encryption at rest, per-user keying, status
 * visibility, token injection into automations, refresh. The seeding lives here, and the
 * `signUp` fixture calls it right after a successful sign-up, so the server ships no test
 * code.
 *
 * What it writes: for every `oauth2` connection with `props.scope === 'user'`, one
 * `system.connection_tokens` row keyed on `(connection_id, user_id)`, with the tokens
 * encrypted by the server's own `encryptToken` (the harness resolves the same root secret as
 * the server; a boot that overrides the secret is handled by `encryptUnderSecret`) and the
 * column semantics of `upsertForUser` in
 * `src/infrastructure/database/repositories/connections/connection-token-repository-live.ts`
 * for each dialect.
 *
 * App-scoped connections (`scope` omitted or `'app'`) are never seeded: they
 * share one credential an operator authorizes once, and seeding them on every
 * sign-up would make `/status` report "connected" before any authorization.
 *
 * ## Token mode, per connection and user
 *
 * - the boot's `connectionTokenSeed[<connection name>]` says `expired: true`,
 *   or lists the user's email in `expiredFor` → a NON-sentinel token that
 *   expired 1 s ago, so the next injection runs a real refresh round-trip
 *   against the mock. The instruction is a HARNESS boot option
 *   (`startServerWithSchema(app, { connectionTokenSeed })`), never part of the
 *   app config: the server neither reads nor receives it.
 * - `tokenUrl` on loopback and an email that is not `newuser@*` → a
 *   non-sentinel "authorized" token, unique per user, so action specs see a
 *   real `Authorization: Bearer eyJ...` on the wire. `newuser@*` is the
 *   suite's convention for "has not authorized yet".
 * - otherwise → the sentinel pair, which injection rejects as "not authorized".
 *
 * ## The connection row
 *
 * Token rows need their `system.connections` FK target. The server's startup seeder already
 * upserts one row per `app.connections[]` entry at boot, so the row normally exists; this
 * seeder nevertheless UPSERTS it by name (`upsertByName`). A spec that deletes a connection
 * row and then signs a user up therefore sees it recreated.
 */

export type ConnectionTokenSeedDialect = 'postgres' | 'sqlite'

/** How the harness seeds ONE per-user connection's tokens at sign-up. */
export interface ConnectionTokenSeedHint {
  /** Every user signing up gets an already-expired token for this connection. */
  readonly expired?: true
  /** Only the users with these emails get an already-expired token. */
  readonly expiredFor?: readonly string[]
}

/**
 * The `connectionTokenSeed` boot option, keyed by connection NAME. A
 * connection absent from it is seeded by the default rules below.
 */
export type ConnectionTokenSeed = Readonly<Record<string, ConnectionTokenSeedHint>>

interface ConnectionShape {
  readonly name: string
  readonly type: string
  readonly props?: Readonly<Record<string, unknown>>
}

export interface ConnectionTokenSeedInput {
  /** The app schema the test started the server with (only `connections` is read). */
  readonly app: unknown
  readonly userId: string
  readonly userEmail?: string
  readonly executeQuery: ExecuteQueryFn
  readonly dialect: ConnectionTokenSeedDialect
  /** The boot's `connectionTokenSeed` option, when it passed one. */
  readonly seed?: ConnectionTokenSeed
  /**
   * The root secret the server was booted with, when the boot overrode the
   * harness-wide `SOVRIUM_ENCRYPTION_KEY` (`startServerWithSchema(schema,
   * { env: { SOVRIUM_ENCRYPTION_KEY } })`). Absent: the server shares this
   * process's secret and `encryptToken` itself is used.
   */
  readonly encryptionKey?: string
}

interface SeedTokens {
  readonly accessToken: string
  readonly refreshToken: string
  readonly expiresAt: Date
}

const ONE_HOUR_MS = 60 * 60 * 1000

const propsOf = (conn: ConnectionShape): Readonly<Record<string, unknown>> => conn.props ?? {}

/** The `oauth2` connections of the app that are per-user scoped. */
export const userScopedOAuth2Connections = (app: unknown): readonly ConnectionShape[] => {
  if (app === null || typeof app !== 'object') return []
  const { connections } = app as { connections?: unknown }
  if (!Array.isArray(connections)) return []
  return (connections as readonly ConnectionShape[]).filter(
    (conn) =>
      conn !== null &&
      typeof conn === 'object' &&
      conn.type === 'oauth2' &&
      propsOf(conn)['scope'] === 'user'
  )
}

const base64url = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url')

/**
 * JWT-shaped token whose suffix is neither the sentinel's
 * `.signature-placeholder` nor the other mode's, so each mode is identifiable
 * on the wire and at rest. `userId` (authorized mode) keeps two users seeded in
 * the same second from receiving byte-identical tokens.
 */
const buildSeedToken = (suffix: 'expired-seed' | 'authorized-seed', sub: string): string =>
  `${base64url({ alg: 'none', typ: 'JWT' })}.${base64url({
    sub,
    iat: Math.floor(Date.now() / 1000),
  })}.${suffix}`

const isExpiredTarget = (
  hint: ConnectionTokenSeedHint | undefined,
  userEmail: string | undefined
): boolean =>
  hint !== undefined &&
  (hint.expired === true ||
    (userEmail !== undefined && (hint.expiredFor ?? []).includes(userEmail)))

const isLoopbackTokenUrl = (props: Readonly<Record<string, unknown>>): boolean => {
  const { tokenUrl } = props
  if (typeof tokenUrl !== 'string' || tokenUrl === '') return false
  return tokenUrl.includes('127.0.0.1') || tokenUrl.includes('://localhost')
}

const isUnauthorizedTestEmail = (userEmail: string | undefined): boolean =>
  userEmail !== undefined && userEmail.startsWith('newuser@')

/** The three-way mode selection described in the module comment. */
export const chooseSeedTokens = (
  props: Readonly<Record<string, unknown>>,
  userId: string,
  userEmail: string | undefined,
  hint?: ConnectionTokenSeedHint
): SeedTokens => {
  if (isExpiredTarget(hint, userEmail)) {
    return {
      accessToken: buildSeedToken('expired-seed', 'test-seeded-expired-access'),
      refreshToken: buildSeedToken('expired-seed', 'test-seeded-expired-refresh'),
      // 1 s in the past: comfortably past the refresh skew, so injection refreshes.
      expiresAt: new Date(Date.now() - 1000),
    }
  }
  if (isLoopbackTokenUrl(props) && !isUnauthorizedTestEmail(userEmail)) {
    return {
      accessToken: buildSeedToken('authorized-seed', `test-seeded-authorized-access-${userId}`),
      refreshToken: buildSeedToken('authorized-seed', `test-seeded-authorized-refresh-${userId}`),
      expiresAt: new Date(Date.now() + ONE_HOUR_MS),
    }
  }
  return {
    accessToken: SENTINEL_ACCESS_TOKEN,
    refreshToken: SENTINEL_REFRESH_TOKEN,
    expiresAt: new Date(Date.now() + ONE_HOUR_MS),
  }
}

/**
 * Encrypt under an explicit root secret, for a server booted with its own key.
 *
 * `encryptToken` memoizes the key of the process it runs in, so it cannot
 * encrypt for a server whose secret differs from the harness's. This writes the
 * same `v2:<keyId>:{ciphertext,iv,authTag}` envelope from the same derivation
 * (`scrypt(secret, 'sovrium-token-salt', 32)`, AES-256-GCM, 12-byte IV, key id
 * = first 16 hex of sha256(key)) as `src/infrastructure/crypto/token-encrypt.ts`
 * — a change there must be mirrored here, and the key-id specs of
 * `oauth2-flow.spec.ts` fail if it is not.
 */
const encryptUnderSecret = (plaintext: string, secret: string): string => {
  const key = scryptSync(secret, 'sovrium-token-salt', 32)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const keyId = createHash('sha256').update(key).digest('hex').slice(0, 16)
  return `v2:${keyId}:${JSON.stringify({
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
  })}`
}

const encryptFor = (input: ConnectionTokenSeedInput, plaintext: string): string =>
  input.encryptionKey !== undefined &&
  input.encryptionKey !== '' &&
  input.encryptionKey !== process.env['SOVRIUM_ENCRYPTION_KEY']
    ? encryptUnderSecret(plaintext, input.encryptionKey)
    : encryptToken(plaintext)

/**
 * Upsert the connection's definition row by name and return its id — the
 * `upsertByName` write (`credentials` empty, self-update on conflict so the
 * existing row's id comes back).
 */
const upsertConnectionId = async (
  input: ConnectionTokenSeedInput,
  conn: ConnectionShape
): Promise<string | undefined> => {
  const provider = String(propsOf(conn)['provider'] ?? conn.name)
  const result =
    input.dialect === 'sqlite'
      ? await input.executeQuery(
          `INSERT INTO system_connections (id, name, provider, type, credentials, created_at, updated_at)
           VALUES (?, ?, ?, ?, '{}', ?, ?)
           ON CONFLICT (name) DO UPDATE SET name = excluded.name
           RETURNING id`,
          [crypto.randomUUID(), conn.name, provider, conn.type, Date.now(), Date.now()]
        )
      : await input.executeQuery(
          `INSERT INTO system.connections (name, provider, type, credentials)
           VALUES ($1, $2, $3, '{}'::jsonb)
           ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
           RETURNING id`,
          [conn.name, provider, conn.type]
        )
  const id = result.rows[0]?.id
  return typeof id === 'string' && id !== '' ? id : undefined
}

/**
 * The `upsertForUser` write: insert, or on the `(connection_id, user_id)`
 * unique index replace the tokens and expiry and bump `updated_at` (Drizzle's
 * `$onUpdate`, a client-side `new Date()`). `created_at`/`updated_at` take the
 * column default on insert — `now()` on PostgreSQL, the client clock in epoch
 * milliseconds on SQLite (`$defaultFn`, `timestamp_ms`).
 */
const upsertTokenRow = async (
  input: ConnectionTokenSeedInput,
  connectionId: string,
  tokens: SeedTokens
): Promise<void> => {
  const accessEnvelope = encryptFor(input, tokens.accessToken)
  const refreshEnvelope = encryptFor(input, tokens.refreshToken)
  const now = new Date()
  if (input.dialect === 'sqlite') {
    await input.executeQuery(
      `INSERT INTO system_connection_tokens
         (id, connection_id, user_id, access_token, refresh_token, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (connection_id, user_id) DO UPDATE SET
         access_token = excluded.access_token,
         refresh_token = excluded.refresh_token,
         expires_at = excluded.expires_at,
         updated_at = excluded.updated_at`,
      [
        crypto.randomUUID(),
        connectionId,
        input.userId,
        accessEnvelope,
        refreshEnvelope,
        tokens.expiresAt.getTime(),
        now.getTime(),
        now.getTime(),
      ]
    )
    return
  }
  await input.executeQuery(
    `INSERT INTO system.connection_tokens
       (connection_id, user_id, access_token, refresh_token, expires_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (connection_id, user_id) DO UPDATE SET
       access_token = EXCLUDED.access_token,
       refresh_token = EXCLUDED.refresh_token,
       expires_at = EXCLUDED.expires_at,
       updated_at = $6`,
    [connectionId, input.userId, accessEnvelope, refreshEnvelope, tokens.expiresAt, now]
  )
}

/**
 * Seed the token rows for one newly signed-up user. A no-op when the app has no
 * per-user OAuth2 connection, so callers may invoke it unconditionally. It does NOT
 * swallow failures: a seed that does not land is a harness fault, and it should fail
 * the test that relies on it.
 */
export async function seedConnectionTokensForUser(input: ConnectionTokenSeedInput): Promise<void> {
  for (const conn of userScopedOAuth2Connections(input.app)) {
    const connectionId = await upsertConnectionId(input, conn)
    if (connectionId === undefined) continue
    await upsertTokenRow(
      input,
      connectionId,
      chooseSeedTokens(propsOf(conn), input.userId, input.userEmail, input.seed?.[conn.name])
    )
  }
}
