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
 *.
 *
 * Every write is `_config_write_file`'s own pipeline (`mcp-config-write.ts`):
 * the jail, the digest guard, decode before write, the migration pre-flight,
 * the consent check, the snapshot `_config_undo` restores, the atomic write.
 * Nothing here writes a byte itself; it reads the graph, hands the candidate
 * over, words the writer's refusal as a reason a model can branch on, and then
 * waits for a running instance of the app to take the change.
 */

import { createHash } from 'node:crypto'
import { relative, resolve } from 'node:path'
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
import { detectFormat } from '@/domain/kernel/config-parsing/format-detection'
import { defaultLockDir } from '@/domain/models/process-env/data-dir'
import { landingPathOf } from '@/infrastructure/config/shared-folders'
import { countAppRecords, inAppEnv } from './app-prelude-record-counts'
import { loadConfigGraph } from './mcp-config-graph'
import { buildConfigWriteOperations, type ConfigWriteContext } from './mcp-config-write'
import { writeAtomically } from './mcp-config-write-atomic'
import { LIVE_WATCH, type LiveWatch } from './mcp-config-write-await-live'
import { refAdmission, RefNotAdmitted, refsLeftOut } from './mcp-config-write-guards'
import { isHeldWrite, type HeldWrite, type HeldWriteContext } from './mcp-config-write-hold'
import { withConfigWriteLock } from './mcp-config-write-lock'
import type { LoadedMcpGraph } from './mcp-config-graph'
import type { ConfigToolOutcome } from '@/application/use-cases/config/config-mcp-tool-call'
import type { ByHandEditOperationName, EditOperationResult } from '@/domain/models/api/config'
import type { WriteStakes } from '@/domain/models/app/edit-operation-plan-service'
import type { ConfigRefAdmission } from '@/infrastructure/config'

const digest = (content: string): string =>
  createHash('sha256').update(content, 'utf-8').digest('hex')

const describe = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** The lock directory of the project's app, wherever this process was started from. */
const lockDirOf = async (context: Readonly<ConfigWriteContext>): Promise<string> => {
  const { env } = await inAppEnv(context)
  return env['SOVRIUM_LOCK_DIR'] || defaultLockDir(env)
}

/**
 * The graph as it is on disk. A `$ref` to a protected location is left out of
 * what an operation reads and names, and kept beside it, for the decode alone,
 * so the operation that removes it still has an app to check its change against.
 */
const readSnapshot = async (context: Readonly<ConfigWriteContext>): Promise<ConfigEditSnapshot> => {
  const { projectDir, configPath, env: appEnv } = await inAppEnv(context)
  const load = async (admitRef?: ConfigRefAdmission) =>
    loadConfigGraph(configPath, undefined, context.env, admitRef)
  const snapshotOf = (graph: LoadedMcpGraph): ConfigEditSnapshot => ({
    rootText: graph.rootText,
    sha256: digest(graph.rootText),
    parsed: graph.parsed,
    refSources: graph.refSources,
    editable: detectFormat(configPath) === 'yaml',
  })
  const admit = refAdmission(projectDir, appEnv)
  const graph = await load(admit).catch((error: unknown) => {
    if (error instanceof RefNotAdmitted) return undefined
    throw error
  })
  if (graph !== undefined) return snapshotOf(graph)
  const leftOut = new Set<string>()
  const readable = await load(refsLeftOut(admit, (path) => leftOut.add(path)))
  const whole = await load().catch(() => undefined)
  return {
    ...snapshotOf(readable),
    // Its positions are no longer the root's: a source named by position would be another's.
    refSources: new Map(),
    ...(leftOut.size > 0 ? { leftOut: [...leftOut] } : {}),
    ...(whole?.rootText === readable.rootText ? { whole: whole.parsed } : {}),
  }
}

/** The writer's refusals that are not "the app would not start", by the words that mark them. */
const REFUSAL_MARKS: ReadonlyArray<readonly [string, ConfigEditRefusal]> = [
  ['has changed on disk since it was read', 'file-changed'],
  ['is being written right now', 'file-changed'],
  ['would reject this change', 'database-would-refuse'],
  ['resolves outside the project directory', 'not-allowed-here'],
  ['which this tool never writes', 'not-allowed-here'],
  ['is in the shared folder', 'not-allowed-here'],
  ['belongs to another account', 'not-allowed-here'],
  ['is a symlink', 'not-allowed-here'],
  ['is no longer there', 'file-changed'],
]

/**
 * Put the bytes a change replaced back, under the write lock, only while the
 * file still holds the change: an edit someone saved in between is theirs.
 * Says what the file holds once done.
 */
const putBack = async (
  context: Readonly<ConfigWriteContext>,
  written: string,
  previous: string
): Promise<ConfigEditFileNow> => {
  // At its real path, as the write that is put back opened it.
  const [projectDir, absolutePath] = await Promise.all([
    landingPathOf(context.projectDir),
    landingPathOf(resolve(context.configPath)),
  ])
  const target = { projectDir, absolutePath, relativePath: relative(projectDir, absolutePath) }
  try {
    const locked = await withConfigWriteLock(
      context.configPath,
      async (): Promise<ConfigEditFileNow> => {
        const now = await Bun.file(absolutePath)
          .text()
          .catch(() => undefined)
        // Gone or rewritten since: someone else's, left alone.
        if (now === undefined || digest(now) !== digest(written)) return 'saved-since'
        const refusal = await writeAtomically(target, previous)
        return refusal === undefined ? 'previous' : 'refused-change'
      }
    )
    // The lock not taken: nothing was put back.
    return locked._tag === 'Ran' ? locked.value : 'refused-change'
  } catch {
    // The write back failed: the refused change is what the file still holds.
    return 'refused-change'
  }
}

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

/** What the writer's answer says when it wrote nothing: a hold or a refusal. */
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

/**
 * The hold of a plan that costs records a value the operation counted itself:
 * `NeedsConsent` until the context carries the person's yes to this plan (its
 * bytes and its counts), `Allowed` once it does, nothing when nothing is lost
 * and the plan does not ask always (a whole kind of thing removed always asks).
 */
const heldForStakes = (
  context: ConsentedWriteContext,
  content: string,
  basedOn: Pick<ConfigEditSnapshot, 'sha256'>,
  stakes: WriteStakes | undefined
): ConfigEditWrite | { readonly _tag: 'Allowed' } | undefined => {
  if (stakes === undefined) return undefined
  if (stakes.always !== true && stakes.losses.every((loss) => loss.count === 0)) return undefined
  const planHash = digest(
    `${basedOn.sha256.trim().toLowerCase()}\n${content}\n${JSON.stringify(stakes.losses)}`
  )
  if (context.consentedPlanHash === planHash) return { _tag: 'Allowed' }
  // A loss the plan could not count is told as unknown: null on the wire.
  const losses = stakes.losses.map(({ what, count }) => ({ what, count: count ?? null }))
  return { _tag: 'NeedsConsent', planHash, losses, summary: stakes.summary }
}

/** One write an edit operation asks for: the bytes, what they were read from, what they cost. */
interface EditWriteRequest {
  readonly content: string
  readonly basedOn: Pick<ConfigEditSnapshot, 'rootText' | 'sha256'>
  readonly stakes?: WriteStakes | undefined
}

/**
 * Hand the candidate to the guarded writer, then wait for a running app to take it.
 * Nothing here acknowledges a loss: the writer's holds are lifted only by the
 * person's yes the context carries, bound to the plan the writer counted.
 */
const writeThrough = async (
  context: ConsentedWriteContext,
  { content, basedOn, stakes }: EditWriteRequest,
  live: LiveWatch
): Promise<ConfigEditWrite> => {
  const held = heldForStakes(context, content, basedOn, stakes)
  if (held !== undefined && held._tag === 'NeedsConsent') return held
  const running = await live.observe(context.configPath, await lockDirOf(context))
  // The operation built every step it writes: held for what they do, never for being new.
  const built: ConsentedWriteContext = { ...context, builtByOperation: true }
  const outcome = await buildConfigWriteOperations(built).writeFile({
    path: relative(context.projectDir, context.configPath),
    content,
    expectedSha: basedOn.sha256,
    // Only the person's yes to this very plan, which the context carries, lifts a loss.
    acknowledgeDataLoss: held !== undefined,
  })
  const unwritten = unwrittenOf(outcome)
  if (unwritten !== undefined) return unwritten
  if (running === undefined) return { _tag: 'Written', live: false, waitsFor: 'start' }
  // No reload is coming: answer now rather than spend the wait on it.
  if (running.reloadsOnSave === false) return { _tag: 'Written', live: false, waitsFor: 'restart' }
  const taken = await live.awaitTaken(running)
  if (taken === 'taken') return { _tag: 'Written', live: true }
  if (taken === 'silent') return { _tag: 'Written', live: false, waitsFor: 'reload' }
  // Never `done`: the change is taken back when it still can be, and the
  // answer says what the file holds now, so a model has nothing to undo.
  const fileNow = await putBack(context, content, basedOn.rootText)
  return {
    _tag: 'Refused',
    reason: 'would-break-app',
    detail: `The running app refused the change; the file now holds ${FILE_NOW_WORDS[fileNow]}.`,
    fileNow,
  }
}

/** The workspace of one project, as the edit operations' use-case requires it. */
export const buildEditWorkspace = (
  context: ConsentedWriteContext,
  live: LiveWatch = LIVE_WATCH
): (typeof ConfigEditWorkspace)['Service'] => ({
  read: Effect.tryPromise({
    try: async () => readSnapshot(context),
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
          targets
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
})

/** Run the operation `name` with `args` against the project `context` names. */
export const runOperationIn = async (
  context: ConsentedWriteContext,
  name: string,
  args: unknown,
  live: LiveWatch = LIVE_WATCH
): Promise<EditOperationResult> =>
  Effect.runPromise(
    runEditOperation(name, args, context.desktop === true ? 'desktop' : 'terminal').pipe(
      Effect.provideService(ConfigEditWorkspace, buildEditWorkspace(context, live))
    )
  )

/** Run an operation the person runs by hand (`set_brand`) against the project `context` names. */
export const runByHandOperationIn = async (
  context: ConsentedWriteContext,
  name: ByHandEditOperationName,
  args: unknown
): Promise<EditOperationResult> =>
  Effect.runPromise(
    runByHandEditOperation(name, args).pipe(
      Effect.provideService(ConfigEditWorkspace, buildEditWorkspace(context, LIVE_WATCH))
    )
  )

/**
 * What `sovrium mcp` adds behind its write switch: the four file tools and the
 * edit operations, over one project. One gate, both or neither.
 */
export const configWriteSurface = (context: Readonly<ConfigWriteContext>) => ({
  write: buildConfigWriteOperations(context),
  operations: { run: async (name: string, args: unknown) => runOperationIn(context, name, args) },
})
