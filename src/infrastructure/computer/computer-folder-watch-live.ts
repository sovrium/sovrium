/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { watch, type FSWatcher } from 'node:fs'
import { Deferred, Duration, Effect, Layer } from 'effect'
import { FolderWatch, type FolderWatcher } from '@/application/ports/services/folder-watch'
import { isDesktopEnv } from '@/domain/models/process-env/browser'
import { logWarning } from '@/infrastructure/logging/logger'
import { processDesktopChannel } from './computer-desktop-channel'
import type { Scope } from 'effect'

/**
 * The `FolderWatch` Live ([internal ref] D7, rule E3): one looping fiber per watched
 * folder, forked in this layer's scope, and at most one OS watch per folder on
 * the place its last look reached. An OS event only wakes the fiber early; the
 * fiber sleeps the interval its look answered otherwise, so a saturated or
 * silent event stream delays a run by at most one interval.
 *
 * Under the desktop app the layer listens to the person's `grants` frames:
 * each watched folder is told its new place, and the channel applies the
 * grants only once every folder was told, so the first look at a newly
 * granted folder happens before a step can read it. A folder taking longer
 * than {@link REBIND_WAIT_MS} lets the grants apply anyway.
 *
 * Closing the scope interrupts every loop, closes every OS watch and stops
 * listening to the grants.
 */

/** How long a change of grants waits for the watched folders to take it. */
const REBIND_WAIT_MS = 10_000

/** One watched folder: its watcher, the OS watch on its place, and the wake of its loop. */
interface Watched {
  readonly folder: string
  readonly watcher: FolderWatcher
  os: { readonly place: string; readonly handle: FSWatcher } | undefined
  wake: Deferred.Deferred<void>
  hinted: boolean
}

/** Close the OS watch of `watched`, when it has one. */
const closeOsWatch = (watched: Watched): void => {
  watched.os?.handle.close()
  watched.os = undefined
}

/** Listen for change events on `place`, each one waking the loop early; nothing when it cannot. */
const listenAt = (watched: Watched, place: string | undefined): void => {
  if (watched.os?.place === place) return
  closeOsWatch(watched)
  if (place === undefined) return
  try {
    const handle = watch(place, { persistent: false }, () => {
      watched.hinted = true
      Deferred.doneUnsafe(watched.wake, Effect.void)
    })
    handle.on('error', () => closeOsWatch(watched))
    watched.os = { place, handle }
  } catch {
    // No event stream on this place: the looks alone find its files.
    watched.os = undefined
  }
}

/** Look, listen where the look reached, then wait for the next look or an event. */
const loopOf = (watched: Watched): Effect.Effect<never> =>
  Effect.forever(
    Effect.gen(function* () {
      const { hinted } = watched
      watched.hinted = false
      watched.wake = Deferred.makeUnsafe<void>()
      const answer = yield* watched.watcher.look(hinted)
      listenAt(watched, answer.place)
      yield* Effect.raceFirst(
        Effect.sleep(Duration.millis(answer.nextLookInMs)),
        Deferred.await(watched.wake)
      )
    })
  )

/** Tell every watched folder its place under `grants`, each at most {@link REBIND_WAIT_MS}. */
const toldGrants = (
  watching: ReadonlyMap<string, Watched>,
  grants: ReadonlyMap<string, string>
): Effect.Effect<void> =>
  Effect.forEach(
    [...watching.values()],
    (watched) =>
      watched.watcher
        .rebound(grants.get(watched.folder))
        .pipe(Effect.timeoutOption(Duration.millis(REBIND_WAIT_MS)), Effect.asVoid),
    { concurrency: 4, discard: true }
  )

const makeFolderWatch = Effect.gen(function* () {
  const scope: Scope.Scope = yield* Effect.scope
  const watching = yield* Effect.acquireRelease(
    Effect.sync(() => new Map<string, Watched>()),
    (all) =>
      Effect.sync(() => {
        for (const watched of all.values()) closeOsWatch(watched)
        all.clear()
      })
  )
  if (isDesktopEnv(process.env)) {
    const services = yield* Effect.context<never>()
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        processDesktopChannel().onGrants((grants) =>
          Effect.runPromiseWith(services)(toldGrants(watching, grants))
        )
      ),
      (stop) => Effect.sync(stop)
    )
  }
  return FolderWatch.of({
    watch: Effect.fn('computer.folder-watch.watch')(function* (folder, watcher) {
      if (watching.has(folder)) {
        logWarning(
          `[computer] the folder "${folder}" is watched twice; the second watch is ignored`
        )
        return
      }
      const watched: Watched = {
        folder,
        watcher,
        os: undefined,
        wake: Deferred.makeUnsafe<void>(),
        hinted: false,
      }
      watching.set(folder, watched)
      yield* Effect.forkIn(loopOf(watched), scope)
    }),
  })
})

/** The live layer: every watch held for the life of the runtime that built it. */
export const FolderWatchLive = Layer.effect(FolderWatch, makeFolderWatch)
