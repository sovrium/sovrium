/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import authAllowedEmailDomainsBody from '@/domain/models/app/auth/auth-allowed-email-domains.docs.md' with { type: 'file' }
import authEmailCodesBody from '@/domain/models/app/auth/auth-email-codes.docs.md' with { type: 'file' }
import authEmailTemplateVariablesBody from '@/domain/models/app/auth/auth-email-template-variables.docs.md' with { type: 'file' }
import authGuestSignInBody from '@/domain/models/app/auth/auth-guest-sign-in.docs.md' with { type: 'file' }
import authPasswordResetBody from '@/domain/models/app/auth/auth-password-reset.docs.md' with { type: 'file' }
import authSignUpFormBody from '@/domain/models/app/auth/auth-sign-up-form.docs.md' with { type: 'file' }
import authTwoFactorLockoutBody from '@/domain/models/app/auth/auth-two-factor-lockout.docs.md' with { type: 'file' }
import authTwoFactorRequiredBody from '@/domain/models/app/auth/auth-two-factor-required.docs.md' with { type: 'file' }
import authWalletSignInBody from '@/domain/models/app/auth/auth-wallet-sign-in.docs.md' with { type: 'file' }
import {
  AnonymousStrategySchema,
  WalletStrategySchema,
} from '@/domain/models/app/auth/strategies/strategy'
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Authentication articles split from the sign-in method pages: guests, resets, codes, wallets, sign-up, domains, email variables and two-step. */
export const signInArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'auth-guest-sign-in',
    title: 'Guest Sign-in',
    description:
      'Let a visitor start at once as a guest, keep her work when she signs up, and have unused guest accounts deleted.',
    keywords: ['sovrium', 'guest', 'anonymous sign-in', 'try without account', 'deleteAfter'],
    order: 7011,
    sidebarLabel: 'Guest Sign-in',
    body: authGuestSignInBody,
    documents: [AnonymousStrategySchema],
    stories: ['US-AUTH-ANONYMOUS-SIGN-IN'],
  }),
  defineArticle({
    slug: 'auth-password-reset',
    title: 'Password Reset & Breached Passwords',
    description:
      'The forgot-password link and the page that sets a new password, and refusing passwords exposed in breaches.',
    keywords: [
      'sovrium',
      'forgot password',
      'password reset',
      'setNewPassword',
      'rejectBreachedPasswords',
      'PASSWORD_BREACHED',
    ],
    order: 7013,
    sidebarLabel: 'Password Reset',
    body: authPasswordResetBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'auth-email-codes',
    title: 'Email Sign-in Codes',
    description:
      'Sign someone in with a numeric code mailed to them, turned on by its email template, and the limits on mails and codes.',
    keywords: [
      'sovrium',
      'email code',
      'one-time code',
      'emailOtp',
      'OTP',
      'TOO_MANY_CODE_ATTEMPTS',
    ],
    order: 7014.5,
    sidebarLabel: 'Email Codes',
    body: authEmailCodesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'auth-wallet-sign-in',
    title: 'Wallet Sign-in',
    description:
      'Sign people in with a signature from their Ethereum or Solana wallet, checked by the server, without an email address.',
    keywords: ['sovrium', 'wallet', 'Ethereum', 'Solana', 'EIP-4361', 'sign-in with ethereum'],
    order: 7015.5,
    sidebarLabel: 'Wallet',
    body: authWalletSignInBody,
    documents: [WalletStrategySchema],
    stories: ['US-AUTH-WALLET-SIGN-IN'],
  }),
  defineArticle({
    slug: 'auth-sign-up-form',
    title: 'Sign-up Form',
    description:
      'The form that creates an account: asking for a name, a sign-up link shown only while sign-up is open, and what it says when it refuses.',
    keywords: ['sovrium', 'sign-up form', 'register page', 'full name', 'auth.signUp'],
    order: 7018.2,
    sidebarLabel: 'Sign-up Form',
    body: authSignUpFormBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'auth-allowed-email-domains',
    title: 'Allowed Email Domains',
    description:
      'Keep every account of the app to the email domains you list, whatever allowSignUp says, administrators included.',
    keywords: ['sovrium', 'allowedEmailDomains', 'company email only', 'restrict domains', 'xn--'],
    order: 7018.7,
    sidebarLabel: 'Allowed Domains',
    body: authAllowedEmailDomainsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'auth-email-template-variables',
    title: 'Email Template Variables',
    description:
      "The $ references an authentication email's subject and body may carry, and what each becomes.",
    keywords: ['sovrium', 'email variables', '$url', '$name', '$otp', '$codes', '$inviterName'],
    order: 7019.5,
    sidebarLabel: 'Email Variables',
    body: authEmailTemplateVariablesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'auth-two-factor-required',
    title: 'Required Two-Step Verification',
    description:
      'Make a second factor compulsory for everyone or for some roles, and let people receive their second-step code by text.',
    keywords: ['sovrium', 'require 2FA', 'enrolPage', 'TWO_FACTOR_REQUIRED', 'SMS second factor'],
    order: 7020.5,
    sidebarLabel: 'Required Two-Step',
    body: authTwoFactorRequiredBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'auth-two-factor-lockout',
    title: 'Two-Step Status & Lockout',
    description:
      'A security card that shows whether two-step verification is on, and what happens when codes keep failing.',
    keywords: [
      'sovrium',
      'twoFactorEnabled',
      'disableTwoFactor',
      'ACCOUNT_TEMPORARILY_LOCKED',
      'two-factor unlock',
    ],
    order: 7021.5,
    sidebarLabel: 'Two-Step Lockout',
    body: authTwoFactorLockoutBody,
    documents: [],
    stories: [],
  }),
]
