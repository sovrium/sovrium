/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The step of a page render that concerns the reader's organisations, taken
 * before her access is judged: a person who works in none is sent from a page
 * that shows nothing without one, and the two pages she is sent to are drawn
 * for her.
 *
 * What it costs. Nothing on an app serving no organisations, and no statement
 * for a person who works in one: what she is to them came with her session.
 * Her organisations are read once she is sent, or on one of the two pages.
 */

import { isGuestReader } from '@/domain/models/app/auth/guest-session'
import { organizationCreationMode } from '@/domain/models/app/auth/organization-opening-service'
import {
  openerOf,
  requiredFieldsClosedTo,
  requiredFieldsToOpen,
} from '@/domain/models/app/auth/organization-record-service'
import { standsAsStaff } from '@/domain/models/app/auth/organizations-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import {
  engineBuiltPageKind,
  isEngineOrganizationPage,
} from '@/domain/models/app/pages/engine-built-page-service'
import {
  CHOOSE_ORGANIZATION_PATH,
  OPEN_ORGANIZATION_PATH,
} from '@/domain/models/app/pages/organization-page-need-service'
import {
  isSentToOrganizationPages,
  organizationPageAddress,
  wayBackOf,
} from '@/domain/models/app/pages/organization-page-route-service'
import { askedPageOrLanding } from '@/domain/models/app/pages/page-opened-next-service'
import { enginePageWords } from '@/presentation/render/resolve/engine-page-parts'
import {
  askingView,
  choosingView,
  confirmingView,
  openingView,
  passkeyView,
  type OrganizationPageView,
} from '@/presentation/render/resolve/organization-page-views'
import { resolvePageLanguage } from './page-lang-resolver'
import type { ReadOrganizationPages } from '@/application/ports/services/organization-pages-reader'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'

/** What the step reads of the request being answered. */
export interface OrganizationPageRequest {
  readonly app: App
  readonly page: Page
  readonly session: SessionInfo | undefined
  readonly read: ReadOrganizationPages | undefined
  /** The path and query the reader asked for, the path's language prefix included. */
  readonly askedAddress: string
  readonly requestQuery: Readonly<Record<string, string>> | undefined
  readonly detectedLanguage: string | undefined
  readonly urlLanguage: string | undefined
}

/**
 * Where the reader is sent, or the page as it is drawn for her; `backTo` when
 * its access is judged as for somebody who has not signed in: the address a
 * sign-in brings her back to.
 */
export type OrganizationPageStep =
  { readonly redirect: string } | { readonly page: Page; readonly backTo?: string }

/** The step for a signed-in reader, whose organisations can be read. */
interface Reading extends OrganizationPageRequest {
  readonly session: SessionInfo
  readonly read: ReadOrganizationPages
}

/** The path of an address, without its query. */
const pathOf = (address: string): string => address.split('?')[0] ?? address

/** One of the two pages, carrying `callbackURL` as its way back. */
const sentTo = (
  { app, askedAddress }: OrganizationPageRequest,
  path: string,
  callbackURL: string | undefined
): string => organizationPageAddress(app, path, { requestPath: pathOf(askedAddress), callbackURL })

/** `page` as `view` draws it. */
const drawn = (page: Page, view: OrganizationPageView): OrganizationPageStep => ({
  page: {
    ...page,
    meta: { ...page.meta, title: view.title },
    components: view.components,
  } as Page,
})

const viewContext = ({
  app,
  page,
  session,
  detectedLanguage,
  urlLanguage,
}: Reading): Parameters<typeof askingView>[0] => ({
  app,
  words: enginePageWords(
    app,
    resolvePageLanguage(page, app.languages, detectedLanguage, urlLanguage).lang
  ),
  email: session.email,
})

/** What the address of one of the two pages says, its way back judged. */
const askedOf = ({ app, askedAddress, requestQuery }: OrganizationPageRequest) => ({
  requestPath: pathOf(askedAddress),
  wayBack: wayBackOf(app, requestQuery?.['callbackURL']),
  closed: requestQuery?.['closed'] || undefined,
})

/** The address asked for, one of the two pages, with the way back it carries judged. */
const comingBackTo = (request: OrganizationPageRequest): string => {
  const { requestPath, wayBack } = askedOf(request)
  return sentTo(request, requestPath, wayBack)
}

/** Where a reader who works in one goes; `undefined` for a reader who works in none. */
const onwardOf = (
  { app, session }: Reading,
  asked: Pick<ReturnType<typeof askedOf>, 'requestPath' | 'wayBack'>
): string | undefined =>
  session.standing?.kind === 'one'
    ? askedPageOrLanding(app, session, session.standing.role, asked)
    : undefined

/** The choosing page, or where a reader with nothing to choose goes. */
const choosing = async (reading: Reading): Promise<OrganizationPageStep> => {
  const { app, page, session, read } = reading
  const { requestPath, wayBack, closed } = askedOf(reading)
  const onward = onwardOf(reading, { requestPath, wayBack })
  if (onward !== undefined && closed === undefined) return { redirect: onward }
  const { memberships, closedName, opening } = await read({
    userId: session.userId,
    signInMethod: session.signInMethod,
    closed,
    opening: 'when-none',
  })
  if (closedName === undefined && onward !== undefined) return { redirect: onward }
  const openAt = sentTo(reading, OPEN_ORGANIZATION_PATH, wayBack)
  if (closedName === undefined && memberships.length === 0) return { redirect: openAt }
  return drawn(
    page,
    choosingView(viewContext(reading), {
      choices: memberships.map((organization) => ({
        organization,
        goesTo: askedPageOrLanding(app, session, organization.role, { wayBack, requestPath }),
      })),
      closedName,
      openAt: opening === 'allowed' ? openAt : undefined,
    })
  )
}

/** Whether confirming her address is all a reader refused an opening still has to do. */
const opensOnceConfirmed = (app: App, session: SessionInfo): boolean =>
  organizationCreationMode(app) === 'sign-up' &&
  session.emailVerified !== true &&
  requiredFieldsClosedTo(app, openerOf(app, session)).length === 0

/**
 * Whether only her passkey keeps an administrator from standing as staff here
 * (`auth.passkeys.requireForAdmin`). One who belongs to an organisation reads
 * the pages as its member.
 */
const isPasskeyAwaited = ({ app, session }: Reading, memberships: readonly unknown[]): boolean =>
  memberships.length === 0 &&
  isAdminEquivalent(session.role, app) &&
  !standsAsStaff(app, session.role, session.signInMethod)

/** The opening page, or where a reader who may not open one and has one goes. */
const opening = async (reading: Reading): Promise<OrganizationPageStep> => {
  const { app, page, session, read } = reading
  const { requestPath, wayBack } = askedOf(reading)
  const { memberships, opening: standing } = await read({
    userId: session.userId,
    signInMethod: session.signInMethod,
    opening: 'always',
  })
  const passkeyAwaited = isPasskeyAwaited(reading, memberships)
  const context = { ...viewContext(reading), passkeyAwaited }
  // Past the number per person she is told so by her press: the form is the same.
  if (standing === 'allowed' || standing === 'at-limit') {
    return drawn(
      page,
      openingView(context, {
        fields: requiredFieldsToOpen(app, openerOf(app, session)),
        goesTo: askedPageOrLanding(app, session, 'owner', { wayBack, requestPath }),
      })
    )
  }
  const onward = onwardOf(reading, { requestPath, wayBack })
  if (onward !== undefined) return { redirect: onward }
  if (memberships.length > 0)
    return { redirect: sentTo(reading, CHOOSE_ORGANIZATION_PATH, wayBack) }
  const { email } = context
  if (email !== undefined && opensOnceConfirmed(app, session)) {
    const comesBackTo = sentTo(reading, OPEN_ORGANIZATION_PATH, wayBack)
    return drawn(page, confirmingView({ ...context, email }, { comesBackTo }))
  }
  return drawn(page, passkeyAwaited ? passkeyView(context) : askingView(context))
}

/**
 * Whether the two pages the engine draws know nobody here: a visitor, a guest,
 * and an API key, whoever holds it.
 */
const isNobodyThere = (session: SessionInfo | undefined): boolean =>
  session === undefined || isGuestReader(session) || session.byKey === true

/**
 * {@link OrganizationPageStep} for this request: the page as it was for
 * anybody neither sent nor on one of the two pages. On one of the two, whoever
 * it knows nothing of signs in first, and comes back to it with the way back it
 * carried. Any other page answers an API key as it answers its holder.
 */
export const resolveOrganizationPageStep = async (
  request: OrganizationPageRequest
): Promise<OrganizationPageStep> => {
  const { app, page, session, read } = request
  if (isNobodyThere(session) && isEngineOrganizationPage(page))
    return { page, backTo: comingBackTo(request) }
  if (session === undefined || isGuestReader(session) || read === undefined) return { page }
  const kind = engineBuiltPageKind(page)
  const reading = { ...request, session, read }
  if (kind === 'choose-organization') return choosing(reading)
  if (kind === 'open-organization') return opening(reading)
  if (!isSentToOrganizationPages(app, page, session)) return { page }
  const { memberships } = await read({ userId: session.userId, opening: 'never' })
  return {
    redirect: sentTo(
      request,
      memberships.length === 0 ? OPEN_ORGANIZATION_PATH : CHOOSE_ORGANIZATION_PATH,
      request.askedAddress
    ),
  }
}
