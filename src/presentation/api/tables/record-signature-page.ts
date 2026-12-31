/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The page a signature says it was signed from, and the statements that page
 * draws for her above the pads of the record she signs.
 *
 * She signs from a page she may open and from a pad that page draws for her on
 * that record. The page is judged by the page route's own rules: its password
 * unlocked by this request, not a page she is sent from to choose or open an
 * organisation, its `access`, never a signing flow's page, no embedded form she
 * may not see. The templates the page places are part of it, those they place in
 * turn too, and no other template is. Two pages may share a name: each one she
 * may open counts. A name none of them answers is one the app does not declare.
 *
 * Which pads it draws, for which record and over which text is the page
 * renderer's to answer ({@link SignaturePads}): the data sources around a pad,
 * its `visibility` and that of what holds it, and the button opening its dialog
 * are judged on the record as she reads it, just before the signature is
 * stored. A page that cannot be read draws none.
 */

import { Data, Effect } from 'effect'
import { SignaturePads } from '@/application/ports/services/signature-pads'
import { getUserAccessRoles } from '@/application/use-cases/tables/user-groups'
import { withAccessRoles } from '@/domain/models/app/auth/access-role-overlay-service'
import { embeddedFormsServe } from '@/domain/models/app/pages/embedded-forms-service'
import { isSentToOrganizationPages } from '@/domain/models/app/pages/organization-page-route-service'
import { withoutUnopenedOverlays } from '@/domain/models/app/pages/overlay-trigger-service'
import { checkPageAccess } from '@/domain/models/app/pages/page-access-check'
import { statementShown } from '@/domain/models/app/signatures/signature-capture-service'
import { logError } from '@/infrastructure/logging/logger'
import { applyCallerCapabilityGate } from '@/presentation/render/resolve/caller-capability-gate'
import { expandMatchedPageReferences } from '@/presentation/render/resolve/component-reference-expansion'
import { signingPageAdmitted } from '@/presentation/render/resolve/signing-context-resolver'
import { applyVisibilityToComponents } from '@/presentation/render/resolve/visibility-filter'
import type { PadReader, PadsAsked } from '@/application/ports/services/signature-pads'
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
  /** The readers a page request hands its renderer, her session apart. */
  readonly padReader: (c: Context) => Omit<PadReader, 'session'>
}

/** What a signature names: the page it was signed from, and what it signs. */
type SignedFrom = PadsAsked['signed'] & { readonly page: string }

/** The router's session reader did not answer. */
class SigningSessionReadError extends Data.TaggedError('SigningSessionReadError')<{
  readonly cause: unknown
}> {}

/** Whether the page route draws `page` for `reader`. */
const isServed = (app: App, page: Page, reader: SessionInfo | undefined): boolean =>
  !isSentToOrganizationPages(app, page, reader) &&
  checkPageAccess(page.access, app, reader).allowed &&
  signingPageAdmitted(page, { app }) &&
  embeddedFormsServe(page.components, app, reader)

/** What `page` draws for `reader`, its session gates applied as the page route applies them. */
const drawnFor = (app: App, page: Page, session: SessionInfo | undefined): Page['components'] =>
  withoutUnopenedOverlays(
    page.components,
    applyVisibilityToComponents(
      applyCallerCapabilityGate(page.components, { session, app }),
      session,
      app
    )
  )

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
        // effect-swallow: logged above; a session that cannot be read is shown no
        // pad, and a page a visitor may not open is answered 404.
        Effect.orElseSucceed(() => undefined)
      )

/** The statements `page` draws for her on the record; none when it cannot be read. */
const drawnOn = (asked: PadsAsked): Effect.Effect<readonly string[], never, SignaturePads> =>
  Effect.gen(function* () {
    const pads = yield* SignaturePads
    return yield* pads.statementsDrawn(asked)
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[signatures] the page signed from could not be read', cause))
    ),
    // effect-swallow: logged above; a page that cannot be read signs nothing.
    Effect.orElseSucceed(() => [])
  )

/**
 * The statements, as she reads them, that a page named `signed.page` draws for
 * her above the pads of the record, read no further than the one she read;
 * `undefined` when she may open no page of that name.
 */
export const statementsShownOn = (
  c: Context,
  app: App,
  { page: name, ...signed }: SignedFrom,
  { doors, userId }: { readonly doors: PageDoors; readonly userId: string }
) =>
  Effect.gen(function* () {
    const pages = (app.pages ?? [])
      .filter((page) => page.name === name && doors.isPageUnlocked(c, app, page))
      .map((page) => expandMatchedPageReferences({ page }, app.components)?.page ?? page)
    if (pages.length === 0) return undefined
    const own = yield* sessionOf(c, doors, userId)
    const session = own && withAccessRoles(own, yield* getUserAccessRoles(userId))
    const served = pages.filter((page) => isServed(app, page, session))
    if (served.length === 0) return undefined
    if (session === undefined) return []
    const reader = { ...doors.padReader(c), session }
    return yield* Effect.reduce(
      served,
      () => [] as readonly string[],
      (statements, page) => {
        if (statementShown(statements, signed.statementDigest) !== undefined) {
          return Effect.succeed(statements)
        }
        const shown = { ...page, components: drawnFor(app, page, session) }
        return Effect.map(drawnOn({ app, page: shown, signed, reader }), (drawn) => [
          ...statements,
          ...drawn,
        ])
      }
    )
  })
