/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { grantShapeRefusal } from './computer-desktop-frames'

/**
 * The folders the desktop app granted, as the engine's half of the channel
 * keeps them ([internal ref] D4, D5). Each `grants` frame replaces the whole set; a
 * stdin line too long to read, or a keyed `grants` line that cannot be read,
 * clears it (Revision 2, Decision B): a revoke that failed to arrive must not
 * leave a folder granted. A line without this spawn's key never touches it.
 */

/** How long a read of the grants waits for the desktop app's first `grants` frame. */
const GRANTS_WAIT_MS = 2000

/** Told the grants the engine keeps; the grants are read once its promise settled. */
export type GrantsListener = (grants: ReadonlyMap<string, string>) => Promise<void>

/** What the grants need of the channel's state, mutated only by the reader of its stdin. */
export interface GrantsState {
  ended: boolean
  /** The kept grants, by name; `undefined` until the first `grants` frame. */
  grants: ReadonlyMap<string, string> | undefined
  /** Woken on `hello`, on `grants` and at the end. */
  readonly helloWaiters: Set<() => void>
  /** Told each kept `grants` frame before it is applied. */
  readonly grantsListeners: Set<GrantsListener>
  /** The `grants` frames still being told to the listeners, applied in order. */
  applying: Promise<void>
  /** How many `grants` frames are still being told: reads of the grants wait for them. */
  pendingGrants: number
}

/** What the grants need of the channel's streams. */
export interface GrantsIo {
  readonly warn: (message: string) => void
  /** Why the engine drops a granted folder, or `undefined` to keep it. */
  readonly grantRefusal?: (path: string) => string | undefined
}

/** Wake every waiter: each one that is answered removes itself, the others wait on. */
export const wakeHelloWaiters = (state: Pick<GrantsState, 'helloWaiters'>): void => {
  for (const wake of [...state.helloWaiters]) wake()
}

/** The grants the engine keeps, each one it drops warned about by name, never by path. */
export const keptGrants = (
  io: GrantsIo,
  folders: readonly { readonly name: string; readonly path: string }[]
): ReadonlyMap<string, string> =>
  new Map(
    folders.flatMap((grant) => {
      const shape = grantShapeRefusal(grant)
      if (shape !== undefined) {
        io.warn(`[computer] a folder granted in the desktop app was not bound: ${shape}`)
        return []
      }
      const refusal = io.grantRefusal?.(grant.path)
      if (refusal === undefined) return [[grant.name, grant.path] as const]
      io.warn(
        `[computer] the folder "${grant.name}" granted in the desktop app was not bound: ${refusal}`
      )
      return []
    })
  )

/**
 * Apply one `grants` frame: told to every listener first (a folder trigger
 * looks at a newly granted folder there), then read by everything else.
 * Frames are applied in the order they came.
 */
export const applyGrants = (state: GrantsState, kept: ReadonlyMap<string, string>): void => {
  state.pendingGrants += 1
  state.applying = state.applying
    .then(() => Promise.allSettled([...state.grantsListeners].map((listener) => listener(kept))))
    .then(() => {
      state.grants = kept
      state.pendingGrants -= 1
      wakeHelloWaiters(state)
    })
}

/**
 * Clear the grants after a line that may have carried them could not be read,
 * in order behind every frame already read: no folder is granted until the
 * next `grants` frame. Before any `grants` frame nothing is kept, so nothing
 * is cleared, and a first read still waits for the real set.
 */
export const clearGrants = (state: GrantsState, io: GrantsIo, why: string): void => {
  if (state.grants === undefined && state.pendingGrants === 0) return
  io.warn(`[computer] desktop channel protocol: ${why}; every granted folder is unbound`)
  applyGrants(state, new Map())
}

/**
 * The kept grants, waiting up to {@link GRANTS_WAIT_MS} for the first `grants`
 * frame, and for every frame still being told to its listeners.
 */
export const awaitGrants = (state: GrantsState): Effect.Effect<ReadonlyMap<string, string>> =>
  Effect.callback<ReadonlyMap<string, string>>((resume) => {
    const settle = (timedOut: boolean): void => {
      if (state.pendingGrants > 0 && !state.ended) return
      if (state.grants === undefined && !state.ended && !timedOut) return
      clearTimeout(timer)
      state.helloWaiters.delete(wake)
      resume(Effect.succeed(state.grants ?? new Map()))
    }
    const wake = (): void => settle(false)
    const waitMs = state.grants === undefined && !state.ended ? GRANTS_WAIT_MS : 0
    const timer = setTimeout(() => settle(true), waitMs)
    state.helloWaiters.add(wake)
    return Effect.sync(() => {
      clearTimeout(timer)
      state.helloWaiters.delete(wake)
    })
  })
