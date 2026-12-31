/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The webhook outbox: `system.webhook_outbox` (one row per delivery a
 * committed record write owes) and `system.webhook_outbox_subjects` (the users
 * each delivery names).
 *
 * Rows are written by {@link recordCommittedDeliveries} INSIDE the write's transaction, and
 * moved by the delivery engine (`record-webhook-dispatcher-live.ts`): claimed with a lease,
 * attempted, then `delivered`, parked until `next_attempt_at`, or `dead`. Every claim is a
 * compare-and-set on `status = 'pending'`, a due `next_attempt_at` and an expired (or absent)
 * lease, so two processes (or the minute sweep and a write's own attempt) never deliver the
 * same row at once, and a parked retry is never attempted before its backoff.
 */

import { sql, type SQL } from 'drizzle-orm'
import { Effect, Ref } from 'effect'
import {
  AiComputeMarkScope,
  AiComputeMarkTurns,
  type AiComputeMark,
} from '@/application/ports/contracts/ai-compute-marks'
import { RefinementRequester } from '@/application/ports/contracts/refinement-requester'
import { RunWriteFence } from '@/application/ports/contracts/run-write-fence'
import { TriggerSecrets } from '@/application/ports/contracts/trigger-secrets'
import { WebhookOutboxScope } from '@/application/ports/services/record-webhook-dispatcher'
import { stopOnceAnswered, WriteContext } from '@/application/ports/services/write-context'
import { DatabaseError, type PortableTx } from '@/infrastructure/database'
import {
  announceNaming,
  HeldAccountsOfUnit,
  openWrite,
  type WriteAuthor,
} from '@/infrastructure/database/account-hold'
import { recordAiComputeMarks } from '@/infrastructure/database/ai-compute-status-sql'
import { stopCommitOnceAnswered } from '@/infrastructure/database/answered-commit'
import { fenceRunWrite, fenceRunWriteIn } from '@/infrastructure/database/automation-run-lease'
import { organizationWrittenIn } from '@/infrastructure/database/organizations/organization-hold'
import { stampTriggerSecrets } from '@/infrastructure/database/secret-settings'
import {
  recordPendingSignatureEvidence,
  SignatureEvidenceScope,
} from '@/infrastructure/database/signature-evidence-queries'
import { executeRawOn, type RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'
import { organizationColumnSql } from '@/infrastructure/database/table-queries/statement/owned-rows'
import { withPromiseTransaction, withTransaction } from '@/infrastructure/database/transaction'
import { logInfo } from '@/infrastructure/logging/logger'
import type { CommittedRowChange } from '@/application/ports/services/record-change-feed'
import type {
  PlannedDelivery,
  WebhookOutboxScopeShape,
} from '@/application/ports/services/record-webhook-dispatcher'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'
import type { TenantDatabase } from '@/infrastructure/database/table-queries/statement/tenant-relation'

export const outbox = (dialect: Dialect): SQL => dialect.sql.systemTableRef('webhook_outbox')
export const subjects = (dialect: Dialect): SQL =>
  dialect.sql.systemTableRef('webhook_outbox_subjects')

/**
 * An instant as `dialect` stores it: epoch milliseconds on SQLite
 * (`timestamp_ms`), an ISO 8601 string on PostgreSQL (`timestamptz`).
 */
export const instant = (dialect: Dialect, epochMs: number): number | string =>
  dialect.kind === 'sqlite' ? epochMs : new Date(epochMs).toISOString()

/** A payload as JSON. A driver value JSON cannot hold (a bigint) is written as its digits. */
const payloadJson = (payload: Readonly<Record<string, unknown>>): string =>
  JSON.stringify(payload, (_key, value: unknown) =>
    typeof value === 'bigint' ? value.toString() : value
  )

const insertDelivery = (
  runner: Readonly<RawSqlRunner>,
  dialect: Dialect,
  delivery: PlannedDelivery,
  now: number
) => {
  const { column, value } = organizationColumnSql(delivery.organizationId)
  return executeRawOn(
    dialect.kind,
    runner,
    sql`INSERT INTO ${outbox(dialect)}
          (id, table_name, webhook_name, event, record_id, payload, status, attempt_count,
           next_attempt_at, created_at${column})
        VALUES (${delivery.id}, ${delivery.tableName}, ${delivery.webhookName},
                ${delivery.event}, ${delivery.recordId}, ${payloadJson(delivery.payload)},
                'pending', 0, ${instant(dialect, now)}, ${instant(dialect, now)}${value})`
  )
}

/** Take back a delivery just written, naming someone whose account went meanwhile, and say so. */
const withdrawDelivery = async (
  runner: Readonly<RawSqlRunner>,
  dialect: Dialect,
  delivery: PlannedDelivery
): Promise<void> => {
  await executeRawOn(
    dialect.kind,
    runner,
    sql`DELETE FROM ${subjects(dialect)} WHERE outbox_id = ${delivery.id}`
  )
  await executeRawOn(
    dialect.kind,
    runner,
    sql`DELETE FROM ${outbox(dialect)} WHERE id = ${delivery.id}`
  )
  logInfo('[webhooks] a delivery was withdrawn: someone it names was erased as it was written', {
    deliveryId: delivery.id,
    table: delivery.tableName,
    webhook: delivery.webhookName,
  })
}

/**
 * Keep whom a delivery names, so an erasure finds it. Only people who still
 * have an account are kept, each held until the transaction ends, without ever
 * waiting for one (`SKIP LOCKED`). Someone another transaction has taken may be
 * changing her address, or being erased by a transaction that may still roll
 * back: the delivery stays and names her, announced so that her erasure waits
 * for this write once it has committed, and removes it. Only when her account
 * went in between is the delivery withdrawn, and logged. Whether it stands.
 */
const insertSubjects = async (
  runner: Readonly<RawSqlRunner>,
  dialect: Dialect,
  delivery: PlannedDelivery
): Promise<boolean> => {
  if (delivery.subjects.length === 0) return true
  const users = dialect.sql.authTableRef('user')
  const among = (ids: readonly string[]) =>
    sql`id IN (${sql.join(
      ids.map((id) => sql`${id}`),
      sql`, `
    )})`
  const naming = (ids: readonly string[]) =>
    sql`INSERT INTO ${subjects(dialect)} (outbox_id, user_id)
        SELECT ${delivery.id}, id FROM ${users} WHERE ${among(ids)}`
  if (dialect.sql.singleWriter) {
    await executeRawOn(dialect.kind, runner, naming(delivery.subjects))
    return true
  }
  // One snapshot answers both: whom the delivery names, and who has an account but is taken.
  const taken = await executeRawOn(
    dialect.kind,
    runner,
    sql`WITH named AS (${naming(delivery.subjects)} FOR KEY SHARE SKIP LOCKED RETURNING user_id)
        SELECT id FROM ${users}
         WHERE ${among(delivery.subjects)} AND id NOT IN (SELECT user_id FROM named)`
  )
  if (taken.length === 0) return true
  const announced = await announceNaming(
    { tx: runner, dialect },
    taken.map((row) => String(row['id']))
  )
  const stillThere =
    announced.length === 0
      ? []
      : await executeRawOn(dialect.kind, runner, sql`${naming(announced)} RETURNING user_id`)
  if (stillThere.length === taken.length) return true
  await withdrawDelivery(runner, dialect, delivery)
  return false
}

/**
 * Record the deliveries `changes` owe, on the write's own transaction `tx`.
 * Resolves to the ids recorded — none outside an outbox scope, which is how a
 * seed, a backup restore and a silenced import record nothing. Run inside a
 * table repository's transaction body by the two helpers below.
 */
const recordCommittedDeliveries = async (
  tx: Readonly<RawSqlRunner>,
  dialect: Dialect,
  scope: WebhookOutboxScopeShape,
  changes: readonly CommittedRowChange[]
): Promise<readonly string[]> => {
  if (!scope.active || changes.length === 0) return []
  const planned = scope.plan(changes)
  const now = Date.now()
  // One statement at a time: a transaction handle runs its statements in order.
  return planned.reduce<Promise<readonly string[]>>(async (previous, delivery) => {
    const recorded = await previous
    await insertDelivery(tx, dialect, delivery, now)
    return (await insertSubjects(tx, dialect, delivery)) ? [...recorded, delivery.id] : recorded
  }, Promise.resolve([]))
}

/** Report the accepted proposals that turned at commit to the write's mark scope, when it asks. */
const reportTurnedMarks = (turned: readonly AiComputeMark[]): Effect.Effect<void> =>
  Effect.flatMap(AiComputeMarkTurns, (turns) =>
    turns === undefined || turned.length === 0
      ? Effect.void
      : Ref.update(turns, (held) => [...held, ...turned])
  )

/** What a write runs last on its transaction, knowing the accepted proposals that turned. */
type BeforeCommit<T> = (
  tx: Readonly<PortableTx>,
  result: T,
  turned: readonly AiComputeMark[]
) => Promise<void>

/**
 * `withPromiseTransaction` for a repository write whose body is a Promise: the
 * deliveries the rows it committed owe — `changesOf` names them, the same rows
 * the repository reports to the change stream — are recorded on the same
 * transaction, as the outbox scope in effect plans them, and handed to the
 * scope once it commits. The evidence of a signature the write stores is
 * written there too (`signature-evidence-queries.ts`): a signature is never
 * committed without its evidence. The author's account and the organisation are held first (`openWrite`),
 * then a run's journaled write is fenced (`fenceRunWriteIn`); `beforeCommit` runs last on the transaction, knowing the accepted proposals that turned.
 */
export const tryTransactionWithOutbox = <T, E>(input: {
  /** Limited to the organisation the write files in, which `openWrite` holds. */
  readonly database: TenantDatabase
  /** Whose write it is: the account confirmed and held as the transaction's first statement. */
  readonly author: WriteAuthor
  readonly transaction: (tx: Readonly<PortableTx>) => Promise<T>
  readonly changesOf: (result: T) => readonly CommittedRowChange[]
  readonly beforeCommit?: BeforeCommit<T>
  readonly catch: (error: unknown) => E
}): Effect.Effect<T, E> =>
  Effect.gen(function* () {
    const scope = yield* WebhookOutboxScope
    const evidence = yield* SignatureEvidenceScope
    const requester = yield* RefinementRequester
    const secrets = yield* TriggerSecrets
    const marks = yield* AiComputeMarkScope
    const fence = yield* RunWriteFence
    const { answered } = yield* WriteContext
    const held = yield* HeldAccountsOfUnit
    const { client, dialect } = input.database
    const who = { author: input.author, organization: organizationWrittenIn(dialect) }
    const { result, recorded, turned } = yield* withPromiseTransaction(
      client,
      async (tx) => {
        await openWrite({ tx, dialect }, { ...who, requester }, held)
        await fenceRunWriteIn(tx, dialect, fence)
        await stampTriggerSecrets(tx, dialect.kind, secrets)
        const written = await input.transaction(tx)
        const changes = input.changesOf(written)
        const turnedMarks = await recordAiComputeMarks(tx, dialect, marks(changes))
        await recordPendingSignatureEvidence(tx, dialect, evidence, changes)
        const deliveryIds = await recordCommittedDeliveries(tx, dialect, scope, changes)
        await input.beforeCommit?.(tx, written, turnedMarks)
        stopCommitOnceAnswered(answered)
        return { result: written, recorded: { changes, deliveryIds }, turned: turnedMarks }
      },
      input.catch
    )
    held.keep(who)
    yield* Effect.try({ try: () => scope.recorded(recorded), catch: input.catch })
    yield* reportTurnedMarks(turned)
    return result
  })

/**
 * What an Effect-bodied write records on its transaction once its body ran: the
 * AI marks its changes turn, the evidence of a signature it stores (the batch
 * roads write none today; one that ever does keeps its evidence here), the
 * webhook deliveries it owes, then `finish`, knowing the marks that turned.
 */
const recordWrite = (
  on: { readonly tx: Readonly<PortableTx>; readonly dialect: Dialect },
  scopes: {
    readonly marks: Effect.Success<typeof AiComputeMarkScope>
    readonly evidence: Effect.Success<typeof SignatureEvidenceScope>
    readonly scope: WebhookOutboxScopeShape
  },
  changes: readonly CommittedRowChange[],
  finish: (turned: readonly AiComputeMark[]) => Promise<void>
): Effect.Effect<
  { readonly turned: readonly AiComputeMark[]; readonly deliveryIds: readonly string[] },
  DatabaseError
> =>
  Effect.gen(function* () {
    const { tx, dialect } = on
    const turned = yield* Effect.tryPromise({
      try: () => recordAiComputeMarks(tx, dialect, scopes.marks(changes)),
      catch: (cause) => new DatabaseError('Failed to mark the AI fields of a write', cause),
    })
    yield* Effect.tryPromise({
      try: () => recordPendingSignatureEvidence(tx, dialect, scopes.evidence, changes),
      catch: (cause) =>
        new DatabaseError('Failed to record the signature evidence of a write', cause),
    })
    const deliveryIds = yield* Effect.tryPromise({
      try: () => recordCommittedDeliveries(tx, dialect, scopes.scope, changes),
      catch: (cause) =>
        new DatabaseError('Failed to record the webhook deliveries of a write', cause),
    })
    yield* Effect.tryPromise({
      try: () => finish(turned),
      catch: (cause) => new DatabaseError('Failed to finish a write on its transaction', cause),
    })
    return { turned, deliveryIds }
  })

/**
 * `withTransaction(client, body, onFailure)` for a repository write whose body is
 * an Effect, its `author` held first, with the deliveries its committed rows owe, and the evidence
 * of a signature it stores, recorded on the same transaction, then `beforeCommit`
 * (see {@link tryTransactionWithOutbox}). A failure to record is
 * the write's own failure: the transaction rolls back with it.
 */
export const withOutboxTransaction =
  <C>(
    database: TenantDatabase,
    author: WriteAuthor,
    changesOf: (result: C) => readonly CommittedRowChange[],
    beforeCommit?: BeforeCommit<C>
  ) =>
  <A extends C, E, R, E2>(
    body: (tx: Readonly<PortableTx>) => Effect.Effect<A, E, R>,
    onTransactionFailure: (error: unknown) => E2
  ): Effect.Effect<A, E2, R> =>
    Effect.gen(function* () {
      const scope = yield* WebhookOutboxScope
      const evidence = yield* SignatureEvidenceScope
      const requester = yield* RefinementRequester
      const secrets = yield* TriggerSecrets
      const marks = yield* AiComputeMarkScope
      const held = yield* HeldAccountsOfUnit
      const who = { author, organization: organizationWrittenIn(database.dialect) }
      const { result, recorded, turned } = yield* withTransaction(
        database.client,
        (tx) =>
          Effect.gen(function* () {
            yield* Effect.tryPromise({
              try: () => openWrite({ tx, dialect: database.dialect }, { ...who, requester }, held),
              catch: (cause) => new DatabaseError('Failed to hold the author of a write', cause),
            })
            yield* fenceRunWrite(tx, database.dialect)
            yield* Effect.tryPromise({
              try: () => stampTriggerSecrets(tx, database.dialect.kind, secrets),
              catch: () => new DatabaseError('Failed to hand a write its trigger secrets'),
            })
            const written = yield* body(tx)
            const changes = changesOf(written)
            const { turned, deliveryIds } = yield* recordWrite(
              { tx, dialect: database.dialect },
              { marks, evidence, scope },
              changes,
              (turnedMarks) => beforeCommit?.(tx, written, turnedMarks) ?? Promise.resolve()
            )
            yield* stopOnceAnswered
            return { result: written, recorded: { changes, deliveryIds }, turned }
          }),
        onTransactionFailure
      )
      held.keep(who)
      scope.recorded(recorded)
      yield* reportTurnedMarks(turned)
      return result
    })
