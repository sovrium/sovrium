/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Option } from 'effect'
import {
  AuditLogRepository,
  AuditLogWriteError,
} from '@/application/ports/repositories/admin/audit-log-repository'
import {
  getAuditEntryFromDb,
  listAuditFacetsFromDb,
  listAuditPageFromDb,
} from '@/infrastructure/audit-log/drizzle-page-reads'
import {
  appendAuditEntryToDb,
  appendAuditEntryOrFail,
  countAuditEntriesByAction,
  listAuditEntriesFromDb,
} from '@/infrastructure/audit-log/drizzle-store'
import { layerOverDatabase } from '@/infrastructure/database/drizzle/layer'
import { SecurityEventPublisher } from '@/infrastructure/telemetry/security-events/security-event-stream'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'

/**
 * Live `AuditLogRepository` over the Drizzle `audit_log` store, built over the
 * client and dialect of the `Database` the composition provides.
 *
 * Each store helper catches and logs its own failure and resolves the empty
 * value, so `Effect.promise` is honest here: none of the thunks rejects —
 * except `appendOrFail`, whose insert rejects by design and is caught as an
 * {@link AuditLogWriteError}.
 */
/**
 * Every audit-log entry also reaches the operator's SIEM, under its action
 * name, as its actor and outcome only, through the publisher of the runtime
 * the write runs in (`security-event-stream.ts`; a no-op when no destination
 * is set). Its metadata never leaves the instance.
 */
const streamed = (entry: Readonly<AuditLogEntry>): Effect.Effect<void> =>
  Effect.map(SecurityEventPublisher, (publisher) =>
    publisher.publish({
      name: entry.action,
      outcome: entry.result === 'success' ? 'success' : 'failure',
      userId: entry.actor.id ?? undefined,
      email: entry.actor.email,
      role: entry.actor.role,
      surface: entry.transport,
    })
  )

export const AuditLogRepositoryLive = layerOverDatabase(AuditLogRepository, {
  append: (db, dialect) => (entry) =>
    // effect-promise: total -- appendAuditEntryToDb catches and logs every driver failure
    Effect.promise(() => appendAuditEntryToDb({ client: db, dialect }, entry)).pipe(
      // Streamed only once stored: the SIEM mirrors the audit log, never an entry it refused.
      Effect.tap((stored) => (stored ? streamed(entry) : Effect.void)),
      Effect.asVoid
    ),
  appendOrFail: (db, dialect) => (entry) =>
    Effect.tryPromise({
      try: () => appendAuditEntryOrFail({ tx: db, dialect }, entry),
      catch: (cause) => new AuditLogWriteError({ cause }),
    }).pipe(Effect.tap(() => Effect.sync(() => streamed(entry)))),
  // effect-promise: total -- listAuditEntriesFromDb resolves [] on any read failure
  list: (db) => (filter) => Effect.promise(() => listAuditEntriesFromDb(db, filter)),
  listPage: (db, dialect) => (query) =>
    // effect-promise: total -- listAuditPageFromDb resolves an empty last page on any read failure
    Effect.promise(() => listAuditPageFromDb(db, dialect, query)),
  get: (db) => (id) =>
    // effect-promise: total -- getAuditEntryFromDb resolves undefined on any read failure
    Effect.promise(() => getAuditEntryFromDb(db, id)).pipe(Effect.map(Option.fromUndefinedOr)),
  // effect-promise: total -- countAuditEntriesByAction resolves [] on any read failure
  countByAction: (db) => (input) => Effect.promise(() => countAuditEntriesByAction(db, input)),
  // effect-promise: total -- listAuditFacetsFromDb resolves two empty lists on any read failure
  facets: (db) => (limit) => Effect.promise(() => listAuditFacetsFromDb(db, limit)),
})
