/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The page a signature says it was signed from, and the statements she may sign
 * there.
 *
 * She signs from a page she may open and from a pad that page draws for her,
 * judged by the page route's own rules: its password unlocked by this request,
 * not a page she is sent from to choose or open an organisation, its `access`,
 * never a signing flow's page, no embedded form she may not see,
 * and no block its `visibility` or its opening button withholds from her. The
 * templates the page places are part of it, those they place in turn too, and no
 * other template is. Two pages may share a name: each one she may open counts. A
 * name none of them answers is one the app does not declare.
 */

import { Data, Effect } from 'effect'
import { getUserAccessRoles } from '@/application/use-cases/tables/user-groups'
import { isSentToOrganizationPages } from '@/domain/models/app/pages/organization-page-route-service'
import { checkPageAccess } from '@/domain/models/app/pages/page-access-check'
import { padStatementsIn } from '@/domain/models/app/signatures/signature-capture-service'
import { logError } from '@/infrastructure/logging/logger'
import { evaluateEmbeddedFormRefsAccess } from '@/presentation/render/forms/form-ref-access-check'
import { applyCallerCapabilityGate } from '@/presentation/render/resolve/caller-capability-gate'
import { expandMatchedPageReferences } from '@/presentation/render/resolve/component-reference-expansion'
import { collectFromComponentTree } from '@/presentation/render/resolve/component-walker'
import { signingPageAdmitted } from '@/presentation/render/resolve/signing-context-resolver'
import {
  applyOverlayTriggerGate,
  applyVisibilityToComponents,
  extractVisibility,
} from '@/presentation/render/resolve/visibility-filter'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { Context } from 'hono'

/** What the page routes themselves answer of a request, handed in by the composition root. */
export interface PageDoors {
  /** The router's own session reader, the one a page's `access` is judged on at render. */
  readonly getSession: ((headers: Headers) => Promise<SessionInfo | undefined>) | undefined
  /** Whether the password of a page, when it asks one, is unlocked by the request. */
  readonly isPageUnlocked: (c: Context, app: App, page: Page) => boolean
}

/** What a signature names: the page it was signed from, and the field it signs. */
interface SignedFrom {
  readonly page: string
  readonly field: string
}

/** The router's session reader did not answer. */
class SigningSessionReadError extends Data.TaggedError('SigningSessionReadError')<{
  readonly cause: unknown
}> {}

/** Whether the page route draws `page` for `reader`. */
const isServed = (app: App, page: Page, reader: SessionInfo | undefined): boolean =>
  !isSentToOrganizationPages(app, page, reader) &&
  checkPageAccess(page.access, app, reader).allowed &&
  signingPageAdmitted(page, { app }) &&
  evaluateEmbeddedFormRefsAccess(app, page, reader) === 'allow'

/** What `page` draws for `reader`, its session gates applied as the page route applies them. */
const drawnFor = (app: App, page: Page, session: SessionInfo | undefined): Page['components'] =>
  applyOverlayTriggerGate(
    page.components,
    applyVisibilityToComponents(
      applyCallerCapabilityGate(page.components, { session, app }),
      session,
      app
    )
  )

/** Whether a block of `page` is shown to some readers only. */
const isGated = (page: Page): boolean =>
  collectFromComponentTree(page.components, {
    visit: (node) => (extractVisibility(node) === undefined ? [] : [true]),
  }).length > 0

/** Her session as the router reads it; `undefined` when it cannot be read or is another's. */
const sessionOf = (
  c: Context,
  { getSession }: PageDoors,
  userId: string
): Effect.Effect<SessionInfo | undefined> =>
  getSession === undefined
    ? Effect.undefined
    : Effect.tryPromise({
        try: () => getSession(c.req.raw.headers),
        catch: (cause) => new SigningSessionReadError({ cause }),
      }).pipe(
        Effect.map((session) => (session?.userId === userId ? session : undefined)),
        Effect.tapCause((cause) =>
          Effect.sync(() =>
            logError('[signatures] who signs could not be read for her page', cause)
          )
        ),
        // effect-swallow: logged above; a session that cannot be read opens only
        // what a visitor may open, any other page answered 404.
        Effect.orElseSucceed(() => undefined)
      )

/**
 * The statements, as declared, of every pad of `signed.field` that a page named
 * `signed.page` draws for her; `undefined` when she may open no page of that
 * name. Her session is read only when a page is not one page for everyone, and
 * her assignment roles only when her own role leaves something out.
 */
export const statementsShownOn = (
  c: Context,
  app: App,
  signed: SignedFrom,
  reader: { readonly doors: PageDoors; readonly userId: string }
) =>
  Effect.gen(function* () {
    const { doors, userId } = reader
    const pages = (app.pages ?? [])
      .filter((page) => page.name === signed.page && doors.isPageUnlocked(c, app, page))
      .map((page) => expandMatchedPageReferences({ page }, app.components)?.page ?? page)
    const shownTo = (session: SessionInfo | undefined) => {
      const served = pages.filter((page) => isServed(app, page, session))
      const statements = served.flatMap((page) =>
        padStatementsIn(drawnFor(app, page, session), signed.field)
      )
      return served.length === 0 ? undefined : statements
    }
    const everything = pages.flatMap((page) => padStatementsIn(page.components, signed.field))
    if (pages.every((page) => isServed(app, page, undefined) && !isGated(page))) {
      return shownTo(undefined)
    }
    const session = yield* sessionOf(c, doors, userId)
    const shown = shownTo(session)
    if (session === undefined || shown?.length === everything.length) return shown
    const assigned = yield* getUserAccessRoles(userId)
    return assigned.length === 0
      ? shown
      : shownTo({ ...session, effectiveRoles: [session.role, ...assigned] })
  })
