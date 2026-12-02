/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the email trigger's ledger keeps, for how long, and for whom.
 *
 * Every address it stores is a person's. Rows older than their trigger's
 * `retentionDays` go at start and every hour; an administrator exports or
 * erases everything stored from one address; an account whose verified
 * address sent mail finds it in its own export, and loses it with its
 * erasure. Each removal is a hard delete of the row, the files it stored and
 * the runs it started with their steps. The records a run wrote are the app's,
 * kept or erased by the app's own rules.
 */

import { DateTime, Effect, type Schema } from 'effect'
import {
  InboundEmailRepository,
  type InboundEmailRow,
  type InboundEmailRowScope,
} from '@/application/ports/repositories/automations/inbound-email-repository'
import { StorageService, UNATTRIBUTED_BUCKET } from '@/application/ports/services/storage-service'
import { DEFAULT_EMAIL_RETENTION_DAYS } from '@/domain/models/app/automations/trigger/email-skip-service'
import { triggerOfType } from '@/domain/models/app/automations/trigger-entries-service'
import type { inboundEmailLedgerEntrySchema } from '@/domain/models/api/automations/ingest/inbound-email'
import type { App } from '@/domain/models/app'

/** Rows one sweep pass reads and deletes. */
const SWEEP_BATCH = 200

const DAY_MS = 24 * 60 * 60 * 1000

/** What an erasure deleted. */
export interface InboundEmailErased {
  readonly messages: number
  readonly files: number
  readonly runs: number
}

/** Delete the stored files of `rows`; answers how many went. A file already gone counts as gone. */
const deleteFilesOf = (rows: readonly InboundEmailRow[]) =>
  Effect.gen(function* () {
    const storage = yield* StorageService
    const deleted = yield* Effect.forEach(
      rows.flatMap((row) => row.files),
      (file) =>
        storage.delete(file.key, file.bucket ?? UNATTRIBUTED_BUCKET).pipe(
          Effect.as(1),
          Effect.tapCause((cause) =>
            Effect.logWarning('[inbound-email] a stored attachment could not be deleted', cause)
          ),
          // effect-swallow: the row and its run still go; the file is logged above and left for the storage sweeps.
          Effect.orElseSucceed(() => 0)
        ),
      { concurrency: 1 }
    )
    return deleted.reduce((total, one) => total + one, 0)
  })

/** Hard-delete rows, with their files and runs. */
const deleteWithFilesAndRuns = (rows: readonly InboundEmailRow[]) =>
  Effect.gen(function* () {
    const files = yield* deleteFilesOf(rows)
    const deleted = yield* (yield* InboundEmailRepository).deleteRows(rows)
    return { messages: deleted.messages, files, runs: deleted.runs } satisfies InboundEmailErased
  })

/** Delete every row of `of` received before `cutoffMs`, a batch at a time. */
const sweepAutomation = (
  of: InboundEmailRowScope,
  cutoffMs: number,
  total: number
): Effect.Effect<
  number,
  Effect.Error<ReturnType<typeof deleteWithFilesAndRuns>>,
  InboundEmailRepository | StorageService
> =>
  Effect.gen(function* () {
    const ledger = yield* InboundEmailRepository
    const cutoff = new Date(cutoffMs)
    const rows = yield* ledger.listReceivedBefore({ of, cutoff, limit: SWEEP_BATCH })
    if (rows.length === 0) return total
    const deleted = yield* deleteWithFilesAndRuns(rows)
    return rows.length < SWEEP_BATCH
      ? total + deleted.messages
      : yield* sweepAutomation(of, cutoffMs, total + deleted.messages)
  })

/** The automations that declare an email trigger, each with its retention in days. */
const emailRetentionsOf = (app: App) =>
  (app.automations ?? []).flatMap((automation) => {
    const trigger = triggerOfType(automation, 'email')
    return trigger === undefined
      ? []
      : [{ name: automation.name, days: trigger.retentionDays ?? DEFAULT_EMAIL_RETENTION_DAYS }]
  })

/**
 * Delete every received message past its trigger's retention, with the files
 * it stored and the runs it started; a message of an automation that is gone,
 * or no longer declares an email trigger, goes after the default 30 days.
 * Answers how many messages went.
 */
export const sweepExpiredInboundEmail = Effect.fn('automations.sweep-expired-inbound-email')(
  function* (app: App) {
    const now = DateTime.toEpochMillis(yield* DateTime.now)
    const declared = emailRetentionsOf(app)
    const counts = yield* Effect.forEach(
      [
        ...declared.map(({ name, days }) => ({ of: { automationName: name }, days })),
        {
          of: { notAmong: declared.map(({ name }) => name) },
          days: DEFAULT_EMAIL_RETENTION_DAYS,
        },
      ],
      ({ of, days }) => sweepAutomation(of, now - days * DAY_MS, 0),
      { concurrency: 1 }
    )
    return counts.reduce((total, count) => total + count, 0)
  }
)

/** One row of the export by address. */
type InboundEmailLedgerEntry = Schema.Schema.Type<typeof inboundEmailLedgerEntrySchema>

/** One row as the export lists it: never its body. */
const ledgerEntryOf = (row: InboundEmailRow): InboundEmailLedgerEntry => ({
  id: row.id,
  automation: row.automationName,
  messageId: row.messageId,
  threadId: row.threadId,
  from: row.fromAddress,
  subject: row.subject,
  size: row.sizeBytes,
  receivedAt: row.receivedAt.toISOString(),
  status: row.status,
  verified: row.senderVerified,
  ...(row.reason === undefined ? {} : { reason: row.reason as InboundEmailLedgerEntry['reason'] }),
  ...(row.runId === undefined ? {} : { runId: row.runId }),
  attachments: row.files.map((file) => ({
    name: file.key.split('/').at(-1) ?? file.key,
    contentType: file.contentType,
    size: file.size,
    fileId: file.key,
  })),
})

/** Everything stored from `address` (compared lower-cased), oldest first. */
export const exportInboundEmailFrom = Effect.fn('automations.export-inbound-email-from')(function* (
  address: string
) {
  const rows = yield* (yield* InboundEmailRepository).listFrom(address)
  return rows.map(ledgerEntryOf)
})

/** Hard-delete everything stored from `address`: its rows, the files they stored, the runs they started. */
export const eraseInboundEmailFrom = Effect.fn('automations.erase-inbound-email-from')(function* (
  address: string
) {
  const rows = yield* (yield* InboundEmailRepository).listFrom(address)
  return yield* deleteWithFilesAndRuns(rows)
})
