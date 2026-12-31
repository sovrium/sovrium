/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An audit entry and its row. The entry nests an actor and a resource; the row
 * holds them in flat columns so they can be indexed. `rowFromEntry` flattens,
 * `rowToEntry` nests them again.
 */

import { parseJsonObjectCell } from '@/domain/kernel/sql/sqlite-json-cell'
import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import type {
  AuditLogEntry,
  AuditResult,
  AuditTransport,
} from '@/domain/models/api/admin/audit-log/entry'
import type { ActorRole, ActorType } from '@/domain/models/api/admin/envelope/actor'
import type { Severity } from '@/domain/models/api/admin/envelope/severity'
import type { auditLog } from '@/infrastructure/audit-log/audit-log-table'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/** Drizzle row shape inferred from the pg-core schema. */
export type AuditLogRow = typeof auditLog.$inferSelect

/** Drizzle insert shape — used to flatten an `AuditLogEntry` for `.values()`. */
type NewAuditLogRow = typeof auditLog.$inferInsert

/** Where the id of an actor who is no person is kept: the column names an account. */
const ACTOR_KEY = 'actorId'

/** The details as stored: with the id of an automation that acted under one. */
const storedMetadata = ({
  actor,
  metadata,
}: Readonly<AuditLogEntry>): Readonly<Record<string, unknown>> | undefined =>
  actor.type === 'user' || actor.id === null ? metadata : { ...metadata, [ACTOR_KEY]: actor.id }

/** The other way: the actor's id, and the details without it. */
const actorOfDetails = (
  type: string,
  stored: Readonly<Record<string, unknown>> | undefined
): {
  readonly id: string | null
  readonly metadata: Readonly<Record<string, unknown>> | undefined
} => {
  const { [ACTOR_KEY]: id, ...rest } = stored ?? {}
  return type === 'user' || typeof id !== 'string'
    ? { id: null, metadata: stored }
    : { id, metadata: Object.keys(rest).length === 0 ? undefined : rest }
}

/**
 * Flatten an `AuditLogEntry` (nested actor + resource) into a row
 * suitable for `db.insert(auditLog).values(...)`.
 *
 * The `actor.email` is optional in the API shape; the column is nullable. We
 * coerce `undefined` to `null` so the round-trip via `rowToEntry` produces
 * the same shape we started with.
 */
export function rowFromEntry(
  dialect: Dialect,
  entry: Readonly<AuditLogEntry>
): Readonly<NewAuditLogRow> {
  const metadata = storedMetadata(entry)
  // `actor.id` is `string | null` on the API shape — the column is nullable
  // text and the FK has `ON DELETE SET NULL`, so we preserve the null when
  // the actor has no user id (system actors). The base shape uses null at
  // the boundary; eslint-disable for unicorn/no-null in this file because
  // the contract with the API + DB schema is `null` (not `undefined`).
  return {
    id: entry.id,
    createdAt: new Date(entry.timestamp),
    action: entry.action,
    actorId: entry.actor.type === 'user' ? entry.actor.id : null,
    actorType: entry.actor.type,
    actorRole: entry.actor.role,
    // An account without an address (a guest's, one made by phone) is recorded with none.
    actorEmail: readableAddress(entry.actor.email),
    resourceType: entry.resource.type,
    resourceId: entry.resource.id,
    resourceName: entry.resource.name ?? null,
    severity: entry.severity,
    result: entry.result,
    transport: entry.transport,
    // `metadata` is jsonb on Postgres. A string bound straight to a jsonb
    // parameter lands as a JSONB STRING (not a JSONB OBJECT) — `->>'key'`
    // returns NULL. `dialect.sql.bindJsonb` binds it with the `::text::jsonb` cast so PG
    // parses it as a structured object. On SQLite it binds plain JSON text,
    // compatible with `text({mode:'json'})`. See
    // `src/infrastructure/database/sql/sql-utils.ts` for the full rationale.
    metadata: metadata !== undefined ? dialect.sql.bindJsonb(metadata) : null,
  }
}

/**
 * The entry's details as an object, whichever engine stored them.
 *
 * PostgreSQL decodes the `jsonb` column itself; SQLite keeps it as TEXT and the
 * pg-core column hands the serialized document back as a string. That string
 * goes through the shared JSON-cell reader. Anything that is not an object
 * after that (a malformed cell, an array, a scalar) is left out of the entry
 * rather than answered as something the wire schema would refuse.
 */
function metadataFromCell(cell: unknown): Readonly<Record<string, unknown>> | undefined {
  if (typeof cell === 'string') return parseJsonObjectCell(cell)
  return cell !== null && typeof cell === 'object' && !Array.isArray(cell)
    ? (cell as Readonly<Record<string, unknown>>)
    : undefined
}

/**
 * Re-nest a flat DB row back into the API `AuditLogEntry` shape.
 *
 * The reverse of `rowFromEntry`: optional `actor.email` and `resource.name`
 * are dropped when null so the JSON response stays clean; the same applies to
 * `metadata` (attached only when the column carries an object — see
 * {@link metadataFromCell}). Exported for its co-located test.
 */
export function rowToEntry(row: Readonly<AuditLogRow>): Readonly<AuditLogEntry> {
  const { actorEmail, resourceName } = row
  const { id: actingId, metadata } = actorOfDetails(row.actorType, metadataFromCell(row.metadata))

  return {
    id: row.id,
    timestamp: new Date(row.createdAt).toISOString(),
    action: row.action,
    actor: {
      id: row.actorId ?? actingId,
      type: row.actorType as ActorType,
      role: row.actorRole as ActorRole,
      ...(actorEmail !== null && actorEmail !== undefined ? { email: actorEmail } : {}),
    },
    resource: {
      type: row.resourceType,
      id: row.resourceId,
      ...(resourceName !== null && resourceName !== undefined ? { name: resourceName } : {}),
    },
    severity: row.severity as Severity,
    result: row.result as AuditResult,
    // `transport` is `NOT NULL DEFAULT 'api'` so the column is always populated;
    // pre-taxonomy rows read back as `api` (the default). Coerce-fallback to
    // `api` keeps the read side total even if a future raw insert leaves it blank.
    transport: (typeof row.transport === 'string' && row.transport.length > 0
      ? row.transport
      : 'api') as AuditTransport,
    ...(metadata !== undefined ? { metadata: { ...metadata } } : {}),
  }
}
