/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Domain capture (`auth.domains`): a person whose address is in a claimed
 * domain may sign up with a password even while sign-up is closed, keeps no
 * password from that sign-up, and joins with the claim's role once she has
 * chosen her password through a link mailed to the address.
 *
 * The seams, each narrow:
 *
 *  1. `before` on `/sign-up/email` for a claimed address: THIS request runs
 *     with sign-up open and confirmation required, and mails no verification
 *     link, whatever the app's own settings; one sent with no password is
 *     given one it never keeps, since the sign-up form asks her none. So the sign-up opens no session
 *     and hands out no token, and an existing address gets the same opaque
 *     answer as a new one.
 *  2. `user.create.before` on that road: the account is created with NO role.
 *     A role-less account grants nothing anywhere (`toGrantingRole`), and the
 *     missing role is also what marks it as captured.
 *  3. `account.create.before` on that road: no credential account is written,
 *     so the password the sign-up carried is never kept. Better Auth hashes it
 *     (as it hashes one for an address that already exists, to answer in the
 *     same time) and the hash is dropped with the request.
 *  4. `after` on `/sign-up/email`: a captured account is mailed a link to
 *     choose a password (its own email, `emailTemplates.choosePassword`), on
 *     the reset-password road (`/reset-password/<token>`) landing where a reset
 *     lands, a new one at each attempt, and the answer's `role` is blanked so a new
 *     address and one that exists read alike.
 *  5. `after` on a password reset that stood (a link or an emailed code): a
 *     captured account is confirmed and receives the claim's role. Better Auth
 *     has already ended every session the account had
 *     (`revokeSessionsOnPasswordReset`).
 *  6. `session.create.before` on any sign-in but a verification link: a
 *     confirmed captured account receives the claim's role, so a grant that
 *     failed at step 5 is made good at the next sign-in. A verification link
 *     confirms the address and grants nothing; an administrator impersonating
 *     the account grants nothing either.
 *
 * An account that already holds a role (every account that existed before the
 * claim, and every one an administrator placed) is never changed.
 */

import { mountHref } from '@/domain/models/app/admin/mount-hrefs'
import { claimFor } from '@/domain/models/app/auth/domains-service'
import { passwordResetLandingPath, type PageTreeApp } from '@/domain/models/app/pages/page-requires'
import { getMountBasePath } from '@/infrastructure/css/mount-identity'
import { logError } from '@/infrastructure/logging/logger'
import { givenSignUpPassword, type PasswordLengthRange } from './given-sign-up-password'
import { endpointSucceeded, requestKey, type AuthMiddlewareCtx } from './hook-context'
import type { Auth } from '@/domain/models/app/auth'

const SIGN_UP_PATH = '/sign-up/email'
const SIGN_IN_PATH = '/sign-in/email'
const RESET_PASSWORD_PATH = '/reset-password'
const OTP_RESET_PASSWORD_PATH = '/email-otp/reset-password'
/**
 * The session-opening roads that grant nothing: the verification roads, which
 * confirm an address, and impersonation, an administrator's act that is not
 * the person's own sign-in and must not change her account.
 */
const NON_GRANTING_PATHS: ReadonlySet<string> = new Set([
  '/verify-email',
  '/email-otp/verify-email',
  '/admin/impersonate-user',
])

/** How long a link to choose a password lives: Better Auth's reset default, one hour. */
const CHOOSE_PASSWORD_LINK_SECONDS = 60 * 60

/** Whether a stored role grants nothing: absent, null or empty. */
const isRoleless = (role: unknown): boolean => typeof role !== 'string' || role.trim() === ''

/** The address a request body names, when it names one. */
const bodyEmail = (ctx: AuthMiddlewareCtx): unknown =>
  (ctx.body as { readonly email?: unknown } | undefined)?.email

/** A stored account, as the seams read it. */
interface CaptureCandidate {
  readonly id?: unknown
  readonly email?: unknown
  readonly role?: unknown
  readonly emailVerified?: unknown
}

/** Whether `user` is a captured account: an address of a claimed domain holding no role. */
const isCaptured = (
  user: CaptureCandidate | null | undefined,
  authConfig: Auth | undefined
): boolean =>
  user !== null &&
  user !== undefined &&
  isRoleless(user.role) &&
  claimFor(authConfig, user.email) !== undefined

/**
 * The body THIS sign-up runs with: the one sent, given a password when it
 * carries none (a claimed domain's sign-up form asks for none). The password,
 * sent or given, is never kept (seam 3): a random one, sized to the app's
 * password length range, only lets the request through the sign-up's own
 * checks, and is hashed and dropped like any other.
 */
const captureSignUpBody = (ctx: AuthMiddlewareCtx): Record<string, unknown> => {
  const body = (ctx.body ?? {}) as Record<string, unknown>
  const { password } = body
  if (typeof password === 'string' && password !== '') return body
  const range = (ctx.context as { readonly password?: { readonly config?: PasswordLengthRange } })
    .password?.config
  return { ...body, password: givenSignUpPassword(range) }
}

/** The options THIS sign-up runs with: the app's, opened, confirmation required, no link mailed. */
const captureSignUpOptions = (ctx: AuthMiddlewareCtx) => ({
  context: {
    body: captureSignUpBody(ctx),
    context: {
      options: {
        emailAndPassword: {
          ...ctx.context.options.emailAndPassword,
          requireEmailVerification: true,
          disableSignUp: false,
        },
        emailVerification: { ...ctx.context.options.emailVerification, sendOnSignUp: false },
      },
    },
  },
})

/** The options THIS sign-in runs with: the app's, with confirmation required. */
const confirmationRequired = (ctx: AuthMiddlewareCtx) => ({
  context: {
    context: {
      options: {
        emailAndPassword: {
          ...ctx.context.options.emailAndPassword,
          requireEmailVerification: true,
        },
      },
    },
  },
})

/** The account a password reset is about, read before the token is spent; per request. */
const resetting = new WeakMap<object, string>()

/** The id of the account an emailed-code reset names, by its address. */
const otpResetTarget = async (ctx: AuthMiddlewareCtx): Promise<string | undefined> => {
  const email = bodyEmail(ctx)
  if (typeof email !== 'string') return undefined
  const found = await ctx.context.internalAdapter.findUserByEmail(email.toLowerCase())
  return found?.user.id
}

/** The id of the account a reset link names, by its token, read before it is spent. */
const linkResetTarget = async (ctx: AuthMiddlewareCtx): Promise<string | undefined> => {
  const bodyToken = (ctx.body as { readonly token?: unknown } | undefined)?.token
  const queryToken = (ctx.query as { readonly token?: unknown } | undefined)?.token
  const token = typeof bodyToken === 'string' ? bodyToken : queryToken
  if (typeof token !== 'string' || token === '') return undefined
  const found = await ctx.context.internalAdapter.findVerificationValue(`reset-password:${token}`)
  return found?.value
}

/** Note the account a password reset is about, for the `after` half (seam 5). */
const noteResetTarget = async (ctx: AuthMiddlewareCtx): Promise<void> => {
  const key = requestKey(ctx)
  if (key === undefined) return
  const target =
    ctx.path === OTP_RESET_PASSWORD_PATH ? await otpResetTarget(ctx) : await linkResetTarget(ctx)
  if (target !== undefined) resetting.set(key, target)
}

/** The override for an unconfirmed captured account's password sign-in, or `undefined`. */
const captureSignInContext = async (
  ctx: AuthMiddlewareCtx,
  email: string,
  authConfig: Auth | undefined
): Promise<ReturnType<typeof confirmationRequired> | undefined> => {
  const found = await ctx.context.internalAdapter.findUserByEmail(email.toLowerCase())
  const user = found?.user as CaptureCandidate | undefined
  return isCaptured(user, authConfig) && user?.emailVerified !== true
    ? confirmationRequired(ctx)
    : undefined
}

/**
 * The `before` half: the context override for a sign-up or an unconfirmed
 * sign-in of a claimed address (seam 1), the account a reset is about noted
 * for the `after` half (seam 5), or `undefined` when the request is none.
 */
export async function domainCaptureRequestContext(
  ctx: AuthMiddlewareCtx,
  authConfig: Auth | undefined
): Promise<
  ReturnType<typeof captureSignUpOptions> | ReturnType<typeof confirmationRequired> | undefined
> {
  if (ctx.path === RESET_PASSWORD_PATH || ctx.path === OTP_RESET_PASSWORD_PATH) {
    await noteResetTarget(ctx)
    return undefined
  }
  if (ctx.path !== SIGN_UP_PATH && ctx.path !== SIGN_IN_PATH) return undefined
  const email = bodyEmail(ctx)
  if (typeof email !== 'string' || claimFor(authConfig, email) === undefined) return undefined
  return ctx.path === SIGN_UP_PATH
    ? captureSignUpOptions(ctx)
    : captureSignInContext(ctx, email, authConfig)
}

/**
 * Seam 2: a claimed address signing up with a password is created with no
 * role. Any other creation, and any other road, is returned unchanged.
 */
export const withoutRoleWhenCaptured = (
  user: Readonly<Record<string, unknown>>,
  path: string | undefined,
  authConfig: Auth | undefined
): Readonly<Record<string, unknown>> =>
  path === SIGN_UP_PATH && claimFor(authConfig, user['email']) !== undefined
    ? { ...user, role: null }
    : user

/**
 * Seam 3: `false` (write no credential account) for the password of a claimed
 * domain's sign-up, `true` for every other account write.
 */
export const keepsSignUpPassword = (
  ctx: { readonly path?: string; readonly body?: unknown } | null | undefined,
  authConfig: Auth | undefined
): boolean =>
  ctx?.path !== SIGN_UP_PATH ||
  claimFor(authConfig, (ctx.body as { readonly email?: unknown } | undefined)?.email) === undefined

/**
 * The page a link to choose a password opens, the one an ordinary reset link
 * opens: the app's first page drawing a `setNewPassword` form, else the
 * documented default, under the mount serving the app. Read from the config
 * only, always a path on this site, so the link never leads elsewhere.
 */
export const choosePasswordLanding = (app: PageTreeApp | undefined): string => {
  const path = passwordResetLandingPath(app ?? {})
  const basePath = getMountBasePath(app)
  return basePath === undefined ? path : mountHref(basePath, path)
}

/** Mails a link to choose a password: `emailTemplates.choosePassword`, else the default words. */
export type SendChoosePassword = (input: {
  readonly user: {
    readonly email: string
    readonly name?: string
    readonly language?: string | null
  }
  readonly url: string
  readonly token: string
}) => Promise<void>

/** What the capture seams need beyond the auth config: where the link lands, and its mailer. */
export interface DomainCaptureMail {
  readonly landing: string
  readonly send: SendChoosePassword | undefined
}

/** Mail `user` a link to choose a password, on Better Auth's reset road. */
const mailChoosePasswordLink = async (
  ctx: AuthMiddlewareCtx,
  user: { readonly id: string; readonly email: string; readonly name: string },
  mail: DomainCaptureMail
): Promise<void> => {
  const { send } = mail
  if (send === undefined) {
    logError('[auth] a claimed domain sign-up has no way to mail a link to choose a password', {
      id: user.id,
    })
    return
  }
  const token = crypto.randomUUID().replaceAll('-', '')
  await ctx.context.internalAdapter.createVerificationValue({
    value: user.id,
    identifier: `reset-password:${token}`,
    expiresAt: new Date(Date.now() + CHOOSE_PASSWORD_LINK_SECONDS * 1000),
  })
  const url = `${ctx.context.baseURL}/reset-password/${token}?callbackURL=${encodeURIComponent(mail.landing)}`
  await ctx.context.runInBackgroundOrAwait(send({ user, url, token }))
}

/** The answer's body, as an object, whether the endpoint answered a value or a Response. */
const answeredBody = async (returned: unknown): Promise<Record<string, unknown> | undefined> => {
  const body: unknown =
    returned instanceof Response
      ? await returned
          .clone()
          .json()
          .catch(() => undefined)
      : returned
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : undefined
}

/** Seam 4: the link to choose a password, and an answer that reads alike for every address. */
const afterCaptureSignUp = async (
  ctx: AuthMiddlewareCtx,
  authConfig: Auth | undefined,
  mail: DomainCaptureMail
): Promise<unknown> => {
  const email = bodyEmail(ctx)
  if (typeof email !== 'string' || claimFor(authConfig, email) === undefined) return undefined
  if (!endpointSucceeded(ctx.context.returned)) return undefined
  const found = await ctx.context.internalAdapter.findUserByEmail(email.toLowerCase())
  if (found !== null && isCaptured(found.user as CaptureCandidate, authConfig)) {
    await mailChoosePasswordLink(ctx, found.user, mail)
  }
  const body = await answeredBody(ctx.context.returned)
  const user = body?.['user']
  return typeof user === 'object' && user !== null
    ? ctx.json({ ...body, user: { ...user, role: null } })
    : undefined
}

/** Seam 5: a captured account whose password was chosen is confirmed and given its role. */
const afterCaptureReset = async (
  ctx: AuthMiddlewareCtx,
  authConfig: Auth | undefined
): Promise<void> => {
  const key = requestKey(ctx)
  const id = key === undefined ? undefined : resetting.get(key)
  if (key !== undefined) resetting.delete(key)
  if (id === undefined || !endpointSucceeded(ctx.context.returned)) return
  const user = (await ctx.context.internalAdapter.findUserById(id)) as CaptureCandidate | null
  const claim = isCaptured(user, authConfig) ? claimFor(authConfig, user?.email) : undefined
  if (claim === undefined) return
  await ctx.context.internalAdapter.updateUser(id, { emailVerified: true, role: claim.role })
}

/** The `after` half: seams 4 and 5. Returns the answer to send instead, when it changes it. */
export async function applyDomainCaptureAfterHooks(
  ctx: AuthMiddlewareCtx,
  authConfig: Auth | undefined,
  mail: DomainCaptureMail
): Promise<unknown> {
  if (ctx.path === SIGN_UP_PATH) return afterCaptureSignUp(ctx, authConfig, mail)
  if (ctx.path === RESET_PASSWORD_PATH || ctx.path === OTP_RESET_PASSWORD_PATH) {
    await afterCaptureReset(ctx, authConfig)
  }
  return undefined
}

/** The part of a database-hook context seam 6 reads. */
interface SessionHookCtx {
  readonly path?: string
  readonly context?: {
    readonly internalAdapter?: {
      readonly findUserById: (id: string) => Promise<unknown>
      readonly updateUser: (id: string, data: Record<string, unknown>) => Promise<unknown>
    }
  }
}

/** The adapter of a session-creating request, unless it is a road that grants nothing. */
const signInAdapterOf = (ctx: unknown) => {
  const hook = ctx as SessionHookCtx | null | undefined
  return NON_GRANTING_PATHS.has(hook?.path ?? '') ? undefined : hook?.context?.internalAdapter
}

/**
 * Seam 6: before a session opens, a confirmed captured account receives the
 * claim's role. Not on a verification link or code, which grants nothing, nor on
 * an impersonation; not for an account that holds a role, nor for an unconfirmed one.
 */
export async function grantClaimRoleAtSignIn(
  userId: unknown,
  ctx: unknown,
  authConfig: Auth | undefined
): Promise<void> {
  const adapter = signInAdapterOf(ctx)
  if (typeof userId !== 'string' || adapter === undefined) return
  const user = (await adapter.findUserById(userId)) as CaptureCandidate | null
  if (user?.emailVerified !== true || !isCaptured(user, authConfig)) return
  const claim = claimFor(authConfig, user.email)
  if (claim !== undefined) await adapter.updateUser(userId, { role: claim.role })
}
