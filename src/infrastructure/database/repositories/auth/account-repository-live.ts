/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { asc, desc, eq, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  AccountDatabaseError,
  AccountRepository,
  type AccountAuditEntryRow,
  type AccountChatAttachmentRow,
  type AccountFormSubmissionRow,
  type AccountLinkedRow,
  type AccountSessionRow,
  type AccountUserRow,
  type AuthoredTableCandidate,
  type AuthoredTableColumn,
} from '@/application/ports/repositories/auth/account-repository'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { DESKTOP_SIGN_IN_METHOD } from '@/domain/models/app/auth/passkeys-service'
import { auditLog } from '@/infrastructure/audit-log/audit-log-table'
import { readAiFootprint } from '@/infrastructure/database/account-export-ai-reads'
import { readEngineRows } from '@/infrastructure/database/account-export-engine-reads'
import { readEntityLists } from '@/infrastructure/database/account-export-entity-list-reads'
import { readEmailSuppressions } from '@/infrastructure/database/account-purge-email-suppressions'
import {
  formSubmissionsTable,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type DatabaseService,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { aiChatAttachments as chatAttachmentsPg } from '@/infrastructure/database/drizzle/schema/ai'
import { aiChatAttachments as chatAttachmentsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/ai'
import { makeDbWrap, SHARED_POOL_FANOUT_CONCURRENCY } from '@/infrastructure/database/sql/db-effect'
import { executeRawOn, executeRawTypedOn } from '@/infrastructure/database/sql/dialect-execute'
import { getExistingColumnNames } from '@/infrastructure/database/sql/dialect-introspection'
import { inList } from '@/infrastructure/database/sql/statement-slices'
import { tableIdentifier } from '@/infrastructure/database/table-queries/statement/validation'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import { closeUserConnections, SESSION_ENDED } from '@/infrastructure/realtime/connection-counter'

/** Wrap a DB promise, adapting failures to AccountDatabaseError. */
const toError = (cause: unknown) => new AccountDatabaseError({ cause })
const wrap = makeDbWrap(toError)

/**
 * Normalize a raw `scheduledErasureAt` cell into a `Date | undefined`.
 *
 * The same logical column is read across two dialects whose raw drivers surface
 * it differently: Postgres `timestamptz` arrives as a `Date` (occasionally a
 * string), while the SQLite `integer('scheduledErasureAt', { mode: 'timestamp_ms' })`
 * column — read here as RAW SQL that bypasses Drizzle's `timestamp_ms` decoder —
 * arrives as a `number` (epoch ms). A SQL `NULL` (no pending erasure), or any
 * unparseable value, degrades to `undefined`. `new Date(value)` handles the
 * numeric-ms / ISO-string cases uniformly; a `Date` passes through verbatim. The
 * return type is left to inference so the explicit-type immutability lint does
 * not flag the inherently-mutable `Date`.
 */
function toOptionalDate(value: unknown) {
  if (value instanceof Date) return value
  if (typeof value === 'number' || typeof value === 'string') {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? undefined : date
  }
  return undefined
}

/**
 * Probe ONE table for which of its CANDIDATE columns are real, yielding the
 * `(table, columns)` entry when at least one matches.
 *
 * The candidates come from the table's declared `created-by` field TYPES unioned
 * with the literal `created_by`. Probing the literal alone made the export blind
 * to a config that names the field anything else — `authoredRecords` came back
 * empty and the caller was told, with a 200, that they had authored nothing.
 *
 * DIALECT-AWARE introspection: `getExistingColumnNames` queries
 * `information_schema.columns` on Postgres and `pragma_table_info(...)` on
 * SQLite — so the GDPR self-service export works on the zero-config SQLite
 * default, not just Postgres. (The former implementation used a POSTGRES-ONLY
 * `db.execute(sql\`… information_schema …\`)` probe — both `db.execute` and
 * `information_schema` are Postgres-only — which 500'd the export on SQLite.
 * This mirrors the erasure path's `tablesWithCreatedBy` in `account-purge.ts`,
 * which already routes through this helper.)
 */
const probeCreatedByColumn = async (
  { client, dialect }: DatabaseService,
  candidate: Readonly<AuthoredTableCandidate>
): Promise<AuthoredTableColumn | undefined> => {
  const existing = await getExistingColumnNames(
    dialect.kind,
    client,
    candidate.tableName,
    candidate.columns
  )
  // EVERY existing candidate, in the caller's order: a row is hers when any of
  // them names her, so keeping only the first left out the rows the others name.
  const columns = candidate.columns.filter((name) => existing.has(name))
  const { tableName, organizations } = candidate
  return columns.length === 0
    ? undefined
    : { tableName, columns, ...(organizations === undefined ? {} : { organizations }) }
}

/**
 * Find the app tables that actually carry one of their candidate columns.
 *
 * Names are sanitized + de-duped before introspection as a defence-in-depth
 * measure (the helper also binds the table name as a query parameter).
 *
 * FAN-OUT WIDTH: `SHARED_POOL_FANOUT_CONCURRENCY`. Every probe runs on the `db`
 * facade — the SHARED pool — and this backs the two authenticated GDPR
 * endpoints, so it is a request path. The width is the number of distinct app
 * tables: config-bounded, which is precisely the provenance a production
 * pool-exhaustion incident had. Each probe is a single cheap catalog lookup, but cheapness caps
 * DURATION, not WIDTH; ten configured tables would still take ten of the ten
 * default pool slots and starve every co-firing request, including the session
 * lookup that authenticated this one.
 *
 * ORDER: `Effect.all` preserves array order exactly as `Promise.all` did, so the
 * returned table list — and therefore the ordering of the export's per-table
 * sections — is unchanged.
 *
 * ERRORS: there is no per-probe guard, so one failing lookup failed the whole
 * call before and still does, surfacing the identical `AccountDatabaseError`
 * with the identical cause. Wrapping moved from one outer `wrap` to one `wrap`
 * per probe, which is the same tagged error either way.
 */
const tablesWithCreatedByEffect = (
  database: DatabaseService,
  candidates: readonly AuthoredTableCandidate[]
) => {
  // De-duped by sanitized table name via a Map rather than a mutated Set —
  // last-wins, and `Map` preserves insertion order, so the fan-out order (and
  // therefore the ordering of the export's per-table sections) is unchanged.
  const sanitized = [
    ...new Map(
      candidates
        .map((candidate) => ({ ...candidate, tableName: sanitizeTableName(candidate.tableName) }))
        .filter((candidate) => candidate.tableName.length > 0)
        .map((candidate) => [candidate.tableName, candidate] as const)
    ).values(),
  ]

  return Effect.forEach(
    sanitized,
    (candidate) => wrap(() => probeCreatedByColumn(database, candidate)),
    { concurrency: SHARED_POOL_FANOUT_CONCURRENCY }
  ).pipe(
    Effect.map((matched) =>
      matched.filter((entry): entry is AuthoredTableColumn => entry !== undefined)
    )
  )
}

/**
 * Account Repository Implementation (Drizzle / raw SQL).
 *
 * Backs the two authenticated GDPR endpoints. All projection / ISO-coercion /
 * payload-shaping logic lives in the `account` use case; this layer emits only
 * raw queries. The three auth-table reads omit secret material (session token,
 * password, OAuth tokens) — the projections are preserved verbatim from the
 * former route. The `information_schema` introspection is POSTGRES-ONLY and is
 * unchanged; the schedule-erasure path keeps its original `db.transaction`
 * boundary, operations, and order.
 */
const members: MembersOverDatabase<typeof AccountRepository> = {
  loadProfile: (db, dialect) => (userId) =>
    wrap(async () => {
      const userRows = await executeRawTypedOn<AccountUserRow>(
        dialect.kind,
        db,
        sql`SELECT id, email, name, image, language, email_verified AS "emailVerified",
               notify_automation_alerts AS "notifyAutomationAlerts",
               notify_weekly_digest AS "notifyWeeklyDigest", attributes, phone_number AS "phoneNumber",
               phone_number_verified AS "phoneNumberVerified",
               role, created_at AS "createdAt", updated_at AS "updatedAt"
        FROM ${dialect.sql.authTableRef('user')} WHERE id = ${userId}`
      )
      const user = userRows[0]
      if (user === undefined) return undefined
      // The wallet addresses the account signs in with: personal data on it.
      const walletAddresses = await executeRawTypedOn<{ chain: string; address: string }>(
        dialect.kind,
        db,
        sql`SELECT chain, address FROM ${dialect.sql.authTableRef('wallet_address')}
        WHERE user_id = ${userId} ORDER BY chain, address`
      )
      return walletAddresses.length === 0 ? user : { ...user, walletAddresses }
    }),

  loadSessions: (db, dialect) => (userId) =>
    wrap(async () =>
      executeRawTypedOn<AccountSessionRow>(
        dialect.kind,
        db,
        sql`SELECT id, user_id AS "userId", expires_at AS "expiresAt",
               ip_address AS "ipAddress", user_agent AS "userAgent",
               created_at AS "createdAt", updated_at AS "updatedAt"
        FROM ${dialect.sql.authTableRef('session')}
        WHERE user_id = ${userId}
          AND (sign_in_method IS NULL OR sign_in_method <> ${DESKTOP_SIGN_IN_METHOD})`
      )
    ),

  // Secret material (password / accessToken / refreshToken / idToken) is
  // deliberately NOT selected — exporting credentials is a security risk.
  loadAccounts: (db, dialect) => (userId) =>
    wrap(async () =>
      executeRawTypedOn<AccountLinkedRow>(
        dialect.kind,
        db,
        sql`SELECT id, user_id AS "userId", provider_id AS "providerId",
               account_id AS "accountId", scope,
               created_at AS "createdAt", updated_at AS "updatedAt"
        FROM ${dialect.sql.authTableRef('account')} WHERE user_id = ${userId}`
      )
    ),

  // Read through the Drizzle query builder rather than raw SQL so the
  // dialect-correct table object (`system.form_submissions` on Postgres,
  // `system_form_submissions` on SQLite) and the `data` column's JSON decoding
  // (jsonb on Postgres, TEXT `{ mode: 'json' }` on SQLite) both come for free.
  // `submitter_ip_hash` is deliberately NOT selected — see the port docstring.
  loadFormSubmissions: (db) => (userId) =>
    wrap(async () => {
      const submissions = formSubmissionsTable()
      return (await db
        .select({
          id: submissions.id,
          formName: submissions.formName,
          status: submissions.status,
          data: submissions.data,
          userAgent: submissions.userAgent,
          submittedAt: submissions.submittedAt,
        })
        .from(submissions)
        .where(eq(submissions.submitterUserId, userId))
        .orderBy(
          desc(submissions.submittedAt),
          desc(submissions.id)
        )) as readonly AccountFormSubmissionRow[]
    }),

  loadChatAttachments: (db) => (userId) =>
    wrap(async () => {
      const uploads = resolveDialectSchema(chatAttachmentsPg, chatAttachmentsSqlite)
      return (await db
        .select({
          id: uploads.id,
          name: uploads.name,
          size: uploads.size,
          mimeType: uploads.mimeType,
          sessionId: uploads.sessionId,
          uploadedAt: uploads.createdAt,
        })
        .from(uploads)
        .where(eq(uploads.userId, userId))
        .orderBy(asc(uploads.createdAt), asc(uploads.id))) as readonly AccountChatAttachmentRow[]
    }),

  loadAuditTrail: (db) => (userId) =>
    wrap(
      async () =>
        (await db
          .select({
            action: auditLog.action,
            createdAt: auditLog.createdAt,
            resourceType: auditLog.resourceType,
            resourceId: auditLog.resourceId,
            result: auditLog.result,
          })
          .from(auditLog)
          .where(eq(auditLog.actorId, userId))
          .orderBy(desc(auditLog.createdAt), desc(auditLog.id))) as readonly AccountAuditEntryRow[]
    ),

  loadAiFootprint: (db) => (userId, email) => wrap(() => readAiFootprint(db, userId, email)),

  loadEntityLists: (db) => (userId) => wrap(() => readEntityLists(db, userId)),
  loadEngineRows: (client, dialect) => (userId, address, leftBehind) =>
    wrap(() => readEngineRows({ client, dialect }, userId, address, leftBehind)),

  loadEmailSuppressions: (db) => (email) => wrap(() => readEmailSuppressions(db, email)),

  loadScheduledErasure: (db, dialect) => (userId) =>
    wrap(async () => {
      const rows = await executeRawTypedOn<{ readonly scheduledErasureAt: unknown }>(
        dialect.kind,
        db,
        sql`SELECT "scheduledErasureAt" AS "scheduledErasureAt"
        FROM ${dialect.sql.authTableRef('user')} WHERE id = ${userId}`
      )
      return toOptionalDate(rows[0]?.scheduledErasureAt)
    }),

  tablesWithCreatedBy: (client, dialect) => (candidates) =>
    tablesWithCreatedByEffect({ client, dialect }, candidates),

  readAuthoredRecords: (db, dialect) => (table, userId) =>
    wrap(async () => {
      const { tableName, columns, organizations } = table
      if (organizations?.length === 0) return []
      const hers = sql.join(
        columns.map((column) => sql`${sql.identifier(column)} = ${userId}`),
        sql` OR `
      )
      const within =
        organizations === undefined
          ? hers
          : sql`(${hers}) AND ${sql.identifier(ORGANIZATION_COLUMN)} IN (${inList(organizations)})`
      return executeRawTypedOn<Record<string, unknown>>(
        dialect.kind,
        db,
        sql`SELECT * FROM ${tableIdentifier(tableName)} WHERE ${within}`
      )
    }),

  cancelErasure: (db, dialect) => (userId) =>
    wrap(async () => {
      // SQL `NULL` literal clears the pending erasure.
      await executeRawOn(
        dialect.kind,
        db,
        sql`UPDATE ${dialect.sql.authTableRef('user')} SET "scheduledErasureAt" = NULL WHERE id = ${userId}`
      )
    }),

  scheduleErasure: (db, dialect) => (userId, scheduledAt) =>
    withPromiseTransaction(
      db,
      async (tx) => {
        // SQLite's `scheduledErasureAt` is an INTEGER `timestamp_ms` column and
        // bun:sqlite silently coerces a bound `Date` to NULL — so persist the
        // epoch-ms number there; Postgres keeps the native `timestamptz` Date.
        // Without this the SQLite erasure schedule wrote NULL, so the pending
        // read never surfaced it and the (integer-ms) purge sweep never matched.
        const scheduledValue = dialect.sql.bindInstant(scheduledAt)
        await executeRawOn(
          dialect.kind,
          tx,
          sql`UPDATE ${dialect.sql.authTableRef('user')} SET "scheduledErasureAt" = ${scheduledValue} WHERE id = ${userId}`
        )
        // Revoke ALL of the caller's sessions — the account is on its way out.
        await executeRawOn(
          dialect.kind,
          tx,
          sql`DELETE FROM ${dialect.sql.authTableRef('session')} WHERE user_id = ${userId}`
        )
        // And every API key of hers, as a password reset revokes them: each
        // leaves its trace (`api-key-tombstones.ts`), then its row goes, so no
        // key outlives the sessions this request ends. Cancelling brings none back.
        await executeRawOn(
          dialect.kind,
          tx,
          sql`INSERT INTO ${dialect.sql.authTableRef('api_key_tombstone')}
                (id, reference_id, name, start, key_hash, reason, revoked_at, refused_count)
              SELECT id, reference_id, name, start, key, 'revoked', ${dialect.sql.bindInstant(new Date())}, 0
              FROM ${dialect.sql.authTableRef('api_key')}
              WHERE reference_id = ${userId}
              ON CONFLICT (id) DO NOTHING`
        )
        await executeRawOn(
          dialect.kind,
          tx,
          sql`DELETE FROM ${dialect.sql.authTableRef('api_key')} WHERE reference_id = ${userId}`
        )
      },
      toError
    ).pipe(
      // Those sessions went by raw SQL, which no Better Auth session-delete
      // hook sees: close the live realtime connections they opened now, with
      // the session-ended code, rather than at the next re-check.
      Effect.andThen(wrap(async () => closeUserConnections(userId, SESSION_ENDED)))
    ),
}

export const AccountRepositoryLive = layerOverDatabase(AccountRepository, members)
