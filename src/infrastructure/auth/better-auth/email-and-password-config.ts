/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { hasStrategy } from '@/domain/models/app/auth'
import { resolvePasswordPolicy } from '@/domain/models/app/auth/password-policy'
import {
  isSignUpOpen,
  resolveRequireEmailVerification,
} from '@/domain/models/app/auth/sign-up-service'
import { passwordResetDispatcher } from './auth-event-hooks'
import { revokingApiKeysOnReset } from './credential-lifecycle-hooks'
import { endingOAuthConnectionsOnReset } from './oauth-connection-hooks'
import type { AuthHookContext } from './auth-database-hooks'
import type { changeEmailMailers } from './change-email-email-handler'
import type { createEmailHandlers } from './email-handlers'
import type { Auth } from '@/domain/models/app/auth'

/** Mails the owner of an address someone signed up with while it already has an account. */
export type ExistingSignUpNotice = (account: {
  readonly user: Readonly<Record<string, unknown>>
}) => Promise<void>

/**
 * Build email and password configuration from auth config
 */
export function buildEmailAndPasswordConfig(
  authConfig: Auth | undefined,
  handlers: Readonly<ReturnType<typeof createEmailHandlers>>,
  hookContext?: AuthHookContext,
  extras: {
    /** Revokes the account's API keys on a reset. */
    readonly revoke?: (userId: string) => Promise<unknown>
    /** Mails the owner of an address someone signed up with. */
    readonly existingSignUp?: ExistingSignUpNotice
  } = {}
) {
  // On by default beside a federated provider, which links accounts by address.
  const requireEmailVerification = resolveRequireEmailVerification(authConfig)
  const policy = resolvePasswordPolicy(authConfig)

  return {
    enabled: hasStrategy(authConfig, 'emailAndPassword'),
    requireEmailVerification,
    sendResetPassword: handlers.passwordReset,
    // A reset ends every session the account held, so one opened with a
    // leaked password does not outlive the reset meant to shut it out.
    revokeSessionsOnPasswordReset: true,
    minPasswordLength: policy.minLength,
    maxPasswordLength: policy.maxLength,
    disableSignUp: !isSignUpOpen(authConfig),
    // Where addresses are verified, a sign-up with a registered address is
    // answered as a new one is, and its owner is mailed that someone tried.
    // Without verification the sign-up says the address is taken (422).
    ...(requireEmailVerification && extras.existingSignUp !== undefined
      ? { onExistingUserSignUp: extras.existingSignUp }
      : {}),
    // Ends the account's OAuth client connections and API keys, then fires the
    // `passwordReset` automations, once a reset has stood.
    onPasswordReset: revokingApiKeysOnReset(
      extras.revoke,
      endingOAuthConnectionsOnReset(hookContext?.policies, passwordResetDispatcher(hookContext))
    ),
  }
}

/** Better Auth's `emailVerification` block: when a link is mailed, and through what. */
export const emailVerificationConfig = (
  { requireEmailVerification }: ReturnType<typeof buildEmailAndPasswordConfig>,
  { verification }: ReturnType<typeof changeEmailMailers>
) => ({
  sendOnSignUp: requireEmailVerification,
  autoSignInAfterVerification: true,
  sendVerificationEmail: verification,
})
