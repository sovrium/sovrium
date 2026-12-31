/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who a press of one of a page's buttons is judged for (an automation, an AI
 * action, an emailed list): the reader a visit to that page is served to.
 *
 * Her session comes from the router's own reader, with the roles her access
 * grants give her, as the page lays them over it. Beside it stand the passwords
 * this request carries the unlock of (a table's, and the one a page asks for),
 * and the signing page her signing session shows.
 */

import { Data, Effect } from 'effect'
import { getUserAccessRoles } from '@/application/use-cases/tables/user-groups'
import { withAccessRoles } from '@/domain/models/app/auth/access-role-overlay-service'
import { isSigningPageName } from '@/domain/models/app/pages/signing-page-name-service'
import { logError } from '@/infrastructure/logging/logger'
import { pagePasswordDoor } from '@/presentation/api/forms/page-password-routes'
import { isDoorUnlocked } from '@/presentation/api/forms/shared-password-door'
import { unlockedReadPasswordsOf } from '@/presentation/api/middleware/read-password-unlocks'
import {
  carriesSigningCookie,
  signingPageShown,
} from '@/presentation/api/middleware/signing-session'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { PageReader } from '@/domain/models/app/pages/drawn-page-service'
import type { Context } from 'hono'

type Page = NonNullable<App['pages']>[number]

/** The router's own session reader, the one a page's `access` is judged on at render. */
export type PageSessionReader = (headers: Headers) => Promise<SessionInfo | undefined>

/** The router's session reader did not answer. */
export class PageSessionReadError extends Data.TaggedError('PageSessionReadError')<{
  readonly cause: unknown
}> {}

/** What a road reads its presser with. */
export interface PagePress {
  readonly getSession: PageSessionReader | undefined
  /** The pages holding what is pressed, asked only of a request in a signing session. */
  readonly pagesHolding: () => readonly Page[]
}

/**
 * The signing pages, among those holding what is pressed, that this request's
 * signing session shows. Read only where one can be shown: an app with a
 * signing flow, a request carrying the cookie, a signing page holding it.
 */
const signingPagesShown = (c: Context, app: App, pagesHolding: PagePress['pagesHolding']) =>
  Effect.gen(function* () {
    if ((app.signatures ?? []).length === 0 || !carriesSigningCookie(c)) return new Set<string>()
    const names = pagesHolding()
      .map((page) => page.name)
      .filter((name) => isSigningPageName(app, name))
    const shown = yield* Effect.filter(names, (name) =>
      signingPageShown(c, app, name).pipe(Effect.map((signing) => signing !== undefined))
    )
    return new Set(shown)
  })

/** The reader a press of `c` is judged for; it fails when her session could not be read. */
export const pagePressReader = (c: Context, app: App, press: PagePress) =>
  Effect.gen(function* () {
    const { getSession, pagesHolding } = press
    const session =
      getSession === undefined
        ? undefined
        : yield* Effect.tryPromise({
            try: () => getSession(c.req.raw.headers),
            catch: (cause) => new PageSessionReadError({ cause }),
          })
    const signed = yield* signingPagesShown(c, app, pagesHolding)
    const reader: PageReader = {
      session:
        session === undefined
          ? undefined
          : withAccessRoles(session, yield* getUserAccessRoles(session.userId)),
      unlockedReadPasswords: unlockedReadPasswordsOf(c, app),
      hasUnlocked: (page) => {
        const door = pagePasswordDoor(page)
        return door !== undefined && isDoorUnlocked(c, app, door)
      },
      signsOn: (page) => signed.has(page.name),
      now: Date.now(),
    }
    return reader
  })

/**
 * {@link pagePressReader} for a road only a signed-in person takes: `undefined`
 * when her session could not be read, logged under `road`, so the request is
 * answered as for a page she may not open.
 */
export const signedInPagePressReader = (c: Context, app: App, press: PagePress, road: string) =>
  pagePressReader(c, app, press).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError(`[${road}] the page session could not be read`, cause))
    ),
    // effect-swallow: logged above; a session that cannot be read admits no
    // page, so the request answers 404 as for a page the caller may not open.
    Effect.orElseSucceed(() => undefined)
  )
