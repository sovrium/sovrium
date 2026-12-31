/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Going back brings the values back: a write that takes values from the app's
 * records (a detail removed, a choice that goes, a kind some values do not fit)
 * is paired with a copy of them, which the caller keeps with the line History
 * lists the change on (`assist-checkpoints.ts`); going back to before that
 * change puts the files back, brings the database to them (the running app
 * does, or the going back itself when none runs), and puts the values back.
 *
 * The copy is taken from the database the app runs on and handed over before
 * the file is written (the running app changes the column only once it reloads,
 * and a caller that ends in between has kept it), and only for a caller that
 * has somewhere to keep it: a write by an AI outside the
 * desktop app, or from a terminal, copies nothing, for nothing could read it.
 * What does not come back: values when the running app does not take the files
 * put back, or when the going back was cut short (they stay in the copy, and
 * going back on that change once more brings them), those of a kind of thing
 * removed whole, and those of records deleted since. Files the running app
 * refuses, or the database when none runs, are taken away again: that is no
 * going back, and an app that would not start is never what one leaves.
 * An attachment's value is where its file is: the file stays in the app's
 * storage when the detail goes, so both come back.
 */

import { Effect } from 'effect'
import { driverErrorCodeOf } from '@/domain/errors/driver-failure'
import { isDatabaseUnreachable } from '@/domain/errors/unreachable-database-error'
import { readAppParts } from '@/domain/models/app/edit-operation-app-parts-service'
import {
  takenValuesOf,
  valuesWords,
  type HeldDetail,
} from '@/domain/models/app/edit-operation-leaving-values-service'
import { defaultLockDir } from '@/domain/models/process-env/data-dir'
import {
  copyTakenValues,
  onePostgresConnection,
  putValuesBack,
  type LeavingColumn,
  type TakenValues,
  type ValuesCopy,
  type ValuesToPutBack,
} from '@/infrastructure/database/dropped-data-copy'
import { hasNoFileYet } from '@/infrastructure/database/live-database-read'
import { logWarning } from '@/infrastructure/logging/logger'
import { commandWriteNoticesOn } from '@/infrastructure/server/cache/command-write-notices'
import { notifyWrittenTables } from '@/infrastructure/server/cache/write-generations'
import { applyDatabaseMigrations } from './app-prelude'
import { appDatabaseEnv, inAppEnv, knownDatabaseOf } from './app-prelude-record-counts'
import { readAppTakenTables } from './app-prelude-stored-names'
import { graphEnvOf, loadConfigGraph } from './mcp-config-graph'
import { LIVE_WATCH, type LiveWatch, type RunningApp } from './mcp-config-write-await-live'
import type { ConfigWriteContext } from './mcp-config-write'
import type { LastTakenTables } from '@/domain/models/app/tables/last-taken-service'
import type { FieldShape } from '@/domain/models/app/tables/value-change-service'
import type { ConfigGraphOverlay } from '@/infrastructure/config'

export {
  isWritten,
  type KeptValue,
  type ValuesCopy,
  type ValuesToPutBack,
} from '@/infrastructure/database/dropped-data-copy'

type Env = Readonly<Record<string, string | undefined>>

const envOf = (context: Readonly<ConfigWriteContext>): Env => context.env ?? process.env

/** Where the running app of the project says that it runs. */
const lockDirOf = (env: Env): string => env['SOVRIUM_LOCK_DIR'] || defaultLockDir(env)

/** What a change took from one detail, as the line of History that lists it says it. */
export interface TakenDetail {
  /** The kind of thing and the detail, as the app stored them before the change. */
  readonly table: string
  readonly tableId?: number | undefined
  readonly column: string
  readonly columnId?: number | undefined
  /** The values in the card's words: "phone of clients". */
  readonly what: string
  /** How many, blank text left out; `null` when they could not be counted. */
  readonly count: number | null
  /** The detail as its values were held before the change. */
  readonly shape: FieldShape
  /** Whether the detail went whole. */
  readonly goes: boolean
  /** The `mark` of what the database held then (`LastTakenTables`), when it could be read. */
  readonly mark?: string | undefined
}

/** What one write took: what its line says, and the copy kept beside it. */
export interface TakenByWrite {
  readonly took: readonly TakenDetail[]
  readonly copies: readonly ValuesCopy[]
  /** Whether the database still holds values an earlier change let go: it has not taken that change. */
  readonly holdsEarlier?: boolean | undefined
}

const columnOf = ({ table, column, shape }: HeldDetail) => ({ table, column, before: shape })

/** What a write takes when no value leaves, or when the app cannot be read. */
const NOTHING_TAKEN: TakenByWrite = { took: [], copies: [] }

/** The values of each of `leaving`, read where the app's database has them; none when it is not known. */
const copiedFrom = async (
  context: Readonly<ConfigWriteContext>,
  leaving: readonly LeavingColumn[]
): Promise<readonly TakenValues[] | undefined> => {
  const env = await appDatabaseEnv(context.projectDir, envOf(context))
  const config = await knownDatabaseOf(env, 'The database is not one Sovrium reads; no copy taken')
  return config === undefined ? undefined : Effect.runPromise(copyTakenValues(config, leaving))
}

/**
 * The values the write of `overlay` would take, copied, with their number: read
 * under the names and in the shape the app's database holds them, and named as
 * the app has them now. What an earlier change let go and the database still
 * holds goes with the next one that takes values, so it is in the copy too.
 */
const takenByWriting = async (
  context: Readonly<ConfigWriteContext>,
  overlay: ConfigGraphOverlay
): Promise<TakenByWrite> => {
  const [before, candidate] = await Promise.all([
    loadConfigGraph(context.configPath, undefined, graphEnvOf(context)).catch(() => undefined),
    loadConfigGraph(context.configPath, overlay, graphEnvOf(context)).catch(() => undefined),
  ])
  if (before === undefined || candidate === undefined) return NOTHING_TAKEN
  const lastTaken = await readAppTakenTables(context.projectDir, envOf(context))
  const leaving = takenValuesOf(before.parsed, candidate.parsed, lastTaken)
  const holdsEarlier = leaving.some(({ settled }) => settled)
  if (leaving.every(({ settled }) => settled)) return { ...NOTHING_TAKEN, holdsEarlier }
  const mark = lastTaken.kind === 'read' ? lastTaken.mark : undefined
  const { entities } = readAppParts(before.parsed)
  const read = leaving.flatMap(({ held, after }) =>
    held === undefined ? [] : [{ held, column: { ...columnOf(held), after } }]
  )
  const copied = await copiedFrom(
    context,
    read.map(({ column }) => column)
  )
  const taken = leaving.map(({ entity, field, after, held, settled }) => {
    const values = copied?.[read.findIndex((one) => one.held === held)]
    const [table, column] = [entity.name, field.name]
    return {
      settled,
      copy: { ...values?.copy, table, column, rows: values?.copy.rows ?? [] },
      detail: {
        table,
        tableId: entity.id,
        column,
        columnId: field.id,
        what: valuesWords(entity, field, entities),
        count: held === undefined ? 0 : (values?.count ?? null),
        shape: held?.shape ?? field.raw,
        goes: after === undefined,
        mark,
      },
    }
  })
  const takes = taken.some(({ settled, detail }) => !settled && detail.count !== 0)
  const said = taken.filter(({ settled }) => takes || !settled)
  return {
    took: said.map(({ detail }) => detail),
    copies: copied === undefined ? [] : said.map(({ copy }) => copy),
    holdsEarlier,
  }
}

/**
 * Before the files of a write whose caller keeps what it takes: copy the values
 * it would take and hand them over, waiting until the caller has kept them.
 */
export const copyBeforeLoss = async (
  context: Readonly<ConfigWriteContext>,
  overlay: ConfigGraphOverlay
): Promise<void> => {
  await context.keepTaken?.(await takenByWriting(context, overlay))
}

const UNFOLLOWED = 'The database is not one Sovrium reads; the values stay in their copy'

/** Whether the database follows the app put back, refuses it, or cannot say yet. */
type Follows = 'yes' | 'no' | 'refused'

/**
 * What a database that could not be asked answers: held by another program, no
 * more room or connections, stopping, unknown to its server, or closed to this
 * account. None of it is about the app put back.
 */
const COULD_NOT_ANSWER =
  /^(SQLITE_(BUSY|LOCKED|CANTOPEN|FULL|IOERR|READONLY)|(28|3D|40|53|57)|55P03$)/

const couldNotAnswer = (error: unknown): boolean =>
  isDatabaseUnreachable(error) || COULD_NOT_ANSWER.test(driverErrorCodeOf(error) ?? '')

/**
 * With no app running, going back brings the database to the configuration put
 * back itself, as the next start would. `refused` when the app would not start
 * on it; `no` when the database is busy, out of reach or not there yet: the
 * next start brings it, and the values stay in their copy until then.
 */
const bringDatabaseForward = async (context: Readonly<ConfigWriteContext>): Promise<Follows> => {
  const env = await appDatabaseEnv(context.projectDir, envOf(context))
  const config = await knownDatabaseOf(env, UNFOLLOWED)
  if (config === undefined || hasNoFileYet(config)) return 'no'
  try {
    const { parsed, refSources } = await loadConfigGraph(
      context.configPath,
      undefined,
      graphEnvOf(context)
    )
    const { decodeAppConfigObject } =
      await import('@/application/use-cases/config/decode-app-config')
    const decoded = decodeAppConfigObject(parsed, { refSources })
    if (!decoded.valid) return 'refused'
    await applyDatabaseMigrations(decoded.app, { authoredTableIds: decoded.authoredTableIds }, env)
    return 'yes'
  } catch (error) {
    const follows = couldNotAnswer(error) ? 'no' : 'refused'
    logWarning(
      follows === 'no'
        ? 'The database could not be brought to the restored app; its values stay in the copy'
        : 'The database refused the restored app, which is taken back',
      { error: driverErrorCodeOf(error) ?? 'unknown' }
    )
    return follows
  }
}

/** The files a going back puts back: writing them, and taking them away again. */
export interface FilesPutBack<Stopped> {
  /** Write them: what stopped it, or nothing once they are written. */
  readonly write: () => Promise<Stopped | undefined>
  /** The running app, or the database, refused them: what the going back then answers, or nothing when they had to stay. */
  readonly takeBack: () => Promise<Stopped | undefined>
  /** Once written: whether the database holds values an earlier change let go (`TakenByWrite`). */
  readonly holdsEarlier: () => boolean
}

/**
 * What the app's database holds, for a going back to compare with. While an app
 * that takes each save runs, it may be letting a detail go at this moment: no
 * `mark` is answered, so nothing is taken to be there for good.
 */
export const readHeldTables = async (
  given: Readonly<ConfigWriteContext>
): Promise<LastTakenTables> => {
  const context = await inAppEnv(given)
  const env = envOf(context)
  const running = await LIVE_WATCH.observe(context.configPath, lockDirOf(env), graphEnvOf(context))
  const held = await readAppTakenTables(context.projectDir, env)
  const mayLetGo = running !== undefined && running.reloadsOnSave !== false
  return held.kind === 'read' && mayLetGo ? { ...held, mark: undefined } : held
}

/** A going back whose files are written, as the database is to follow it. */
interface ToFollow {
  readonly wrote: boolean
  /** Whether values wait to go back in the records. */
  readonly holds: boolean
  /** Whether the database holds values an earlier change let go. */
  readonly holdsEarlier: boolean
}

const toFollow = (
  files: FilesPutBack<unknown> | undefined,
  values: readonly ValuesToPutBack[]
): ToFollow => ({
  wrote: files !== undefined,
  holds: values.length > 0,
  holdsEarlier: files?.holdsEarlier() === true,
})

/**
 * With no app running, the database is brought to the app put back, even with
 * no value to put back, unless it still holds values an earlier change let go:
 * those stay, as they are now, for a going back on that change, until the app
 * starts again.
 */
const followedHere = async (
  context: Readonly<ConfigWriteContext>,
  { wrote, holds, holdsEarlier }: ToFollow
): Promise<Follows> => (holdsEarlier || !(wrote || holds) ? 'no' : bringDatabaseForward(context))

/**
 * Whether the database follows the app put back. With no app running it is
 * brought to it here ({@link followedHere}). A running app is waited for
 * once files were written, even with no value to put back, so a going back is
 * over only once the app answers as it says; one that reloads on no save is
 * not. With nothing written there is no reload to wait for: the values go where
 * the database has their detail.
 */
const followsOf = async (
  context: Readonly<ConfigWriteContext>,
  running: RunningApp | undefined,
  back: ToFollow,
  live: LiveWatch
): Promise<Follows> => {
  if (running === undefined) return followedHere(context, back)
  if (!back.wrote) return 'yes'
  if (running.reloadsOnSave === false) return 'no'
  const taken = await live.awaitTaken(running)
  if (taken === 'refused') return 'refused'
  // A server that does not say what it read (0.52.0 or older) applied a reload: that is enough here,
  // since a value goes back only where its detail is there.
  return taken === 'taken' || taken === 'unattributed' ? 'yes' : 'no'
}

/**
 * The values put back one detail after the other: those written. On PostgreSQL
 * the running app is told of each table written, as a command that writes tells
 * it; on SQLite it sees the commit by itself.
 */
const putEachBack = async <Values extends ValuesToPutBack>(
  context: Readonly<ConfigWriteContext>,
  values: readonly Values[]
): Promise<readonly Values[]> => {
  const config =
    values.length === 0
      ? undefined
      : await knownDatabaseOf(await appDatabaseEnv(context.projectDir, envOf(context)), UNFOLLOWED)
  if (config === undefined) return []
  const putBack = Effect.gen(function* () {
    if (config.dialect === 'postgres')
      yield* commandWriteNoticesOn(yield* onePostgresConnection(config.databaseUrl))
    const done = yield* Effect.forEach(values, (each) =>
      putValuesBack(config, each).pipe(
        Effect.tap((written) => (written ? notifyWrittenTables([each.table]) : Effect.void)),
        Effect.map((written) => (written ? [each] : []))
      )
    )
    return done.flat()
  })
  return Effect.runPromise(Effect.scoped(putBack))
}

/**
 * The pages already open drawn again, once values are back in the records: they
 * were drawn when the app took the files, before the values. The going back is
 * done either way, so a running app that could not be asked, or did not take it,
 * is a line in the log and nothing the person is told.
 */
const showOnOpenPages = async (
  context: Readonly<ConfigWriteContext>,
  returned: readonly ValuesToPutBack[],
  live: LiveWatch
): Promise<void> => {
  if (returned.length === 0) return
  const answer = await live.askToReload(context.configPath, lockDirOf(envOf(context)))
  const outcome = answer?._tag === 'Verdict' ? answer.status.lastReload?.outcome : answer?._tag
  if (outcome === undefined || outcome === 'success') return
  const cause = answer?._tag === 'NotSent' ? `: ${String(answer.cause)}` : ''
  logWarning(
    `The values are back, but the pages already open show them only once loaded again (${outcome}${cause})`
  )
}

/**
 * An earlier state of the app put back: `files` written, unless they already
 * are what it was, then, once the database follows them, `values` back in the
 * records, in the order given, and the pages open on the running app drawn again
 * to show them. Answers what stopped it, or the values that went
 * back: the others stay in their copy.
 */
export const writeBackWithData = async <Stopped, Values extends ValuesToPutBack>(
  given: Readonly<ConfigWriteContext>,
  values: readonly Values[],
  files: FilesPutBack<Stopped> | undefined,
  live: LiveWatch = LIVE_WATCH
): Promise<{ readonly stopped: Stopped } | { readonly returned: readonly Values[] }> => {
  if (files === undefined && values.length === 0) return { returned: [] }
  const context = await inAppEnv(given)
  // Observed before the files are written: the verdict waited for is a later one.
  const running = await live.observe(
    context.configPath,
    lockDirOf(envOf(context)),
    graphEnvOf(context)
  )
  const stopped = await files?.write()
  if (stopped !== undefined) return { stopped }
  const follows = await followsOf(context, running, toFollow(files, values), live)
  const refused = follows === 'refused' ? await files?.takeBack() : undefined
  if (refused !== undefined) return { stopped: refused }
  const returned = follows === 'yes' ? await putEachBack(context, values) : []
  await showOnOpenPages(context, returned, live)
  return { returned }
}
