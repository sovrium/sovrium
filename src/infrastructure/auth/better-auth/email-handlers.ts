/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import { MAGIC_LINK_LIFETIME_MINUTES } from '@/domain/models/app/auth/magic-link-lifetime-service'
import { withoutDisplayControls } from '@/domain/models/app/display-name-service'
import {
  buildInvitationDefaultEmail,
  buildInviteLinkReminderEmail,
  buildMagicLinkDefaultEmail,
  withTokenOnce,
} from '../../email/auth-link-emails'
import { sendEmail } from '../../email/email-service'
import { recipientEmailWords } from '../../email/email-words'
import { substituteHtmlVariables, substituteVariables } from '../../email/template-variables'
import {
  accountDeletionEmail,
  passwordResetEmail,
  emailVerificationEmail,
  resolveBrand,
} from '../../email/templates'
import { createEmailHandler, type SendAuthEmail, type WordsFor } from './auth-email-handler-factory'
import { choosePasswordHandler } from './choose-password-email-handler'
import { logMailFailure } from './mail-failure-log'
import { createTwoFactorLockoutHandler } from './two-factor-lockout-email-handler'
import type { Auth, AuthEmailTemplate } from '@/domain/models/app/auth'
import type { Languages } from '@/domain/models/app/languages'

export type { SendAuthEmail }

/**
 * Create password reset email handler with optional custom templates
 */
const createPasswordResetEmailHandler = (
  customTemplate: AuthEmailTemplate | undefined,
  appName: string | undefined,
  send: SendAuthEmail,
  wordsFor: WordsFor
) =>
  createEmailHandler(
    {
      emailType: 'password reset',
      wordsFor,
      buildUrl: withTokenOnce,
      getDefaultTemplate: ({ userName, actionUrl, words }) =>
        passwordResetEmail({ appName, userName, resetUrl: actionUrl, expiresIn: '1 hour', words }),
    },
    customTemplate,
    appName,
    send
  )

/**
 * Create email verification handler with optional custom templates
 */
const createVerificationEmailHandler = (
  customTemplate: AuthEmailTemplate | undefined,
  appName: string | undefined,
  send: SendAuthEmail,
  wordsFor: WordsFor
) =>
  createEmailHandler(
    {
      emailType: 'verification',
      wordsFor,
      buildUrl: withTokenOnce,
      getDefaultTemplate: ({ userName, actionUrl, words }) =>
        emailVerificationEmail({
          appName,
          userName,
          verifyUrl: actionUrl,
          expiresIn: '24 hours',
          words,
        }),
    },
    customTemplate,
    appName,
    send
  )

/**
 * Create magic link email handler with optional custom templates
 */
const createMagicLinkEmailHandler = (
  customTemplate: AuthEmailTemplate | undefined,
  appName: string | undefined,
  send: SendAuthEmail,
  reader: Readonly<{ wordsFor: WordsFor; expiresInMinutes: number }>
) =>
  createEmailHandler(
    {
      emailType: 'magic link',
      wordsFor: reader.wordsFor,
      buildUrl: withTokenOnce,
      getDefaultTemplate: ({ userName, actionUrl, words }) =>
        buildMagicLinkDefaultEmail({
          userName,
          actionUrl,
          appName,
          words,
          expiresInMinutes: reader.expiresInMinutes,
        }),
    },
    customTemplate,
    appName,
    send
  )

/**
 * Create welcome email handler with optional custom template
 *
 * Sends a welcome email after user creation via databaseHooks.
 * Unlike other handlers, this doesn't require a URL/token — it fires
 * after the user record is created in the database.
 */
const createWelcomeEmailHandler = (
  customTemplate?: AuthEmailTemplate,
  appName?: string,
  send: SendAuthEmail = sendEmail
) => {
  return async (user: Readonly<{ email: string; name: string }>) => {
    const context = { name: user.name, email: user.email, appName }

    try {
      if (customTemplate?.subject) {
        await send({
          to: user.email,
          fromName: appName,
          subject: substituteVariables(customTemplate.subject, context),
          html: customTemplate.html
            ? substituteHtmlVariables(customTemplate.html, context)
            : undefined,
          text: customTemplate.text ? substituteVariables(customTemplate.text, context) : undefined,
        })
      }
      // No default welcome email — only sent when explicitly configured
    } catch (error) {
      logMailFailure('welcome email', user.email, error)
    }
  }
}

/**
 * Create email OTP handler with optional custom template
 *
 * Unlike URL-based handlers, OTP handlers receive the OTP code directly
 * from Better Auth's emailOTP plugin. The handler substitutes $otp in
 * the custom template with the actual code.
 */
const createEmailOtpHandler = (
  customTemplate?: AuthEmailTemplate,
  appName?: string,
  send: SendAuthEmail = sendEmail
) => {
  return async ({
    email,
    otp,
  }: Readonly<{
    email: string
    otp: string
    type: string
  }>) => {
    try {
      if (customTemplate?.subject) {
        const context = { email, otp, appName }
        await send({
          to: email,
          fromName: appName,
          subject: substituteVariables(customTemplate.subject, context),
          html: customTemplate.html
            ? substituteHtmlVariables(customTemplate.html, context)
            : undefined,
          text: customTemplate.text ? substituteVariables(customTemplate.text, context) : undefined,
        })
        return
      }
      // Default OTP email
      await send({
        to: email,
        fromName: appName,
        subject: `Your ${resolveBrand(appName)} verification code`,
        html: `<p>Your ${escapeHtmlAttribute(resolveBrand(appName))} verification code is: <strong>${escapeHtmlAttribute(otp)}</strong></p><p>This code will expire in 5 minutes.</p>`,
        text: `Your ${resolveBrand(appName)} verification code is: ${otp}\n\nThis code will expire in 5 minutes.`,
      })
    } catch (error) {
      logMailFailure('OTP email', email, error)
    }
  }
}

/**
 * Create two-factor backup codes email handler with optional custom template
 *
 * Sends backup codes to the user after enabling two-factor authentication.
 * The handler substitutes $codes in the custom template with the actual codes.
 * Called from the after hook when /two-factor/enable succeeds.
 */
const createTwoFactorBackupCodesHandler = (
  customTemplate?: AuthEmailTemplate,
  appName?: string,
  send: SendAuthEmail = sendEmail
) => {
  return async ({
    email,
    name,
    codes,
  }: Readonly<{
    email: string
    name?: string
    codes: readonly string[]
  }>) => {
    try {
      const formattedCodes = codes.join(', ')

      if (customTemplate?.subject) {
        const context = { email, name, codes: formattedCodes, appName }
        await send({
          to: email,
          fromName: appName,
          subject: substituteVariables(customTemplate.subject, context),
          html: customTemplate.html
            ? substituteHtmlVariables(customTemplate.html, context)
            : undefined,
          text: customTemplate.text ? substituteVariables(customTemplate.text, context) : undefined,
        })
        return
      }
      // Default backup codes email
      await send({
        to: email,
        fromName: appName,
        subject: `Your ${resolveBrand(appName)} backup codes`,
        html: `<p>Your ${escapeHtmlAttribute(resolveBrand(appName))} two-factor authentication backup codes:</p><p><strong>${escapeHtmlAttribute(formattedCodes)}</strong></p><p>Save these codes in a safe place. Each code can only be used once.</p>`,
        text: `Your ${resolveBrand(appName)} two-factor authentication backup codes:\n\n${formattedCodes}\n\nSave these codes in a safe place. Each code can only be used once.`,
      })
    } catch (error) {
      logMailFailure('two-factor backup codes email', email, error)
    }
  }
}

/**
 * Create the account deletion email handler with optional custom template.
 *
 * Sends the confirmation link for an immediate account deletion: Better Auth's
 * `sendDeleteAccountVerification` hands over the account and the absolute
 * `/delete-user/callback?token=…` link, which is `$url` in a custom template.
 * With no custom template the default confirmation email is sent. Nothing is
 * mailed once the account is erased: the address is the personal data the
 * erasure removes, and the redirect already confirms it.
 */
const createAccountDeletionHandler = (
  customTemplate?: AuthEmailTemplate,
  appName?: string,
  send: SendAuthEmail = sendEmail
) => {
  const sendDeletion = createEmailHandler(
    {
      emailType: 'account deletion',
      // Better Auth builds the whole link, token and callback URL included.
      buildUrl: (url) => url,
      getDefaultTemplate: ({ userName, actionUrl }) =>
        accountDeletionEmail({ appName, userName, confirmUrl: actionUrl, expiresIn: '24 hours' }),
    },
    customTemplate,
    appName,
    send
  )
  return ({ email, name, url }: Readonly<{ email: string; name?: string; url: string }>) =>
    sendDeletion({ user: { email, name }, url, token: '' })
}

/**
 * Create admin invitation email handler with optional custom template.
 *
 * Unlike the URL-based handlers above, the invitation handler is invoked
 * directly by the Sovrium engine from the
 * `POST /api/auth/admin/invite-user` use-case (it is NOT a Better Auth
 * plugin endpoint), so the signature is bespoke.
 *
 * Supported substitutions: $name (invitee), $email (invitee), $url (the
 * absolute /accept-invitation?token=... link), $inviterName (the admin who
 * issued the invitation), $appName (the app's name).
 *
 * Errors are swallowed and logged: failing to deliver an invitation email
 * must NOT leak through the API response (preserves admin UX) and must NOT
 * roll back the verification token row (the admin can still surface the
 * link manually if SMTP is misconfigured).
 */
const createInvitationEmailHandler = (
  customTemplate: AuthEmailTemplate | undefined,
  appName: string | undefined,
  send: SendAuthEmail,
  wordsFor: WordsFor
) => {
  return async ({
    email,
    name,
    url,
    inviterName,
  }: Readonly<{
    email: string
    name: string
    url: string
    inviterName: string
  }>) => {
    const context = { name, email, url, inviterName, appName }

    try {
      if (customTemplate?.subject) {
        await send({
          to: email,
          fromName: appName,
          subject: substituteVariables(customTemplate.subject, context),
          html: customTemplate.html
            ? substituteHtmlVariables(customTemplate.html, context)
            : undefined,
          text: customTemplate.text ? substituteVariables(customTemplate.text, context) : undefined,
        })
        return
      }

      // Default invitation template
      await send({
        to: email,
        fromName: appName,
        // An invitee has no stored language yet: the app's default decides.
        ...buildInvitationDefaultEmail({ name, url, inviterName, appName, words: wordsFor() }),
      })
    } catch (error) {
      logMailFailure('invitation email', email, error)
    }
  }
}

/**
 * The reminder an address with an account receives when it is asked through
 * an invite link, in the app's default language. A refusal of the transport is
 * logged, never thrown: the asker's answer was given before it.
 */
const createInviteLinkReminderHandler =
  (appName: string | undefined, send: SendAuthEmail, wordsFor: WordsFor) =>
  async ({ email, signInUrl }: Readonly<{ email: string; signInUrl: string }>) => {
    try {
      const words = wordsFor()
      await send({
        to: email,
        fromName: appName,
        ...buildInviteLinkReminderEmail({ signInUrl, appName, words }),
      })
    } catch (error) {
      logMailFailure('invite-link reminder', email, error)
    }
  }

/**
 * Create email handlers from auth configuration. The app's name reaches the
 * sender, the subjects and the bodies without its display controls, so it
 * never reads as something else in a mailbox.
 */
export const createEmailHandlers = (
  authConfig?: Auth,
  shownName?: string,
  send: SendAuthEmail = sendEmail,
  languages?: Languages
) => {
  const appName = shownName === undefined ? undefined : withoutDisplayControls(shownName)
  const templates: NonNullable<Auth['emailTemplates']> = authConfig?.emailTemplates ?? {}
  // The reset, verification, magic-link and invitation defaults speak the reader's language.
  const wordsFor: WordsFor = (stored) => recipientEmailWords(languages, stored)
  const magicLinkReader = { wordsFor, expiresInMinutes: MAGIC_LINK_LIFETIME_MINUTES }

  return {
    passwordReset: createPasswordResetEmailHandler(
      templates.resetPassword,
      appName,
      send,
      wordsFor
    ),
    choosePassword: choosePasswordHandler(templates.choosePassword, appName, send, wordsFor),
    verification: createVerificationEmailHandler(templates.verification, appName, send, wordsFor),
    magicLink: createMagicLinkEmailHandler(templates.magicLink, appName, send, magicLinkReader),
    welcome: createWelcomeEmailHandler(templates.welcome, appName, send),
    emailOtp: createEmailOtpHandler(templates.emailOtp, appName, send),
    twoFactorBackupCodes: createTwoFactorBackupCodesHandler(
      templates.twoFactorBackupCodes,
      appName,
      send
    ),
    accountDeletion: createAccountDeletionHandler(templates.accountDeletion, appName, send),
    invitation: createInvitationEmailHandler(templates.invitation, appName, send, wordsFor),
    inviteLinkReminder: createInviteLinkReminderHandler(appName, send, wordsFor),
    twoFactorLockout: createTwoFactorLockoutHandler(appName, send, wordsFor),
  }
}
