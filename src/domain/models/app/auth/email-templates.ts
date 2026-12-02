/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Auth Email Template Schema
 *
 * Configuration for a single authentication email template.
 * Templates support variable substitution using $variable syntax.
 *
 * Available variables depend on the email type:
 * - $url: Link URL (verification, password reset, magic link, invitation accept link)
 * - $name: User's name (recipient — the invited person, the verified user, etc.)
 * - $email: User's email address (recipient)
 * - $otp: OTP code (for email-otp)
 * - $codes: Backup codes, comma-separated (for two-factor backup codes)
 * - $organizationName: Organization name (for invitations)
 * - $inviterName: Name of the admin who sent the invitation (admin invitations only)
 * - $appName: The app's `name` (every email type)
 *
 * @example
 * ```typescript
 * {
 *   subject: 'Reset your password',
 *   text: 'Click the link to reset your password: $url'
 * }
 * ```
 */
export const AuthEmailTemplateSchema = Schema.Struct({
  /** Email subject line (can include $variables) */
  subject: Schema.String.pipe(
    Schema.annotate({ description: 'Email subject line with optional $variable substitution' })
  ),
  /** Plain text email body (can include $variables) */
  text: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description: 'Plain text email body with optional $variable substitution',
      })
    )
  ),
  /** HTML email body (can include $variables) */
  html: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({ description: 'HTML email body with optional $variable substitution' })
    )
  ),
}).pipe(
  Schema.annotate({
    title: 'Auth Email Template',
    description:
      'Email template configuration with subject and body content. $variables are substituted where the email type provides them: $name, $email, $url, $otp, $codes, $organizationName, $inviterName, and $appName (the app name, in every email).',
    examples: [
      { subject: 'Verify your email', text: 'Click here to verify: $url' },
      {
        subject: 'Reset your password',
        text: 'Click the link to reset your password: $url',
        html: '<p>Click <a href="$url">here</a> to reset your password.</p>',
      },
    ],
  })
)

export type AuthEmailTemplate = Schema.Schema.Type<typeof AuthEmailTemplateSchema>

/**
 * Auth Email Templates Schema
 *
 * All available email templates for authentication flows.
 * Each template is optional - Better Auth provides sensible defaults.
 *
 * @example
 * ```typescript
 * {
 *   verification: {
 *     subject: 'Verify your email for MyApp',
 *     text: 'Hi $name, click here to verify your email: $url'
 *   },
 *   resetPassword: {
 *     subject: 'Reset your password',
 *     text: 'Click the link to reset your password: $url'
 *   }
 * }
 * ```
 */
export const AuthEmailTemplatesSchema = Schema.Struct({
  /** Email verification after signup */
  verification: Schema.optional(AuthEmailTemplateSchema),
  /** Password reset email */
  resetPassword: Schema.optional(AuthEmailTemplateSchema),
  /**
   * The email a sign-up of a claimed domain (`auth.domains`) receives: a link
   * to choose the password of an account that has none yet ($url, $name,
   * $email, $appName). Separate from `resetPassword`, whose words speak of a
   * password the reader already had.
   */
  choosePassword: Schema.optional(AuthEmailTemplateSchema),
  /** Magic link login email */
  magicLink: Schema.optional(AuthEmailTemplateSchema),
  /** Email OTP code email */
  emailOtp: Schema.optional(AuthEmailTemplateSchema),
  /** Two-factor authentication backup codes email */
  twoFactorBackupCodes: Schema.optional(AuthEmailTemplateSchema),
  /** Welcome email after verification */
  welcome: Schema.optional(AuthEmailTemplateSchema),
  /** Confirmation-link email for an immediate account deletion ($url, $name, $email, $appName) */
  accountDeletion: Schema.optional(AuthEmailTemplateSchema),
  /**
   * Admin-issued invitation email (passwordless onboarding)
   *
   * Sent by `POST /api/auth/admin/invite-user`. Supports $name (invitee),
   * $email (invitee), $url (accept-invitation URL with single-use token),
   * and $inviterName (the admin who issued the invitation).
   *
   * If omitted, Sovrium falls back to a sensible default template.
   */
  invitation: Schema.optional(AuthEmailTemplateSchema),
}).pipe(
  Schema.annotate({
    title: 'Auth Email Templates',
    description: 'Templates for all authentication-related emails',
    examples: [
      {
        verification: { subject: 'Verify your email', text: 'Click to verify: $url' },
        resetPassword: { subject: 'Reset your password', text: 'Reset link: $url' },
      },
    ],
  })
)

/** @public */
export type AuthEmailTemplates = Schema.Schema.Type<typeof AuthEmailTemplatesSchema>
