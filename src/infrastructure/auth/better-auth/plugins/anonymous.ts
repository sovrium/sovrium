/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Guest sign-in (`auth.strategies[].type: anonymous`), mounted only when the
 * strategy is declared: an app without it answers `404` on
 * `/sign-in/anonymous`, as before.
 *
 * The library's plugin makes the account (`POST /sign-in/anonymous`) with the
 * engine's placeholder address and the name "Guest". Its own upgrade (a new
 * account, the guest one deleted) is turned off: a sign-up from a guest
 * session keeps the guest account (`guest-accounts.ts`), and a sign-in to an
 * existing account from a guest session moves nothing into it and ends the
 * guest session, the guest account left to its retention.
 *
 * Beside it, the fence: a guest sign-in sent with any session open is refused
 * with `400`, and a guest session reaches only the endpoints classified as
 * allowed for her ({@link GUEST_ALLOWED_ENDPOINTS}): every other endpoint,
 * the phone routes among them, answers `404`, as a route that does not exist.
 */

import { randomUUID } from 'node:crypto'
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { anonymous } from 'better-auth/plugins'
import {
  anonymousStrategyOf,
  GUEST_ACCOUNT_NAME,
  GUEST_SIGN_IN_PATH,
  guestPlaceholderAddress,
} from '@/domain/models/app/auth/anonymous-sign-in-service'
import { logError } from '@/infrastructure/logging/logger'
import { notFoundError } from '../auth-not-found'
import type { Auth } from '@/domain/models/app/auth'
import type { GenericEndpointContext } from '@better-auth/core'
import type { BetterAuthPlugin } from 'better-auth'

/** The code a guest sign-in sent with a session already open is refused with. */
export const ALREADY_SIGNED_IN_CODE = 'ALREADY_SIGNED_IN'

/**
 * The endpoints a guest session reaches under the auth mount, each with why:
 * the session itself, her name and image, and the roads that make or open
 * another account (signing up keeps hers; signing in to another account ends
 * the guest session). Every other endpoint, of every plugin, answers `404`
 * to a guest session, so an endpoint a later plugin adds is fenced until it
 * is classified here. A `:param` segment matches any one segment.
 */
export const GUEST_ALLOWED_ENDPOINTS: Readonly<Record<string, string>> = {
  '/get-session': 'the session read',
  '/sign-out': 'signing out',
  '/list-sessions': 'her session list',
  '/revoke-session': 'revoking one of her sessions',
  '/revoke-sessions': 'revoking her sessions',
  '/revoke-other-sessions': 'revoking her other sessions',
  '/update-user':
    'her name and image (the library changes no address and no credential through it)',
  '/sign-up/email': 'the upgrade by an address and a password',
  '/sign-in/magic-link': 'asking a mailed link, which signs up or in',
  '/magic-link/verify': 'the mailed link, which signs up or in',
  '/email-otp/send-verification-otp': 'asking a mailed code, which signs up or in',
  '/email-otp/check-verification-otp': 'checking a mailed code before it is used',
  '/sign-in/email-otp': 'the mailed code, which signs up or in',
  '/email-otp/verify-email': 'the mailed code that confirms an address on sign-up',
  '/verify-email': 'the link that confirms an address on sign-up',
  '/sign-in/email': 'signing in to another account',
  '/sign-in/social': 'signing up or in with a provider, the platform provider included',
  '/callback/:id': "a provider's answer",
  '/sign-in/sso': 'signing up or in with single sign-on',
  '/sso/callback/:providerId': "a single sign-on provider's answer",
  '/sso/saml2/sp/acs/:providerId': "a SAML provider's answer",
  '/passkey/generate-authenticate-options': 'signing in to another account with a passkey',
  '/passkey/verify-authentication': 'signing in to another account with a passkey',
  '/two-factor/verify-totp': 'the second step of signing in to another account',
  '/two-factor/verify-backup-code': 'the second step of signing in to another account',
  '/two-factor/send-otp': 'the second step of signing in to another account',
  '/two-factor/verify-otp': 'the second step of signing in to another account',
  '/request-password-reset': "asking a reset of another account's password",
  '/forget-password/email-otp': "asking a reset of another account's password by code",
  '/email-otp/request-password-reset': "asking a reset of another account's password by code",
  '/email-otp/reset-password': "resetting another account's password by code",
  '/reset-password': "resetting another account's password",
  '/reset-password/:token': "the link resetting another account's password",
  '/sign-in/anonymous': 'answers 400 to a session already open',
  '/ok': 'the health answer',
  '/error': "the library's error page",
}

/** `path` and `pattern` match segment by segment, a `:param` segment matching any one. */
const matchesEndpoint = (path: string, pattern: string): boolean => {
  const wanted = pattern.split('/')
  const given = path.split('/')
  return (
    wanted.length === given.length &&
    wanted.every((segment, index) => segment.startsWith(':') || segment === given[index])
  )
}

/** Whether a guest session reaches the endpoint at `path`. */
export const isGuestAllowedPath = (path: string | undefined): boolean =>
  path !== undefined &&
  Object.keys(GUEST_ALLOWED_ENDPOINTS).some((pattern) => matchesEndpoint(path, pattern))

type SessionCtx = Parameters<typeof getSessionFromCtx>[0]

/** The session the request carries, guest or not. */
const sessionOf = (ctx: SessionCtx) =>
  getSessionFromCtx<{ isAnonymous?: boolean | null }>(ctx, { disableRefresh: true }).catch(
    () => null
  )

/** The fence beside the library's plugin. */
/**
 * The erasure schedule, made known to the library so a guest upgrade's write
 * can require it unset: a guest the retention sweep has claimed is never
 * upgraded (`guest-accounts.ts`). Never answered, never taken as input.
 */
const ERASURE_SCHEDULE_FIELD = {
  user: {
    fields: {
      scheduledErasureAt: { type: 'date', required: false, returned: false, input: false },
    },
  },
} as const

const guestFence = (): BetterAuthPlugin => ({
  id: 'sovrium-guest-fence',
  schema: ERASURE_SCHEDULE_FIELD,
  hooks: {
    before: [
      {
        matcher: (ctx) => ctx.path === GUEST_SIGN_IN_PATH,
        handler: createAuthMiddleware(async (ctx) => {
          if ((await sessionOf(ctx)) === null) return
          throw APIError.from('BAD_REQUEST', {
            code: ALREADY_SIGNED_IN_CODE,
            message: 'A session is already open: sign out before signing in as a guest.',
          })
        }),
      },
      {
        matcher: (ctx) => !isGuestAllowedPath(ctx.path),
        handler: createAuthMiddleware(async (ctx) => {
          const found = await sessionOf(ctx)
          if (found?.user.isAnonymous === true) throw notFoundError()
        }),
      },
    ],
  },
})

/** The library's internal adapter, as the account link reads it. */
interface LinkContext {
  readonly context: {
    readonly internalAdapter: { deleteSession: (token: string) => Promise<void> }
  }
}

/**
 * The guest sign-in plugins for `authConfig`, or none when it does not declare
 * the anonymous strategy.
 */
export const buildAnonymousPlugin = (authConfig: Auth | undefined): readonly BetterAuthPlugin[] => {
  if (anonymousStrategyOf({ auth: authConfig }) === undefined) return []
  return [
    guestFence(),
    anonymous({
      generateRandomEmail: () => guestPlaceholderAddress(randomUUID()),
      generateName: () => GUEST_ACCOUNT_NAME,
      disableDeleteAnonymousUser: true,
      // Called when a guest session signs in or up; a sign-up keeps the guest
      // account (the same id) and is settled where the account is written.
      onLinkAccount: async ({ anonymousUser, newUser, ctx }) => {
        if (newUser.user.id === anonymousUser.user.id) return
        // Signed in to another account: nothing moves into it, and the guest
        // session ends; the guest account is left to its retention.
        // eslint-disable-next-line sovrium/no-double-assertion -- the library hands its endpoint context typed without the internal adapter it carries
        await (ctx as unknown as GenericEndpointContext & LinkContext).context.internalAdapter
          .deleteSession(anonymousUser.session.token)
          .catch((error: unknown) => {
            // The sign-in stands; the guest session left behind expires on its own.
            logError('Ending the guest session after a sign-in to another account failed', error)
          })
      },
    }) as BetterAuthPlugin,
  ]
}
