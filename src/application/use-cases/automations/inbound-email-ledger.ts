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
 * every run the message led to, with their steps: the run it started, that run
 * started again, and the runs these started, at any depth. The age that counts
 * is the message's. A run still going then finishes its steps and keeps no row.
 * The records a run wrote are the app's, kept or erased by the app's own rules.
 *
 * The runs go first and the row last, so a removal that stops half-way is found
 * again by the next one.
 *
 * The two removals treat a file a record names differently. Retention keeps it,
 * for it is that record's now, and asks before anything of the message goes: a
 * message one of whose files could not be judged waits whole for the next hour.
 * An erasure someone asked for removes every file, whatever names it.
 */

import { DateTime, Effect, type Schema } from 'effect'
import {
  InboundEmailRepository,
  type InboundEmailRow,
  type InboundEmailRowScope,
} from '@/application/ports/repositories/automations/inbound-email-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { StorageService, UNATTRIBUTED_BUCKET } from '@/application/ports/services/storage-service'
import { removeThenSettle } from '@/application/use-cases/buckets/remove-files-let-go'
import { DEFAULT_EMAIL_RETENTION_DAYS } from '@/domain/models/app/automations/trigger/email-skip-service'
import { triggerOfType } from '@/domain/models/app/automations/trigger-entries-service'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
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

/**
 * Delete the stored files of `rows`, whatever names them: an erasure someone
 * asked for. Answers how many went. A file already gone counts as gone.
 */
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

/**
 * Remove the files of an expired message that no record names, and answer
 * whether the message itself may go. Every file is asked about before the first
 * one goes, so an answer that cannot be read keeps the message whole: its line,
 * its run and its files wait for the next pass.
 */
const filesSettled = (app: App, row: InboundEmailRow) =>
  Effect.gen(function* () {
    const repo = yield* TableRepository
    const named = yield* Effect.forEach(row.files, (file) =>
      repo.isFileNamedByAnyRecord(app, file.key)
    )
    yield* removeThenSettle(
      row.files.filter((_, index) => named[index] === false),
      ({ key, bucket }) =>
        repo.removeFileUnlessNamed(app, { key, bucket: bucket ?? UNATTRIBUTED_BUCKET })
    )
    return true
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.logWarning(
        `[inbound-email] whether a record names the files of a received message could not be read; the message waits (${row.id})`,
        cause
      )
    ),
    // effect-swallow: logged above; the message keeps its line, its run and its files, and the next pass asks again.
    Effect.orElseSucceed(() => false)
  )

/** Delete the messages of `rows` whose files are settled, with their runs; answers how many went. */
const forgetExpired = (app: App, rows: readonly InboundEmailRow[]) =>
  Effect.gen(function* () {
    const settled = yield* Effect.forEach(rows, (row) => filesSettled(app, row))
    const leaving = rows.filter((_, index) => settled[index] === true)
    if (leaving.length === 0) return 0
    const ledger = yield* InboundEmailRepository
    yield* ledger.deleteRunsOf(leaving)
    return yield* ledger.deleteRows(leaving)
  })

/**
 * Delete every row of `of` received before `cutoffMs`, a batch at a time. A
 * batch no message of which could go ends the pass: the next one would read
 * the same messages again.
 */
const sweepAutomation = (
  app: App,
  of: InboundEmailRowScope,
  cutoffMs: number,
  total: number
): Effect.Effect<
  number,
  Effect.Error<ReturnType<typeof forgetExpired>>,
  InboundEmailRepository | TableRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const ledger = yield* InboundEmailRepository
    const cutoff = new Date(cutoffMs)
    const rows = yield* ledger.listReceivedBefore({ of, cutoff, limit: SWEEP_BATCH })
    if (rows.length === 0) return total
    const deleted = yield* forgetExpired(app, rows)
    return rows.length < SWEEP_BATCH || deleted === 0
      ? total + deleted
      : yield* sweepAutomation(app, of, cutoffMs, total + deleted)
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
 * Delete every received message past its trigger's retention, with every run it
 * led to and the files it stored that no record names; a message of an automation that is gone,
 * or no longer declares an email trigger, goes after the default 30 days. Then
 * the runs whose message left without them. Answers how many messages went.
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
      ({ of, days }) => sweepAutomation(app, of, now - days * DAY_MS, 0),
      { concurrency: 1 }
    )
    const cutoffOf = (days: number) => new Date(now - days * DAY_MS)
    yield* (yield* InboundEmailRepository).deleteRunsLeft({
      byAutomation: new Map(declared.map(({ name, days }) => [name, cutoffOf(days)])),
      otherwise: cutoffOf(DEFAULT_EMAIL_RETENTION_DAYS),
    })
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

/**
 * Hard-delete everything stored from `address`: its rows, the files they stored,
 * and every run its messages led to, those of a message no longer kept included.
 */
export const eraseInboundEmailFrom = Effect.fn('automations.erase-inbound-email-from')(function* (
  address: string
) {
  const ledger = yield* InboundEmailRepository
  const rows = yield* ledger.listFrom(address)
  const runs = yield* ledger.deleteRunsFrom(address)
  const files = yield* deleteFilesOf(rows)
  const messages = yield* ledger.deleteRows(rows)
  return { messages, files, runs } satisfies InboundEmailErased
})
