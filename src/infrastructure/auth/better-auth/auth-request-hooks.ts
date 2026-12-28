/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createAuthMiddleware } from 'better-auth/api'
import {
  applyChosenAccountIdRequestGuard,
  applyUnreachableAddressRequestGuard,
} from './account-creation-guard'
import {
  applyAccountDeletionAfterHooks,
  applyAccountDeletionBeforeHooks,
} from './account-deletion-hooks'
import { applyAccountPreferenceGuards, writablePreferenceLanguages } from './account-preferences'
import { applyAdminCreateUserPasswordGuard } from './admin-create-user-password-guard'
import { applyAdminRoleAfterHooks, applyAdminRoleGuards } from './admin-role-guards'
import {
  applyAdminUserActAfterHooks,
  applyAdminUserActBeforeHooks,
  unbanAuthorizationOf,
} from './admin-user-act-hooks'
import {
  applyAllowedDomainsRequestGuard,
  applyAllowedDomainsTokenGuard,
} from './allowed-domains-guard'
import { applyApiKeyAccountBoundary } from './api-key-account-boundary-guard'
import { applyApiKeyAdminPlaneGuard } from './api-key-admin-plane-guard'
import { applyAuthEventAfterHooks, applyAuthEventBeforeHooks } from './auth-event-hooks'
import { applyAvatarUrlGuard } from './avatar-url-guard'
import { breachedPasswordGuardOf, endpointAdmitsRequest } from './breached-password-guard'
import { applyChangeEmailFreshSessionGuard } from './change-email-fresh-session-guard'
import {
  applyCredentialLifecycleAfterHooks,
  credentialLifecycleOf,
} from './credential-lifecycle-hooks'
import { keepDesktopCookieForTheBrowserSession } from './desktop-session-reads'
import { applyDisplayNameGuard } from './display-name-guard'
import {
  applyDomainCaptureAfterHooks,
  choosePasswordLanding,
  domainCaptureRequestContext,
  type DomainCaptureMail,
} from './domain-capture-hooks'
import { eventPublisherOf } from './hook-event-publisher'
import { applyNetworkSignInGuard } from './network-sign-in-guard'
import { applyOAuthConnectionAfterHooks } from './oauth-connection-hooks'
import { applyOrganizationAdminGuard, settleOrganizationRole } from './organization-admin-guard'
import { applyPasskeyChangeGuard } from './passkey-change-guard'
import { applyRealtimeGrantAfterHooks, applyRealtimeGrantBeforeHooks } from './realtime-grant-hooks'
import { applyRequestNamesGuard } from './request-names-guard'
import { recordDontRememberMeUse } from './session-use-record'
import { applySsoOwnedDomainGuard } from './sso-owned-domain-guard'
import { applyTwoFactorRequirementGuard } from './two-factor-requirement-guard'
import type { AuthHookContext } from './auth-database-hooks'
import type { createEmailHandlers } from './email-handlers'
import type { AuthHookPolicies } from '@/application/ports/contracts/auth-hook-policies'
import type { Auth } from '@/domain/models/app/auth'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles'
import type { Languages } from '@/domain/models/app/languages/language'

/**
 * Better Auth's request hooks: the password rule on admin-created users, and
 * the backup codes captured when two-factor is enabled or a new set replaces
 * them.
 */

type AuthMiddlewareCtx = Parameters<typeof createAuthMiddleware>[0] extends (
  ctx: infer C
) => unknown
  ? C
  : never

/**
 * The paths whose answer carries a fresh set of recovery codes, and so mail
 * them: the enrolment, and a new set replacing the previous one.
 */
const BACKUP_CODE_PATHS: ReadonlySet<string> = new Set([
  '/two-factor/enable',
  '/two-factor/generate-backup-codes',
])

/**
 * Extract backup codes from a two-factor response (enrolment or a new set).
 * Handles both direct object and Response (when called via HTTP) formats.
 */
async function extractBackupCodes(
  returned: Readonly<{ backupCodes?: readonly string[] }> | Response
): Promise<Readonly<{ backupCodes?: readonly string[] }> | undefined> {
  if (returned instanceof Response) {
    return returned.status === 200
      ? ((await returned.clone().json()) as { backupCodes?: readonly string[] })
      : undefined
  }
  return returned
}

type AuthSessionUser = { email: string; name?: string } | undefined

type TwoFactorBackupCodesHandler = NonNullable<
  ReturnType<typeof createEmailHandlers>['twoFactorBackupCodes']
>

async function handleTwoFactorEnable(
  ctx: Readonly<Parameters<Parameters<typeof createAuthMiddleware>[0]>[0]>,
  sendBackupCodes: TwoFactorBackupCodesHandler
): Promise<void> {
  const returned = ctx.context.returned as
    { backupCodes?: readonly string[] } | Response | undefined
  if (!returned) return
  const data = await extractBackupCodes(returned)
  if (!data?.backupCodes) return
  const user = ctx.context.session?.user as AuthSessionUser
  if (!user?.email) return
  await sendBackupCodes({
    email: user.email,
    name: user.name,
    codes: data.backupCodes,
  })
}

/** A claimed domain's link to choose a password: where it lands (where a reset lands), its mailer. */
const captureMailOf = (
  handlers: Readonly<ReturnType<typeof createEmailHandlers>> | undefined,
  hookContext: AuthHookContext | undefined
): DomainCaptureMail => ({
  landing: choosePasswordLanding(hookContext?.appMeta),
  send: handlers?.choosePassword,
})

/** The languages a written preference may name: the ones given, else the app's and the console's. */
const preferenceLanguagesOf = (
  given: Languages | undefined,
  hookContext: AuthHookContext | undefined
): Languages | undefined =>
  given ??
  (hookContext === undefined ? undefined : writablePreferenceLanguages(hookContext.appMeta))

/**
 * The input no endpoint may store, refused before it reads anything (400): an
 * account id an administrator chose, an account created at, or moved to, an
 * address nobody can reach, saying why,
 * then a new password the breach list holds or could not check. Both are
 * judged only for a caller the endpoint admits; anyone else gets the
 * endpoint's own answer. A person's change of her own address is judged
 * later ({@link refuseAddressChangeInput}), so it keeps the released
 * order of its refusals.
 */
const refusingUnfitInput = (
  authConfig: Auth | undefined,
  hookContext: AuthHookContext | undefined
): ((ctx: AuthMiddlewareCtx) => Promise<void>) => {
  const refuseBreachedPassword = breachedPasswordGuardOf(authConfig, eventPublisherOf(hookContext))
  const admits = (request: AuthMiddlewareCtx) => endpointAdmitsRequest(request, authConfig)
  return async (ctx) => {
    // An account's id is the engine's: none is taken from an administrator's `data`.
    await applyChosenAccountIdRequestGuard(ctx, admits)
    if (!SELF_ADDRESS_CHANGE_PATHS.has(ctx.path)) {
      await applyUnreachableAddressRequestGuard(ctx, admits)
    }
    await refuseBreachedPassword(ctx)
  }
}

/** The roads a person moves her own address by. */
const SELF_ADDRESS_CHANGE_PATHS: ReadonlySet<string> = new Set([
  '/change-email',
  '/email-otp/request-email-change',
  '/email-otp/change-email',
])

/**
 * A person's move of her own address: a session too old to make one (403),
 * then an address nobody can reach (400). Run after the refusals an address
 * change answered before the second existed (the allowed domains, a domain an
 * identity provider owns), so a request both refuse answers as it did.
 */
const refuseAddressChangeInput = async (
  ctx: AuthMiddlewareCtx,
  authConfig: Auth | undefined
): Promise<void> => {
  await applyChangeEmailFreshSessionGuard(ctx)
  if (!SELF_ADDRESS_CHANGE_PATHS.has(ctx.path)) return
  await applyUnreachableAddressRequestGuard(ctx, (request) =>
    endpointAdmitsRequest(request, authConfig)
  )
}

/**
 * What the app requires to sign in cannot be undone: two-step verification stays on (403), and an
 * administrator who holds a passkey the app requires changes them from a session it opened (403).
 */
const guardRequiredProofs = async (
  ctx: AuthMiddlewareCtx,
  app: AdminRoleResolvable & { readonly auth: Auth | undefined }
): Promise<void> => {
  await applyTwoFactorRequirementGuard(ctx, app.auth)
  await applyPasskeyChangeGuard(ctx, app)
}

/**
 * Build auth hooks with request validation middleware
 *
 * Validates password length for admin createUser endpoint (Better Auth Issue #4651 workaround).
 * The admin plugin doesn't respect emailAndPassword validation settings.
 *
 * Also applies the admin role-mutation guards — see {@link applyAdminRoleGuards}:
 * an unassignable role value is a 400, a last-admin demotion is a 409, and an
 * admin-tier impersonation target is a 403. All three run in `before`, because
 * Better Auth owns the write. The `after` half
 * ({@link applyAdminRoleAfterHooks}) counts the admins again once a demotion
 * has committed, undoing one that left none with a 409, and puts every role
 * change and impersonation that stood on the admin audit trail. Bans, lifted
 * bans and admin-set passwords that stood go on the same trail, and a password
 * an admin set ends the target's sessions ({@link applyAdminUserActAfterHooks}).
 * Any request that changed what an account may read — a role, a ban, a group
 * membership, a revoked session, a removed account — closes that account's
 * live realtime connections so they are judged again at the handshake
 * ({@link applyRealtimeGrantAfterHooks}). A self-service deletion request is
 * held to the last-admin rail before its link is mailed, and one that stood is
 * put on the audit trail ({@link applyAccountDeletionBeforeHooks},
 * {@link applyAccountDeletionAfterHooks}). A sign-out that ended a session
 * fires the app's `auth` automations ({@link applyAuthEventBeforeHooks},
 * {@link applyAuthEventAfterHooks}); a sign-in fires them from a plugin, which
 * runs after the two-factor plugin may have taken the session back.
 *
 * `authConfig` supplies the app's role vocabulary; when it is absent the admin
 * plugin is not registered at all (`buildAdminPlugin` returns `[]`), so those
 * paths 404 before any guard could matter. `policies` is the application's
 * side of every guard and record — the reads, the rail, the audit trail — as
 * the server built them for this instance; the hooks import no use-case.
 *
 * Note: The /change-email endpoint uses Better Auth 1.5's native email enumeration protection,
 * which always returns 200 OK regardless of whether the target email exists.
 */
export function buildAuthHooks(
  handlers: Readonly<ReturnType<typeof createEmailHandlers>> | undefined,
  authConfig: Auth | undefined,
  policies: AuthHookPolicies,
  extras: { readonly languages?: Languages; readonly hookContext?: AuthHookContext } = {}
) {
  const { hookContext } = extras
  // The instance's own client; a hook set built with no context touches no row.
  const hookClient = hookContext?.database.client
  // The languages a written preference may name: the app's own, plus the
  // mounted console's (see `writablePreferenceLanguages`).
  const languages = preferenceLanguagesOf(extras.languages, hookContext)
  const roleApp: AdminRoleResolvable & { readonly auth: Auth | undefined } = { auth: authConfig }
  const credentials = credentialLifecycleOf(authConfig, hookContext, policies)
  const captureMail = captureMailOf(handlers, hookContext)
  const refuseUnfitInput = refusingUnfitInput(authConfig, hookContext)
  const mayUnban = unbanAuthorizationOf(roleApp)
  return {
    before: createAuthMiddleware(async (ctx) => {
      // An API key never reaches the account-management endpoints (404).
      applyApiKeyAdminPlaneGuard(ctx)
      // Nor any other route but whose key it is and revoking itself (404).
      await applyApiKeyAccountBoundary(ctx)
      await refuseUnfitInput(ctx) // before the endpoint reads or stores anything (400)
      // An address outside `allowedEmailDomains` signs up to nothing, is created
      // by no administrator and is impersonated by none.
      await applyAllowedDomainsRequestGuard(ctx, authConfig)
      // Strip markup from `name` on every path that writes it (sign-up, the
      // self-service update and both admin routes).
      applyDisplayNameGuard(ctx)
      // A domain an identity provider owns takes no password sign-up and no
      // self-service move of an address onto it.
      applySsoOwnedDomainGuard(ctx, authConfig)
      // Moving the account's address asks for a recent sign-in, then a reachable address.
      await refuseAddressChangeInput(ctx, authConfig)
      await guardRequiredProofs(ctx, roleApp)
      // No password sign-in from where the account's network rules leave it
      // nothing to use, refused as a wrong password is.
      await applyNetworkSignInGuard(ctx, authConfig)
      // An administrator creating an account is held to the app's password minimum (400).
      applyAdminCreateUserPasswordGuard(ctx, authConfig)
      // Refuse a client-supplied `auth.user.image` on every path that can write
      // it. Better Auth stores that column verbatim and several readers project
      // it into OTHER users' browsers, so this `before` hook is the only point
      // at which the value can be rejected before the row changes.
      applyAvatarUrlGuard(ctx)
      // Refuse a language this app does not declare, and an operator-email
      // switch from an account that is not admin-tier, on every path that can
      // write them. Better Auth stores a DECLARED additional field verbatim, so
      // without this a column would keep a value nothing can honour — and the
      // account export would publish it.
      await applyAccountPreferenceGuards(ctx, languages, roleApp)
      await applyAdminRoleGuards(ctx, roleApp, policies)
      // Organisation and group changes are administrators' only (404 to
      // anyone else), whatever the caller's organisation role says.
      await applyOrganizationAdminGuard(ctx, roleApp, hookClient)
      // A request that gives an access is read whole: a name its endpoint does not take is refused (400).
      await applyRequestNamesGuard(ctx, authConfig)
      await applyAdminUserActBeforeHooks(ctx, policies, mayUnban)
      await applyRealtimeGrantBeforeHooks(ctx)
      await applyAccountDeletionBeforeHooks(ctx, roleApp, policies)
      await applyAuthEventBeforeHooks(ctx)
      // Last: a claimed domain's password sign-up or unconfirmed sign-in runs
      // with confirmation required (the context override it returns), and a
      // password reset notes the account it is about.
      return domainCaptureRequestContext(ctx, authConfig)
    }),
    after: createAuthMiddleware((ctx) =>
      runAfterHooks(ctx, {
        handlers,
        authConfig,
        policies,
        roleApp,
        credentials,
        hookContext,
        captureMail,
      })
    ),
  }
}

/** What the `after` hooks run on. */
interface AfterHookDeps {
  readonly handlers: Readonly<ReturnType<typeof createEmailHandlers>> | undefined
  readonly authConfig: Auth | undefined
  readonly policies: AuthHookPolicies
  readonly roleApp: AdminRoleResolvable
  readonly credentials: ReturnType<typeof credentialLifecycleOf>
  readonly hookContext: AuthHookContext | undefined
  readonly captureMail: ReturnType<typeof captureMailOf>
}

/** Every `after` hook, in the order each one needs. */
const runAfterHooks = async (
  ctx: Parameters<Parameters<typeof createAuthMiddleware>[0]>[0],
  deps: AfterHookDeps
): Promise<unknown> => {
  const { handlers, authConfig, policies, roleApp, credentials, hookContext, captureMail } = deps
  if (BACKUP_CODE_PATHS.has(ctx.path) && handlers?.twoFactorBackupCodes) {
    await handleTwoFactorEnable(ctx, handlers.twoFactorBackupCodes)
  }
  // A key or passkey added is mailed; two-step turned on revokes the rest.
  await applyCredentialLifecycleAfterHooks(ctx, credentials)
  // Under an idle timeout, a "don't remember me" session records its use too.
  await recordDontRememberMeUse(ctx, authConfig)
  await keepDesktopCookieForTheBrowserSession(ctx) // a desktop session's cookie keeps no lifetime
  await applyAccountDeletionAfterHooks(ctx, policies)
  await applyAdminRoleAfterHooks(ctx, roleApp, policies)
  // A demoted administrator stops being the organisation's owner.
  await settleOrganizationRole(ctx, roleApp, hookContext?.database.client)
  await applyAdminUserActAfterHooks(ctx, policies)
  await applyOAuthConnectionAfterHooks(ctx, policies) // a ban or a password set ends AI clients' access
  // A changed grant closes live connections, after the role guards could undo it.
  await applyRealtimeGrantAfterHooks(ctx)
  await applyAuthEventAfterHooks(ctx, hookContext) // the sign-out automations, after every guard
  // Last: the domain list's OAuth refusals, then a claimed domain's sign-up mail and reset grant.
  const refused = await applyAllowedDomainsTokenGuard(ctx, authConfig)
  return refused ?? applyDomainCaptureAfterHooks(ctx, authConfig, captureMail)
}
