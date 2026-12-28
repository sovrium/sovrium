/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the Better Auth hooks ask of the application, injected by the
 * composition root.
 *
 * Better Auth owns the writes to `user.role`, the ban columns and the account
 * row, so its `before` and `after` hooks are the only points where a last-admin
 * removal can be refused before anything changes, and where an act that stood
 * can be recorded. Those decisions are application use-cases; the hooks are
 * infrastructure. Rather than letting the hooks import the use-cases upward,
 * the server builds this record once per auth instance
 * (`infrastructure/server/auth-hook-policies.ts`) and hands it to
 * `createAuthInstance`, which threads it to every hook that needs it.
 *
 * Promise-shaped because every caller is a plain `async` callback inside the
 * auth library's own lifecycle. Each method keeps the failure contract the
 * hook relied on when it ran the use-case itself: the reads and records
 * resolve (`undefined` when unreadable), the role write REJECTS (a demotion
 * that left no admin and could not be put back must fail the request), and the
 * auth-event dispatch never rejects.
 */

import type { AccountRemovalRefusal } from '@/application/ports/contracts/account-removal-refusal'
import type { ElsewhereStepOutcome } from '@/application/ports/services/retention-sweeps'
import type { ApiKeyScopeAnswer } from '@/domain/models/api/auth/api-keys'
import type { OrganizationMembership } from '@/domain/models/api/auth/organizations'
import type { App } from '@/domain/models/app'
import type { OrganizationsAppLike } from '@/domain/models/app/auth/organizations-service'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles'

/** The auth lifecycle events an `auth` automation trigger subscribes to. */
export type AuthTriggerEvent =
  'signUp' | 'signIn' | 'signOut' | 'passwordReset' | 'emailVerified' | 'invitationAccepted'

/** A role change that stood, as the `after` hook hands it to the audit trail. */
export type RoleChangeRecord = {
  readonly actorId: string
  readonly userId: string
  readonly previousRole: string | null
  readonly role: string
}

/** The start or stop of an impersonation, attributed to the admin. */
export type ImpersonationRecord = {
  readonly phase: 'started' | 'stopped'
  readonly adminId: string
  readonly userId: string
}

/** A ban that stood, as the `after` hook hands it to the audit trail. */
export type BanRecord = {
  readonly adminId: string
  readonly userId: string
  /** ISO timestamp the ban ends, or `null` for a ban without an end. */
  readonly expiresAt: string | null
}

/** A lifted ban or an admin-set password, attributed to the admin. */
export type AccountActRecord = {
  readonly adminId: string
  readonly userId: string
}

/**
 * Which act ended a person's connections to OAuth clients, as the audit trail
 * names it (`ai_client.disconnected`'s `metadata.cause`).
 */
export type OAuthEndingCause =
  | 'disconnected'
  | 'operator'
  | 'ban'
  | 'unban'
  | 'password_reset'
  | 'password_change'
  | 'password_set'
  | 'two_factor_enabled'
  | 'invitation_revoked'
  | 'invitation_declined'

/** An act that ends every connection an account holds, and who did it. */
export type OAuthConnectionEnding = {
  readonly userId: string
  readonly cause: OAuthEndingCause
  /** The account that did the act; absent when none is known, recorded as the system's act. */
  readonly actorId: string | undefined
}

/** One auth event, as the hooks that observed it hand it to the app's automations. */
export interface AuthEventDispatch {
  readonly app: App
  readonly event: AuthTriggerEvent
  readonly user: Readonly<Record<string, unknown>>
  readonly userId?: string
  readonly data?: Readonly<Record<string, unknown>>
}

/**
 * The scope an API key is minted with, its organisation written out, or why the
 * limits asked for are refused: a table or an automation the app lacks, a
 * record its owner cannot read, an organisation she is not in, or an
 * organisation named in an app that serves none.
 */
export type KeyLimitsJudgement =
  | { readonly ok: true; readonly scope: ApiKeyScopeAnswer }
  | {
      readonly ok: false
      readonly reason:
        'unknown-name' | 'unreadable-record' | 'unknown-organization' | 'no-organizations'
    }

/** A sign-in from a program judged as its approval: a key's judgement, or an organisation left to choose. */
export type ProgramApprovalJudgement =
  KeyLimitsJudgement | { readonly ok: false; readonly reason: 'unnamed-organization' }

export interface AuthHookPolicies {
  /** How many non-banned accounts hold an admin-capable role; `undefined` when unreadable. */
  readonly countActiveAdmins: (adminRoles: readonly string[]) => Promise<number | undefined>
  /** The role an account holds now; `undefined` when unreadable or absent. */
  readonly readUserRole: (userId: string) => Promise<string | undefined>
  /** Write a role onto an account. REJECTS when it cannot. */
  readonly writeUserRole: (userId: string, role: string) => Promise<void>
  readonly recordRoleChange: (input: RoleChangeRecord) => Promise<void>
  readonly recordImpersonation: (input: ImpersonationRecord) => Promise<void>
  /** Whether the account is banned now; `undefined` when absent. REJECTS when unreadable. */
  readonly isUserBanned: (userId: string) => Promise<boolean | undefined>
  readonly recordBan: (input: BanRecord) => Promise<void>
  readonly recordUnban: (input: AccountActRecord) => Promise<void>
  readonly recordPasswordSet: (input: AccountActRecord) => Promise<void>
  /** Record that a sign-in ended `ended` other sessions of the account. Never rejects. */
  readonly recordSessionsReplaced: (input: {
    readonly userId: string
    readonly ended: number
  }) => Promise<void>
  /** The refusal when removing `userId` would leave no admin, or an open organisation no owner. */
  readonly refuseAccountRemoval: (
    userId: string,
    app: AdminRoleResolvable & OrganizationsAppLike
  ) => Promise<AccountRemovalRefusal | undefined>
  /**
   * Erase the account's rows in the app's outside tables, before an erasure at
   * once erases the account: the last-admin rail is asked first, so a refused
   * erasure touches none. `undefined` when the app's outside tables hold no
   * person's rows. An outside database that failed is a `deferred` outcome; it
   * rejects when the app's own database could not be read, before any of those
   * rows was touched.
   */
  readonly eraseRowsElsewhere: (
    userId: string,
    app: Pick<App, 'auth' | 'tables'>
  ) => Promise<ElsewhereStepOutcome | undefined>
  readonly recordAccountDeletionRequest: (userId: string) => Promise<void>
  /** Record a guest account kept by a sign-up from its guest session. */
  readonly recordGuestAccountUpgrade: (userId: string) => Promise<void>
  /**
   * Record a number confirmed on an account by its signed-in owner, `replaced`
   * when it took the place of a confirmed number; never a number.
   */
  readonly recordPhoneNumberConfirmed: (userId: string, replaced: boolean) => Promise<void>
  /**
   * End every connection the account holds to an OAuth client: its consents
   * removed, its refresh tokens and stored access tokens deleted, each ended
   * connection put on the audit trail with the ending's cause and actor. Run
   * when an administrator bans the account and when its password is reset or
   * set by an administrator. REJECTS when it cannot end them, so a failure is
   * never a silent connection left standing; a failed audit write never rejects.
   */
  readonly endOAuthConnections: (ending: OAuthConnectionEnding) => Promise<void>
  /**
   * Record a person's answer on the consent screen to the client `clientId`:
   * allowed or refused. Never rejects.
   */
  readonly recordOAuthConsentAnswer: (input: {
    readonly userId: string
    readonly clientId: string
    readonly allowed: boolean
  }) => Promise<void>
  /**
   * Record a refresh token of the account's connection to `clientId` that the
   * token endpoint refused and removed because the connection had ended.
   * Never rejects.
   */
  readonly recordOAuthRefreshRefused: (input: {
    readonly userId: string
    readonly clientId: string
  }) => Promise<void>
  /** Judge the limits of an API key its owner asks for. REJECTS when they cannot be read. */
  readonly judgeKeyLimits: (input: {
    readonly ownerId: string
    /** The organisation she works in now, taken when the scope names none. */
    readonly activeOrganizationId: string | null | undefined
    readonly scope: ApiKeyScopeAnswer
  }) => Promise<KeyLimitsJudgement>
  /**
   * Whether an API key limited to an organisation or to some records still
   * stands: its owner belongs to the one, and one of the others exists. Asked
   * of no key without either limit. REJECTS when it cannot be read.
   */
  readonly keyLimitsStand: (input: {
    readonly ownerId: string
    readonly scope: ApiKeyScopeAnswer
  }) => Promise<boolean>
  /**
   * The organisations a person may approve a sign-in for, with her role in
   * each; `undefined` in an app serving none. REJECTS when unreadable.
   */
  readonly approvableOrganizations: (
    userId: string
  ) => Promise<readonly OrganizationMembership[] | undefined>
  /** Judge a person's approval of a sign-in from a program. REJECTS when it cannot be read. */
  readonly judgeProgramApproval: (input: {
    readonly userId: string
    readonly organization: string | undefined
    /** The limits the program asked for; `undefined` when it asked for none. */
    readonly scope: ApiKeyScopeAnswer | undefined
  }) => Promise<ProgramApprovalJudgement>
  /** Start the app's `auth` automations for an event. Never rejects. */
  readonly dispatchAuthEvent: (input: AuthEventDispatch) => Promise<void>
}
