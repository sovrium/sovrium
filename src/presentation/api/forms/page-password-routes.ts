/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A page behind a shared password (`pages[].access.password: $env.NAME`): the
 * prompt in place of the page until the request carries its unlock cookie, and
 * the route that takes the typed password.
 *
 * The door is the forms feature's (`shared-password-door.ts`), mounted in front
 * of every route that draws a page (`lockPasswordPagesOn`, injected into the
 * page routes): a `GET`/`HEAD` whose path renders a page with a password, its
 * markdown twin (`<path>.md`) and its `/{lang}/` addresses included, is
 * answered with the prompt before any page route runs, while the engine's own
 * addresses mounted ahead of the pages stay reachable. The password guards the page, not the
 * records it draws: a page showing a table everyone may read is refused when the
 * config is read (`shared-password-validation.ts`); the page is never stored by
 * a cache (`page-cacheability.ts`) and is left out of every anonymous surface
 * (`is-public.ts`), so an unlocked copy is never replayed to another visitor.
 */

import { primaryPagePath } from '@/domain/kernel/matching/localized-path'
import { passwordPageAt } from '@/domain/models/app/pages/password-page-lookup-service'
import {
  answerPasswordPrompt,
  answerUnlockAttempt,
  isDoorUnlocked,
  type SharedPasswordDoor,
} from './shared-password-door'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'
import type { Context, Hono, Next } from 'hono'

/**
 * The one address standing for a page: its door key and the name its unlock
 * route takes. A page's `name` is free text that two pages may share, so it
 * would let one page's cookie open the other; route patterns are unique.
 */
const pageIdentityOf = (page: Readonly<Page>): string => primaryPagePath(page.path)

/** The page's shared-password door, when its extended `access` names a password. */
export const pagePasswordDoor = (
  page: Readonly<Page> | undefined
): SharedPasswordDoor | undefined => {
  const access = page?.access
  if (page === undefined || access === undefined || typeof access !== 'object') return undefined
  const { password } = access as { readonly password?: string }
  return password === undefined ? undefined : { key: `page:${pageIdentityOf(page)}`, password }
}

/** Whether a request may use `page` as far as its password goes: it asks none, or this request unlocked it. */
export const isPageUnlocked = (c: Context, app: App, page: Readonly<Page>): boolean => {
  const door = pagePasswordDoor(page)
  return door === undefined || isDoorUnlocked(c, app, door)
}

/** The unlock route of a page, naming the page so the door is known before the body is read. */
const unlockActionOf = (page: Readonly<Page>): string =>
  `/api/pages/unlock?page=${encodeURIComponent(pageIdentityOf(page))}`

/** The address a static page path is reached at, else the root. */
const fallbackReturnOf = (page: Readonly<Page>): string =>
  typeof page.path === 'string' && !page.path.includes(':') ? page.path : '/'

/**
 * The prompt in place of the page a request asks for, when that page names a
 * password and the request does not carry its unlock cookie; else the request
 * goes on to the page routes.
 */
const lockPasswordPages =
  (app: App) =>
  async (c: Context, next: Next): Promise<Response | void> => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return next()
    const page = passwordPageAt(app, c.req.path)
    if (page === undefined || pagePasswordDoor(page) === undefined) return next()
    if (isPageUnlocked(c, app, page)) {
      // The unlocked page is this visitor's alone: no cache may keep it for another.
      await next()
      c.res.headers.set('Cache-Control', 'private, no-store')
      return
    }
    const { search } = new URL(c.req.url)
    return answerPasswordPrompt(c, app, {
      action: unlockActionOf(page),
      returnTo: `${c.req.path}${search}`,
    })
  }

/** Whether any page of the app names a shared password. */
const hasPasswordPages = (app: App): boolean =>
  (app.pages ?? []).some((page) => pagePasswordDoor(page) !== undefined)

/**
 * The lock in front of every route that draws a page, injected by the
 * composition root into `setupPageRoutes`, after the engine's own addresses
 * (assets, SEO, short links, redirects, the console, the feed) and before the
 * homepage, the markdown twin, the language routes and the catch-all. An app
 * whose pages name no password mounts nothing.
 */
export function lockPasswordPagesOn<T extends Hono>(honoApp: T, app: App): T {
  if (!hasPasswordPages(app)) return honoApp
  return honoApp.use('*', lockPasswordPages(app)) as T
}

/**
 * Chain the page doors' unlock route, `POST /api/pages/unlock?page=<path>`
 * (404 for no such page, or a page with no password). An app whose pages name
 * no password mounts none.
 */
export function chainPagePasswordDoors<T extends Hono>(honoApp: T, app: App): T {
  if (!hasPasswordPages(app)) return honoApp
  return honoApp.post('/api/pages/unlock', (c) => {
    const named = c.req.query('page')
    const page = (app.pages ?? []).find((candidate) => pageIdentityOf(candidate) === named)
    const door = pagePasswordDoor(page)
    if (page === undefined || door === undefined) return c.notFound()
    return answerUnlockAttempt(c, app, {
      ...door,
      action: unlockActionOf(page),
      fallbackReturn: fallbackReturnOf(page),
    })
  }) as T
}
