/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `folder` triggers ([internal ref] D2, D7): each granted folder an automation
 * watches is looked at on the engine's own clock (`FolderWatch`), and each file
 * version that finished arriving starts one run per automation watching it.
 *
 * At boot, before the server says it is ready, each bound folder is looked at
 * once: an automation that never looked at it records what is there as
 * handled (it starts nothing for an old folder), and one that did catches up
 * on the files that arrived while the server was stopped. Under the desktop
 * app, a folder granted while the server runs gets the same first look when
 * the grant is applied, before a step can read it.
 *
 * Inert where it cannot act, and the app still starts: with the family off,
 * one `computer_unavailable` warning per automation and no watch; an unbound,
 * missing or refused folder is warned about once per change of state, never
 * once per look, and looked at again until it is back.
 *
 * A look's failure (the database, the disk) is logged and the next look tries
 * again: a watch never stops.
 */

import { Effect, Semaphore } from 'effect'
import { FolderWatch, type FolderLookAnswer } from '@/application/ports/services/folder-watch'
import { resolveAutomationId } from '@/application/use-cases/automations/run-automation'
import {
  claimFolderVersion,
  forgetFolderFiles,
  forgetUndeclaredFolderRecords,
  isFolderAutomationHeld,
  readFolderRecord,
  recordFolderAsSeen,
  runFolderAutomation,
} from '@/application/use-cases/automations/run-folder-automation'
import { computerFailureMessage } from '@/domain/models/app/automations/actions/computer/computer-failure-service'
import {
  folderVersionKey,
  foldFolderLook,
  nextLookInMs,
  pathsGone,
  versionsToRun,
  type FolderFileVersion,
  type FolderSighting,
} from '@/domain/models/app/automations/trigger/folder-trigger-service'
import { triggersOfType } from '@/domain/models/app/automations/trigger-entries-service'
import { computerAccessRefusal } from '@/domain/models/process-env/computer'
import { lookAtFolder, type FolderLook } from '@/infrastructure/computer/computer-folder-look'
import { configOf, currentBinding } from '@/infrastructure/computer/computer-host-live'
import { bestEffort } from '@/infrastructure/logging/best-effort'
import { logError, logWarning } from '@/infrastructure/logging/logger'
import { folderOverCapWarning, folderReachWarning } from './folder-trigger-warnings'
import type { App } from '@/domain/models/app'
import type { Context } from 'effect'

type Automation = NonNullable<App['automations']>[number]

/** Everything a look needs, taken from the server rather than rebuilt. */
type FolderRunServices =
  | Effect.Services<ReturnType<typeof runFolderAutomation>>
  | Effect.Services<ReturnType<typeof claimFolderVersion>>
  | Effect.Services<ReturnType<typeof isFolderAutomationHeld>>

/** One automation watching a folder, with the file types its entry names. */
interface Watching {
  readonly automation: Automation
  readonly fileTypes: readonly string[] | undefined
  /** The definition id, resolved on the first run and kept. */
  readonly automationId: ReturnType<typeof definitionIdOnce>
}

/** One watched folder, mutated only under its lock. */
interface FolderState {
  readonly folder: string
  readonly watching: readonly Watching[]
  readonly lock: Semaphore.Semaphore
  /** The place last bound to the folder. */
  bound: string | undefined
  /** What the last look found, for warning once per change. */
  reach: FolderLook['kind'] | undefined
  sightings: ReadonlyMap<string, FolderSighting>
  /** Each automation's record of handled files; absent until read. */
  readonly records: Map<string, ReadonlyMap<string, string>>
  overCapWarned: boolean
}

/** The definition id of `automation`, resolved once and kept; a failed resolution tries again next time. */
const definitionIdOnce = (automation: Automation) => {
  let known: string | undefined
  return Effect.suspend(() =>
    known !== undefined
      ? Effect.succeed(known)
      : resolveAutomationId(automation.name, automation).pipe(
          Effect.tap((id) =>
            Effect.sync(() => {
              known = id
            })
          )
        )
  )
}

/** The automations each folder starts, by folder name: switched-on automations only. */
const watchedFolders = (app: App): ReadonlyMap<string, readonly Watching[]> =>
  (app.automations ?? [])
    .filter((automation) => automation.enabled !== false)
    .flatMap((automation) => {
      const automationId = definitionIdOnce(automation)
      const entries = triggersOfType(automation, 'folder')
      const folders = [...new Set(entries.map((entry) => entry.folder))]
      return folders.map((folder) => ({
        folder,
        watching: {
          automation,
          automationId,
          fileTypes: entries.find((entry) => entry.folder === folder)?.fileTypes,
        },
      }))
    })
    .reduce(
      (all, { folder, watching }) =>
        new Map([...all, [folder, [...(all.get(folder) ?? []), watching]]]),
      new Map<string, readonly Watching[]>()
    )

/** Say once what changed in the folder's reach: never its place on the disk. */
const reportReach = (state: FolderState, look: FolderLook): void => {
  if (state.reach === look.kind) return
  state.reach = look.kind
  const names = state.watching.map((watching) => watching.automation.name)
  const line = folderReachWarning(look.kind, state.folder, names)
  if (line !== undefined) logWarning(line)
}

/** The record of `watching` on this folder, read once; recorded from `files` when it has none. */
const recordOf = (state: FolderState, watching: Watching, files: readonly FolderFileVersion[]) =>
  Effect.gen(function* () {
    const known = state.records.get(watching.automation.name)
    if (known !== undefined) return known
    const key = { automationName: watching.automation.name, folder: state.folder }
    const read = yield* readFolderRecord(key)
    const record = read ?? (yield* recordFolderAsSeen(key, files))
    state.records.set(watching.automation.name, record)
    return record
  })

/** The look at a folder just bound (at boot, or a grant applied): read or record each record. */
const firstLook = (state: FolderState, bound: string | undefined, now: number) =>
  Effect.gen(function* () {
    state.bound = bound
    state.records.clear()
    const look = yield* lookAtFolder(bound)
    reportReach(state, look)
    if (look.kind !== 'seen') return look
    state.sightings = foldFolderLook(new Map(), look.files, now).sightings
    yield* Effect.forEach(state.watching, (watching) => recordOf(state, watching, look.files), {
      concurrency: 1,
      discard: true,
    })
    return look
  })

/**
 * Start the run of `version`, beside the look: a slow run never holds the
 * folder's clock, and the trigger admission queues what cannot start yet.
 */
const startRun = (
  folder: string,
  watching: Watching,
  context: { readonly app: App; readonly services: Context.Context<FolderRunServices> },
  version: FolderFileVersion
) =>
  Effect.forkChild(
    runFolderAutomation({
      app: context.app,
      automation: watching.automation,
      folder,
      version,
      automationId: watching.automationId,
    }).pipe(
      Effect.provide(context.services),
      Effect.tapCause((cause) =>
        Effect.sync(() =>
          logError('[folder-trigger] a run could not be started', cause, {
            name: watching.automation.name,
          })
        )
      ),
      Effect.ignore
    )
  )

/** Start the runs `watching` owes for `settled` versions, each claimed first. */
const deliver = (
  state: FolderState,
  watching: Watching,
  context: { readonly app: App; readonly services: Context.Context<FolderRunServices> },
  {
    look,
    settled,
  }: {
    readonly look: Extract<FolderLook, { readonly kind: 'seen' }>
    readonly settled: readonly FolderFileVersion[]
  }
) =>
  Effect.gen(function* () {
    const { name } = watching.automation
    const key = { automationName: name, folder: state.folder }
    const record = yield* recordOf(state, watching, look.files)
    const gone = look.complete ? pathsGone(record, look.files) : []
    if (gone.length > 0) {
      yield* forgetFolderFiles(key, gone)
      state.records.set(name, new Map([...record].filter(([path]) => !gone.includes(path))))
    }
    const toRun = versionsToRun(settled, state.records.get(name) ?? record, watching.fileTypes)
    if (toRun.length === 0) return
    // A paused automation claims nothing: its files run once it is resumed.
    if (yield* isFolderAutomationHeld(watching.automation)) return
    yield* Effect.forEach(
      toRun,
      (version) =>
        Effect.gen(function* () {
          const claimed = yield* claimFolderVersion(key, version)
          const current = state.records.get(name) ?? new Map<string, string>()
          state.records.set(name, new Map([...current, [version.path, folderVersionKey(version)]]))
          if (claimed) yield* startRun(state.folder, watching, context, version)
        }),
      { concurrency: 1, discard: true }
    )
  })

/** The answer of a look that did not reach the folder: looked at again later. */
const UNREACHED: FolderLookAnswer = {
  place: undefined,
  nextLookInMs: nextLookInMs({ reached: false, unsettled: false, hinted: false }),
}

/** Say once that the folder holds more files than one look reads. */
const warnOverCap = (state: FolderState): void => {
  if (state.overCapWarned) return
  state.overCapWarned = true
  logWarning(folderOverCapWarning(state.folder))
}

/** One look on the folder's clock: fold it in, then start what each automation owes. */
const lookOnClock = (
  state: FolderState,
  context: {
    readonly app: App
    readonly services: Context.Context<FolderRunServices>
    readonly binding: ReturnType<typeof currentBinding>
  }
): Effect.Effect<FolderLookAnswer> =>
  Effect.gen(function* () {
    const bound = (yield* context.binding)(state.folder)
    return yield* Semaphore.withPermits(
      state.lock,
      1
    )(
      Effect.gen(function* () {
        const now = Date.now()
        const look =
          bound === state.bound ? yield* lookAtFolder(bound) : yield* firstLook(state, bound, now)
        reportReach(state, look)
        if (look.kind !== 'seen') {
          state.sightings = new Map()
          return UNREACHED
        }
        if (!look.complete) warnOverCap(state)
        const folded = foldFolderLook(state.sightings, look.files, now)
        state.sightings = folded.sightings
        yield* Effect.forEach(
          state.watching,
          (watching) => deliver(state, watching, context, { look, settled: folded.settled }),
          { concurrency: 1, discard: true }
        )
        return {
          place: look.place,
          nextLookInMs: nextLookInMs({ reached: true, unsettled: folded.unsettled, hinted: false }),
        }
      })
    )
  }).pipe(
    Effect.provide(context.services),
    Effect.catchCause((cause) =>
      Effect.sync((): FolderLookAnswer => {
        logError('[folder-trigger] a look at a folder failed; the next look tries again', cause, {
          folder: state.folder,
        })
        return UNREACHED
      })
    )
  )

/** The first look at a folder just granted, under its lock. Never fails. */
const rebind = (
  state: FolderState,
  services: Context.Context<FolderRunServices>,
  bound: string | undefined
): Effect.Effect<void> =>
  bound === state.bound
    ? Effect.void
    : Semaphore.withPermits(
        state.lock,
        1
      )(firstLook(state, bound, Date.now())).pipe(
        Effect.provide(services),
        Effect.catchCause((cause) =>
          Effect.sync(() =>
            logError('[folder-trigger] the first look at a granted folder failed', cause, {
              folder: state.folder,
            })
          )
        ),
        Effect.asVoid
      )

/** With the family off: one warning per automation a folder trigger starts, and no watch. */
const warnInert = (
  folders: ReadonlyMap<string, readonly Watching[]>,
  refusal: NonNullable<ReturnType<typeof computerAccessRefusal>>
): void => {
  for (const watching of [...folders.values()].flat()) {
    logWarning(
      `[computer] ${computerFailureMessage(refusal.code, `the folder trigger of the automation "${watching.automation.name}" is inert: ${refusal.detail}`)}`
    )
  }
}

/** Look at `folder` once now, then hand it to the clock. */
const armFolder = (
  folder: string,
  watching: readonly Watching[],
  context: {
    readonly app: App
    readonly services: Context.Context<FolderRunServices>
    readonly binding: ReturnType<typeof currentBinding>
  }
) =>
  Effect.gen(function* () {
    const state: FolderState = {
      folder,
      watching,
      lock: Semaphore.makeUnsafe(1),
      bound: undefined,
      reach: undefined,
      sightings: new Map(),
      records: new Map(),
      overCapWarned: false,
    }
    yield* rebind(state, context.services, (yield* context.binding)(folder))
    // A folder still unbound after its first look has said so; the clock looks again.
    if (state.reach === undefined) reportReach(state, { kind: 'unbound' })
    const folderWatch = yield* FolderWatch
    yield* folderWatch.watch(folder, {
      look: () => lookOnClock(state, context),
      rebound: (place) => rebind(state, context.services, place),
    })
  })

/**
 * Arm the `folder` triggers of `app`: the family off, one warning per
 * automation; otherwise each folder looked at once now, then on its clock.
 */
export const registerFolderTriggers = (
  app: App
): Effect.Effect<readonly string[], never, FolderWatch | FolderRunServices> =>
  Effect.gen(function* () {
    // The record of a watch the config dropped goes first, whatever the family's state.
    const forget = bestEffort('[folder-trigger] forgetting undeclared watches failed; next boot')
    yield* forgetUndeclaredFolderRecords(app).pipe(forget.effect(0))
    const folders = watchedFolders(app)
    if (folders.size === 0) return []
    const config = configOf(process.env)
    const refusal = computerAccessRefusal(config, 'engine')
    if (refusal !== undefined) {
      warnInert(folders, refusal)
      return []
    }
    const context = {
      app,
      services: yield* Effect.context<FolderRunServices>(),
      binding: currentBinding(config),
    }
    yield* Effect.forEach(
      [...folders],
      ([folder, watching]) => armFolder(folder, watching, context),
      { concurrency: 1, discard: true }
    )
    return [...folders.keys()]
  }).pipe(Effect.withSpan('scheduling.register-folder-triggers'))
