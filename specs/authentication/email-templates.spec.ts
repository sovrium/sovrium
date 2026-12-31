/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
  startCliWithConfigFile,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for Email Templates
 *
 * Source: docs/user-stories/as-developer/authentication/email-templates.md
 *
 * Validates that auth email templates can be customized in the app schema
 * with subject/body and variable substitution ($url, $otp, $email, etc.).
 */

// ── The default emails speak the reader's language ─────────────
//
// With no `emailTemplates` entry, the reset, verification, magic-link and invitation emails read
// the recipient's stored language, else the app's default language, else English, and declare it on
// their `<html lang>`. An app that declares no languages sends English emails.

/** A French-first app that also speaks English, sending the DEFAULT reset email. */
const frenchFirstApp = {
  name: 'atelier-lumen',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'fr',
    supported: [
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
    ],
  },
}

test.describe('US-AUTH-EMAIL-TEMPLATES: Email Templates', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTH-EMAIL-001: Welcome email template can be customized with subject and body',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: Auth config with custom welcome email template
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          emailTemplates: {
            welcome: {
              subject: 'Welcome to TestApp',
              html: '<h1>Welcome, $name!</h1><p>Your account has been created.</p>',
            },
          },
        },
      })

      const userEmail = mailpit.email('welcome-test')

      // WHEN: A new user signs up
      await signUp({ email: userEmail, password: 'SecurePass123!', name: 'Alice Johnson' })

      // THEN: Welcome email is sent with custom subject and body containing the user's name
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === userEmail && e.Subject === 'Welcome to TestApp'
      )
      expect(email).toBeDefined()
      expect(email.HTML).toContain('Welcome, Alice Johnson!')
    }
  )

  test(
    'APP-AUTH-EMAIL-002: Verification email template supports $url variable',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, page, mailpit }) => {
      // GIVEN: Auth config with custom verification email template
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword', requireEmailVerification: true }],
          emailTemplates: {
            verification: {
              subject: 'Verify your email',
              html: '<p>Click <a href="$url">here</a> to verify your email address.</p>',
            },
          },
        },
      })

      const userEmail = mailpit.email('verify-test')

      // WHEN: A new user signs up requiring email verification
      await page.request.post('/api/auth/sign-up/email', {
        data: { name: 'Bob Smith', email: userEmail, password: 'SecurePass123!' },
      })

      // THEN: Verification email contains a clickable URL via $url substitution
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === userEmail && e.Subject === 'Verify your email'
      )
      expect(email).toBeDefined()
      expect(email.HTML).toContain('href=')
      expect(email.HTML).not.toContain('$url')
    }
  )

  test(
    'APP-AUTH-EMAIL-003: Password reset template supports $url variable',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, signUp, mailpit }) => {
      // GIVEN: Auth config with custom password reset email template
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          emailTemplates: {
            resetPassword: {
              subject: 'Reset your password',
              html: '<p>Click <a href="$url">here</a> to reset your password.</p>',
            },
          },
        },
      })

      const userEmail = mailpit.email('reset-test')
      await signUp({ email: userEmail, password: 'SecurePass123!', name: 'Charlie Brown' })

      // WHEN: User requests a password reset
      await request.post('/api/auth/request-password-reset', {
        data: { email: userEmail, redirectTo: '/reset-password' },
      })

      // THEN: Reset email is sent with substituted $url
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === userEmail && e.Subject === 'Reset your password'
      )
      expect(email).toBeDefined()
      expect(email.HTML).toContain('href=')
      expect(email.HTML).not.toContain('$url')
    }
  )

  test(
    'APP-AUTH-EMAIL-004: Magic link template supports $url variable',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, signUp, mailpit }) => {
      // GIVEN: Auth config with magic link strategy and custom template
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }],
          emailTemplates: {
            magicLink: {
              subject: 'Your login link',
              html: '<p>Click <a href="$url">here</a> to sign in instantly.</p>',
            },
          },
        },
      })

      const userEmail = mailpit.email('magic-test')
      await signUp({ email: userEmail, password: 'SecurePass123!', name: 'Diana Prince' })

      // WHEN: User requests a magic link sign-in
      await request.post('/api/auth/sign-in/magic-link', {
        data: { email: userEmail },
      })

      // THEN: Magic link email contains a clickable URL
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === userEmail && e.Subject === 'Your login link'
      )
      expect(email).toBeDefined()
      expect(email.HTML).toContain('href=')
      expect(email.HTML).not.toContain('$url')
    }
  )

  test(
    'APP-AUTH-EMAIL-005: Email OTP template supports $otp variable',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, signUp, mailpit }) => {
      // GIVEN: Auth config with email OTP and custom template
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          emailTemplates: {
            emailOtp: {
              subject: 'Your verification code',
              html: '<p>Your one-time code is: <strong>$otp</strong></p>',
            },
          },
        },
      })

      const userEmail = mailpit.email('otp-test')
      await signUp({ email: userEmail, password: 'SecurePass123!', name: 'Eve Adams' })

      // WHEN: System sends an OTP code to the user
      await request.post('/api/auth/email-otp/send-verification-otp', {
        data: { email: userEmail, type: 'email-verification' },
      })

      // THEN: Email contains a numeric OTP code, not the raw $otp variable
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === userEmail && e.Subject === 'Your verification code'
      )
      expect(email).toBeDefined()
      expect(email.HTML).not.toContain('$otp')
      expect(email.HTML).toMatch(/<strong>\d+<\/strong>/)
    }
  )

  test(
    'APP-AUTH-EMAIL-006: Two-factor backup codes template supports $codes variable',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, mailpit }) => {
      // GIVEN: Auth config with two-factor and custom backup codes template
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          twoFactor: true,
          emailTemplates: {
            twoFactorBackupCodes: {
              subject: 'Your backup codes',
              html: '<p>Save these backup codes in a safe place: $codes</p>',
            },
          },
        },
      })

      const userEmail = mailpit.email('2fa-test')
      await createAuthenticatedUser({
        email: userEmail,
        password: 'SecurePass123!',
        name: 'Frank Castle',
      })

      // WHEN: User enables two-factor authentication and backup codes are generated
      await request.post('/api/auth/two-factor/enable', {
        data: { password: 'SecurePass123!' },
      })

      // THEN: Backup codes email contains actual codes, not the raw $codes variable
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === userEmail && e.Subject === 'Your backup codes'
      )
      expect(email).toBeDefined()
      expect(email.HTML).not.toContain('$codes')
    }
  )

  test(
    'APP-AUTH-EMAIL-007: Account deletion template carries the confirmation link and supports $email and $url',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, mailpit }) => {
      // GIVEN: Auth config with a custom account-deletion template — the mail
      // that carries the link confirming an immediate account deletion
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          emailTemplates: {
            accountDeletion: {
              subject: 'Confirm your account deletion',
              html: '<p>To delete the account $email for good, <a href="$url">confirm here</a>.</p>',
            },
          },
        },
      })

      const userEmail = mailpit.email('delete-test')
      await createAuthenticatedUser({
        email: userEmail,
        password: 'SecurePass123!',
        name: 'Grace Hopper',
      })

      // WHEN: The user asks to delete their account
      const response = await request.post('/api/auth/delete-user', { data: {} })
      expect(response.status()).toBe(200)

      // THEN: The custom template is sent to the user, with the address and the
      // confirmation link substituted
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === userEmail && e.Subject === 'Confirm your account deletion'
      )
      expect(email.HTML).toContain(userEmail)
      expect(email.HTML).toMatch(/href="[^"]*\/delete-user\/callback\?token=/)
      expect(email.HTML).not.toContain('$email')
      expect(email.HTML).not.toContain('$url')
    }
  )

  test(
    'APP-AUTH-EMAIL-008: All email template types can be configured in schema',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Auth config with all seven email template types defined
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          emailTemplates: {
            welcome: { subject: 'Welcome!', html: '<p>Hello $name</p>' },
            verification: { subject: 'Verify', html: '<p>Link: $url</p>' },
            resetPassword: { subject: 'Reset', html: '<p>Link: $url</p>' },
            magicLink: { subject: 'Login', html: '<p>Link: $url</p>' },
            emailOtp: { subject: 'OTP', html: '<p>Code: $otp</p>' },
            twoFactorBackupCodes: { subject: 'Backup', html: '<p>Codes: $codes</p>' },
            accountDeletion: { subject: 'Confirm deletion', html: '<p>Delete $email: $url</p>' },
          },
        },
      })

      // WHEN: Server starts with all templates configured
      await page.goto('/')

      // THEN: Server starts successfully with all email template types configured
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-EMAIL-009: A password-reset email for a user whose stored name contains HTML arrives with the name escaped',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, mailpit }) => {
      // GIVEN: an app using the DEFAULT reset email — no custom template
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // AND: a user whose STORED name holds markup. Sign-up and the account
      // update both strip tags, so the value is written straight to the user
      // row — the way an import, admin tooling or an older row can carry it.
      // The email must be safe whatever the store holds.
      const userEmail = mailpit.email('markup-name')
      await createAuthenticatedUser({
        email: userEmail,
        password: 'SecurePass123!',
        name: 'Zoé Marchand',
      })
      const stored = await executeQuery(
        `UPDATE auth.user SET name = $1 WHERE email = $2 RETURNING name`,
        ['<b>Zoé</b>', userEmail]
      )
      expect(stored.rows[0]?.name).toBe('<b>Zoé</b>')

      // WHEN: the user asks for a password reset
      const asked = await request.post('/api/auth/request-password-reset', {
        data: { email: userEmail, redirectTo: '/reset-password' },
      })
      expect(asked.status()).toBe(200)

      // THEN: the reset email arrives — matched on its subject, whatever the app
      // it names
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === userEmail && /reset/i.test(e.Subject)
      )

      // AND: the plain-text part greets the user by their name exactly as typed
      // — the control that the name is in the email at all
      expect(email.Text).toContain('<b>Zoé</b>')

      // AND: the HTML part shows the name as text, never as live markup.
      expect(email.HTML).not.toContain('<b>Zoé</b>')
      expect(email.HTML).toContain('&lt;b&gt;Zoé&lt;/b&gt;')
    }
  )

  // ── The default auth mails say what is true ─────────────────
  //
  // Each link carries its token once and an encoded callback, the magic-link mail states the link's
  // real lifetime, and `$name` for an account without a name greets with none.

  test(
    'APP-AUTH-EMAIL-017: each default magic-link and reset link carries its token once and an encoded callback path, and a magic link lands on its page with no token in the address',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, page, request, signUp, mailpit }) => {
      // GIVEN: an app using the DEFAULT magic-link and reset mails, and Inès,
      // who has an account
      await startServerWithSchema({
        name: 'association-les-tilleuls',
        auth: { strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }] },
        pages: [
          {
            name: 'espace',
            path: '/espace',
            meta: { lang: 'fr-FR', title: 'Espace', description: 'Espace des membres' },
            components: [{ type: 'text', element: 'p', content: 'Bonjour $session.name' }],
          },
        ],
      })
      const ines = mailpit.email('ines')
      await signUp({ email: ines, password: 'Tilleuls-Ines-2026', name: 'Inès Moreau' })

      // WHEN: she asks for a magic link back to /espace
      await request.post('/api/auth/sign-in/magic-link', {
        data: { email: ines, callbackURL: '/espace' },
      })

      // THEN: the link in the mail names its token once, and its callback is
      // the encoded path alone
      const magicMail = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === ines && e.Subject.startsWith('Sign in to')
      )
      const magicHref = /href="([^"]*\/api\/auth\/magic-link\/verify[^"]*)"/
        .exec(magicMail.HTML)?.[1]
        ?.replaceAll('&amp;', '&')
      expect(magicHref, 'the mail carries the magic link').toBeDefined()
      const magicLink = new URL(magicHref ?? '')
      expect(magicHref?.match(/token=/g)).toHaveLength(1)
      expect(magicLink.searchParams.get('callbackURL')).toBe('/espace')

      // WHEN: she opens it
      const opened = await page.request.get(`${magicLink.pathname}${magicLink.search}`, {
        maxRedirects: 0,
      })

      // THEN: she lands on /espace, and the spent token is not in the address
      expect(opened.status()).toBe(302)
      const landing = new URL(opened.headers()['location'] ?? '', 'http://landing.invalid')
      expect(landing.pathname).toBe('/espace')
      expect(landing.search).not.toContain('token')

      // WHEN: she asks for a password reset back to the page choosing a new password
      await request.post('/api/auth/request-password-reset', {
        data: { email: ines, redirectTo: '/nouveau-mot-de-passe' },
      })

      // THEN: the reset link names its token once, in its path, and its callback
      // is the encoded path alone
      const resetMail = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === ines && /reset/i.test(e.Subject)
      )
      const resetHref = /href="([^"]*\/api\/auth\/reset-password\/[^"]*)"/
        .exec(resetMail.HTML)?.[1]
        ?.replaceAll('&amp;', '&')
      expect(resetHref, 'the mail carries the reset link').toBeDefined()
      const resetLink = new URL(resetHref ?? '')
      const resetToken = resetLink.pathname.split('/').pop() ?? ''
      expect(resetToken.length).toBeGreaterThan(8)
      expect(resetHref?.split(resetToken)).toHaveLength(2)
      expect(resetLink.searchParams.get('callbackURL')).toBe('/nouveau-mot-de-passe')
    }
  )

  test(
    'APP-AUTH-EMAIL-018: the default magic-link mail states the lifetime the link really has, 15 minutes on every app',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, mailpit }) => {
      // GIVEN: an app signing in by magic link
      await startServerWithSchema({
        name: 'atelier-reliure',
        auth: { strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }] },
      })

      // WHEN: a link is sent
      const hugo = mailpit.email('hugo')
      await request.post('/api/auth/sign-in/magic-link', { data: { email: hugo } })

      // THEN: the mail says the link expires in 15 minutes, not 10
      const defaultMail = await mailpit.waitForEmail((e) => e.To[0]?.Address === hugo)
      expect(defaultMail.Text).toContain('15 minutes')
      expect(defaultMail.Text).not.toContain('10 minutes')
    }
  )

  test(
    'APP-AUTH-EMAIL-019: a mail to an account without a name greets without one: the default reads « Hi, » and a custom template reads « Bonjour, », never the English « there »',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, mailpit }) => {
      // GIVEN: an app using the DEFAULT magic-link mail
      await startServerWithSchema({
        name: 'atelier-reliure',
        auth: { strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }] },
      })

      // WHEN: a link is sent to an address that has no account, so no name
      const unnamed = mailpit.email('sans-nom')
      await request.post('/api/auth/sign-in/magic-link', { data: { email: unnamed } })

      // THEN: the mail opens with « Hi, » and names nobody « there »
      const defaultMail = await mailpit.waitForEmail((e) => e.To[0]?.Address === unnamed)
      expect(defaultMail.Text).toMatch(/^Hi,$/m)
      expect(defaultMail.Text).not.toMatch(/\bthere\b/)

      // GIVEN: a French association whose own magic-link template greets by `$name`
      await startServerWithSchema({
        name: 'association-les-tilleuls',
        auth: {
          strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }],
          emailTemplates: {
            magicLink: {
              subject: 'Votre lien de connexion',
              html: '<p>Bonjour $name, voici votre lien : <a href="$url">se connecter</a></p>',
            },
          },
        },
      })

      // WHEN: a link is sent to an address that has no account
      const inconnu = mailpit.email('inconnu')
      await request.post('/api/auth/sign-in/magic-link', { data: { email: inconnu } })

      // THEN: the greeting reads « Bonjour, », with no English word in it
      const customMail = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === inconnu && e.Subject === 'Votre lien de connexion'
      )
      expect(customMail.HTML).toContain('Bonjour, voici votre lien')
      expect(customMail.HTML).not.toMatch(/\bthere\b/)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTH-EMAIL-010: The password-reset email subject is `Reset your <app> password` and, with `SMTP_FROM_NAME` unset, its From display name is the app name',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ mailpit }) => {
      // GIVEN: an app named acme-ops using the DEFAULT reset email, served with
      // SMTP pointed at Mailpit and a sender address, but NO `SMTP_FROM_NAME`.
      // The shared server fixture always sets `SMTP_FROM_NAME=Sovrium`, so this
      // test boots the CLI directly on a config file, where the environment is
      // exactly what it is given.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'acme-ops',
          auth: { allowSignUp: true, strategies: [{ type: 'emailAndPassword' }] },
        }),
        'json'
      )
      const server = await startCliWithConfigFile(configPath, {
        port: 0,
        env: {
          ...mailpit.getSmtpEnv('noreply@acme-ops.example'),
          AUTH_SECRET: 'test-secret-for-e2e-testing-32chars',
        },
      })
      try {
        expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
        const post = (path: string, body: Record<string, string>) =>
          fetch(`${server.url}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: server.url },
            body: JSON.stringify(body),
          })

        // AND: a user who has an account
        const userEmail = mailpit.email('reset-from-name')
        const signedUp = await post('/api/auth/sign-up/email', {
          email: userEmail,
          password: 'SecurePass123!',
          name: 'Nadia Ferreira',
        })
        expect(signedUp.status).toBe(200)

        // WHEN: the user asks for a password reset
        const asked = await post('/api/auth/request-password-reset', {
          email: userEmail,
          redirectTo: '/reset-password',
        })
        expect(asked.status).toBe(200)

        // THEN: the reset email names the app in its subject, not the engine
        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === userEmail && /reset/i.test(e.Subject)
        )
        expect(email.Subject).toBe('Reset your acme-ops password')

        // AND: it comes from the configured address, displayed under the app's
        // name — the fallback when no sender name is configured — never "Sovrium"
        expect(email.From.Address).toBe('noreply@acme-ops.example')
        expect(email.From.Name).toBe('acme-ops')
      } finally {
        await server.cleanup()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-AUTH-EMAIL-011: A custom template may use $appName, which is substituted with the app name',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, signUp, mailpit }) => {
      // GIVEN: an app named acme-ops whose reset template writes the app's name
      // through `$appName`, in the subject and in the body
      await startServerWithSchema({
        name: 'acme-ops',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          emailTemplates: {
            resetPassword: {
              subject: 'Hello from $appName',
              html: '<p>Someone asked to reset your $appName password: <a href="$url">choose a new one</a>.</p>',
            },
          },
        },
      })
      const userEmail = mailpit.email('app-name-variable')
      await signUp({ email: userEmail, password: 'SecurePass123!', name: 'Tomás Ruiz' })

      // WHEN: the user asks for a password reset
      const asked = await request.post('/api/auth/request-password-reset', {
        data: { email: userEmail, redirectTo: '/reset-password' },
      })
      expect(asked.status()).toBe(200)

      // THEN: the subject carries the app's name in place of the variable
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === userEmail && e.Subject.startsWith('Hello from')
      )
      expect(email.Subject).toBe('Hello from acme-ops')

      // AND: so does the body, next to the substituted link
      expect(email.HTML).toContain('reset your acme-ops password')
      expect(email.HTML).not.toContain('$appName')
      expect(email.HTML).not.toContain('$url')
    }
  )

  test(
    'APP-AUTH-EMAIL-012: sovrium validate refuses a custom accountDeletion template that carries no $url while immediate deletion is on, naming the template, $url and the opt-out',
    { tag: ['@spec', '@domain:authentication'] },
    async () => {
      // GIVEN: a config written for an earlier version, when `accountDeletion`
      // was the notice sent AFTER a deletion — so it says goodbye and carries no
      // `$url`. Immediate deletion is on by default, so this copy is now the
      // email that asks the user to confirm, and it would arrive with no link.
      const noticeTemplate = {
        subject: 'Your Atelier Dupont account has been deleted',
        text: 'Hi $name, the account $email has been deleted. Thank you for using $appName.',
        html: '<p>Hi $name, the account $email has been deleted. Thank you for using $appName.</p>',
      }
      const refusedPath = await createTempConfigFile(
        JSON.stringify({
          name: 'atelier-dupont',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            emailTemplates: { accountDeletion: noticeTemplate },
          },
        }),
        'json'
      )
      // AND (positive control): the same app, its template rewritten as a
      // confirmation request carrying the link in both parts
      const acceptedPath = await createTempConfigFile(
        JSON.stringify({
          name: 'atelier-dupont',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            emailTemplates: {
              accountDeletion: {
                subject: 'Confirm the deletion of your Atelier Dupont account',
                text: 'Hi $name, to delete the account $email for good, open $url within 24 hours.',
                html: '<p>Hi $name, to delete the account $email for good, <a href="$url">confirm here</a>.</p>',
              },
            },
          },
        }),
        'json'
      )

      try {
        // WHEN: the author validates the unchanged config with the new version
        const refused = await captureCliCommand('validate', [refusedPath])

        // THEN: it is refused, and the message says which template, which
        // variable is missing, and the one switch that makes the copy unused
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('auth.emailTemplates.accountDeletion')
        expect(refused.stderr).toContain('$url')
        expect(refused.stderr).toContain('immediateAccountDeletion: false')

        // AND: the rewritten template validates, so the refusal is about the
        // missing link and nothing else in the config
        const accepted = await captureCliCommand('validate', [acceptedPath])
        expect(accepted.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(refusedPath)
        await cleanupTempConfigFile(acceptedPath)
      }
    }
  )

  test(
    'APP-AUTH-EMAIL-013: the server refuses to start when one part of a custom accountDeletion template carries $url and the other does not, naming the part',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an accountDeletion template whose HTML part links to the
      // confirmation but whose plain-text part — what a text-only mail client
      // shows — only says a deletion was asked, with no link to follow
      // WHEN: the server starts with it
      const refusal = await startServerWithSchema({
        name: 'atelier-dupont',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          emailTemplates: {
            accountDeletion: {
              subject: 'Confirm the deletion of your account',
              text: 'Hi $name, you asked to delete the account $email. Open this email in a browser to confirm.',
              html: '<p>Hi $name, to delete the account $email, <a href="$url">confirm here</a>.</p>',
            },
          },
        },
      }).then(
        () => undefined,
        (error: unknown) => error
      )

      // THEN: the server does not start, and the refusal names the template,
      // the part that lacks the link, and the variable to add
      expect(refusal).toBeInstanceOf(Error)
      const message = (refusal as Error).message
      expect(message).toContain('accountDeletion')
      expect(message).toMatch(/\btext\b/)
      expect(message).toContain('$url')

      // AND (positive control): a template with only an HTML part, carrying the
      // link, starts — a part that is not supplied is not required
      await startServerWithSchema({
        name: 'atelier-dupont',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          emailTemplates: {
            accountDeletion: {
              subject: 'Confirm the deletion of your account',
              html: '<p>Hi $name, to delete the account $email, <a href="$url">confirm here</a>.</p>',
            },
          },
        },
      })
      await page.goto('/')
      await expect(page).toHaveTitle('atelier-dupont - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-EMAIL-014: the server refuses to start on a custom accountDeletion template with a subject and no body, since the mail would carry no link',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an accountDeletion template that only rewords the subject — a
      // custom template replaces the default whole, so the mail would go out
      // with that subject and an empty body
      // WHEN: the server starts with it
      const refusal = await startServerWithSchema({
        name: 'atelier-dupont',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          emailTemplates: {
            accountDeletion: { subject: 'Confirm the deletion of your Atelier Dupont account' },
          },
        },
      }).then(
        () => undefined,
        (error: unknown) => error
      )

      // THEN: the server does not start, and the refusal names the template
      // and the link it must carry
      expect(refusal).toBeInstanceOf(Error)
      const message = (refusal as Error).message
      expect(message).toContain('accountDeletion')
      expect(message).toContain('$url')
    }
  )

  test(
    'APP-AUTH-EMAIL-015: with immediateAccountDeletion false, a custom accountDeletion template without $url validates and the app starts, since that email is never sent',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app that keeps the seven-day scheduled deletion as the only
      // way out, and still carries the notice-style template it had before
      const auth = {
        strategies: [{ type: 'emailAndPassword' }],
        immediateAccountDeletion: false,
        emailTemplates: {
          accountDeletion: {
            subject: 'Your Atelier Dupont account has been deleted',
            html: '<p>Hi $name, the account $email has been deleted.</p>',
          },
        },
      } as const
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'atelier-dupont', auth }),
        'json'
      )

      try {
        // WHEN: the author validates it
        const result = await captureCliCommand('validate', [configPath])

        // THEN: it validates — the confirmation email this copy would be is
        // never sent, so there is no link to require
        expect(result.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(configPath)
      }

      // AND: the app starts with it
      await startServerWithSchema({ name: 'atelier-dupont', auth })
      await page.goto('/')
      await expect(page).toHaveTitle('atelier-dupont - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-EMAIL-REGRESSION: custom email templates workflow',
    { tag: ['@regression', '@domain:authentication'] },
    async ({
      startServerWithSchema,
      request,
      signUp,
      createAuthenticatedUser,
      executeQuery,
      mailpit,
      page,
    }) => {
      test.setTimeout(120_000)

      // GIVEN: Auth with custom templates for all email types
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }],
          twoFactor: true,
          emailTemplates: {
            welcome: { subject: 'Welcome to TestApp', html: '<h1>Welcome, $name!</h1>' },
            verification: { subject: 'Verify your email', html: '<p>Verify: $url</p>' },
            resetPassword: { subject: 'Reset password for $appName', html: '<p>Reset: $url</p>' },
            magicLink: { subject: 'Login link', html: '<p>Login: $url</p>' },
            emailOtp: { subject: 'OTP code', html: '<p>OTP: $otp</p>' },
            twoFactorBackupCodes: { subject: 'Backup codes', html: '<p>Codes: $codes</p>' },
            accountDeletion: { subject: 'Confirm deletion', html: '<p>Delete $email: $url</p>' },
          },
        },
      })

      await test.step('APP-AUTH-EMAIL-001: welcome email uses custom template', async () => {
        const userEmail = mailpit.email('reg-welcome')
        await signUp({ email: userEmail, password: 'SecurePass123!', name: 'Test User' })
        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === userEmail && e.Subject === 'Welcome to TestApp'
        )
        expect(email.HTML).toContain('Welcome, Test User!')
      })

      await test.step('APP-AUTH-EMAIL-002: verification email substitutes $url', async () => {
        const userEmail = mailpit.email('reg-verify')
        await signUp({ name: 'Verify User', email: userEmail, password: 'SecurePass123!' })
        await request.post('/api/auth/send-verification-email', {
          data: { email: userEmail },
        })
        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === userEmail && e.Subject === 'Verify your email'
        )
        expect(email.HTML).not.toContain('$url')
      })

      let customReset: Awaited<ReturnType<typeof mailpit.waitForEmail>> | undefined

      await test.step('APP-AUTH-EMAIL-003: password reset email substitutes $url', async () => {
        const userEmail = mailpit.email('reg-welcome')
        await request.post('/api/auth/request-password-reset', {
          data: { email: userEmail, redirectTo: '/reset' },
        })
        customReset = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === userEmail && e.Subject.startsWith('Reset password')
        )
        expect(customReset.HTML).not.toContain('$url')
      })

      await test.step('APP-AUTH-EMAIL-011: a custom template substitutes $appName', async () => {
        expect(customReset?.Subject).toBe('Reset password for test-app')
      })

      await test.step('APP-AUTH-EMAIL-004: magic link email substitutes $url', async () => {
        const userEmail = mailpit.email('reg-magic')
        await signUp({ email: userEmail, password: 'SecurePass123!', name: 'Magic User' })
        await request.post('/api/auth/sign-in/magic-link', {
          data: { email: userEmail },
        })
        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === userEmail && e.Subject === 'Login link'
        )
        expect(email.HTML).not.toContain('$url')
        expect(email.HTML).toContain('http')
      })

      await test.step('APP-AUTH-EMAIL-005: OTP email substitutes $otp', async () => {
        const userEmail = mailpit.email('reg-otp')
        await signUp({ email: userEmail, password: 'SecurePass123!', name: 'OTP User' })
        await request.post('/api/auth/email-otp/send-verification-otp', {
          data: { email: userEmail, type: 'email-verification' },
        })
        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === userEmail && e.Subject === 'OTP code'
        )
        expect(email.HTML).not.toContain('$otp')
      })

      await test.step('APP-AUTH-EMAIL-006: backup codes email substitutes $codes', async () => {
        const userEmail = mailpit.email('reg-2fa')
        await signUp({
          email: userEmail,
          password: 'SecurePass123!',
          name: '2FA User',
        })
        // Enable two-factor to trigger backup codes email
        await request.post('/api/auth/two-factor/enable', {
          data: { password: 'SecurePass123!' },
        })
        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === userEmail && e.Subject === 'Backup codes'
        )
        expect(email.HTML).not.toContain('$codes')
      })

      await test.step('APP-AUTH-EMAIL-008: all template types accepted in schema', async () => {
        // Verified by successful server startup with all 7 templates configured
        await page.goto('/')
        await expect(page).toHaveTitle('test-app - Powered by Sovrium')
      })

      await test.step('APP-AUTH-EMAIL-009: the default reset email escapes a stored name holding HTML', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })
        const userEmail = mailpit.email('reg-markup')
        await createAuthenticatedUser({
          email: userEmail,
          password: 'SecurePass123!',
          name: 'Zoé Marchand',
        })
        await executeQuery(`UPDATE auth.user SET name = $1 WHERE email = $2`, [
          '<b>Zoé</b>',
          userEmail,
        ])
        await request.post('/api/auth/request-password-reset', {
          data: { email: userEmail, redirectTo: '/reset' },
        })
        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === userEmail && /reset/i.test(e.Subject)
        )
        expect(email.Text).toContain('<b>Zoé</b>')
        expect(email.HTML).not.toContain('<b>Zoé</b>')
        expect(email.HTML).toContain('&lt;b&gt;Zoé&lt;/b&gt;')
      })

      await test.step('APP-AUTH-EMAIL-010: the default reset subject names the app', async () => {
        const userEmail = mailpit.email('reg-reset-subject')
        await createAuthenticatedUser({
          email: userEmail,
          password: 'SecurePass123!',
          name: 'Nadia Ferreira',
        })
        await request.post('/api/auth/request-password-reset', {
          data: { email: userEmail, redirectTo: '/reset' },
        })
        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === userEmail && /reset/i.test(e.Subject)
        )
        expect(email.Subject).toBe('Reset your test-app password')
      })

      // ── Story: APP-AUTH-EMAIL-REGRESSION-2 ──
      {
        await test.step('APP-AUTH-EMAIL-REGRESSION-2: the account deletion template carries the confirmation link', async () => {
          // GIVEN: Auth with a custom account-deletion template
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: {
                strategies: [{ type: 'emailAndPassword' }],
                emailTemplates: {
                  accountDeletion: {
                    subject: 'Confirm your account deletion',
                    html: '<p>Delete $email: <a href="$url">confirm</a></p>',
                  },
                },
              },
            },
            { freshDatabase: true }
          )
        })

        await test.step('APP-AUTH-EMAIL-007: account deletion email substitutes $email and $url', async () => {
          const userEmail = mailpit.email('reg-delete')
          await signUp({ email: userEmail, password: 'SecurePass123!', name: 'Delete User' })
          const response = await request.post('/api/auth/delete-user', { data: {} })
          expect(response.status()).toBe(200)
          const email = await mailpit.waitForEmail(
            (e) => e.To[0]?.Address === userEmail && e.Subject === 'Confirm your account deletion'
          )
          expect(email.HTML).not.toContain('$email')
          expect(email.HTML).not.toContain('$url')
          expect(email.HTML).toContain(userEmail)
          expect(email.HTML).toMatch(/href="[^"]*\/delete-user\/callback\?token=/)
        })
      }

      // ── Story: APP-AUTH-EMAIL-REGRESSION-3 ──
      {
        const { noticeTemplate } =
          await test.step('APP-AUTH-EMAIL-REGRESSION-3: a custom accountDeletion template must carry the confirmation link while immediate deletion is on', async () => {
            // GIVEN: the notice-style template an earlier version accepted, and the
            // same app with immediate deletion turned off
            const noticeTemplate = {
              subject: 'Your Atelier Dupont account has been deleted',
              html: '<p>Hi $name, the account $email has been deleted.</p>',
            }
            return { noticeTemplate }
          })

        await test.step('APP-AUTH-EMAIL-012: sovrium validate refuses the notice and names $url and the opt-out', async () => {
          const refusedPath = await createTempConfigFile(
            JSON.stringify({
              name: 'atelier-dupont',
              auth: {
                strategies: [{ type: 'emailAndPassword' }],
                emailTemplates: { accountDeletion: noticeTemplate },
              },
            }),
            'json'
          )
          try {
            const refused = await captureCliCommand('validate', [refusedPath])
            expect(refused.exitCode).toBe(1)
            expect(refused.stderr).toContain('auth.emailTemplates.accountDeletion')
            expect(refused.stderr).toContain('$url')
            expect(refused.stderr).toContain('immediateAccountDeletion: false')
          } finally {
            await cleanupTempConfigFile(refusedPath)
          }
        })

        await test.step('APP-AUTH-EMAIL-013: a text part without $url beside an HTML part with it stops the start, naming the part', async () => {
          const refusal = await startServerWithSchema(
            {
              name: 'atelier-dupont',
              auth: {
                strategies: [{ type: 'emailAndPassword' }],
                emailTemplates: {
                  accountDeletion: {
                    subject: 'Confirm the deletion of your account',
                    text: 'Hi $name, you asked to delete the account $email. Open this email in a browser to confirm.',
                    html: '<p>Hi $name, to delete the account $email, <a href="$url">confirm here</a>.</p>',
                  },
                },
              },
            },
            { freshDatabase: true }
          ).then(
            () => undefined,
            (error: unknown) => error
          )
          expect(refusal).toBeInstanceOf(Error)
          expect((refusal as Error).message).toMatch(/\btext\b/)
          expect((refusal as Error).message).toContain('$url')
        })

        await test.step('APP-AUTH-EMAIL-014: a subject with no body stops the start', async () => {
          const refusal = await startServerWithSchema({
            name: 'atelier-dupont',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              emailTemplates: {
                accountDeletion: { subject: 'Confirm the deletion of your Atelier Dupont account' },
              },
            },
          }).then(
            () => undefined,
            (error: unknown) => error
          )
          expect(refusal).toBeInstanceOf(Error)
          expect((refusal as Error).message).toContain('accountDeletion')
          expect((refusal as Error).message).toContain('$url')
        })

        await test.step('APP-AUTH-EMAIL-015: with immediateAccountDeletion false the notice starts', async () => {
          await startServerWithSchema({
            name: 'atelier-dupont',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              immediateAccountDeletion: false,
              emailTemplates: { accountDeletion: noticeTemplate },
            },
          })
          await page.goto('/')
          await expect(page).toHaveTitle('atelier-dupont - Powered by Sovrium')
        })
      }

      {
        // APP-AUTH-EMAIL-LANGUAGE-REGRESSION
        await test.step('APP-AUTH-EMAIL-LANGUAGE-REGRESSION: boot its app', async () => {
          await startServerWithSchema(frenchFirstApp, { freshDatabase: true })
        })

        await test.step('APP-AUTH-EMAIL-016: the reset email is French by default, English for the account that chose it', async () => {
          const camille = mailpit.email('camille')
          const oliver = mailpit.email('oliver')
          await createAuthenticatedUser({
            email: camille,
            password: 'Lin-et-Chanvre-2026',
            name: 'Camille Roux',
          })
          await createAuthenticatedUser({
            email: oliver,
            password: 'Linen-and-Hemp-2026',
            name: 'Oliver Grant',
          })
          await executeQuery(`UPDATE auth.user SET language = 'en' WHERE email = $1`, [oliver])
          await request.post('/api/auth/request-password-reset', {
            data: { email: camille, redirectTo: '/reset-password' },
          })
          const french = await mailpit.waitForEmail((e) => e.To[0]?.Address === camille)
          expect(french.Subject).toBe('Réinitialisez votre mot de passe atelier-lumen')
          await request.post('/api/auth/request-password-reset', {
            data: { email: oliver, redirectTo: '/reset-password' },
          })
          const english = await mailpit.waitForEmail((e) => e.To[0]?.Address === oliver)
          expect(english.Subject).toBe('Reset your atelier-lumen password')
        })
      }

      await test.step('APP-AUTH-EMAIL-017: each default magic-link and reset link carries its token once and an encoded callback path, and a magic link lands on its page with no token in the address', async () => {
        await startServerWithSchema(
          {
            name: 'association-les-tilleuls',
            auth: { strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }] },
            pages: [
              {
                name: 'espace',
                path: '/espace',
                meta: { lang: 'fr-FR', title: 'Espace', description: 'Espace des membres' },
                components: [{ type: 'text', element: 'p', content: 'Bonjour $session.name' }],
              },
            ],
          },
          { freshDatabase: true }
        )
        const ines = mailpit.email('ines-regression')
        await signUp({ email: ines, password: 'Tilleuls-Ines-2026', name: 'Inès Moreau' })
        await request.post('/api/auth/sign-in/magic-link', {
          data: { email: ines, callbackURL: '/espace' },
        })
        const magicMail = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === ines && e.Subject.startsWith('Sign in to')
        )
        const magicHref = /href="([^"]*\/api\/auth\/magic-link\/verify[^"]*)"/
          .exec(magicMail.HTML)?.[1]
          ?.replaceAll('&amp;', '&')
        const magicLink = new URL(magicHref ?? '')
        expect(magicHref?.match(/token=/g)).toHaveLength(1)
        expect(magicLink.searchParams.get('callbackURL')).toBe('/espace')
        const opened = await page.request.get(`${magicLink.pathname}${magicLink.search}`, {
          maxRedirects: 0,
        })
        expect(opened.status()).toBe(302)
        const landing = new URL(opened.headers()['location'] ?? '', 'http://landing.invalid')
        expect(landing.pathname).toBe('/espace')
        expect(landing.search).not.toContain('token')
        await request.post('/api/auth/request-password-reset', {
          data: { email: ines, redirectTo: '/nouveau-mot-de-passe' },
        })
        const resetMail = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === ines && /reset/i.test(e.Subject)
        )
        const resetHref = /href="([^"]*\/api\/auth\/reset-password\/[^"]*)"/
          .exec(resetMail.HTML)?.[1]
          ?.replaceAll('&amp;', '&')
        const resetLink = new URL(resetHref ?? '')
        const resetToken = resetLink.pathname.split('/').pop() ?? ''
        expect(resetToken.length).toBeGreaterThan(8)
        expect(resetHref?.split(resetToken)).toHaveLength(2)
        expect(resetLink.searchParams.get('callbackURL')).toBe('/nouveau-mot-de-passe')
      })

      await test.step('APP-AUTH-EMAIL-018: the default magic-link mail states the lifetime the link really has, 15 minutes on every app', async () => {
        await startServerWithSchema(
          {
            name: 'atelier-reliure',
            auth: { strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }] },
          },
          { freshDatabase: true }
        )
        const hugo = mailpit.email('hugo-regression')
        await request.post('/api/auth/sign-in/magic-link', { data: { email: hugo } })
        const defaultMail = await mailpit.waitForEmail((e) => e.To[0]?.Address === hugo)
        expect(defaultMail.Text).toContain('15 minutes')
        expect(defaultMail.Text).not.toContain('10 minutes')

        // APP-AUTH-EMAIL-019 shares this boot: a link to an address with no account, so no name
        const unnamed = mailpit.email('sans-nom-regression')
        await request.post('/api/auth/sign-in/magic-link', { data: { email: unnamed } })
        const unnamedMail = await mailpit.waitForEmail((e) => e.To[0]?.Address === unnamed)
        expect(unnamedMail.Text).toMatch(/^Hi,$/m)
        expect(unnamedMail.Text).not.toMatch(/\bthere\b/)
      })

      await test.step('APP-AUTH-EMAIL-019: a mail to an account without a name greets without one: the default reads « Hi, » and a custom template reads « Bonjour, », never the English « there »', async () => {
        await startServerWithSchema(
          {
            name: 'association-les-tilleuls',
            auth: {
              strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }],
              emailTemplates: {
                magicLink: {
                  subject: 'Votre lien de connexion',
                  html: '<p>Bonjour $name, voici votre lien : <a href="$url">se connecter</a></p>',
                },
              },
            },
          },
          { freshDatabase: true }
        )
        const inconnu = mailpit.email('inconnu-regression')
        await request.post('/api/auth/sign-in/magic-link', { data: { email: inconnu } })
        const customMail = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === inconnu && e.Subject === 'Votre lien de connexion'
        )
        expect(customMail.HTML).toContain('Bonjour, voici votre lien')
        expect(customMail.HTML).not.toMatch(/\bthere\b/)
      })
    }
  )
})

test.describe('US-AUTH-EMAIL-TEMPLATES: the default emails follow the language', () => {
  test(
    'APP-AUTH-EMAIL-016: on a French-first app the default reset email is written in French, and an account that chose English receives it in English',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, mailpit }) => {
      // GIVEN: a French-first app with the default reset email, and two members:
      // Camille, who never chose a language, and Oliver, who chose English
      await startServerWithSchema(frenchFirstApp)
      const camille = mailpit.email('camille')
      const oliver = mailpit.email('oliver')
      await createAuthenticatedUser({
        email: camille,
        password: 'Lin-et-Chanvre-2026',
        name: 'Camille Roux',
      })
      await createAuthenticatedUser({
        email: oliver,
        password: 'Linen-and-Hemp-2026',
        name: 'Oliver Grant',
      })
      await executeQuery(`UPDATE auth.user SET language = 'en' WHERE email = $1`, [oliver])

      // WHEN: Camille asks for a password reset
      const asked = await request.post('/api/auth/request-password-reset', {
        data: { email: camille, redirectTo: '/reset-password' },
      })
      expect(asked.status()).toBe(200)

      // THEN: her email is French — subject, greeting, body — and says so
      const french = await mailpit.waitForEmail((e) => e.To[0]?.Address === camille)
      expect(french.Subject).toBe('Réinitialisez votre mot de passe atelier-lumen')
      expect(french.Text).toContain('Bonjour Camille Roux,')
      expect(french.Text).toContain(
        'Nous avons reçu une demande de réinitialisation du mot de passe de votre compte atelier-lumen.'
      )
      expect(french.HTML).toMatch(/<html lang="fr"/)
      expect(french.Text).not.toContain('We received a request')

      // WHEN: Oliver asks for one
      await request.post('/api/auth/request-password-reset', {
        data: { email: oliver, redirectTo: '/reset-password' },
      })

      // THEN: his is English, the language he chose
      const english = await mailpit.waitForEmail((e) => e.To[0]?.Address === oliver)
      expect(english.Subject).toBe('Reset your atelier-lumen password')
      expect(english.HTML).toMatch(/<html lang="en"/)
    }
  )
})
