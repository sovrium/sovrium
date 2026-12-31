/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The auth events streamed to the operator's SIEM
 * (`telemetry/security-events/security-event-stream.ts`): a sign-in that
 * succeeded or failed, a sign-out, a password reset, two-factor turned on or
 * off, an API key created or revoked.
 *
 * Each is built from the request's allow-listed facts only: the account's id,
 * email and role (for a failed sign-in, the address that was typed), the
 * client address the account gate stamped, the user agent and the request id.
 * Never the body, a password, a code, a token or a cookie. Each is offered to
 * the publisher of the runtime the auth instance was built for; publishing
 * returns at once, and with no destination set it is a no-op.
 */

import { isAPIError } from 'better-auth/api'
import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { CLIENT_ADDRESS_HEADER } from '@/domain/models/app/auth/network-access-service'
import type { AuthMiddlewareCtx } from './hook-context'
import type { AuthSecurityEventName } from '@/infrastructure/telemetry/security-events/security-event'
import type { SecurityEventPublisherShape } from '@/infrastructure/telemetry/security-events/security-event-stream'

/** Whether the endpoint answered with a refusal. */
const refused = (returned: unknown): boolean => {
  if (isAPIError(returned)) return returned.statusCode >= 400
  return returned instanceof Response && returned.status >= 400
}

/** The request facts every event carries: the client address, the agent, the request id. */
const requestFacts = (ctx: AuthMiddlewareCtx) => ({
  clientAddress: ctx.headers?.get(CLIENT_ADDRESS_HEADER) ?? undefined,
  userAgent: ctx.headers?.get('user-agent') ?? undefined,
  requestId: ctx.headers?.get('x-request-id') ?? undefined,
  surface: 'auth',
})

/** Publish `name` for `user` (an account row, or what a failed sign-in typed). */
export const publishAuthEvent = (
  publisher: SecurityEventPublisherShape,
  ctx: AuthMiddlewareCtx,
  {
    name,
    outcome,
  }: { readonly name: AuthSecurityEventName; readonly outcome: 'success' | 'failure' },
  user: { readonly id?: unknown; readonly email?: unknown; readonly role?: unknown } | undefined
): void =>
  publisher.publish({
    name,
    outcome,
    userId: user?.id,
    // An account row's address, none for an account without one; an address a
    // failed sign-in typed (no account id) is passed as it was typed.
    email:
      user?.id !== undefined && typeof user.email === 'string'
        ? readableAddress(user.email)
        : user?.email,
    role: user?.role,
    ...requestFacts(ctx),
  })

/** The account a sign-in attempt named: the address typed in its body, never its secret. */
const typedAccount = (ctx: AuthMiddlewareCtx) => {
  const body = ctx.body as { readonly email?: unknown } | undefined
  return { email: body?.email }
}

/**
 * A sign-in's event, read once every hook has had its say: `succeeded` for the
 * account it signed in, `failed` (naming the typed address) for a refusal.
 * A password that only led to the second step publishes nothing yet.
 */
export const publishSignInEvent = (
  publisher: SecurityEventPublisherShape,
  ctx: AuthMiddlewareCtx,
  signedIn: Readonly<Record<string, unknown>> | undefined
): void => {
  if (!publisher.streaming) return
  if (signedIn !== undefined) {
    publishAuthEvent(
      publisher,
      ctx,
      { name: 'auth.sign_in.succeeded', outcome: 'success' },
      signedIn
    )
    return
  }
  if (refused(ctx.context.returned)) {
    publishAuthEvent(
      publisher,
      ctx,
      { name: 'auth.sign_in.failed', outcome: 'failure' },
      typedAccount(ctx)
    )
  }
}

/**
 * The account management events, by the endpoint that does them. Two-factor
 * is turned ON by the code that confirms an enrolment, never by the request
 * that starts it ({@link enrolmentConfirmed}).
 */
const MANAGEMENT_EVENTS: Readonly<Record<string, AuthSecurityEventName>> = {
  '/two-factor/disable': 'auth.two_factor.disabled',
  '/api-key/create': 'auth.api_key.created',
  '/api-key/delete': 'auth.api_key.revoked',
}

/** The signed-in account a management request was made with, when the context holds it. */
const sessionUser = (ctx: AuthMiddlewareCtx) =>
  (ctx.context as { readonly session?: { readonly user?: Readonly<Record<string, unknown>> } })
    .session?.user

/** The codes that confirm a second factor: on a signed-in account not yet enrolled, they turn it on. */
const CONFIRMING_PATHS: ReadonlySet<string> = new Set([
  '/two-factor/verify-totp',
  '/two-factor/verify-otp',
])

/**
 * Whether this request confirmed a two-factor enrolment: a code verified for a
 * signed-in account whose second factor was off, which the request turned on
 * (the session it issues holds it on). A code verified at sign-in, or for an
 * account already enrolled, confirms nothing.
 */
const enrolmentConfirmed = (ctx: AuthMiddlewareCtx): boolean => {
  if (!CONFIRMING_PATHS.has(ctx.path) || refused(ctx.context.returned)) return false
  const before = sessionUser(ctx)
  const after = (
    ctx.context as { readonly newSession?: { readonly user?: Readonly<Record<string, unknown>> } }
  ).newSession?.user
  return (
    before !== undefined &&
    before['twoFactorEnabled'] !== true &&
    after?.['twoFactorEnabled'] === true
  )
}

/** The `after` hook's part: the account management events that succeeded. */
export const publishManagementEvent = (
  publisher: SecurityEventPublisherShape,
  ctx: AuthMiddlewareCtx
): void => {
  if (!publisher.streaming) return
  if (enrolmentConfirmed(ctx)) {
    publishAuthEvent(
      publisher,
      ctx,
      { name: 'auth.two_factor.enabled', outcome: 'success' },
      sessionUser(ctx)
    )
    return
  }
  const name = MANAGEMENT_EVENTS[ctx.path]
  if (name === undefined || refused(ctx.context.returned)) return
  publishAuthEvent(publisher, ctx, { name, outcome: 'success' }, sessionUser(ctx))
}
