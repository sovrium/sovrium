/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the invitation page scope and the sign-in-way gates
 *
 * User Story: US-PAGES-ACCOUNT-INVITATION-AND-SIGN-IN-WAYS
 * Sources: src/domain/models/app/pages/invitation.ts,
 *          src/domain/models/app/pages/requires.ts (the auth.* capabilities)
 *
 * An invitation link opens the app's OWN accept page: it prints who invited
 * whom from `$invitation.*`, then accepts or declines with the token read from
 * the address. The token is taken from a real invitation email (Mailpit), so
 * the page is exercised exactly as an invitee reaches it. The sign-in page
 * draws only the ways the app offers, gated by `visibility.declares`.
 */

const PASSWORD = 'Reliure-2026-Atelier'

const invitationApp = {
  name: 'atelier-marceau',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  pages: [
    {
      name: 'invite',
      path: '/invite',
      meta: { lang: 'en-GB', title: 'Invitation', description: 'Join the workspace' },
      invitation: {},
      components: [
        {
          type: 'text',
          element: 'h1',
          content: '$invitation.inviter.name invited you to $invitation.workspace',
        },
        { type: 'text', element: 'p', content: 'You will join as $invitation.role.' },
        { type: 'text', element: 'p', content: 'This invitation is $invitation.status.' },
        {
          type: 'form',
          props: { id: 'accept' },
          action: {
            type: 'auth',
            method: 'acceptInvitation',
            submitLabel: 'Accept and join',
            onSuccess: { navigate: '/welcome' },
          },
        },
        {
          type: 'form',
          props: { id: 'decline' },
          action: { type: 'auth', method: 'declineInvitation', submitLabel: 'Decline' },
        },
      ],
    },
    {
      name: 'welcome',
      path: '/welcome',
      meta: { lang: 'en-GB', title: 'Welcome', description: 'Signed in' },
      components: [{ type: 'text', element: 'h1', content: 'Welcome to the workshop' }],
    },
  ],
}

/** Invite Lucie as the bootstrap admin and return the app-relative accept path. */
const inviteLucie = async (
  page: Page,
  mailpit: {
    email: (name: string) => string
    waitForEmail: (
      predicate: (m: { To: readonly { Address: string }[]; Text: string }) => boolean
    ) => Promise<{ Text: string }>
  }
): Promise<string> => {
  await page.request.post('/api/auth/admin/invite-user', {
    data: { email: mailpit.email('lucie'), name: 'Lucie Fabre', role: 'member' },
  })
  const email = await mailpit.waitForEmail((m) =>
    m.To.some((t) => t.Address === mailpit.email('lucie'))
  )
  const token = email.Text.match(/[?&](?:token|invite)=([A-Za-z0-9_-]+)/)?.[1]
  expect(token).toBeDefined()
  await page.request.post('/api/auth/sign-out')
  await page.context().clearCookies()
  return `/invite?token=${token}`
}

/** A sign-in page whose alternatives are each gated on the way that needs them. */
const signInApp = (auth: Record<string, unknown>) => ({
  name: 'atelier-marceau',
  auth: { strategies: [{ type: 'emailAndPassword' as const }], ...auth },
  pages: [
    {
      name: 'sign-in',
      path: '/sign-in',
      meta: { lang: 'en-GB', title: 'Sign in', description: 'Sign in' },
      components: [
        { type: 'form', action: { type: 'auth', method: 'login', strategy: 'email' } },
        {
          type: 'form',
          visibility: { declares: 'auth.passkeys' },
          action: { type: 'auth', method: 'login', strategy: 'passkey' },
        },
        {
          type: 'form',
          visibility: { declares: 'auth.magicLink' },
          action: {
            type: 'auth',
            method: 'login',
            strategy: 'magicLink',
            submitLabel: 'Send me a link',
          },
        },
        {
          type: 'link',
          visibility: { declares: 'auth.signUp' },
          props: { href: '/sign-up' },
          content: 'Create an account',
        },
      ],
    },
  ],
})

/** The form a reader fills to be emailed a reset link. */
const RESET_REQUEST_FORM = {
  type: 'form',
  action: { type: 'auth', method: 'resetPassword', submitLabel: 'Send reset link' },
} as const

/**
 * A sign-in page whose "Forgot password?" link is gated on `auth.passwordReset`,
 * a help page that requires it, and — depending on `reset` — a /reset-password
 * page drawing the reset request form inline, through a named template, or not
 * at all.
 */
const passwordResetApp = (reset: 'none' | 'inline' | 'template') =>
  ({
    name: 'atelier-marceau',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    components:
      reset === 'template'
        ? [{ name: 'reset-request', type: 'container' as const, children: [RESET_REQUEST_FORM] }]
        : [],
    pages: [
      {
        name: 'sign-in',
        path: '/sign-in',
        meta: { lang: 'en-GB', title: 'Sign in', description: 'Sign in' },
        components: [
          { type: 'text', element: 'h1', content: 'Sign in' },
          { type: 'form', action: { type: 'auth', method: 'login', strategy: 'email' } },
          {
            type: 'link',
            visibility: { declares: 'auth.passwordReset' },
            props: { href: '/reset-password' },
            content: 'Forgot password?',
          },
          {
            type: 'text',
            element: 'p',
            visibility: { unlessDeclares: 'auth.passwordReset' },
            content: 'Forgot your password? Ask your administrator.',
          },
        ],
      },
      {
        name: 'account-help',
        path: '/account-help',
        requires: ['auth.passwordReset'],
        meta: { lang: 'en-GB', title: 'Account help', description: 'Getting back in' },
        components: [{ type: 'text', element: 'h1', content: 'Locked out?' }],
      },
      ...(reset === 'none'
        ? []
        : [
            {
              name: 'reset-password',
              path: '/reset-password',
              meta: { lang: 'en-GB', title: 'Reset your password', description: 'Reset' },
              components: [
                reset === 'template' ? { component: 'reset-request' } : RESET_REQUEST_FORM,
              ],
            },
          ]),
    ],
  }) as const

test.describe('US-PAGES-ACCOUNT-INVITATION-AND-SIGN-IN-WAYS: Invitation page and sign-in ways', () => {
  test(
    'APP-PAGES-ACCOUNT-INVITATION-001: should print who invited the reader, to what and as which role, from the token in the address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, mailpit, page }) => {
      // GIVEN: Inès invites Lucie as a member
      await startServerWithSchema(invitationApp)
      await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      const path = await inviteLucie(page, mailpit)

      // WHEN: Lucie opens the link
      await page.goto(path)

      // THEN: the page names the inviter, the workspace and the role (how the
      // workspace reads is APP-PAGES-ACCOUNT-INVITATION-008's)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        /^Inès Garnier invited you to \S/
      )
      await expect(page.getByText('You will join as member.')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ACCOUNT-INVITATION-002: should create the invitee’s account and sign her in when she accepts',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, mailpit, page }) => {
      // GIVEN: Lucie on her invitation page
      await startServerWithSchema(invitationApp)
      await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      await page.goto(await inviteLucie(page, mailpit))

      // WHEN: she chooses a password and accepts
      await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
      await page.getByRole('button', { name: 'Accept and join' }).click()

      // THEN: she is signed in as herself, as a member
      await expect(page).toHaveURL(/\/welcome$/)
      const session = await page.request.get('/api/auth/get-session')
      const body = (await session.json()) as { user?: { email: string; role?: string } }
      expect(body.user?.email).toBe(mailpit.email('lucie'))
      expect(body.user?.role).toBe('member')
    }
  )

  test(
    'APP-PAGES-ACCOUNT-INVITATION-003: should end the invitation when the invitee declines, and say a reused link is no longer valid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, mailpit, page }) => {
      // GIVEN: Lucie on her invitation page
      await startServerWithSchema(invitationApp)
      await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      const path = await inviteLucie(page, mailpit)
      await page.goto(path)

      // WHEN: she declines
      await page.getByRole('button', { name: 'Decline' }).click()
      await expect(page.getByRole('status')).toContainText(/declined/i)

      // THEN: the same link no longer offers to accept, says it is not valid,
      // and no longer names who sent it
      await page.goto(path)
      await expect(page.getByRole('button', { name: 'Accept and join' })).toHaveCount(0)
      await expect(page.getByText('This invitation is invalid.')).toBeVisible()
      await expect(page.getByRole('heading', { level: 1 })).not.toContainText('Inès Garnier')
    }
  )

  test(
    'APP-PAGES-ACCOUNT-INVITATION-004: should reveal nothing about an invitation when the token matches none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, mailpit, page }) => {
      // GIVEN: a real invitation from Inès exists, so there is a name, a
      // workspace and a role the page could leak
      await startServerWithSchema(invitationApp)
      await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      await inviteLucie(page, mailpit)

      // WHEN: the page is opened with a made-up token
      await page.goto('/invite?token=not-a-real-token-123')

      // THEN: the author's words are kept and every reference is empty — no
      // inviter, no workspace, no role — and nothing can be accepted
      const heading = page.getByRole('heading', { level: 1 })
      await expect(heading).toHaveText('invited you to')
      await expect(heading).not.toContainText('Inès Garnier')
      await expect(heading).not.toContainText('atelier-marceau')
      await expect(page.getByText('You will join as .', { exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Accept and join' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-ACCOUNT-SIGN-IN-WAYS-001: should draw only the sign-in ways and the sign-up link the app offers',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app with passkeys on, no magic link, and sign-up closed
      await startServerWithSchema(signInApp({ passkeys: true, allowSignUp: false }))

      // WHEN: the sign-in page loads
      await page.goto('/sign-in')

      // THEN: the passkey button is drawn; the magic link and the sign-up link are absent
      await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Send me a link' })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Create an account' })).toHaveCount(0)

      // WHEN: the app offers a magic link and opens sign-up instead
      await startServerWithSchema(
        signInApp({
          strategies: [{ type: 'emailAndPassword' as const }, { type: 'magicLink' as const }],
        })
      )
      await page.goto('/sign-in')

      // THEN: the link form and the sign-up link appear, the passkey button does not
      await expect(page.getByRole('button', { name: 'Send me a link' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Create an account' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-ACCOUNT-SIGN-IN-WAYS-002: should draw the forgot-password link only when a page of the app asks for a reset link, and serve the pages that require it only then',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an email-and-password app with no page asking for a reset link
      await startServerWithSchema(passwordResetApp('none'))

      // WHEN: the sign-in page loads
      await page.goto('/sign-in')

      // THEN: no "Forgot password?" link is drawn — it would lead to a 404 —
      // and the honest alternative is drawn instead
      await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Forgot password?' })).toHaveCount(0)
      await expect(page.getByText('Forgot your password? Ask your administrator.')).toBeVisible()

      // AND: a page that requires the capability is not registered
      const unmet = await page.request.get('/account-help')
      expect(unmet.status()).toBe(404)

      // WHEN: the app places the reset request form on /reset-password, through a
      // named template — the way an installed block places it
      await startServerWithSchema(passwordResetApp('template'))
      await page.goto('/sign-in')

      // THEN: the link is drawn, the alternative is gone, and following the link
      // opens the page that asks for the reset link
      await expect(page.getByText('Forgot your password? Ask your administrator.')).toHaveCount(0)
      await page.getByRole('link', { name: 'Forgot password?' }).click()
      await expect(page).toHaveURL(/\/reset-password$/)
      await expect(page.getByRole('button', { name: 'Send reset link' })).toBeVisible()

      // AND: the page that requires the capability is now served
      const met = await page.request.get('/account-help')
      expect(met.status()).toBe(200)

      // WHEN: the same form is written inline on the page rather than through a template
      await startServerWithSchema(passwordResetApp('inline'))
      await page.goto('/sign-in')

      // THEN: the link is drawn all the same
      await expect(page.getByRole('link', { name: 'Forgot password?' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ACCOUNT-INVITATION-005: should accept and decline an invitation read from the query key the page declares',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, signIn, mailpit, page }) => {
      // GIVEN: the invitation page reads its token from `?invite=` rather than `?token=`
      const app = {
        ...invitationApp,
        pages: invitationApp.pages.map((entry) =>
          entry.name === 'invite' ? { ...entry, invitation: { param: 'invite' } } : entry
        ),
      }
      await startServerWithSchema(app)
      const admin = { email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' }
      await createAuthenticatedAdmin(admin)
      const lucie = (await inviteLucie(page, mailpit)).replace('?token=', '?invite=')

      // AND (control): the page resolves the invitation from that key
      await page.goto(lucie)
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Inès Garnier')

      // WHEN: Lucie chooses a password and accepts
      await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
      await page.getByRole('button', { name: 'Accept and join' }).click()

      // THEN: she is signed in as herself
      await expect(page).toHaveURL(/\/welcome$/)
      const session = await page.request.get('/api/auth/get-session')
      expect(((await session.json()) as { user?: { email: string } }).user?.email).toBe(
        mailpit.email('lucie')
      )

      // GIVEN: a second invitation, for Marc, opened from the same key
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      await signIn({ email: admin.email, password: admin.password })
      await page.request.post('/api/auth/admin/invite-user', {
        data: { email: mailpit.email('marc'), name: 'Marc Lefèvre', role: 'member' },
      })
      const mail = await mailpit.waitForEmail((m) =>
        m.To.some((t) => t.Address === mailpit.email('marc'))
      )
      const token = mail.Text.match(/[?&](?:token|invite)=([A-Za-z0-9_-]+)/)?.[1] ?? ''
      expect(token).toMatch(/^[A-Za-z0-9_-]{16,}$/)
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      await page.goto(`/invite?invite=${token}`)

      // WHEN: Marc declines
      await page.getByRole('button', { name: 'Decline' }).click()

      // THEN: the decline is confirmed, and the link no longer offers to accept
      await expect(page.getByRole('status')).toContainText(/declined/i)
      await page.goto(`/invite?invite=${token}`)
      await expect(page.getByText('This invitation is invalid.')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ACCOUNT-INVITATION-REGRESSION: an invitee reads her invitation, accepts it, and a forged link reveals nothing',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
      mailpit,
      page,
    }) => {
      await test.step('APP-PAGES-ACCOUNT-SIGN-IN-WAYS-001: only the offered ways are drawn', async () => {
        await startServerWithSchema(signInApp({ passkeys: true, allowSignUp: false }))
        await page.goto('/sign-in')
        await expect(page.getByRole('link', { name: 'Create an account' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-ACCOUNT-INVITATION-004: an unknown token reveals nothing', async () => {
        await startServerWithSchema(invitationApp)
        await page.goto('/invite?token=not-a-real-token-123')
        await expect(page.getByRole('button', { name: 'Accept and join' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-ACCOUNT-INVITATION-001: the invitation is described', async () => {
        await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
        await page.goto(await inviteLucie(page, mailpit))
        await expect(page.getByText('You will join as member.')).toBeVisible()
      })

      await test.step('APP-PAGES-ACCOUNT-INVITATION-002: accepting signs the invitee in', async () => {
        await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
        await page.getByRole('button', { name: 'Accept and join' }).click()
        await expect(page).toHaveURL(/\/welcome$/)
      })

      await test.step('APP-PAGES-ACCOUNT-INVITATION-003: a used link is no longer valid', async () => {
        await page.goBack()
        await page.reload()
        await expect(page.getByRole('button', { name: 'Accept and join' })).toHaveCount(0)
        await expect(page.getByText('This invitation is invalid.')).toBeVisible()
      })

      // The status steps run on a page that prints only the status and the
      // address, with two fresh invitations sent by the same admin.
      await startServerWithSchema(statusApp)
      await page.context().clearCookies()
      await signIn({ email: 'ines@marceau.example', password: 'TestPassword123!' })
      const chloe = await inviteMember(page, mailpit, 'chloe')
      const marc = await inviteMember(page, mailpit, 'marc')
      await signOutAdmin(page)

      await test.step('APP-PAGES-ACCOUNT-INVITATION-STATUS-001: pending, expired, and invalid for a forged token', async () => {
        await page.goto(`/invite?token=${marc}`)
        await expect(statusLine(page, 'pending')).toBeVisible()
        await executeQuery(LAPSE_INVITATION, [`invitation:${chloe}`])
        await page.goto(`/invite?token=${chloe}`)
        await expect(statusLine(page, 'expired')).toBeVisible()
        await page.goto('/invite?token=not-a-real-token-123')
        await expect(statusLine(page, 'invalid')).toBeVisible()
      })

      await test.step('APP-PAGES-ACCOUNT-INVITATION-STATUS-002: each link reads its own invitation, and no shared cache keeps it', async () => {
        const again = await page.request.get(`/invite?token=${chloe}`)
        expect(again.headers()['cache-control'] ?? '').not.toContain('public')
        await page.goto(`/invite?token=${marc}`)
        await expect(
          page.getByText(`Sent to ${mailpit.email('marc')}`, { exact: true })
        ).toBeVisible()
        await expect(page.getByText(mailpit.email('chloe'))).toHaveCount(0)
      })

      // The renamed-key steps run on the invitation page reading `?invite=`.
      await startServerWithSchema({
        ...invitationApp,
        pages: invitationApp.pages.map((entry) =>
          entry.name === 'invite' ? { ...entry, invitation: { param: 'invite' } } : entry
        ),
      })
      await page.context().clearCookies()
      await signIn({ email: 'ines@marceau.example', password: 'TestPassword123!' })
      const rose = await inviteMember(page, mailpit, 'rose')
      await signOutAdmin(page)

      await test.step('APP-PAGES-ACCOUNT-INVITATION-REGRESSION-3: an invitee answers from a link whose token key the page renamed', async () => {
        await page.goto(`/invite?invite=${rose}`)
        await expect(page.getByRole('heading', { level: 1 })).toContainText('Inès Garnier')
      })

      await test.step('APP-PAGES-ACCOUNT-INVITATION-005: accept reads the declared key', async () => {
        await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
        await page.getByRole('button', { name: 'Accept and join' }).click()
        await expect(page).toHaveURL(/\/welcome$/)
      })

      // The link and deadline steps run on the /join page, which prints the
      // workspace and the deadline for a fresh invitee.
      await startServerWithSchema(joinApp({ lang: 'en-GB' }))
      await page.context().clearCookies()
      await signIn({ email: 'ines@marceau.example', password: 'TestPassword123!' })
      const lea = mailpit.email('lea')
      await page.request.post('/api/auth/admin/invite-user', {
        data: { email: lea, name: 'Léa Fabre', role: 'member' },
      })
      const link = await invitationLinkTo(mailpit, lea)
      const token = link.match(/token=([A-Za-z0-9_-]+)/)?.[1] ?? ''
      await signOutAdmin(page)

      await test.step('APP-PAGES-ACCOUNT-INVITATION-006: the email links to the declared page', async () => {
        expect(link).toMatch(/^\/join\?token=[A-Za-z0-9_-]{16,}$/)
      })

      await test.step('APP-PAGES-ACCOUNT-INVITATION-008: the workspace reads in display form', async () => {
        await page.goto(link)
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Join Atelier Marceau')
      })

      await test.step('APP-PAGES-ACCOUNT-INVITATION-009: the deadline reads as a date and a relative time', async () => {
        const deadline = await setDeadline(executeQuery, token, '3 days 2 hours')
        await page.goto(link)
        await expect(
          page.getByText(`Deadline: ${longDate(deadline, 'en-GB')}`, { exact: true })
        ).toBeVisible()
        await expect(page.getByText('Closes in 3 days', { exact: true })).toBeVisible()
      })

      await test.step('APP-PAGES-ACCOUNT-INVITATION-007: the link carries the key the page declares', async () => {
        await startServerWithSchema(joinApp({ param: 'invite' }))
        await signIn({ email: 'ines@marceau.example', password: 'TestPassword123!' })
        const hugo = mailpit.email('hugo')
        await page.request.post('/api/auth/admin/invite-user', {
          data: { email: hugo, name: 'Hugo Lefèvre', role: 'member' },
        })
        expect(await invitationLinkTo(mailpit, hugo)).toMatch(/^\/join\?invite=[A-Za-z0-9_-]{16,}$/)
      })

      await test.step('APP-PAGES-ACCOUNT-INVITATION-010: a French page prints the deadline in French', async () => {
        await startServerWithSchema(joinApp({ lang: 'fr-FR' }))
        await page.context().clearCookies()
        await signIn({ email: 'ines@marceau.example', password: 'TestPassword123!' })
        const nina = await inviteMember(page, mailpit, 'nina')
        await signOutAdmin(page)
        await setDeadline(executeQuery, nina, '3 days 2 hours')
        await page.goto(`/join?token=${nina}`)
        await expect(page.getByText('Closes dans 3 jours', { exact: true })).toBeVisible()
      })

      await test.step('APP-PAGES-ACCOUNT-INVITATION-011: $invitation.role.isAdminTier tells a custom role reaching the console from a member role', async () => {
        await startServerWithSchema(consoleBoundApp, { freshDatabase: true })
        await page.context().clearCookies()
        await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
        const lead = await inviteAs(page, mailpit, 'lea', 'studio-lead')
        const apprentice = await inviteAs(page, mailpit, 'paul', 'apprentice')
        await signOutAdmin(page)
        const consoleLine = page.getByText('Once you accept, you will open the operator console.', {
          exact: true,
        })
        const workshopLine = page.getByText('Once you accept, you will open the workshop.', {
          exact: true,
        })
        await page.goto(`/join?token=${lead}`)
        await expect(page.getByText('Console access: true', { exact: true })).toBeVisible()
        await expect(consoleLine).toBeVisible()
        await expect(workshopLine).toHaveCount(0)
        await page.goto(`/join?token=${apprentice}`)
        await expect(page.getByText('Console access: false', { exact: true })).toBeVisible()
        await expect(workshopLine).toBeVisible()
        await expect(consoleLine).toHaveCount(0)
      })

      await test.step('APP-PAGES-ACCOUNT-INVITATION-013: the inviter’s name fills the page title and never a script or a style the page declares', async () => {
        await runInvitation013({
          startServerWithSchema: (app) => startServerWithSchema(app, { freshDatabase: true }),
          createAuthenticatedAdmin,
          mailpit,
          page,
        })

        // AND: the declared style keeps its reference unfilled too
        const styles = await page
          .locator('head style')
          .evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ''))
        expect(styles.filter((css) => css.includes('.invite-note'))).toEqual([
          '.invite-note { color: rgb(1, 2, 3) } /* $invitation.inviter.name */',
        ])
      })

      await test.step('APP-PAGES-ACCOUNT-INVITATION-012: an inviter’s name written as markup reads as the words she typed', async () => {
        await runInvitation012({
          startServerWithSchema: (app) => startServerWithSchema(app, { freshDatabase: true }),
          createAuthenticatedAdmin,
          mailpit,
          page,
        })
        await expect(page.locator('img[src="x"]')).toHaveCount(0)
      })

      // Story 2: the invitation's status
      {
        await test.step('APP-PAGES-ACCOUNT-INVITATION-REGRESSION-5: a sign-in page offers a password reset only when the app has somewhere to ask for one', async () => {
          await startServerWithSchema(passwordResetApp('none'), { freshDatabase: true })
          await page.goto('/sign-in')
          await expect(page.getByRole('link', { name: 'Forgot password?' })).toHaveCount(0)
          expect((await page.request.get('/account-help')).status()).toBe(404)
        })

        await test.step('APP-PAGES-ACCOUNT-SIGN-IN-WAYS-002: the forgot-password link follows the reset page', async () => {
          await startServerWithSchema(passwordResetApp('template'))
          await page.goto('/sign-in')
          await page.getByRole('link', { name: 'Forgot password?' }).click()
          await expect(page.getByRole('button', { name: 'Send reset link' })).toBeVisible()
          expect((await page.request.get('/account-help')).status()).toBe(200)
        })
      }
    }
  )
})

/**
 * `$invitation.status` on an invitation page
 *
 * User Story: US-PAGES-ACCOUNT-INVITATION-AND-SIGN-IN-WAYS
 * Source: src/domain/models/app/pages/invitation.ts
 *
 * The status reads one of three values: `pending` for a live invitation,
 * `expired` for one whose deadline has passed, and `invalid` for a token that
 * names no outstanding invitation. The expiry is driven through the stored
 * invitation (`auth.verification`, identifier `invitation:<token>`), never by
 * waiting, and the token is taken from the real invitation email.
 */

const statusApp = {
  name: 'atelier-marceau',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  pages: [
    {
      name: 'invite',
      path: '/invite',
      meta: { lang: 'en-GB', title: 'Invitation', description: 'Join the workspace' },
      invitation: {},
      components: [
        { type: 'text', element: 'h1', content: 'Your invitation' },
        { type: 'text', element: 'p', content: 'This invitation is $invitation.status.' },
        { type: 'text', element: 'p', content: 'Sent to $invitation.email' },
      ],
    },
  ],
}

interface Mailbox {
  readonly email: (name: string) => string
  readonly waitForEmail: (
    predicate: (m: { To: readonly { Address: string }[]; Text: string }) => boolean
  ) => Promise<{ Text: string }>
}

/** Invite `name` as the signed-in admin and return the token her email carries. */
const inviteMember = async (page: Page, mailpit: Mailbox, name: string): Promise<string> => {
  await page.request.post('/api/auth/admin/invite-user', {
    data: { email: mailpit.email(name), name, role: 'member' },
  })
  const email = await mailpit.waitForEmail((m) =>
    m.To.some((t) => t.Address === mailpit.email(name))
  )
  const token = email.Text.match(/[?&](?:token|invite)=([A-Za-z0-9_-]+)/)?.[1]
  expect(token).toBeDefined()
  return token as string
}

/** Sign the admin out, so every visit below is the invitee's. */
const signOutAdmin = async (page: Page): Promise<void> => {
  await page.request.post('/api/auth/sign-out')
  await page.context().clearCookies()
}

/** SQL that moves an invitation's deadline an hour into the past. */
const LAPSE_INVITATION = `UPDATE auth.verification SET expires_at = TIMESTAMP '2020-01-01 00:00:00' WHERE identifier = $1`

const statusLine = (page: Page, status: string) =>
  page.getByText(`This invitation is ${status}.`, { exact: true })

test.describe('US-PAGES-ACCOUNT-INVITATION-AND-SIGN-IN-WAYS: the status an invitation page prints', () => {
  test(
    'APP-PAGES-ACCOUNT-INVITATION-STATUS-001: should print pending for a live invitation, expired for one whose deadline has passed, and invalid for a token that names none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, mailpit, page, executeQuery }) => {
      // GIVEN: Inès invites Lucie and Marc, and Lucie's invitation lapses
      // before she opens it
      await startServerWithSchema(statusApp)
      await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      const lucie = await inviteMember(page, mailpit, 'lucie')
      const marc = await inviteMember(page, mailpit, 'marc')
      await signOutAdmin(page)
      await executeQuery(LAPSE_INVITATION, [`invitation:${lucie}`])

      // WHEN: Marc opens his link in time
      await page.goto(`/invite?token=${marc}`)
      // THEN: his invitation is pending
      await expect(statusLine(page, 'pending')).toBeVisible()

      // WHEN: Lucie opens hers after its deadline
      await page.goto(`/invite?token=${lucie}`)
      // THEN: hers is expired
      await expect(statusLine(page, 'expired')).toBeVisible()

      // WHEN: a made-up token is opened
      await page.goto('/invite?token=not-a-real-token-123')
      // THEN: the invitation is invalid
      await expect(statusLine(page, 'invalid')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ACCOUNT-INVITATION-STATUS-002: should answer each invitation link with its own invitation, read afresh, and never let a shared cache keep the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, mailpit, page }) => {
      // GIVEN: Inès invites Lucie and Marc
      await startServerWithSchema(statusApp)
      await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      const lucie = await inviteMember(page, mailpit, 'lucie')
      const marc = await inviteMember(page, mailpit, 'marc')
      await signOutAdmin(page)

      // WHEN: Lucie opens her link
      const first = await page.request.get(`/invite?token=${lucie}`)

      // THEN: the page, which names her, is not stored by a shared cache
      expect(first.headers()['cache-control'] ?? '').not.toContain('public')

      // WHEN: Marc opens his link right after
      await page.goto(`/invite?token=${marc}`)

      // THEN: he reads his own invitation, never Lucie's
      await expect(
        page.getByText(`Sent to ${mailpit.email('marc')}`, { exact: true })
      ).toBeVisible()
      await expect(page.getByText(mailpit.email('lucie'))).toHaveCount(0)
    }
  )
})

/**
 * Where an invitation email sends the invitee, and how the page prints the
 * workspace and the deadline
 *
 * User Story: US-PAGES-ACCOUNT-INVITATION-AND-SIGN-IN-WAYS
 * Source: src/domain/models/app/pages/invitation.ts
 *
 * The page an app declares with `invitation` is the page its invitation emails
 * open: its own path, and the query key `invitation.param` names. An app that
 * declares none keeps the built-in `/accept-invitation`
 * (API-AUTH-ADMIN-INVITE-003). `$invitation.workspace` reads like `$app.label`,
 * and `$invitation.expiresAt` is a date a reader understands, in the page's
 * language, with `.relative` and `.iso` beside it.
 */

/** A join page at `/join` printing the workspace and the deadline, in `lang`. */
const joinApp = (options: { readonly lang?: string; readonly param?: string } = {}) => ({
  name: 'atelier-marceau',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  pages: [
    {
      name: 'join',
      path: '/join',
      meta: {
        lang: options.lang ?? 'en-GB',
        title: 'Join the workshop',
        description: 'Accept your invitation',
      },
      invitation: options.param === undefined ? {} : { param: options.param },
      components: [
        { type: 'text', element: 'h1', content: 'Join $invitation.workspace' },
        { type: 'text', element: 'p', content: 'Status: $invitation.status' },
        { type: 'text', element: 'p', content: 'Deadline: $invitation.expiresAt' },
        { type: 'text', element: 'p', content: 'Closes $invitation.expiresAt.relative' },
        { type: 'text', element: 'p', content: 'Machine deadline: $invitation.expiresAt.iso' },
      ],
    },
  ],
})

/** One delivered message, as far as these specs read it. */
interface DeliveredEmail {
  readonly ID: string
  readonly To: readonly { readonly Address: string }[]
  readonly Text: string
}

/** A mailbox whose messages carry their id, so a resend can be told from the original. */
interface IdMailbox {
  readonly email: (name: string) => string
  readonly waitForEmail: (predicate: (m: DeliveredEmail) => boolean) => Promise<DeliveredEmail>
}

/** The path and query the first matching invitation email to `to` links to, and that email's id. */
const invitationEmailTo = async (
  mailpit: IdMailbox,
  to: string,
  except?: string
): Promise<{ readonly link: string; readonly id: string }> => {
  const email = await mailpit.waitForEmail(
    (m) => m.To.some((t) => t.Address === to) && m.ID !== except
  )
  const url = email.Text.match(/https?:\/\/\S+/)?.[0]
  expect(url, 'the invitation email carries a link').toBeDefined()
  const parsed = new URL(url as string)
  return { link: `${parsed.pathname}${parsed.search}`, id: email.ID }
}

/** The path and query the invitation email to `to` links to. */
const invitationLinkTo = async (mailpit: IdMailbox, to: string): Promise<string> =>
  (await invitationEmailTo(mailpit, to)).link

/** Move the invitation for `token` to `NOW() + interval` and return its new deadline. */
const setDeadline = async (
  executeQuery: ExecuteQueryFn,
  token: string,
  interval: string
): Promise<Date> => {
  const result = await executeQuery(
    `UPDATE auth.verification SET expires_at = NOW() + $2::interval
     WHERE identifier = $1 RETURNING expires_at`,
    [`invitation:${token}`, interval]
  )
  const row = result.rows[0] as { readonly expires_at: Date | string } | undefined
  expect(row, 'the invitation row exists').toBeDefined()
  return new Date((row as { readonly expires_at: Date | string }).expires_at)
}

/** `date` the way the deadline line prints it: a long date in the instance zone (UTC here). */
const longDate = (date: Date, lang: string): string =>
  new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeZone: 'UTC' }).format(date)

test.describe('US-PAGES-ACCOUNT-INVITATION-AND-SIGN-IN-WAYS: the link an invitation email carries', () => {
  test(
    'APP-PAGES-ACCOUNT-INVITATION-006: should link the invitation email, and its resend, to the page the app declares for invitations',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, mailpit, page }) => {
      // GIVEN: the workshop's invitation page lives at /join, and Inès invites Lucie
      await startServerWithSchema(joinApp())
      await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      const lucie = mailpit.email('lucie')
      await page.request.post('/api/auth/admin/invite-user', {
        data: { email: lucie, name: 'Lucie Fabre', role: 'member' },
      })

      // WHEN: Lucie's email arrives
      const first = await invitationEmailTo(mailpit, lucie)
      const link = first.link

      // THEN: it opens /join with her token, not the built-in page
      expect(link).toMatch(/^\/join\?token=[A-Za-z0-9_-]{16,}$/)

      // WHEN: Inès resends it from the list of pending invitations
      const listed = (await (await page.request.get('/api/admin/invitations')).json()) as {
        readonly items?: readonly { readonly id: string; readonly email: string }[]
      }
      const id = (listed.items ?? []).find((row) => row.email === lucie)?.id
      expect(id).toBeDefined()
      const resent = await page.request.post(`/api/admin/invitations/${id}/resend`)
      expect(resent.ok()).toBe(true)

      // THEN: the resent email opens /join too
      const again = await invitationEmailTo(mailpit, lucie, first.id)
      expect(again.link).toMatch(/^\/join\?token=[A-Za-z0-9_-]{16,}$/)

      // AND: following the link shows Lucie her pending invitation
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      await page.goto(link)
      await expect(page.getByText('Status: pending', { exact: true })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ACCOUNT-INVITATION-007: should carry the token under the query key the invitation page declares',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, mailpit, page }) => {
      // GIVEN: the /join page reads its token from `?invite=`, and Inès invites Marc
      await startServerWithSchema(joinApp({ param: 'invite' }))
      await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      const marc = mailpit.email('marc')
      await page.request.post('/api/auth/admin/invite-user', {
        data: { email: marc, name: 'Marc Lefèvre', role: 'member' },
      })

      // WHEN: Marc follows the link in his email
      const link = await invitationLinkTo(mailpit, marc)
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      await page.goto(link)

      // THEN: the link names the key the page reads, and the page finds his invitation
      expect(link).toMatch(/^\/join\?invite=[A-Za-z0-9_-]{16,}$/)
      await expect(page.getByText('Status: pending', { exact: true })).toBeVisible()
    }
  )
})

test.describe('US-PAGES-ACCOUNT-INVITATION-AND-SIGN-IN-WAYS: the workspace and the deadline an invitation page prints', () => {
  test(
    'APP-PAGES-ACCOUNT-INVITATION-008: should name the workspace the way $app.label does, not by its config slug',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, mailpit, page }) => {
      // GIVEN: an app named `atelier-marceau`, and an invitation for Lucie
      await startServerWithSchema(joinApp())
      await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      const lucie = mailpit.email('lucie')
      await page.request.post('/api/auth/admin/invite-user', {
        data: { email: lucie, name: 'Lucie Fabre', role: 'member' },
      })
      const token = (await invitationLinkTo(mailpit, lucie)).match(/token=([A-Za-z0-9_-]+)/)?.[1]
      await signOutAdmin(page)

      // WHEN: Lucie opens her invitation
      await page.goto(`/join?token=${token}`)

      // THEN: the heading names the workspace in display form
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Join Atelier Marceau')

      // AND: a link that names no invitation still names nothing
      await page.goto('/join?token=not-a-real-token-123')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Join')
    }
  )

  test(
    'APP-PAGES-ACCOUNT-INVITATION-009: should print the deadline as a date and as a relative time in the page language, and keep the instant under .iso',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, mailpit, page, executeQuery }) => {
      // GIVEN: an English invitation page, and Lucie's invitation closing in
      // three days and two hours
      await startServerWithSchema(joinApp({ lang: 'en-GB' }))
      await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      const lucie = await inviteMember(page, mailpit, 'lucie')
      const marc = await inviteMember(page, mailpit, 'marc')
      await signOutAdmin(page)
      const deadline = await setDeadline(executeQuery, lucie, '3 days 2 hours')

      // WHEN: Lucie opens her invitation
      await page.goto(`/join?token=${lucie}`)

      // THEN: the deadline reads as a date, and as a time from now
      await expect(
        page.getByText(`Deadline: ${longDate(deadline, 'en-GB')}`, { exact: true })
      ).toBeVisible()
      await expect(page.getByText('Closes in 3 days', { exact: true })).toBeVisible()

      // AND: the instant itself is still there for a machine to read
      const iso = (await page.getByText(/^Machine deadline: /).textContent())?.replace(
        'Machine deadline: ',
        ''
      )
      expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/)
      expect(Math.abs(new Date(iso as string).getTime() - deadline.getTime())).toBeLessThan(1000)

      // WHEN: Marc opens his after it closed two days ago
      const lapsed = await setDeadline(executeQuery, marc, '-2 days -2 hours')
      await page.goto(`/join?token=${marc}`)

      // THEN: the relative time says it is past
      await expect(page.getByText('Status: expired', { exact: true })).toBeVisible()
      await expect(page.getByText('Closes 2 days ago', { exact: true })).toBeVisible()
      await expect(
        page.getByText(`Deadline: ${longDate(lapsed, 'en-GB')}`, { exact: true })
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ACCOUNT-INVITATION-010: should print the deadline in the language a French invitation page is written in',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, mailpit, page, executeQuery }) => {
      // GIVEN: the same page written in French, and Chloé's invitation closing
      // in three days and two hours
      await startServerWithSchema(joinApp({ lang: 'fr-FR' }))
      await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      const chloe = await inviteMember(page, mailpit, 'chloe')
      await signOutAdmin(page)
      const deadline = await setDeadline(executeQuery, chloe, '3 days 2 hours')

      // WHEN: Chloé opens her invitation
      await page.goto(`/join?token=${chloe}`)

      // THEN: the date and the relative time read in French
      await expect(
        page.getByText(`Deadline: ${longDate(deadline, 'fr-FR')}`, { exact: true })
      ).toBeVisible()
      await expect(page.getByText('Closes dans 3 jours', { exact: true })).toBeVisible()
    }
  )
})

/**
 * Whether the invited role reaches the operator console
 *
 * Source: src/domain/models/app/pages/invitation-vars-service.ts
 *
 * An invitee whose role is admin-tier lands in the operator console once she
 * accepts; anyone else lands in the app. A page that reads `$invitation.role`
 * can only compare the role's NAME, so a custom role that reaches the console
 * — here `studio-lead`, the app's top role at level 80 — reads like a member.
 * `$invitation.role.isAdminTier` answers the question the engine itself asks.
 */
const consoleBoundApp = {
  name: 'atelier-marceau',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [
      { name: 'studio-lead', level: 80, description: 'Runs the workshop.' },
      { name: 'apprentice', level: 20, description: 'Learns the trade.' },
    ],
    defaultRole: 'apprentice',
  },
  pages: [
    {
      name: 'join',
      path: '/join',
      meta: { lang: 'en-GB', title: 'Join the workshop', description: 'Accept your invitation' },
      invitation: {},
      components: [
        { type: 'text', element: 'h1', content: 'You are invited as $invitation.role' },
        { type: 'text', element: 'p', content: 'Console access: $invitation.role.isAdminTier' },
        {
          type: 'text',
          element: 'p',
          content: 'Once you accept, you will open the operator console.',
          visibility: {
            condition: { field: '$invitation.role.isAdminTier', operator: 'eq', value: 'true' },
          },
        },
        {
          type: 'text',
          element: 'p',
          content: 'Once you accept, you will open the workshop.',
          visibility: {
            condition: { field: '$invitation.role.isAdminTier', operator: 'neq', value: 'true' },
          },
        },
      ],
    },
  ],
}

/** Invite `name` as `role` from the signed-in admin and return the token her email carries. */
const inviteAs = async (
  page: Page,
  mailpit: Mailbox,
  name: string,
  role: string
): Promise<string> => {
  const sent = await page.request.post('/api/auth/admin/invite-user', {
    data: { email: mailpit.email(name), name, role },
  })
  expect(sent.ok(), `inviting ${name} as ${role}`).toBe(true)
  const email = await mailpit.waitForEmail((m) =>
    m.To.some((t) => t.Address === mailpit.email(name))
  )
  const token = email.Text.match(/[?&](?:token|invite)=([A-Za-z0-9_-]+)/)?.[1]
  expect(token).toBeDefined()
  return token as string
}

test.describe('US-PAGES-ACCOUNT-INVITATION-AND-SIGN-IN-WAYS: whether the invited role reaches the operator console', () => {
  test(
    'APP-PAGES-ACCOUNT-INVITATION-011: should print $invitation.role.isAdminTier true for a custom role that reaches the operator console and false for a member role, so a visibility condition on it shows each invitee the line meant for her, and print nothing for a token that names no invitation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, mailpit, page }) => {
      // GIVEN: a workshop whose top role, studio-lead at level 80, reaches the
      // operator console without being named `admin`; Inès invites Lucie as a
      // studio lead and Marc as an apprentice
      await startServerWithSchema(consoleBoundApp)
      await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      const lucie = await inviteAs(page, mailpit, 'lucie', 'studio-lead')
      const marc = await inviteAs(page, mailpit, 'marc', 'apprentice')
      await signOutAdmin(page)

      const consoleLine = page.getByText('Once you accept, you will open the operator console.', {
        exact: true,
      })
      const workshopLine = page.getByText('Once you accept, you will open the workshop.', {
        exact: true,
      })

      // WHEN: Lucie opens her invitation
      await page.goto(`/join?token=${lucie}`)

      // THEN: her role is the custom one, the page knows it reaches the console,
      // and only the console line is drawn
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'You are invited as studio-lead'
      )
      await expect(page.getByText('Console access: true', { exact: true })).toBeVisible()
      await expect(consoleLine).toBeVisible()
      await expect(workshopLine).toHaveCount(0)

      // WHEN: Marc opens his
      await page.goto(`/join?token=${marc}`)

      // THEN: his role does not reach the console, and only the workshop line is drawn
      await expect(page.getByText('Console access: false', { exact: true })).toBeVisible()
      await expect(workshopLine).toBeVisible()
      await expect(consoleLine).toHaveCount(0)

      // WHEN: a made-up token is opened
      await page.goto('/join?token=not-a-real-token-123')

      // THEN: the reference prints nothing, like every other reference of an
      // invalid link, and the console line is not drawn
      await expect(page.getByText('Console access:', { exact: true })).toBeVisible()
      await expect(consoleLine).toHaveCount(0)
    }
  )
})

// ── What an inviter's name can and cannot become (APP-PAGES-ACCOUNT-INVITATION-012, -013)

/** A name written as markup: the inviter chooses it, the invitee reads it. */
const MARKUP_NAME = '<img src=x onerror=alert(1)> Inès Garnier'

/**
 * How that name is sent at sign-up. The stored display name is the literal `MARKUP_NAME`: the value
 * the invitation page has to show as text.
 */
const MARKUP_NAME_AS_SENT = MARKUP_NAME.replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** A name written to end a quoted script string and run a statement of its own. */
const SCRIPT_BREAKING_NAME = "Inès Garnier'; window.__pwned = true; //"

/**
 * An invitation page naming the inviter in a text block, inside an HTML block,
 * in its title, in an analytics init script and in a custom style element.
 */
const senderApp = {
  name: 'atelier-marceau',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  pages: [
    {
      name: 'invite',
      path: '/invite',
      meta: {
        lang: 'en-GB',
        title: 'Invitation from $invitation.inviter.name',
        description: 'Join the workspace',
        analytics: {
          providers: [
            {
              name: 'plausible' as const,
              enabled: true,
              initScript: "window.__invitedBy = '$invitation.inviter.name'",
            },
          ],
        },
        customElements: [
          {
            type: 'style' as const,
            content: '.invite-note { color: rgb(1, 2, 3) } /* $invitation.inviter.name */',
          },
        ],
      },
      invitation: {},
      components: [
        {
          type: 'text',
          element: 'p',
          props: { 'data-testid': 'sender' },
          content: '$invitation.inviter.name sent this invitation',
        },
        {
          type: 'container',
          props: { 'data-testid': 'card' },
          content: '<p class="invite-note">Sent by $invitation.inviter.name</p>',
        },
      ],
    },
  ],
}

/** What the inviter-name scenarios need from the harness. */
type SenderContext = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'mailpit'
> & { readonly page: Page }

const runInvitation012 = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  mailpit,
  page,
}: SenderContext): Promise<void> => {
  // GIVEN: an inviter whose stored display name is an image tag invites Lucie
  await startServerWithSchema(senderApp)
  await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: MARKUP_NAME_AS_SENT })
  const path = await inviteLucie(page, mailpit)
  const dialogs: string[] = []
  const onDialog = async (dialog: { message: () => string; dismiss: () => Promise<void> }) => {
    dialogs.push(dialog.message())
    await dialog.dismiss()
  }
  page.on('dialog', onDialog)

  // WHEN: Lucie opens her invitation
  await page.goto(path)

  // THEN: the text block shows the name as typed, never as an element
  await expect(page.getByTestId('sender')).toHaveText(`${MARKUP_NAME} sent this invitation`)
  await expect(page.getByTestId('sender').locator('img')).toHaveCount(0)

  // AND: the HTML block keeps its author's markup (the control) and shows
  // the name inside it as text
  const note = page.getByTestId('card').locator('p.invite-note')
  await expect(note).toHaveText(`Sent by ${MARKUP_NAME}`)
  await expect(page.getByTestId('card').locator('img')).toHaveCount(0)
  expect(dialogs).toEqual([])
  page.off('dialog', onDialog)
}

const runInvitation013 = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  mailpit,
  page,
}: SenderContext): Promise<void> => {
  // GIVEN: an inviter whose display name would end a quoted script string invites Lucie
  await startServerWithSchema(senderApp)
  await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: SCRIPT_BREAKING_NAME })
  const path = await inviteLucie(page, mailpit)

  // WHEN: Lucie opens her invitation
  await page.goto(path)

  // THEN: the title, which is text, names the inviter (the control)
  await expect(page).toHaveTitle(`Invitation from ${SCRIPT_BREAKING_NAME}`)

  // AND: the analytics init script ran as its author wrote it, the reference
  // left unfilled, and the name ran no statement of its own
  const globals = await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>
    return { invitedBy: w['__invitedBy'], pwned: w['__pwned'] }
  })
  expect(globals).toEqual({ invitedBy: '$invitation.inviter.name', pwned: undefined })
}

test.describe('US-PAGES-ACCOUNT-INVITATION-AND-SIGN-IN-WAYS: the inviter’s name is text', () => {
  test(
    'APP-PAGES-ACCOUNT-INVITATION-012: should show an inviter’s name written as markup as the words she typed, in a text block and inside an HTML block alike',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, mailpit, page }) => {
      // GIVEN: an inviter whose display name is an image tag invites Lucie
      // WHEN: Lucie opens her invitation
      // THEN: the name reads as typed in the text block and inside the HTML block
      await runInvitation012({ startServerWithSchema, createAuthenticatedAdmin, mailpit, page })

      // AND: no element was made from the name anywhere on the page
      await expect(page.locator('img[src="x"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-ACCOUNT-INVITATION-013: should print the inviter’s name in the page title and never write it into a script or a style the page declares',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, mailpit, page }) => {
      // GIVEN: an inviter whose display name would end a quoted script string invites Lucie
      // WHEN: Lucie opens her invitation
      // THEN: the title names the inviter, and the init script ran as written
      await runInvitation013({ startServerWithSchema, createAuthenticatedAdmin, mailpit, page })

      // AND: the declared style keeps its reference unfilled too
      const styles = await page
        .locator('head style')
        .evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ''))
      expect(styles.filter((css) => css.includes('.invite-note'))).toEqual([
        '.invite-note { color: rgb(1, 2, 3) } /* $invitation.inviter.name */',
      ])
    }
  )
})
