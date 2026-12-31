/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'

/** Database error for a reader's kept grid arrangements. */
export class ViewStateDatabaseError extends Data.TaggedError('ViewStateDatabaseError')<{
  readonly cause: unknown
}> {}

/** One arrangement a reader keeps: its key, the arrangement as stored, when it was stored. */
export interface KeptViewState {
  readonly key: string
  readonly state: unknown
  readonly updatedAt: Date
}

/** A reader's assignment roles and her kept arrangements, as one page render reads them. */
export interface ReaderPageFacts {
  readonly roles: readonly string[]
  readonly kept: readonly { readonly key: string; readonly state: unknown }[]
}

/**
 * `system.user_view_state` port — a signed-in reader's arrangement of a grid,
 * one row per reader and grid key (`<page path>#<grid id>`). Every method is
 * scoped to one user id: no method reads or writes another reader's row.
 * Erased with her account (the foreign key cascades).
 */
export class ViewStateRepository extends Context.Service<
  ViewStateRepository,
  {
    /** Her arrangement under `key`, when she keeps one. */
    readonly read: (
      userId: string,
      key: string
    ) => Effect.Effect<KeptViewState | undefined, ViewStateDatabaseError>

    /** Her arrangements under any of `keys`, in one read; the keys she keeps none under are absent. */
    readonly readMany: (
      userId: string,
      keys: readonly string[]
    ) => Effect.Effect<readonly KeptViewState[], ViewStateDatabaseError>

    /**
     * {@link readMany}, and the distinct assignment roles she holds in
     * `system.user_access`, in ONE statement: the two per-reader reads a page
     * drawn for her makes before it draws anything. Her roles are empty when
     * the app keeps no assignments.
     */
    readonly readManyWithAccessRoles: (
      userId: string,
      keys: readonly string[]
    ) => Effect.Effect<ReaderPageFacts, ViewStateDatabaseError, OrganizationBoundary>

    /** Store `state` under `key`, replacing the arrangement kept before; what is now kept. */
    readonly store: (
      userId: string,
      key: string,
      state: unknown
    ) => Effect.Effect<KeptViewState, ViewStateDatabaseError>

    /** Forget her arrangement under `key`; whether one was kept. */
    readonly forget: (userId: string, key: string) => Effect.Effect<boolean, ViewStateDatabaseError>
  }
>()('ViewStateRepository') {}

/**
 * A signed-in reader's kept arrangements of the grids `keys` name, read in one
 * query for a page being drawn: each kept one by its key, as stored. A key she
 * keeps none under is absent.
 */
export type ReadViewStates = (
  userId: string,
  keys: readonly string[]
) => Promise<ReadonlyMap<string, unknown>>

/**
 * A signed-in reader's assignment roles and her kept arrangements of the grids
 * `keys` name, read in one query when a page is drawn for her: the role overlay
 * and the arrangement pass share it, so keeping an arrangement costs the page
 * no statement of its own.
 */
export type ReadReaderPageFacts = (
  userId: string,
  keys: readonly string[]
) => Promise<{ readonly roles: readonly string[]; readonly kept: ReadonlyMap<string, unknown> }>

/**
 * The page renderer's readers of a signed-in reader's kept arrangements, both
 * optional: absent, a page keeps no arrangement for her.
 */
export interface ViewStateReads {
  /** Her kept grid arrangements, by key, in one read. */
  readonly readViewStates?: ReadViewStates
  /**
   * Her assignment roles and her kept arrangements in ONE read, for a page
   * holding a keyed grid: the role overlay asks it in place of the role read
   * alone, and the arrangement pass is answered from it.
   */
  readonly readReaderPageFacts?: ReadReaderPageFacts
}
