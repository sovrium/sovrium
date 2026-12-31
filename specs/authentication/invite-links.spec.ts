/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, userAccessInsert } from '@/specs/fixtures'
import { bootRefusal } from '@/specs/fixtures/posture-flags'
import type { Auth, AuthInviteLinks } from '@/domain/models/app/auth'
import type { MailpitEmail, MailpitHelper } from '@/specs/fixtures/email'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type {
  APIRequestContext,
  APIResponse,
  Browser,
  BrowserContext,
  Page,
} from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for open invite links (`auth.inviteLinks`)
 *
 * User Story: US-AUTH-INVITE-LINKS
 * Source: docs/user-stories/as-developer/authentication/invite-links.md
 * Schema: src/domain/models/app/auth/invite-links.ts, src/domain/models/api/auth/invite-links/
 * Decision: DEC-1474
 *
 * The app is a choir's rehearsal planner. Odile administers it, Hugo is the
 * choirmaster (a manager), Inès a member. New singers join through a link
 * Hugo posts in the choir's group chat.
 */

const ODILE = {
  email: 'odile@choeur-des-halles.example',
  password: 'Choeur-Odile-Admin-2026',
  name: 'Odile Garnier',
}
const HUGO = {
  email: 'hugo@choeur-des-halles.example',
  password: 'Choeur-Hugo-Chef-2026',
  name: 'Hugo Delmas',
}
const INES = {
  email: 'ines@choeur-des-halles.example',
  password: 'Choeur-Ines-Alto-2026',
  name: 'Inès Vidal',
}
const SINGER_PASSWORD = 'Requiem-Faure-Soprano-1888'

/** The rehearsal planner: members read the scores; managers lead the choir. */
const choirApp = (
  options: {
    readonly inviteLinks?: AuthInviteLinks | false
    readonly extraAuth?: Partial<Auth>
  } = {}
) => ({
  name: 'choeur-des-halles',
  displayName: 'Chœur des Halles',
  auth: {
    allowSignUp: false,
    apiKeys: true,
    strategies: [{ type: 'emailAndPassword' as const, requireEmailVerification: false }],
    roles: [{ name: 'manager', description: 'Leads the choir', level: 60 }],
    defaultRole: 'member',
    ...(options.inviteLinks === false
      ? {}
      : {
          inviteLinks: options.inviteLinks ?? {
            roles: ['member', 'viewer'],
            creators: ['admin', 'manager'],
            maxLifetime: '30d',
          },
        }),
    ...(options.extraAuth ?? {}),
  },
  tables: [
    {
      id: 1,
      name: 'scores',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: ['admin', 'manager', 'member', 'viewer'], create: ['admin', 'manager'] },
    },
  ],
})

/** A browser of its own, at the origin the server answers on. */
const freshBrowser = async (browser: Browser, page: Page): Promise<BrowserContext> => {
  await page.goto('/')
  return browser.newContext({ baseURL: new URL(page.url()).origin })
}

/** `person` signed in on a browser of her own, given `role` by the operator first. */
const personWithRole = async (
  at: { readonly browser: Browser; readonly page: Page; readonly executeQuery: ExecuteQueryFn },
  person: { readonly email: string; readonly password: string; readonly name: string },
  role: 'manager' | 'member'
): Promise<BrowserContext> => {
  // The app is closed to sign-up, so the operator makes the account directly.
  const odile = await odileSignedIn(at.browser, at.page)
  const created = await odile.request.post('/api/auth/admin/create-user', {
    data: { email: person.email, password: person.password, name: person.name, role },
  })
  expect(created.status(), `${person.email} is created`).toBe(200)
  await odile.close()
  const context = await freshBrowser(at.browser, at.page)
  const signedIn = await context.request.post('/api/auth/sign-in/email', {
    data: { email: person.email, password: person.password },
  })
  expect(signedIn.status(), `${person.email} signs in`).toBe(200)
  return context
}

/** Odile, the bootstrapped administrator, signed in on a browser of her own. */
const odileSignedIn = async (browser: Browser, page: Page): Promise<BrowserContext> => {
  const context = await freshBrowser(browser, page)
  const signedIn = await context.request.post('/api/auth/sign-in/email', {
    data: { email: ODILE.email, password: ODILE.password },
  })
  expect(signedIn.status(), 'Odile signs in').toBe(200)
  return context
}

interface CreatedLink {
  readonly id: string
  readonly url: string
}

/** Create a link on `request`; answer the raw response. */
const createLink = (
  request: APIRequestContext,
  body: Record<string, unknown>
): Promise<APIResponse> => request.post('/api/auth/invite-links', { data: body })

/** Create a link that must succeed; answer its id and address. */
const madeLink = async (
  request: APIRequestContext,
  body: Record<string, unknown>
): Promise<CreatedLink> => {
  const response = await createLink(request, body)
  expect(response.status(), await response.text()).toBe(201)
  const created = (await response.json()) as {
    readonly link: { readonly id: string }
    readonly url: string
  }
  return { id: created.link.id, url: created.url }
}

/** The path of a link, to follow it on whatever origin the test browser uses. */
const pathOf = (url: string): string => new URL(url).pathname

/** Ask for an invitation to `email` through the link at `path`. */
const askThrough = (
  request: APIRequestContext,
  path: string,
  email: string
): Promise<APIResponse> => request.post(path, { data: { email } })

/** The newest mail `address` received whose subject matches `subject`. */
const mailTo = (mailpit: MailpitHelper, address: string, subject: RegExp): Promise<MailpitEmail> =>
  mailpit.waitForEmail(
    (m) => m.To.some((to) => to.Address === address) && subject.test(m.Subject),
    {
      timeout: 15_000,
    }
  )

/** The invitation token in an invitation mail. */
const tokenOf = (mail: MailpitEmail): string => {
  const token = mail.Text.match(/token=([A-Za-z0-9_-]+)/)?.[1]
  expect(token, 'the mail carries an invitation link').toBeDefined()
  return token ?? ''
}

/** Accept an invitation as the person it was sent to. */
const accept = (request: APIRequestContext, token: string, name: string): Promise<APIResponse> =>
  request.post('/api/auth/admin/accept-invitation', {
    data: { token, password: SINGER_PASSWORD, name },
  })

/** The role of the account at `email`, or undefined when there is none. */
const roleOf = async (executeQuery: ExecuteQueryFn, email: string): Promise<string | undefined> =>
  (
    (await executeQuery('SELECT role FROM auth."user" WHERE lower(email) = lower($1)', [email]))
      .rows[0] as { readonly role: string } | undefined
  )?.role

/** Whether the person at `email` can sign in with the singers' password. */
const canSignIn = async (request: APIRequestContext, email: string): Promise<boolean> =>
  (
    await request.post('/api/auth/sign-in/email', { data: { email, password: SINGER_PASSWORD } })
  ).ok()

/** The audit entries of `action`, read as an administrator reads them. */
const auditEntries = async (
  admin: APIRequestContext,
  action: string
): Promise<readonly Record<string, unknown>[]> => {
  const response = await admin.get(`/api/admin/audit-log?action=${action}`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly items: readonly Record<string, unknown>[] }).items
}

/** How many invitations are pending in the store. */
const pendingInvitations = async (executeQuery: ExecuteQueryFn): Promise<number> =>
  (
    (
      await executeQuery(
        `SELECT count(*)::int AS n FROM auth.verification WHERE identifier LIKE 'invitation:%'`
      )
    ).rows[0] as { readonly n: number }
  ).n

/** The choir's sections, the table a manager's scope grants name. */
const SECTIONS_TABLE = {
  id: 2,
  name: 'sections',
  primaryKey: { type: 'text' as const, field: 'id' as const },
  fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
}

/** The planner where a manager leads one section, and singers may also join by a mailed link. */
const sectionedChoirApp = () => {
  const app = choirApp({
    extraAuth: {
      allowSignUp: true,
      strategies: [
        { type: 'emailAndPassword' as const, requireEmailVerification: false },
        { type: 'magicLink' as const },
      ],
      scopeTables: ['sections'],
    },
  })
  return { ...app, tables: [...app.tables, SECTIONS_TABLE] }
}

/** The id of the account at `email`. */
const idOf = async (executeQuery: ExecuteQueryFn, email: string): Promise<string> =>
  (
    (await executeQuery('SELECT id FROM auth."user" WHERE lower(email) = lower($1)', [email]))
      .rows[0] as { readonly id: string }
  ).id

/** How many scope grants the account at `email` holds. */
const grantsOf = async (executeQuery: ExecuteQueryFn, email: string): Promise<number> =>
  (
    (
      await executeQuery(
        `SELECT count(*)::int AS n FROM system.user_access a
           JOIN auth."user" u ON u.id = a.user_id WHERE lower(u.email) = lower($1)`,
        [email]
      )
    ).rows[0] as { readonly n: number }
  ).n

/** Make `email`'s account the way a mailed sign-in link makes it: no password. */
const joinByMailedLink = async (
  request: APIRequestContext,
  mailpit: MailpitHelper,
  email: string
): Promise<void> => {
  const asked = await request.post('/api/auth/sign-in/magic-link', {
    data: { email, callbackURL: '/' },
  })
  expect(asked.status(), await asked.text()).toBe(200)
  const mail = await mailTo(mailpit, email, /sign in/i)
  const token = (mail.HTML || mail.Text).match(/token=([^"&\s]+)/)?.[1]
  expect(token, 'the mail carries a sign-in link').toBeDefined()
  await request.get(`/api/auth/magic-link/verify?token=${token ?? ''}`)
}

/** What an asker can see of an answer: its status, body and the headers that differ by road. */
const answerShape = async (answer: APIResponse) => ({
  status: answer.status(),
  body: await answer.text(),
  contentType: answer.headers()['content-type'],
  cacheControl: answer.headers()['cache-control'],
  referrerPolicy: answer.headers()['referrer-policy'],
})

/** Mails `address` received whose subject matches `subject`, now. */
const mailsTo = async (
  mailpit: MailpitHelper,
  address: string,
  subject: RegExp
): Promise<readonly MailpitEmail[]> =>
  (await mailpit.searchMessages(`to:${address}`)).filter((m) => subject.test(m.Subject))

/** -018: a limit the server cannot read makes no link; the limits it has are kept. */
const expectUnknownLimitMakesNoLink = async (admin: APIRequestContext): Promise<void> => {
  const links = async () => {
    const listed = await admin.get('/api/auth/invite-links')
    expect(listed.status()).toBe(200)
    return ((await listed.json()) as { readonly items: readonly Record<string, unknown>[] }).items
  }
  const before = (await links()).length

  // WHEN: she limits a link with a name the route does not know, alone or beside one it knows
  const refused = {
    'a misspelt number of uses': ['maxUse', { maxUse: 1 }],
    'a misspelt lifetime': ['expires_in', { maxUses: 1, expires_in: '1d' }],
    'misspelt domains': ['allowedDomains', { allowedDomains: ['choeur-des-halles.example'] }],
  } as const
  for (const [why, [name, limit]] of Object.entries(refused)) {
    const response = await createLink(admin, { role: 'member', ...limit })

    // THEN: she is told which name, with 400
    const text = await response.text()
    expect(response.status(), `${why}: ${text}`).toBe(400)
    expect(JSON.parse(text), why).toMatchObject({ success: false, code: 'VALIDATION_ERROR' })
    expect(text, why).toContain(name)
  }

  // AND: no link was made
  expect(await links()).toHaveLength(before)

  // WHEN: she writes the same limits by the names the route has
  const made = await madeLink(admin, {
    role: 'member',
    maxUses: 1,
    expiresIn: '1d',
    allowedEmailDomains: ['choeur-des-halles.example'],
  })

  // THEN: the link carries them
  const kept = (await links()).find(({ id }) => id === made.id)
  expect(kept).toMatchObject({ maxUses: 1, allowedEmailDomains: ['choeur-des-halles.example'] })
  const lasts = Date.parse(String(kept?.['expiresAt'])) - Date.parse(String(kept?.['createdAt']))
  expect(lasts).toBe(86_400_000)
}

test.describe('US-AUTH-INVITE-LINKS: Invite links', () => {
  test(
    'API-AUTH-INVITE-LINKS-001: the server refuses to start, naming the key and the role, when invite links may grant an administrator role, the guest role of an anonymous strategy, or a role the app does not declare',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: three link policies the app cannot honour
      const administrator = choirApp({ inviteLinks: { roles: ['member', 'admin'] } })
      const guest = choirApp({
        inviteLinks: { roles: ['member', 'guest'] },
        extraAuth: {
          roles: [
            { name: 'manager', description: 'Leads the choir', level: 60 },
            { name: 'guest', description: 'Listens before joining', level: 5 },
          ],
          strategies: [
            { type: 'emailAndPassword' as const, requireEmailVerification: false },
            { type: 'anonymous' as const, role: 'guest' },
          ],
        },
      })
      const undeclared = choirApp({ inviteLinks: { roles: ['member', 'tenor'] } })

      // WHEN: each is started
      const adminRefusal = await bootRefusal(
        startServerWithSchema(administrator, { mode: 'spawn' })
      )
      const guestRefusal = await bootRefusal(startServerWithSchema(guest, { mode: 'spawn' }))
      const undeclaredRefusal = await bootRefusal(
        startServerWithSchema(undeclared, { mode: 'spawn' })
      )

      // THEN: each refuses, naming the key and the role
      expect(adminRefusal).toContain('inviteLinks')
      expect(adminRefusal).toContain('admin')
      expect(guestRefusal).toContain('inviteLinks')
      expect(guestRefusal).toContain('guest')
      expect(undeclaredRefusal).toContain('tenor')
    }
  )

  test(
    'API-AUTH-INVITE-LINKS-002: an administrator creates a link and is answered 201 with its address on the app origin, and the list of links never holds that address',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      // GIVEN: the planner, and Odile signed in
      await startServerWithSchema(choirApp(), { adminBootstrap: ODILE })
      const odile = await odileSignedIn(browser, page)
      const origin = new URL(page.url()).origin

      // WHEN: she makes a link for members, good for a week and 25 singers
      const created = await createLink(odile.request, {
        role: 'member',
        expiresIn: '7d',
        maxUses: 25,
      })

      // THEN: it is answered with its address on the app's own origin
      expect(created.status(), await created.text()).toBe(201)
      const body = (await created.json()) as {
        readonly link: {
          readonly id: string
          readonly role: string
          readonly maxUses: number
          readonly uses: number
        }
        readonly url: string
      }
      expect(body.url.startsWith(`${origin}/invite/`)).toBe(true)
      expect(body.link).toMatchObject({ role: 'member', maxUses: 25, uses: 0 })

      // AND: the list shows the link, never its address or secret
      const listed = await odile.request.get('/api/auth/invite-links')
      expect(listed.status()).toBe(200)
      const text = await listed.text()
      expect(text).toContain(body.link.id)
      expect(text).not.toContain(pathOf(body.url).split('/').at(-1) ?? 'no-secret')
      expect(text).not.toContain('url')
    }
  )

  test(
    'API-AUTH-INVITE-LINKS-003: opening a link shows the app name, the role label, an address field and a Send me an invitation button, served with no-store and no-referrer, and writes nothing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: a link for members
      await startServerWithSchema(choirApp(), { adminBootstrap: ODILE })
      const odile = await odileSignedIn(browser, page)
      const link = await madeLink(odile.request, { role: 'member' })
      const before = await pendingInvitations(executeQuery)

      // WHEN: a stranger opens it in her browser
      const response = await page.goto(pathOf(link.url))

      // THEN: the page names the choir and the role, and offers to send an invitation
      expect(response?.status()).toBe(200)
      await expect(page.getByText('Chœur des Halles').first()).toBeVisible()
      await expect(page.getByText(/member/i).first()).toBeVisible()
      await expect(page.getByLabel(/email/i)).toBeVisible()
      await expect(page.getByRole('button', { name: 'Send me an invitation' })).toBeVisible()

      // AND: it is neither cached nor referred onward
      const headers = response?.headers() ?? {}
      expect(headers['cache-control']).toContain('no-store')
      expect(headers['referrer-policy']).toBe('no-referrer')

      // AND: opening it wrote nothing
      expect(await pendingInvitations(executeQuery)).toBe(before)
    }
  )

  test(
    'API-AUTH-INVITE-LINKS-004: sending an address from the page answers 202, the address receives an invitation with the link role, and accepting it makes an account with that role, counts one use and records the use under the new account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: Hugo's link for members
      await startServerWithSchema(choirApp(), { adminBootstrap: ODILE })
      const hugo = await personWithRole({ browser, page, executeQuery }, HUGO, 'manager')
      const link = await madeLink(hugo.request, { role: 'member', maxUses: 25 })
      const lucie = mailpit.email('lucie')

      // WHEN: Lucie sends her address from the link's page
      const singer = await freshBrowser(browser, page)
      const asked = await askThrough(singer.request, pathOf(link.url), lucie)

      // THEN: it is accepted, and she receives an invitation
      expect(asked.status(), await asked.text()).toBe(202)
      expect(await asked.json()).toEqual({ status: 'sent' })
      const token = tokenOf(await mailTo(mailpit, lucie, /invit/i))

      // WHEN: she accepts it
      expect((await accept(singer.request, token, 'Lucie Bernard')).status()).toBe(200)

      // THEN: her account holds the link's role, and the link counts one use
      expect(await roleOf(executeQuery, lucie)).toBe('member')
      const listed = (await (await hugo.request.get('/api/auth/invite-links')).json()) as {
        readonly items: readonly { readonly id: string; readonly uses: number }[]
      }
      expect(listed.items.find((item) => item.id === link.id)?.uses).toBe(1)

      // AND: the use is recorded under her new account
      const odile = await odileSignedIn(browser, page)
      const used = await auditEntries(odile.request, 'user.invite_link.used')
      expect(used).toHaveLength(1)
      expect(used[0]).toMatchObject({ metadata: { linkId: link.id, role: 'member' } })
    }
  )

  test(
    'API-AUTH-INVITE-LINKS-005: the answer to sending an address is the same whether it has an account, has none, or was already invited from the link, and an address with an account receives a sign-in reminder and no invitation',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: Inès already sings in the choir, and a link for members
      await startServerWithSchema(choirApp(), { adminBootstrap: ODILE })
      // Her address is this test's own, so the reminder she receives can be read.
      const ines = { ...INES, email: mailpit.email('ines') }
      await personWithRole({ browser, page, executeQuery }, ines, 'member')
      const odile = await odileSignedIn(browser, page)
      const link = await madeLink(odile.request, { role: 'member' })
      const singer = await freshBrowser(browser, page)
      const newcomer = mailpit.email('lucie')

      // WHEN: a new address is sent twice, and Inès's address once
      const fresh = await askThrough(singer.request, pathOf(link.url), newcomer)
      const repeated = await askThrough(singer.request, pathOf(link.url), newcomer)
      const existing = await askThrough(singer.request, pathOf(link.url), ines.email)

      // THEN: all three get the same answer
      const reference = await fresh.text()
      expect(fresh.status()).toBe(202)
      for (const answer of [repeated, existing]) {
        expect(answer.status()).toBe(202)
        expect(await answer.text()).toBe(reference)
      }

      // AND: the repeat made no second invitation (the work runs after the answer)
      await expect.poll(() => pendingInvitations(executeQuery)).toBe(1)

      // AND: Inès is reminded to sign in, and is sent no invitation
      const reminder = await mailTo(mailpit, ines.email, /sign in|already/i)
      expect(reminder.Text).not.toMatch(/token=/)
      expect(await roleOf(executeQuery, ines.email)).toBe('member')
    }
  )

  test(
    'API-AUTH-INVITE-LINKS-006: a link that is unknown, expired or revoked shows the same no longer valid page with 404, and sending an address to it gets the same 404 with nothing sent',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: one link revoked, one past its expiry, and an address never issued
      await startServerWithSchema(choirApp(), { adminBootstrap: ODILE })
      const odile = await odileSignedIn(browser, page)
      const revoked = await madeLink(odile.request, { role: 'member' })
      expect((await odile.request.delete(`/api/auth/invite-links/${revoked.id}`)).status()).toBe(
        200
      )
      const expired = await madeLink(odile.request, { role: 'member', expiresIn: '1d' })
      await executeQuery(
        `UPDATE auth.invite_link SET expires_at = now() - interval '1 hour' WHERE id = $1`,
        [expired.id]
      )
      const unknown = `/invite/${'q'.repeat(43)}`
      const visitor = await freshBrowser(browser, page)
      const lucie = mailpit.email('lucie')

      // WHEN: each is opened and posted to
      const pages = await Promise.all(
        [pathOf(revoked.url), pathOf(expired.url), unknown].map((path) => visitor.request.get(path))
      )
      const posts = await Promise.all(
        [pathOf(revoked.url), pathOf(expired.url), unknown].map((path) =>
          askThrough(visitor.request, path, lucie)
        )
      )

      // THEN: every page is the same 404, saying the link is no longer valid
      const pageText = await pages[0]!.text()
      expect(pageText).toContain('This invite link is no longer valid.')
      for (const answer of pages) {
        expect(answer.status()).toBe(404)
        expect(await answer.text()).toBe(pageText)
      }

      // AND: every post is the same 404, and nothing was sent
      const postText = await posts[0]!.text()
      for (const answer of posts) {
        expect(answer.status()).toBe(404)
        expect(await answer.text()).toBe(postText)
      }
      expect(await mailpit.searchMessages(`to:${lucie}`)).toHaveLength(0)
    }
  )

  test(
    'API-AUTH-INVITE-LINKS-007: a link limited to one use sends invitations to two addresses; the first acceptance makes an account and the second is refused and makes none',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: a link good for one singer, asked by two
      await startServerWithSchema(choirApp(), { adminBootstrap: ODILE })
      const odile = await odileSignedIn(browser, page)
      const link = await madeLink(odile.request, { role: 'member', maxUses: 1 })
      const lucie = mailpit.email('lucie')
      const marc = mailpit.email('marc')
      const visitor = await freshBrowser(browser, page)
      expect((await askThrough(visitor.request, pathOf(link.url), lucie)).status()).toBe(202)
      expect((await askThrough(visitor.request, pathOf(link.url), marc)).status()).toBe(202)
      const lucieToken = tokenOf(await mailTo(mailpit, lucie, /invit/i))
      const marcToken = tokenOf(await mailTo(mailpit, marc, /invit/i))

      // WHEN: both accept, Lucie first
      const lucieBrowser = await freshBrowser(browser, page)
      const marcBrowser = await freshBrowser(browser, page)
      const first = await accept(lucieBrowser.request, lucieToken, 'Lucie Bernard')
      const second = await accept(marcBrowser.request, marcToken, 'Marc Aubry')

      // THEN: Lucie joins, and Marc is refused with no account to sign in to
      expect(first.status()).toBe(200)
      expect(second.ok()).toBe(false)
      expect(await canSignIn(marcBrowser.request, marc)).toBe(false)
      expect(await roleOf(executeQuery, lucie)).toBe('member')
    }
  )

  test(
    'API-AUTH-INVITE-LINKS-008: an address outside the link email domains is refused with 400 before anything is sent',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: a link kept to the conservatoire's addresses
      await startServerWithSchema(choirApp(), { adminBootstrap: ODILE })
      const odile = await odileSignedIn(browser, page)
      const link = await madeLink(odile.request, {
        role: 'member',
        allowedEmailDomains: ['conservatoire.example'],
      })
      const visitor = await freshBrowser(browser, page)
      const outsider = mailpit.email('lucie')

      // WHEN: an address elsewhere is sent
      const refused = await askThrough(visitor.request, pathOf(link.url), outsider)

      // THEN: it is refused, and nothing is stored or sent
      expect(refused.status()).toBe(400)
      expect(await pendingInvitations(executeQuery)).toBe(0)
      expect(await mailpit.searchMessages(`to:${outsider}`)).toHaveLength(0)
    }
  )

  test(
    'API-AUTH-INVITE-LINKS-009: only creators make links: a member is answered 404, a manager asking for a role above her own level or one the configuration does not list is refused with 400, and a read-only API key is answered 404',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: links may grant member or viewer, and creators are administrators and managers
      await startServerWithSchema(
        choirApp({ inviteLinks: { roles: ['member', 'viewer'], creators: ['admin', 'manager'] } }),
        { adminBootstrap: ODILE }
      )
      const ines = await personWithRole({ browser, page, executeQuery }, INES, 'member')
      const hugo = await personWithRole({ browser, page, executeQuery }, HUGO, 'manager')
      const odile = await odileSignedIn(browser, page)

      // WHEN: Inès tries to make a link
      // THEN: the route does not exist for her
      expect((await createLink(ines.request, { role: 'viewer' })).status()).toBe(404)

      // WHEN: Hugo asks for an administrator link, and one for a role not listed
      const tooHigh = await createLink(hugo.request, { role: 'admin' })
      const unlisted = await createLink(hugo.request, { role: 'manager' })

      // THEN: both are refused, and he can still make a member link
      expect(tooHigh.status()).toBe(400)
      expect(unlisted.status()).toBe(400)
      expect((await createLink(hugo.request, { role: 'member' })).status()).toBe(201)

      // WHEN: a read-only key of Odile's tries to make one
      const minted = await odile.request.post('/api/auth/api-key/create', {
        data: { name: 'Tableau des répétitions', scope: { access: 'read' } },
      })
      expect(minted.status()).toBe(200)
      const asKey = { 'x-api-key': ((await minted.json()) as { readonly key: string }).key }

      // THEN: it is answered as no such route, while it may list
      expect(
        (
          await request.post('/api/auth/invite-links', { headers: asKey, data: { role: 'member' } })
        ).status()
      ).toBe(404)
      expect((await request.get('/api/auth/invite-links', { headers: asKey })).status()).toBe(200)
    }
  )

  test(
    'API-AUTH-INVITE-LINKS-010: an invitation sent through a link that is revoked before it is accepted can no longer be accepted',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, mailpit }) => {
      // GIVEN: Lucie asked through a link and holds her invitation
      await startServerWithSchema(choirApp(), { adminBootstrap: ODILE })
      const odile = await odileSignedIn(browser, page)
      const link = await madeLink(odile.request, { role: 'member' })
      const lucie = mailpit.email('lucie')
      const singer = await freshBrowser(browser, page)
      expect((await askThrough(singer.request, pathOf(link.url), lucie)).status()).toBe(202)
      const token = tokenOf(await mailTo(mailpit, lucie, /invit/i))

      // WHEN: Odile revokes the link, then Lucie accepts
      expect((await odile.request.delete(`/api/auth/invite-links/${link.id}`)).status()).toBe(200)
      const accepted = await accept(singer.request, token, 'Lucie Bernard')

      // THEN: the acceptance is refused, and she cannot sign in
      expect(accepted.ok()).toBe(false)
      expect(await canSignIn(singer.request, lucie)).toBe(false)
    }
  )

  test(
    'API-AUTH-INVITE-LINKS-011: creating and revoking a link are recorded in the audit log under the person who acted with the role, and no audit entry holds the link address or a typed address',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: Hugo makes a link, Lucie asks through it, Hugo revokes it
      await startServerWithSchema(choirApp(), { adminBootstrap: ODILE })
      const hugo = await personWithRole({ browser, page, executeQuery }, HUGO, 'manager')
      const hugoId = (
        (await executeQuery('SELECT id FROM auth."user" WHERE email = $1', [HUGO.email]))
          .rows[0] as {
          readonly id: string
        }
      ).id
      const link = await madeLink(hugo.request, { role: 'viewer' })
      const lucie = mailpit.email('lucie')
      const singer = await freshBrowser(browser, page)
      expect((await askThrough(singer.request, pathOf(link.url), lucie)).status()).toBe(202)
      expect((await hugo.request.delete(`/api/auth/invite-links/${link.id}`)).status()).toBe(200)

      // WHEN: Odile reads the audit log
      const odile = await odileSignedIn(browser, page)
      const created = await auditEntries(odile.request, 'user.invite_link.created')
      const revoked = await auditEntries(odile.request, 'user.invite_link.revoked')
      const everything = await (await odile.request.get('/api/admin/audit-log')).text()

      // THEN: both acts are Hugo's, with the role
      expect(created).toHaveLength(1)
      expect(created[0]).toMatchObject({ actor: { id: hugoId }, metadata: { role: 'viewer' } })
      expect(revoked).toHaveLength(1)
      expect(revoked[0]).toMatchObject({ actor: { id: hugoId } })

      // AND: no entry holds the link's secret or Lucie's address
      expect(everything).not.toContain(pathOf(link.url).split('/').at(-1) ?? 'no-secret')
      expect(everything).not.toContain(lucie)
    }
  )

  test(
    'API-AUTH-INVITE-LINKS-012: the 11th address sent through links from one client address within an hour is refused with 429 and sends nothing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, mailpit }) => {
      // GIVEN: a link, asked ten times from one place
      await startServerWithSchema(choirApp(), {
        adminBootstrap: ODILE,
        rateLimitWindowSeconds: 3600,
      })
      const odile = await odileSignedIn(browser, page)
      const link = await madeLink(odile.request, { role: 'member' })
      const visitor = await freshBrowser(browser, page)
      for (let nth = 1; nth <= 10; nth++) {
        const answer = await askThrough(
          visitor.request,
          pathOf(link.url),
          mailpit.email(`choriste${String(nth)}`)
        )
        expect(answer.status(), `address ${String(nth)}`).toBe(202)
      }

      // WHEN: an eleventh is sent
      const eleventh = mailpit.email('choriste11')
      const refused = await askThrough(visitor.request, pathOf(link.url), eleventh)

      // THEN: it is refused, and nothing reaches that address
      expect(refused.status()).toBe(429)
      expect(await mailpit.searchMessages(`to:${eleventh}`)).toHaveLength(0)
    }
  )

  test(
    'API-AUTH-INVITE-LINKS-013: an app without invite links answers 404 to the link routes and pages',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      // GIVEN: the planner without invite links
      await startServerWithSchema(choirApp({ inviteLinks: false }), { adminBootstrap: ODILE })
      const odile = await odileSignedIn(browser, page)

      // WHEN: Odile tries to make a link, and a visitor opens one
      const created = await createLink(odile.request, { role: 'member' })
      const opened = await odile.request.get(`/invite/${'q'.repeat(43)}`)

      // THEN: neither exists
      expect(created.status()).toBe(404)
      expect(opened.status()).toBe(404)
    }
  )

  test(
    "API-AUTH-INVITE-LINKS-014: an address whose account was made by a mailed link, asked through a scoped manager's link, receives a sign-in reminder and nothing else, no invitation and no grant; a new address's invitation carries no grant until it is accepted, and accepting it passes the manager's grants on",
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: Hugo leads the altos, Léa already joined by a mailed link (no password),
      // and Hugo shares a link for members
      await startServerWithSchema(sectionedChoirApp(), { adminBootstrap: ODILE })
      const hugo = await personWithRole({ browser, page, executeQuery }, HUGO, 'manager')
      await executeQuery([
        "INSERT INTO sections (id, name) VALUES ('altos', 'Altos'), ('basses', 'Basses')",
        userAccessInsert('postgres', {
          userId: await idOf(executeQuery, HUGO.email),
          tableSlug: 'sections',
          recordIds: ['altos'],
          role: 'manager',
        }),
      ])
      const lea = mailpit.email('lea')
      const leaBrowser = await freshBrowser(browser, page)
      await joinByMailedLink(leaBrowser.request, mailpit, lea)
      expect(await roleOf(executeQuery, lea)).toBe('member')
      const link = await madeLink(hugo.request, { role: 'member' })
      const lucie = mailpit.email('lucie')

      // WHEN: someone sends Léa's address through the link, then Lucie sends her own
      const singer = await freshBrowser(browser, page)
      expect((await askThrough(singer.request, pathOf(link.url), lea)).status()).toBe(202)
      expect((await askThrough(singer.request, pathOf(link.url), lucie)).status()).toBe(202)
      const lucieToken = tokenOf(await mailTo(mailpit, lucie, /invit/i))
      const reminder = await mailTo(mailpit, lea, /already/i)

      // THEN: Léa's account is left as it was: a reminder, no invitation, no grant
      expect(reminder.Text).not.toMatch(/token=/)
      expect(await mailsTo(mailpit, lea, /invit/i)).toHaveLength(0)
      expect(await grantsOf(executeQuery, lea)).toBe(0)
      expect(await pendingInvitations(executeQuery)).toBe(1)

      // AND: Lucie's invitation carries no grant before she accepts it
      expect(await grantsOf(executeQuery, lucie)).toBe(0)

      // WHEN: she accepts it
      expect((await accept(singer.request, lucieToken, 'Lucie Bernard')).status()).toBe(200)

      // THEN: she joins as a member inside Hugo's section
      expect(await roleOf(executeQuery, lucie)).toBe('member')
      expect(await grantsOf(executeQuery, lucie)).toBe(1)
    }
  )

  test(
    'API-AUTH-INVITE-LINKS-015: sending an address gets the same status, body and headers for a new address, an address with an account and a banned address, and the banned address receives nothing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: Inès sings in the choir, Bastien was banned from it, and a link for members
      await startServerWithSchema(choirApp(), { adminBootstrap: ODILE })
      const ines = { ...INES, email: mailpit.email('ines') }
      const bastien = {
        email: mailpit.email('bastien'),
        password: 'Choeur-Bastien-Basse-2026',
        name: 'Bastien Royer',
      }
      await personWithRole({ browser, page, executeQuery }, ines, 'member')
      await personWithRole({ browser, page, executeQuery }, bastien, 'member')
      const odile = await odileSignedIn(browser, page)
      const banned = await odile.request.post('/api/auth/admin/ban-user', {
        data: { userId: await idOf(executeQuery, bastien.email) },
      })
      expect(banned.status(), await banned.text()).toBe(200)
      const link = await madeLink(odile.request, { role: 'member' })
      const lucie = mailpit.email('lucie')

      // WHEN: the three addresses are sent from the link's page, the banned one first
      const singer = await freshBrowser(browser, page)
      const answers = []
      for (const address of [bastien.email, lucie, ines.email]) {
        answers.push(await askThrough(singer.request, pathOf(link.url), address))
      }

      // THEN: the three answers are the same
      const [reference, ...others] = answers
      expect(reference!.status()).toBe(202)
      for (const answer of others) {
        expect(await answerShape(answer)).toEqual(await answerShape(reference!))
      }

      // AND: Lucie is invited and Inès reminded, while Bastien receives nothing
      await mailTo(mailpit, lucie, /invit/i)
      await mailTo(mailpit, ines.email, /already/i)
      expect(await mailpit.searchMessages(`to:${bastien.email}`)).toHaveLength(0)
    }
  )

  test(
    'API-AUTH-INVITE-LINKS-016: in an app whose default language is French, the sign-in reminder an address with an account receives is written in French',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the planner in French only, Inès already in the choir, and a link for members
      await startServerWithSchema(
        {
          ...choirApp(),
          languages: {
            default: 'fr',
            supported: [
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
            ],
          },
        },
        { adminBootstrap: ODILE }
      )
      const ines = { ...INES, email: mailpit.email('ines') }
      await personWithRole({ browser, page, executeQuery }, ines, 'member')
      const odile = await odileSignedIn(browser, page)
      const link = await madeLink(odile.request, { role: 'member' })

      // WHEN: her address is sent through the link
      const singer = await freshBrowser(browser, page)
      expect((await askThrough(singer.request, pathOf(link.url), ines.email)).status()).toBe(202)

      // THEN: the reminder she receives is in French
      const reminder = await mailpit.waitForEmail(
        (m) => m.To.some((to) => to.Address === ines.email) && /compte/i.test(m.Subject),
        { timeout: 15_000 }
      )
      expect(reminder.Subject).toBe('Vous avez déjà un compte sur Chœur des Halles')
      expect(reminder.Text).toContain('connectez-vous avec cette adresse')
      expect(reminder.Text).not.toMatch(/token=/)
    }
  )

  test(
    'API-AUTH-INVITE-LINKS-017: a link whose creator is moved to a role below the role it grants is answered as a dead link, and the invitation it sent before can no longer be accepted',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: soloists may be invited by link, by managers and by section leads alike;
      // Hugo, a manager, shares a soloist link and Lucie holds its invitation
      await startServerWithSchema(
        choirApp({
          inviteLinks: {
            roles: ['member', 'soloist'],
            creators: ['admin', 'manager', 'section-lead'],
          },
          extraAuth: {
            roles: [
              { name: 'manager', description: 'Leads the choir', level: 60 },
              { name: 'soloist', description: 'Sings the solos', level: 50 },
              { name: 'section-lead', description: 'Leads one section', level: 40 },
            ],
          },
        }),
        { adminBootstrap: ODILE }
      )
      const hugo = await personWithRole({ browser, page, executeQuery }, HUGO, 'manager')
      const link = await madeLink(hugo.request, { role: 'soloist' })
      const lucie = mailpit.email('lucie')
      const singer = await freshBrowser(browser, page)
      expect((await askThrough(singer.request, pathOf(link.url), lucie)).status()).toBe(202)
      const token = tokenOf(await mailTo(mailpit, lucie, /invit/i))

      // WHEN: Odile makes Hugo a section lead, below the soloists he invited
      const odile = await odileSignedIn(browser, page)
      const moved = await odile.request.post('/api/auth/admin/set-role', {
        data: { userId: await idOf(executeQuery, HUGO.email), role: 'section-lead' },
      })
      expect(moved.status(), await moved.text()).toBe(200)

      // THEN: the link reads as dead to whoever opens it
      const opened = await singer.request.get(pathOf(link.url))
      expect(opened.status()).toBe(404)
      expect(await opened.text()).toContain('This invite link is no longer valid.')

      // AND: Lucie's invitation from it is refused, and she has no account to sign in to
      expect((await accept(singer.request, token, 'Lucie Bernard')).ok()).toBe(false)
      expect(await canSignIn(singer.request, lucie)).toBe(false)
    }
  )

  test(
    'API-AUTH-INVITE-LINKS-018: a link asked for with a limit the route does not know is refused with 400 naming it and no link is made, and the limits it has are kept',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      // GIVEN: the choir's planner, and Odile, its administrator, signed in
      await startServerWithSchema(choirApp(), { adminBootstrap: ODILE })
      const odile = await odileSignedIn(browser, page)
      // WHEN: she limits a link with misspelt names, then with the right ones (in the helper)
      // THEN: 400 naming each and no link, then one link that carries its limits
      await expectUnknownLimitMakesNoLink(odile.request)
    }
  )

  test(
    'API-AUTH-INVITE-LINKS-REGRESSION: a manager shares a link, two people join through it with its role, and a dead link reveals nothing',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, browser, request, startServerWithSchema, executeQuery, mailpit }) => {
      await test.step('API-AUTH-INVITE-LINKS-001: a policy granting an administrator, guest or undeclared role refuses to start', async () => {
        const administrator = await bootRefusal(
          startServerWithSchema(choirApp({ inviteLinks: { roles: ['member', 'admin'] } }), {
            mode: 'spawn',
          })
        )
        expect(administrator).toContain('inviteLinks')
        expect(administrator).toContain('admin')
        const guest = await bootRefusal(
          startServerWithSchema(
            choirApp({
              inviteLinks: { roles: ['member', 'guest'] },
              extraAuth: {
                roles: [
                  { name: 'manager', description: 'Leads the choir', level: 60 },
                  { name: 'guest', description: 'Listens before joining', level: 5 },
                ],
                strategies: [
                  { type: 'emailAndPassword' as const, requireEmailVerification: false },
                  { type: 'anonymous' as const, role: 'guest' },
                ],
              },
            }),
            { mode: 'spawn' }
          )
        )
        expect(guest).toContain('inviteLinks')
        expect(guest).toContain('guest')
        const undeclared = await bootRefusal(
          startServerWithSchema(choirApp({ inviteLinks: { roles: ['member', 'tenor'] } }), {
            mode: 'spawn',
          })
        )
        expect(undeclared).toContain('tenor')
      })

      await startServerWithSchema(choirApp(), { adminBootstrap: ODILE })
      const hugo = await personWithRole({ browser, page, executeQuery }, HUGO, 'manager')
      const hugoId = (
        (await executeQuery('SELECT id FROM auth."user" WHERE email = $1', [HUGO.email]))
          .rows[0] as { readonly id: string }
      ).id
      const odile = await odileSignedIn(browser, page)
      let link: CreatedLink = { id: '', url: '' }
      let answerToNewAddress: Awaited<ReturnType<typeof answerShape>> | undefined

      await test.step('API-AUTH-INVITE-LINKS-002: a creator makes a link answered with its address', async () => {
        link = await madeLink(hugo.request, { role: 'member', maxUses: 2 })
        expect(link.url.startsWith(`${new URL(page.url()).origin}/invite/`)).toBe(true)
        const listed = await (await hugo.request.get('/api/auth/invite-links')).text()
        expect(listed).toContain(link.id)
        expect(listed).not.toContain('url')
        expect(listed).not.toContain(pathOf(link.url).split('/').at(-1) ?? 'no-secret')
      })

      await test.step('API-AUTH-INVITE-LINKS-003: opening a link shows its page, unstored, and writes nothing', async () => {
        const before = await pendingInvitations(executeQuery)
        const response = await page.goto(pathOf(link.url))
        expect(response?.status()).toBe(200)
        await expect(page.getByText('Chœur des Halles').first()).toBeVisible()
        await expect(page.getByLabel(/email/i)).toBeVisible()
        await expect(page.getByRole('button', { name: 'Send me an invitation' })).toBeVisible()
        expect(response?.headers()['cache-control']).toContain('no-store')
        expect(response?.headers()['referrer-policy']).toBe('no-referrer')
        expect(await pendingInvitations(executeQuery)).toBe(before)
      })

      await test.step('API-AUTH-INVITE-LINKS-004: two singers join through it with its role', async () => {
        for (const name of ['lucie', 'marc']) {
          const address = mailpit.email(name)
          const singer = await freshBrowser(browser, page)
          expect((await askThrough(singer.request, pathOf(link.url), address)).status()).toBe(202)
          expect(
            (
              await accept(singer.request, tokenOf(await mailTo(mailpit, address, /invit/i)), name)
            ).status()
          ).toBe(200)
          expect(await roleOf(executeQuery, address)).toBe('member')
        }
        const used = await auditEntries(odile.request, 'user.invite_link.used')
        expect(used).toHaveLength(2)
        expect(used[0]).toMatchObject({ metadata: { linkId: link.id, role: 'member' } })
      })

      await test.step('API-AUTH-INVITE-LINKS-005: an address with an account gets the same answer and a reminder', async () => {
        const ines = { ...INES, email: mailpit.email('ines') }
        await personWithRole({ browser, page, executeQuery }, ines, 'member')
        const open = await madeLink(odile.request, { role: 'member' })
        const singer = await freshBrowser(browser, page)
        const before = await pendingInvitations(executeQuery)
        const fresh = await askThrough(singer.request, pathOf(open.url), mailpit.email('chloe'))
        const repeated = await askThrough(singer.request, pathOf(open.url), mailpit.email('chloe'))
        const existing = await askThrough(singer.request, pathOf(open.url), ines.email)
        const reference = await fresh.text()
        expect(fresh.status()).toBe(202)
        answerToNewAddress = await answerShape(fresh)
        for (const answer of [repeated, existing]) {
          expect(answer.status()).toBe(202)
          expect(await answer.text()).toBe(reference)
        }
        await expect.poll(() => pendingInvitations(executeQuery)).toBe(before + 1)
        const reminder = await mailTo(mailpit, ines.email, /sign in|already/i)
        expect(reminder.Text).not.toMatch(/token=/)
      })

      await test.step('API-AUTH-INVITE-LINKS-015: a banned address gets the answer a new address gets', async () => {
        const banned = {
          email: mailpit.email('gaston'),
          password: 'Choeur-Gaston-Tenor-2026',
          name: 'Gaston Lebrun',
        }
        await personWithRole({ browser, page, executeQuery }, banned, 'member')
        expect(
          (
            await odile.request.post('/api/auth/admin/ban-user', {
              data: { userId: await idOf(executeQuery, banned.email) },
            })
          ).status()
        ).toBe(200)
        const open = await madeLink(odile.request, { role: 'member' })
        const singer = await freshBrowser(browser, page)
        const toBanned = await askThrough(singer.request, pathOf(open.url), banned.email)
        expect(await answerShape(toBanned)).toEqual(answerToNewAddress)
      })

      await test.step('API-AUTH-INVITE-LINKS-007: a one-use link makes one account of two invitations', async () => {
        const once = await madeLink(odile.request, { role: 'member', maxUses: 1 })
        const visitor = await freshBrowser(browser, page)
        const first = mailpit.email('jeanne')
        const second = mailpit.email('paul')
        expect((await askThrough(visitor.request, pathOf(once.url), first)).status()).toBe(202)
        expect((await askThrough(visitor.request, pathOf(once.url), second)).status()).toBe(202)
        const firstToken = tokenOf(await mailTo(mailpit, first, /invit/i))
        const secondToken = tokenOf(await mailTo(mailpit, second, /invit/i))
        const secondBrowser = await freshBrowser(browser, page)
        expect((await accept(visitor.request, firstToken, 'Jeanne Roux')).status()).toBe(200)
        expect((await accept(secondBrowser.request, secondToken, 'Paul Morel')).ok()).toBe(false)
        expect(await canSignIn(secondBrowser.request, second)).toBe(false)
      })

      await test.step('API-AUTH-INVITE-LINKS-008: an address outside the link domains is refused before anything is sent', async () => {
        const kept = await madeLink(odile.request, {
          role: 'member',
          allowedEmailDomains: ['conservatoire.example'],
        })
        const visitor = await freshBrowser(browser, page)
        const outsider = mailpit.email('outsider')
        expect((await askThrough(visitor.request, pathOf(kept.url), outsider)).status()).toBe(400)
        expect(await mailpit.searchMessages(`to:${outsider}`)).toHaveLength(0)
      })

      await test.step('API-AUTH-INVITE-LINKS-009: only creators make links, within their level and the listed roles', async () => {
        const member = await freshBrowser(browser, page)
        const ines = await member.request.post('/api/auth/sign-in/email', {
          data: { email: mailpit.email('ines'), password: INES.password },
        })
        expect(ines.status()).toBe(200)
        expect((await createLink(member.request, { role: 'viewer' })).status()).toBe(404)
        expect((await createLink(hugo.request, { role: 'admin' })).status()).toBe(400)
        expect((await createLink(hugo.request, { role: 'manager' })).status()).toBe(400)
        const minted = await odile.request.post('/api/auth/api-key/create', {
          data: { name: 'Tableau des répétitions', scope: { access: 'read' } },
        })
        expect(minted.status()).toBe(200)
        const asKey = { 'x-api-key': ((await minted.json()) as { readonly key: string }).key }
        expect(
          (
            await request.post('/api/auth/invite-links', {
              headers: asKey,
              data: { role: 'member' },
            })
          ).status()
        ).toBe(404)
        expect((await request.get('/api/auth/invite-links', { headers: asKey })).status()).toBe(200)
      })

      await test.step('API-AUTH-INVITE-LINKS-010: an invitation from a link revoked before acceptance is refused', async () => {
        const doomed = await madeLink(odile.request, { role: 'member' })
        const address = mailpit.email('basile')
        const singer = await freshBrowser(browser, page)
        expect((await askThrough(singer.request, pathOf(doomed.url), address)).status()).toBe(202)
        const token = tokenOf(await mailTo(mailpit, address, /invit/i))
        expect((await odile.request.delete(`/api/auth/invite-links/${doomed.id}`)).status()).toBe(
          200
        )
        expect((await accept(singer.request, token, 'Basile Roy')).ok()).toBe(false)
        expect(await canSignIn(singer.request, address)).toBe(false)
      })

      await test.step('API-AUTH-INVITE-LINKS-011: creating and revoking are audited under the person who acted, without any address', async () => {
        const viewers = await madeLink(hugo.request, { role: 'viewer' })
        const address = mailpit.email('agathe')
        const singer = await freshBrowser(browser, page)
        expect((await askThrough(singer.request, pathOf(viewers.url), address)).status()).toBe(202)
        expect((await hugo.request.delete(`/api/auth/invite-links/${viewers.id}`)).status()).toBe(
          200
        )
        const created = (await auditEntries(odile.request, 'user.invite_link.created')).filter(
          (entry) =>
            (entry['metadata'] as { readonly role?: string } | undefined)?.role === 'viewer'
        )
        expect(created).toHaveLength(1)
        expect(created[0]).toMatchObject({ actor: { id: hugoId }, metadata: { role: 'viewer' } })
        const revoked = await auditEntries(odile.request, 'user.invite_link.revoked')
        expect(
          revoked.some((entry) => (entry['actor'] as { readonly id?: string }).id === hugoId)
        ).toBe(true)
        const everything = await (await odile.request.get('/api/admin/audit-log')).text()
        expect(everything).not.toContain(pathOf(viewers.url).split('/').at(-1) ?? 'no-secret')
        expect(everything).not.toContain(address)
      })

      await test.step('API-AUTH-INVITE-LINKS-018: a limit the route does not know makes no link, and the limits it has are kept', async () => {
        await expectUnknownLimitMakesNoLink(odile.request)
      })

      await test.step('API-AUTH-INVITE-LINKS-006: a revoked link reveals nothing', async () => {
        expect((await hugo.request.delete(`/api/auth/invite-links/${link.id}`)).status()).toBe(200)
        const visitor = await freshBrowser(browser, page)
        const revoked = await visitor.request.get(pathOf(link.url))
        const unknown = await visitor.request.get(`/invite/${'q'.repeat(43)}`)
        expect(revoked.status()).toBe(404)
        expect(await revoked.text()).toBe(await unknown.text())
        expect(await revoked.text()).toContain('This invite link is no longer valid.')
        const posted = await askThrough(visitor.request, pathOf(link.url), mailpit.email('late'))
        expect(posted.status()).toBe(404)
      })

      await test.step('API-AUTH-INVITE-LINKS-012: the 11th address from one client address in an hour is refused', async () => {
        // A reboot step: a fresh server, its hourly counts empty.
        await startServerWithSchema(choirApp(), {
          adminBootstrap: ODILE,
          rateLimitWindowSeconds: 3600,
          freshDatabase: true,
        })
        const admin = await odileSignedIn(browser, page)
        const busy = await madeLink(admin.request, { role: 'member' })
        const visitor = await freshBrowser(browser, page)
        for (let nth = 1; nth <= 10; nth++) {
          const answer = await askThrough(
            visitor.request,
            pathOf(busy.url),
            mailpit.email(`choriste${String(nth)}`)
          )
          expect(answer.status(), `address ${String(nth)}`).toBe(202)
        }
        const eleventh = mailpit.email('choriste11')
        expect((await askThrough(visitor.request, pathOf(busy.url), eleventh)).status()).toBe(429)
        expect(await mailpit.searchMessages(`to:${eleventh}`)).toHaveLength(0)
      })

      await test.step('API-AUTH-INVITE-LINKS-013: an app without invite links answers 404 to their routes', async () => {
        // A reboot step: the same planner, with no link policy.
        await startServerWithSchema(choirApp({ inviteLinks: false }), {
          adminBootstrap: ODILE,
          freshDatabase: true,
        })
        const admin = await odileSignedIn(browser, page)
        expect((await createLink(admin.request, { role: 'member' })).status()).toBe(404)
        expect((await admin.request.get(`/invite/${'q'.repeat(43)}`)).status()).toBe(404)
      })

      await test.step('API-AUTH-INVITE-LINKS-014: an existing account is only reminded, and a scoped creator grants pass on at acceptance', async () => {
        // A reboot step: the sectioned planner, where singers may also join by a mailed link.
        await startServerWithSchema(sectionedChoirApp(), {
          adminBootstrap: ODILE,
          freshDatabase: true,
        })
        const lead = await personWithRole({ browser, page, executeQuery }, HUGO, 'manager')
        await executeQuery([
          "INSERT INTO sections (id, name) VALUES ('altos', 'Altos'), ('basses', 'Basses')",
          userAccessInsert('postgres', {
            userId: await idOf(executeQuery, HUGO.email),
            tableSlug: 'sections',
            recordIds: ['altos'],
            role: 'manager',
          }),
        ])
        const lea = mailpit.email('lea-regression')
        await joinByMailedLink((await freshBrowser(browser, page)).request, mailpit, lea)
        const members = await madeLink(lead.request, { role: 'member' })
        const lucie = mailpit.email('lucie-regression')
        const singer = await freshBrowser(browser, page)
        expect((await askThrough(singer.request, pathOf(members.url), lea)).status()).toBe(202)
        expect((await askThrough(singer.request, pathOf(members.url), lucie)).status()).toBe(202)
        const lucieToken = tokenOf(await mailTo(mailpit, lucie, /invit/i))
        expect((await mailTo(mailpit, lea, /already/i)).Text).not.toMatch(/token=/)
        expect(await mailsTo(mailpit, lea, /invit/i)).toHaveLength(0)
        expect(await grantsOf(executeQuery, lea)).toBe(0)
        expect(await grantsOf(executeQuery, lucie)).toBe(0)
        expect((await accept(singer.request, lucieToken, 'Lucie Bernard')).status()).toBe(200)
        expect(await grantsOf(executeQuery, lucie)).toBe(1)
      })

      await test.step('API-AUTH-INVITE-LINKS-016 and API-AUTH-INVITE-LINKS-017: a French reminder, and a link dead once its creator is moved below it', async () => {
        // A reboot step: the planner in French, with soloists and section leads.
        await startServerWithSchema(
          {
            ...choirApp({
              inviteLinks: {
                roles: ['member', 'soloist'],
                creators: ['admin', 'manager', 'section-lead'],
              },
              extraAuth: {
                roles: [
                  { name: 'manager', description: 'Leads the choir', level: 60 },
                  { name: 'soloist', description: 'Sings the solos', level: 50 },
                  { name: 'section-lead', description: 'Leads one section', level: 40 },
                ],
              },
            }),
            languages: {
              default: 'fr',
              supported: [
                { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
              ],
            },
          },
          { adminBootstrap: ODILE, freshDatabase: true }
        )
        const ines = { ...INES, email: mailpit.email('ines-fr') }
        await personWithRole({ browser, page, executeQuery }, ines, 'member')
        const lead = await personWithRole({ browser, page, executeQuery }, HUGO, 'manager')
        const soloists = await madeLink(lead.request, { role: 'soloist' })
        const singer = await freshBrowser(browser, page)
        const toInes = await askThrough(singer.request, pathOf(soloists.url), ines.email)
        expect(toInes.status()).toBe(202)
        const reminder = await mailTo(mailpit, ines.email, /compte/i)
        expect(reminder.Subject).toBe('Vous avez déjà un compte sur Chœur des Halles')
        expect(reminder.Text).toContain('connectez-vous avec cette adresse')

        const lucie = mailpit.email('lucie-soloist')
        expect((await askThrough(singer.request, pathOf(soloists.url), lucie)).status()).toBe(202)
        const token = tokenOf(await mailTo(mailpit, lucie, /invit/i))
        const admin = await odileSignedIn(browser, page)
        const moved = await admin.request.post('/api/auth/admin/set-role', {
          data: { userId: await idOf(executeQuery, HUGO.email), role: 'section-lead' },
        })
        expect(moved.status()).toBe(200)
        expect((await singer.request.get(pathOf(soloists.url))).status()).toBe(404)
        expect((await accept(singer.request, token, 'Lucie Bernard')).ok()).toBe(false)
        expect(await canSignIn(singer.request, lucie)).toBe(false)
      })
    }
  )
})
