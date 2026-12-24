/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, type Effect } from 'effect'

/**
 * FolderWatch — the clock a `folder` trigger looks at its folder on
 * ([internal ref] D7), held for the server's life.
 *
 * Each watched folder is looked at on the caller's own schedule: a look
 * answers when the next one is due. The operating system's change events on
 * the place the look reached only bring that next look forward; a look never
 * waits for one. Under the desktop app, a change of the person's grants is
 * told to each watched folder before a step can use the new grant, so the
 * first look at a newly granted folder happens before anything else reads it.
 *
 * Every watch ends with the server: its timers are interrupted and its OS
 * watches closed.
 */

/** What one look found out, for the clock. */
export interface FolderLookAnswer {
  /** The folder's place the look reached, to listen for change events on; none when unreachable. */
  readonly place: string | undefined
  /** When the next look is due, in milliseconds. */
  readonly nextLookInMs: number
}

/** What a watched folder does on its clock and on a change of grants. */
export interface FolderWatcher {
  /** One look at the folder; `hinted` when a change event brought it forward. */
  readonly look: (hinted: boolean) => Effect.Effect<FolderLookAnswer>
  /** The person's grants changed: the place now bound to the folder, or none. */
  readonly rebound: (place: string | undefined) => Effect.Effect<void>
}

export class FolderWatch extends Context.Service<
  FolderWatch,
  {
    /** Look at `folder` on its clock from now on, until the server stops. */
    readonly watch: (folder: string, watcher: FolderWatcher) => Effect.Effect<void>
  }
>()('FolderWatch') {}
