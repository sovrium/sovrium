/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { clickRowAction } from '@/specs/admin/_row-actions'
import { test, expect } from '@/specs/fixtures'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

/**
 * E2E Tests for an App That Cannot Send Emails
 *
 * Source: docs/user-stories/as-developer/authentication/no-email-service.md
 *
 * An app says an email left when a mail server took it, and not before. When
 * none did, it says so, and an administrator receives the invitation's link to
 * pass on by any other way.
 *
 * A file of its own: its story names it, and every other authentication file is
 * written against a mail server that answers.
 *
 * Two ways to have no email: no mail server set up (`NO_MAIL_SERVER`), and one
 * that refuses the message (`REFUSING_MAIL_SERVER`, a port nothing listens on).
 *
 */

const NO_MAIL_SERVER = { SMTP_HOST: '' } as const
const REFUSING_MAIL_SERVER = {
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '1',
  SMTP_FROM: 'studio@example.com',
} as const

const ADMIN = { email: 'nora@studio.example', password: 'Atelier-Nora-2026', name: 'Nora Vale' }
const PAUL = { email: 'paul@studio.example', name: 'Paul Reyes' }
const PAUL_PASSWORD = 'Atelier-Paul-2026'

/** A small studio: its projects, and nothing else. */
const STUDIO = {
  name: 'studio-projects',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: 'authenticated' },
    },
  ],
} as const

/** The same studio, where a lead may invite a member without being an administrator. */
const STUDIO_WITH_LEADS = {
  ...STUDIO,
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [
      { name: 'owner', level: 80 },
      { name: 'lead', level: 40, canInvite: true },
    ],
  },
} as const

/** The studio's public pages: reset a password, ask for a link, create an account. */
const STUDIO_PAGES = {
  ...STUDIO,
  auth: {
    allowSignUp: true,
    strategies: [
      { type: 'emailAndPassword', requireEmailVerification: true },
      { type: 'magicLink' },
    ],
  },
  pages: [
    {
      name: 'forgot-password',
      path: '/forgot-password',
      meta: { lang: 'en-GB', title: 'Forgot password', description: 'Get a reset link' },
      components: [
        {
          type: 'form',
          props: { id: 'reset-form' },
          action: {
            type: 'auth',
            method: 'resetPassword',
            strategy: 'email',
            onSuccess: { toast: { message: 'A link is on its way', variant: 'success' } },
          },
        },
      ],
    },
    {
      name: 'sign-in-link',
      path: '/sign-in-link',
      meta: { lang: 'en-GB', title: 'Sign in by link', description: 'Get a sign-in link' },
      components: [
        {
          type: 'form',
          props: { id: 'link-form' },
          action: { type: 'auth', method: 'login', strategy: 'magicLink' },
        },
      ],
    },
    {
      name: 'join',
      path: '/join',
      meta: { lang: 'en-GB', title: 'Create an account', description: 'Join the studio' },
      components: [
        {
          type: 'form',
          props: { id: 'join-form' },
          action: { type: 'auth', method: 'signup', strategy: 'email' },
        },
      ],
    },
  ],
} as const

/** A grant application that may be finished another day. */
const GRANT = {
  name: 'grant-desk',
  tables: [
    {
      id: 1,
      name: 'applications',
      fields: [
        { id: 1, name: 'organisation', type: 'single-line-text', required: true },
        { id: 2, name: 'project_summary', type: 'long-text' },
      ],
      permissions: { create: 'all' },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'grant-application',
      title: 'Community Grant 2026',
      submitTo: { table: 'applications' },
      saveAndResume: { enabled: true },
      fields: [
        { kind: 'table-field', column: 'organisation', required: true },
        { kind: 'table-field', column: 'project_summary' },
      ],
    },
  ],
} as const

/** What the invitation answers, as far as these specs read it. */
interface InviteAnswer {
  readonly invitationSent: boolean
  readonly link?: string
  readonly notice?: string
}

const invitePaul = (request: APIRequestContext, role = 'member'): Promise<APIResponse> =>
  request.post('/api/auth/admin/invite-user', { data: { ...PAUL, role } })

/** The pending invitations, as the People page reads them. */
const pendingInvitations = async (
  request: APIRequestContext
): Promise<readonly { readonly id: string; readonly email: string }[]> => {
  const answer = await request.get('/api/admin/invitations')
  expect(answer.status(), await answer.text()).toBe(200)
  return (await answer.json()).items
}

/** The path of an invitation link, to follow it on the address the test server answers on. */
const pathOf = (link: string | undefined): string => {
  expect(link, 'the answer carries the link').toMatch(/^https?:\/\/\S+\/accept-invitation\?token=/)
  const { pathname, search } = new URL(link ?? '')
  return `${pathname}${search}`
}

/** Paul opens the link he was handed, chooses a password, and is in. */
const expectPaulGetsIn = async (page: Page, link: string | undefined): Promise<void> => {
  await page.context().clearCookies()
  await page.goto(pathOf(link))
  await page.getByLabel('Password', { exact: true }).fill(PAUL_PASSWORD)
  await page.getByRole('button', { name: 'Set password and join' }).click()
  await expect(page).not.toHaveURL(/\/accept-invitation/)
  const session = await page.request.get('/api/auth/get-session')
  expect((await session.json())?.user?.email).toBe(PAUL.email)
}

/** Invite Paul from the People page, as the administrator who is signed in. */
const inviteFromPeoplePage = async (page: Page): Promise<void> => {
  await page.goto('/_admin/users?tab=invitations')
  await page.getByRole('button', { name: 'Invite', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Invite a teammate' })
  await expect(dialog).toBeVisible()
  // The dialog promises no email either: none can leave.
  await expect(dialog).not.toContainText('get an email')
  await dialog.getByLabel(/Email/i).fill(PAUL.email)
  await dialog.getByRole('button', { name: /Send invitation|Create invitation/ }).click()
}

const NO_EMAIL_RESET =
  'This app cannot send emails yet, so no link was sent. The person who runs it can set a new password.'
const NO_EMAIL_LINK =
  'This app cannot send emails yet, so no link was sent. The person who runs it can help.'
const NO_EMAIL_SIGN_UP =
  'This app cannot send emails yet, so the link that finishes creating the account was not sent. The person who runs it can help.'

/** Send `email` by the form `id` of `path`, and read what the page then says. */
const askByForm = async (page: Page, path: string, id: string, email: string): Promise<void> => {
  await page.goto(path)
  await page.locator(`#${id} input[type="email"]`).fill(email)
  await page.locator(`#${id} button[type="submit"]`).click()
}

/** The reset form says the same to an address it knows and to one it does not. */
const expectResetSaysNoEmail = async (page: Page): Promise<void> => {
  for (const email of [ADMIN.email, 'stranger@studio.example']) {
    await askByForm(page, '/forgot-password', 'reset-form', email)
    await expect(page.getByText(NO_EMAIL_RESET)).toBeVisible()
    await expect(page.getByText(/check your email|on its way/i)).toHaveCount(0)
  }
}

const expectSignInLinkSaysNoEmail = async (page: Page): Promise<void> => {
  await askByForm(page, '/sign-in-link', 'link-form', ADMIN.email)
  await expect(page.getByText(NO_EMAIL_LINK)).toBeVisible()
  await expect(page.getByText(/check your email/i)).toHaveCount(0)
}

const expectSignUpSaysNoEmail = async (page: Page): Promise<void> => {
  await page.goto('/join')
  const form = page.locator('#join-form')
  await form.locator('input[type="email"]').fill('ines@studio.example')
  await form.locator('input[name="password"]').fill('Atelier-Ines-2026')
  await form.locator('button[type="submit"]').click()
  await expect(page.getByText(NO_EMAIL_SIGN_UP)).toBeVisible()
  await expect(page.getByText(/check your email/i)).toHaveCount(0)
}

/** With a mail server that takes the message, the link is in the email alone. */
const expectMailedAnswerHasNoLink = async (page: Page, mailpit: MailpitHelper): Promise<void> => {
  const email = mailpit.email('paul')
  const answer = await page.request.post('/api/auth/admin/invite-user', {
    data: { email, name: PAUL.name, role: 'member' },
  })
  const mailed = await mailpit.waitForEmail((m) => m.To[0]?.Address === email)
  const token = /token=([\w-]+)/.exec(mailed.Text)?.[1]
  expect(token, 'the email carries the link').toBeDefined()
  const text = await answer.text()
  expect(JSON.parse(text)).toMatchObject({
    invitationSent: true,
    notice: `Invitation sent to ${email}.`,
  })
  expect(text).not.toContain(token!)
  expect(JSON.stringify(await pendingInvitations(page.request))).not.toContain(token!)
}

/** With no mail server, the pending list names him, and not the link she was given. */
const expectListHasNoLink = async (page: Page, link: string | undefined): Promise<void> => {
  const listed = await pendingInvitations(page.request)
  expect(listed.map((invitation) => invitation.email)).toContain(PAUL.email)
  const given = new URL(link ?? '').searchParams.get('token')
  expect(given).toBeTruthy()
  expect(JSON.stringify(listed)).not.toContain(given!)
}

/** Send the pending invitation of `address` again. */
const sendAgain = async (
  page: Page,
  address: string
): Promise<{ readonly mailed: boolean; readonly link?: string }> => {
  const pending = await pendingInvitations(page.request)
  const id = pending.find((invitation) => invitation.email === address)?.id
  const answer = await page.request.post(`/api/admin/invitations/${id}/resend`)
  expect(answer.status(), await answer.text()).toBe(200)
  return await answer.json()
}

/** An invitation a mail server took, sent again: it says so, and gives no link. */
const expectMailedAgainHasNoLink = async (page: Page, mailpit: MailpitHelper): Promise<void> => {
  const mailed = mailpit.email('paul')
  await page.request.post('/api/auth/admin/invite-user', {
    data: { email: mailed, name: PAUL.name, role: 'member' },
  })
  const taken = await sendAgain(page, mailed)
  expect(taken.mailed).toBe(true)
  expect(taken.link).toBeUndefined()
}

/** A mail server that refuses the message: not sent, and the link. */
const expectRefusedMailGivesLink = async (page: Page): Promise<void> => {
  const answer = await invitePaul(page.request)
  expect(answer.status(), await answer.text()).toBe(200)
  const invited = (await answer.json()) as InviteAnswer
  expect(invited.invitationSent).toBe(false)
  expect(pathOf(invited.link)).toContain('token=')
}

const LEAD = { email: 'lena@studio.example', password: 'Atelier-Lena-2026', name: 'Lena Fox' }

/** A lead, signed in, invites a member: told no email left, and given no way to open it. */
const expectLeadGetsNoLink = async (page: Page): Promise<void> => {
  const answer = await invitePaul(page.request)
  expect(answer.status(), await answer.text()).toBe(200)
  const text = await answer.text()
  expect(JSON.parse(text)).toMatchObject({ invitationSent: false })
  expect(text).not.toContain('accept-invitation')
  expect(text).not.toContain('token')
}

/** The control that saves a grant application for later. */
const saveForLater = (page: Page) => page.getByRole('button', { name: /save and continue later/i })

test.describe('US-AUTH-NO-EMAIL-SERVICE: Told the Truth When No Email Can Leave', () => {
  test(
    'API-AUTH-NO-EMAIL-SERVICE-001: should answer an invitation that no email carried with its link, which opens it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an administrator of an app with no mail server
      await startServerWithSchema(STUDIO, { adminBootstrap: ADMIN, env: NO_MAIL_SERVER })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: she invites a colleague
      const answer = await invitePaul(page.request)

      // THEN: she is told no email left, and holds the link, which nothing may keep
      expect(answer.status(), await answer.text()).toBe(200)
      const invited = (await answer.json()) as InviteAnswer
      expect(invited.invitationSent).toBe(false)
      expect(answer.headers()['cache-control']).toContain('no-store')
      expect(invited.notice).toContain(PAUL.email)
      expect(invited.notice).toContain(invited.link)

      // AND: the link opens the invitation, and Paul gets in by it
      await expectPaulGetsIn(page, invited.link)
    }
  )

  test(
    'API-AUTH-NO-EMAIL-SERVICE-002: should answer the same when the mail server refuses the message',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app whose mail server is set up and does not answer
      await startServerWithSchema(STUDIO, { adminBootstrap: ADMIN, env: REFUSING_MAIL_SERVER })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the administrator invites a colleague
      // THEN: a server set up is not an email sent
      await expectRefusedMailGivesLink(page)
    }
  )

  test(
    'API-AUTH-NO-EMAIL-SERVICE-003: should carry no link once an email left, and none in the pending list in either case',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, mailpit }) => {
      // GIVEN: an app with a mail server that takes the message
      await startServerWithSchema(STUDIO, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the administrator invites a colleague
      // THEN: the email left, and the link is in it alone
      await expectMailedAnswerHasNoLink(page, mailpit)

      // GIVEN: the same app with no mail server
      await startServerWithSchema(STUDIO, { adminBootstrap: ADMIN, env: NO_MAIL_SERVER })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: she invites him there
      const { link } = (await (await invitePaul(page.request)).json()) as InviteAnswer

      // THEN: the list names him, and not the link she was given
      await expectListHasNoLink(page, link)
    }
  )

  test(
    'API-AUTH-NO-EMAIL-SERVICE-004: should answer an invitation sent again with the link when no email left, and without it when one did',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, mailpit }) => {
      // GIVEN: a colleague invited on an app with a mail server
      await startServerWithSchema(STUDIO, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      // WHEN: the invitation is sent again
      // THEN: it says so, and gives no link
      await expectMailedAgainHasNoLink(page, mailpit)

      // GIVEN: a colleague invited on an app with none
      await startServerWithSchema(STUDIO, { adminBootstrap: ADMIN, env: NO_MAIL_SERVER })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await invitePaul(page.request)
      // WHEN: the administrator, who lost the link, sends it again
      const lost = await sendAgain(page, PAUL.email)
      // THEN: she is given one, and it works
      expect(lost.mailed).toBe(false)
      await expectPaulGetsIn(page, lost.link)
    }
  )

  test(
    'API-AUTH-NO-EMAIL-SERVICE-005: should give no link to a person who may invite without being an administrator',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedAdmin, adminCreateUser }) => {
      // GIVEN: a studio lead who may invite members, on an app with no mail server
      await startServerWithSchema(STUDIO_WITH_LEADS, { env: NO_MAIL_SERVER })
      await createAuthenticatedAdmin(ADMIN)
      await adminCreateUser({ ...LEAD, role: 'lead' })
      await signIn({ email: LEAD.email, password: LEAD.password })

      // WHEN: she invites a member
      // THEN: the invitation is made, she is told no email left, and she is given no way to open it
      await expectLeadGetsNoLink(page)

      // AND: the administrator, who sees the same invitation, can pass it on
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect((await pendingInvitations(page.request)).map(({ email }) => email)).toContain(
        PAUL.email
      )
    }
  )

  test(
    'API-AUTH-NO-EMAIL-SERVICE-006: should say on the People page that no email left, and give the link to pass on',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an administrator on the People page of an app with no mail server
      await startServerWithSchema(STUDIO, { adminBootstrap: ADMIN, env: NO_MAIL_SERVER })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: she invites a colleague
      await inviteFromPeoplePage(page)

      // THEN: a line that stays says no email left, with the link; nothing says it was sent
      const line = page
        .getByRole('status')
        .filter({ hasText: `No email could be sent to ${PAUL.email}. Pass this link on:` })
      await expect(line).toBeVisible()
      await expect(page.getByText(/Invitation sent/i)).toHaveCount(0)
      const first = /https?:\/\/\S+/.exec((await line.textContent()) ?? '')?.[0]
      expect(pathOf(first)).toContain('token=')

      // WHEN: she sends it again from the list
      await clickRowAction(page.getByRole('row').filter({ hasText: PAUL.email }), 'Resend')

      // THEN: the page still tells the truth, and the link it shows works
      await expect(page.getByText(/Invitation (sent|resent)/i)).toHaveCount(0)
      await expect(line).toBeVisible()
      await expect(async () => {
        const shown = /https?:\/\/\S+/.exec((await line.textContent()) ?? '')?.[0]
        const opened = await page.request.get(pathOf(shown))
        expect(opened.status()).toBe(200)
      }).toPass()
      await expectPaulGetsIn(page, /https?:\/\/\S+/.exec((await line.textContent()) ?? '')?.[0])
    }
  )

  test(
    'API-AUTH-NO-EMAIL-SERVICE-007: should say on the password reset form that no email can leave, the same for any address',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a studio with no mail server, whose reset page has its author's own success words
      await startServerWithSchema(STUDIO_PAGES, { adminBootstrap: ADMIN, env: NO_MAIL_SERVER })
      // WHEN: a person asks for a reset, with an address the app knows then one it does not
      // THEN: both read that no link was sent and whom to ask, and nobody is told to wait for one
      await expectResetSaysNoEmail(page)
    }
  )

  test(
    'API-AUTH-NO-EMAIL-SERVICE-008: should say the same on the form that asks for a sign-in link',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same studio
      await startServerWithSchema(STUDIO_PAGES, { adminBootstrap: ADMIN, env: NO_MAIL_SERVER })
      // WHEN: a person asks for a sign-in link
      // THEN: she reads that none was sent, and whom to ask
      await expectSignInLinkSaysNoEmail(page)
    }
  )

  test(
    'API-AUTH-NO-EMAIL-SERVICE-009: should say after a sign-up to confirm by email that the confirmation could not be sent',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same studio, whose accounts are confirmed by email
      await startServerWithSchema(STUDIO_PAGES, { adminBootstrap: ADMIN, env: NO_MAIL_SERVER })
      // WHEN: a newcomer creates her account
      // THEN: she reads that the link which finishes it did not leave, and whom to ask
      await expectSignUpSaysNoEmail(page)
    }
  )

  test(
    'API-AUTH-NO-EMAIL-SERVICE-010: should not offer to save a form for later by an email that cannot leave',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a grant application that may be finished later, on an app with a mail server
      await startServerWithSchema(GRANT)
      // WHEN: an applicant opens it
      await page.goto('/forms/grant-application')
      // THEN: she is offered to save it
      await expect(saveForLater(page)).toBeVisible()

      // GIVEN: the same form on an app with none
      await startServerWithSchema(GRANT, { env: NO_MAIL_SERVER })
      // WHEN: she opens it
      await page.goto('/forms/grant-application')
      // THEN: the form is there to send, and the offer is not
      await expect(page.locator('input[name="organisation"]')).toBeVisible()
      await expect(saveForLater(page)).toHaveCount(0)
    }
  )

  test(
    'API-AUTH-NO-EMAIL-SERVICE-REGRESSION: a person sets up an app with no mail server, invites her colleague by a link she passes on, and nobody waits for an email',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      startServerWithSchema,
      page,
      signIn,
      mailpit,
      createAuthenticatedAdmin,
      adminCreateUser,
    }) => {
      const asAdmin = () => signIn({ email: ADMIN.email, password: ADMIN.password })

      await startServerWithSchema(STUDIO_PAGES, { adminBootstrap: ADMIN, env: NO_MAIL_SERVER })

      await test.step('API-AUTH-NO-EMAIL-SERVICE-007: the reset form says no email can leave', () =>
        expectResetSaysNoEmail(page))

      await test.step('API-AUTH-NO-EMAIL-SERVICE-008: so does the sign-in link form', () =>
        expectSignInLinkSaysNoEmail(page))

      await test.step('API-AUTH-NO-EMAIL-SERVICE-009: and the sign-up to confirm', () =>
        expectSignUpSaysNoEmail(page))

      await startServerWithSchema(STUDIO, {
        adminBootstrap: ADMIN,
        env: NO_MAIL_SERVER,
        freshDatabase: true,
      })
      await asAdmin()

      const link =
        await test.step('API-AUTH-NO-EMAIL-SERVICE-006: the People page gives the link to pass on', async () => {
          await inviteFromPeoplePage(page)
          const line = page.getByRole('status').filter({ hasText: 'No email could be sent to' })
          await expect(line).toBeVisible()
          return /https?:\/\/\S+/.exec((await line.textContent()) ?? '')?.[0]
        })

      await test.step('API-AUTH-NO-EMAIL-SERVICE-003: the pending list does not carry it', () =>
        expectListHasNoLink(page, link))

      await test.step('API-AUTH-NO-EMAIL-SERVICE-004: sent again, it is given again', async () => {
        const lost = await sendAgain(page, PAUL.email)
        expect(lost.mailed).toBe(false)
        expect(lost.link).toBe(link)
      })

      await test.step('API-AUTH-NO-EMAIL-SERVICE-001: the colleague gets in by it', () =>
        expectPaulGetsIn(page, link))

      await test.step('API-AUTH-NO-EMAIL-SERVICE-005: a lead who may invite is given no link', async () => {
        await startServerWithSchema(STUDIO_WITH_LEADS, { env: NO_MAIL_SERVER, freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        await adminCreateUser({ ...LEAD, role: 'lead' })
        await signIn({ email: LEAD.email, password: LEAD.password })
        await expectLeadGetsNoLink(page)
      })

      await test.step('API-AUTH-NO-EMAIL-SERVICE-002: a mail server that refuses is no email either', async () => {
        await startServerWithSchema(STUDIO, {
          adminBootstrap: ADMIN,
          env: REFUSING_MAIL_SERVER,
          freshDatabase: true,
        })
        await asAdmin()
        await expectRefusedMailGivesLink(page)
      })

      await startServerWithSchema(STUDIO, { adminBootstrap: ADMIN, freshDatabase: true })
      await asAdmin()

      await test.step('API-AUTH-NO-EMAIL-SERVICE-003: an email that left carries the link alone', () =>
        expectMailedAnswerHasNoLink(page, mailpit))

      await test.step('API-AUTH-NO-EMAIL-SERVICE-004: and so does one sent again', () =>
        expectMailedAgainHasNoLink(page, mailpit))

      await test.step('API-AUTH-NO-EMAIL-SERVICE-010: a form is offered to be saved for later only where an email can leave', async () => {
        await startServerWithSchema(GRANT, { freshDatabase: true })
        await page.goto('/forms/grant-application')
        await expect(saveForLater(page)).toBeVisible()
        await startServerWithSchema(GRANT, { env: NO_MAIL_SERVER, freshDatabase: true })
        await page.goto('/forms/grant-application')
        await expect(page.locator('input[name="organisation"]')).toBeVisible()
        await expect(saveForLater(page)).toHaveCount(0)
      })
    }
  )
})
