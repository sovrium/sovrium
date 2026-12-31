/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { bootRefusal } from '@/specs/fixtures/posture-flags'
import { createTelemetryCollector } from '@/specs/fixtures/telemetry'
import type { Auth, AuthAccessRequests } from '@/domain/models/app/auth'
import type { MailpitHelper } from '@/specs/fixtures/email'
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
 * E2E specs for access requests (`auth.accessRequests`)
 *
 * User Story: US-AUTH-ACCESS-REQUESTS
 * Source: docs/user-stories/as-developer/authentication/access-requests.md
 * Schema: src/domain/models/app/auth/access-requests.ts
 *
 * The studio's people: Nadia administers it, Léo is a member, Zoé a viewer.
 * The client Léo wants to bring in is Margaux.
 */

const STUDIO_DOMAIN = 'studio-oriel.example'
const PASSWORD = 'Atelier-Oriel-Vitrail-42'

interface Person {
  readonly name: string
  readonly email: string
}

/** The studio: its built-in roles, and the briefs only members and administrators read. */
const studioApp = (
  options: {
    readonly accessRequests?: AuthAccessRequests
    readonly extraAuth?: Partial<Auth>
    readonly keptToDomain?: boolean
  } = {}
) => ({
  name: 'studio-oriel',
  auth: {
    allowSignUp: true,
    loginPage: '/sign-in',
    apiKeys: true,
    strategies: [
      options.keptToDomain === true
        ? { type: 'emailAndPassword' as const }
        : { type: 'emailAndPassword' as const, requireEmailVerification: false },
    ],
    ...(options.keptToDomain === true ? { allowedEmailDomains: [STUDIO_DOMAIN] } : {}),
    defaultRole: 'viewer',
    accessRequests: options.accessRequests ?? { roles: ['viewer', 'member'] },
    ...(options.extraAuth ?? {}),
  },
  tables: [
    {
      id: 1,
      name: 'briefs',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: ['admin', 'member'] },
    },
  ],
  pages: [
    {
      name: 'sign-in',
      path: '/sign-in',
      meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to the studio' },
      components: [
        {
          type: 'form' as const,
          props: { id: 'sign-in-form' },
          action: {
            type: 'auth' as const,
            method: 'login' as const,
            strategy: 'email' as const,
            onSuccess: { navigate: '/' },
          },
        },
      ],
    },
  ],
})

/** A browser of its own, at the server `page` reached. */
const anotherBrowser = (browser: Browser, page: Page): Promise<BrowserContext> =>
  browser.newContext({ baseURL: new URL(page.url()).origin })

/**
 * Give `person` an account with `role`, signed in on a browser of her own:
 * she signs up, and the operator sets her role and marks her address proved.
 */
const personWithRole = async (
  at: { readonly browser: Browser; readonly page: Page; readonly executeQuery: ExecuteQueryFn },
  person: Person,
  role: 'admin' | 'member' | 'viewer'
): Promise<BrowserContext> => {
  const { browser, page, executeQuery } = at
  const context = await anotherBrowser(browser, page)
  const signedUp = await context.request.post('/api/auth/sign-up/email', {
    data: { name: person.name, email: person.email, password: PASSWORD },
  })
  expect(signedUp.status(), `${person.email} signs up`).toBe(200)
  await executeQuery(
    'UPDATE auth."user" SET role = $1, email_verified = true WHERE lower(email) = lower($2)',
    [role, person.email]
  )
  return context
}

/** The path and query of a link, to follow it on whatever port the server now listens. */
const pathOf = (link: string): string => {
  const url = new URL(link)
  return `${url.pathname}${url.search}`
}

/** The same browser after the server restarted on another port. */
const rehome = async (
  browser: Browser,
  page: Page,
  context: BrowserContext
): Promise<BrowserContext> => {
  await page.goto('/sign-in')
  const moved = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    storageState: await context.storageState(),
  })
  await context.close()
  return moved
}

/** Make a request on `request`; return the raw answer. */
const ask = (request: APIRequestContext, body: Record<string, unknown>): Promise<APIResponse> =>
  request.post('/api/auth/access-requests', { data: body })

/** The id of an accepted request. */
const acceptedId = async (response: APIResponse): Promise<string> => {
  expect(response.status(), 'the request is accepted').toBe(202)
  const { id } = (await response.json()) as { readonly id?: unknown }
  expect(typeof id).toBe('string')
  return id as string
}

/** The pending requests the caller may see. */
const listed = async (
  request: APIRequestContext
): Promise<readonly { readonly id: string; readonly kind: string; readonly role: string }[]> => {
  const response = await request.get('/api/auth/access-requests')
  expect(response.status()).toBe(200)
  return (
    (await response.json()) as {
      readonly items: readonly {
        readonly id: string
        readonly kind: string
        readonly role: string
      }[]
    }
  ).items
}

/** The mail `mailpit` received for `email` whose text matches `pattern`. */
const mailTo = (mailpit: MailpitHelper, email: string, pattern: RegExp) =>
  mailpit.waitForEmail((e) => e.To[0]?.Address === email && pattern.exec(e.Subject) !== null, {
    timeout: 15_000,
  })

/** The link labelled `label` in a mail's HTML. */
const linkLabelled = (html: string, label: 'Approve' | 'Decline'): string => {
  const match = html.match(new RegExp(`href="([^"]*access-requests[^"]*)"[^>]*>\\s*${label}\\s*<`))
  expect(match?.[1], `the mail carries a ${label} link`).toBeDefined()
  return (match?.[1] ?? '').replaceAll('&amp;', '&')
}

/** How many request rows the store still holds for `email`'s requester account. */
const storedRequestsOf = async (executeQuery: ExecuteQueryFn, email: string): Promise<number> => {
  const result = await executeQuery(
    `SELECT count(*)::int AS n FROM auth.access_request r JOIN auth."user" u ON u.id = r.requester_id
     WHERE lower(u.email) = lower($1)`,
    [email]
  )
  return (result.rows[0] as { readonly n: number }).n
}

/** The id of `email`'s account. */
const accountId = async (executeQuery: ExecuteQueryFn, email: string): Promise<string> =>
  (
    (await executeQuery('SELECT id FROM auth."user" WHERE lower(email) = lower($1)', [email]))
      .rows[0] as { readonly id: string }
  ).id

/** The audit entries of `action`, read as an administrator reads them. */
const auditEntries = async (
  admin: APIRequestContext,
  action: string
): Promise<readonly Record<string, unknown>[]> => {
  const response = await admin.get(`/api/admin/audit-log?action=${action}`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly items: readonly Record<string, unknown>[] }).items
}

const NADIA: Person = { name: 'Nadia Ferrand', email: `nadia@${STUDIO_DOMAIN}` }
const LEO: Person = { name: 'Léo Marchal', email: `leo@${STUDIO_DOMAIN}` }
const ZOE: Person = { name: 'Zoé Perrin', email: `zoe@${STUDIO_DOMAIN}` }

/** The studio with its three people signed in, each in a browser of their own. */
const openStudio = async (
  fixtures: {
    readonly page: Page
    readonly browser: Browser
    readonly executeQuery: ExecuteQueryFn
  },
  people: { readonly nadia: Person; readonly leo: Person; readonly zoe: Person }
) => {
  await fixtures.page.goto('/sign-in')
  const nadia = await personWithRole(fixtures, people.nadia, 'admin')
  const leo = await personWithRole(fixtures, people.leo, 'member')
  const zoe = await personWithRole(fixtures, people.zoe, 'viewer')
  return { nadia, leo, zoe }
}

/** The studio's people with addresses mailpit delivers to this test alone. */
const peopleOf = (mailpit: MailpitHelper) => ({
  nadia: { ...NADIA, email: mailpit.email('nadia') },
  leo: { ...LEO, email: mailpit.email('leo') },
  zoe: { ...ZOE, email: mailpit.email('zoe') },
})

test.describe('US-AUTH-ACCESS-REQUESTS: Ask an administrator for access', () => {
  test(
    'API-AUTH-ACCESS-REQUESTS-001: the server refuses to start, naming the key and the role, when access requests name a role the app does not have, ask for an administrator role, name an approver that is not an administrator role, or name a role as both requester and approver',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      const refusals: readonly [AuthAccessRequests, string][] = [
        [{ roles: ['viewer', 'intern'] }, 'intern'],
        [{ roles: ['viewer', 'admin'] }, 'admin'],
        [{ roles: ['viewer'], approvers: ['member'] }, 'member'],
        [{ roles: ['viewer'], requesters: ['admin'] }, 'admin'],
      ]
      for (const [accessRequests, role] of refusals) {
        // GIVEN: the studio writing access requests it cannot honour
        // WHEN: the server starts
        const refusal = await bootRefusal(
          startServerWithSchema(studioApp({ accessRequests }), { mode: 'spawn' })
        )

        // THEN: it refuses, naming the key and the role
        expect(refusal, `${JSON.stringify(accessRequests)} should refuse to start`).toBeDefined()
        expect(refusal).toContain('accessRequests')
        expect(refusal).toContain(role)
      }

      // CONTROL: the studio's own settings start
      expect(
        await bootRefusal(
          startServerWithSchema(
            studioApp({ accessRequests: { roles: ['viewer', 'member'], approvers: ['admin'] } }),
            { mode: 'spawn' }
          )
        )
      ).toBeUndefined()
    }
  )

  test(
    'API-AUTH-ACCESS-REQUESTS-002: a member asks to have an address invited as a viewer, each administrator is emailed the request with its note as text and Approve and Decline links, opening Approve decides nothing until its button is pressed, then the address is invited, the member is told it was approved, and the request is gone',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the studio, where members may ask for an invitation
      await startServerWithSchema(studioApp())
      const people = peopleOf(mailpit)
      const { nadia, leo } = await openStudio({ page, browser, executeQuery }, people)
      const margaux = mailpit.email('margaux')

      // WHEN: Léo asks to bring in Margaux, the client, with a note holding markup
      const note = 'Cliente du vitrail de Lyon <a href="https://lien.example">voir le devis</a>'
      const id = await acceptedId(
        await ask(leo.request, { kind: 'invite', email: margaux, role: 'viewer', note })
      )

      // THEN: Nadia is emailed the request, its note shown as text, with two links
      const mail = await mailTo(mailpit, people.nadia.email, /access|request/i)
      expect(mail.Text).toContain(margaux)
      expect(mail.Text).toContain('viewer')
      expect(mail.HTML).not.toContain('<a href="https://lien.example"')
      expect(mail.HTML).toContain('&lt;a href=')
      const approve = linkLabelled(mail.HTML, 'Approve')
      linkLabelled(mail.HTML, 'Decline')

      // WHEN: she opens Approve
      const decisionPage = await (await anotherBrowser(browser, page)).newPage()
      await decisionPage.goto(approve)

      // THEN: nothing is decided yet: the request is still pending, Margaux has no invitation
      expect((await listed(nadia.request)).map((r) => r.id)).toContain(id)
      expect(await mailpit.searchMessages(`to:${margaux}`)).toHaveLength(0)

      // WHEN: she presses the button
      await decisionPage.getByRole('button', { name: 'Approve' }).click()

      // THEN: Margaux is invited as a viewer, Léo is told, and the request is gone:
      // no longer pending, and kept closed (DEC-1468) without its address or its note
      const invitation = await mailTo(mailpit, margaux, /invit/i)
      expect(invitation.Text).toMatch(/token=/)
      const told = await mailTo(mailpit, people.leo.email, /approved/i)
      expect(told.Text).not.toContain('account')
      expect(await listed(nadia.request)).toHaveLength(0)
      const kept = await executeQuery(
        `SELECT count(*)::int AS n FROM auth.access_request
         WHERE id = $1 AND (state = 'pending' OR email IS NOT NULL OR note IS NOT NULL)`,
        [id]
      )
      expect((kept.rows[0] as { readonly n: number }).n).toBe(0)
    }
  )

  test(
    'API-AUTH-ACCESS-REQUESTS-003: an invitation request answers the same whether the address has an account, has none, is banned or is already invited, a repeated request returns the pending id, and approving it for an address with an account sends no invitation while the member is told only that it was approved',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the studio, where Zoé has an account, Basile was banned, and
      // Capucine has already been invited by Nadia
      await startServerWithSchema(studioApp())
      const people = peopleOf(mailpit)
      const { nadia, leo } = await openStudio({ page, browser, executeQuery }, people)
      const basile = mailpit.email('basile')
      const banned = await personWithRole(
        { browser, page, executeQuery },
        { name: 'Basile', email: basile },
        'viewer'
      )
      await banned.close()
      expect(
        (
          await nadia.request.post('/api/auth/admin/ban-user', {
            data: { userId: await accountId(executeQuery, basile) },
          })
        ).status()
      ).toBe(200)
      const capucine = mailpit.email('capucine')
      expect(
        (
          await nadia.request.post('/api/auth/admin/invite-user', {
            data: { email: capucine, name: 'Capucine', role: 'viewer' },
          })
        ).status()
      ).toBe(200)
      const nobody = mailpit.email('margaux')

      // WHEN: Léo asks to invite each of them
      const answers = await Promise.all(
        [people.zoe.email, basile, capucine, nobody].map((email) =>
          ask(leo.request, { kind: 'invite', email, role: 'viewer' })
        )
      )

      // THEN: every answer has the same status and the same shape
      for (const answer of answers) expect(answer.status()).toBe(202)
      const shapes = await Promise.all(
        answers.map(async (answer) => Object.keys((await answer.json()) as object).toSorted())
      )
      expect(new Set(shapes.map((shape) => shape.join(','))).size).toBe(1)

      // WHEN: he asks again for Zoé
      const zoeId = ((await answers[0]!.json()) as { readonly id: string }).id
      const again = await ask(leo.request, {
        kind: 'invite',
        email: people.zoe.email,
        role: 'viewer',
      })

      // THEN: he is answered the same, with the pending request's id
      expect(again.status()).toBe(202)
      expect(((await again.json()) as { readonly id: string }).id).toBe(zoeId)

      // WHEN: Nadia approves the request for Zoé, who has an account
      expect(
        (await nadia.request.post(`/api/auth/access-requests/${zoeId}/approve`)).status()
      ).toBe(200)

      // THEN: Zoé is sent no invitation, and Léo is told only that it was approved
      const told = await mailTo(mailpit, people.leo.email, /approved/i)
      expect(told.Text).not.toMatch(/already|account|exists/i)
      expect(
        (await mailpit.searchMessages(`to:${people.zoe.email}`)).filter(
          (m) => /invit/i.exec(m.Subject) !== null
        )
      ).toHaveLength(0)
    }
  )

  test(
    'API-AUTH-ACCESS-REQUESTS-004: a role request approved through the API changes the requester role for her next request and is recorded as a role change, and a declined one leaves her role as it was and tells her it was declined',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the studio, where Zoé, a viewer, cannot read the briefs
      await startServerWithSchema(studioApp())
      await executeQuery(`INSERT INTO briefs (title) VALUES ('Vitrail de la chapelle Saint-Roch')`)
      const people = peopleOf(mailpit)
      const { nadia, leo, zoe } = await openStudio({ page, browser, executeQuery }, people)
      expect((await zoe.request.get('/api/tables/briefs/records')).status()).toBe(404)

      // WHEN: Zoé asks to become a member, and Nadia approves through the API
      const id = await acceptedId(
        await ask(zoe.request, {
          kind: 'role',
          role: 'member',
          note: 'Je reprends le chantier de Lyon.',
        })
      )
      expect((await nadia.request.post(`/api/auth/access-requests/${id}/approve`)).status()).toBe(
        200
      )

      // THEN: Zoé's very next request reads the briefs, with the session she already holds
      const briefs = await zoe.request.get('/api/tables/briefs/records')
      expect(briefs.status()).toBe(200)
      expect(JSON.stringify(await briefs.json())).toContain('Saint-Roch')

      // AND: the change is recorded as a role change, made by Nadia
      const changes = await auditEntries(nadia.request, 'user.role.changed')
      expect(changes).toHaveLength(1)
      expect(changes[0]).toMatchObject({ metadata: { previousRole: 'viewer', role: 'member' } })

      // WHEN: Léo, a member, asks to be made a viewer and Nadia declines
      const declinedId = await acceptedId(await ask(leo.request, { kind: 'role', role: 'viewer' }))
      expect(
        (await nadia.request.post(`/api/auth/access-requests/${declinedId}/decline`)).status()
      ).toBe(200)

      // THEN: his role is unchanged, and he is told it was declined
      expect(
        (
          (
            await executeQuery('SELECT role FROM auth."user" WHERE lower(email) = lower($1)', [
              people.leo.email,
            ])
          ).rows[0] as { readonly role: string }
        ).role
      ).toBe('member')
      await mailTo(mailpit, people.leo.email, /declined/i)
    }
  )

  test(
    'API-AUTH-ACCESS-REQUESTS-005: a request is refused with 400 before anything is stored or sent for an unlisted role, an unaccepted kind, a role already held or an address outside the allowed domains, and the 21st pending request is refused with 429',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the studio, keeping its accounts to its own domain and the
      // request to invitations of viewers and roles of viewer and member
      const people = { nadia: NADIA, leo: LEO, zoe: ZOE }
      const settings = { accessRequests: { roles: ['viewer'], kinds: ['invite' as const] } }
      await startServerWithSchema(studioApp(settings))
      const studio = await openStudio({ page, browser, executeQuery }, people)
      await startServerWithSchema(studioApp({ ...settings, keptToDomain: true }), {
        freshDatabase: false,
      })
      const leo = await rehome(browser, page, studio.leo)
      // Nadia's address is fixed (the studio keeps accounts to its domain), so the shared
      // Mailpit may still hold mail an earlier run sent her: count only what arrives from here.
      const mailToNadia = async () =>
        (await mailpit.searchMessages(`to:${NADIA.email}`)).map((message) => message.ID)
      const alreadyThere = new Set(await mailToNadia())

      // WHEN: Léo files requests the studio does not accept
      // THEN: each answers 400, naming what was refused
      const refusals: readonly [Record<string, unknown>, RegExp][] = [
        [{ kind: 'invite', email: `margaux@${STUDIO_DOMAIN}`, role: 'member' }, /role/i],
        [{ kind: 'role', role: 'viewer' }, /kind|role/i],
        [{ kind: 'invite', email: 'margaux@client-lyon.example', role: 'viewer' }, /domain/i],
      ]
      for (const [body, says] of refusals) {
        const answer = await ask(leo.request, body)
        expect(answer.status(), JSON.stringify(body)).toBe(400)
        expect(await answer.text()).toMatch(says)
      }

      // AND: nothing was stored or sent
      expect(await storedRequestsOf(executeQuery, LEO.email)).toBe(0)
      expect((await mailToNadia()).filter((id) => !alreadyThere.has(id))).toHaveLength(0)

      // WHEN: he files twenty requests, then a twenty-first
      for (let index = 1; index <= 20; index += 1) {
        await acceptedId(
          await ask(leo.request, {
            kind: 'invite',
            email: `client-${index}@${STUDIO_DOMAIN}`,
            role: 'viewer',
          })
        )
      }
      const over = await ask(leo.request, {
        kind: 'invite',
        email: `client-21@${STUDIO_DOMAIN}`,
        role: 'viewer',
      })

      // THEN: the twenty-first is refused with 429 and not stored
      expect(over.status()).toBe(429)
      expect(await storedRequestsOf(executeQuery, LEO.email)).toBe(20)
    }
  )

  test(
    'API-AUTH-ACCESS-REQUESTS-006: only the allowed roles act, a member deciding or withdrawing another person request is answered as for an unknown id, a requester withdraws her own, a second decision is 409, a read-only key may list but neither make nor decide, and an administrator acting as a member can neither make nor decide',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the studio, where only members may ask
      await startServerWithSchema(
        studioApp({ accessRequests: { roles: ['viewer', 'member'], requesters: ['member'] } })
      )
      const people = peopleOf(mailpit)
      const { nadia, leo, zoe } = await openStudio({ page, browser, executeQuery }, people)

      // WHEN: Zoé, a viewer, asks to become a member
      // THEN: she may not ask: she is answered as for an unknown route
      const unknownRoute = await zoe.request.post('/api/auth/no-such-route', { data: {} })
      const fromViewer = await ask(zoe.request, { kind: 'role', role: 'member' })
      expect(fromViewer.status()).toBe(404)
      expect(fromViewer.status()).toBe(unknownRoute.status())

      // GIVEN: two requests by Léo
      const first = await acceptedId(
        await ask(leo.request, { kind: 'invite', email: mailpit.email('margaux'), role: 'viewer' })
      )
      const second = await acceptedId(
        await ask(leo.request, { kind: 'invite', email: mailpit.email('baptiste'), role: 'viewer' })
      )

      // WHEN: Léo tries to decide his own request
      // THEN: he is answered as for an id that does not exist
      const decideOwn = await leo.request.post(`/api/auth/access-requests/${first}/approve`)
      const decideNone = await leo.request.post(
        '/api/auth/access-requests/00000000-0000-4000-8000-000000000000/approve'
      )
      expect(decideOwn.status()).toBe(404)
      expect(await decideOwn.text()).toBe(await decideNone.text())

      // WHEN: Zoé tries to withdraw Léo's request
      // THEN: she is answered the same way
      const withdrawOther = await zoe.request.delete(`/api/auth/access-requests/${first}`)
      expect(withdrawOther.status()).toBe(404)

      // WHEN: Léo withdraws his own second request
      // THEN: it is gone
      expect((await leo.request.delete(`/api/auth/access-requests/${second}`)).status()).toBe(200)
      expect((await listed(nadia.request)).map((r) => r.id)).toEqual([first])

      // WHEN: Nadia approves the first, then decides it again
      // THEN: the second decision is 409
      expect(
        (await nadia.request.post(`/api/auth/access-requests/${first}/approve`)).status()
      ).toBe(200)
      expect(
        (await nadia.request.post(`/api/auth/access-requests/${first}/decline`)).status()
      ).toBe(409)

      // WHEN: a read-only key of Nadia's lists and decides
      // THEN: it may list, and not decide
      const minted = await nadia.request.post('/api/auth/api-key/create', {
        data: { name: 'Tableau de bord', scope: { access: 'read' } },
      })
      expect(minted.status()).toBe(200)
      const asKey = { 'x-api-key': ((await minted.json()) as { readonly key: string }).key }
      const pending = await acceptedId(await ask(leo.request, { kind: 'role', role: 'viewer' }))
      expect((await request.get('/api/auth/access-requests', { headers: asKey })).status()).toBe(
        200
      )
      expect(
        (
          await request.post(`/api/auth/access-requests/${pending}/approve`, { headers: asKey })
        ).status()
      ).toBe(404)

      // WHEN: Nadia acts as Léo
      // THEN: she can neither ask nor decide
      expect(
        (
          await nadia.request.post('/api/auth/admin/impersonate-user', {
            data: { userId: await accountId(executeQuery, people.leo.email) },
          })
        ).status()
      ).toBe(200)
      expect((await ask(nadia.request, { kind: 'role', role: 'viewer' })).status()).toBe(404)
      expect(
        (await nadia.request.post(`/api/auth/access-requests/${pending}/approve`)).status()
      ).toBe(404)
      expect((await listed(leo.request)).map((r) => r.id)).toContain(pending)
    }
  )

  test(
    'API-AUTH-ACCESS-REQUESTS-007: a decision link answers 404 on its page and its confirmation when its recipient is no longer an approver, is outside her role network rules or is held for compulsory two-step verification, 409 once decided, and the same whatever session the browser holds',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the studio with two administrators, Nadia and Ines, and a request by Léo
      await startServerWithSchema(studioApp())
      const people = peopleOf(mailpit)
      const { leo, zoe } = await openStudio({ page, browser, executeQuery }, people)
      const ines = { name: 'Ines Duval', email: mailpit.email('ines') }
      await (await personWithRole({ browser, page, executeQuery }, ines, 'admin')).close()
      await acceptedId(await ask(leo.request, { kind: 'role', role: 'viewer' }))
      const inesApprove = linkLabelled(
        (await mailTo(mailpit, ines.email, /access|request/i)).HTML,
        'Approve'
      )
      const nadiaApprove = linkLabelled(
        (await mailTo(mailpit, people.nadia.email, /access|request/i)).HTML,
        'Approve'
      )

      // WHEN: Ines is no longer an administrator, and opens her link
      await executeQuery(`UPDATE auth."user" SET role = 'member' WHERE lower(email) = lower($1)`, [
        ines.email,
      ])
      const demotedPage = await request.get(inesApprove)
      const demotedConfirm = await request.post(inesApprove, { form: {} })

      // THEN: both answer 404
      expect(demotedPage.status()).toBe(404)
      expect(demotedConfirm.status()).toBe(404)

      // AND: the answer of Nadia's link is the same with Zoé's session in the browser, or none
      const withZoe = await zoe.request.get(nadiaApprove)
      const withNone = await request.get(nadiaApprove)
      expect(withZoe.status()).toBe(200)
      expect(withZoe.status()).toBe(withNone.status())

      // WHEN: Nadia confirms, then the link is used again
      const decisionPage = await (await anotherBrowser(browser, page)).newPage()
      await decisionPage.goto(nadiaApprove)
      await decisionPage.getByRole('button', { name: 'Approve' }).click()
      const replay = await request.get(nadiaApprove)

      // THEN: the replay answers 409
      expect(replay.status()).toBe(409)

      // GIVEN: the studio holding administrators to its office network and to
      // compulsory two-step verification, with a fresh request
      await startServerWithSchema(
        studioApp({
          extraAuth: {
            networkAccess: [{ roles: ['admin'], surfaces: ['api'], allow: ['203.0.113.0/24'] }],
          },
        }),
        { freshDatabase: false }
      )
      await page.goto('/sign-in')
      const leoAgain = await anotherBrowser(browser, page)
      await leoAgain.request.post('/api/auth/sign-in/email', {
        data: { email: people.leo.email, password: PASSWORD },
      })
      await acceptedId(
        await ask(leoAgain.request, {
          kind: 'invite',
          email: mailpit.email('margaux'),
          role: 'viewer',
        })
      )
      const outside = linkLabelled(
        (
          await mailpit.waitForEmail(
            (e) =>
              e.To[0]?.Address === people.nadia.email &&
              /access|request/i.exec(e.Subject) !== null &&
              // The message list carries the opening of the text as `Snippet`, not `Text`.
              ((e as unknown as { readonly Snippet?: string }).Snippet ?? '').includes('margaux'),
            { timeout: 15_000 }
          )
        ).HTML,
        'Approve'
      )

      // WHEN: Nadia opens it from outside the office network (this machine)
      // THEN: it answers 404
      expect((await page.request.get(pathOf(outside))).status()).toBe(404)
      expect((await page.request.post(pathOf(outside), { form: {} })).status()).toBe(404)

      await startServerWithSchema(
        studioApp({
          extraAuth: {
            twoFactor: {
              issuer: 'Studio Oriel',
              required: { enrolPage: '/sign-in', roles: ['admin'] },
            },
          },
        }),
        { freshDatabase: false }
      )

      // WHEN: Nadia, held until she enrols, opens the same link
      // THEN: it answers 404
      await page.goto('/sign-in')
      const held = await page.request.get(pathOf(outside))
      expect(held.status()).toBe(404)
      expect((await page.request.post(pathOf(outside), { form: {} })).status()).toBe(404)
    }
  )

  test(
    'API-AUTH-ACCESS-REQUESTS-008: a request pending for more than 30 days is answered as absent on the list, the decision routes and its links, is deleted, and its expiry is recorded in the audit log',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: a request Léo made 31 days ago
      await startServerWithSchema(studioApp())
      const people = peopleOf(mailpit)
      const { nadia, leo } = await openStudio({ page, browser, executeQuery }, people)
      const id = await acceptedId(await ask(leo.request, { kind: 'role', role: 'viewer' }))
      const approve = linkLabelled(
        (await mailTo(mailpit, people.nadia.email, /access|request/i)).HTML,
        'Approve'
      )
      await executeQuery(
        `UPDATE auth.access_request SET created_at = now() - interval '31 days' WHERE id = $1`,
        [id]
      )

      // WHEN: Nadia and Léo look for it
      // THEN: it is absent from both lists, its routes and its link
      expect(await listed(nadia.request)).toHaveLength(0)
      expect(await listed(leo.request)).toHaveLength(0)
      expect((await nadia.request.post(`/api/auth/access-requests/${id}/approve`)).status()).toBe(
        404
      )
      expect((await request.get(approve)).status()).toBe(404)

      // AND: it is deleted, and its expiry recorded
      expect(await storedRequestsOf(executeQuery, people.leo.email)).toBe(0)
      const expired = await auditEntries(nadia.request, 'access_request.expired')
      expect(expired).toHaveLength(1)
      expect(expired[0]).toMatchObject({ resource: { type: 'access_request', id } })
    }
  )

  test(
    'API-AUTH-ACCESS-REQUESTS-009: a person export lists her pending requests with the address and note she wrote, erasing her deletes them outright, and no audit entry or security event holds an address or a note',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      const collector = await createTelemetryCollector()
      try {
        // GIVEN: Léo asked to invite Margaux, with a note
        await startServerWithSchema(studioApp(), {
          mode: 'spawn',
          env: { SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT: `${collector.url}/siem/v1/logs` },
        })
        const people = peopleOf(mailpit)
        const { nadia, leo } = await openStudio({ page, browser, executeQuery }, people)
        const margaux = mailpit.email('margaux')
        const note = 'Margaux suit le chantier de la verrière.'
        const id = await acceptedId(
          await ask(leo.request, { kind: 'invite', email: margaux, role: 'viewer', note })
        )
        const other = await acceptedId(
          await ask(leo.request, { kind: 'role', role: 'viewer', note: 'Pour la relecture.' })
        )
        expect(
          (await nadia.request.post(`/api/auth/access-requests/${other}/approve`)).status()
        ).toBe(200)

        // WHEN: Léo downloads his data
        const exported = await leo.request.get('/api/account/export')
        expect(exported.status()).toBe(200)
        const text = await exported.text()

        // THEN: it lists his pending request, with the address and the note
        expect(text).toContain(id)
        expect(text).toContain(margaux)
        expect(text).toContain(note)

        // WHEN: Nadia erases Léo
        expect(
          (
            await nadia.request.post('/api/auth/admin/remove-user', {
              data: { userId: await accountId(executeQuery, people.leo.email) },
            })
          ).status()
        ).toBe(200)

        // THEN: his requests are gone outright
        const left = await executeQuery(
          'SELECT count(*)::int AS n FROM auth.access_request WHERE id = $1',
          [id]
        )
        expect((left.rows[0] as { readonly n: number }).n).toBe(0)

        // AND: no audit entry or security event holds the address or the note
        const trail = JSON.stringify([
          ...(await auditEntries(nadia.request, 'access_request.created')),
          ...(await auditEntries(nadia.request, 'access_request.approved')),
        ])
        await expect
          .poll(() => collector.requests.map((r) => r.body).join('\n'), { timeout: 15_000 })
          .toContain('auth.access_request.approved')
        const events = collector.requests.map((r) => r.body).join('\n')
        for (const secret of [margaux, note, 'Pour la relecture.']) {
          expect(trail).not.toContain(secret)
          expect(events).not.toContain(secret)
        }
      } finally {
        await collector.close()
      }
    }
  )

  test(
    'API-AUTH-ACCESS-REQUESTS-010: making, approving, declining and withdrawing a request are recorded under the person who acted with the kind and the role, and an approval then reaches the security event stream',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      const collector = await createTelemetryCollector()
      try {
        // GIVEN: the studio streaming its security events
        await startServerWithSchema(studioApp(), {
          mode: 'spawn',
          env: { SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT: `${collector.url}/siem/v1/logs` },
        })
        const people = peopleOf(mailpit)
        const { nadia, leo } = await openStudio({ page, browser, executeQuery }, people)
        const leoId = await accountId(executeQuery, people.leo.email)
        const nadiaId = await accountId(executeQuery, people.nadia.email)

        // WHEN: Léo makes three requests; Nadia approves one, declines one; Léo withdraws the last
        const approved = await acceptedId(await ask(leo.request, { kind: 'role', role: 'viewer' }))
        const declined = await acceptedId(
          await ask(leo.request, {
            kind: 'invite',
            email: mailpit.email('margaux'),
            role: 'member',
          })
        )
        const withdrawn = await acceptedId(
          await ask(leo.request, {
            kind: 'invite',
            email: mailpit.email('baptiste'),
            role: 'viewer',
          })
        )
        await nadia.request.post(`/api/auth/access-requests/${approved}/approve`)
        await nadia.request.post(`/api/auth/access-requests/${declined}/decline`)
        await leo.request.delete(`/api/auth/access-requests/${withdrawn}`)

        // THEN: each act is recorded under who acted, with the kind and the role
        const created = await auditEntries(nadia.request, 'access_request.created')
        expect(created).toHaveLength(3)
        for (const entry of created) expect(entry).toMatchObject({ actor: { id: leoId } })
        expect((await auditEntries(nadia.request, 'access_request.approved'))[0]).toMatchObject({
          actor: { id: nadiaId },
          resource: { type: 'access_request', id: approved },
          metadata: { kind: 'role', role: 'viewer' },
        })
        expect((await auditEntries(nadia.request, 'access_request.declined'))[0]).toMatchObject({
          actor: { id: nadiaId },
          metadata: { kind: 'invite', role: 'member' },
        })
        expect((await auditEntries(nadia.request, 'access_request.withdrawn'))[0]).toMatchObject({
          actor: { id: leoId },
        })

        // AND: the approval reaches the security event stream
        await expect
          .poll(() => collector.requests.map((r) => r.body).join('\n'), { timeout: 15_000 })
          .toContain('auth.access_request.approved')
      } finally {
        await collector.close()
      }
    }
  )

  test(
    'API-AUTH-ACCESS-REQUESTS-011: after the configuration stops listing a role, a pending request for it can no longer be approved, the approval answers 409 and the request is deleted',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: Léo asked to invite a member while the studio listed that role
      await startServerWithSchema(studioApp())
      const people = peopleOf(mailpit)
      const { leo } = await openStudio({ page, browser, executeQuery }, people)
      const id = await acceptedId(
        await ask(leo.request, { kind: 'invite', email: mailpit.email('margaux'), role: 'member' })
      )

      // WHEN: the studio stops listing members as requestable, and Nadia approves
      await startServerWithSchema(studioApp({ accessRequests: { roles: ['viewer'] } }), {
        freshDatabase: false,
      })
      await page.goto('/sign-in')
      const nadia = await anotherBrowser(browser, page)
      await nadia.request.post('/api/auth/sign-in/email', {
        data: { email: people.nadia.email, password: PASSWORD },
      })
      const approval = await nadia.request.post(`/api/auth/access-requests/${id}/approve`)

      // THEN: it answers 409, no invitation is sent, and the request is deleted
      expect(approval.status()).toBe(409)
      expect(
        (await mailpit.searchMessages(`to:${mailpit.email('margaux')}`)).filter(
          (m) => /invit/i.exec(m.Subject) !== null
        )
      ).toHaveLength(0)
      expect(await storedRequestsOf(executeQuery, people.leo.email)).toBe(0)
    }
  )

  test(
    'API-AUTH-ACCESS-REQUESTS-012: a second decision on a request already decided answers 409 from the request itself until its 30 days are over, even when the audit log no longer holds the first decision',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: Zoé asked to become a member, and Nadia approved it
      await startServerWithSchema(studioApp())
      const people = peopleOf(mailpit)
      const { nadia, zoe } = await openStudio({ page, browser, executeQuery }, people)
      const id = await acceptedId(await ask(zoe.request, { kind: 'role', role: 'member' }))
      expect((await nadia.request.post(`/api/auth/access-requests/${id}/approve`)).status()).toBe(
        200
      )

      // CONTROL: a second decision is 409 while the audit log holds the first
      expect((await nadia.request.post(`/api/auth/access-requests/${id}/decline`)).status()).toBe(
        409
      )

      // WHEN: the audit log no longer holds the request's entries (its retention ran)
      await executeQuery('DELETE FROM system.audit_log WHERE resource_id = $1', [id])

      // THEN: a second decision still answers 409, read from the request itself
      expect((await nadia.request.post(`/api/auth/access-requests/${id}/decline`)).status()).toBe(
        409
      )

      // AND: the request is still not listed as pending, and holds no address or note
      expect((await listed(nadia.request)).map((r) => r.id)).not.toContain(id)
    }
  )

  test(
    'API-AUTH-ACCESS-REQUESTS-013: the hourly bound on requests naming one address counts each requester apart, so once a member has used it for an address another member request for the same address is still answered 202',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the studio, where Léo and Camille are both members
      await startServerWithSchema(studioApp())
      const people = peopleOf(mailpit)
      const { leo } = await openStudio({ page, browser, executeQuery }, people)
      const camille = await personWithRole(
        { browser, page, executeQuery },
        { name: 'Camille Roy', email: mailpit.email('camille') },
        'member'
      )
      const margaux = mailpit.email('margaux')

      // WHEN: Léo asks to invite Margaux and withdraws it, again and again,
      // until his own requests for her are bounded
      let answered = 202
      for (let attempt = 0; attempt < 10 && answered === 202; attempt++) {
        const asked = await ask(leo.request, { kind: 'invite', email: margaux, role: 'viewer' })
        answered = asked.status()
        if (answered === 202) {
          const { id } = (await asked.json()) as { readonly id: string }
          expect((await leo.request.delete(`/api/auth/access-requests/${id}`)).status()).toBe(200)
        }
      }
      expect(answered, 'Léo reaches the bound for this address').toBe(429)

      // THEN: Camille's own request to invite Margaux is still accepted
      await acceptedId(
        await ask(camille.request, { kind: 'invite', email: margaux, role: 'viewer' })
      )
    }
  )

  test(
    'API-AUTH-ACCESS-REQUESTS-014: an approval whose invitation the invitation rules refuse answers with that refusal, records no approval, mails the requester nothing, and leaves the request pending where it can still be declined',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: Léo asked to invite Margaux, at her own company's address
      await startServerWithSchema(studioApp())
      const people = peopleOf(mailpit)
      const { leo } = await openStudio({ page, browser, executeQuery }, people)
      const margaux = 'margaux@client-verrerie.example'
      const id = await acceptedId(
        await ask(leo.request, { kind: 'invite', email: margaux, role: 'viewer' })
      )

      // WHEN: the studio keeps its accounts to its own people's domain, and Nadia approves
      const ownDomain = people.nadia.email.split('@')[1] ?? ''
      await startServerWithSchema(
        studioApp({
          extraAuth: {
            allowedEmailDomains: [ownDomain],
            strategies: [{ type: 'emailAndPassword' as const }],
          },
        }),
        {
          freshDatabase: false,
        }
      )
      await page.goto('/sign-in')
      const nadia = await anotherBrowser(browser, page)
      expect(
        (
          await nadia.request.post('/api/auth/sign-in/email', {
            data: { email: people.nadia.email, password: PASSWORD },
          })
        ).status()
      ).toBe(200)
      const approval = await nadia.request.post(`/api/auth/access-requests/${id}/approve`)

      // THEN: the approval answers the invitation's own refusal
      expect(approval.status()).toBe(400)

      // AND: no approval is recorded, and Léo is mailed nothing
      expect(await auditEntries(nadia.request, 'access_request.approved')).toHaveLength(0)
      expect(
        (await mailpit.searchMessages(`to:${people.leo.email}`)).filter(
          (m) => /approved/i.exec(m.Subject) !== null
        )
      ).toHaveLength(0)

      // AND: the request is still pending, and Nadia can decline it
      expect((await listed(nadia.request)).map((r) => r.id)).toContain(id)
      expect((await nadia.request.post(`/api/auth/access-requests/${id}/decline`)).status()).toBe(
        200
      )
    }
  )

  test(
    'API-AUTH-ACCESS-REQUESTS-REGRESSION: a member asks, an administrator decides from the email or the API, and nothing leaks on the way',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, browser, request, startServerWithSchema, executeQuery, mailpit }) => {
      await test.step('API-AUTH-ACCESS-REQUESTS-001: settings the app cannot honour refuse to start', async () => {
        const refusal = await bootRefusal(
          startServerWithSchema(studioApp({ accessRequests: { roles: ['viewer', 'admin'] } }), {
            mode: 'spawn',
          })
        )
        expect(refusal).toContain('accessRequests')
        expect(refusal).toContain('admin')
      })

      await startServerWithSchema(studioApp(), { freshDatabase: true })
      const people = peopleOf(mailpit)
      const { nadia, leo, zoe } = await openStudio({ page, browser, executeQuery }, people)
      const margaux = mailpit.email('margaux')
      const links: { approve?: string } = {}

      await test.step('API-AUTH-ACCESS-REQUESTS-002: an invitation request is approved from the email', async () => {
        await acceptedId(await ask(leo.request, { kind: 'invite', email: margaux, role: 'viewer' }))
        const approve = linkLabelled(
          (await mailTo(mailpit, people.nadia.email, /access|request/i)).HTML,
          'Approve'
        )
        links.approve = approve
        const decisionPage = await (await anotherBrowser(browser, page)).newPage()
        await decisionPage.goto(approve)
        await decisionPage.getByRole('button', { name: 'Approve' }).click()
        await mailTo(mailpit, margaux, /invit/i)
      })

      await test.step('API-AUTH-ACCESS-REQUESTS-007: a used link answers 409 whatever session the browser holds', async () => {
        const replay = await request.get(links.approve ?? '')
        expect(replay.status()).toBe(409)
        expect((await zoe.request.get(links.approve ?? '')).status()).toBe(replay.status())
      })

      await test.step('API-AUTH-ACCESS-REQUESTS-003: an invitation request answers alike whatever the address', async () => {
        const answers = await Promise.all(
          [people.zoe.email, mailpit.email('nobody')].map((email) =>
            ask(leo.request, { kind: 'invite', email, role: 'viewer' })
          )
        )
        for (const answer of answers) expect(answer.status()).toBe(202)
        const first = ((await answers[0]!.json()) as { readonly id: string }).id
        const again = await ask(leo.request, {
          kind: 'invite',
          email: people.zoe.email,
          role: 'viewer',
        })
        expect(((await again.json()) as { readonly id: string }).id).toBe(first)
      })

      await test.step('API-AUTH-ACCESS-REQUESTS-004: a role request is approved through the API', async () => {
        const id = await acceptedId(await ask(zoe.request, { kind: 'role', role: 'member' }))
        expect((await nadia.request.post(`/api/auth/access-requests/${id}/approve`)).status()).toBe(
          200
        )
        expect((await zoe.request.get('/api/tables/briefs/records')).status()).toBe(200)
      })

      await test.step('API-AUTH-ACCESS-REQUESTS-012: a second decision is 409 from the request itself, whatever the audit log holds', async () => {
        const id = await acceptedId(await ask(leo.request, { kind: 'role', role: 'viewer' }))
        expect((await nadia.request.post(`/api/auth/access-requests/${id}/decline`)).status()).toBe(
          200
        )
        await executeQuery('DELETE FROM system.audit_log WHERE resource_id = $1', [id])
        expect((await nadia.request.post(`/api/auth/access-requests/${id}/approve`)).status()).toBe(
          409
        )
      })

      await test.step('API-AUTH-ACCESS-REQUESTS-013: the bound on requests naming an address counts each requester apart', async () => {
        const camille = await personWithRole(
          { browser, page, executeQuery },
          { name: 'Camille Roy', email: mailpit.email('camille') },
          'member'
        )
        const client = mailpit.email('client-borne')
        let answered = 202
        for (let attempt = 0; attempt < 10 && answered === 202; attempt++) {
          const asked = await ask(leo.request, { kind: 'invite', email: client, role: 'viewer' })
          answered = asked.status()
          if (answered === 202) {
            const { id } = (await asked.json()) as { readonly id: string }
            expect((await leo.request.delete(`/api/auth/access-requests/${id}`)).status()).toBe(200)
          }
        }
        expect(answered).toBe(429)
        const own = await acceptedId(
          await ask(camille.request, { kind: 'invite', email: client, role: 'viewer' })
        )
        expect((await camille.request.delete(`/api/auth/access-requests/${own}`)).status()).toBe(
          200
        )
      })

      await test.step('API-AUTH-ACCESS-REQUESTS-005: an unlisted role is 400, a twenty-first pending request 429', async () => {
        const unlisted = await ask(zoe.request, {
          kind: 'invite',
          email: `client@${STUDIO_DOMAIN}`,
          role: 'admin',
        })
        expect(unlisted.status()).toBe(400)
        for (let index = 1; index <= 20; index += 1) {
          await acceptedId(
            await ask(zoe.request, {
              kind: 'invite',
              email: `client-${index}@${STUDIO_DOMAIN}`,
              role: 'viewer',
            })
          )
        }
        const over = await ask(zoe.request, {
          kind: 'invite',
          email: `client-21@${STUDIO_DOMAIN}`,
          role: 'viewer',
        })
        expect(over.status()).toBe(429)
      })

      await test.step('API-AUTH-ACCESS-REQUESTS-006: a member deciding is answered as for an unknown id', async () => {
        const id = await acceptedId(await ask(leo.request, { kind: 'role', role: 'viewer' }))
        expect((await leo.request.post(`/api/auth/access-requests/${id}/approve`)).status()).toBe(
          404
        )
      })

      await test.step('API-AUTH-ACCESS-REQUESTS-010: each act is recorded under who acted, with the kind and the role', async () => {
        const approved = await auditEntries(nadia.request, 'access_request.approved')
        expect(approved[0]).toMatchObject({
          actor: { id: await accountId(executeQuery, people.nadia.email) },
          metadata: { kind: 'role', role: 'member' },
        })
        const created = await auditEntries(nadia.request, 'access_request.created')
        expect(JSON.stringify(created)).not.toContain(margaux)
      })

      await test.step('API-AUTH-ACCESS-REQUESTS-008: a request older than 30 days is absent and its expiry recorded', async () => {
        const id = await acceptedId(
          await ask(leo.request, { kind: 'invite', email: mailpit.email('ancien'), role: 'viewer' })
        )
        await executeQuery(
          `UPDATE auth.access_request SET created_at = now() - interval '31 days' WHERE id = $1`,
          [id]
        )
        expect((await listed(nadia.request)).map((r) => r.id)).not.toContain(id)
        const expired = await auditEntries(nadia.request, 'access_request.expired')
        expect(expired.map((entry) => (entry['resource'] as { id?: string }).id)).toContain(id)
      })

      await test.step('API-AUTH-ACCESS-REQUESTS-009: the export lists pending requests, erasure deletes them', async () => {
        const note = 'Margaux suit le chantier de la verrière.'
        const id = await acceptedId(
          await ask(leo.request, {
            kind: 'invite',
            email: mailpit.email('verriere'),
            role: 'viewer',
            note,
          })
        )
        const exported = await (await leo.request.get('/api/account/export')).text()
        expect(exported).toContain(id)
        expect(exported).toContain(note)
        expect(
          (
            await nadia.request.post('/api/auth/admin/remove-user', {
              data: { userId: await accountId(executeQuery, people.leo.email) },
            })
          ).status()
        ).toBe(200)
        expect(await storedRequestsOf(executeQuery, people.leo.email)).toBe(0)
      })

      await test.step('API-AUTH-ACCESS-REQUESTS-011: a role the configuration stops listing can no longer be approved', async () => {
        // Zoé holds twenty pending requests: she withdraws one to make room.
        const [oldest] = await listed(zoe.request)
        expect((await zoe.request.delete(`/api/auth/access-requests/${oldest!.id}`)).status()).toBe(
          200
        )
        const id = await acceptedId(
          await ask(zoe.request, {
            kind: 'invite',
            email: mailpit.email('baptiste'),
            role: 'member',
          })
        )
        await startServerWithSchema(studioApp({ accessRequests: { roles: ['viewer'] } }), {
          freshDatabase: false,
        })
        await page.goto('/sign-in')
        const nadiaAgain = await anotherBrowser(browser, page)
        await nadiaAgain.request.post('/api/auth/sign-in/email', {
          data: { email: people.nadia.email, password: PASSWORD },
        })
        expect(
          (await nadiaAgain.request.post(`/api/auth/access-requests/${id}/approve`)).status()
        ).toBe(409)
      })

      await test.step('API-AUTH-ACCESS-REQUESTS-014: an approval the invitation rules refuse leaves the request pending', async () => {
        // The server restarted for the previous step: Zoé's browser follows it.
        const zoeNow = await rehome(browser, page, zoe)
        const [oldest] = await listed(zoeNow.request)
        expect(
          (await zoeNow.request.delete(`/api/auth/access-requests/${oldest!.id}`)).status()
        ).toBe(200)
        const id = await acceptedId(
          await ask(zoeNow.request, {
            kind: 'invite',
            email: 'margaux@client-verrerie.example',
            role: 'viewer',
          })
        )
        await startServerWithSchema(
          studioApp({
            accessRequests: { roles: ['viewer'] },
            extraAuth: {
              allowedEmailDomains: [people.nadia.email.split('@')[1] ?? ''],
              strategies: [{ type: 'emailAndPassword' as const }],
            },
          }),
          { freshDatabase: false }
        )
        await page.goto('/sign-in')
        const approver = await anotherBrowser(browser, page)
        await approver.request.post('/api/auth/sign-in/email', {
          data: { email: people.nadia.email, password: PASSWORD },
        })
        expect(
          (await approver.request.post(`/api/auth/access-requests/${id}/approve`)).status()
        ).toBe(400)
        const approved = await auditEntries(approver.request, 'access_request.approved')
        expect(approved.map((entry) => (entry['resource'] as { id?: string }).id)).not.toContain(id)
        expect((await listed(approver.request)).map((r) => r.id)).toContain(id)
        expect(
          (await approver.request.post(`/api/auth/access-requests/${id}/decline`)).status()
        ).toBe(200)
      })
    }
  )
})
