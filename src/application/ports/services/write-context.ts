/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Effect } from 'effect'
import {
  AnsweredBeforeCommitError,
  answeredRollbackWarning,
  type AnsweredInstead,
} from '@/domain/errors/answered-before-commit-error'

/**
 * The write contract of one request, as the application sees it.
 *
 * A page sends a mutation id with each write and is answered what the write
 * changed. Both travel through here, so the programs that commit — a record
 * route, a form submission, an automation run started by the request, and the
 * runs that write sets off — never have to be handed them:
 *
 *  - the announcing scope (`record-change-announcement.ts`) reads the mutation
 *    id and the writer's session, so the change events of the write can carry
 *    the id back to that session alone, and NOTES each row it announced, with
 *    the table's write generation just after the commit;
 *  - an automation step that reads a table notes the table it read, with its
 *    generation at the time of the read.
 *
 * The request edge installs it (`presentation/api/middleware/mutation-id.ts`)
 * and turns what was noted into the `X-Sovrium-Wrote` and `X-Sovrium-Read-Set`
 * answer headers, each judged by what the caller may read. It is a
 * `Context.Reference` whose default notes nothing and carries no id, so a write
 * run outside any request (a schedule, a seed, a resumed run) costs nothing.
 *
 * The mutation id is a correlation token and nothing more: no permission reads
 * it, nothing is deduplicated by it, and it is never stored in the activity
 * log.
 */

/** One row a write committed, as the change stream announced it, with its table's generation. */
export interface WrittenRecordRow {
  readonly tableName: string
  readonly event: 'insert' | 'update' | 'delete'
  readonly recordId: string
  /** The row as written, flattened `{ id, ...fields }` — an insert and an update. */
  readonly record?: Readonly<Record<string, unknown>> | undefined
  /** The row as it stood, flattened `{ id, ...fields }` — an update and a delete. */
  readonly oldRecord?: Readonly<Record<string, unknown>> | undefined
  /** The table's write generation just after the commit that wrote the row. */
  readonly generation: number
}

/**
 * A table an engine bulk write changed as a whole (a seed run), naming no row:
 * its receipt entry says "this table changed, read it again" and carries no id.
 */
export interface WrittenWholeTable {
  readonly tableName: string
  readonly wholeTable: true
  /** The table's write generation just after the write. */
  readonly generation: number
}

/** What a write notes of one table it changed: a row, or the whole table. */
export type WrittenRow = WrittenRecordRow | WrittenWholeTable

/** One table an automation step read rows from, with its generation at the time of the read. */
export interface ReadTable {
  readonly tableName: string
  readonly generation: number
}

/**
 * Whether a deadline has answered the request in its handler's place. A write
 * not yet committed then rolls back, and a file not yet stored is never
 * stored: the caller was told the request failed.
 */
export interface AnsweredWatch {
  /** What answered the request instead of its handler, or `undefined` while it is the handler's to answer. */
  readonly instead: () => AnsweredInstead | undefined
  /** Note that a write was stopped for it: `true` the first time, the one stop that is logged. */
  readonly noteStopped: () => boolean
  /** Whether a write of the request was stopped for it. */
  readonly stopped: () => boolean
}

/** What a write knows of the request it serves. */
export interface WriteContextShape {
  /**
   * Whether a deadline has answered the request in its handler's place;
   * absent outside a request, whose writes no deadline answers for.
   */
  readonly answered?: AnsweredWatch | undefined
  /** The mutation id the request carried, already validated; `undefined` when it sent none. */
  readonly mutationId: string | undefined
  /**
   * The id of the session that made the request, read when a change is
   * announced (the session is resolved after the context is installed);
   * `undefined` for a visitor, whose changes carry the id nowhere.
   */
  readonly writerSessionId: () => string | undefined
  /** Note the rows a write committed, once they are announced. */
  readonly noteWritten: (rows: readonly WrittenRow[]) => Effect.Effect<void>
  /** Note the tables a step read rows from. */
  readonly noteRead: (tables: readonly ReadTable[]) => Effect.Effect<void>
}

/** The write context of no request: no id, nothing noted. */
export const NO_WRITE_CONTEXT: WriteContextShape = {
  mutationId: undefined,
  writerSessionId: () => undefined,
  noteWritten: () => Effect.void,
  noteRead: () => Effect.void,
}

/** The write context in scope. Outside a request, the one that notes nothing. */
export const WriteContext = Context.Reference<WriteContextShape>('sovrium/WriteContext', {
  defaultValue: () => NO_WRITE_CONTEXT,
})

/**
 * The stop a write makes once its request was answered in its handler's place,
 * or `undefined` while the request is the handler's to answer. `first` is set
 * on the first stop of the request, the one that is logged.
 */
export const answeredStopOf = (
  watch: AnsweredWatch | undefined
): { readonly error: AnsweredBeforeCommitError; readonly first: boolean } | undefined => {
  const instead = watch?.instead()
  if (watch === undefined || instead === undefined) return undefined
  return { error: new AnsweredBeforeCommitError(instead), first: watch.noteStopped() }
}

/**
 * Fail with {@link AnsweredBeforeCommitError} once a deadline has answered the
 * request in its handler's place: run inside a write's transaction just before
 * its commit (which then rolls back), and before a file is stored. The first
 * stop of a request is logged, as one warning.
 */
export const stopOnceAnswered: Effect.Effect<void, AnsweredBeforeCommitError> = Effect.flatMap(
  WriteContext,
  (context) => {
    const stop = answeredStopOf(context.answered)
    if (stop === undefined) return Effect.void
    const logged = stop.first
      ? Effect.logWarning(answeredRollbackWarning(stop.error.answered))
      : Effect.void
    return Effect.andThen(logged, Effect.fail(stop.error))
  }
)

/** Whether a write of the request in scope was stopped because its request was answered. */
export const writeWasStopped: Effect.Effect<boolean> = Effect.map(
  WriteContext,
  (context) => context.answered?.stopped() === true
)

/**
 * Run `program` past the answer of the request it serves: never stopped
 * because a deadline answered that request in its handler's place. For work
 * that follows a kept write (what a commit releases) and for background work
 * a request starts, which runs on after the request is answered whatever
 * answered it (a form's automations, a run answered `202`).
 */
export const pastTheAnswer = <A, E, R>(program: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.flatMap(WriteContext, (context) =>
    context.answered === undefined
      ? program
      : Effect.provideService(program, WriteContext, { ...context, answered: undefined })
  )

/**
 * Run `program` as work a write set off but did not make: the runs a record
 * trigger starts. They carry no mutation id, so their change events reach
 * every page, the writer's included, as anyone else's change, and a run that
 * pauses keeps no mark of the write. Everything else of the context stays.
 */
export const withoutMutationId = <A, E, R>(
  program: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> =>
  Effect.flatMap(WriteContext, (context) =>
    context.mutationId === undefined
      ? program
      : Effect.provideService(program, WriteContext, { ...context, mutationId: undefined })
  )

/** The request variable the request edge keeps its write context under. */
export const WRITE_CONTEXT_VARIABLE = 'sovriumWriteContext'

/** Run `program` with `context` in scope, or as it is when the request installed none. */
export const withWriteContext =
  (context: WriteContextShape | undefined) =>
  <A, E, R>(program: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    context === undefined ? program : Effect.provideService(program, WriteContext, context)

/**
 * The mutation id and the writer's session a run keeps, so a run that pauses
 * (a delay, an approval, a hold) still marks its later change events for the
 * session that started it. Stored with the run, never shown by the runs API.
 */
export interface KeptWriteMark {
  readonly mutationId: string
  readonly sessionId: string | undefined
}

/** The mark of the write context in scope, or `undefined` when it carries no mutation id. */
export const currentWriteMark: Effect.Effect<KeptWriteMark | undefined> = Effect.gen(function* () {
  const context = yield* WriteContext
  return context.mutationId === undefined
    ? undefined
    : { mutationId: context.mutationId, sessionId: context.writerSessionId() }
})

/**
 * Run `program` under a kept mark: its change events carry the id to the kept
 * session, and nothing is noted (the request it served has been answered).
 */
export const withKeptWriteMark =
  (mark: KeptWriteMark | undefined) =>
  <A, E, R>(program: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    mark === undefined
      ? program
      : Effect.provideService(program, WriteContext, {
          ...NO_WRITE_CONTEXT,
          mutationId: mark.mutationId,
          writerSessionId: () => mark.sessionId,
        })

/**
 * The per-table write generations: a whole number per table of an app, bumped
 * after each commit that writes it, before the answer is sent and before its
 * change event is published. Drawn from one clock per process, so a table's
 * value rises with every write to it and with every write another process is
 * known to have made (`ForeignWrites`); read by a write's answer and by an
 * automation step's read.
 */
export interface WriteGenerationsShape {
  /** Bump the generation of each table and answer the new value of each. */
  readonly bump: (
    appId: string,
    tables: readonly string[]
  ) => Effect.Effect<ReadonlyMap<string, number>>
  /** The current generation of a table (0 before its first write). */
  readonly current: (appId: string, table: string) => Effect.Effect<number>
}

/** The generations of no server: every table at 0, nothing counted. */
export const WriteGenerations = Context.Reference<WriteGenerationsShape>(
  'sovrium/WriteGenerations',
  {
    defaultValue: () => ({
      bump: (_appId, tables) => Effect.succeed(new Map(tables.map((table) => [table, 0]))),
      current: () => Effect.succeed(0),
    }),
  }
)
