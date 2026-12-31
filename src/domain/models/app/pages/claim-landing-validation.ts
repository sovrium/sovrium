/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { setNewPasswordPagePath, type PageTreeApp } from './page-requires'

/** The app shape the claim-landing check reads: its claims, and its pages and templates. */
export type AppForClaimLanding = PageTreeApp & {
  readonly auth?: { readonly domains?: readonly { readonly domain: string }[] }
}

/**
 * `auth.domains` needs a page drawing the `setNewPassword` form: a claimed
 * domain's sign-up is mailed a link to choose a password, which opens that
 * page, so a claim without one leaves its people unable ever to sign in.
 */
export const validateDomainClaimLanding = (app: AppForClaimLanding): true | string => {
  const claim = app.auth?.domains?.[0]
  if (claim === undefined || setNewPasswordPagePath(app) !== undefined) return true
  return `auth.domains: the claim on ${JSON.stringify(claim.domain)} mails a link to choose a password, but no page draws the form choosing it. Add a page with a form whose action is { type: auth, method: setNewPassword }.`
}
