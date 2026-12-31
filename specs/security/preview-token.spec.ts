/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext, APIResponse, Page, PlaywrightWorkerArgs } from '@playwright/test'

/**
 * E2E Tests for the preview token (SOVRIUM_PREVIEW_TOKEN)
 *
 * User Story: US-SECURITY-PREVIEW-TOKEN
 *
 * Every boot latches the token at start and two criteria read the server's
 * output, so the whole file stays on spawned servers.
 *
 * Two harness notes. Playwright's request context may refuse to store a
 * `Secure` cookie over `http://localhost`, so the admission cookie is read
 * from `Set-Cookie` and sent back by hand. And every anonymous probe runs in a
 * request context of its own, so no cookie an earlier step earned can reach
 * it. "From any other address it is gated" cannot be driven from a loopback
 * client; the gate's address predicate holds it in a unit test.
 */

test.use({ serverMode: 'spawn' })

/** The preview secret this file boots with: 48 characters. */
const TOKEN = 'pv-7c41b0e9d2f84a6c9e15b3a0d7f26c48e1b9a3d5f70c'

/** A draft app: two pages, a members-only notes table and an inbound webhook. */
const draftApp: AppEncoded = {
  name: 'atelier-draft',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      components: [{ type: 'text', element: 'h1', content: 'Atelier draft' }],
    },
    {
      name: 'about',
      path: '/about',
      components: [{ type: 'text', element: 'h1', content: 'About the atelier' }],
    },
  ],
  automations: [
    {
      name: 'contact-form',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'saveNote',
          type: 'record',
          operator: 'create',
          props: { table: 'notes', data: { title: '{{trigger.data.message}}' } },
        },
      ],
    },
  ],
}

/**
 * The draft app with its own `/404` page: it lists the public classes from a
 * table and the app counts visits, so the page carries the app's data and its
 * analytics beacon. A refused request must show neither.
 */
const draftAppWithNotFoundPage: AppEncoded = {
  ...draftApp,
  analytics: true,
  tables: [
    ...(draftApp.tables ?? []),
    {
      id: 2,
      name: 'classes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    ...(draftApp.pages ?? []),
    {
      name: 'not-found',
      path: '/404',
      components: [
        { type: 'text', element: 'h1', content: 'Lost in the atelier?' },
        {
          type: 'list',
          props: { id: 'classes-list' },
          dataSource: { table: 'classes' },
          children: [{ type: 'text', element: 'p', content: '$record.title' }],
        },
      ],
    },
  ],
}

/** The origin the spawned server answers on, read from a page navigation. */
const originOf = async (page: Page): Promise<string> => {
  await page.goto('/', { waitUntil: 'commit' })
  return new URL(page.url()).origin
}

/** A request context with no cookie at all. */
const anonymousContext = async (
  playwright: PlaywrightWorkerArgs['playwright'],
  origin: string
): Promise<APIRequestContext> => playwright.request.newContext({ baseURL: origin })

/** Every `Set-Cookie` line of a response, joined. */
const setCookieOf = (response: APIResponse): string =>
  response
    .headersArray()
    .filter((header) => header.name.toLowerCase() === 'set-cookie')
    .map((header) => header.value)
    .join('\n')

/** Open `/?preview=<token>` and return the `name=value` pair the admission set. */
const admit = async (context: APIRequestContext): Promise<string> => {
  const admitted = await context.get(`/?preview=${TOKEN}`, { maxRedirects: 0 })
  expect(admitted.status()).toBe(302)
  const pair = /(__Host-sovrium-preview=[^;\s]+)/.exec(setCookieOf(admitted))
  expect(pair, 'the admission sets the preview cookie').not.toBeNull()
  return pair![1]!
}

test.describe('US-SECURITY-PREVIEW-TOKEN: Preview token', () => {
  test(
    'API-SECURITY-PREVIEW-TOKEN-001: Without a token the home page answers 404 with the ordinary not-found body and sets no cookie',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, playwright, startServerWithSchema }) => {
      // GIVEN: A draft app started as a token-gated preview
      await startServerWithSchema(draftApp, { env: { SOVRIUM_PREVIEW_TOKEN: TOKEN } })
      const visitor = await anonymousContext(playwright, await originOf(page))

      // WHEN: A visitor opens the home page without the token
      const home = await visitor.get('/')

      // THEN: It answers 404, sets no cookie, and the body says nothing of a
      // token or of the page it hides
      expect(home.status()).toBe(404)
      expect(setCookieOf(home)).toBe('')
      const body = await home.text()
      expect(body).not.toContain('Atelier draft')
      expect(body.toLowerCase()).not.toContain('preview')
      expect(body.toLowerCase()).not.toContain('token')
      await visitor.dispose()
    }
  )

  test(
    'API-SECURITY-PREVIEW-TOKEN-002: Opening an address with the token redirects to the same address without it and sets the Secure HttpOnly SameSite=None preview cookie, which then opens the home page',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, playwright, startServerWithSchema }) => {
      // GIVEN: The preview, and a fresh visitor
      await startServerWithSchema(draftApp, { env: { SOVRIUM_PREVIEW_TOKEN: TOKEN } })
      const owner = await anonymousContext(playwright, await originOf(page))

      // WHEN: The owner opens /about with the token and another query parameter
      const admitted = await owner.get(`/about?preview=${TOKEN}&lang=fr`, { maxRedirects: 0 })

      // THEN: The answer is a redirect to the same address, other parameters
      // kept and the token removed…
      expect(admitted.status()).toBe(302)
      const location = new URL(admitted.headers()['location'] ?? '', 'http://placeholder')
      expect(location.pathname).toBe('/about')
      expect(location.searchParams.get('lang')).toBe('fr')
      expect(location.searchParams.has('preview')).toBe(false)
      // …setting the preview cookie with the flags a cross-origin frame needs,
      // whose value is derived from the token, never the token itself
      const cookie = setCookieOf(admitted)
      expect(cookie).toContain('__Host-sovrium-preview=')
      expect(cookie).toMatch(/;\s*Secure/i)
      expect(cookie).toMatch(/;\s*HttpOnly/i)
      expect(cookie).toMatch(/;\s*SameSite=None/i)
      expect(cookie).toMatch(/;\s*Path=\//i)
      expect(cookie).not.toContain(TOKEN)

      // WHEN: The home page is opened with that cookie
      const pair = /(__Host-sovrium-preview=[^;\s]+)/.exec(cookie)![1]!
      const home = await owner.get('/', { headers: { Cookie: pair } })

      // THEN: The app answers as it would without the gate
      expect(home.status()).toBe(200)
      expect(await home.text()).toContain('Atelier draft')
      await owner.dispose()
    }
  )

  test(
    'API-SECURITY-PREVIEW-TOKEN-003: A wrong token answers 404 with no cookie on the home page, the records API and the sign-in endpoint',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, playwright, startServerWithSchema }) => {
      // GIVEN: The preview, and a stranger guessing the token
      await startServerWithSchema(draftApp, { env: { SOVRIUM_PREVIEW_TOKEN: TOKEN } })
      const stranger = await anonymousContext(playwright, await originOf(page))
      const wrong = `${TOKEN.slice(0, -1)}X`

      // WHEN: The wrong token is tried on three addresses
      const answers = [
        await stranger.get(`/?preview=${wrong}`, { maxRedirects: 0 }),
        await stranger.get(`/api/tables/notes/records?preview=${wrong}`, { maxRedirects: 0 }),
        await stranger.post(`/api/auth/sign-in/email?preview=${wrong}`, {
          data: { email: 'owner@atelier.example', password: 'OwnerPass123!' },
          maxRedirects: 0,
        }),
      ]

      // THEN: Each answers 404 and sets nothing
      for (const answer of answers) {
        expect(answer.status()).toBe(404)
        expect(setCookieOf(answer)).toBe('')
      }
      await stranger.dispose()
    }
  )

  test(
    'API-SECURITY-PREVIEW-TOKEN-004: Without the cookie robots.txt, the sitemap, a realtime upgrade, a realtime channel, an event stream, /mcp, an inbound webhook and an admin API all answer 404, and the webhook automation does not run',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, playwright, startServerWithSchema, executeQuery }) => {
      // GIVEN: The preview, and a visitor without the cookie
      await startServerWithSchema(draftApp, { env: { SOVRIUM_PREVIEW_TOKEN: TOKEN } })
      const visitor = await anonymousContext(playwright, await originOf(page))

      // WHEN: Every channel the instance serves beside its pages is probed
      const probes: ReadonlyArray<readonly [string, Promise<APIResponse>]> = [
        ['robots.txt', visitor.get('/robots.txt')],
        ['sitemap', visitor.get('/sitemap.xml')],
        [
          'realtime upgrade',
          visitor.get('/api/tables/notes/subscribe', {
            headers: {
              Upgrade: 'websocket',
              Connection: 'Upgrade',
              'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
              'Sec-WebSocket-Version': '13',
            },
          }),
        ],
        ['realtime channel', visitor.get('/api/realtime/presence?pagePath=%2F')],
        ['event stream', visitor.post('/api/ai/chat/stream', { data: { message: 'hello' } })],
        ['mcp', visitor.post('/mcp', { data: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })],
        [
          'inbound webhook',
          visitor.post('/api/automations/contact-form/webhook', {
            data: { message: 'Do you run evening classes?' },
          }),
        ],
        ['admin API', visitor.get('/api/admin/config/version')],
      ]

      // THEN: Each answers 404
      for (const [channel, probe] of probes) {
        expect((await probe).status(), channel).toBe(404)
      }

      // AND: the webhook's automation did not run, so no note was written
      const notes = await executeQuery('SELECT title FROM notes')
      expect(notes.rows).toHaveLength(0)
      await visitor.dispose()
    }
  )

  test(
    'API-SECURITY-PREVIEW-TOKEN-005: The health check answers bare liveness without a token from the loopback address, and 404 once a forwarding header says a proxy relayed it',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, playwright, startServerWithSchema }) => {
      // GIVEN: The preview, probed from the machine itself (the test client is on loopback)
      await startServerWithSchema(draftApp, { env: { SOVRIUM_PREVIEW_TOKEN: TOKEN } })
      const supervisor = await anonymousContext(playwright, await originOf(page))

      // WHEN: The supervisor asks for the health check directly
      const direct = await supervisor.get('/api/health')

      // THEN: It answers liveness, without the app's name
      expect(direct.status()).toBe(200)
      const body = await direct.json()
      expect(body).not.toHaveProperty('app')
      expect(JSON.stringify(body)).not.toContain('atelier-draft')

      // WHEN: The same request carries any forwarding header, as a request a
      // reverse proxy on the same host relays would
      const relayed: ReadonlyArray<Record<string, string>> = [
        { 'X-Forwarded-For': '203.0.113.7' },
        { Forwarded: 'for=203.0.113.7;proto=https' },
        { 'X-Real-IP': '203.0.113.7' },
      ]
      for (const header of relayed) {
        // THEN: It is gated like every other request
        expect((await supervisor.get('/api/health', { headers: header })).status()).toBe(404)
      }
      await supervisor.dispose()
    }
  )

  test(
    'API-SECURITY-PREVIEW-TOKEN-006: An admitted page carries the robots noindex meta and the X-Robots-Tag header, and an admitted robots.txt disallows everything',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, playwright, startServerWithSchema }) => {
      // GIVEN: An admitted owner
      await startServerWithSchema(draftApp, { env: { SOVRIUM_PREVIEW_TOKEN: TOKEN } })
      const owner = await anonymousContext(playwright, await originOf(page))
      const cookie = await admit(owner)

      // WHEN: The home page and robots.txt are read with the cookie
      const home = await owner.get('/', { headers: { Cookie: cookie } })
      const robots = await owner.get('/robots.txt', { headers: { Cookie: cookie } })

      // THEN: The page tells crawlers not to index it, twice…
      expect(home.status()).toBe(200)
      expect(home.headers()['x-robots-tag']).toContain('noindex')
      expect(await home.text()).toMatch(/<meta name="robots" content="noindex[^"]*"/)
      // …and robots.txt disallows the whole site
      expect(robots.status()).toBe(200)
      expect(await robots.text()).toMatch(/Disallow:\s*\/\s*$/m)
      await owner.dispose()
    }
  )

  test(
    'API-SECURITY-PREVIEW-TOKEN-007: A page rendered once for an admitted visitor still answers 404 to a request without the cookie',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, playwright, startServerWithSchema }) => {
      // GIVEN: An admitted owner who opened the about page twice, so any render
      // cache now holds it
      await startServerWithSchema(draftApp, { env: { SOVRIUM_PREVIEW_TOKEN: TOKEN } })
      const origin = await originOf(page)
      const owner = await anonymousContext(playwright, origin)
      const cookie = await admit(owner)
      for (const attempt of [1, 2]) {
        const seen = await owner.get('/about', { headers: { Cookie: cookie } })
        expect(seen.status(), `admitted read ${attempt}`).toBe(200)
      }

      // WHEN: A visitor without the cookie asks for the same page
      const visitor = await anonymousContext(playwright, origin)
      const hidden = await visitor.get('/about')

      // THEN: The gate answered first: 404, nothing of the page
      expect(hidden.status()).toBe(404)
      expect(await hidden.text()).not.toContain('About the atelier')
      await owner.dispose()
      await visitor.dispose()
    }
  )

  test(
    "API-SECURITY-PREVIEW-TOKEN-008: Admitted, the console still asks for its own sign-in and the records API still applies the app's own permissions",
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: The preview, opened in the browser with the token so the browser
      // holds the preview cookie
      await startServerWithSchema(draftApp, { env: { SOVRIUM_PREVIEW_TOKEN: TOKEN } })
      await page.goto(`/?preview=${TOKEN}`)
      // (admitted: the gate redirected to the same address without the token)
      expect(new URL(page.url()).searchParams.has('preview')).toBe(false)
      await expect(page.getByRole('heading', { name: 'Atelier draft' })).toBeVisible()

      // WHEN: The admitted visitor opens the console
      await page.goto('/_admin')

      // THEN: The console answers as it does to any signed-out visitor — its
      // not-found page with a link to its own sign-in: the token is not an account
      await expect(page.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
        'href',
        /^\/_admin\/login/
      )

      // WHEN: The admitted visitor reads the members-only notes without signing in
      const anonymousRead = await page.request.get('/api/tables/notes/records')

      // THEN: The app's own rule refuses it
      expect(anonymousRead.status()).not.toBe(200)

      // WHEN: An admin signs in through the admitted browser and writes a note
      await createAuthenticatedAdmin({ email: 'owner@atelier.example', password: 'OwnerPass123!' })
      const created = await page.request.post('/api/tables/notes/records', {
        data: { title: 'Kiln schedule' },
      })

      // THEN: The write and the read follow the app's permissions as usual (the control)
      expect(created.status()).toBe(201)
      const read = await page.request.get('/api/tables/notes/records')
      expect(read.status()).toBe(200)
      expect(JSON.stringify(await read.json())).toContain('Kiln schedule')
    }
  )

  test(
    'API-SECURITY-PREVIEW-TOKEN-009: A token of 31 characters refuses to start naming the variable, and the output contains neither the token nor its length',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A token one character too short
      const short = 'q'.repeat(31)

      // WHEN: The app is started with it
      const failure = await startServerWithSchema(draftApp, {
        env: { SOVRIUM_PREVIEW_TOKEN: short },
      }).then(
        () => undefined,
        (error: unknown) => String(error)
      )

      // THEN: The start is refused with the sentence naming the variable…
      expect(failure).toBeDefined()
      expect(failure).toContain('SOVRIUM_PREVIEW_TOKEN must be at least 32 characters')
      // …which echoes neither the value nor its length
      expect(failure).not.toContain(short)
      // (the log's clock prefix, `hh:mm:ss`, is set aside: it can read 31 by chance)
      expect(failure!.replace(/\b\d{2}:\d{2}:\d{2}\b/g, '')).not.toContain('31')
    }
  )

  test(
    'API-SECURITY-PREVIEW-TOKEN-010: Over a full admission the server output never contains the token, and the start-up banner says the instance is a preview',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, playwright, startServerWithSchema, serverOutput }) => {
      // GIVEN: The preview
      await startServerWithSchema(draftApp, { env: { SOVRIUM_PREVIEW_TOKEN: TOKEN } })
      const owner = await anonymousContext(playwright, await originOf(page))

      // WHEN: An owner is admitted, a wrong token is tried, and pages are read
      const cookie = await admit(owner)
      await owner.get(`/about?preview=${TOKEN.slice(0, -1)}X`, { maxRedirects: 0 })
      await owner.get('/about', { headers: { Cookie: cookie } })

      // THEN: The banner states the instance is a token-gated preview…
      const output = serverOutput()
      expect(output).toContain('Preview: only requests carrying the preview token are answered')
      // …and nothing the server wrote carries the token
      expect(output).not.toContain(TOKEN)
      expect(output).not.toContain(TOKEN.slice(0, -1))
      await owner.dispose()
    }
  )

  test(
    'API-SECURITY-PREVIEW-TOKEN-011: With both variables set the admitted page carries the framing list',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, playwright, startServerWithSchema }) => {
      // GIVEN: A preview an editor at https://editor.example.com may frame
      await startServerWithSchema(draftApp, {
        env: {
          SOVRIUM_PREVIEW_TOKEN: TOKEN,
          SOVRIUM_FRAME_ANCESTORS: 'https://editor.example.com',
        },
      })
      const owner = await anonymousContext(playwright, await originOf(page))
      const cookie = await admit(owner)

      // WHEN: The admitted home page is read
      const home = await owner.get('/', { headers: { Cookie: cookie } })

      // THEN: It is framable by the editor alone, and carries no X-Frame-Options
      expect(home.status()).toBe(200)
      expect(home.headers()['content-security-policy']).toContain(
        'frame-ancestors https://editor.example.com'
      )
      expect(home.headers()['x-frame-options']).toBeUndefined()
      await owner.dispose()
    }
  )

  test(
    "API-SECURITY-PREVIEW-TOKEN-012: A refused request on an app with its own /404 page answers the platform's plain not-found page, carrying neither the app's data nor its analytics beacon",
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, playwright, startServerWithSchema, executeQuery }) => {
      // GIVEN: A preview whose own /404 page lists the public classes, with
      // analytics on and one class on the timetable
      await startServerWithSchema(draftAppWithNotFoundPage, {
        env: { SOVRIUM_PREVIEW_TOKEN: TOKEN },
      })
      await executeQuery("INSERT INTO classes (title) VALUES ('Saturday wheel class')")
      const origin = await originOf(page)
      const stranger = await anonymousContext(playwright, origin)

      // WHEN: A stranger without the token opens an address of the app
      const refused = await stranger.get('/timetable')

      // THEN: It answers 404 with nothing of the app's page, data or beacon
      expect(refused.status()).toBe(404)
      const body = await refused.text()
      expect(body).not.toContain('Lost in the atelier?')
      expect(body).not.toContain('Saturday wheel class')
      expect(body).not.toContain('/api/analytics/collect')

      // WHEN: The admitted owner opens the same missing address (the control)
      const owner = await anonymousContext(playwright, origin)
      const cookie = await admit(owner)
      const ownMissing = await owner.get('/timetable', { headers: { Cookie: cookie } })

      // THEN: The app's own /404 page answers, with its data and its beacon
      expect(ownMissing.status()).toBe(404)
      const ownBody = await ownMissing.text()
      expect(ownBody).toContain('Lost in the atelier?')
      expect(ownBody).toContain('Saturday wheel class')
      expect(ownBody).toContain('/api/analytics/collect')
      await stranger.dispose()
      await owner.dispose()
    }
  )

  test(
    'API-SECURITY-PREVIEW-TOKEN-013: Admitting an address whose path starts with two slashes redirects to the root of the site, never to another host',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, playwright, startServerWithSchema }) => {
      // GIVEN: The preview, and an owner following a crafted link
      await startServerWithSchema(draftApp, { env: { SOVRIUM_PREVIEW_TOKEN: TOKEN } })
      const origin = await originOf(page)
      const owner = await anonymousContext(playwright, origin)

      // WHEN: The token arrives on //other.example/ (written as an absolute
      // address so the client sends the path exactly as it is)
      const admitted = await owner.get(`${origin}//other.example/?preview=${TOKEN}`, {
        maxRedirects: 0,
      })

      // THEN: The redirect stays on the site: Location is the bare root
      expect(admitted.status()).toBe(302)
      expect(admitted.headers()['location']).toBe('/')

      // WHEN: An ordinary address is admitted (the control)
      const ordinary = await owner.get(`${origin}/about?preview=${TOKEN}`, { maxRedirects: 0 })

      // THEN: Its own path is kept
      expect(ordinary.headers()['location']).toBe('/about')
      await owner.dispose()
    }
  )

  // ── The file's ONE @regression test. One preview boot
  // serves 001 to 008, 010 and 013; 009, 011 and 012 boot their own servers (4 boots).
  test(
    'API-SECURITY-PREVIEW-TOKEN-REGRESSION: a token-gated preview hides every channel from a stranger and opens as the app to the owner who brings the token',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      serverOutput,
      executeQuery,
      createAuthenticatedAdmin,
    }) => {
      await startServerWithSchema(draftApp, { env: { SOVRIUM_PREVIEW_TOKEN: TOKEN } })
      const origin = await originOf(page)
      const stranger = await anonymousContext(playwright, origin)
      const owner = await anonymousContext(playwright, origin)
      let cookie = ''

      await test.step('API-SECURITY-PREVIEW-TOKEN-001: Without a token the home page answers 404 and sets no cookie', async () => {
        const home = await stranger.get('/')
        expect(home.status()).toBe(404)
        expect(setCookieOf(home)).toBe('')
      })

      await test.step('API-SECURITY-PREVIEW-TOKEN-003: A wrong token answers 404 with no cookie', async () => {
        const answer = await stranger.get(`/?preview=${TOKEN.slice(0, -1)}X`, { maxRedirects: 0 })
        expect(answer.status()).toBe(404)
        expect(setCookieOf(answer)).toBe('')
      })

      await test.step('API-SECURITY-PREVIEW-TOKEN-004: Every other channel answers 404 and the webhook runs nothing', async () => {
        expect((await stranger.get('/robots.txt')).status()).toBe(404)
        expect((await stranger.post('/mcp', { data: {} })).status()).toBe(404)
        expect((await stranger.get('/api/admin/config/version')).status()).toBe(404)
        const hook = await stranger.post('/api/automations/contact-form/webhook', {
          data: { message: 'Do you run evening classes?' },
        })
        expect(hook.status()).toBe(404)
        expect((await executeQuery('SELECT title FROM notes')).rows).toHaveLength(0)
      })

      await test.step('API-SECURITY-PREVIEW-TOKEN-005: The loopback health check answers bare liveness, a relayed one 404', async () => {
        const direct = await stranger.get('/api/health')
        expect(direct.status()).toBe(200)
        expect(await direct.json()).not.toHaveProperty('app')
        expect(
          (
            await stranger.get('/api/health', { headers: { 'X-Forwarded-For': '203.0.113.7' } })
          ).status()
        ).toBe(404)
      })

      await test.step('API-SECURITY-PREVIEW-TOKEN-002: The token redirects without itself and sets the preview cookie', async () => {
        const admitted = await owner.get(`/about?preview=${TOKEN}&lang=fr`, { maxRedirects: 0 })
        expect(admitted.status()).toBe(302)
        expect(admitted.headers()['location']).not.toContain('preview=')
        const set = setCookieOf(admitted)
        expect(set).toMatch(/;\s*SameSite=None/i)
        cookie = /(__Host-sovrium-preview=[^;\s]+)/.exec(set)![1]!
        expect((await owner.get('/', { headers: { Cookie: cookie } })).status()).toBe(200)
      })

      await test.step('API-SECURITY-PREVIEW-TOKEN-013: A path starting with two slashes redirects to the root', async () => {
        const admitted = await owner.get(`${origin}//other.example/?preview=${TOKEN}`, {
          maxRedirects: 0,
        })
        expect(admitted.status()).toBe(302)
        expect(admitted.headers()['location']).toBe('/')
      })

      await test.step('API-SECURITY-PREVIEW-TOKEN-006: Admitted pages are never indexed', async () => {
        const home = await owner.get('/', { headers: { Cookie: cookie } })
        expect(home.headers()['x-robots-tag']).toContain('noindex')
        const robots = await owner.get('/robots.txt', { headers: { Cookie: cookie } })
        expect(await robots.text()).toMatch(/Disallow:\s*\/\s*$/m)
      })

      await test.step('API-SECURITY-PREVIEW-TOKEN-007: A page rendered for the owner still answers 404 to the stranger', async () => {
        expect((await owner.get('/about', { headers: { Cookie: cookie } })).status()).toBe(200)
        expect((await stranger.get('/about')).status()).toBe(404)
      })

      await test.step('API-SECURITY-PREVIEW-TOKEN-010: The banner says preview and no output carries the token', async () => {
        expect(serverOutput()).toContain(
          'Preview: only requests carrying the preview token are answered'
        )
        expect(serverOutput()).not.toContain(TOKEN)
      })

      await test.step("API-SECURITY-PREVIEW-TOKEN-008: Admitted, the console asks for its own sign-in and the app's permissions apply", async () => {
        await page.goto(`/?preview=${TOKEN}`)
        expect(new URL(page.url()).searchParams.has('preview')).toBe(false)
        await page.goto('/_admin')
        await expect(page.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
          'href',
          /^\/_admin\/login/
        )
        expect((await page.request.get('/api/tables/notes/records')).status()).not.toBe(200)
        await createAuthenticatedAdmin({
          email: 'owner@atelier.example',
          password: 'OwnerPass123!',
        })
        expect((await page.request.get('/api/tables/notes/records')).status()).toBe(200)
      })

      await stranger.dispose()
      await owner.dispose()

      await test.step('API-SECURITY-PREVIEW-TOKEN-009: A 31-character token refuses to start without echoing it', async () => {
        const short = 'q'.repeat(31)
        const failure = await startServerWithSchema(draftApp, {
          env: { SOVRIUM_PREVIEW_TOKEN: short },
          freshDatabase: true,
        }).then(
          () => undefined,
          (error: unknown) => String(error)
        )
        expect(failure).toContain('SOVRIUM_PREVIEW_TOKEN must be at least 32 characters')
        expect(failure).not.toContain(short)
      })

      await test.step('API-SECURITY-PREVIEW-TOKEN-011: With both variables the admitted page carries the framing list', async () => {
        await startServerWithSchema(draftApp, {
          env: {
            SOVRIUM_PREVIEW_TOKEN: TOKEN,
            SOVRIUM_FRAME_ANCESTORS: 'https://editor.example.com',
          },
          freshDatabase: true,
        })
        const editor = await anonymousContext(playwright, await originOf(page))
        const pair = await admit(editor)
        const home = await editor.get('/', { headers: { Cookie: pair } })
        expect(home.headers()['content-security-policy']).toContain(
          'frame-ancestors https://editor.example.com'
        )
        await editor.dispose()
      })

      await test.step('API-SECURITY-PREVIEW-TOKEN-012: A refusal on an app with its own /404 page shows none of it', async () => {
        await startServerWithSchema(draftAppWithNotFoundPage, {
          env: { SOVRIUM_PREVIEW_TOKEN: TOKEN },
          freshDatabase: true,
        })
        await executeQuery("INSERT INTO classes (title) VALUES ('Saturday wheel class')")
        const visitor = await anonymousContext(playwright, await originOf(page))
        const refused = await visitor.get('/timetable')
        expect(refused.status()).toBe(404)
        const body = await refused.text()
        expect(body).not.toContain('Saturday wheel class')
        expect(body).not.toContain('/api/analytics/collect')
        const pair = await admit(visitor)
        const own = await visitor.get('/timetable', { headers: { Cookie: pair } })
        expect(await own.text()).toContain('Saturday wheel class')
        await visitor.dispose()
      })
    }
  )
})
