/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  ViewStateRepository,
  type KeptViewState,
  type ViewStateDatabaseError,
} from '@/application/ports/repositories/tables/view-state-repository'
import { gridKeysOf } from '@/domain/models/app/pages/components/component-types/data/table/view-state-key-service'
import { checkPageAccess } from '@/domain/models/app/pages/page-access-check'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/**
 * A signed-in reader's kept arrangement of a grid: read, stored and forgotten
 * through `/api/view-state/{key}`. Every program is scoped to her own user id;
 * a key carries no user, so another reader's arrangement cannot be named. A page
 * being drawn reads hers through the page renderer's reader (`readViewStates`).
 */

/** Who asks, and which grid. */
interface KeyedCaller {
  readonly userId: string
  readonly key: string
}

/** The declared pages holding a grid whose own key `key` is. */
const pagesNaming = (app: App, key: string): NonNullable<App['pages']> =>
  (app.pages ?? []).filter((page) => [...gridKeysOf(page).values()].includes(key))

/** Whether `session` may open one of `pages`. */
const opensAny = (
  app: App,
  pages: NonNullable<App['pages']>,
  session: SessionInfo | undefined
): boolean =>
  pages.some(
    (page) =>
      checkPageAccess(
        page.access,
        app,
        session,
        typeof page.path === 'string' ? page.path : undefined
      ).allowed
  )

/**
 * `session` overlaid with the roles she holds in `system.user_access`, as the
 * page render overlays it before it judges a page's `access`: without it, a
 * reader admitted to a page only by such a role would be drawn the grid and
 * refused its arrangement.
 */
const withAssignmentRoles = (session: SessionInfo) =>
  Effect.gen(function* () {
    const repo = yield* ViewStateRepository
    const { roles } = yield* repo.readManyWithAccessRoles(session.userId, [])
    return roles.length === 0
      ? session
      : { ...session, effectiveRoles: [...new Set([session.role, ...roles])] }
  })

/**
 * Whether `key` names a grid of the app on a page `session` may open: a grid of
 * a declared page whose own key it is, on a page whose `access` admits her. Her
 * assignment roles are read only when her account's role alone does not.
 */
const namesOpenGrid = (app: App, key: string, session: SessionInfo | undefined) =>
  Effect.gen(function* () {
    const pages = pagesNaming(app, key)
    if (pages.length === 0) return false
    if (opensAny(app, pages, session)) return true
    if (session === undefined) return false
    return opensAny(app, pages, yield* withAssignmentRoles(session))
  })

/** Her arrangement under `key`, when she keeps one. */
export const readViewStateProgram = (
  caller: KeyedCaller
): Effect.Effect<KeptViewState | undefined, ViewStateDatabaseError, ViewStateRepository> =>
  Effect.gen(function* () {
    const repo = yield* ViewStateRepository
    return yield* repo.read(caller.userId, caller.key)
  }).pipe(Effect.withSpan('tables.read-view-state'))

/**
 * Store her arrangement under `key`, replacing the one kept before. `undefined`
 * when the key names no grid of the app on a page she may open: nothing is
 * stored, so she keeps at most one row per real grid.
 */
export const storeViewStateProgram = (
  caller: KeyedCaller & {
    readonly app: App
    readonly session: SessionInfo | undefined
    readonly state: unknown
  }
): Effect.Effect<KeptViewState | undefined, ViewStateDatabaseError, ViewStateRepository> =>
  Effect.gen(function* () {
    if (!(yield* namesOpenGrid(caller.app, caller.key, caller.session))) return undefined
    const repo = yield* ViewStateRepository
    return yield* repo.store(caller.userId, caller.key, caller.state)
  }).pipe(Effect.withSpan('tables.store-view-state'))

/** Forget her arrangement under `key` (Reset view); whether one was kept. */
export const forgetViewStateProgram = (
  caller: KeyedCaller
): Effect.Effect<boolean, ViewStateDatabaseError, ViewStateRepository> =>
  Effect.gen(function* () {
    const repo = yield* ViewStateRepository
    return yield* repo.forget(caller.userId, caller.key)
  }).pipe(Effect.withSpan('tables.forget-view-state'))
