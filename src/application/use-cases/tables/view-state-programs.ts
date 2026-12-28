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
import { filterBarKeysOf } from '@/domain/models/app/pages/components/component-types/data/filter-bar-view-state-key-service'
import { gridKeysOf } from '@/domain/models/app/pages/components/component-types/data/table/view-state-key-service'
import { checkPageAccess } from '@/domain/models/app/pages/page-access-check'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/**
 * A signed-in reader's kept arrangement of a grid, or applied conditions of a
 * filter bar: read, stored and forgotten through `/api/view-state/{key}`. Every
 * program is scoped to her own user id; a key carries no user, so another
 * reader's state cannot be named. A page being drawn reads hers through the page
 * renderer's reader (`readViewStates`).
 */

/** Who asks, and which grid. */
interface KeyedCaller {
  readonly userId: string
  readonly key: string
}

/** What a key names: a grid's arrangement, or a filter bar's applied conditions. */
type KeptKind = 'grid' | 'bar'

/** The declared pages holding a component of `kind` whose own key `key` is. */
const pagesNaming = (app: App, key: string, kind: KeptKind): NonNullable<App['pages']> =>
  (app.pages ?? []).filter((page) =>
    [...(kind === 'bar' ? filterBarKeysOf(page) : gridKeysOf(page)).values()].includes(key)
  )

/** The kind of component `key` names on a declared page, a bar first; none for any other key. */
const kindNamed = (app: App, key: string): KeptKind | undefined => {
  if (pagesNaming(app, key, 'bar').length > 0) return 'bar'
  return pagesNaming(app, key, 'grid').length > 0 ? 'grid' : undefined
}

/**
 * Whether `state` holds a member its key's component does not keep: a bar keeps
 * its `filter` alone, and a grid never keeps one.
 */
const holdsForeignMember = (kind: KeptKind, state: unknown): boolean => {
  const members = typeof state === 'object' && state !== null ? Object.keys(state) : []
  return kind === 'bar' ? members.some((member) => member !== 'filter') : members.includes('filter')
}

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
 * Whether `key` names a `kind` of the app on a page the caller may open: one of
 * a declared page whose own key it is, on a page whose `access` admits her. Her
 * session is read only when no such page is open to everyone, and her
 * assignment roles only when her account's role alone does not admit her: a
 * save on an open page costs no read beyond its own statement.
 */
const namesOpenComponent = <E>(
  app: App,
  key: string,
  kind: KeptKind,
  readSession: Effect.Effect<SessionInfo | undefined, E>
) =>
  Effect.gen(function* () {
    const pages = pagesNaming(app, key, kind)
    if (pages.length === 0) return false
    if (opensAny(app, pages, undefined)) return true
    const session = yield* readSession
    if (session === undefined) return false
    if (opensAny(app, pages, session)) return true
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

/** What a store answers: the state kept, a key naming nothing she may open, or a foreign member. */
export type StoreViewStateOutcome = KeptViewState | 'not-found' | 'refused'

/**
 * Store her state under `key`, replacing the one kept before. `'not-found'`
 * when the key names no grid or filter bar of the app on a page she may open:
 * nothing is stored, so she keeps at most one row per real component.
 * `'refused'` when the state holds a member that component does not keep (a
 * grid member under a bar's key, a `filter` under a grid's). `readSession`
 * reads her session as a page's `access` judges it, only when that is needed.
 */
export const storeViewStateProgram = <E>(
  caller: KeyedCaller & {
    readonly app: App
    readonly readSession: Effect.Effect<SessionInfo | undefined, E>
    readonly state: unknown
  }
): Effect.Effect<
  StoreViewStateOutcome,
  ViewStateDatabaseError | E,
  ViewStateRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const kind = kindNamed(caller.app, caller.key)
    if (kind === undefined) return 'not-found'
    if (holdsForeignMember(kind, caller.state)) {
      const opens = yield* namesOpenComponent(caller.app, caller.key, kind, caller.readSession)
      return opens ? 'refused' : 'not-found'
    }
    if (!(yield* namesOpenComponent(caller.app, caller.key, kind, caller.readSession))) {
      return 'not-found'
    }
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
