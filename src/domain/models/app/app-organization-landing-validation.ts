/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DEVICE_APPROVAL_PAGE } from './auth/device-approval-page-service'
import { ORGANIZATION_INVITATION_PAGE } from './auth/organization-invitation-link-service'
import { servesOrganizations } from './auth/organizations-service'
import {
  barePathOf,
  CHOOSE_ORGANIZATION_PATH,
  OPEN_ORGANIZATION_PATH,
} from './pages/organization-page-need-service'
import type { App } from './app'

/**
 * Where a sign-in may not land in an app serving customer organisations: the
 * pages where a person chooses, opens or joins an organisation, and the one
 * where she approves the sign-in of a program. She does one thing there and
 * leaves for the landing, so a sign-in landing there would never arrive. A page
 * of the app's own at that address does the same work, so it is refused alike.
 * An app serving no organisations may land a sign-in where the command line is
 * approved, and is warned that one address does both badly.
 *
 * The landing of a role is another matter: `auth.landingPath` is then a page
 * that sends her on once. At the app root because it relates `auth` to the
 * addresses of pages and to the app's languages.
 */

/** `address` without its query, its language prefix and a closing slash. */
const pathOf = (app: App, address: string): string =>
  barePathOf(app, address.split(/[?#]/)[0] ?? address)

/** The refusal of an `auth.landingPath` naming one of those pages. */
export const validateOrganizationLanding = (app: App): readonly string[] => {
  const landing = app.auth?.landingPath
  if (landing === undefined || !servesOrganizations(app)) return []
  const passedThrough: readonly string[] = [
    CHOOSE_ORGANIZATION_PATH,
    OPEN_ORGANIZATION_PATH,
    ORGANIZATION_INVITATION_PAGE,
    ...(app.auth?.deviceAuthorization === true ? [DEVICE_APPROVAL_PAGE] : []),
  ]
  const path = pathOf(app, landing)
  return passedThrough.includes(path)
    ? [
        `auth.landingPath is ${JSON.stringify(landing)}, a page a person leaves for the landing once she is done there, so a sign-in would never arrive. Set auth.landingPath to another page of the app, and name ${JSON.stringify(path)} as the defaultLanding of a role in auth.roles.`,
      ]
    : []
}

/** What `validate` says of an app without organisations whose sign-in lands on the approval page. */
export const deviceLandingWarnings = (app: App): readonly string[] => {
  const landing = app.auth?.landingPath
  const landsThere =
    landing !== undefined &&
    app.auth?.deviceAuthorization === true &&
    !servesOrganizations(app) &&
    pathOf(app, landing) === DEVICE_APPROVAL_PAGE
  return landsThere
    ? [
        `auth.landingPath is ${JSON.stringify(landing)}, the page that approves the command line. One address cannot be both: either a signed-in person is sent on from it before she can approve, or her sign-in ends on a page asking for a code. Set auth.landingPath to another page of the app, and name "${DEVICE_APPROVAL_PAGE}" as the defaultLanding of a role in auth.roles if she should arrive there.`,
      ]
    : []
}
