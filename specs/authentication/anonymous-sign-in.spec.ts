/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { bootRefusal } from '@/specs/fixtures/posture-flags'
import type { Auth } from '@/domain/models/app/auth'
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
 * E2E specs for anonymous sign-in (`auth.strategies[].type: anonymous`)
 *
 * User Story: US-AUTH-ANONYMOUS-SIGN-IN
 * Source: docs/user-stories/as-developer/authentication/anonymous-sign-in.md
 * Schema: src/domain/models/app/auth/strategies/strategy.ts
 * Decision: DEC-1472
 *
 * The app is a recipe box: a visitor saves recipes as a guest before deciding
 * to keep them under an address. Odile administers it.
 */

const ODILE = {
  email: 'odile@boite-a-recettes.example',
  password: 'Boite-Recettes-Odile-42',
  name: 'Odile Garnier',
}
const MAELLE_PASSWORD = 'Tarte-Tatin-Maelle-1987'

/** The recipe box: guests may save and read their recipes; members also read everyone's. */
const recipeBoxApp = (
  extraAuth: Partial<Auth> = {},
  strategyOverrides: Record<string, unknown> = {}
) => ({
  name: 'boite-a-recettes',
  auth: {
    allowSignUp: true,
    strategies: [
      { type: 'emailAndPassword' as const, requireEmailVerification: false },
      { type: 'anonymous' as const, role: 'guest', ...strategyOverrides },
    ],
    roles: [{ name: 'guest', description: 'Saves recipes before signing up', level: 5 }],
    defaultRole: 'member',
    ...extraAuth,
  },
  tables: [
    {
      id: 1,
      name: 'recipes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'saved_by', type: 'created-by' as const },
      ],
      permissions: { read: ['admin', 'member', 'guest'], create: ['admin', 'member', 'guest'] },
    },
    {
      id: 2,
      name: 'pantry_notes',
      fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
      permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
    },
  ],
})

/** A browser of its own, at the origin the server answers on. */
const freshBrowser = async (browser: Browser, page: Page): Promise<BrowserContext> => {
  await page.goto('/')
  return browser.newContext({ baseURL: new URL(page.url()).origin })
}

/** Sign in as a guest on `request`; answer the raw response. */
const signInAsGuest = (request: APIRequestContext): Promise<APIResponse> =>
  request.post('/api/auth/sign-in/anonymous')

/** The session `request` holds, as the session read gives it. */
const sessionOf = async (
  request: APIRequestContext
): Promise<{
  readonly id: string
  readonly email: unknown
  readonly isAnonymous: unknown
  readonly role: unknown
} | null> => {
  const response = await request.get('/api/auth/get-session')
  expect(response.status()).toBe(200)
  const body = (await response.json()) as {
    readonly user?: {
      readonly id: string
      readonly email: unknown
      readonly isAnonymous: unknown
      readonly role: unknown
    }
  } | null
  return body?.user ?? null
}

/** How many accounts the store holds. */
const accountCount = async (executeQuery: ExecuteQueryFn): Promise<number> =>
  (
    (await executeQuery('SELECT count(*)::int AS n FROM auth."user"')).rows[0] as {
      readonly n: number
    }
  ).n

/** Save a recipe as whoever is signed in on `request`; answer its id. */
const saveRecipe = async (request: APIRequestContext, title: string): Promise<string> => {
  const created = await request.post('/api/tables/recipes/records', { data: { fields: { title } } })
  expect(created.status(), await created.text()).toBe(201)
  return String(((await created.json()) as { readonly id: string | number }).id)
}

/** Who saved recipe `id`, read from the store. */
const savedBy = async (executeQuery: ExecuteQueryFn, id: string): Promise<string | undefined> =>
  (
    (await executeQuery('SELECT saved_by FROM recipes WHERE id = $1', [id])).rows[0] as
      { readonly saved_by: string } | undefined
  )?.saved_by

/** The audit entries of `action`, read as an administrator reads them. */
const auditEntries = async (
  admin: APIRequestContext,
  action: string
): Promise<readonly Record<string, unknown>[]> => {
  const response = await admin.get(`/api/admin/audit-log?action=${action}`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly items: readonly Record<string, unknown>[] }).items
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

/** A breach list in the Pwned Passwords format holding `password`, written to a fresh directory. */
const writeBreachList = async (password: string): Promise<string> => {
  const sha1 = createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase()
  const lines = [
    `${sha1}:4021`,
    ...['azerty123', 'motdepasse', 'soleil2023'].map(
      (other, index) =>
        `${createHash('sha1').update(other, 'utf8').digest('hex').toUpperCase()}:${90_000 + index}`
    ),
  ].toSorted()
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-anonymous-breach-'))
  const path = join(dir, 'pwned-passwords-sha1-ordered-by-hash.txt')
  await writeFile(path, `${lines.join('\r\n')}\r\n`)
  return path
}

test.describe('US-AUTH-ANONYMOUS-SIGN-IN: Anonymous sign-in', () => {
  test(
    'API-AUTH-ANONYMOUS-001: the server refuses to start, naming the key and the role, when the guest role is undeclared, an administrator role, the default role, covered by a compulsory second factor, or when the anonymous strategy is the only way in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: five settings the app cannot honour
      const undeclared = recipeBoxApp({}, { role: 'visitor' })
      const administrator = recipeBoxApp({}, { role: 'admin' })
      const defaultRole = recipeBoxApp({ defaultRole: 'guest' })
      const compulsory = recipeBoxApp({ twoFactor: { required: { enrolPage: '/security' } } })
      const onlyWayIn = {
        ...recipeBoxApp(),
        auth: {
          ...recipeBoxApp().auth,
          strategies: [{ type: 'anonymous' as const, role: 'guest' }],
        },
      }

      // WHEN: each is started
      // THEN: each refuses, naming what to change
      const undeclaredRefusal = await bootRefusal(
        startServerWithSchema(undeclared, { mode: 'spawn' })
      )
      expect(undeclaredRefusal).toContain('visitor')
      const adminRefusal = await bootRefusal(
        startServerWithSchema(administrator, { mode: 'spawn' })
      )
      expect(adminRefusal).toContain('admin')
      expect(adminRefusal).toContain('anonymous')
      const defaultRefusal = await bootRefusal(
        startServerWithSchema(defaultRole, { mode: 'spawn' })
      )
      expect(defaultRefusal).toContain('defaultRole')
      const compulsoryRefusal = await bootRefusal(
        startServerWithSchema(compulsory, { mode: 'spawn' })
      )
      expect(compulsoryRefusal).toContain('twoFactor.required')
      const onlyRefusal = await bootRefusal(startServerWithSchema(onlyWayIn, { mode: 'spawn' }))
      expect(onlyRefusal).toContain('anonymous')
      expect(onlyRefusal).toContain('strategies')
    }
  )

  test(
    'API-AUTH-ANONYMOUS-002: a guest sign-in opens a session on a new account holding the guest role and no address, and the guest reads what the guest role reads and nothing more',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: the recipe box, with no account yet
      await startServerWithSchema(recipeBoxApp())
      const visitor = await freshBrowser(browser, page)
      const before = await accountCount(executeQuery)

      // WHEN: a visitor signs in as a guest
      const signedIn = await signInAsGuest(visitor.request)

      // THEN: one account is made and its session is open
      expect(signedIn.status(), await signedIn.text()).toBe(200)
      expect(await accountCount(executeQuery)).toBe(before + 1)
      const guest = await sessionOf(visitor.request)
      expect(guest).not.toBeNull()
      expect(guest?.isAnonymous).toBe(true)
      expect(guest?.email).toBeNull()
      expect(guest?.role).toBe('guest')

      // AND: she saves a recipe, but cannot read the members' pantry notes
      await saveRecipe(visitor.request, 'Tarte tatin de grand-mère')
      expect((await visitor.request.get('/api/tables/recipes/records')).status()).toBe(200)
      expect((await visitor.request.get('/api/tables/pantry_notes/records')).status()).toBe(404)
    }
  )

  test(
    'API-AUTH-ANONYMOUS-003: a guest sign-in sent with a session already open, a guest one or a member one, is refused with 400 and makes no account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: a guest, and a member signed in with her password
      await startServerWithSchema(recipeBoxApp())
      const guest = await freshBrowser(browser, page)
      expect((await signInAsGuest(guest.request)).status()).toBe(200)
      const member = await freshBrowser(browser, page)
      const signedUp = await member.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Maëlle Roux',
          email: 'maelle@boite-a-recettes.example',
          password: MAELLE_PASSWORD,
        },
      })
      expect(signedUp.status()).toBe(200)
      const before = await accountCount(executeQuery)

      // WHEN: each asks for a guest sign-in again
      const fromGuest = await signInAsGuest(guest.request)
      const fromMember = await signInAsGuest(member.request)

      // THEN: both are refused and nothing is made
      expect(fromGuest.status()).toBe(400)
      expect(fromMember.status()).toBe(400)
      expect(await accountCount(executeQuery)).toBe(before)
      expect((await sessionOf(member.request))?.isAnonymous).not.toBe(true)
    }
  )

  test(
    'API-AUTH-ANONYMOUS-004: the 31st guest sign-in from one client address within an hour is refused with 429 and makes no account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, playwright, executeQuery, page }) => {
      // GIVEN: the recipe box, with an hour-long limit window
      await startServerWithSchema(recipeBoxApp(), { rateLimitWindowSeconds: 3600 })
      await page.goto('/')
      const origin = new URL(page.url()).origin

      // WHEN: thirty visitors from one address each sign in as a guest
      for (let nth = 1; nth <= 30; nth++) {
        const visitor = await playwright.request.newContext({ baseURL: origin })
        const answer = await signInAsGuest(visitor)
        expect(answer.status(), `guest sign-in ${String(nth)}`).toBe(200)
        await visitor.dispose()
      }
      const before = await accountCount(executeQuery)

      // AND: a thirty-first tries
      const thirtyFirst = await playwright.request.newContext({ baseURL: origin })
      const refused = await signInAsGuest(thirtyFirst)

      // THEN: it is refused, and no account is made
      expect(refused.status()).toBe(429)
      expect(await accountCount(executeQuery)).toBe(before)
      await thirtyFirst.dispose()
    }
  )

  test(
    'API-AUTH-ANONYMOUS-005: a sign-up from a guest session keeps the same account and the record it made, leaves it no longer a guest with the default role, and records the upgrade as the account own act',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: a guest who saved a recipe
      await startServerWithSchema(recipeBoxApp(), { adminBootstrap: ODILE })
      const visitor = await freshBrowser(browser, page)
      expect((await signInAsGuest(visitor.request)).status()).toBe(200)
      const guestId = (await sessionOf(visitor.request))?.id
      const recipe = await saveRecipe(visitor.request, 'Clafoutis aux cerises')

      // WHEN: she signs up from her guest session
      const upgraded = await visitor.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Maëlle Roux',
          email: 'maelle@boite-a-recettes.example',
          password: MAELLE_PASSWORD,
        },
      })

      // THEN: it is the same account, now a member with an address
      expect(upgraded.status(), await upgraded.text()).toBe(200)
      const account = await sessionOf(visitor.request)
      expect(account?.id).toBe(guestId)
      expect(account?.isAnonymous).toBe(false)
      expect(account?.email).toBe('maelle@boite-a-recettes.example')
      expect(account?.role).toBe('member')

      // AND: the recipe she saved as a guest is still hers
      expect(await savedBy(executeQuery, recipe)).toBe(guestId)

      // AND: the upgrade is recorded as her own act
      const odile = await odileSignedIn(browser, page)
      const entries = await auditEntries(odile.request, 'user.anonymous.upgraded')
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ actor: { id: guestId }, resource: { id: guestId } })
    }
  )

  test(
    'API-AUTH-ANONYMOUS-006: an upgrade with an address that already has an account gets the same status and body a stranger sign-up with that address gets, and leaves the guest a guest',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      // GIVEN: Maëlle has an account, and a guest exists
      await startServerWithSchema(recipeBoxApp())
      const maelle = await freshBrowser(browser, page)
      expect(
        (
          await maelle.request.post('/api/auth/sign-up/email', {
            data: {
              name: 'Maëlle Roux',
              email: 'maelle@boite-a-recettes.example',
              password: MAELLE_PASSWORD,
            },
          })
        ).status()
      ).toBe(200)
      const guest = await freshBrowser(browser, page)
      expect((await signInAsGuest(guest.request)).status()).toBe(200)
      const guestId = (await sessionOf(guest.request))?.id
      const stranger = await freshBrowser(browser, page)
      const taken = {
        name: 'Quelqu’un',
        email: 'maelle@boite-a-recettes.example',
        password: 'Gratin-Dauphinois-2026',
      }

      // WHEN: a stranger and the guest each sign up with Maëlle's address
      const fromStranger = await stranger.request.post('/api/auth/sign-up/email', { data: taken })
      const fromGuest = await guest.request.post('/api/auth/sign-up/email', { data: taken })

      // THEN: both get the same answer
      expect(fromGuest.status()).toBe(fromStranger.status())
      expect(await fromGuest.text()).toBe(await fromStranger.text())

      // AND: the guest is still the same guest
      const after = await sessionOf(guest.request)
      expect(after?.id).toBe(guestId)
      expect(after?.isAnonymous).toBe(true)
      expect(after?.email).toBeNull()
    }
  )

  test(
    'API-AUTH-ANONYMOUS-007: an upgrade follows every sign-up rule: with sign-up closed it is answered as a closed sign-up is, an address outside the allowed email domains is refused, and the guest stays a guest',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      // GIVEN: sign-up closed, and a guest
      await startServerWithSchema(recipeBoxApp({ allowSignUp: false }))
      const stranger = await freshBrowser(browser, page)
      const guest = await freshBrowser(browser, page)
      expect((await signInAsGuest(guest.request)).status()).toBe(200)
      const person = {
        name: 'Maëlle Roux',
        email: 'maelle@boite-a-recettes.example',
        password: MAELLE_PASSWORD,
      }

      // WHEN: a stranger and the guest each sign up
      const closedStranger = await stranger.request.post('/api/auth/sign-up/email', {
        data: person,
      })
      const closedGuest = await guest.request.post('/api/auth/sign-up/email', { data: person })

      // THEN: the guest is answered as the stranger is, and stays a guest
      expect(closedStranger.ok()).toBe(false)
      expect(closedGuest.status()).toBe(closedStranger.status())
      expect((await sessionOf(guest.request))?.isAnonymous).toBe(true)

      // GIVEN: sign-up open, kept to one email domain (whose addresses must be confirmed)
      await startServerWithSchema(
        recipeBoxApp({
          allowedEmailDomains: ['boite-a-recettes.example'],
          strategies: [
            { type: 'emailAndPassword' as const },
            { type: 'anonymous' as const, role: 'guest' },
          ],
        }),
        { freshDatabase: true }
      )
      const keptGuest = await freshBrowser(browser, page)
      expect((await signInAsGuest(keptGuest.request)).status()).toBe(200)

      // WHEN: the guest signs up with an address outside it
      const outside = await keptGuest.request.post('/api/auth/sign-up/email', {
        data: { ...person, email: 'maelle@ailleurs.example' },
      })

      // THEN: it is refused, and she stays a guest
      expect(outside.status()).toBe(400)
      expect((await sessionOf(keptGuest.request))?.isAnonymous).toBe(true)
    }
  )

  test(
    'API-AUTH-ANONYMOUS-008: the guest role is held by guests only: an administrator creating an account with it, changing a member role to it, or inviting someone with it is refused with 400 naming the role',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: Odile, and Maëlle as a member
      await startServerWithSchema(recipeBoxApp(), { adminBootstrap: ODILE })
      const maelle = await freshBrowser(browser, page)
      expect(
        (
          await maelle.request.post('/api/auth/sign-up/email', {
            data: {
              name: 'Maëlle Roux',
              email: 'maelle@boite-a-recettes.example',
              password: MAELLE_PASSWORD,
            },
          })
        ).status()
      ).toBe(200)
      const maelleId = (await sessionOf(maelle.request))?.id
      const odile = await odileSignedIn(browser, page)

      // WHEN: Odile tries to give the guest role three ways
      const created = await odile.request.post('/api/auth/admin/create-user', {
        data: {
          email: 'bastien@boite-a-recettes.example',
          password: 'Pot-Au-Feu-Bastien-2026',
          name: 'Bastien Lenoir',
          role: 'guest',
        },
      })
      const changed = await odile.request.post('/api/auth/admin/set-role', {
        data: { userId: maelleId, role: 'guest' },
      })
      const invited = await odile.request.post('/api/auth/admin/invite-user', {
        data: { email: 'clemence@boite-a-recettes.example', name: 'Clémence Faure', role: 'guest' },
      })

      // THEN: each is refused, naming the role
      for (const answer of [created, changed, invited]) {
        expect(answer.status()).toBe(400)
        expect(await answer.text()).toContain('guest')
      }

      // AND: nothing changed
      const rows = await executeQuery(
        `SELECT email, role FROM auth."user" WHERE email IN ('bastien@boite-a-recettes.example', 'clemence@boite-a-recettes.example', 'maelle@boite-a-recettes.example')`
      )
      expect(rows.rows).toEqual([{ email: 'maelle@boite-a-recettes.example', role: 'member' }])
    }
  )

  test(
    'API-AUTH-ANONYMOUS-009: a guest session cannot create an API key, turn on two-step verification or make an access request: each answers 404',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      // GIVEN: an app with API keys, two-step verification and access requests, and a guest
      await startServerWithSchema(
        recipeBoxApp({ apiKeys: true, twoFactor: true, accessRequests: { roles: ['member'] } })
      )
      const guest = await freshBrowser(browser, page)
      expect((await signInAsGuest(guest.request)).status()).toBe(200)

      // WHEN: the guest tries each
      const key = await guest.request.post('/api/auth/api-key/create', { data: { name: 'carnet' } })
      const twoStep = await guest.request.post('/api/auth/two-factor/enable', { data: {} })
      const asked = await guest.request.post('/api/auth/access-requests', {
        data: { kind: 'role', role: 'member' },
      })

      // THEN: each answers as a route that does not exist
      expect(key.status()).toBe(404)
      expect(twoStep.status()).toBe(404)
      expect(asked.status()).toBe(404)
    }
  )

  test(
    'API-AUTH-ANONYMOUS-010: a password reset or a sign-in link asked for the internal value in a guest address column answers as for an unknown address and sends nothing, and the administrator list shows the guest with no address',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: a guest, and the value the store keeps in her address column
      await startServerWithSchema(
        {
          ...recipeBoxApp(),
          auth: {
            ...recipeBoxApp().auth,
            strategies: [...recipeBoxApp().auth.strategies, { type: 'magicLink' as const }],
          },
        },
        { adminBootstrap: ODILE }
      )
      const guest = await freshBrowser(browser, page)
      expect((await signInAsGuest(guest.request)).status()).toBe(200)
      const guestId = (await sessionOf(guest.request))?.id
      const stored = (
        (await executeQuery('SELECT email FROM auth."user" WHERE id = $1', [guestId])).rows[0] as {
          readonly email: string
        }
      ).email
      const nobody = mailpit.email('personne')
      const stranger = await freshBrowser(browser, page)

      // WHEN: a stranger asks a reset and a link for that value, and for an unknown address
      const resetGuest = await stranger.request.post('/api/auth/request-password-reset', {
        data: { email: stored },
      })
      const resetNobody = await stranger.request.post('/api/auth/request-password-reset', {
        data: { email: nobody },
      })
      const linkGuest = await stranger.request.post('/api/auth/sign-in/magic-link', {
        data: { email: stored },
      })
      const linkNobody = await stranger.request.post('/api/auth/sign-in/magic-link', {
        data: { email: nobody },
      })

      // THEN: each pair is answered alike, and nothing reaches the stored value
      expect(resetGuest.status()).toBe(resetNobody.status())
      expect(linkGuest.status()).toBe(linkNobody.status())
      expect(await mailpit.searchMessages(`to:${stored}`)).toHaveLength(0)

      // AND: the administrator's list shows the guest with no address
      const odile = await odileSignedIn(browser, page)
      const listed = (await (await odile.request.get('/api/auth/admin/list-users')).json()) as {
        readonly users: readonly { readonly id: string; readonly email: unknown }[]
      }
      expect(listed.users.find((user) => user.id === guestId)?.email).toBeNull()
    }
  )

  test(
    'API-AUTH-ANONYMOUS-011: a guest account nobody has used for longer than deleteAfter is deleted at the next retention sweep with the record it made, recorded once with the number deleted, while an upgraded account of the same age is kept',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: guests kept 7 days; one idle guest with a recipe, and one guest who signed up
      const app = recipeBoxApp({}, { deleteAfter: '7d' })
      await startServerWithSchema(app, { adminBootstrap: ODILE })
      const idle = await freshBrowser(browser, page)
      expect((await signInAsGuest(idle.request)).status()).toBe(200)
      const idleId = (await sessionOf(idle.request))?.id
      const recipe = await saveRecipe(idle.request, 'Soupe à l’oignon')
      const kept = await freshBrowser(browser, page)
      expect((await signInAsGuest(kept.request)).status()).toBe(200)
      const keptId = (await sessionOf(kept.request))?.id
      expect(
        (
          await kept.request.post('/api/auth/sign-up/email', {
            data: {
              name: 'Maëlle Roux',
              email: 'maelle@boite-a-recettes.example',
              password: MAELLE_PASSWORD,
            },
          })
        ).status()
      ).toBe(200)
      await executeQuery(
        `UPDATE auth."user" SET created_at = now() - interval '9 days' WHERE id IN ($1, $2)`,
        [idleId, keptId]
      )
      await executeQuery(
        `UPDATE auth.session SET created_at = now() - interval '9 days', updated_at = now() - interval '9 days' WHERE user_id IN ($1, $2)`,
        [idleId, keptId]
      )

      // WHEN: the server starts again, which runs the retention sweep in the background
      await startServerWithSchema(app, { adminBootstrap: ODILE })

      // THEN: the idle guest and her recipe are gone, the upgraded account stays
      await expect
        .poll(
          async () =>
            (
              await executeQuery('SELECT id FROM auth."user" WHERE id IN ($1, $2)', [
                idleId,
                keptId,
              ])
            ).rows
        )
        .toEqual([{ id: keptId }])
      expect(await savedBy(executeQuery, recipe)).toBeUndefined()

      // AND: the sweep is recorded once, with the number deleted
      const odile = await odileSignedIn(browser, page)
      await expect
        .poll(async () => auditEntries(odile.request, 'user.anonymous.expired'))
        .toHaveLength(1)
      const expired = await auditEntries(odile.request, 'user.anonymous.expired')
      expect(expired[0]).toMatchObject({ metadata: { deleted: 1 } })
    }
  )

  test(
    'API-AUTH-ANONYMOUS-012: an app that does not declare the anonymous strategy answers 404 to a guest sign-in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: the recipe box without the anonymous strategy
      await startServerWithSchema({
        ...recipeBoxApp(),
        auth: {
          allowSignUp: true,
          strategies: [{ type: 'emailAndPassword' as const, requireEmailVerification: false }],
          defaultRole: 'member',
        },
        tables: recipeBoxApp().tables.map((table) => ({
          ...table,
          permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
        })),
      })
      const visitor = await freshBrowser(browser, page)
      const before = await accountCount(executeQuery)

      // WHEN: a visitor asks for a guest sign-in
      const answer = await signInAsGuest(visitor.request)

      // THEN: the route does not exist, and nothing is made
      expect(answer.status()).toBe(404)
      expect(await accountCount(executeQuery)).toBe(before)
    }
  )

  test(
    'API-AUTH-ANONYMOUS-013: the upgrade checks the new password against the breach list before anything changes: a breached password is refused with PASSWORD_BREACHED and the account stays a guest',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      // GIVEN: the breach check on, and a guest
      const breached = 'Quiche-Lorraine-123'
      const list = await writeBreachList(breached)
      await startServerWithSchema(
        {
          ...recipeBoxApp(),
          auth: {
            ...recipeBoxApp().auth,
            strategies: [
              {
                type: 'emailAndPassword' as const,
                requireEmailVerification: false,
                rejectBreachedPasswords: true,
              },
              { type: 'anonymous' as const, role: 'guest' },
            ],
          },
        },
        { env: { SOVRIUM_BREACHED_PASSWORDS_FILE: list } }
      )
      const guest = await freshBrowser(browser, page)
      expect((await signInAsGuest(guest.request)).status()).toBe(200)

      // WHEN: she signs up with a breached password
      const refused = await guest.request.post('/api/auth/sign-up/email', {
        data: { name: 'Maëlle Roux', email: 'maelle@boite-a-recettes.example', password: breached },
      })

      // THEN: it is refused for the breach, and she stays a guest
      expect(refused.status()).toBe(400)
      expect(await refused.text()).toContain('PASSWORD_BREACHED')
      const after = await sessionOf(guest.request)
      expect(after?.isAnonymous).toBe(true)
      expect(after?.email).toBeNull()
    }
  )

  test(
    'API-AUTH-ANONYMOUS-014: an administrator impersonating a guest account is refused with 400 CANNOT_IMPERSONATE_GUEST and no session opens, while impersonating a member still works',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      // GIVEN: a guest saving recipes, Maëlle a member, and Odile the administrator
      await startServerWithSchema(recipeBoxApp(), { adminBootstrap: ODILE })
      const guest = await freshBrowser(browser, page)
      expect((await signInAsGuest(guest.request)).status()).toBe(200)
      const guestId = (await sessionOf(guest.request))?.id
      const maelle = await freshBrowser(browser, page)
      const signedUp = await maelle.request.post('/api/auth/sign-up/email', {
        data: {
          email: 'maelle@boite-a-recettes.example',
          password: MAELLE_PASSWORD,
          name: 'Maëlle Caron',
        },
      })
      expect(signedUp.status()).toBe(200)
      const maelleId = (await sessionOf(maelle.request))?.id
      const odile = await odileSignedIn(browser, page)
      const odileId = (await sessionOf(odile.request))?.id

      // WHEN: Odile asks to act as the guest
      const asGuest = await odile.request.post('/api/auth/admin/impersonate-user', {
        data: { userId: guestId },
      })

      // THEN: it is refused, and Odile is still herself
      expect(asGuest.status()).toBe(400)
      expect(await asGuest.text()).toContain('CANNOT_IMPERSONATE_GUEST')
      expect((await sessionOf(odile.request))?.id).toBe(odileId)

      // AND: acting as a member still works
      const support = await odileSignedIn(browser, page)
      const asMember = await support.request.post('/api/auth/admin/impersonate-user', {
        data: { userId: maelleId },
      })
      expect(asMember.status()).toBe(200)
      expect((await sessionOf(support.request))?.id).toBe(maelleId)
    }
  )

  test(
    "API-AUTH-ANONYMOUS-015: an administrator's directory search for the placeholder domain lists no guest account, while a search by the name Guest still lists them",
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      // GIVEN: two visitors saving recipes as guests, Maëlle a member, and Odile the administrator
      await startServerWithSchema(recipeBoxApp(), { adminBootstrap: ODILE })
      for (const visitor of [
        await freshBrowser(browser, page),
        await freshBrowser(browser, page),
      ]) {
        expect((await signInAsGuest(visitor.request)).status()).toBe(200)
      }
      const maelle = await freshBrowser(browser, page)
      const signedUp = await maelle.request.post('/api/auth/sign-up/email', {
        data: {
          email: 'maelle@boite-a-recettes.example',
          password: MAELLE_PASSWORD,
          name: 'Maëlle Caron',
        },
      })
      expect(signedUp.status()).toBe(200)
      const odile = await odileSignedIn(browser, page)

      // WHEN: Odile searches the directory of accounts for the domain the engine keeps
      // in a guest's address column
      const byPlaceholder = await odile.request.get('/api/admin/users?q=sovrium.invalid')

      // THEN: no account is listed: a guest has no address to match
      expect(byPlaceholder.status()).toBe(200)
      expect(
        ((await byPlaceholder.json()) as { readonly users: readonly unknown[] }).users
      ).toHaveLength(0)

      // AND: searching by their name still lists the two guests, with no address
      const byName = await odile.request.get('/api/admin/users?q=Guest')
      const guests = (
        (await byName.json()) as {
          readonly users: readonly { readonly name: string; readonly email: unknown }[]
        }
      ).users
      expect(guests).toHaveLength(2)
      for (const guest of guests) {
        expect(guest.name).toBe('Guest')
        expect(guest.email).toBeNull()
      }
    }
  )

  test(
    'API-AUTH-ANONYMOUS-REGRESSION: a visitor starts as a guest, makes a record, signs up and keeps it, and the guest rules hold on the way',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, browser, playwright, startServerWithSchema, executeQuery, mailpit }) => {
      await test.step('API-AUTH-ANONYMOUS-001: the server refuses a guest role it cannot honour, and an app whose only way in is the guest sign-in', async () => {
        const refusals = [
          [recipeBoxApp({}, { role: 'visitor' }), 'visitor'],
          [recipeBoxApp({}, { role: 'admin' }), 'anonymous'],
          [recipeBoxApp({ defaultRole: 'guest' }), 'defaultRole'],
          [
            recipeBoxApp({ twoFactor: { required: { enrolPage: '/security' } } }),
            'twoFactor.required',
          ],
          [
            {
              ...recipeBoxApp(),
              auth: {
                ...recipeBoxApp().auth,
                strategies: [{ type: 'anonymous' as const, role: 'guest' }],
              },
            },
            'strategies',
          ],
        ] as const
        for (const [app, named] of refusals) {
          expect(await bootRefusal(startServerWithSchema(app, { mode: 'spawn' }))).toContain(named)
        }
      })

      // The recipe box with API keys, two-step verification, access requests and sign-in links.
      await startServerWithSchema(
        {
          ...recipeBoxApp({
            apiKeys: true,
            twoFactor: true,
            accessRequests: { roles: ['member'] },
          }),
          auth: {
            ...recipeBoxApp({
              apiKeys: true,
              twoFactor: true,
              accessRequests: { roles: ['member'] },
            }).auth,
            strategies: [...recipeBoxApp().auth.strategies, { type: 'magicLink' as const }],
          },
        },
        { adminBootstrap: ODILE }
      )
      const visitor = await freshBrowser(browser, page)
      let guestId: string | undefined
      let recipe = ''

      await test.step('API-AUTH-ANONYMOUS-002: a guest sign-in makes an account with the guest role and no address', async () => {
        expect((await signInAsGuest(visitor.request)).status()).toBe(200)
        const guest = await sessionOf(visitor.request)
        guestId = guest?.id
        expect(guest?.isAnonymous).toBe(true)
        expect(guest?.email).toBeNull()
        expect(guest?.role).toBe('guest')
        recipe = await saveRecipe(visitor.request, 'Tarte tatin de grand-mère')
        expect((await visitor.request.get('/api/tables/pantry_notes/records')).status()).toBe(404)
      })

      await test.step('API-AUTH-ANONYMOUS-003: a second guest sign-in from a session is refused', async () => {
        const before = await accountCount(executeQuery)
        expect((await signInAsGuest(visitor.request)).status()).toBe(400)
        expect(await accountCount(executeQuery)).toBe(before)
      })

      await test.step('API-AUTH-ANONYMOUS-009: a guest session reaches no API key, two-step verification or access request', async () => {
        const key = await visitor.request.post('/api/auth/api-key/create', {
          data: { name: 'carnet' },
        })
        const twoStep = await visitor.request.post('/api/auth/two-factor/enable', { data: {} })
        const asked = await visitor.request.post('/api/auth/access-requests', {
          data: { kind: 'role', role: 'member' },
        })
        expect([key.status(), twoStep.status(), asked.status()]).toEqual([404, 404, 404])
      })

      await test.step('API-AUTH-ANONYMOUS-010: the value in the guest address column is never mailed, and the list shows no address', async () => {
        const stored = (
          (await executeQuery('SELECT email FROM auth."user" WHERE id = $1', [guestId]))
            .rows[0] as {
            readonly email: string
          }
        ).email
        const nobody = mailpit.email('personne')
        const stranger = await freshBrowser(browser, page)
        const resets = await Promise.all(
          [stored, nobody].map((email) =>
            stranger.request.post('/api/auth/request-password-reset', { data: { email } })
          )
        )
        const links = await Promise.all(
          [stored, nobody].map((email) =>
            stranger.request.post('/api/auth/sign-in/magic-link', { data: { email } })
          )
        )
        expect(resets[0]?.status()).toBe(resets[1]?.status())
        expect(links[0]?.status()).toBe(links[1]?.status())
        expect(await mailpit.searchMessages(`to:${stored}`)).toHaveLength(0)
        const odile = await odileSignedIn(browser, page)
        const listed = (await (await odile.request.get('/api/auth/admin/list-users')).json()) as {
          readonly users: readonly { readonly id: string; readonly email: unknown }[]
        }
        expect(listed.users.find((user) => user.id === guestId)?.email).toBeNull()
      })

      await test.step('API-AUTH-ANONYMOUS-008: the guest role cannot be given by an administrator', async () => {
        const odile = await odileSignedIn(browser, page)
        const created = await odile.request.post('/api/auth/admin/create-user', {
          data: {
            email: 'bastien@boite-a-recettes.example',
            password: 'Pot-Au-Feu-Bastien-2026',
            name: 'Bastien Lenoir',
            role: 'guest',
          },
        })
        const invited = await odile.request.post('/api/auth/admin/invite-user', {
          data: {
            email: 'clemence@boite-a-recettes.example',
            name: 'Clémence Faure',
            role: 'guest',
          },
        })
        expect(created.status()).toBe(400)
        expect(invited.status()).toBe(400)
        expect(await invited.text()).toContain('guest')
      })

      await test.step('API-AUTH-ANONYMOUS-014: an administrator cannot act as a guest', async () => {
        const odile = await odileSignedIn(browser, page)
        const odileId = (await sessionOf(odile.request))?.id
        const asGuest = await odile.request.post('/api/auth/admin/impersonate-user', {
          data: { userId: guestId },
        })
        expect(asGuest.status()).toBe(400)
        expect(await asGuest.text()).toContain('CANNOT_IMPERSONATE_GUEST')
        expect((await sessionOf(odile.request))?.id).toBe(odileId)
      })

      await test.step('API-AUTH-ANONYMOUS-015: the directory search never matches the placeholder, and finds the guest by her name', async () => {
        const odile = await odileSignedIn(browser, page)
        const byPlaceholder = await odile.request.get('/api/admin/users?q=sovrium.invalid')
        expect(byPlaceholder.status()).toBe(200)
        expect(
          ((await byPlaceholder.json()) as { readonly users: readonly unknown[] }).users
        ).toHaveLength(0)
        const byName = (await (await odile.request.get('/api/admin/users?q=Guest')).json()) as {
          readonly users: readonly { readonly id: string; readonly email: unknown }[]
        }
        expect(byName.users.find((user) => user.id === guestId)?.email).toBeNull()
      })

      await test.step('API-AUTH-ANONYMOUS-005: a sign-up from the guest session keeps the account and its recipe', async () => {
        const upgraded = await visitor.request.post('/api/auth/sign-up/email', {
          data: {
            name: 'Maëlle Roux',
            email: 'maelle@boite-a-recettes.example',
            password: MAELLE_PASSWORD,
          },
        })
        expect(upgraded.status()).toBe(200)
        const account = await sessionOf(visitor.request)
        expect(account?.id).toBe(guestId)
        expect(account?.isAnonymous).toBe(false)
        expect(account?.role).toBe('member')
        expect(await savedBy(executeQuery, recipe)).toBe(guestId)
        const odile = await odileSignedIn(browser, page)
        const entries = await auditEntries(odile.request, 'user.anonymous.upgraded')
        expect(entries).toHaveLength(1)
        expect(entries[0]).toMatchObject({ actor: { id: guestId }, resource: { id: guestId } })
      })

      await test.step('API-AUTH-ANONYMOUS-006: an upgrade with a taken address is answered as a stranger sign-up is', async () => {
        const guest = await freshBrowser(browser, page)
        expect((await signInAsGuest(guest.request)).status()).toBe(200)
        const stranger = await freshBrowser(browser, page)
        const taken = {
          name: 'Quelqu’un',
          email: 'maelle@boite-a-recettes.example',
          password: 'Gratin-Dauphinois-2026',
        }
        const fromStranger = await stranger.request.post('/api/auth/sign-up/email', { data: taken })
        const fromGuest = await guest.request.post('/api/auth/sign-up/email', { data: taken })
        expect(fromGuest.status()).toBe(fromStranger.status())
        expect(await fromGuest.text()).toBe(await fromStranger.text())
        expect((await sessionOf(guest.request))?.isAnonymous).toBe(true)
      })

      await test.step('API-AUTH-ANONYMOUS-007: an upgrade with sign-up closed is answered as a closed sign-up, and stays a guest', async () => {
        // A reboot step: the same recipe box, with sign-up closed.
        await startServerWithSchema(recipeBoxApp({ allowSignUp: false }), { freshDatabase: true })
        const stranger = await freshBrowser(browser, page)
        const guest = await freshBrowser(browser, page)
        expect((await signInAsGuest(guest.request)).status()).toBe(200)
        const person = {
          name: 'Maëlle Roux',
          email: 'maelle@boite-a-recettes.example',
          password: MAELLE_PASSWORD,
        }
        const closedStranger = await stranger.request.post('/api/auth/sign-up/email', {
          data: person,
        })
        const closedGuest = await guest.request.post('/api/auth/sign-up/email', { data: person })
        expect(closedStranger.ok()).toBe(false)
        expect(closedGuest.status()).toBe(closedStranger.status())
        expect((await sessionOf(guest.request))?.isAnonymous).toBe(true)
      })

      await test.step('API-AUTH-ANONYMOUS-013: an upgrade with a breached password is refused and stays a guest', async () => {
        // A reboot step: the breach check on, guests kept 7 days (the next step reads them).
        const breached = 'Quiche-Lorraine-123'
        const list = await writeBreachList(breached)
        await startServerWithSchema(
          {
            ...recipeBoxApp({}, { deleteAfter: '7d' }),
            auth: {
              ...recipeBoxApp().auth,
              strategies: [
                {
                  type: 'emailAndPassword' as const,
                  requireEmailVerification: false,
                  rejectBreachedPasswords: true,
                },
                { type: 'anonymous' as const, role: 'guest', deleteAfter: '7d' },
              ],
            },
          },
          {
            freshDatabase: true,
            adminBootstrap: ODILE,
            env: { SOVRIUM_BREACHED_PASSWORDS_FILE: list },
          }
        )
        const guest = await freshBrowser(browser, page)
        expect((await signInAsGuest(guest.request)).status()).toBe(200)
        const refused = await guest.request.post('/api/auth/sign-up/email', {
          data: {
            name: 'Maëlle Roux',
            email: 'maelle@boite-a-recettes.example',
            password: breached,
          },
        })
        expect(refused.status()).toBe(400)
        expect(await refused.text()).toContain('PASSWORD_BREACHED')
        expect((await sessionOf(guest.request))?.isAnonymous).toBe(true)
      })

      await test.step('API-AUTH-ANONYMOUS-011: an idle guest is deleted with her recipe at the next sweep, an upgraded account of the same age is kept', async () => {
        const idle = await freshBrowser(browser, page)
        expect((await signInAsGuest(idle.request)).status()).toBe(200)
        const idleId = (await sessionOf(idle.request))?.id
        const idleRecipe = await saveRecipe(idle.request, 'Soupe à l’oignon')
        const kept = await freshBrowser(browser, page)
        expect((await signInAsGuest(kept.request)).status()).toBe(200)
        const keptId = (await sessionOf(kept.request))?.id
        expect(
          (
            await kept.request.post('/api/auth/sign-up/email', {
              data: {
                name: 'Maëlle Roux',
                email: 'maelle@boite-a-recettes.example',
                password: MAELLE_PASSWORD,
              },
            })
          ).status()
        ).toBe(200)
        await executeQuery(
          `UPDATE auth."user" SET created_at = now() - interval '9 days' WHERE id IN ($1, $2)`,
          [idleId, keptId]
        )
        await executeQuery(
          `UPDATE auth.session SET created_at = now() - interval '9 days', updated_at = now() - interval '9 days' WHERE user_id IN ($1, $2)`,
          [idleId, keptId]
        )
        // A restart runs the sweep.
        await startServerWithSchema(
          {
            ...recipeBoxApp(),
            auth: {
              ...recipeBoxApp().auth,
              strategies: [
                {
                  type: 'emailAndPassword' as const,
                  requireEmailVerification: false,
                  rejectBreachedPasswords: true,
                },
                { type: 'anonymous' as const, role: 'guest', deleteAfter: '7d' },
              ],
            },
          },
          {
            adminBootstrap: ODILE,
            env: { SOVRIUM_BREACHED_PASSWORDS_FILE: await writeBreachList('Quiche-Lorraine-123') },
          }
        )
        // The pass at start runs in the background: the start does not wait on it.
        await expect
          .poll(
            async () =>
              (
                await executeQuery('SELECT id FROM auth."user" WHERE id IN ($1, $2)', [
                  idleId,
                  keptId,
                ])
              ).rows
          )
          .toEqual([{ id: keptId }])
        expect(await savedBy(executeQuery, idleRecipe)).toBeUndefined()
        const odile = await odileSignedIn(browser, page)
        await expect
          .poll(async () => auditEntries(odile.request, 'user.anonymous.expired'))
          .toHaveLength(1)
        const expired = await auditEntries(odile.request, 'user.anonymous.expired')
        expect(expired[0]).toMatchObject({ metadata: { deleted: 1 } })
      })

      await test.step('API-AUTH-ANONYMOUS-004: the 31st guest sign-in from one address within an hour is refused', async () => {
        // A reboot step: a fresh server starts with no sign-in counted.
        await startServerWithSchema(recipeBoxApp(), { freshDatabase: true })
        await page.goto('/')
        const origin = new URL(page.url()).origin
        for (let nth = 1; nth <= 30; nth++) {
          const one = await playwright.request.newContext({ baseURL: origin })
          expect((await signInAsGuest(one)).status(), `guest sign-in ${String(nth)}`).toBe(200)
          await one.dispose()
        }
        const before = await accountCount(executeQuery)
        const thirtyFirst = await playwright.request.newContext({ baseURL: origin })
        expect((await signInAsGuest(thirtyFirst)).status()).toBe(429)
        expect(await accountCount(executeQuery)).toBe(before)
        await thirtyFirst.dispose()
      })

      await test.step('API-AUTH-ANONYMOUS-012: an app without the strategy answers 404 to a guest sign-in', async () => {
        // A reboot step: the same recipe box, with the anonymous strategy left out.
        await startServerWithSchema(
          {
            ...recipeBoxApp(),
            auth: {
              allowSignUp: true,
              strategies: [{ type: 'emailAndPassword' as const, requireEmailVerification: false }],
              defaultRole: 'member',
            },
            tables: recipeBoxApp().tables.map((table) => ({
              ...table,
              permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
            })),
          },
          { freshDatabase: true }
        )
        const stranger = await freshBrowser(browser, page)
        expect((await signInAsGuest(stranger.request)).status()).toBe(404)
      })
    }
  )
})
