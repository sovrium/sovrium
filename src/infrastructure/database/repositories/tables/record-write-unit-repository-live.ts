/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Effect, Exit, Layer, Option } from 'effect'
import {
  AfterCommit,
  type AfterCommitShape,
  type CommittedServices,
} from '@/application/ports/contracts/after-commit'
import { RecordWriteUnit } from '@/application/ports/repositories/tables/record-write-unit'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { CommittedRowChanges } from '@/application/ports/services/record-change-feed'
import { WebhookOutboxScope } from '@/application/ports/services/record-webhook-dispatcher'
import { stopOnceAnswered } from '@/application/ports/services/write-context'
import { DatabaseError } from '@/domain/errors'
import {
  heldAccountsOfOneUnit,
  HeldAccountsOfUnit,
  holdingAuthor,
  type HeldAccounts,
  type WriteAuthor,
  type WriteFor,
} from '@/infrastructure/database/account-hold'
import {
  Database,
  type DatabaseService,
  type Dialect,
} from '@/infrastructure/database/drizzle/layer'
import { InTransactionBody } from '@/infrastructure/database/drizzle/transaction-body-guard'
import { RecordTranslationMemoryRepositoryLive } from '@/infrastructure/database/repositories/ai/record-translation-memory-repository-live'
import { ActivityRepositoryLive } from '@/infrastructure/database/repositories/analytics/activity-repository-live'
import { AuthRepositoryLive } from '@/infrastructure/database/repositories/auth/auth-repository-live'
import { UserDirectoryRepositoryLive } from '@/infrastructure/database/repositories/auth/user-directory-repository-live'
import { AutomationPauseRepositoryLive } from '@/infrastructure/database/repositories/automations/automation-pause-repository-live'
import { BookingRepositoryLive } from '@/infrastructure/database/repositories/forms/booking-repository-live'
import { FormSubmissionRepositoryLive } from '@/infrastructure/database/repositories/forms/form-submission-repository-live'
import { SignatureRequestRepositoryLive } from '@/infrastructure/database/repositories/signatures/signature-request-repository-live'
import { withTransaction } from '@/infrastructure/database/transaction'
import { BatchRepositoryLive } from './batch-repository-live'
import { CellColorsRepositoryLive } from './cell-colors-repository-live'
import { DataSourceRepositoryLive } from './data-source-repository-live'
import { TableRepositoryLive } from './table-repository-live'
import { TemplateRunRepositoryLive } from './template-run-repository-live'
import { UpsertMatchRepositoryLive } from './upsert-match-repository-live'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'

/**
 * The repositories a record write reaches, built over one transaction handle:
 * every statement the writes of a unit issue — and every read they make of a
 * row written a moment earlier — runs on that transaction. A nested
 * `withTransaction` over the handle is a savepoint of it. The reads an edit's
 * save makes on its way (the paused automations, a signing request holding a
 * document) are bound here too: on SQLite a read through the shared client
 * would wait for the very transaction it is part of.
 *
 * Exported for a runner that opens a unit of its own over these repositories
 * (the seeder's one transaction per table, `runTableUnit`).
 */
export const repositoriesOver = (database: DatabaseService) =>
  Layer.mergeAll(
    TableRepositoryLive,
    BatchRepositoryLive,
    DataSourceRepositoryLive,
    AuthRepositoryLive,
    UserDirectoryRepositoryLive,
    ActivityRepositoryLive,
    UpsertMatchRepositoryLive,
    FormSubmissionRepositoryLive,
    AutomationPauseRepositoryLive,
    SignatureRequestRepositoryLive,
    TemplateRunRepositoryLive,
    CellColorsRepositoryLive,
    // The AI translation step's memory, written in the one transaction of its translations.
    RecordTranslationMemoryRepositoryLive,
    // A booking's private links: spent, and issued, in the transaction of the change they make.
    BookingRepositoryLive
  ).pipe(
    Layer.provide(Layer.succeed(Database, database)),
    // Built anew over this handle: the runtime's memo already holds them over the pool.
    Layer.fresh
  )

/**
 * The services deferred work runs on once the unit committed: what it captured
 * inside the transaction, with the ordinary repositories back (`outer` wins),
 * and the references the unit or its transaction set put back as they stood
 * before it: no transaction body, no deferring scope, the caller's row-change
 * collector and outbox scope.
 */
const committedServicesOf =
  (
    outer: Context.Context<never>,
    before: {
      readonly afterCommit: AfterCommitShape
      readonly rowChanges: Context.Service.Shape<typeof CommittedRowChanges>
      readonly outbox: Context.Service.Shape<typeof WebhookOutboxScope>
      readonly heldAccounts: HeldAccounts
    }
  ): CommittedServices =>
  (services) =>
    Context.merge(services, outer).pipe(
      Context.add(InTransactionBody, false),
      Context.add(HeldAccountsOfUnit, before.heldAccounts),
      Context.add(AfterCommit, before.afterCommit),
      Context.add(CommittedRowChanges, before.rowChanges),
      Context.add(WebhookOutboxScope, before.outbox)
    )

/**
 * The {@link AfterCommit} scope of a unit, and what it kept: first what was
 * kept to run first (the write generations' bump), then the side effects, each
 * in the order it was kept.
 */
const keepingScope = (
  committed: CommittedServices
): { readonly scope: AfterCommitShape; readonly kept: () => readonly Effect.Effect<void>[] } => {
  let deferred: readonly Effect.Effect<void>[] = []
  let first: readonly Effect.Effect<void>[] = []
  return {
    scope: {
      defer: (work) =>
        Effect.sync(() => {
          deferred = [...deferred, work(committed)]
        }),
      deferFirst: (work) =>
        Effect.sync(() => {
          first = [...first, work]
        }),
    },
    kept: () => [...first, ...deferred],
  }
}

/**
 * The unit's last step before its commit: once its request was answered in its
 * handler's place, the unit fails with the stop as its cause, and rolls back.
 */
const stopBeforeCommit: Effect.Effect<void, DatabaseError> = Effect.mapError(
  stopOnceAnswered,
  (stopped) => new DatabaseError('A write made as one was stopped before its commit', stopped)
)

/** Who the unit is for, and the organisation its caller writes in when she has one. */
const unitFor = (author: WriteAuthor): Effect.Effect<WriteFor> =>
  Effect.map(Effect.serviceOption(OrganizationBoundary), (boundary) => {
    const reach = Option.getOrUndefined(boundary)
    return { author, organization: reach?.kind === 'one' ? reach.organizationId : undefined }
  })

/** Hold `who` on `tx`, for every write of the unit, then run its body and answer how it ended. */
const heldFor = (who: WriteFor, dialect: Dialect) => {
  const held = heldAccountsOfOneUnit()
  return <A, E, R>(tx: Readonly<PortableTx>, body: Effect.Effect<A, E, R>) =>
    holdingAuthor({ tx, dialect }, who).pipe(
      Effect.tap(() => Effect.sync(() => held.keep(who))),
      Effect.andThen(Effect.exit(Effect.provideService(body, HeldAccountsOfUnit, held)))
    )
}

/**
 * {@link RecordWriteUnit} over `database`: `body` runs inside one transaction
 * with the record repositories bound to its handle and an {@link AfterCommit}
 * scope keeping the side effects its writes defer. The account of `author`, and the
 * organisation the caller writes in, are held as its first statement, once for the whole unit. Once the transaction
 * committed, what was kept to run first (the write generations' bump) runs,
 * then the kept work, each in the order it was deferred; when `body`
 * fails, the transaction rolls back, the kept work is dropped, and `body`'s
 * own failure is answered.
 *
 * A constraint on `body`: a record's permanent delete sets the upkeep marker
 * for the rest of this transaction (`markUpkeep`), so a write `body` made
 * after one would fire no trigger the app declared. No unit deletes for good
 * and then writes a record; one that came to must put the marker back first.
 */
export const runInOneTransaction =
  <ROut>(
    database: DatabaseService,
    /** The services bound to the transaction's handle: the record repositories by default. */
    servicesOver: (database: DatabaseService) => Layer.Layer<ROut>
  ) =>
  <A, E, R>(
    author: WriteAuthor,
    body: Effect.Effect<A, E, R>
  ): Effect.Effect<A, E | DatabaseError, R> =>
    Effect.gen(function* () {
      const committed = committedServicesOf(yield* Effect.context<never>(), {
        afterCommit: yield* AfterCommit,
        rowChanges: yield* CommittedRowChanges,
        outbox: yield* WebhookOutboxScope,
        heldAccounts: yield* HeldAccountsOfUnit,
      })
      const { scope, kept } = keepingScope(committed)
      const asAuthor = heldFor(yield* unitFor(author), database.dialect)
      let bodyExit: Exit.Exit<A, E> | undefined
      const refused = new DatabaseError('A write made as one was refused; nothing was stored')
      const transaction = yield* Effect.result(
        withTransaction(
          database.client,
          (tx) =>
            asAuthor(
              tx,
              body.pipe(
                Effect.provideService(AfterCommit, scope),
                Effect.provide(servicesOver({ client: tx, dialect: database.dialect }))
              )
            ).pipe(
              // Just before the commit: a request answered meanwhile keeps nothing of the unit.
              Effect.tap((exit) => (Exit.isSuccess(exit) ? stopBeforeCommit : Effect.void)),
              Effect.flatMap((exit) => {
                bodyExit = exit
                // Thrown out of the driver's callback, which is what rolls the transaction back.
                return Exit.isSuccess(exit) ? Effect.void : Effect.fail(refused)
              })
            ),
          (cause) =>
            cause instanceof DatabaseError
              ? cause
              : new DatabaseError('Failed to commit a write made as one', cause)
        )
      )
      if (bodyExit !== undefined && Exit.isFailure(bodyExit)) return yield* bodyExit
      if (transaction._tag === 'Failure' || bodyExit === undefined) {
        return yield* Effect.fail(transaction._tag === 'Failure' ? transaction.failure : refused)
      }
      yield* Effect.forEach(kept(), (work) => work, { discard: true })
      return bodyExit.value
    }).pipe(Effect.withSpan('records.write-unit'))

/** {@link RecordWriteUnit} over the runtime's `Database`. */
export const RecordWriteUnitLive = Layer.effect(
  RecordWriteUnit,
  Effect.map(Database, (database) =>
    RecordWriteUnit.of({ inOneTransaction: runInOneTransaction(database, repositoriesOver) })
  )
)
