/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { emailOTP } from 'better-auth/plugins'
import { emailDomainAllowed } from '@/domain/models/app/auth/allowed-email-domains-service'
import { isSignUpOpen } from '@/domain/models/app/auth/sign-up-service'
import type { Auth } from '@/domain/models/app/auth'

/**
 * Build email OTP plugin if emailOtp email template is configured
 *
 * The email OTP plugin is enabled when `auth.emailTemplates.emailOtp` is present,
 * allowing users to receive one-time codes via email for verification flows.
 * Sign-up is closed unless `auth.allowSignUp: true`: while closed, an unknown
 * address gets no code.
 */
export const buildEmailOtpPlugin = (
  sendVerificationOTP: (data: {
    readonly email: string
    readonly otp: string
    readonly type: string
  }) => Promise<void>,
  authConfig?: Auth
) => {
  return authConfig?.emailTemplates?.emailOtp
    ? [
        emailOTP({
          // An address outside `allowedEmailDomains` is sent no code, of any kind.
          sendVerificationOTP: async ({ email, otp, type }) =>
            emailDomainAllowed(authConfig, email)
              ? sendVerificationOTP({ email, otp, type })
              : undefined,
          // Sign-up closed (the default, or `false`): a sign-in code is never
          // sent to, and never creates, an address with no account.
          disableSignUp: !isSignUpOpen(authConfig),
          // The database keeps a hash of the code, never the code.
          storeOTP: 'hashed',
        }),
      ]
    : []
}
