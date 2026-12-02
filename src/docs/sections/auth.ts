/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  AuthEmailTemplateSchema,
  AuthEmailTemplatesSchema,
  AuthSchema,
  AuthStrategySchema,
  EmailAndPasswordStrategySchema,
  MagicLinkStrategySchema,
  OAuthStrategySchema,
  TwoFactorConfigSchema,
} from '@/domain/models/app/auth'
import authEmailDomainsBody from '@/domain/models/app/auth/auth-email-domains.docs.md' with { type: 'file' }
import authEmailPasswordBody from '@/domain/models/app/auth/auth-email-password.docs.md' with { type: 'file' }
import authEmailTemplatesBody from '@/domain/models/app/auth/auth-email-templates.docs.md' with { type: 'file' }
import authOverviewBody from '@/domain/models/app/auth/auth-overview.docs.md' with { type: 'file' }
import authPasswordlessBody from '@/domain/models/app/auth/auth-passwordless.docs.md' with { type: 'file' }
import authPhoneWalletBody from '@/domain/models/app/auth/auth-phone-wallet.docs.md' with { type: 'file' }
import authRegistrationBody from '@/domain/models/app/auth/auth-registration.docs.md' with { type: 'file' }
import authSocialOauthBody from '@/domain/models/app/auth/auth-social-oauth.docs.md' with { type: 'file' }
import authStrategiesBody from '@/domain/models/app/auth/auth-strategies.docs.md' with { type: 'file' }
import authTwoFactorPagesBody from '@/domain/models/app/auth/auth-two-factor-pages.docs.md' with { type: 'file' }
import authTwoFactorBody from '@/domain/models/app/auth/auth-two-factor.docs.md' with { type: 'file' }
import {
  AnonymousStrategySchema,
  PhoneStrategySchema,
  WalletStrategySchema,
} from '@/domain/models/app/auth/strategies/strategy'
import { enterpriseArticles } from './auth-enterprise'
import { defineArticle, defineSection } from './define'

export const auth = defineSection({
  slug: 'auth',
  title: 'Authentication',
  order: 7000,
  tab: 'auth',
  articles: [
    defineArticle({
      slug: 'auth-overview',
      title: 'Authentication Overview',
      description:
        'Enable built-in authentication, understand the auth config block, and learn the default roles that ship with every Sovrium app.',
      keywords: [
        'sovrium',
        'authentication',
        'auth config',
        'enable auth',
        'Better Auth',
        'default roles',
        'admin member viewer',
        'AUTH_SECRET',
        'BASE_URL',
      ],
      order: 7000,
      sidebarLabel: 'Overview',
      body: authOverviewBody,
      documents: [AuthSchema],
      stories: ['US-AUTH-ROLE-LANDING-ON-SUCCESS', 'US-AUTH-LOGIN-PAGE'],
    }),
    defineArticle({
      slug: 'auth-strategies',
      title: 'Strategies Overview',
      description:
        'The auth.strategies array: the sign-in types, how to pick between them, guest sign-in, and the rules validation enforces.',
      keywords: [
        'sovrium',
        'auth strategies',
        'strategies array',
        'emailAndPassword',
        'magicLink',
        'oauth',
        'discriminated union',
        'duplicate types',
        'choosing a strategy',
      ],
      order: 7010,
      sidebarLabel: 'Strategies Overview',
      body: authStrategiesBody,
      documents: [AuthStrategySchema, AnonymousStrategySchema],
      stories: [
        'US-AUTH-AUTH-STRATEGIES',
        'US-AUTH-SECURITY-ENFORCEMENT',
        'US-AUTH-ANONYMOUS-SIGN-IN',
      ],
    }),
    defineArticle({
      slug: 'auth-email-password',
      title: 'Email & Password',
      description:
        'The emailAndPassword strategy — password length, email verification, automatic sign-in after sign-up, and refusing passwords found in a breach list.',
      keywords: [
        'sovrium',
        'emailAndPassword',
        'minPasswordLength',
        'requireEmailVerification',
        'autoSignIn',
        'password policy',
        'email verification',
        'rejectBreachedPasswords',
        'breached passwords',
      ],
      order: 7012,
      sidebarLabel: 'Email & Password',
      body: authEmailPasswordBody,
      documents: [EmailAndPasswordStrategySchema],
      stories: [
        'US-AUTH-EMAIL-PASSWORD-AUTH-CREDENTIALS-IDENTITY-LIFECYCLE',
        'US-AUTH-EMAIL-PASSWORD-AUTH-EMAIL-VERIFICATION-LIFECYCLE',
        'US-AUTH-PASSWORD-RECOVERY',
      ],
    }),
    defineArticle({
      slug: 'auth-passwordless',
      title: 'Magic Link & Email OTP',
      description:
        'The two passwordless flows — the magicLink strategy with its expiry, and email-OTP, which is enabled by defining a template rather than by a strategy entry.',
      keywords: [
        'sovrium',
        'magic link',
        'magicLink',
        'link lifetime',
        'email OTP',
        'emailOtp',
        'passwordless',
        'one-time code',
        'SMTP required',
      ],
      order: 7014,
      sidebarLabel: 'Magic Link & OTP',
      body: authPasswordlessBody,
      documents: [MagicLinkStrategySchema],
      stories: ['US-AUTH-MAGIC-LINK-AUTH'],
    }),
    defineArticle({
      slug: 'auth-phone-wallet',
      title: 'Phone & Wallet Sign-in',
      description:
        'Sign people in with a code texted to their phone, or with a signature from their Ethereum or Solana wallet, without an email address.',
      keywords: [
        'sovrium',
        'phone sign-in',
        'SMS code',
        'SMS_GATEWAY_URL',
        'SMS_ALLOWED_COUNTRY_CODES',
        'wallet sign-in',
        'Sign-In With Ethereum',
        'Sign-In With Solana',
        'EIP-4361',
      ],
      order: 7015,
      sidebarLabel: 'Phone & Wallet',
      body: authPhoneWalletBody,
      documents: [PhoneStrategySchema, WalletStrategySchema],
      stories: ['US-AUTH-PHONE-SIGN-IN', 'US-AUTH-WALLET-SIGN-IN'],
    }),
    defineArticle({
      slug: 'auth-social-oauth',
      title: 'Social & OAuth Providers',
      description:
        'The oauth strategy — nineteen social sign-in providers, what each says about an address, where their credentials live, and how callbacks are derived.',
      keywords: [
        'sovrium',
        'oauth strategy',
        'social login',
        'google',
        'github',
        'microsoft',
        'slack',
        'gitlab',
        'apple',
        'discord',
        'linkedin',
        'CLIENT_ID',
        'CLIENT_SECRET',
        'callback URL',
        'BASE_URL',
      ],
      order: 7016,
      sidebarLabel: 'Social & OAuth',
      body: authSocialOauthBody,
      documents: [OAuthStrategySchema],
      stories: [],
    }),
    defineArticle({
      slug: 'auth-registration',
      title: 'Registration Control',
      description:
        'Decide who may create an account: allowSignUp for public self-registration, the open sign-up warning, and invitations when it is closed.',
      keywords: [
        'sovrium',
        'allowSignUp',
        'self-registration',
        'disable signup',
        'invitation gating',
        'invitationTokenExpiry',
        'admin create-user',
        'closed registration',
        'open sign-up warning',
      ],
      order: 7018,
      sidebarLabel: 'Registration Control',
      body: authRegistrationBody,
      documents: [],
      stories: ['US-AUTH-REGISTRATION-CONTROL'],
    }),
    defineArticle({
      slug: 'auth-email-domains',
      title: 'Email Domains',
      description:
        'Let the people of your email domains join on their own, and keep every account of the app to the domains you list.',
      keywords: [
        'sovrium',
        'auth.domains',
        'claimed email domain',
        'domain capture',
        'allowedEmailDomains',
        'email domain restriction',
        'choosePassword',
      ],
      order: 7018.5,
      sidebarLabel: 'Email Domains',
      body: authEmailDomainsBody,
      documents: [],
      stories: ['US-AUTH-ORGANIZATION-DOMAINS'],
    }),
    defineArticle({
      slug: 'auth-email-templates',
      title: 'Email Templates',
      description:
        'Customize the subject and body of every authentication email — the eight templates, their $variable substitutions, and the one whose presence enables a flow.',
      keywords: [
        'sovrium',
        'emailTemplates',
        'verification',
        'resetPassword',
        'magicLink',
        'emailOtp',
        'invitation',
        'welcome',
        'accountDeletion',
        'twoFactorBackupCodes',
        'variable substitution',
      ],
      order: 7019,
      sidebarLabel: 'Email Templates',
      body: authEmailTemplatesBody,
      documents: [AuthEmailTemplatesSchema, AuthEmailTemplateSchema],
      stories: ['US-AUTH-EMAIL-TEMPLATES'],
    }),
    defineArticle({
      slug: 'auth-two-factor',
      title: 'Two-Factor Authentication',
      description:
        'Enable TOTP-based two-factor authentication with authenticator apps, configure the issuer and code format, and generate backup codes.',
      keywords: [
        'sovrium',
        'two-factor',
        '2FA',
        'TOTP',
        'authenticator app',
        'backup codes',
        'issuer',
        'digits',
        'period',
        'MFA',
      ],
      order: 7020,
      sidebarLabel: 'Two-Factor',
      body: authTwoFactorBody,
      documents: [TwoFactorConfigSchema],
      stories: ['US-AUTH-TWO-FACTOR-AUTH'],
    }),
    defineArticle({
      slug: 'auth-two-factor-pages',
      title: 'Two-Step Sign-in Pages',
      description:
        'The pages around two-step verification: the code step after the password, a security card that shows whether it is on, and what happens when codes keep failing.',
      keywords: [
        'sovrium',
        'two-step sign-in',
        'verifyTwoFactor',
        'onTwoFactor',
        'twoFactorEnabled',
        'backup code',
        'ACCOUNT_TEMPORARILY_LOCKED',
        'two-factor unlock',
      ],
      order: 7021,
      sidebarLabel: 'Two-Step Pages',
      body: authTwoFactorPagesBody,
      documents: [],
      stories: [],
    }),
    ...enterpriseArticles,
  ],
})
