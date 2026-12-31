/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SAFE_ORIGIN, toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { isGuestReader } from '@/domain/models/app/auth/guest-session'
import {
  barePathOf,
  isOrganizationPagePath,
  needsOrganization,
} from './organization-page-need-service'
import { checkPageAccess } from './page-access-check'
import { workingAs } from './page-opened-next-service'
import { redirectTargetInRequestLanguage } from './redirect-target-language-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'

/**
 * Who is sent to the two pages of organisations, the address she is sent to and
 * the way back it carries. Where she goes from there is said by
 * `page-opened-next-service.ts`. Pure: whoever calls has read her organisations.
 */

/**
 * Whether a person asking for `page` is sent to choose or to open an
 * organisation: she works in none, the page shows her nothing without one, and
 * it would not be closed to her as the owner of one. A visitor, a guest, staff
 * and a caller held to one organisation by her key keep the answer they had.
 */
export const isSentToOrganizationPages = (
  app: App,
  page: Page,
  session: SessionInfo | undefined
): session is SessionInfo =>
  session?.standing?.kind === 'none' &&
  session.heldToOrganization !== true &&
  !isGuestReader(session) &&
  needsOrganization(app, page) &&
  checkPageAccess(page.access, app, workingAs(session, 'owner')).allowed

/** `page` (one of the two addresses) carrying the way back, in the language of the address asked. */
export const organizationPageAddress = (
  app: App,
  page: string,
  {
    requestPath,
    callbackURL,
  }: { readonly requestPath: string; readonly callbackURL?: string | undefined }
): string => {
  const address = redirectTargetInRequestLanguage(app, page, requestPath)
  return callbackURL === undefined
    ? address
    : `${address}?callbackURL=${encodeURIComponent(callbackURL)}`
}

/**
 * The way back `callbackURL` names, when it is a page of this site: an address
 * of another one is dropped, and so is one of the two pages themselves, which
 * would lead back to where she is.
 */
export const wayBackOf = (app: App, callbackURL: string | undefined): string | undefined => {
  const safe = toSafeRedirectPath(callbackURL)
  if (safe === undefined) return undefined
  return isOrganizationPagePath(barePathOf(app, new URL(safe, SAFE_ORIGIN).pathname))
    ? undefined
    : safe
}
