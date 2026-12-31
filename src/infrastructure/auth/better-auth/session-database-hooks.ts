/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { PASSKEY_SIGN_IN_METHOD } from '@/domain/models/app/auth/passkeys-service'
import {
  sessionLimitsOf,
  ssoSignInMethod,
  USE_RECORD_INTERVAL_SECONDS,
} from '@/domain/models/app/auth/session-limits-service'
import { refuseSessionOutsideAllowedDomains } from './allowed-domains-guard'
import { capDesktopSessionRefresh } from './desktop-session-issuer'
import { inheritedDesktopMark } from './desktop-session-reads'
import { grantClaimRoleAtSignIn } from './domain-capture-hooks'
import { refuseSessionOfUnacceptedInvitee, type InviteeQuery } from './invitee-sign-in-gate'
import { refuseSessionOutsideNetwork } from './network-session-guard'
import { SOVRIUM_ORGANIZATION_ID } from './org-team-seeder'
import { PASSKEY_SIGN_IN_PATH } from './plugins/passkey'
import { closeEndedSessionConnections } from './realtime-grant-hooks'
import { sessionToken, type OpenedSessions } from './session-replacement'
import type { Auth } from '@/domain/models/app/auth'

/**
 * How a session was opened (`signInMethod`), written by the `create.before`
 * hook below and never by a client (`input: false`).
 */
export const SESSION_ADDITIONAL_FIELDS = {
  signInMethod: { type: 'string', required: false, input: false },
} as const

/** The paths that end a sign-on through an identity provider, the provider id their last segment. */
const SSO_SIGN_ON_ENDS = ['/sso/callback/', '/sso/saml2/sp/acs/'] as const

/**
 * How the session a request opens was opened, as the session records it: the
 * passkey mark, or the single sign-on provider whose callback or assertion
 * consumer opened it (read by a provider's `sessionLength`); none otherwise.
 */
const signInMethodOf = (
  ctx: { readonly path?: string; readonly params?: unknown } | null | undefined
): { readonly signInMethod?: string } => {
  const path = ctx?.path ?? ''
  if (path === PASSKEY_SIGN_IN_PATH) return { signInMethod: PASSKEY_SIGN_IN_METHOD }
  if (!SSO_SIGN_ON_ENDS.some((prefix) => path.startsWith(prefix))) return {}
  const providerId = (ctx?.params as { readonly providerId?: unknown } | undefined)?.providerId
  // A sign-on end that names no provider records none, and the session judge ends it.
  return { signInMethod: ssoSignInMethod(typeof providerId === 'string' ? providerId : '') }
}

/**
 * The auth library's `session` options: the extra columns, and, with an idle
 * timeout, a session's use recorded at most once a minute (its row's
 * `updatedAt`, refreshed with its expiry), so the idle timeout reads a last
 * use at most a minute old. Without one, the library's daily refresh stands.
 */
export const sessionOptionsOf = (authConfig: Auth | undefined) =>
  sessionLimitsOf(authConfig, undefined)?.idleMs === undefined // only the idle timeout is read
    ? { additionalFields: SESSION_ADDITIONAL_FIELDS }
    : { additionalFields: SESSION_ADDITIONAL_FIELDS, updateAge: USE_RECORD_INTERVAL_SECONDS }

/** The organisation a new session works in, for the account it is opened for. */
export type StartingOrganization = (userId: string) => Promise<string | null>

/** The one organisation of an app that serves no customer organisations. */
const theAppsOwn: StartingOrganization = () => Promise.resolve(SOVRIUM_ORGANIZATION_ID)

/**
 * The `session` block of the Better Auth `databaseHooks`.
 *
 *  - `create.before` refuses a session for an account an invitation still
 *    holds open (`invitee-sign-in-gate.ts`), and one from an address where the
 *    account's network rules leave it no surface (`network-session-guard.ts`), then
 *    points every new session at the single per-app
 *    organization, so the native team endpoints (`/api/auth/organization/*`)
 *    resolve against an active organization (`startingOrganization` names
 *    another one, or none, in an app serving customer organisations), and marks a session a passkey
 *    opened (`signInMethod: 'passkey'`), the mark the admin plane reads when
 *    `auth.passkeys.requireForAdmin` is set, or the identity provider whose
 *    sign-on opened it (`signInMethod: 'sso:<id>'`), which a provider's
 *    `sessionLength` reads. A confirmed account of a claimed
 *    domain still holding no role receives the claim's role first
 *    (`domain-capture-hooks.ts`).
 *    A session opened during a request whose own session is a desktop one
 *    stays a desktop session (`desktop-session-reads.ts`).
 *  - `update.before` holds a desktop session the library extends to at most
 *    12 hours from now (`desktop-session-issuer.ts`).
 *  - `delete.after` closes the realtime connections opened with a session that
 *    is gone. Better Auth runs it for every session it deletes — sign-out, a
 *    revocation, a ban, an admin-set password, an expired session cleaned up
 *    on read — before the endpoint's own `after` hooks.
 */
export const buildSessionHooks = (
  authConfig: Auth | undefined,
  opened?: OpenedSessions,
  isInvitee?: InviteeQuery,
  startingOrganization: StartingOrganization = theAppsOwn
) => ({
  create: {
    before: async (
      session: Readonly<Record<string, unknown>>,
      ctx?: { readonly path?: string; readonly params?: unknown } | null
    ) => {
      if (!authConfig) return undefined
      // No session for an account an invitation still holds open, by any road.
      if (
        isInvitee !== undefined &&
        (await refuseSessionOfUnacceptedInvitee(session['userId'], ctx, isInvitee)) === false
      ) {
        return false
      }
      // No session from where the account's network rules leave it nothing.
      if ((await refuseSessionOutsideNetwork(session['userId'], ctx, authConfig)) === false) {
        return false
      }
      // No session for an account of a domain `allowedEmailDomains` does not list.
      if (
        (await refuseSessionOutsideAllowedDomains(session['userId'], ctx, authConfig)) === false
      ) {
        return false
      }
      // A confirmed account of a claimed domain left without its role gets it now.
      await grantClaimRoleAtSignIn(session['userId'], ctx, authConfig)
      // A session this request opens, for one session per account to read at
      // its end. Here, not in an `after` hook: the library runs those once the
      // request's own `after` hooks are done.
      const token = sessionToken(session)
      if (token !== undefined) opened?.add(token)
      return {
        data: {
          ...session,
          activeOrganizationId: await startingOrganization(String(session['userId'])),
          ...signInMethodOf(ctx),
          // Opened from a desktop session: it stays one (12 hours at most).
          ...(await inheritedDesktopMark(session)),
        },
      }
    },
  },
  // A desktop session is never extended past 12 hours from its last use.
  update: { before: capDesktopSessionRefresh },
  delete: {
    after: (session: unknown) => {
      const token = sessionToken(session)
      if (token !== undefined) opened?.forget(token)
      return closeEndedSessionConnections(session)
    },
  },
})
