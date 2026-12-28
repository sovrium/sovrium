/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isAdminEquivalent } from '@/domain/models/app/auth/roles/role'
import { WALLET_SIGN_IN_PATH } from '@/domain/models/app/auth/wallet-sign-in-service'
import { deleteShareEntriesNaming } from '@/infrastructure/database/account-purge-share-entries'
import { inReadWriteTransaction } from '@/infrastructure/database/read-write-sweep'
import { endConnectionsOn } from '@/infrastructure/database/repositories/auth/oauth-connection-repository-live'
import { logError } from '@/infrastructure/logging/logger'
import {
  guardCreatedAccount,
  refusePlaceholderAddressUpdate,
  refuseReservedAccountId,
  refuseUnreachableAccount,
} from './account-creation-guard'
import { writablePreferenceLanguages } from './account-preferences'
import { eraseOnAdminRemoval } from './admin-removal-erasure'
import { refuseAccountOutsideAllowedDomains } from './allowed-domains-guard'
import { dispatchAuthEvent, emailVerifiedHooks } from './auth-event-hooks'
import { keepsSignUpPassword, withoutRoleWhenCaptured } from './domain-capture-hooks'
import {
  guestCreation,
  isGuestCreation,
  makeGuestUpgrades,
  settleGuestUpgrade,
  type GuestUpgrades,
} from './guest-accounts'
import { confirmingImpersonator } from './impersonator-confirmation'
import {
  refusesProviderLinkToInvitee,
  unacceptedInviteeOver,
  type InviteeQuery,
} from './invitee-sign-in-gate'
import { ensureMembership, ensureOrganization } from './org-team-seeder'
import { isPhoneCreation, isWalletCreation } from './phone-accounts'
import {
  guardPlatformAccountCreate,
  refusePlatformSignUp,
  stripPlatformTokensOnUpdate,
  type PlatformAccountHookCtx,
} from './plugins/platform-sso-account-hooks'
import * as ssoPlugin from './plugins/sso'
import { markedProvedBySso } from './provider-proof-gate'
import { buildSessionHooks } from './session-database-hooks'
import { refuseSsoOwnedDomainSelfSignUp } from './sso-owned-domain-guard'
import { startingOrganizationOver } from './starting-organization'
import type { createEmailHandlers } from './email-handlers'
import type { HeldSignUps } from './held-sign-ups'
import type { AccountHookCtx } from './plugins/sso-account-hooks'
import type { OpenedSessions } from './session-replacement'
import type { AuthHookPolicies } from '@/application/ports/contracts/auth-hook-policies'
import type { App } from '@/domain/models/app'
import type { Auth } from '@/domain/models/app/auth'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'
import type { SecurityEventPublisherShape } from '@/infrastructure/telemetry/security-events/security-event-stream'

/**
 * Better Auth's database hooks: the organization a new user is enrolled in, the
 * session it is activated on, and the auth events dispatched to automations.
 */

/**
 * Optional app metadata used by the organization/team seeding hooks and the
 * AU-03 auth-event → automation dispatch bridge.
 *
 * Every app has one Better Auth organization of its own. The user-create hook
 * auto-enrolls every new user into it (so the organization-plugin team
 * endpoints work), and the session-create hook points each session's
 * `activeOrganizationId` at it, or at the person's own customer organization
 * in an app declaring `auth.organizations`. Only the display name is needed
 * for org seeding — the organization id/slug are fixed constants.
 *
 * The `automations` field is consumed by `dispatchAuthEvent` to find
 * matching `trigger.type === 'auth'` automations when Better Auth's
 * lifecycle hooks fire. Callers pass the full `App` (server.ts:191) so
 * structural typing gives both pieces from the same object.
 */
/**
 * What the Better Auth database hooks need beyond the config: the app they
 * belong to, and the running server's resolved services.
 *
 * The services are what let an auth-event trigger reach the ONE automation
 * runtime the server composed at boot. Before this they were rebuilt per event
 * — a second composition of a layer whose own header says there must be exactly
 * one, and the reason the automation route runner could not retire.
 */
export interface AuthHookContext {
  readonly appMeta: AppMetaForOrg | undefined
  readonly domainContext: DomainContext | undefined
  /**
   * The security-event publisher of the runtime that built an instance serving
   * no HTTP (the one its use-cases call), read when there is no `domainContext`.
   */
  readonly securityEvents?: SecurityEventPublisherShape | undefined
  /**
   * The application's decisions the hooks consult — the last-admin rail, the
   * role and ban reads, the audit records, the auth-event dispatch — built by
   * the server (`makeAuthHookPolicies`) and handed to `createAuthInstance`.
   */
  readonly policies: AuthHookPolicies
  /**
   * The database the composition handed the instance: its adapter writes
   * through this client, and the hooks' own reads and writes go through it.
   */
  readonly database: DatabaseService
  /**
   * The sessions opened by requests still under way, for one session per
   * account (`session-replacement.ts`); one per auth instance.
   */
  readonly openedSessions?: OpenedSessions
  /**
   * The guest accounts sign-ups under way are keeping (`guest-accounts.ts`),
   * shared with the instance's adapter; one per auth instance.
   */
  readonly guestUpgrades?: GuestUpgrades
  /**
   * The sign-up side effects held until a first wallet sign-in has written its
   * account and its wallet address (`held-sign-ups.ts`); one per auth instance.
   */
  readonly heldSignUps?: HeldSignUps
}

export type AppMetaForOrg = {
  readonly name?: string
  /** The name people read, when declared — the two-factor issuer prints it. */
  readonly displayName?: string
  readonly automations?: App['automations']
  /**
   * The app's declared languages, read by the write-door guard on
   * `auth.user.language`. Carried here rather than on `authConfig` because the
   * preference is a property of the ACCOUNT while the vocabulary that makes a
   * value legal belongs to the APP being served.
   */
  readonly languages?: App['languages']
  /** `admin: false` removes the console, and its languages, from the write door. */
  readonly admin?: App['admin']
  /** The app's tables, swept by the erasure an immediate account deletion runs. */
  readonly tables?: App['tables']
  /** The app's forms, whose booking submissions that erasure follows. */
  readonly forms?: App['forms']
  /** The app's signing flows, whose runs that erasure reads. */
  readonly signatures?: App['signatures']
  readonly env?: App['env'] // what `$env.NAME` references in `auth.sso` resolve against
  /** The app's pages and templates: where a mailed link to choose a password lands. */
  readonly pages?: App['pages']
  readonly components?: App['components']
}

/**
 * What an account write may carry: the app's own SSO providers' rules first,
 * then the Sovrium Cloud binding rules (one Cloud user per account, no token).
 */
const buildAccountHooks = (authConfig: Auth | undefined, isInvitee: InviteeQuery) => {
  const guardSso = ssoPlugin.guardSsoAccountLink(authConfig)
  return {
    create: {
      before: async (
        account: Readonly<Record<string, unknown>>,
        ctx: (AccountHookCtx & PlatformAccountHookCtx) | null
      ) => {
        // A claimed domain's sign-up keeps no password: no credential account.
        if (!keepsSignUpPassword(ctx as { readonly path?: string } | null, authConfig)) return false
        // No provider's identity is attached by address to an unaccepted invitee.
        if (await refusesProviderLinkToInvitee(account, isInvitee)) return false
        return (await guardSso(account, ctx)) === false
          ? false
          : guardPlatformAccountCreate(account, ctx)
      },
    },
    update: { before: stripPlatformTokensOnUpdate },
  }
}

/**
 * The `user.create.before` hook: what no road may create is refused, and the
 * account about to be written is shaped by every rule (see
 * {@link buildDatabaseHooks}).
 */
const refuseOrShapeCreatedAccount = (
  authConfig: Auth | undefined,
  languages: ReturnType<typeof writablePreferenceLanguages>,
  upgrades: GuestUpgrades
) => {
  const refuseSsoSignUp = ssoPlugin.refuseClosedSsoSignUp(authConfig)
  return async (
    user: Readonly<Record<string, unknown>>,
    ctx: { readonly path?: string; readonly params?: unknown } | null
  ) => {
    await refusePlatformSignUp(ctx)
    // A guest, phone or wallet sign-in's account is the one written without an
    // address: it holds an engine placeholder, which no other road accepts.
    const guest =
      isGuestCreation(user, ctx, authConfig) ||
      isPhoneCreation(user, ctx, authConfig) ||
      isWalletCreation(user, ctx, authConfig)
    // No account without an address its owner can reach, by any other road.
    if (!guest && refuseUnreachableAccount(user) === false) return false
    // No account of a domain `allowedEmailDomains` does not list, by any road.
    if (!guest && refuseAccountOutsideAllowedDomains(user, authConfig) === false) return false
    if (!guest) refuseSsoOwnedDomainSelfSignUp(authConfig, user, ctx)
    // A provider-proved address is stored proved; a claimed domain's sign-up
    // is role-less until a password is chosen from its inbox.
    const proved = markedProvedBySso(user, ctx)
    const captured = withoutRoleWhenCaptured(proved, ctx?.path, authConfig)
    // The avatar, name, language and operator-email rules, on every
    // creating road, the passwordless ones included.
    const { data } = await refuseSsoSignUp(guardCreatedAccount(captured, ctx, languages), ctx)
    // Last, once every rule has passed: a guest's role, or a sign-up from
    // a guest session written over the guest account.
    const created = await guestCreation(data, ctx, authConfig, upgrades)
    // And on every road, whatever wrote the id: never one the engine reserves.
    refuseReservedAccountId(created)
    return { data: created }
  }
}

/** `hooks`, with an update writing a placeholder address refused before them. */
const refusingPlaceholderAddress = (hooks: ReturnType<typeof emailVerifiedHooks>) => ({
  ...hooks,
  before: async (data: Readonly<Record<string, unknown>>, context: unknown): Promise<void> => {
    refusePlaceholderAddressUpdate(data)
    await hooks.before(data, context)
  },
})

/**
 * Build the Better Auth `databaseHooks` block.
 *
 * Hooks installed when auth is configured:
 *  - `session.create.before` points every session's `activeOrganizationId`
 *    at the single per-app organization so the organization-plugin team
 *    endpoints (`/api/auth/organization/*`) resolve, or at the person's first
 *    customer organization (`starting-organization.ts`).
 *  - `session.delete.after` closes the realtime connections opened with the
 *    deleted session — every session Better Auth deletes: sign-out, a
 *    revocation, a ban, an admin-set password, an expired session cleaned up
 *    on read.
 *  - `user.create.before` refuses what no road may create (a closed sign-up
 *    through a federated or passwordless door, a client-chosen avatar, an
 *    undeclared language, an operator-email switch, an id the engine
 *    reserves) and strips markup from
 *    the name (`account-creation-guard.ts`).
 *  - `user.create.after` runs the welcome email, auto-enrolls the new user
 *    into that organization, AND
 *    (AU-03) fires any `trigger.type === 'auth'` automations that
 *    subscribe to the `signUp` event.
 *  - `user.update.before`/`after` fire `emailVerified` auth-event
 *    automations when an update makes the address verified — and only then:
 *    a later update of an already verified account (a rename) leaves the row's
 *    `emailVerified` at `true` without being a verification.
 *
 * `signIn`, `signOut` and `passwordReset` are dispatched from the request
 * hooks and `onPasswordReset` instead (see `auth-event-hooks.ts`): a session
 * row alone does not say whether a person signed in or out.
 *
 * Extracted from `createAuthInstance` to keep that function under the
 * project-wide `max-lines-per-function` limit.
 */
export function buildDatabaseHooks(
  handlers: Readonly<ReturnType<typeof createEmailHandlers>>,
  authConfig: Auth | undefined,
  hookContext: AuthHookContext
) {
  const languages = writablePreferenceLanguages(hookContext.appMeta)
  const upgrades = hookContext.guestUpgrades ?? makeGuestUpgrades()
  const signUpEffects = signUpEffectsOf(handlers, authConfig, hookContext, upgrades)
  const { database } = hookContext
  const isInvitee = unacceptedInviteeOver(database.client)
  const startsIn = startingOrganizationOver(authConfig, database.client)
  const session = buildSessionHooks(authConfig, hookContext.openedSessions, isInvitee, startsIn)
  return {
    session: confirmingImpersonator(database)(session),
    account: buildAccountHooks(authConfig, isInvitee),
    user: {
      create: {
        before: refuseOrShapeCreatedAccount(authConfig, languages, upgrades),
        after: async (user: NewUser, ctx: unknown): Promise<void> => {
          // A guest account is not a sign-up: no welcome, no `signUp` automations.
          if (user.isAnonymous === true) return
          // A first wallet sign-in's account is whole once its address row is
          // written too: its sign-up effects wait for that, and never run if it fails.
          const held = hookContext.heldSignUps
          if (held !== undefined && isWalletSignUpRequest(ctx)) {
            held.hold(user.id, () => signUpEffects(user, ctx))
            return undefined
          }
          return signUpEffects(user, ctx)
        },
      },
      update: refusingPlaceholderAddress(emailVerifiedHooks(hookContext)),
      // Whatever road removes the account (an admin, the person herself, the
      // scheduled purge), the share entries that named her as a record's
      // recipient go with it: they hold her address. Her connections to OAuth
      // clients end first, by the statements every other ending runs, while the
      // tokens still name her: once the row goes, a stored access token keeps
      // no account (`ON DELETE SET NULL`) and nothing could find it again.
      delete: {
        before: async (
          user: Readonly<{ id: string; email?: string | null }>,
          ctx: unknown
        ): Promise<void> => {
          const { database, appMeta, policies } = hookContext
          // An administrator's removal is the full erasure (`admin-removal-erasure.ts`), first:
          // one that is refused leaves the account as it was, its connections included.
          await eraseOnAdminRemoval({ authConfig, appMeta, database, policies })(user, ctx)
          await endConnectionsOn(database.client, database.dialect, user.id)
          await inReadWriteTransaction(database, (tx) =>
            deleteShareEntriesNaming(
              { tx, dialect: database.dialect },
              { userId: user.id, email: user.email ?? undefined }
            )
          )
        },
      },
    },
  }
}

/** A new account, as the `user.create.after` hook receives it. */
type NewUser = Readonly<{
  id: string
  email: string
  name: string
  role?: string | null
  isAnonymous?: boolean | null
}>

/** Whether the account write runs inside a wallet sign-in. */
const isWalletSignUpRequest = (ctx: unknown): boolean =>
  (ctx as { readonly path?: unknown } | null)?.path === WALLET_SIGN_IN_PATH

/** The sign-up side effects of a new account: welcome, membership, `signUp` events. */
const signUpEffectsOf =
  (
    handlers: Readonly<ReturnType<typeof createEmailHandlers>>,
    authConfig: Auth | undefined,
    hookContext: AuthHookContext,
    upgrades: GuestUpgrades
  ) =>
  async (user: NewUser, ctx: unknown): Promise<void> => {
    await settleGuestUpgrade(user.id, ctx, upgrades, hookContext.policies)
    await handlers.welcome({ email: user.email, name: user.name })
    // Auto-enroll the user into the single per-app organization so the
    // organization-plugin team endpoints (`/api/auth/organization/*`)
    // resolve. Best-effort: a failure here must never block sign-up.
    if (authConfig) {
      try {
        await ensureOrganization(
          hookContext.database.client,
          hookContext.appMeta?.name ?? 'sovrium'
        )
        await ensureMembership(
          hookContext.database.client,
          user.id,
          typeof user.role === 'string' && isAdminEquivalent(user.role, { auth: authConfig })
        )
      } catch (error) {
        // Non-fatal: org enrollment is best-effort, and an administrator
        // left out is enrolled as owner on their first group change.
        logError('[auth] organization enrollment failed after sign-up', error)
      }
    }
    // AU-03: fire any `trigger.type === 'auth'` automations that
    // subscribe to the `signUp` event. The user object Better Auth
    // hands us already has `id`/`email`/`name` so action templates
    // can read `{{trigger.data.user.email}}` without a DB lookup.
    // Fire-and-forget at the hook boundary — the use case absorbs
    // its own errors so a misconfigured automation never blocks
    // sign-up. AWAIT it here (not bare promise) so the response
    // body the spec asserts (`/api/tables/activity-log/records`
    // already populated) doesn't race the automation dispatch.
    await dispatchAuthEvent('signUp', user, hookContext)
  }
