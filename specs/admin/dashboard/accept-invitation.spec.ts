/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for accepting an operator invitation on a page inside the console
 * (US-ADMIN-DASHBOARD-ACCEPT-INVITATION).
 *
 * Source story: docs/user-stories/as-business-admin/admin/dashboard/accept-invitation.md
 *
 * An operator app that declares no invitation page sends its invitees to the
 * console's own invitation page, under the mount: public at exactly that path,
 * naming the inviter, the operator app (never the console preset) and the
 * invitee's address. An app declaring its own invitation page keeps its links.
 *
 * The emailed link's ORIGIN comes from `BASE_URL`, which the fixture leaves
 * unset, so these specs follow the link's path and query on the server under
 * test rather than the link itself (see `password-reset.spec.ts` for the
 * bound-origin alternative when the origin is the subject).
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** The operator app: it declares no invitation page of its own. */
const OPERATOR_APP = {
  name: 'atelier-dupont',
  displayName: 'Atelier Dupont',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    { id: 1, name: 'invoices', fields: [{ id: 1, name: 'number', type: 'single-line-text' }] },
  ],
} as const

/** The same app, declaring its own invitation page at `/join`. */
const OPERATOR_APP_WITH_JOIN_PAGE = {
  ...OPERATOR_APP,
  pages: [
    {
      name: 'join',
      path: '/join',
      invitation: {},
      meta: { lang: 'en-GB', title: 'Join', description: 'Accept your invitation' },
      components: [{ type: 'text', element: 'h1', content: 'Join $invitation.workspace' }],
    },
  ],
} as const

const ADMIN_PASSWORD = 'AdminPass123!'
const ADMIN_NAME = 'Claire Dupont'

interface Mailpit {
  readonly email: (name: string) => string
  readonly waitForEmail: (
    predicate: (m: { To: readonly { Address: string }[]; Text: string }) => boolean
  ) => Promise<{ Text: string }>
}

/**
 * Invite Lucie as the signed-in admin, then sign out and drop every cookie so
 * the page is the invitee's: anonymous. Returns the emailed link's path and
 * query, to follow on the server under test.
 */
const inviteLucieAndSignOut = async (page: Page, mailpit: Mailpit): Promise<URL> => {
  const invited = await page.request.post('/api/auth/admin/invite-user', {
    data: { email: mailpit.email('lucie'), name: 'Lucie Fabre', role: 'member' },
  })
  expect(invited.ok(), `the invitation was refused: ${invited.status()}`).toBe(true)
  const email = await mailpit.waitForEmail((m) =>
    m.To.some((t) => t.Address === mailpit.email('lucie'))
  )
  const link = email.Text.match(/https?:\/\/\S+[?&]token=[A-Za-z0-9_-]+/)?.[0]
  expect(link, 'the invitation email carries a link with a token').toBeDefined()
  await page.request.post('/api/auth/sign-out')
  await page.context().clearCookies()
  return new URL(link!)
}

/** The operator app with a home page of its own, where a member who joins lands. */
const OPERATOR_APP_WITH_HOME = {
  ...OPERATOR_APP,
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-GB', title: 'Atelier Dupont', description: 'The workshop' },
      components: [{ type: 'text', element: 'h1', content: 'Atelier Dupont workshop' }],
    },
  ],
} as const

/**
 * The operator app with a home page AND a declared `auth.landingPath`, the
 * workspace a signed-in member is sent to — the address that wins over the
 * home page for a member who joins. The landing path routes each role onward
 * by its `defaultLanding` and answers `noAccessPath` to a role it does not
 * route, so the member's landing is declared: the workspace itself.
 */
const OPERATOR_APP_WITH_LANDING = {
  ...OPERATOR_APP,
  auth: {
    ...OPERATOR_APP.auth,
    landingPath: '/workspace',
    roles: [{ name: 'member', defaultLanding: '/workspace' }],
  },
  pages: [
    ...OPERATOR_APP_WITH_HOME.pages,
    {
      name: 'workspace',
      path: '/workspace',
      meta: { lang: 'en-GB', title: 'Workspace', description: 'Where members work' },
      components: [{ type: 'text', element: 'h1', content: 'Atelier Dupont workspace' }],
    },
  ],
} as const

/**
 * The operator app routing each role from a resolver address, `/start`, to the
 * page its role declares: a member's `defaultLanding` is the workspace, which
 * is NOT the landing path itself — so arriving on the workspace proves the
 * role's own landing was honoured, not merely the landing path (DEC-870).
 */
const OPERATOR_APP_WITH_ROLE_LANDING = {
  ...OPERATOR_APP,
  auth: {
    ...OPERATOR_APP.auth,
    landingPath: '/start',
    roles: [{ name: 'member', defaultLanding: '/workspace' }],
  },
  pages: [
    ...OPERATOR_APP_WITH_LANDING.pages,
    {
      name: 'start',
      path: '/start',
      meta: { lang: 'en-GB', title: 'Start', description: 'Where each role is routed' },
      components: [{ type: 'text', element: 'h1', content: 'Atelier Dupont start' }],
    },
  ],
} as const

/**
 * Invite `local`@ as `role`, then sign out and drop every cookie so the page
 * is the invitee's. Returns the emailed link's path and query.
 */
const inviteAndSignOut = async (
  page: Page,
  mailpit: Mailpit,
  invitee: {
    readonly local: string
    readonly name: string
    readonly role: 'member' | 'admin' | 'admin-viewer'
  }
): Promise<URL> => {
  const { local, name, role } = invitee
  const invited = await page.request.post('/api/auth/admin/invite-user', {
    data: { email: mailpit.email(local), name, role },
  })
  expect(invited.ok(), `the invitation was refused: ${invited.status()}`).toBe(true)
  const email = await mailpit.waitForEmail((m) =>
    m.To.some((t) => t.Address === mailpit.email(local))
  )
  const link = email.Text.match(/https?:\/\/\S+[?&]token=[A-Za-z0-9_-]+/)?.[0]
  expect(link, 'the invitation email carries a link with a token').toBeDefined()
  await page.request.post('/api/auth/sign-out')
  await page.context().clearCookies()
  return new URL(link!)
}

test.describe('US-ADMIN-DASHBOARD-ACCEPT-INVITATION: Accept an operator invitation on a page inside the console', () => {
  test(
    'ADMIN-DASHBOARD-ACCEPT-INVITATION-001: An invitee opening the emailed link lands signed-out on the console invitation page, while the console root stays 404 to them',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, mailpit }) => {
      // GIVEN: an operator app with no invitation page of its own, and its
      // admin inviting a colleague from the console
      const adminEmail = mailpit.email('claire')
      await startServerWithSchema(OPERATOR_APP, {
        adminBootstrap: { email: adminEmail, password: ADMIN_PASSWORD, name: ADMIN_NAME },
      })
      await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
      const link = await inviteLucieAndSignOut(page, mailpit)

      // THEN: the emailed link points into the console, token and all
      expect(link.pathname).toBe('/_admin/accept-invitation')
      expect(link.searchParams.get('token')).not.toBeNull()

      // WHEN: the invitee, who has no session, follows it
      const response = await page.goto(`${link.pathname}${link.search}`)

      // THEN: the page answers them
      expect(response?.status()).toBe(200)

      // AND: the rest of the console stays closed to them
      expect((await page.goto('/_admin'))?.status()).toBe(404)
      expect((await page.goto('/_admin/tables'))?.status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-ACCEPT-INVITATION-002: The console invitation page names the inviter, the operator app display name and the invitee own address',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, mailpit }) => {
      // GIVEN: Claire Dupont, admin of Atelier Dupont, inviting Lucie
      const adminEmail = mailpit.email('claire')
      await startServerWithSchema(OPERATOR_APP, {
        adminBootstrap: { email: adminEmail, password: ADMIN_PASSWORD, name: ADMIN_NAME },
      })
      await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
      const link = await inviteLucieAndSignOut(page, mailpit)

      // WHEN: Lucie opens her invitation
      await page.goto(`${link.pathname}${link.search}`)

      // THEN: the page says who invited her, to which app, and for which address
      const main = page.getByRole('main')
      await expect(main).toContainText(ADMIN_NAME)
      await expect(main).toContainText('Atelier Dupont')
      await expect(main).toContainText(mailpit.email('lucie'))

      // AND: the app named is the operator's, never the console's own preset
      await expect(page.locator('body')).not.toContainText('Sovrium Admin Dashboard')
    }
  )

  test(
    'ADMIN-DASHBOARD-ACCEPT-INVITATION-003: An operator app declaring its own invitation page keeps the emailed link on that page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, mailpit }) => {
      // GIVEN: the same app, now declaring its own invitation page at `/join`
      const adminEmail = mailpit.email('claire')
      await startServerWithSchema(OPERATOR_APP_WITH_JOIN_PAGE, {
        adminBootstrap: { email: adminEmail, password: ADMIN_PASSWORD, name: ADMIN_NAME },
      })
      await signIn({ email: adminEmail, password: ADMIN_PASSWORD })

      // WHEN: the admin invites Lucie
      const link = await inviteLucieAndSignOut(page, mailpit)

      // THEN: the link opens the app's own page, not the console's
      expect(link.pathname).toBe('/join')
      expect(link.searchParams.get('token')).not.toBeNull()

      // AND: that page answers the invitee and names the app
      const response = await page.goto(`${link.pathname}${link.search}`)
      expect(response?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'Join Atelier Dupont' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-ACCEPT-INVITATION-004: On an app requiring 12 characters, the console invitation page states "At least 12 characters" under the password the invitee chooses',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, mailpit }) => {
      // GIVEN: Atelier Dupont, whose email-and-password strategy requires at
      // least 12 characters, and Claire inviting Lucie from the console
      const adminEmail = mailpit.email('claire')
      await startServerWithSchema(
        {
          ...OPERATOR_APP,
          auth: { strategies: [{ type: 'emailAndPassword', minPasswordLength: 12 }] },
        },
        { adminBootstrap: { email: adminEmail, password: ADMIN_PASSWORD, name: ADMIN_NAME } }
      )
      await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
      const link = await inviteLucieAndSignOut(page, mailpit)

      // WHEN: Lucie opens her invitation, signed out
      const served = await (await page.request.get(`${link.pathname}${link.search}`)).text()
      await page.goto(`${link.pathname}${link.search}`)

      // THEN: the password she is about to choose is told the app's rule — 12,
      // not the default 8 — before the server refuses an 8-character one
      const newPassword = page.locator('input[autocomplete="new-password"]').first()
      await expect(newPassword).toHaveAccessibleDescription('At least 12 characters')
      expect(served).toContain('At least 12 characters')
      expect(served).not.toContain('At least 8 characters')
    }
  )

  /**
   * THE LANDING AFTER JOINING (DEC-785).
   *
   * Every console page answers 404 to a member or a viewer (ADR-022 D4), yet an
   * invitation may carry any role. The console invitation page serves every role, and
   * sends a person whose role cannot open the console to the operator's APP — its
   * `auth.landingPath`, else its root — where their profile and data rights live
   * (`/api/account/export`, `/api/account/delete`). There is no member area in
   * `/_admin`.
   */
  test(
    'ADMIN-DASHBOARD-ACCEPT-INVITATION-005: An invitee whose role cannot open the console is signed in and sent to the operator app after accepting, never to a console 404, while an administrator invitee lands on the console Overview',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, mailpit }) => {
      // GIVEN: Atelier Dupont, whose app has a home page, and its admin
      // inviting Lucie as a member
      const adminEmail = mailpit.email('claire')
      await startServerWithSchema(OPERATOR_APP_WITH_HOME, {
        adminBootstrap: { email: adminEmail, password: ADMIN_PASSWORD, name: ADMIN_NAME },
      })
      await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
      const memberLink = await inviteAndSignOut(page, mailpit, {
        local: 'lucie',
        name: 'Lucie Fabre',
        role: 'member',
      })

      // WHEN: Lucie opens her invitation, chooses a password and joins
      await page.goto(`${memberLink.pathname}${memberLink.search}`)
      await page.locator('input[autocomplete="new-password"]').first().fill('LucieFabre2026!')
      await page.getByRole('button', { name: 'Set password and join' }).click()

      // THEN: she lands in the app she was invited to, signed in — not on a
      // console page her role cannot open
      await expect(page).not.toHaveURL(/\/_admin(\/|$)/)
      await expect(page.getByRole('heading', { name: 'Atelier Dupont workshop' })).toBeVisible()
      const session = (await (await page.request.get('/api/auth/get-session')).json()) as {
        readonly user?: { readonly email?: string; readonly role?: string }
      }
      expect(session.user?.email).toBe(mailpit.email('lucie'))
      expect(session.user?.role).toBe('member')

      // AND (control): an administrator invitee joining the same way lands on
      // the console Overview, so the destination follows the role
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
      const adminLink = await inviteAndSignOut(page, mailpit, {
        local: 'marc',
        name: 'Marc Rivière',
        role: 'admin',
      })
      await page.goto(`${adminLink.pathname}${adminLink.search}`)
      await page.locator('input[autocomplete="new-password"]').first().fill('MarcRiviere2026!')
      await page.getByRole('button', { name: 'Set password and join' }).click()
      await expect(page).toHaveURL(/\/_admin$/)
    }
  )

  /**
   * ADMIN-DASHBOARD-ACCEPT-INVITATION-006 (DEC-785): `-005` holds the fallback to the
   * app's home page; this holds the `auth.landingPath` that comes first.
   */
  test(
    'ADMIN-DASHBOARD-ACCEPT-INVITATION-006: On an app declaring auth.landingPath, an invitee whose role cannot open the console lands on that path after accepting, not on the home page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, mailpit }) => {
      // GIVEN: Atelier Dupont, whose app has a home page and declares its
      // workspace as the landing path, and its admin inviting Lucie as a member
      const adminEmail = mailpit.email('claire')
      await startServerWithSchema(OPERATOR_APP_WITH_LANDING, {
        adminBootstrap: { email: adminEmail, password: ADMIN_PASSWORD, name: ADMIN_NAME },
      })
      await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
      const link = await inviteAndSignOut(page, mailpit, {
        local: 'lucie',
        name: 'Lucie Fabre',
        role: 'member',
      })

      // WHEN: Lucie opens her invitation, chooses a password and joins
      await page.goto(`${link.pathname}${link.search}`)
      await page.locator('input[autocomplete="new-password"]').first().fill('LucieFabre2026!')
      await page.getByRole('button', { name: 'Set password and join' }).click()

      // THEN: she lands on the declared workspace, signed in — not on the home
      // page and not on a console page
      await expect(page).toHaveURL(/\/workspace$/)
      await expect(page.getByRole('heading', { name: 'Atelier Dupont workspace' })).toBeVisible()
      const session = (await (await page.request.get('/api/auth/get-session')).json()) as {
        readonly user?: { readonly email?: string }
      }
      expect(session.user?.email).toBe(mailpit.email('lucie'))
    }
  )

  // `-008` (DEC-870): a member who joins lands on the page their ROLE declares,
  // reached through the app's landing path — never on the console.
  test(
    'ADMIN-DASHBOARD-ACCEPT-INVITATION-008: On an app routing roles from auth.landingPath, an invitee whose role declares a defaultLanding lands on that page after accepting',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, mailpit }) => {
      // GIVEN: Atelier Dupont, routing a member from /start to the workspace,
      // and its admin inviting Lucie as a member
      const adminEmail = mailpit.email('claire')
      await startServerWithSchema(OPERATOR_APP_WITH_ROLE_LANDING, {
        adminBootstrap: { email: adminEmail, password: ADMIN_PASSWORD, name: ADMIN_NAME },
      })
      await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
      const link = await inviteAndSignOut(page, mailpit, {
        local: 'lucie',
        name: 'Lucie Fabre',
        role: 'member',
      })

      // WHEN: Lucie opens her invitation, chooses a password and joins
      await page.goto(`${link.pathname}${link.search}`)
      await page.locator('input[autocomplete="new-password"]').first().fill('LucieFabre2026!')
      await page.getByRole('button', { name: 'Set password and join' }).click()

      // THEN: she lands on the workspace her role declares, signed in
      await expect(page).toHaveURL(/\/workspace$/)
      await expect(page.getByRole('heading', { name: 'Atelier Dupont workspace' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-ACCEPT-INVITATION-007: The invitation page tells each invitee where joining takes them — a member is invited to the app and told the console is for admins, an administrator is invited to the console',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, mailpit }) => {
      // GIVEN: Claire Dupont, admin of Atelier Dupont, inviting Lucie as a
      // member and Marc as an administrator
      const adminEmail = mailpit.email('claire')
      await startServerWithSchema(OPERATOR_APP, {
        adminBootstrap: { email: adminEmail, password: ADMIN_PASSWORD, name: ADMIN_NAME },
      })
      await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
      const memberLink = await inviteAndSignOut(page, mailpit, {
        local: 'lucie',
        name: 'Lucie Fabre',
        role: 'member',
      })

      // WHEN: Lucie opens her invitation
      await page.goto(`${memberLink.pathname}${memberLink.search}`)

      // THEN: she is invited to the app, by its name, and told where she lands
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Join Atelier Dupont')
      await expect(page.getByTestId('invitation-landing')).toHaveText(
        'After you join, you land in Atelier Dupont. The console is for admins.'
      )

      // WHEN: Marc, invited as an administrator, opens his
      await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
      const adminLink = await inviteAndSignOut(page, mailpit, {
        local: 'marc',
        name: 'Marc Rivière',
        role: 'admin',
      })
      await page.goto(`${adminLink.pathname}${adminLink.search}`)

      // THEN: he is invited to the console, and told that is where he lands
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Join the console')
      await expect(page.getByTestId('invitation-landing')).toHaveText(
        'After you join, you land in the console.'
      )

      // WHEN: Nora, invited under the read-only admin-viewer role — a role that
      // reaches the console without being named admin — opens hers
      await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
      const viewerLink = await inviteAndSignOut(page, mailpit, {
        local: 'nora',
        name: 'Nora Lambert',
        role: 'admin-viewer',
      })
      await page.goto(`${viewerLink.pathname}${viewerLink.search}`)

      // THEN: she too is invited to the console, the page asking whether her
      // role reaches it rather than what it is called
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Join the console')
      await expect(page.getByTestId('invitation-landing')).toHaveText(
        'After you join, you land in the console.'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-ACCEPT-INVITATION-REGRESSION: An operator invites a colleague, who opens the link signed-out and reads who invited them to which app, while the console stays closed to them',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, mailpit }) => {
      const adminEmail = mailpit.email('claire')
      let link: URL | undefined

      await test.step('ADMIN-DASHBOARD-ACCEPT-INVITATION-001: An invitee opening the emailed link lands signed-out on the console invitation page, while the console root stays 404 to them', async () => {
        await startServerWithSchema(OPERATOR_APP, {
          adminBootstrap: { email: adminEmail, password: ADMIN_PASSWORD, name: ADMIN_NAME },
        })
        await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
        link = await inviteLucieAndSignOut(page, mailpit)
        expect(link.pathname).toBe('/_admin/accept-invitation')
        expect((await page.goto(`${link.pathname}${link.search}`))?.status()).toBe(200)
      })

      await test.step('ADMIN-DASHBOARD-ACCEPT-INVITATION-002: The console invitation page names the inviter, the operator app display name and the invitee own address', async () => {
        const main = page.getByRole('main')
        await expect(main).toContainText(ADMIN_NAME)
        await expect(main).toContainText('Atelier Dupont')
        await expect(main).toContainText(mailpit.email('lucie'))
        expect((await page.goto('/_admin'))?.status()).toBe(404)
      })

      await test.step('ADMIN-DASHBOARD-ACCEPT-INVITATION-003: An operator app declaring its own invitation page keeps the emailed link on that page', async () => {
        await startServerWithSchema(OPERATOR_APP_WITH_JOIN_PAGE, {
          freshDatabase: true,
          adminBootstrap: { email: adminEmail, password: ADMIN_PASSWORD, name: ADMIN_NAME },
        })
        await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
        const ownLink = await inviteLucieAndSignOut(page, mailpit)
        expect(ownLink.pathname).toBe('/join')
      })

      await test.step('ADMIN-DASHBOARD-ACCEPT-INVITATION-004: On an app requiring 12 characters, the console invitation page states "At least 12 characters" under the chosen password', async () => {
        await startServerWithSchema(
          {
            ...OPERATOR_APP,
            auth: { strategies: [{ type: 'emailAndPassword', minPasswordLength: 12 }] },
          },
          {
            freshDatabase: true,
            adminBootstrap: { email: adminEmail, password: ADMIN_PASSWORD, name: ADMIN_NAME },
          }
        )
        await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
        const strictLink = await inviteLucieAndSignOut(page, mailpit)
        expect(strictLink.pathname).toBe('/_admin/accept-invitation')
        const served = await (
          await page.request.get(`${strictLink.pathname}${strictLink.search}`)
        ).text()
        await page.goto(`${strictLink.pathname}${strictLink.search}`)
        const newPassword = page.locator('input[autocomplete="new-password"]').first()
        await expect(newPassword).toHaveAccessibleDescription('At least 12 characters')
        expect(served).toContain('At least 12 characters')
        expect(served).not.toContain('At least 8 characters')
      })

      const join = async (joinLink: URL, password: string) => {
        await page.goto(`${joinLink.pathname}${joinLink.search}`)
        await page.locator('input[autocomplete="new-password"]').first().fill(password)
        await page.getByRole('button', { name: 'Set password and join' }).click()
      }

      await test.step('ADMIN-DASHBOARD-ACCEPT-INVITATION-005: An invitee whose role cannot open the console is signed in and sent to the operator app after accepting, never to a console 404, while an administrator invitee lands on the console Overview', async () => {
        await startServerWithSchema(OPERATOR_APP_WITH_HOME, {
          freshDatabase: true,
          adminBootstrap: { email: adminEmail, password: ADMIN_PASSWORD, name: ADMIN_NAME },
        })
        await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
        await join(
          await inviteAndSignOut(page, mailpit, {
            local: 'lucie',
            name: 'Lucie Fabre',
            role: 'member',
          }),
          'LucieFabre2026!'
        )
        await expect(page).not.toHaveURL(/\/_admin(\/|$)/)
        await expect(page.getByRole('heading', { name: 'Atelier Dupont workshop' })).toBeVisible()
        const session = (await (await page.request.get('/api/auth/get-session')).json()) as {
          readonly user?: { readonly email?: string; readonly role?: string }
        }
        expect(session.user?.email).toBe(mailpit.email('lucie'))
        expect(session.user?.role).toBe('member')
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
        await join(
          await inviteAndSignOut(page, mailpit, {
            local: 'marc',
            name: 'Marc Rivière',
            role: 'admin',
          }),
          'MarcRiviere2026!'
        )
        await expect(page).toHaveURL(/\/_admin$/)
      })

      await test.step('ADMIN-DASHBOARD-ACCEPT-INVITATION-006: On an app declaring auth.landingPath, an invitee whose role cannot open the console lands on that path after accepting, not on the home page', async () => {
        await startServerWithSchema(OPERATOR_APP_WITH_LANDING, {
          freshDatabase: true,
          adminBootstrap: { email: adminEmail, password: ADMIN_PASSWORD, name: ADMIN_NAME },
        })
        await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
        await join(
          await inviteAndSignOut(page, mailpit, {
            local: 'lucie',
            name: 'Lucie Fabre',
            role: 'member',
          }),
          'LucieFabre2026!'
        )
        await expect(page).toHaveURL(/\/workspace$/)
        await expect(page.getByRole('heading', { name: 'Atelier Dupont workspace' })).toBeVisible()
        const session = (await (await page.request.get('/api/auth/get-session')).json()) as {
          readonly user?: { readonly email?: string }
        }
        expect(session.user?.email).toBe(mailpit.email('lucie'))
      })

      await test.step('ADMIN-DASHBOARD-ACCEPT-INVITATION-008: On an app routing roles from auth.landingPath, an invitee whose role declares a defaultLanding lands on that page after accepting', async () => {
        await startServerWithSchema(OPERATOR_APP_WITH_ROLE_LANDING, {
          freshDatabase: true,
          adminBootstrap: { email: adminEmail, password: ADMIN_PASSWORD, name: ADMIN_NAME },
        })
        await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
        await join(
          await inviteAndSignOut(page, mailpit, {
            local: 'lucie',
            name: 'Lucie Fabre',
            role: 'member',
          }),
          'LucieFabre2026!'
        )
        await expect(page).toHaveURL(/\/workspace$/)
      })

      await test.step('ADMIN-DASHBOARD-ACCEPT-INVITATION-007: The invitation page tells a member and an administrator where joining takes each', async () => {
        await startServerWithSchema(OPERATOR_APP, {
          freshDatabase: true,
          adminBootstrap: { email: adminEmail, password: ADMIN_PASSWORD, name: ADMIN_NAME },
        })
        await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
        const memberLink = await inviteAndSignOut(page, mailpit, {
          local: 'lucie',
          name: 'Lucie Fabre',
          role: 'member',
        })
        await page.goto(`${memberLink.pathname}${memberLink.search}`)
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Join Atelier Dupont')
        await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
        const adminLink = await inviteAndSignOut(page, mailpit, {
          local: 'marc',
          name: 'Marc Rivière',
          role: 'admin',
        })
        await page.goto(`${adminLink.pathname}${adminLink.search}`)
        await expect(page.getByTestId('invitation-landing')).toHaveText(
          'After you join, you land in the console.'
        )
        await signIn({ email: adminEmail, password: ADMIN_PASSWORD })
        const viewerLink = await inviteAndSignOut(page, mailpit, {
          local: 'nora',
          name: 'Nora Lambert',
          role: 'admin-viewer',
        })
        await page.goto(`${viewerLink.pathname}${viewerLink.search}`)
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Join the console')
      })
    }
  )
})
