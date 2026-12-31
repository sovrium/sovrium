/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  holdPageScripts,
  pressAt,
  requestsNaming,
  settleAfterSubmit,
} from '@/specs/fixtures/before-page-scripts'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Admin: Invite user (passwordless invitation flow)
 *
 * Source: docs/user-stories/as-business-admin/user-management/admin-invitation-flow.md
 *
 * Why this spec exists:
 * Better Auth's existing `POST /api/auth/admin/create-user` requires the admin to
 * choose a password upfront and sends NO email — making it unsuitable for proper
 * customer onboarding. The parallel `POST /api/auth/admin/invite-user` endpoint:
 *   1. Accepts { email, name, role } with NO password,
 *   2. Issues a single-use invitation token (default 72h expiry),
 *   3. Sends an invitation email via the `emailTemplates.invitation` slot,
 *   4. Lands the recipient at a public `/accept-invitation?token=...` page where
 *      the customer sets their own password and is signed in on success.
 *
 * Architectural notes:
 * - Token storage reuses the existing Better Auth `verification` table
 *   (identifier prefix `invitation:`, value = opaque token, expiresAt = 72h).
 *   The org-plugin `invitation` table is NOT used: it invites into an organization, where this flow
 *   invites into the app.
 * - This is a Sovrium engine endpoint (not a Better Auth plugin endpoint).
 *   It mirrors the `/api/auth/admin/*` namespace for discoverability but is
 *   implemented in the Sovrium auth-routes layer.
 * - The `user_access` junction row (which records the invited user may see) is created SEPARATELY,
 *   after the invitation. Onboarding ≠ assignment by design — a person can be invited first and
 *   assigned later, or the reverse.
 *
 * Test Organization:
 * 1. @spec tests - 6 tests covering acceptance criteria 001-006
 * 2. @regression test - ONE optimized end-to-end workflow validation
 */

// ── The default invitation speaks the app's language ───────────
//
// With no `emailTemplates.invitation`, the engine writes the invitation. The invitee has no stored
// language yet, so the app's default language decides.

const frenchOnlyStudio = {
  name: 'atelier-lumen',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const }],
  },
}

const STUDIO_ADMIN = {
  email: 'admin@atelier-lumen.example',
  password: 'AdminPass123!',
  name: 'Hélène Martin',
}

test.describe('US-USER-MGMT-ADMIN-INVITATION-FLOW: Admin: Invite user', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage of all 6 acceptance criteria
  // ==========================================================================

  test(
    'API-AUTH-ADMIN-INVITE-001: should accept email/name/role (no password) and return invitationSent: true',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An authenticated admin user on a server with email/password auth.
      //        No password field is sent in the request body — the endpoint
      //        deliberately rejects password to enforce the invitation flow.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      await signIn({
        email: 'admin@example.com',
        password: 'AdminPass123!',
      })

      // WHEN: Admin invites a new user with email + name + role only
      const response = await page.request.post('/api/auth/admin/invite-user', {
        data: {
          email: 'newcustomer@example.com',
          name: 'New Customer',
          role: 'member',
        },
      })

      // THEN: Returns 200 with the placeholder user record and invitationSent flag.
      //       The user row exists in `auth.user` but has NO usable credentials yet
      //       (account row will be created when the customer accepts).
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data.user).toHaveProperty('email', 'newcustomer@example.com')
      expect(data.user).toHaveProperty('name', 'New Customer')
      // Password is never accepted, never stored, never returned.
      expect(data.user).not.toHaveProperty('password')
      expect(data).toHaveProperty('invitationSent', true)
    }
  )

  test(
    'API-AUTH-ADMIN-INVITE-002: should send invitation email via emailTemplates.invitation with $name/$url/$email/$inviterName substitution',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn, mailpit }) => {
      // GIVEN: An admin-authenticated app with a custom invitation template
      //        exercising every supported substitution variable.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            emailTemplates: {
              invitation: {
                subject: 'You are invited to join, $name',
                text:
                  'Hi $name, $inviterName invited you to join. Click $url to accept ' +
                  '(this email was sent to $email).',
              },
            },
          },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Inviter Admin',
          },
        }
      )

      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin invites the customer
      const response = await page.request.post('/api/auth/admin/invite-user', {
        data: {
          email: mailpit.email('invitee'),
          name: 'Invitee Person',
          role: 'member',
        },
      })

      expect(response.status()).toBe(200)

      // THEN: Exactly one email was sent to the invitee with all four variables
      //       substituted. $url contains an absolute /accept-invitation link
      //       carrying the opaque token query parameter.
      const email = await mailpit.waitForEmail((m) =>
        m.To.some((t) => t.Address === mailpit.email('invitee'))
      )
      expect(email.Subject).toBe('You are invited to join, Invitee Person')
      expect(email.Text).toContain('Hi Invitee Person')
      expect(email.Text).toContain('Inviter Admin invited you to join')
      expect(email.Text).toContain(`this email was sent to ${mailpit.email('invitee')}`)
      // $url substituted with the absolute accept-invitation URL
      expect(email.Text).toMatch(/\/accept-invitation\?token=[A-Za-z0-9_-]+/)
    }
  )

  test(
    'API-AUTH-ADMIN-INVITE-003: invitation URL should land customer at /accept-invitation, allow password set, and establish session',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn, mailpit }) => {
      // GIVEN: Admin invites a customer; an invitation email is captured
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      await page.request.post('/api/auth/admin/invite-user', {
        data: {
          email: mailpit.email('accepter'),
          name: 'Accepter Person',
          role: 'member',
        },
      })

      const email = await mailpit.waitForEmail((m) =>
        m.To.some((t) => t.Address === mailpit.email('accepter'))
      )
      const inviteUrl = email.Text.match(/\/accept-invitation\?token=[A-Za-z0-9_-]+/)?.[0]
      expect(inviteUrl).toBeDefined()

      // Sign the admin out so the customer sets up their session cleanly.
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()

      // WHEN: Customer follows the link and submits a chosen password
      await page.goto(inviteUrl!)
      await expect(page).toHaveURL(/\/accept-invitation\?token=/)

      await page.getByLabel('Password', { exact: true }).fill('CustomerChosenPass123!')
      await page.getByLabel('Confirm password').fill('CustomerChosenPass123!')
      await page.getByRole('button', { name: 'Accept invitation' }).click()

      // THEN: Customer lands on the authenticated entry point and the session
      //       is real — `/api/auth/get-session` returns the invited user.
      await expect(page).not.toHaveURL(/\/accept-invitation/)

      const sessionResponse = await page.request.get('/api/auth/get-session')
      expect(sessionResponse.status()).toBe(200)
      const session = await sessionResponse.json()
      expect(session?.user?.email).toBe(mailpit.email('accepter'))
      expect(session?.user?.name).toBe('Accepter Person')
    }
  )

  test(
    'API-AUTH-ADMIN-INVITE-004: invitation token should expire after invitationTokenExpiry (default 72h) and be single-use',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn, mailpit }) => {
      // GIVEN: A server whose invitations keep their default life, so the
      //        single-use half races no expiry, and its admin signed in
      const adminBootstrap = {
        email: 'admin@example.com',
        password: 'AdminPass123!',
        name: 'Admin User',
      }
      const strategies = [{ type: 'emailAndPassword' as const }]
      await startServerWithSchema({ name: 'test-app', auth: { strategies } }, { adminBootstrap })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin issues an invitation and the invitee accepts it
      // THEN (single-use): the accept consumes the token, then a replay of that
      //                    same token must fail.
      const singleUseInvite = await page.request.post('/api/auth/admin/invite-user', {
        data: {
          email: mailpit.email('singleuse'),
          name: 'Single Use',
          role: 'member',
        },
      })
      expect(singleUseInvite.status()).toBe(200)

      const singleUseEmail = await mailpit.waitForEmail((m) =>
        m.To.some((t) => t.Address === mailpit.email('singleuse'))
      )
      const singleUseToken = singleUseEmail.Text.match(/token=([A-Za-z0-9_-]+)/)?.[1]
      expect(singleUseToken).toBeDefined()

      const firstAccept = await page.request.post('/api/auth/admin/accept-invitation', {
        data: { token: singleUseToken, password: 'FirstUse123!' },
      })
      expect(firstAccept.status()).toBe(200)

      // Replay attack: the token was consumed on first use, must reject now.
      const replay = await page.request.post('/api/auth/admin/accept-invitation', {
        data: { token: singleUseToken, password: 'ReplayUse123!' },
      })
      expect([400, 410]).toContain(replay.status())

      // GIVEN: the same app, restarted with a SHORT invitation token expiry so the
      //        test can observe expiration deterministically (default is 72h)
      await startServerWithSchema(
        { name: 'test-app', auth: { strategies, invitationTokenExpiry: '1s' } },
        { adminBootstrap }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin issues another invitation, and its life runs out
      const inviteResponse = await page.request.post('/api/auth/admin/invite-user', {
        data: {
          email: mailpit.email('expirable'),
          name: 'Expirable Person',
          role: 'member',
        },
      })
      expect(inviteResponse.status()).toBe(200)

      const expirableEmail = await mailpit.waitForEmail((m) =>
        m.To.some((t) => t.Address === mailpit.email('expirable'))
      )
      const tokenMatch = expirableEmail.Text.match(/token=([A-Za-z0-9_-]+)/)
      const token = tokenMatch?.[1]
      expect(token).toBeDefined()

      // Wait past the configured expiry window.
      await page.waitForTimeout(1500)

      // THEN (expiry): Accepting an expired token returns 410 Gone (or 400 with
      //                a token_expired error code) and never creates a session.
      const expiredAccept = await page.request.post('/api/auth/admin/accept-invitation', {
        data: { token, password: 'AnyPassword123!' },
      })
      expect([400, 410]).toContain(expiredAccept.status())
      const expiredBody = await expiredAccept.json()
      expect(expiredBody.message ?? expiredBody.code ?? '').toMatch(/expired|invalid/i)
    }
  )

  test(
    'API-AUTH-ADMIN-INVITE-005: should reject non-admin callers (401/404) and reject invitations to existing emails (422)',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An app with auth + an existing customer + an admin
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      // WHEN: Unauthenticated request → 401
      const unauthResponse = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: 'newuser@example.com', name: 'New User', role: 'member' },
      })
      expect(unauthResponse.status()).toBe(401)

      // WHEN: Authenticated non-admin (regular signed-up member) → 404 (S1 anti-enumeration — hide admin endpoint from non-admin)
      await signUp({
        email: 'regular@example.com',
        password: 'RegularPass123!',
        name: 'Regular User',
      })

      const forbiddenResponse = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: 'newuser@example.com', name: 'New User', role: 'member' },
      })
      expect(forbiddenResponse.status()).toBe(404)

      // WHEN: Admin invites an email that is already a real, signed-up user → 422
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      const duplicateResponse = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: 'regular@example.com', name: 'Regular User', role: 'member' },
      })

      // THEN: Each branch returns the expected status code (asserted inline above)
      //       and the duplicate-email branch returns 422 Unprocessable Entity —
      //       the email maps to an existing fully-onboarded user. (This is distinct
      //       from re-issuing an invitation to an email with a pending invitation,
      //       which is allowed and replaces the prior token.)
      expect(duplicateResponse.status()).toBe(422)
      const duplicateBody = await duplicateResponse.json()
      expect(duplicateBody).toHaveProperty('message')
    }
  )

  test(
    'API-AUTH-ADMIN-INVITE-006: allowSignUp:false should NOT block admin invitations (parity with create-user)',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin-only app where self-registration is fully disabled.
      //        The `/api/auth/sign-up/email` endpoint returns 4xx, but the
      //        admin invite-user endpoint must still work — invitation IS the
      //        onboarding path when allowSignUp is false.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            allowSignUp: false,
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin invites a customer in an allowSignUp:false app
      const response = await page.request.post('/api/auth/admin/invite-user', {
        data: {
          email: 'invitee-on-locked-app@example.com',
          name: 'Invitee on Locked App',
          role: 'member',
        },
      })

      // THEN: The invitation succeeds. allowSignUp gates self-registration ONLY.
      //       Admin-driven user creation (both create-user and invite-user) is
      //       always available when auth is configured.
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data).toHaveProperty('invitationSent', true)
      expect(data.user).toHaveProperty('email', 'invitee-on-locked-app@example.com')
    }
  )

  // ==========================================================================
  // @regression test - ONE optimized end-to-end workflow validation
  // ==========================================================================

  /**
   * API-AUTH-ADMIN-INVITE-007 — a chosen password never travels in an address.
   *
   * Every form the engine draws is a POST form whose submit waits for its script
   * (DEC-225, DEC-228 point 8), the accept-invitation page included: a press
   * before the script has run sends nothing, so neither the invitation token nor
   * the password the invitee just chose is ever written in an address.
   */
  test(
    'API-AUTH-ADMIN-INVITE-007: a password chosen on the accept-invitation page before its script has run never reaches an address, and the invitation is accepted once it runs',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn, mailpit }) => {
      // GIVEN: an invitation sent to a customer, whose link they open in a
      // browser that has not run the page's script yet
      await startServerWithSchema(
        { name: 'test-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      const invitee = mailpit.email('accepter')
      const sent = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: invitee, name: 'Accepter Person', role: 'member' },
      })
      expect(sent.ok(), await sent.text()).toBe(true)
      const message = await mailpit.waitForEmail((m) => m.To.some((t) => t.Address === invitee))
      const inviteUrl = message.Text.match(/\/accept-invitation\?token=[A-Za-z0-9_-]+/)?.[0]
      expect(inviteUrl).toBeDefined()
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()

      const leaked = requestsNaming(page, 'CustomerChosenPass123!')
      const release = await holdPageScripts(page)
      await page.goto(inviteUrl!)
      const form = page.locator('#accept-form')
      const accept = page.getByRole('button', { name: 'Accept invitation' })
      await page.getByLabel('Password', { exact: true }).fill('CustomerChosenPass123!')
      await page.getByLabel('Confirm password').fill('CustomerChosenPass123!')

      // WHEN: the invitee presses Accept, then Enter in the confirmation box
      await pressAt(page, accept)
      await settleAfterSubmit(page)
      await page.getByLabel('Confirm password').press('Enter')
      await settleAfterSubmit(page)

      // THEN: the address still names only the invitation token, and no
      // request named the password
      expect(new URL(page.url()).searchParams.has('password')).toBe(false)
      expect(leaked()).toEqual([])

      // AND: the form is a POST form whose button waits for its script
      await expect(form).toHaveAttribute('method', /^post$/i)
      await expect(accept).toBeDisabled()

      // WHEN (control): the script runs and the invitee accepts
      await release()
      await page.goto(inviteUrl!)
      await page.getByLabel('Password', { exact: true }).fill('CustomerChosenPass123!')
      await page.getByLabel('Confirm password').fill('CustomerChosenPass123!')
      await accept.click()

      // THEN: the invitee is signed in as themselves
      await expect(page).not.toHaveURL(/\/accept-invitation/)
      const session = await (await page.request.get('/api/auth/get-session')).json()
      expect(session?.user?.email).toBe(invitee)
    }
  )

  test(
    'API-AUTH-ADMIN-INVITE-REGRESSION: admin can complete full invite-and-accept workflow',
    { tag: ['@regression', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn, mailpit }) => {
      // Four server boots, two of them on a fresh database.
      test.setTimeout(90_000)

      // Setup: One server configured to exercise every spec — custom invitation
      // template, allowSignUp:false (locked-down app). Invitations keep their
      // default life, so no step races it; -004 reboots with a short one.
      const lockedDownAuth = {
        allowSignUp: false,
        strategies: [{ type: 'emailAndPassword' as const }],
        emailTemplates: {
          invitation: {
            subject: 'Welcome, $name',
            text: '$inviterName invited $name ($email) — accept here: $url',
          },
        },
      }
      const adminBootstrap = {
        email: 'admin@example.com',
        password: 'AdminPass123!',
        name: 'Inviter Admin',
      }
      await startServerWithSchema({ name: 'test-app', auth: lockedDownAuth }, { adminBootstrap })

      await test.step('API-AUTH-ADMIN-INVITE-005a: 401 without authentication', async () => {
        // Unauth invite request → 401
        const r = await page.request.post('/api/auth/admin/invite-user', {
          data: { email: 'x@example.com', name: 'X', role: 'member' },
        })
        expect(r.status()).toBe(401)
      })

      await test.step('API-AUTH-ADMIN-INVITE-005b: 404 for non-admin user', async () => {
        // Non-admin invite request → 404 (S1 anti-enumeration — hide admin endpoint from non-admin).
        // We sign up via the admin endpoint first because allowSignUp:false blocks /sign-up/email.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await page.request.post('/api/auth/admin/create-user', {
          data: {
            email: 'regular@example.com',
            name: 'Regular User',
            password: 'RegularPass123!',
          },
        })
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()

        await signIn({ email: 'regular@example.com', password: 'RegularPass123!' })
        const r = await page.request.post('/api/auth/admin/invite-user', {
          data: { email: 'x@example.com', name: 'X', role: 'member' },
        })
        expect(r.status()).toBe(404)
      })

      // Sign in as admin for the rest of the flow
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      await test.step('API-AUTH-ADMIN-INVITE-006: allowSignUp:false does not block invitation', async () => {
        // The app has allowSignUp:false but admin invitation must still work.
        const r = await page.request.post('/api/auth/admin/invite-user', {
          data: {
            email: mailpit.email('customer'),
            name: 'Customer Person',
            role: 'member',
          },
        })
        expect(r.status()).toBe(200)
        const body = await r.json()
        expect(body).toHaveProperty('invitationSent', true)
      })

      let inviteUrl: string | undefined

      await test.step('API-AUTH-ADMIN-INVITE-001 + API-AUTH-ADMIN-INVITE-002: invitation succeeds and email is sent with $name/$url/$email/$inviterName substitution', async () => {
        // Verify all four substitution variables landed in the email body.
        const customerEmail = await mailpit.waitForEmail((m) =>
          m.To.some((t) => t.Address === mailpit.email('customer'))
        )
        expect(customerEmail.Subject).toBe('Welcome, Customer Person')
        expect(customerEmail.Text).toContain('Inviter Admin invited Customer Person')
        expect(customerEmail.Text).toContain(`(${mailpit.email('customer')})`)
        inviteUrl = customerEmail.Text.match(/\/accept-invitation\?token=[A-Za-z0-9_-]+/)?.[0]
        expect(inviteUrl).toBeDefined()
      })

      await test.step('API-AUTH-ADMIN-INVITE-005c: 422 when inviting an existing email', async () => {
        // 'regular@example.com' already exists as a fully-onboarded user.
        const r = await page.request.post('/api/auth/admin/invite-user', {
          data: { email: 'regular@example.com', name: 'X', role: 'member' },
        })
        expect(r.status()).toBe(422)
      })

      await test.step('API-AUTH-ADMIN-INVITE-009: the 422 names the email field, in the admin’s console language', async () => {
        const errorsOf = async (): Promise<unknown> =>
          (
            (await (
              await page.request.post('/api/auth/admin/invite-user', {
                data: { email: 'regular@example.com', name: 'X', role: 'member' },
              })
            ).json()) as { errors?: unknown }
          ).errors
        expect(await errorsOf()).toEqual([
          {
            field: 'email',
            message:
              'This address already belongs to a member. They can reset their password from the sign-in page.',
          },
        ])
        await page.request.post('/api/auth/update-user', { data: { language: 'fr-FR' } })
        expect(await errorsOf()).toEqual([
          {
            field: 'email',
            message:
              'Cette adresse appartient déjà à un membre. Il peut réinitialiser son mot de passe depuis la page de connexion.',
          },
        ])
        await page.request.post('/api/auth/update-user', { data: { language: 'en-US' } })
      })

      await test.step('API-AUTH-ADMIN-INVITE-003: customer accepts → password set → authenticated', async () => {
        // Sign the admin out and follow the invitation link as the customer.
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()

        await page.goto(inviteUrl!)
        await expect(page).toHaveURL(/\/accept-invitation\?token=/)

        await page.getByLabel('Password', { exact: true }).fill('CustomerChosenPass123!')
        await page.getByLabel('Confirm password').fill('CustomerChosenPass123!')
        await page.getByRole('button', { name: 'Accept invitation' }).click()

        await expect(page).not.toHaveURL(/\/accept-invitation/)
        const sessionResponse = await page.request.get('/api/auth/get-session')
        expect(sessionResponse.status()).toBe(200)
        const session = await sessionResponse.json()
        expect(session?.user?.email).toBe(mailpit.email('customer'))
      })

      await test.step('API-AUTH-ADMIN-INVITE-004: single-use + token expiry enforcement', async () => {
        // Issue an invitation, consume it, and replay it. Then reboot with a 1s
        // expiry, issue another, wait past it, and confirm the token is rejected.
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        // Single-use leg
        await page.request.post('/api/auth/admin/invite-user', {
          data: { email: mailpit.email('replay'), name: 'Replay', role: 'member' },
        })
        const replayEmail = await mailpit.waitForEmail((m) =>
          m.To.some((t) => t.Address === mailpit.email('replay'))
        )
        const replayToken = replayEmail.Text.match(/token=([A-Za-z0-9_-]+)/)?.[1]

        const firstAccept = await page.request.post('/api/auth/admin/accept-invitation', {
          data: { token: replayToken, password: 'FirstUse123!' },
        })
        expect(firstAccept.status()).toBe(200)

        const replayAccept = await page.request.post('/api/auth/admin/accept-invitation', {
          data: { token: replayToken, password: 'ReplayUse123!' },
        })
        expect([400, 410]).toContain(replayAccept.status())

        // Expiry leg
        await startServerWithSchema(
          { name: 'test-app', auth: { ...lockedDownAuth, invitationTokenExpiry: '1s' } },
          { adminBootstrap }
        )
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await page.request.post('/api/auth/admin/invite-user', {
          data: { email: mailpit.email('expires'), name: 'Expires', role: 'member' },
        })
        const expiredEmail = await mailpit.waitForEmail((m) =>
          m.To.some((t) => t.Address === mailpit.email('expires'))
        )
        const expiredToken = expiredEmail.Text.match(/token=([A-Za-z0-9_-]+)/)?.[1]
        await page.waitForTimeout(1500)

        const expiredAccept = await page.request.post('/api/auth/admin/accept-invitation', {
          data: { token: expiredToken, password: 'IrrelevantPass123!' },
        })
        expect([400, 410]).toContain(expiredAccept.status())
      })

      // ── Story: API-AUTH-ADMIN-INVITE-REGRESSION-2 ──
      {
        const { inviteUrl } =
          await test.step('API-AUTH-ADMIN-INVITE-REGRESSION-2: an invitee never sends the password they chose through the address', async () => {
            await startServerWithSchema(
              { name: 'test-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
              {
                freshDatabase: true,
                adminBootstrap: {
                  email: 'admin@example.com',
                  password: 'AdminPass123!',
                  name: 'Admin User',
                },
              }
            )
            await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
            const invitee = mailpit.email('slow-accepter')
            await page.request.post('/api/auth/admin/invite-user', {
              data: { email: invitee, name: 'Slow Accepter', role: 'member' },
            })
            const message = await mailpit.waitForEmail((m) =>
              m.To.some((t) => t.Address === invitee)
            )
            const inviteUrl = message.Text.match(/\/accept-invitation\?token=[A-Za-z0-9_-]+/)![0]
            await page.request.post('/api/auth/sign-out')
            await page.context().clearCookies()
            return { inviteUrl }
          })

        await test.step('API-AUTH-ADMIN-INVITE-007: before its script the accept form is a waiting POST form', async () => {
          const release = await holdPageScripts(page)
          await page.goto(inviteUrl)
          await page.getByLabel('Password', { exact: true }).fill('SlowButSafe123!')
          await page.getByLabel('Confirm password').fill('SlowButSafe123!')
          await pressAt(page, page.getByRole('button', { name: 'Accept invitation' }))
          await settleAfterSubmit(page)
          expect(new URL(page.url()).searchParams.has('password')).toBe(false)
          await expect(page.locator('#accept-form')).toHaveAttribute('method', /^post$/i)
          await release()
        })
      }

      {
        // API-AUTH-ADMIN-INVITE-LANGUAGE-REGRESSION
        await test.step('API-AUTH-ADMIN-INVITE-LANGUAGE-REGRESSION: boot its app', async () => {
          await startServerWithSchema(frenchOnlyStudio, {
            adminBootstrap: STUDIO_ADMIN,
            freshDatabase: true,
          })
        })

        await test.step('API-AUTH-ADMIN-INVITE-008: a French-only app sends a French invitation', async () => {
          await signIn({ email: STUDIO_ADMIN.email, password: STUDIO_ADMIN.password })
          const invitee = mailpit.email('bastien')
          await page.request.post('/api/auth/admin/invite-user', {
            data: { email: invitee, name: 'Bastien Leroy', role: 'member' },
          })
          const message = await mailpit.waitForEmail((m) => m.To.some((t) => t.Address === invitee))
          expect(message.Subject).toBe('Invitation à rejoindre atelier-lumen')
          expect(message.Text).toContain('Hélène Martin vous invite à rejoindre atelier-lumen.')
        })
      }
    }
  )
})

test.describe('US-USER-MGMT-ADMIN-INVITATION-FLOW: the default invitation in the app language', () => {
  test(
    'API-AUTH-ADMIN-INVITE-008: on a French-only app, the default invitation email is written in French and names the inviter, and it still carries the accept-invitation link',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signIn, mailpit }) => {
      // GIVEN: Atelier Lumen, French only, sending the default invitation
      await startServerWithSchema(frenchOnlyStudio, { adminBootstrap: STUDIO_ADMIN })
      await signIn({ email: STUDIO_ADMIN.email, password: STUDIO_ADMIN.password })

      // WHEN: Hélène invites Bastien
      const invitee = mailpit.email('bastien')
      const sent = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: invitee, name: 'Bastien Leroy', role: 'member' },
      })
      expect(sent.status()).toBe(200)

      // THEN: the invitation is French — subject, greeting, the inviter, the one-use warning
      const message = await mailpit.waitForEmail((m) => m.To.some((t) => t.Address === invitee))
      expect(message.Subject).toBe('Invitation à rejoindre atelier-lumen')
      expect(message.Text).toContain('Bonjour Bastien Leroy,')
      expect(message.Text).toContain('Hélène Martin vous invite à rejoindre atelier-lumen.')
      expect(message.Text).toContain('Ce lien ne fonctionne qu’une fois.')
      expect(message.Text).not.toContain('You are invited')
      expect(message.HTML).toContain('Hélène Martin vous invite à rejoindre atelier-lumen.')

      // AND: its link is still the accept-invitation link
      expect(message.Text).toMatch(/\/accept-invitation\?token=[A-Za-z0-9_-]+/)
    }
  )
})

test.describe('US-USER-MGMT-ADMIN-INVITATION-FLOW: an address that already belongs to a member is refused on its field', () => {
  test(
    'API-AUTH-ADMIN-INVITE-009: inviting an address that already belongs to a member names the email as the field refused, in the inviting admin’s console language',
    { tag: ['@spec', '@domain:user-mgmt'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: Lucie, already a member, and an admin whose console is in English
      await startServerWithSchema(
        { name: 'atelier-lumen-team', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )
      await signUp({
        email: 'lucie.moreau@example.com',
        password: 'LuciePass123!',
        name: 'Lucie Moreau',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the admin invites Lucie's address
      const refused = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: 'lucie.moreau@example.com', name: 'Lucie Moreau', role: 'member' },
      })

      // THEN: refused as before, and the email is named with what the admin can tell her
      expect(refused.status()).toBe(422)
      const body = (await refused.json()) as {
        code: string
        errors?: ReadonlyArray<{ field: string; message: string }>
      }
      expect(body.code).toBe('EMAIL_ALREADY_REGISTERED')
      expect(body.errors).toEqual([
        {
          field: 'email',
          message:
            'This address already belongs to a member. They can reset their password from the sign-in page.',
        },
      ])

      // WHEN: the admin switches the console to French and invites her again
      const french = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(french.status()).toBe(200)
      const again = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: 'lucie.moreau@example.com', name: 'Lucie Moreau', role: 'member' },
      })

      // THEN: the same field is named, in French
      expect(again.status()).toBe(422)
      expect(((await again.json()) as { errors?: unknown }).errors).toEqual([
        {
          field: 'email',
          message:
            'Cette adresse appartient déjà à un membre. Il peut réinitialiser son mot de passe depuis la page de connexion.',
        },
      ])
    }
  )
})
