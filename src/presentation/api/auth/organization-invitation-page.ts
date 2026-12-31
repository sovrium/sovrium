/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { loginPageOf, signInRedirectPath } from '@/domain/models/app/auth/login-page-service'
import { organizationInvitationPath } from '@/domain/models/app/auth/organization-invitation-link-service'
import { resolvePasswordPolicy } from '@/domain/models/app/auth/password-policy'
import { landingAddress } from '@/domain/models/app/pages/page-opened-next-service'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import {
  renderOrganizationInvitationPage,
  type InvitationPageView,
} from '@/presentation/render/page/organization-invitation-page'
import { enginePageHeaders, onThisSite } from './engine-page-headers'
import type { openOrganizationInvitation } from '@/application/use-cases/auth/accept-organization-invitation'
import type { App } from '@/domain/models/app'
import type { Effect } from 'effect'
import type { Context } from 'hono'

/**
 * The built-in page the message of an invitation to a customer organisation
 * opens, answered over HTTP: which of its states a link opens for whoever
 * opened it, and the headers of every one of them.
 */

/** What the link of a message names. */
interface InvitationLink {
  readonly invitationId: string
  readonly token: string
}

/** What a link opened, as the use-case answers it. */
type Opened = Effect.Success<ReturnType<typeof openOrganizationInvitation>>

/** The state of the page `opened` draws, with the addresses its actions need. */
const viewOf = (app: App, opened: Opened, link: InvitationLink): InvitationPageView => {
  if (opened.kind === 'unavailable') {
    return { kind: 'gone', signInPath: onThisSite(loginPageOf(app.auth)) }
  }
  if (opened.kind === 'somebody-else') return opened
  if (opened.kind === 'sign-in') {
    const back = organizationInvitationPath(link.invitationId, link.token)
    return {
      ...opened,
      kind: 'sign-in',
      signInPath: onThisSite(signInRedirectPath(loginPageOf(app.auth), back)),
    }
  }
  const accepting = {
    acceptUrl: `/api/organizations/invitations/${encodeURIComponent(link.invitationId)}/accept`,
    token: link.token,
    // Where a sign-in lands: accepting signs her in, or finds her signed in.
    goesTo: onThisSite(landingAddress(app)),
  }
  if (opened.kind === 'join') return { ...opened, ...accepting, kind: 'join' }
  const { minLength: min, maxLength: max } = resolvePasswordPolicy(app.auth)
  return { ...opened, ...accepting, kind: 'open-account', passwordLength: { min, max } }
}

/** The page of `link`, as `opened` says it: 200 whatever the link opens. */
export const answerInvitationPage = (
  c: Context,
  app: App,
  opened: Opened,
  link: InvitationLink
): Response => {
  const nonce = crypto.randomUUID()
  const timeZone = instanceZoneId(requestEnv(c))
  const html = renderOrganizationInvitationPage(app, {
    view: viewOf(app, opened, link),
    nonce,
    timeZone,
  })
  return c.html(html, 200, enginePageHeaders(nonce, app))
}
