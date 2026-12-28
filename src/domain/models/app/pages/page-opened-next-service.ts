/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { pageRoutePatterns, withLanguagePrefix } from '@/domain/kernel/matching/localized-path'
import { SAFE_ORIGIN, toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import {
  isOrganizationReference,
  referencesHeldAs,
  type OrganizationRole,
} from '@/domain/models/app/auth/organizations-service'
import { isEngineOrganizationPage } from './engine-built-page-service'
import {
  checkPageAccess,
  embeddedFormRefs,
  embeddedFormsAdmit,
  opensOnePage,
} from './page-access-check'
import {
  findDeclaredPageAcrossLanguagePasses,
  type DeclaredPageMatch,
} from './page-path-resolvability'
import { redirectTargetInRequestLanguage } from './redirect-target-language-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'

/**
 * Which page opens next for a person once she works in an organisation: the one
 * she asked for ({@link askedPageOrLanding}) or the one she is on
 * ({@link samePageOrLanding}) when it is open to her there, else where a
 * sign-in lands ({@link landingAddress}). Pure: whoever calls has read who she
 * is there.
 */

/** `session` as it is for somebody who is `role` in an organisation. */
export const workingAs = (session: SessionInfo, role: OrganizationRole): SessionInfo => ({
  ...session,
  groups: [
    ...(session.groups ?? []).filter((group) => !isOrganizationReference(group)),
    ...referencesHeldAs(role),
  ],
})

/** The app's first page: where somebody who works in an organisation is when no landing is hers. */
export const FIRST_PAGE = '/'

/**
 * Whether `sentTo`, where the landing sends a role on, is for somebody who works
 * in no organisation: one of the two pages the engine draws, which send whoever
 * works in one back to the landing. She is on {@link FIRST_PAGE} instead, or
 * she would never arrive.
 */
export const isLandingForNoOrganization = (app: App, sentTo: string | undefined): boolean => {
  if (sentTo === undefined) return false
  const [path = sentTo] = sentTo.split(/[?#]/)
  const named = findDeclaredPageAcrossLanguagePasses(app, path)
  return named !== undefined && isEngineOrganizationPage(named.page)
}

/** Where the landing sends `role` on, as the config names it. */
const sentOnTo = (app: App, role: string | undefined): string | undefined =>
  app.auth?.roles?.find(({ name }) => name === role)?.defaultLanding ?? app.auth?.noAccessPath

/**
 * Where a sign-in lands: `auth.landingPath`, else the app's root. The root too
 * where the landing sends `role` on to a page for whoever works in no
 * organisation ({@link isLandingForNoOrganization}). The landing itself is no
 * such page: that config is refused. In the language of `requestPath`, or as the
 * app writes it without one.
 */
export const landingAddress = (
  app: App,
  {
    role,
    requestPath,
  }: { readonly role?: string | undefined; readonly requestPath?: string | undefined } = {}
): string => {
  const landing = isLandingForNoOrganization(app, sentOnTo(app, role))
    ? FIRST_PAGE
    : (app.auth?.landingPath ?? FIRST_PAGE)
  return redirectTargetInRequestLanguage(app, landing, requestPath)
}

/** Whether `page` is open to `reader`: its `access`, then every form its `components` hold. */
const isOpenTo = (
  app: App,
  { access, components }: Partial<Pick<Page, 'access' | 'components'>>,
  reader: SessionInfo | undefined
): boolean =>
  checkPageAccess(access, app, reader).allowed &&
  embeddedFormsAdmit(embeddedFormRefs(components, app), app, reader)

/**
 * Where she goes once she works, as `role`, in an organisation, having ASKED for
 * a page: `wayBack`, query and record included, when the page it names is open
 * to her there, else the landing. An address naming no page of the app (a hosted
 * form) is kept: it answers for itself.
 */
export const askedPageOrLanding = (
  app: App,
  session: SessionInfo,
  role: OrganizationRole,
  { wayBack, requestPath }: { readonly wayBack: string | undefined; readonly requestPath: string }
): string => {
  const landing = landingAddress(app, { role: session.role, requestPath })
  if (wayBack === undefined) return landing
  const named = findDeclaredPageAcrossLanguagePasses(app, new URL(wayBack, SAFE_ORIGIN).pathname)
  if (named === undefined) return wayBack
  // By its `access` alone: the forms it holds are judged when it opens.
  const { access } = named.page
  return isOpenTo(app, { access }, workingAs(session, role)) ? wayBack : landing
}

/**
 * Whether a page opens one address, read from the path it DECLARES and never
 * from the shape of the address sent: `/jobs/new` is a page, `/jobs/:id` is the
 * page of a record whatever its id looks like. A `:lang` segment names a
 * language, not a record.
 */
const opensOneAddress = ({ page, indexBasePathPattern }: DeclaredPageMatch): boolean => {
  const declared =
    indexBasePathPattern === undefined ? pageRoutePatterns(page.path) : [indexBasePathPattern]
  return declared.every((pattern) => opensOnePage(withLanguagePrefix('en', pattern)))
}

/**
 * Where she goes from the page she is ON, `address`, once she works in another
 * organisation: the same page when it names no record and is open to `reader`,
 * who she is there, else the landing, as the app writes it. Another page or none
 * at all is answered alike, without saying why.
 *
 * `address` is what her browser sent; its path alone is answered, since a query
 * may name a record too.
 */
export const samePageOrLanding = (
  app: App,
  reader: SessionInfo | undefined,
  address: string
): string => {
  const landing = landingAddress(app, { role: reader?.role })
  const safe = toSafeRedirectPath(address)
  if (safe === undefined) return landing
  const { pathname } = new URL(safe, SAFE_ORIGIN)
  const match = findDeclaredPageAcrossLanguagePasses(app, pathname)
  return match !== undefined && opensOneAddress(match) && isOpenTo(app, match.page, reader)
    ? pathname
    : landing
}
