/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The edit operations' executor: the project an operation changes, over the
 * ONE guarded writer, and the runner both doors share (`sovrium op` and the
 * stdio `{app}_<operation>` tools). It lives under the config-write prefix so
 * the Config Write HTTP Isolation gate keeps every HTTP route away from it
 * (ADR-041).
 *
 * Every write is `_config_write_file`'s own pipeline (`mcp-config-write.ts`):
 * the jail, the digest guard, decode before write, the migration pre-flight,
 * the consent check, the snapshot `sovrium history` lists, the atomic write.
 * Nothing here writes a byte itself; it reads the graph, hands the candidate
 * over, words the writer's refusal as a reason a model can branch on, and then
 * waits for a running instance of the app to take the change.
 */

import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import { Effect } from 'effect'
import {
  ConfigEditWorkspace,
  ConfigUnreadable,
  sendsOutside,
  type ConfigEditFileNow,
  type ConfigEditRefusal,
  type ConfigEditSnapshot,
  type ConfigEditWrite,
} from '@/application/ports/services/config-edit-workspace'
import {
  runByHandEditOperation,
  runEditOperation,
} from '@/application/use-cases/config/run-edit-operation'
import { alsoLetGo } from '@/domain/models/app/edit-operation-consent-words-service'
import { valuesHeld } from '@/domain/models/app/edit-operation-detail-words-service'
import { fileNotOursWords } from '@/domain/models/app/edit-operation-files-service'
import { lostInPart, wordsOfLoss } from '@/domain/models/app/edit-operation-loss-words-service'
import { defaultLockDir } from '@/domain/models/process-env/data-dir'
import {
  countAppRecords,
  inAppEnv,
  readAppOwner,
  withinOneChange,
  withTableIds,
} from './app-prelude-record-counts'
import { readAppStoredNames } from './app-prelude-stored-names'
import { graphEnvOf } from './mcp-config-graph'
import { buildConfigWriteOperations, type ConfigWriteContext } from './mcp-config-write'
import { LIVE_WATCH, type LiveWatch } from './mcp-config-write-await-live'
import { DATABASE_REFUSAL_MARK } from './mcp-config-write-boot-checks'
import {
  answerInsteadOfWriting,
  writeConfigFiles,
  type FileCandidate,
  type FilesWritten,
  type FilesWriteRequest,
} from './mcp-config-write-files'
import { isHeldWrite, type HeldWrite, type HeldWriteContext } from './mcp-config-write-hold'
import { earlierLosses, type EarlierLosses } from './mcp-config-write-last-taken'
import { changesOfText } from './mcp-config-write-placement'
import { plannedText } from './mcp-config-write-plan'
import { putBack } from './mcp-config-write-put-back'
import { readSnapshot } from './mcp-config-write-reading'
import type { ConfigToolOutcome } from '@/application/use-cases/config/config-mcp-tool-call'
import type { TextChange } from '@/domain/kernel/config-parsing/ref-text-write-back'
import type { ByHandEditOperationName, EditOperationResult } from '@/domain/models/api/config'
import type { WriteStakes } from '@/domain/models/app/edit-operation-plan-service'
import type { StoredNames } from '@/domain/models/app/tables/added-identity-service'

const digest = (content: string): string =>
  createHash('sha256').update(content, 'utf-8').digest('hex')

const describe = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** The lock directory of the project's app, wherever this process was started from. */
const lockDirOf = async (context: Readonly<ConfigWriteContext>): Promise<string> => {
  const { env } = await inAppEnv(context)
  return env['SOVRIUM_LOCK_DIR'] || defaultLockDir(env)
}

/** The writer's refusals that are not "the app would not start", by the words that mark them. */
const REFUSAL_MARKS: ReadonlyArray<readonly [string, ConfigEditRefusal]> = [
  ['has changed on disk since it was read', 'file-changed'],
  ['is being written right now', 'file-changed'],
  [DATABASE_REFUSAL_MARK, 'database-would-refuse'],
  ['resolves outside the project directory', 'not-allowed-here'],
  ['which this tool never writes', 'not-allowed-here'],
  ['is in the shared folder', 'not-allowed-here'],
  ['belongs to another account', 'not-allowed-here'],
  ['is a symlink', 'not-allowed-here'],
  ['is no longer there', 'file-changed'],
  ['has been put there since', 'file-changed'],
]

const FILE_NOW_WORDS: Readonly<Record<ConfigEditFileNow, string>> = {
  previous: 'the previous version',
  'saved-since': 'an edit saved since, left alone',
  'refused-change': 'the refused change, which could not be put back',
}

/**
 * One call's project, and what the desktop builder adds from the person: the
 * plan digest they said yes to and how they named things before the request
 * (`mcp-config-write-hold.ts`). Never set by a model.
 */
export type ConsentedWriteContext = HeldWriteContext

/** What the writer's answer to a change it did not write says: a hold or a refusal. */
const unwrittenOf = (outcome: ConfigToolOutcome): ConfigEditWrite | undefined => {
  if (outcome.kind === 'result') {
    if (!isHeldWrite(outcome.payload)) return undefined
    const { planHash, losses, summary } = outcome.payload
    const sends = sendsOutside(outcome.payload)
    return { _tag: 'NeedsConsent', planHash, losses, summary, sendsOutside: sends }
  }
  const plan = outcome.data as Partial<Pick<HeldWrite, 'planHash' | 'losses'>> | undefined
  if (plan?.planHash !== undefined && plan.losses !== undefined)
    return { _tag: 'NeedsConsent', planHash: plan.planHash, losses: plan.losses }
  const marked = REFUSAL_MARKS.find(([words]) => outcome.message.includes(words))
  if (marked !== undefined) return { _tag: 'Refused', reason: marked[1], detail: outcome.message }
  return { _tag: 'Refused', reason: 'would-break-app', detail: outcome.message }
}

/** The stakes of a plan with what the same start lets go that an earlier change took out. */
const withEarlier = (stakes: WriteStakes, { losses }: EarlierLosses) => {
  const earlier = losses.map(({ entity, field, count, inPart }) => {
    const held = valuesHeld(field, count ?? undefined, entity)
    return { ...(inPart ? lostInPart(held) : held), count }
  })
  return {
    // A loss the plan could not count is told as unknown: null on the wire.
    losses: [
      ...stakes.losses.map((loss) => ({ ...wordsOfLoss(loss), count: loss.count ?? null })),
      ...earlier,
    ],
    summary: alsoLetGo(
      stakes.summary,
      earlier.map(({ what }) => what)
    ),
  }
}

/**
 * The hold of a plan that costs records a value the operation counted itself:
 * `NeedsConsent` until the context carries the person's yes to this plan (its
 * bytes and its counts), `Allowed` once it does or when nothing is lost and the
 * plan does not ask always (a whole kind of thing removed always asks), nothing
 * when the plan has no stakes. It names every detail the next start lets go of
 * values of, so that one yes is enough, and a yes covers those alone: the writer
 * asks again about any other.
 */
const heldForStakes = async (
  context: ConsentedWriteContext,
  files: readonly FileCandidate[],
  stakes: WriteStakes | undefined
): Promise<
  | Extract<ConfigEditWrite, { _tag: 'NeedsConsent' }>
  | { readonly _tag: 'Allowed'; readonly covered: readonly string[] }
  | undefined
> => {
  if (stakes === undefined) return undefined
  const earlier = await earlierLosses(context, files)
  const { covered } = earlier
  // Counted, and nothing lost: the permission the change writes costs no record a value.
  const costsNothing =
    stakes.losses.every((loss) => loss.count === 0) && earlier.losses.every((loss) => loss.allowed)
  if (stakes.always !== true && costsNothing) return { _tag: 'Allowed', covered }
  const { losses, summary } = withEarlier(stakes, earlier)
  const planHash = digest(`${plannedText(files)}\n${JSON.stringify(losses)}`)
  return context.consentedPlanHash === planHash
    ? { _tag: 'Allowed', covered }
    : { _tag: 'NeedsConsent', planHash, losses, summary }
}

/** One write an edit operation asks for: the text, what it was read from, what it costs. */
interface EditWriteRequest {
  readonly content: string
  readonly basedOn: Pick<ConfigEditSnapshot, 'rootText' | 'sha256' | 'assembled'>
  readonly stakes?: WriteStakes | undefined
}

/** A change its files do not let be made, in the words the person is told. */
const refusedFor = (words: string): ConfigEditWrite => ({
  _tag: 'Refused',
  reason: 'not-allowed-here',
  detail: words,
  words,
})

/** What the writer answered instead of writing, naming the file of a several-file app it stopped at. */
const stoppedAs = (
  stopped: Extract<FilesWritten, { kind: 'stopped' }>,
  basedOn: EditWriteRequest['basedOn']
): ConfigEditWrite | undefined => {
  const unwritten = unwrittenOf(stopped.outcome)
  const { path } = stopped
  return basedOn.assembled !== undefined &&
    path !== undefined &&
    unwritten?._tag === 'Refused' &&
    unwritten.reason === 'not-allowed-here'
    ? { ...unwritten, words: fileNotOursWords(basename(path)) }
    : unwritten
}

/** Write a change the writer may make, wait for the running app, and take it back when it refuses. */
const writeAndWait = async (
  context: ConsentedWriteContext,
  request: FilesWriteRequest,
  {
    changes,
    basedOn,
  }: Pick<EditWriteRequest, 'basedOn'> & { readonly changes: readonly TextChange[] },
  live: LiveWatch
): Promise<ConfigEditWrite> => {
  const running = await live.observe(
    context.configPath,
    await lockDirOf(context),
    graphEnvOf(context)
  )
  const written = await writeConfigFiles(context, request)
  const unwritten = written.kind === 'stopped' ? stoppedAs(written, basedOn) : undefined
  if (unwritten !== undefined) return unwritten
  if (running === undefined) return { _tag: 'Written', live: false, waitsFor: 'start' }
  // No reload is coming: answer now rather than spend the wait on it.
  if (running.reloadsOnSave === false) return { _tag: 'Written', live: false, waitsFor: 'restart' }
  const taken = await live.awaitTaken(running)
  if (taken === 'taken') return { _tag: 'Written', live: true }
  if (taken !== 'refused') return { _tag: 'Written', live: false, waitsFor: 'reload' }
  // Never `done`: the change is taken back when it still can be, and the
  // answer says what the file holds now, so a model has nothing to put back.
  const madeBefore = written.kind === 'written' ? written.madeBefore : {}
  const fileNow = await putBack(context, { changes, madeBefore })
  return {
    _tag: 'Refused',
    reason: 'would-break-app',
    detail: `The running app refused the change; the file now holds ${FILE_NOW_WORDS[fileNow]}.`,
    fileNow,
  }
}

/**
 * Hand the candidate to the guarded writer, then wait for a running app to take it.
 * Nothing here acknowledges a loss: the writer's holds are lifted only by the
 * person's yes the context carries, bound to the plan the writer counted.
 */
const writeThrough = async (
  context: ConsentedWriteContext,
  asked: EditWriteRequest,
  live: LiveWatch
): Promise<ConfigEditWrite> => {
  const placed = await changesOfText(context, asked.content, asked.basedOn)
  if (placed.kind === 'refused') return refusedFor(placed.words)
  const { changes } = placed
  const files = changes.map(({ path, before, after }) => ({
    path,
    content: after,
    expectedSha: before === undefined ? undefined : digest(before),
  }))
  const held = await heldForStakes(context, files, asked.stakes)
  // The operation built every step it writes: held for what they do, never for being new.
  const built: ConsentedWriteContext = {
    ...context,
    builtByOperation: true,
    covered: held?._tag === 'Allowed' ? held.covered : undefined,
  }
  // Only the person's yes to this very plan, which the context carries, lifts a loss.
  const request = { files, acknowledgeDataLoss: held !== undefined }
  if (held !== undefined && held._tag === 'NeedsConsent') {
    // What no yes can make is refused before it is asked.
    const instead = await answerInsteadOfWriting(built, request)
    const refusedAnyway = instead === undefined ? undefined : stoppedAs(instead, asked.basedOn)
    return refusedAnyway?._tag === 'Refused' ? refusedAnyway : held
  }
  return writeAndWait(built, request, { changes, basedOn: asked.basedOn }, live)
}

/** The workspace of one project, as the edit operations' use-case requires it. */
export const buildEditWorkspace = (
  context: ConsentedWriteContext,
  live: LiveWatch = LIVE_WATCH
): (typeof ConfigEditWorkspace)['Service'] => ({
  read: Effect.tryPromise({
    try: async () => ({ ...(await readSnapshot(context)), personSaid: context.personSaid }),
    catch: (error) => new ConfigUnreadable({ reason: describe(error) }),
  }),
  write: (content, basedOn, stakes) =>
    Effect.tryPromise({
      try: async () => writeThrough(context, { content, basedOn, stakes }, live),
      catch: (error) => new ConfigUnreadable({ reason: describe(error) }),
    }),
  count: (targets) =>
    Effect.tryPromise({
      try: async () => {
        const counts = await countAppRecords(
          context.projectDir,
          context.env ?? process.env,
          withTableIds(targets, (await readSnapshot(context)).parsed)
        )
        return counts.map((count) => count ?? undefined)
      },
      catch: (error) => new ConfigUnreadable({ reason: describe(error) }),
    }).pipe(
      Effect.tapCause((cause) =>
        Effect.logWarning('Records could not be counted for an edit; each is unknown', cause)
      ),
      Effect.orElseSucceed(() => targets.map((): number | undefined => undefined))
    ),
  owner: Effect.tryPromise({
    try: async () => readAppOwner(context.projectDir, context.env ?? process.env),
    catch: (error) => new ConfigUnreadable({ reason: describe(error) }),
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.logWarning('The owner of the app could not be read for an edit; unknown', cause)
    ),
    Effect.orElseSucceed(() => ({ kind: 'unknown' }) as const)
  ),
  storedNames: Effect.tryPromise({
    try: async () => readAppStoredNames(context.projectDir, context.env ?? process.env),
    catch: (error) => new ConfigUnreadable({ reason: describe(error) }),
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.logWarning('The names the database holds could not be read for an edit', cause)
    ),
    Effect.orElseSucceed((): StoredNames => ({ kind: 'unread' }))
  ),
})

/** Run the operation `name` with `args` against the project `context` names. */
export const runOperationIn = async (
  context: ConsentedWriteContext,
  name: string,
  args: unknown,
  live: LiveWatch = LIVE_WATCH
): Promise<EditOperationResult> =>
  withinOneChange(async () =>
    Effect.runPromise(
      runEditOperation(name, args, context.desktop === true ? 'desktop' : 'terminal').pipe(
        Effect.provideService(ConfigEditWorkspace, buildEditWorkspace(context, live))
      )
    )
  )

/** Run an operation the person runs by hand (`set_brand`) against the project `context` names. */
export const runByHandOperationIn = async (
  context: ConsentedWriteContext,
  name: ByHandEditOperationName,
  args: unknown
): Promise<EditOperationResult> =>
  withinOneChange(async () =>
    Effect.runPromise(
      runByHandEditOperation(name, args).pipe(
        Effect.provideService(ConfigEditWorkspace, buildEditWorkspace(context, LIVE_WATCH))
      )
    )
  )

/**
 * What `sovrium mcp` adds behind its write switch: the three file tools and the
 * edit operations, over one project. One gate, both or neither.
 */
export const configWriteSurface = (context: Readonly<ConfigWriteContext>) => ({
  write: buildConfigWriteOperations(context),
  operations: { run: async (name: string, args: unknown) => runOperationIn(context, name, args) },
})
