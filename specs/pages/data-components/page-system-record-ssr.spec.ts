/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, countRunsByName } from '@/specs/fixtures'
import { getBehindProxy } from '@/specs/helpers/behind-proxy'
import type { AppEncoded } from '@/domain/models/app'
import type { Page, Response } from '@playwright/test'

/** A proxy in front of the server, declared as an operator must: a loopback server with none answers only localhost. */
const DECLARED_PROXY = { TRUSTED_PROXY_HOPS: '1' } as const

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for resolving a page-level `{ system }` record SERVER-SIDE.
 *
 * Source: src/presentation/render/resolve/page-system-record-binding.ts — `applyPageLevelRecordBinding`
 * Source: src/presentation/render/resolve/page-parent-resolver.ts — `resolvePageParentRecord`, the DB sibling
 * Source: src/presentation/api/runtime/page-endpoint-readers.ts — `fetchSystemRows` / `fetchSystemRecord`, the in-process readers to mirror
 * Source: src/presentation/islands/page-record-system-island.tsx — the client fallback
 *
 * TWO BINDINGS, ONE OUTCOME. A page bound to a single DB record (`{ table, mode: 'single', param
 * }`) is resolved by `resolvePageParentRecord` before component filters run, and its `$record.*`
 * tokens are substituted into the SSR HTML. A page bound to a system DETAIL endpoint is resolved on
 * the render path too: the server reads its own API with the CALLER's identity and substitutes the
 * tokens in the first response.
 *
 * WHY THE FIRST RESPONSE. The page's own name is the clearest case: a heading written
 * `$record.title` is the page's visible name, and a crawler or a reader with no scripting only ever
 * sees what the server sent. A slug naming nothing is a 404, as on the DB binding.
 *
 * `-003` holds that the read is made as the caller, and `-005` that a bound render, which carries
 * one caller's data, is never shareable.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Links Admin' }

/**
 * An app whose deep-dive page is named by a record only an admin may read.
 *
 * `/api/admin/links/:slug` is used because it needs no seeding — the link is a fact about the
 * config — and because it is a shape the console uses: its own link deep-dive prints the OPERATOR's
 * `links[].title`, which a preset page can reach in no other way.
 */
const linkApp = {
  name: 'page-system-record-app',
  // `as const` on the WHOLE object: without it `auth.strategies` widens to
  // `{ type: string }[]` and no longer matches the discriminated tuple.
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  links: [{ slug: 'spring-promo', to: 'https://example.com/pricing', title: 'Spring promo' }],
  pages: [
    {
      id: 'link-detail',
      name: 'link-detail',
      path: '/links/:slug',
      meta: { lang: 'en-US', title: 'Link', description: 'One link' },
      dataSource: {
        system: { endpoint: '/api/admin/links/:slug', param: 'slug', recordKey: 'link' },
      },
      components: [
        { type: 'text', element: 'h1', content: '$record.title' },
        {
          type: 'text',
          props: { 'data-testid': 'destination' },
          content: 'Goes to $record.destination',
        },
      ],
    },
    {
      id: 'about',
      name: 'about',
      path: '/about',
      meta: { lang: 'en-US', title: 'About', description: 'A page bound to nothing' },
      components: [{ type: 'text', element: 'h1', content: 'About' }],
    },
  ],
} as const

/**
 * A daily desk: each page is named by the record of one read model, and the
 * read models answer every way a read can end: a record, a server error, too
 * late, an empty answer, a missing record, or a refusal to a visitor. Every
 * page carries the app's sidebar, so a failure page can be told from a bare
 * error document.
 */
const DAY_NAV = [
  {
    label: 'Desk',
    items: [
      { label: 'Today', href: '/today' },
      { label: 'Broken day', href: '/broken' },
      { label: 'Reports', href: '/reports' },
    ],
  },
] as const

/** A read model answering `status` with `body`, after an optional wait. */
const dayRead = (
  name: string,
  status: number,
  body: unknown,
  options: { readonly waitMs?: number; readonly signedIn?: boolean } = {}
) => ({
  name,
  trigger: {
    type: 'webhook' as const,
    method: 'GET' as const,
    ...(options.signedIn === true ? { auth: { type: 'session' as const } } : {}),
  },
  actions: [
    ...(options.waitMs === undefined
      ? []
      : [
          {
            name: 'wait',
            type: 'code' as const,
            operator: 'runTypescript' as const,
            props: {
              code: `async function execute() { await new Promise((r) => setTimeout(r, ${String(options.waitMs)})); return {} }`,
            },
          },
        ]),
    {
      name: 'answer',
      type: 'webhook' as const,
      operator: 'response' as const,
      props: { status, body },
    },
  ],
})

/** A page named by the record its read model answers under `result`. */
const dayPage = (name: string, title: string, extra: readonly unknown[] = []) => ({
  id: name,
  name,
  path: `/${name}`,
  meta: { lang: 'en-US', title, description: `The ${title} page` },
  dataSource: {
    system: { endpoint: `/api/automations/${name}-read/webhook`, recordKey: 'result' },
  },
  components: [
    { type: 'sidebar', props: { id: 'desk-sidebar' }, groups: DAY_NAV },
    { type: 'text', element: 'h1', content: '$record.title' },
    ...extra,
  ],
})

const dailyDeskApp = {
  name: 'daily-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  automations: [
    dayRead('today-read', 200, { result: { title: 'Monday briefing' } }),
    dayRead('broken-read', 500, { message: 'The ledger is offline' }),
    dayRead('slow-read', 200, { result: { title: 'Too late' } }, { waitMs: 9500 }),
    dayRead('empty-read', 200, { result: null }),
    dayRead('missing-read', 404, { message: 'No such day' }),
    dayRead('board-read', 200, { result: { title: 'Board pack' } }, { signedIn: true }),
    dayRead('mixed-read', 200, { result: { title: 'Mixed day' } }),
  ],
  pages: [
    dayPage('today', 'Today'),
    dayPage('broken', 'Broken day'),
    dayPage('slow', 'Slow day'),
    dayPage('empty', 'Empty day'),
    dayPage('missing', 'Missing day'),
    dayPage('board', 'Board day'),
    dayPage('mixed', 'Mixed day', [
      {
        type: 'list',
        props: { 'data-testid': 'ledger-section' },
        dataSource: {
          system: { endpoint: '/api/automations/broken-read/webhook', rowsKey: 'rows' },
        },
        children: [{ type: 'text', content: '$record.label' }],
      },
    ]),
  ],
} as const

/**
 * The page answer a failed page-level read must give: 503, never stored,
 * the page's sidebar and meta title, and an alert with a Retry link back to
 * the same address; no record token anywhere.
 */
const expectReadFailurePage = async (
  page: Page,
  response: Response | null,
  path: string,
  title: string
): Promise<void> => {
  expect(response?.status(), `${path} answered`).toBe(503)
  expect(response?.headers()['cache-control'] ?? '').toContain('no-store')
  await expect(page).toHaveTitle(new RegExp(title))
  const alert = page.getByRole('alert')
  await expect(alert).toBeVisible()
  await expect(alert.getByRole('link', { name: 'Retry' })).toHaveAttribute('href', path)
  await expect(page.getByRole('link', { name: 'Reports' })).toBeVisible()
  expect(await page.content()).not.toContain('$record')
}

/** The canonical origin of a public deployment: an https `BASE_URL` arms the cross-site guard. */
const BRIEFING_ORIGIN = 'https://briefing.atelier.example'

/**
 * A public briefing desk: the admin's "Today" page reads its record from a
 * webhook only a signed-in admin may call, and the record names its caller, so
 * a render drawn for anyone else could not pass for hers.
 */
const briefingDeskApp = {
  name: 'briefing-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  automations: [
    {
      name: 'today-read',
      trigger: {
        type: 'webhook',
        method: 'GET',
        auth: { type: 'session', requiredRole: 'admin' },
      },
      actions: [
        {
          name: 'answer',
          type: 'webhook',
          operator: 'response',
          props: { status: 200, body: { result: { title: 'Briefing for {{trigger.user.name}}' } } },
        },
      ],
    },
  ],
  pages: [
    {
      id: 'today',
      name: 'today',
      path: '/today',
      meta: { lang: 'en-GB', title: 'Today', description: 'The morning briefing' },
      access: { require: ['admin'], redirectTo: '/login' },
      dataSource: {
        system: {
          endpoint: '/api/automations/today-read/webhook',
          query: { want: 'today' },
          recordKey: 'result',
        },
      },
      components: [{ type: 'text', element: 'h1', content: '$record.title' }],
    },
  ],
} as const

/** The `Cookie` header of the signed-in context, optionally without the strict session mark. */
const cookieHeaderOf = async (page: Page, options: { readonly withoutMark?: boolean } = {}) =>
  (await page.context().cookies())
    .filter(({ name }) => options.withoutMark !== true || !name.includes('session-mark'))
    .map(({ name, value }) => `${name}=${value}`)
    .join('; ')

/** The headers a browser sends on a top-level navigation another site started. */
const CROSS_SITE_NAVIGATION = {
  'sec-fetch-site': 'cross-site',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
  'sec-fetch-user': '?1',
} as const

/** APP-PAGES-SYSTEM-RECORD-SSR-030: each address answers 404 with the same heading. */
const expectNotFoundAlike = async (page: Page, paths: readonly string[]): Promise<void> => {
  const answers: { readonly status: number | undefined; readonly heading: string }[] = []
  for (const path of paths) {
    const response = await page.goto(path)
    answers.push({
      status: response?.status(),
      heading: (await page.getByRole('heading', { level: 1 }).first().innerText()).trim(),
    })
    expect(await page.content()).not.toContain('Board pack')
  }
  expect(answers[0]?.status).toBe(404)
  for (const answer of answers) expect(answer).toEqual(answers[0])
}

/** APP-PAGES-SYSTEM-RECORD-SSR-032: the page is drawn, the failing section alone says so. */
const expectSectionFailureOnly = async (page: Page): Promise<void> => {
  const response = await page.goto('/mixed')
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mixed day')
  const alert = page.getByTestId('ledger-section').getByRole('alert')
  await expect(alert).toBeVisible()
  await expect(
    alert.getByRole('link', { name: 'Retry' }).or(alert.getByRole('button', { name: 'Retry' }))
  ).toBeVisible()
}

test.describe('US-PAGES-DATA-COMPONENTS-PAGE-SYSTEM-RECORD-SSR: page-level system record, server-side', () => {
  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-001: the record names the page in the FIRST response',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin on an app whose deep-dive page is bound to a link
      await startServerWithSchema(linkApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the document is read exactly as the server sent it. `page.request`
      // shares the context's cookies, so this is the same caller — and it
      // carries no custom header, which would drop the session.
      const html = await (await page.request.get('/links/spring-promo')).text()

      // THEN: the value is in the HTML, and the token is not. Both halves
      // matter: the presence proves a read happened, and the absence proves the
      // substitution ran rather than the island having patched it afterwards.
      expect(html).toContain('Spring promo')
      expect(html).toContain('https://example.com/pricing')
      expect(html).not.toContain('$record.title')
      expect(html).not.toContain('$record.destination')
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-002: a slug naming no record is the page’s own 404',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the same admin
      await startServerWithSchema(linkApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: a slug that names nothing is opened
      const response = await page.goto('/links/no-such-link')

      // THEN: 404, matching what the DB binding already does when `fetchSingleRecord` finds no row.
      expect(response?.status()).toBe(404)

      // ...while the record that DOES exist still resolves, so the 404 is about
      // the slug and not about the binding being broken outright.
      const found = await page.goto('/links/spring-promo')
      expect(found?.status()).toBe(200)
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-003: the read borrows the CALLER’s identity, never the server’s',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the app, and a visitor who never signed in
      await startServerWithSchema(linkApp, { adminBootstrap: ADMIN })

      // WHEN: the deep-dive is opened anonymously
      const response = await page.goto('/links/spring-promo')

      // THEN: the endpoint refuses this caller, so the page does too — and the record never
      // appears. 404 rather than 401/403, per the anti-enumeration rule (S1).
      expect(response?.status()).toBe(404)
      expect(await page.content()).not.toContain('Spring promo')

      // ...and the app is otherwise reachable, so the 404 is about this page's
      // record and not about the whole site being closed to anonymous callers.
      const about = await page.goto('/about')
      expect(about?.status()).toBe(200)
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-004: the resolved page does not fetch its own record a second time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the admin, with the detail endpoint under observation
      await startServerWithSchema(linkApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const detailReads: string[] = []
      page.on('request', (request) => {
        if (request.url().includes('/api/admin/links/spring-promo')) detailReads.push(request.url())
      })

      // WHEN: the page is opened
      await page.goto('/links/spring-promo')
      await expect(page.getByRole('heading', { name: 'Spring promo' })).toBeVisible()
      await page.waitForLoadState('load')

      // THEN: the enhancement marker is not in the document at all. That is the
      // deterministic half — an island that was never emitted cannot fetch, so
      // this needs no settle window and cannot flake on one.
      await expect(page.locator('[data-island="page-record-system"]')).toHaveCount(0)

      // ...and the observed traffic agrees. The island exists to fill tokens the
      // server could not; once the server fills them, leaving it mounted costs
      // every visitor a duplicate authenticated request for a record already in
      // the HTML they are looking at.
      expect(detailReads).toHaveLength(0)
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-005: a record-bound render is never shareable',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the admin
      await startServerWithSchema(linkApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // Navigate once so the running server's ORIGIN is knowable: the fixture
      // boots on an ephemeral port, so a second context has no base URL of its
      // own and `page.url()` is `about:blank` until something loads.
      await page.goto('/about')
      const { origin } = new URL(page.url())

      // WHEN: the bound page is fetched by that caller
      const bound = await page.request.get('/links/spring-promo')

      // THEN: its response is private. The HTML of a bound
      // page holds one
      // caller's record, which makes this a property to hold rather than
      // an incidental one.
      expect(bound.headers()['cache-control']).toContain('private')

      // The positive control: a page bound to nothing, read by a caller with no
      // session, IS shareable — so the assertion above is about the binding and
      // the session, not about this app never sending a cacheable header.
      const anonymous = await page.context().browser()?.newContext()
      const about = await anonymous?.request.get(`${origin}/about`)
      expect(about?.headers()['cache-control']).toContain('public')
      await anonymous?.close()
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-006: the record resolves behind a reverse proxy, where the public Host does not reach the listener',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the admin, on a server deployed the way every production
      // instance is — behind a proxy that forwards `Host: <public name>` and
      // `X-Forwarded-Proto: https` to a plain-HTTP listener. The public name
      // here can never resolve, which is the honest stand-in for "the server
      // cannot reach itself through its public edge" (see `behind-proxy.ts`).
      await startServerWithSchema(linkApp, { adminBootstrap: ADMIN, env: DECLARED_PROXY })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/about')
      const { origin } = new URL(page.url())

      // Control: the proxied request IS this admin. The endpoint the page binds
      // answers it directly, so whatever the page does next is about the
      // page's own internal read — not about the caller having lost the
      // session on the way in.
      const direct = await getBehindProxy(page, origin, '/api/admin/links/spring-promo')
      expect(direct.status).toBe(200)
      expect(direct.body).toContain('Spring promo')

      // WHEN: the same admin opens the deep-dive through the proxy
      const proxied = await getBehindProxy(page, origin, '/links/spring-promo')

      // THEN: the page is named by its record, exactly as it is locally (`-001`). The server
      // resolves the binding by reading ITS OWN API with the caller's identity — and "its own API"
      // is the listener it is bound to, not the public URL the request arrived under. Addressed at
      // the request's URL, the read would go back out through the edge (or, here, nowhere) and the
      // page would 404 for an admin who can read the record.
      expect(proxied.status).toBe(200)
      expect(proxied.body).toContain('Spring promo')
      expect(proxied.body).toContain('https://example.com/pricing')
      expect(proxied.body).not.toContain('$record.title')
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-028: a page whose record read answers a server error answers 503, never stored, with its sidebar, its meta title and an alert offering Retry to the same address, instead of its 404',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a daily desk whose "Broken day" page reads a ledger that answers 500
      await startServerWithSchema(dailyDeskApp)

      // WHEN: the editor opens the page
      const response = await page.goto('/broken')

      // THEN: the page says its data could not be loaded, with a way to retry
      await expectReadFailurePage(page, response, '/broken', 'Broken day')

      // AND (control): a page whose read answers is drawn with its record
      const today = await page.goto('/today')
      expect(today?.status()).toBe(200)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Monday briefing')
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-029: a page whose record read outlasts its deadline answers the same 503 page, with Retry',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      test.setTimeout(60_000)
      // GIVEN: a daily desk whose "Slow day" page reads a ledger that takes 9.5 s
      await startServerWithSchema(dailyDeskApp)

      // WHEN: the editor opens the page
      const response = await page.goto('/slow', { timeout: 30_000 })

      // THEN: once the read is given up, the page answers 503 with Retry
      await expectReadFailurePage(page, response, '/slow', 'Slow day')
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-030: a record the read refuses a visitor, a record that does not exist and an empty answer all answer the same 404, which tells the visitor nothing of which it was',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a daily desk, and a visitor who is not signed in
      await startServerWithSchema(dailyDeskApp)

      // WHEN: she opens a page whose read refuses her, one whose read finds no
      // day, and one whose read answers no record
      // THEN: all three answer 404 alike, telling her nothing of which it was
      await expectNotFoundAlike(page, ['/board', '/missing', '/empty'])
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-031: the content-only answer of a page whose record read fails is a 503 too, and following a link to that page draws the full failure page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a daily desk whose "Broken day" page reads a ledger that answers 500
      await startServerWithSchema(dailyDeskApp)

      // WHEN: the content of the page is asked for alone, as an in-page
      // navigation asks for it
      const partial = await page.request.get('/broken?_partial=1')

      // THEN: it answers 503, never a 404 and never a 200 the swap would draw
      expect(partial.status()).toBe(503)

      // WHEN: the editor follows the sidebar link from Today to Broken day
      await page.goto('/today')
      await page.getByRole('link', { name: 'Broken day' }).click()

      // THEN: the address is the broken page and the full failure page is drawn
      await expect(page).toHaveURL(/\/broken$/)
      await expect(page.getByRole('alert').getByRole('link', { name: 'Retry' })).toBeVisible()
    }
  )

  test(
    "APP-PAGES-SYSTEM-RECORD-SSR-032: when the page record is read but one section's server-drawn read fails, the page answers 200 and that section alone says it could not load, with Retry, instead of drawing itself empty",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a daily desk whose "Mixed day" page reads its record, and one of
      // its sections reads the ledger that answers 500
      await startServerWithSchema(dailyDeskApp)

      // WHEN: the editor opens the page
      // THEN: the page is drawn with its record, the section alone in error
      await expectSectionFailureOnly(page)
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-033: on a public deployment, a signed-in admin who arrives at a page bound to a session webhook by following a link on another site gets the page with her own record, while the webhook itself stays closed to that site',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: a public deployment whose "Today" page reads the admin's briefing
      // from a webhook only a signed-in admin may call, and the admin signed in
      await startServerWithSchema(briefingDeskApp, {
        adminBootstrap: ADMIN,
        env: { BASE_URL: BRIEFING_ORIGIN },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const sessionOnly = await cookieHeaderOf(page, { withoutMark: true })
      const everyCookie = await cookieHeaderOf(page)
      // The request fixture shares the page's cookie jar: emptied, so each
      // request below carries exactly the cookies its own header names
      await page.context().clearCookies()

      // Control: opened from the app's own pages, the page is hers
      const fromTheApp = await request.get('/today', {
        headers: {
          cookie: everyCookie,
          'sec-fetch-site': 'same-origin',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'document',
        },
      })
      expect(fromTheApp.status()).toBe(200)
      expect(await fromTheApp.text()).toContain('Briefing for Links Admin')

      // WHEN: a link on another site opens the page in her browser: a
      // top-level navigation the browser marks cross-site, which carries her
      // session cookie (SameSite=Lax) and not the strict session mark
      const fromAnotherSite = await request.get('/today', {
        headers: { cookie: sessionOnly, ...CROSS_SITE_NAVIGATION },
      })

      // THEN: the page answers with her own record, as it does from the app
      expect(fromAnotherSite.status()).toBe(200)
      const html = await fromAnotherSite.text()
      expect(html).toContain('Briefing for Links Admin')
      expect(html).not.toContain('$record.title')

      // AND: a browser that sent the mark too is answered the same
      const withTheMark = await request.get('/today', {
        headers: { cookie: everyCookie, ...CROSS_SITE_NAVIGATION },
      })
      expect(withTheMark.status()).toBe(200)
      expect(await withTheMark.text()).toContain('Briefing for Links Admin')

      // AND: the page's answer is hers alone, never one a shared cache may keep
      expect(fromAnotherSite.headers()['cache-control'] ?? '').toContain('private')

      // AND: the webhook itself, called by that other site with her cookie, is
      // still refused before any run starts
      const runsBefore = await countRunsByName(executeQuery, 'today-read')
      const webhookFromAnotherSite = await request.get(
        '/api/automations/today-read/webhook?want=today',
        { headers: { cookie: everyCookie, 'sec-fetch-site': 'cross-site' } }
      )
      // 403 OK: a cross-site request refusal, the status every other route answers it with
      expect(webhookFromAnotherSite.status()).toBe(403)
      expect(await countRunsByName(executeQuery, 'today-read')).toBe(runsBefore)

      // AND: a visitor with no session is still sent to the sign-in page
      const anonymous = await request.get('/today', {
        headers: { ...CROSS_SITE_NAVIGATION },
        maxRedirects: 0,
      })
      expect(anonymous.status()).toBe(302)
      expect(anonymous.headers()['location']).toBe('/login?redirect=%2Ftoday')
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-034: on a public deployment, a cross-site request for a page bound to a session webhook that is not a top-level navigation never runs the page’s read: it answers the page’s 404 and starts no run',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: the same public briefing desk, and the admin signed in
      await startServerWithSchema(briefingDeskApp, {
        adminBootstrap: ADMIN,
        env: { BASE_URL: BRIEFING_ORIGIN },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const everyCookie = await cookieHeaderOf(page)
      // The request fixture shares the page's cookie jar: emptied, so each
      // request below carries exactly the cookies its own header names
      await page.context().clearCookies()

      // Control: opened from the app's own pages, the page reads its record,
      // and that read is a run of the webhook
      const fromTheApp = await request.get('/today', {
        headers: {
          cookie: everyCookie,
          'sec-fetch-site': 'same-origin',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'document',
        },
      })
      expect(fromTheApp.status()).toBe(200)
      expect(await fromTheApp.text()).toContain('Briefing for Links Admin')
      const runsAfterControl = await countRunsByName(executeQuery, 'today-read')
      expect(runsAfterControl).toBeGreaterThan(0)

      // WHEN: another site's script fetches the page with her cookie, and
      // another site embeds it in a frame
      const fetchedByAnotherSite = await request.get('/today', {
        headers: {
          cookie: everyCookie,
          origin: 'https://ledger-tricks.example',
          'sec-fetch-site': 'cross-site',
          'sec-fetch-mode': 'cors',
          'sec-fetch-dest': 'empty',
        },
      })
      const framedByAnotherSite = await request.get('/today', {
        headers: {
          cookie: everyCookie,
          'sec-fetch-site': 'cross-site',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'iframe',
        },
      })

      // THEN: neither is drawn with her record, and no run started for them
      for (const answer of [fetchedByAnotherSite, framedByAnotherSite]) {
        expect(answer.status()).toBe(404)
        expect(await answer.text()).not.toContain('Briefing for Links Admin')
      }
      expect(await countRunsByName(executeQuery, 'today-read')).toBe(runsAfterControl)
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-035: on a public deployment, a cross-site navigation to a page bound to a session webhook that the browser marks as a speculative load (a prefetch or a prerender) never runs the page’s read: it answers the page’s 404 and starts no run, while the same load from the app’s own pages is served',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: the same public briefing desk, and the admin signed in
      await startServerWithSchema(briefingDeskApp, {
        adminBootstrap: ADMIN,
        env: { BASE_URL: BRIEFING_ORIGIN },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const sessionOnly = await cookieHeaderOf(page, { withoutMark: true })
      const everyCookie = await cookieHeaderOf(page)
      // The request fixture shares the page's cookie jar: emptied, so each
      // request below carries exactly the cookies its own header names
      await page.context().clearCookies()

      // Control: a link on another site that she follows opens the page with
      // her record, and that read is a run of the webhook
      const followed = await request.get('/today', {
        headers: { cookie: sessionOnly, ...CROSS_SITE_NAVIGATION },
      })
      expect(followed.status()).toBe(200)
      expect(await followed.text()).toContain('Briefing for Links Admin')

      // AND control: the app's own pages may load the page ahead of a click,
      // and that load is served with her record
      const loadedAheadByTheApp = await request.get('/today', {
        headers: {
          cookie: everyCookie,
          'sec-fetch-site': 'same-origin',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'document',
          'sec-purpose': 'prefetch;prerender',
        },
      })
      expect(loadedAheadByTheApp.status()).toBe(200)
      expect(await loadedAheadByTheApp.text()).toContain('Briefing for Links Admin')
      const runsAfterControls = await countRunsByName(executeQuery, 'today-read')

      // WHEN: another site has her browser load the page ahead of any click
      // (a document navigation no click started, so without `sec-fetch-user`),
      // in each of the forms a browser marks such a load with
      const speculativeMarks: ReadonlyArray<Record<string, string>> = [
        { 'sec-purpose': 'prefetch' },
        { 'sec-purpose': 'prefetch;prerender' },
        { purpose: 'prefetch' },
      ]
      const loadedAheadByAnotherSite = await Promise.all(
        speculativeMarks.map((mark) =>
          request.get('/today', {
            headers: {
              cookie: sessionOnly,
              'sec-fetch-site': 'cross-site',
              'sec-fetch-mode': 'navigate',
              'sec-fetch-dest': 'document',
              ...mark,
            },
          })
        )
      )

      // THEN: none is drawn with her record, and no run started for them: the
      // page is read as hers once she follows the link herself
      for (const answer of loadedAheadByAnotherSite) {
        expect(answer.status()).toBe(404)
        expect(await answer.text()).not.toContain('Briefing for Links Admin')
      }
      expect(await countRunsByName(executeQuery, 'today-read')).toBe(runsAfterControls)
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-REGRESSION: a deep-dive is named by its record, 404s without one, and shows it to nobody else',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, signIn, executeQuery }) => {
      await startServerWithSchema(linkApp, { adminBootstrap: ADMIN })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-003: an anonymous visitor gets 404', async () => {
        const response = await page.goto('/links/spring-promo')
        expect(response?.status()).toBe(404)
        expect(await page.content()).not.toContain('Spring promo')
      })

      await signIn({ email: ADMIN.email, password: ADMIN.password })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-001: the admin gets the record in the first response', async () => {
        const html = await (await page.request.get('/links/spring-promo')).text()
        expect(html).toContain('Spring promo')
        expect(html).not.toContain('$record.title')
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-002: an unknown slug 404s', async () => {
        const response = await page.goto('/links/no-such-link')
        expect(response?.status()).toBe(404)
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-004: no duplicate client read', async () => {
        const detailReads: string[] = []
        page.on('request', (request) => {
          if (request.url().includes('/api/admin/links/spring-promo')) {
            detailReads.push(request.url())
          }
        })
        await page.goto('/links/spring-promo')
        await expect(page.getByRole('heading', { name: 'Spring promo' })).toBeVisible()
        await page.waitForLoadState('load')
        await expect(page.locator('[data-island="page-record-system"]')).toHaveCount(0)
        expect(detailReads).toHaveLength(0)
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-005: the bound render is private, the unbound anonymous one is not', async () => {
        await page.goto('/about')
        const { origin } = new URL(page.url())

        const bound = await page.request.get('/links/spring-promo')
        expect(bound.headers()['cache-control']).toContain('private')

        const anonymous = await page.context().browser()?.newContext()
        const about = await anonymous?.request.get(`${origin}/about`)
        expect(about?.headers()['cache-control']).toContain('public')
        await anonymous?.close()
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-006: the record resolves behind a reverse proxy, where the public Host does not reach the listener', async () => {
        // Reboot: a declared proxy, which no step above may run behind. Such a
        // server answers any host, so with no BASE_URL it keeps every page out of
        // shared caches, and -005 could not tell the bound render from the other.
        await startServerWithSchema(linkApp, { adminBootstrap: ADMIN, env: DECLARED_PROXY })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/about')
        const { origin } = new URL(page.url())

        const direct = await getBehindProxy(page, origin, '/api/admin/links/spring-promo')
        expect(direct.status).toBe(200)
        expect(direct.body).toContain('Spring promo')

        const proxied = await getBehindProxy(page, origin, '/links/spring-promo')
        expect(proxied.status).toBe(200)
        expect(proxied.body).toContain('Spring promo')
        expect(proxied.body).toContain('https://example.com/pricing')
        expect(proxied.body).not.toContain('$record.title')
      })

      {
        await test.step('APP-PAGES-SYSTEM-RECORD-SSR-REGRESSION-2: a trip page draws its legs and stops on the server, and prints JSON only where a lone-token code node asks — APP-PAGES-SYSTEM-RECORD-SSR-010: a repeat inside a row template stays refused', async () => {
          const refusal = await bootRefusal(
            startServerWithSchema,
            boundTripPage([
              {
                type: 'container',
                dataSource: { table: 'trips' },
                children: [
                  {
                    type: 'container',
                    repeat: { record: 'legs' },
                    children: [{ type: 'text', element: 'h2', content: '$record.from' }],
                  },
                ],
              },
            ])
          )
          expect(refusal).toMatch(/row template/i)
        })

        await startServerWithSchema(tripPageApp, { freshDatabase: true })
        const id = await seedTrip(page, TRIP)

        await test.step('APP-PAGES-SYSTEM-RECORD-SSR-007: one DB-bound level, in the first response', async () => {
          const html = await (await page.request.get(`/trips/${id}`)).text()
          expect(html).toContain('Lyon → Turin')
          expect(html).toContain('Turin → Milan')
          expect(html).not.toContain('$record.')
        })

        await test.step('APP-PAGES-SYSTEM-RECORD-SSR-008: two named levels under a system-bound page', async () => {
          const html = await (await page.request.get(`/trips/${id}/itinerary`)).text()
          expect(html).toContain('Chambéry (12 min)')
          expect(html).not.toContain('$leg.')
          expect(html).not.toContain('$stop.')
        })

        await test.step('APP-PAGES-SYSTEM-RECORD-SSR-009: JSON for a lone-token code node, the literal token everywhere else', async () => {
          await page.goto(`/trips/${id}/fare`)
          expect(await codeText(page, 'fare-json')).toBe('{\n  "carrier": "SNCF",\n  "seats": 2\n}')
          expect(await codeText(page, 'remark-code')).toBe('<b>window seat</b>')
          expect(await codeText(page, 'fare-mixed')).toBe('Fare: $record.fare')
          await expect(page.getByTestId('fare-text')).toHaveText('$record.fare')
        })
      }

      {
        const { id } =
          await test.step('APP-PAGES-SYSTEM-RECORD-SSR-REGRESSION-3: a page that documents record tokens prints them as written where they are escaped', async () => {
            await startServerWithSchema(escapeApp, { freshDatabase: true })
            const id = await seedTrip(page, TRIP)

            return { id }
          })

        await test.step('APP-PAGES-SYSTEM-RECORD-SSR-011: an escaped token prints as written, on both bindings', async () => {
          await page.goto(`/trips/${id}/docs`)
          expect(await codeText(page, 'card-snippet')).toBe(CARD_SNIPPET)
          await expect(page.getByTestId('token-help')).toHaveText(
            'Write $record.traveller to print the traveller: Ada Martin'
          )
          await page.goto(`/trips/${id}/docs-system`)
          expect(await codeText(page, 'card-snippet')).toBe(CARD_SNIPPET)
        })
      }

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-REGRESSION-4 + APP-PAGES-SYSTEM-RECORD-SSR-012: an automation-written json array repeats on the bound page', async () => {
        await startServerWithSchema(monitorPageApp, { freshDatabase: true })
        const monitor = await seedMonitor(page, { name: 'shop.example.com', recent: [] })
        const run = await request.post('/api/automations/record-checks/webhook', {
          data: { name: 'shop.example.com', recent: RECENT_CHECKS },
        })
        expect(run.status(), await run.text()).toBe(200)
        await page.goto(`/monitors/${monitor}`)
        await expect(
          page.getByRole('region', { name: 'Recent checks' }).getByRole('paragraph')
        ).toHaveText(['14:01 up', '14:02 down', '14:03 up'])
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-021: a json column holding no list draws no copy and no token', async () => {
        await expectNoCopiesWithoutAList(page)
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-013: a copy resolves its item title and description, link href and image src and alt', async () => {
        await startServerWithSchema(runPageApp, { freshDatabase: true })
        const run = await seedRun(page, { title: 'Weekly digest', steps: RUN_STEPS })
        const html = await (await page.request.get(`/runs/${run}`)).text()
        expect(html).toContain('Weekly digest')
        expect(html).not.toContain('$step.')
        await page.goto(`/runs/${run}`)
        const steps = page.getByRole('region', { name: 'Steps' })
        await expect(steps.locator('[data-slot="item-title"]')).toHaveText(['Fetch', 'Send'])
        await expect(steps.locator('[data-slot="item-description"]')).toHaveText([
          'ok <b>x</b> — Weekly digest',
          'done — Weekly digest',
        ])
        await expect(steps.locator('b')).toHaveCount(0)
        const links = steps.getByRole('link', { name: 'Open' })
        await expect(links.nth(0)).toHaveAttribute('href', '/runs/1')
        await expect(links.nth(1)).toHaveAttribute('href', '/runs/2')
        await expect(steps.getByRole('img', { name: 'Fetch' })).toHaveAttribute('src', '/a.png')
        await expect(steps.getByRole('img', { name: 'Send' })).toHaveAttribute('src', '/b.png')
      })

      await startServerWithSchema(orderPageApp, { freshDatabase: true })
      const order = await seedOrder(page, ORDER)

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-014: a dotted token reads a nested object, and a scalar head, a missing key and an object keep their reading', async () => {
        await page.goto(`/orders/${order}`)
        await expect(page.getByTestId('ship-to')).toHaveText('Ships to Lyon (69002)')
        await expect(page.getByTestId('region')).toHaveText('Region: Lyon')
        await expect(page.getByTestId('floor')).toHaveText('Floor: []')
        await expect(page.getByTestId('invoice-file')).toHaveText('Invoice: INV-204.pdf')
        await expect(page.getByTestId('geo-text')).toHaveText('$record.address.geo')
        expect(await codeText(page, 'geo-json')).toBe('{\n  "lat": 45.76,\n  "lng": 4.83\n}')
        await expect(page.getByTestId('map-link')).toHaveAttribute(
          'href',
          'https://maps.example/lyon-69002'
        )
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-015: inside a repeat a dotted token reads the element’s nested object', async () => {
        const parcels = page.getByRole('region', { name: 'Parcels' })
        await expect(parcels.getByRole('heading', { level: 2 })).toHaveText([
          'Box A via Colissimo',
          'Box B via Chronopost',
        ])
        await expect(parcels.getByRole('paragraph')).toHaveText([
          'Tracking: [https://track.example/CA1] for Lyon',
          'Tracking: [] for Lyon',
        ])
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-016: a description list inside a repeat reads the element, a formatted lone token as a duration', async () => {
        await startServerWithSchema(stepFactsApp, { freshDatabase: true })
        const run = await seedRun(page, { title: 'Weekly digest', steps: TIMED_STEPS })
        await page.goto(`/runs/${run}`)
        const steps = page.getByRole('region', { name: 'Steps' })
        await expect(steps.locator('dd')).toContainText([
          'Fetch orders',
          '180 ms',
          '180 ms',
          'Kept with Weekly digest',
          'Send digest',
          '2 min 18 s',
          '138000 ms',
          'Kept with Weekly digest',
        ])
        await expect(steps.getByRole('link', { name: 'View log' })).toHaveCount(2)
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-017: visibility.item draws a component only in the copies whose element satisfies it', async () => {
        await startServerWithSchema(gatedStepsApp, { freshDatabase: true })
        const run = await seedRun(page, { title: 'Nightly export', steps: GATED_STEPS })
        const html = await (await page.request.get(`/runs/${run}`)).text()
        expect(occurrences(html, 'Needs attention')).toBe(1)
        await page.goto(`/runs/${run}`)
        const steps = page.getByRole('region', { name: 'Steps' })
        expect(
          await steps
            .locator('details')
            .evaluateAll((all) => all.map((el) => el.hasAttribute('open')))
        ).toEqual([false, true, false])
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-018: visibility.item is refused outside a repeat, and boots under one on a bound page', async () => {
        const noRepeat = await bootRefusal(
          (app: AppEncoded) => startServerWithSchema(app, { freshDatabase: true }),
          boundTripPage([
            {
              type: 'text',
              content: '$record.name',
              visibility: { item: { field: 'from', eq: 'Lyon' } },
            },
          ])
        )
        expect(noRepeat).toMatch(/visibility\.item/)
        const underRepeat = await bootRefusal(
          (app: AppEncoded) => startServerWithSchema(app, { freshDatabase: true }),
          boundTripPage([gatedLegRail({ item: { field: 'from', eq: 'Lyon' } })])
        )
        expect(underRepeat).toBe('')
      })

      await startServerWithSchema(tripCollectionApp, { freshDatabase: true })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-024 (PostgreSQL): a repeat on a collection page draws one copy per element of the page record, on the server', async () => {
        await expectTripsRepeatOnTheServer(page)
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-025: a single-mode container iterates its own record, on a page bound to none and on a page bound to another record', async () => {
        await page.goto('/featured')
        expect(await legsIn(page, 'Featured trip')).toEqual([
          'Paris → Milan',
          'Milan → Como',
          'Como → Paris',
        ])
        await expect(page.getByText('Booked by Noor Haddad')).toHaveCount(3)
        await page.goto('/journeys/alps-crossing')
        await expect(
          page.getByRole('region', { name: 'Featured trip' }).getByText('Booked by Ada Martin')
        ).toHaveCount(0)
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-027: visibility.item gates a copy on the server on a collection page and under a single-mode container', async () => {
        const html = await (await page.request.get('/journeys/alps-crossing')).text()
        expect(html).toContain('Lyon → Turin')
        expect(occurrences(html, 'Last leg home')).toBe(1)
        const weekend = await (await page.request.get('/journeys/milan-weekend')).text()
        expect(weekend).toContain('Paris → Milan')
        expect(occurrences(weekend, 'Last leg home')).toBe(2)
      })

      const boot = (app: AppEncoded) => startServerWithSchema(app, { freshDatabase: true })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-026: a repeat inside a row template stays refused on a collection page and under a single-mode container, and boots directly in either', async () => {
        const singleTrip = {
          table: 'trips',
          mode: 'single',
          filter: [{ field: 'slug', operator: 'eq', value: 'alps-crossing' }],
        }
        const rows = { type: 'container', dataSource: { table: 'trips' } }
        expect(
          await bootRefusal(boot, collectionPage([{ ...rows, children: [repeatOfLegs] }]))
        ).toMatch(/inside a row template/i)
        expect(
          await bootRefusal(
            boot,
            unboundPage([{ ...rows, children: [{ ...repeatOfLegs, dataSource: singleTrip }] }])
          )
        ).toMatch(/inside a row template/i)
        expect(await bootRefusal(boot, collectionPage([repeatOfLegs]))).toBe('')
        expect(
          await bootRefusal(boot, unboundPage([{ ...repeatOfLegs, dataSource: singleTrip }]))
        ).toBe('')
      })

      await startServerWithSchema(runBoardApp, { adminBootstrap: RUN_ADMIN, freshDatabase: true })
      await signIn({ email: RUN_ADMIN.email, password: RUN_ADMIN.password })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-019: a run page prints the operator word under status and the engine value under status.raw', async () => {
        const run = await settledRunId(page, 'stock-check', 'completed')
        await page.goto(`/runs/${run}`)
        await expect(page.getByTestId('run-status')).toHaveText('Success')
        await expect(page.getByTestId('run-status-raw')).toHaveText('completed')
        await expect(page.getByTestId('badge-completed')).toHaveText('Completed')
        await expect(page.getByTestId('badge-failed')).toHaveCount(0)
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-020: a failed run titles its failed step by number, and opens that step’s details alone', async () => {
        const run = await settledRunId(page, 'nightly-export', 'failed')
        await page.goto(`/runs/${run}`)
        await expect(page.getByTestId('failed-step')).toHaveText(
          'Step 2 failed · Upload to accounting'
        )
        const steps = page.getByRole('region', { name: 'Steps' })
        expect(
          await steps
            .locator('details')
            .evaluateAll((all) => all.map((el) => el.hasAttribute('open')))
        ).toEqual([false, true, false])
      })

      // The PostgreSQL half of -023 reads here, before the walk turns to SQLite.
      const bookOnPostgres =
        await test.step('APP-PAGES-SYSTEM-RECORD-SSR-023 (PostgreSQL): a multi-select and an array column print as a list on the bound page', async () => {
          await startServerWithSchema(bookPageApp, { freshDatabase: true })
          const lists = await readBookLists(page)
          expect(lists).toEqual({
            genres: 'Fiction and Classic',
            keywords: 'Sicily, Risorgimento, nobility',
            json: '[\n  "Sicily",\n  "Risorgimento",\n  "nobility"\n]',
          })
          return lists
        })

      // Last: the SQLite engine is a spawned server, so it ends the walk.
      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-022: on SQLite, a json array repeats on a page bound to one record and prints as indented JSON', async () => {
        await startServerWithSchema(tripPageApp, { mode: 'spawn', databaseEngine: 'sqlite' })
        const id = await seedTrip(page, TRIP)
        const html = await (await page.request.get(`/trips/${id}`)).text()
        expect(html).toContain('Lyon → Turin')
        expect(html).toContain('Turin → Milan')
        expect(html).not.toContain('$record.')
        await page.goto(`/trips/${id}/fare`)
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alps crossing')
        expect(await codeText(page, 'fare-json')).toBe('{\n  "carrier": "SNCF",\n  "seats": 2\n}')
        await expect(
          page.getByRole('region', { name: 'Legs' }).getByRole('heading', { level: 2 })
        ).toHaveText(['Lyon → Turin', 'Turin → Milan'])
        const empty = await seedTrip(page, { ...TRIP, name: 'Cancelled trip', legs: [] })
        const emptyHtml = await (await page.request.get(`/trips/${empty}`)).text()
        expect(emptyHtml).toContain('Cancelled trip')
        expect(emptyHtml).not.toContain('$record.from')
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-030: a refused, a missing and an empty record answer the same 404', async () => {
        // Another app, for a visitor: a fresh database, and no session cookie
        await startServerWithSchema(dailyDeskApp, { freshDatabase: true })
        await page.context().clearCookies()
        await expectNotFoundAlike(page, ['/board', '/missing', '/empty'])
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-028: a record read answering a server error is a 503 page with Retry', async () => {
        await expectReadFailurePage(page, await page.goto('/broken'), '/broken', 'Broken day')
        expect((await page.goto('/today'))?.status()).toBe(200)
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Monday briefing')
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-031: the content-only answer is a 503 too, and a link to it draws the full page', async () => {
        expect((await page.request.get('/broken?_partial=1')).status()).toBe(503)
        await page.goto('/today')
        await page.getByRole('link', { name: 'Broken day' }).click()
        await expect(page).toHaveURL(/\/broken$/)
        await expect(page.getByRole('alert').getByRole('link', { name: 'Retry' })).toBeVisible()
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-032: a section whose own read fails says so alone, the page answering 200', async () => {
        await expectSectionFailureOnly(page)
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-029: a record read past its deadline is the same 503 page', async () => {
        test.setTimeout(test.info().timeout + 30_000)
        const response = await page.goto('/slow', { timeout: 30_000 })
        await expectReadFailurePage(page, response, '/slow', 'Slow day')
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-023: on SQLite, a multi-select and an array column print on the bound page as they do on PostgreSQL', async () => {
        await startServerWithSchema(bookPageApp, {
          mode: 'spawn',
          databaseEngine: 'sqlite',
          freshDatabase: true,
        })
        expect(await readBookLists(page)).toEqual(bookOnPostgres)
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-024 (SQLite): a collection page and a single-mode container draw their copies on SQLite as on PostgreSQL', async () => {
        await startServerWithSchema(tripCollectionApp, {
          mode: 'spawn',
          databaseEngine: 'sqlite',
          freshDatabase: true,
        })
        await expectTripsRepeatOnTheServer(page)
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-033: on a public deployment, a signed-in admin who follows a link on another site to a page bound to a session webhook gets her own record, while the webhook stays closed to that site', async () => {
        await startServerWithSchema(briefingDeskApp, {
          adminBootstrap: ADMIN,
          env: { BASE_URL: BRIEFING_ORIGIN },
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const sessionOnly = await cookieHeaderOf(page, { withoutMark: true })
        const everyCookie = await cookieHeaderOf(page)
        await page.context().clearCookies()
        const fromAnotherSite = await request.get('/today', {
          headers: { cookie: sessionOnly, ...CROSS_SITE_NAVIGATION },
        })
        expect(fromAnotherSite.status()).toBe(200)
        const html = await fromAnotherSite.text()
        expect(html).toContain('Briefing for Links Admin')
        expect(html).not.toContain('$record.title')
        expect(fromAnotherSite.headers()['cache-control'] ?? '').toContain('private')
        const withTheMark = await request.get('/today', {
          headers: { cookie: everyCookie, ...CROSS_SITE_NAVIGATION },
        })
        expect(withTheMark.status()).toBe(200)
        expect(await withTheMark.text()).toContain('Briefing for Links Admin')
        const runsBefore = await countRunsByName(executeQuery, 'today-read')
        const webhookFromAnotherSite = await request.get(
          '/api/automations/today-read/webhook?want=today',
          { headers: { cookie: everyCookie, 'sec-fetch-site': 'cross-site' } }
        )
        // 403 OK: a cross-site request refusal, the status every other route answers it with
        expect(webhookFromAnotherSite.status()).toBe(403)
        expect(await countRunsByName(executeQuery, 'today-read')).toBe(runsBefore)
        const anonymous = await request.get('/today', {
          headers: { ...CROSS_SITE_NAVIGATION },
          maxRedirects: 0,
        })
        expect(anonymous.status()).toBe(302)
        expect(anonymous.headers()['location']).toBe('/login?redirect=%2Ftoday')
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-034: on a public deployment, a cross-site fetch or frame of a page bound to a session webhook answers 404 and starts no run', async () => {
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const everyCookie = await cookieHeaderOf(page)
        await page.context().clearCookies()
        const fromTheApp = await request.get('/today', {
          headers: {
            cookie: everyCookie,
            'sec-fetch-site': 'same-origin',
            'sec-fetch-mode': 'navigate',
            'sec-fetch-dest': 'document',
          },
        })
        expect(fromTheApp.status()).toBe(200)
        expect(await fromTheApp.text()).toContain('Briefing for Links Admin')
        const runsAfterControl = await countRunsByName(executeQuery, 'today-read')
        expect(runsAfterControl).toBeGreaterThan(0)
        const fetchedByAnotherSite = await request.get('/today', {
          headers: {
            cookie: everyCookie,
            origin: 'https://ledger-tricks.example',
            'sec-fetch-site': 'cross-site',
            'sec-fetch-mode': 'cors',
            'sec-fetch-dest': 'empty',
          },
        })
        const framedByAnotherSite = await request.get('/today', {
          headers: {
            cookie: everyCookie,
            'sec-fetch-site': 'cross-site',
            'sec-fetch-mode': 'navigate',
            'sec-fetch-dest': 'iframe',
          },
        })
        for (const answer of [fetchedByAnotherSite, framedByAnotherSite]) {
          expect(answer.status()).toBe(404)
          expect(await answer.text()).not.toContain('Briefing for Links Admin')
        }
        expect(await countRunsByName(executeQuery, 'today-read')).toBe(runsAfterControl)
      })

      await test.step('APP-PAGES-SYSTEM-RECORD-SSR-035: on a public deployment, a speculative load another site starts of a page bound to a session webhook answers 404 and starts no run, while the same load from the app is served', async () => {
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const sessionOnly = await cookieHeaderOf(page, { withoutMark: true })
        const everyCookie = await cookieHeaderOf(page)
        await page.context().clearCookies()
        const followed = await request.get('/today', {
          headers: { cookie: sessionOnly, ...CROSS_SITE_NAVIGATION },
        })
        expect(followed.status()).toBe(200)
        expect(await followed.text()).toContain('Briefing for Links Admin')
        const loadedAheadByTheApp = await request.get('/today', {
          headers: {
            cookie: everyCookie,
            'sec-fetch-site': 'same-origin',
            'sec-fetch-mode': 'navigate',
            'sec-fetch-dest': 'document',
            'sec-purpose': 'prefetch;prerender',
          },
        })
        expect(loadedAheadByTheApp.status()).toBe(200)
        expect(await loadedAheadByTheApp.text()).toContain('Briefing for Links Admin')
        const runsAfterControls = await countRunsByName(executeQuery, 'today-read')
        const speculativeMarks: ReadonlyArray<Record<string, string>> = [
          { 'sec-purpose': 'prefetch' },
          { 'sec-purpose': 'prefetch;prerender' },
          { purpose: 'prefetch' },
        ]
        const loadedAheadByAnotherSite = await Promise.all(
          speculativeMarks.map((mark) =>
            request.get('/today', {
              headers: {
                cookie: sessionOnly,
                'sec-fetch-site': 'cross-site',
                'sec-fetch-mode': 'navigate',
                'sec-fetch-dest': 'document',
                ...mark,
              },
            })
          )
        )
        for (const answer of loadedAheadByAnotherSite) {
          expect(answer.status()).toBe(404)
          expect(await answer.text()).not.toContain('Briefing for Links Admin')
        }
        expect(await countRunsByName(executeQuery, 'today-read')).toBe(runsAfterControls)
      })
    }
  )
})

// ============================================================================
// `repeat` ON A PAGE BOUND TO ONE RECORD, and the lone-token JSON `code` rule.
//
// A page bound by `{ table, mode: 'single' }` or `{ system }` has its record on the SERVER before
// the first byte is sent, and that record often carries arrays. `container.repeat`
// (US-PAGES-OVERLAYS-009) is accepted there as it is in a record-bound drawer's slot, and the
// expansion runs in the binding pass — the copies are in the first response like every other
// `$record.` value on the page.
//
// THE FIXTURE is a generic itinerary: a trip with two legs, the first carrying
// two stops and the second none, plus two values that are NOT scalars — a
// `fare` object and a `remark` string holding markup. `from` / `to` / `city`
// live only on the elements and `traveller` only on the trip, so a copy
// resolved against the wrong scope prints nothing where the right one prints a
// name.
//
// THE JSON RULE (-009) is the one place an object prints: a `code` node whose WHOLE content is
// exactly one scoped token. Everywhere else the literal token stands — which -009 asserts in the
// same breath, because a build that JSON-printed every object token would pass the positive half
// alone.
//
// Records are seeded through the records API on an app with no auth, so none
// of these specs needs a session; the `{ system }` arm (-008) reads the same
// API as its endpoint, under the `fields` envelope key.
// ============================================================================

const TRIP = {
  name: 'Alps crossing',
  traveller: 'Ada Martin',
  legs: [
    {
      from: 'Lyon',
      to: 'Turin',
      stops: [
        { city: 'Chambéry', minutes: 12 },
        { city: 'Modane', minutes: 25 },
      ],
    },
    { from: 'Turin', to: 'Milan', stops: [] },
  ],
  fare: { carrier: 'SNCF', seats: 2 },
  remark: '<b>window seat</b>',
}

/** The trip's legs, each drawing its own stops: two named levels. */
const namedLegRail = {
  type: 'container',
  element: 'section',
  props: { 'aria-label': 'Legs' },
  repeat: { record: 'legs', as: 'leg' },
  children: [
    {
      type: 'container',
      element: 'article',
      children: [
        { type: 'text', element: 'h2', content: '$leg.from → $leg.to' },
        { type: 'text', element: 'p', content: 'Traveller: $record.traveller' },
        {
          type: 'container',
          element: 'div',
          repeat: { record: 'stops', as: 'stop' },
          children: [
            { type: 'text', element: 'h3', content: '$stop.city ($stop.minutes min)' },
            { type: 'text', element: 'p', content: 'Leg from $leg.from' },
          ],
        },
      ],
    },
  ],
} as const

const tripTable = {
  name: 'trips',
  fields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'traveller', type: 'single-line-text' },
    { name: 'legs', type: 'json' },
    { name: 'fare', type: 'json' },
    { name: 'remark', type: 'single-line-text' },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
} as const

/** Pages bound to one trip, each exercising one position. No auth: the records API is open. */
const tripPageApp = {
  name: 'page-record-repeat-app',
  tables: [tripTable],
  pages: [
    {
      // DB arm, one UNNAMED level, in the page position
      id: 'trip',
      name: 'trip',
      path: '/trips/:id',
      meta: { lang: 'en-US', title: 'Trip', description: 'One trip' },
      dataSource: { table: 'trips', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.name' },
        {
          type: 'container',
          element: 'section',
          props: { 'aria-label': 'Legs' },
          repeat: { record: 'legs' },
          children: [{ type: 'text', element: 'h2', content: '$record.from → $record.to' }],
        },
      ],
    },
    {
      // `{ system }` arm, two NAMED levels, read through the records API
      id: 'trip-itinerary',
      name: 'trip-itinerary',
      path: '/trips/:id/itinerary',
      meta: { lang: 'en-US', title: 'Itinerary', description: 'One trip, leg by leg' },
      dataSource: {
        system: { endpoint: '/api/tables/trips/records/:id', param: 'id', recordKey: 'fields' },
      },
      components: [{ type: 'text', element: 'h1', content: '$record.name' }, namedLegRail],
    },
    {
      // The lone-token JSON rule, and every place it must NOT apply
      id: 'trip-fare',
      name: 'trip-fare',
      path: '/trips/:id/fare',
      meta: { lang: 'en-US', title: 'Fare', description: 'One trip, its fare' },
      dataSource: { table: 'trips', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.name' },
        { type: 'code', props: { 'data-testid': 'fare-json' }, content: '$record.fare' },
        { type: 'code', props: { 'data-testid': 'remark-code' }, content: '$record.remark' },
        { type: 'code', props: { 'data-testid': 'fare-mixed' }, content: 'Fare: $record.fare' },
        { type: 'text', props: { 'data-testid': 'fare-text' }, content: '$record.fare' },
        {
          type: 'container',
          element: 'section',
          props: { 'aria-label': 'Legs' },
          repeat: { record: 'legs', as: 'leg' },
          children: [
            { type: 'text', element: 'h2', content: '$leg.from → $leg.to' },
            { type: 'code', props: { 'data-testid': 'leg-stops-json' }, content: '$leg.stops' },
          ],
        },
      ],
    },
  ],
} as const

/** Create one trip through the records API; returns its id. */
async function seedTrip(page: Page, data: Record<string, unknown>): Promise<string> {
  const created = await page.request.post('/api/tables/trips/records', { data })
  expect(created.status(), await created.text()).toBe(201)
  const body = (await created.json()) as { id?: string | number }
  expect(body.id).toBeDefined()
  return String(body.id)
}

/** The exact text inside a `code` block's `<code>` — whitespace included. */
async function codeText(page: Page, testId: string): Promise<string | null> {
  return page
    .getByTestId(testId)
    .locator('code')
    .first()
    .evaluate((el) => el.textContent)
}

/** Boot a config and return the reason it was refused — `''` when it booted. */
async function bootRefusal(
  start: (app: AppEncoded) => Promise<unknown>,
  app: unknown
): Promise<string> {
  try {
    await start(app as AppEncoded)
    return ''
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

/** A page bound to one trip whose `components` vary — the refusal cases. */
const boundTripPage = (components: readonly unknown[]): unknown => ({
  name: 'page-record-repeat-refusal-app',
  tables: [tripTable],
  pages: [
    {
      id: 'trip',
      name: 'trip',
      path: '/trips/:id',
      meta: { lang: 'en-US', title: 'Trip', description: 'One trip' },
      dataSource: { table: 'trips', mode: 'single', param: 'id' },
      components,
    },
  ],
})

const CARD_SNIPPET = 'galleryCard:\n  coverImage: $record.photo\n  title: Alps crossing'

const escapeApp = {
  name: 'page-record-escape-app',
  tables: [tripTable],
  pages: [
    {
      // DB arm
      id: 'trip-docs',
      name: 'trip-docs',
      path: '/trips/:id/docs',
      meta: { lang: 'en-US', title: 'Trip card', description: 'How a trip card is written' },
      dataSource: { table: 'trips', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.name' },
        {
          type: 'code',
          props: { 'data-testid': 'card-snippet', language: 'yaml' },
          content: 'galleryCard:\n  coverImage: \\$record.photo\n  title: $record.name',
        },
        {
          type: 'text',
          element: 'p',
          props: { 'data-testid': 'token-help' },
          content: 'Write \\$record.traveller to print the traveller: $record.traveller',
        },
        {
          type: 'container',
          element: 'section',
          props: { 'aria-label': 'Legs' },
          repeat: { record: 'legs', as: 'leg' },
          children: [
            {
              type: 'text',
              element: 'h2',
              content: '\\$leg.from is $leg.from',
            },
          ],
        },
      ],
    },
    {
      // `{ system }` arm — the console's type pages are bound this way
      id: 'trip-docs-system',
      name: 'trip-docs-system',
      path: '/trips/:id/docs-system',
      meta: { lang: 'en-US', title: 'Trip card', description: 'How a trip card is written' },
      dataSource: {
        system: { endpoint: '/api/tables/trips/records/:id', param: 'id', recordKey: 'fields' },
      },
      components: [
        { type: 'text', element: 'h1', content: '$record.name' },
        {
          type: 'code',
          props: { 'data-testid': 'card-snippet', language: 'yaml' },
          content: 'galleryCard:\n  coverImage: \\$record.photo\n  title: $record.name',
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-PAGE-SYSTEM-RECORD-SSR: repeat on a page bound to one record', () => {
  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-007: a repeat under a page bound to one DB record is expanded in the first response',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page bound by `{ table, mode: 'single' }`, whose one repeat
      // draws a heading per leg — and a second trip whose `legs` is empty
      await startServerWithSchema(tripPageApp)
      const id = await seedTrip(page, TRIP)
      const empty = await seedTrip(page, { ...TRIP, name: 'Cancelled trip', legs: [] })

      // WHEN: the document is read exactly as the server sent it
      const html = await (await page.request.get(`/trips/${id}`)).text()

      // THEN: one copy per leg is in the HTML, each read from ITS element, and
      // no token is left for a browser to resolve — the repeat ran on the
      // server, in the binding pass, like every other `$record.` on the page
      expect(html).toContain('Alps crossing')
      expect(html).toContain('Lyon → Turin')
      expect(html).toContain('Turin → Milan')
      expect(html).not.toContain('$record.')

      // AND: the rendered page agrees — two headings, one region
      await page.goto(`/trips/${id}`)
      const legs = page.getByRole('region', { name: 'Legs' })
      await expect(legs).toHaveCount(1)
      await expect(legs.getByRole('heading', { level: 2 })).toHaveCount(2)

      // WHEN: the trip whose array is EMPTY is opened
      const emptyHtml = await (await page.request.get(`/trips/${empty}`)).text()

      // THEN: zero copies, and NOT one unsubstituted template — the positive
      // half first, so an absence cannot pass on a page that failed to render
      expect(emptyHtml).toContain('Cancelled trip')
      expect(emptyHtml).not.toContain('$record.from')
      await page.goto(`/trips/${empty}`)
      await expect(
        page.getByRole('region', { name: 'Legs' }).getByRole('heading', { level: 2 })
      ).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-022: on SQLite, a json array written through the records API repeats on a page bound to one record and prints as indented JSON',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same trip pages on SQLite, the default database — spawned,
      //        because an in-process worker stays bound to one engine — and a
      //        trip whose `legs` and `fare` are written through the records API
      await startServerWithSchema(tripPageApp, { mode: 'spawn', databaseEngine: 'sqlite' })
      const id = await seedTrip(page, TRIP)

      // (control) the records API reads the column back as an array, so the
      // value is stored; only the page's read of it is under test
      const readBack = await page.request.get(`/api/tables/trips/records/${id}`)
      expect(readBack.status()).toBe(200)
      const record = (await readBack.json()) as { fields?: { legs?: unknown } }
      expect(Array.isArray(record.fields?.legs)).toBe(true)

      // WHEN: the bound page is read exactly as the server sent it
      const html = await (await page.request.get(`/trips/${id}`)).text()

      // THEN: one copy per leg is in the first response, as on PostgreSQL —
      //       the positive half first, so an absence cannot pass on a page
      //       that failed to render
      expect(html).toContain('Alps crossing')
      expect(html).toContain('Lyon → Turin')
      expect(html).toContain('Turin → Milan')
      expect(html).not.toContain('$record.')
      await page.goto(`/trips/${id}`)
      await expect(
        page.getByRole('region', { name: 'Legs' }).getByRole('heading', { level: 2 })
      ).toHaveCount(2)

      // WHEN: the fare page prints the json object through a lone-token `code` node
      await page.goto(`/trips/${id}/fare`)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alps crossing')

      // THEN: it prints indented JSON, the object the column holds — not the
      //       compact text the column is stored as
      expect(await codeText(page, 'fare-json')).toBe('{\n  "carrier": "SNCF",\n  "seats": 2\n}')

      // AND: a named repeat over the same array draws both legs, and a lone
      //      token inside a copy prints the element's nested array as JSON
      const legs = page.getByRole('region', { name: 'Legs' })
      await expect(legs.getByRole('heading', { level: 2 })).toHaveText([
        'Lyon → Turin',
        'Turin → Milan',
      ])
      expect(await codeText(page, 'leg-stops-json')).toContain('"city": "Chambéry"')

      // WHEN: a trip whose `legs` holds an empty list is opened
      const empty = await seedTrip(page, { ...TRIP, name: 'Cancelled trip', legs: [] })
      const emptyHtml = await (await page.request.get(`/trips/${empty}`)).text()

      // THEN: zero copies and no template token
      expect(emptyHtml).toContain('Cancelled trip')
      expect(emptyHtml).not.toContain('$record.from')
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-008: under a system-bound page a named repeat nests a second one, resolved on the server',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page bound by `{ system }` to the trip's own record endpoint,
      // drawing each leg and, inside it, that leg's stops
      await startServerWithSchema(tripPageApp)
      const id = await seedTrip(page, TRIP)

      // Control: the endpoint the page binds answers with the trip under
      // `fields`, so whatever the page does next is about the page's own read
      // and expansion, not about the record being unreachable
      const direct = await page.request.get(`/api/tables/trips/records/${id}`)
      expect(direct.status()).toBe(200)

      // WHEN: the itinerary is read as the server sent it
      const html = await (await page.request.get(`/trips/${id}/itinerary`)).text()

      // THEN: both levels are in the first response, and no token of either
      // name survived into it
      expect(html).toContain('Lyon → Turin')
      expect(html).toContain('Chambéry (12 min)')
      expect(html).toContain('Modane (25 min)')
      expect(html).not.toContain('$leg.')
      expect(html).not.toContain('$stop.')

      // AND: each leg draws ITS OWN stops — the first two, the second none —
      // the outer name resolves inside the inner copy, and `$record.` still
      // names the page's trip inside a named copy
      await page.goto(`/trips/${id}/itinerary`)
      const legs = page.getByRole('region', { name: 'Legs' })
      await expect(legs.getByRole('article')).toHaveCount(2)
      const firstLeg = legs
        .getByRole('article')
        .filter({ has: page.getByRole('heading', { name: 'Lyon → Turin' }) })
      await expect(firstLeg.getByRole('heading', { level: 3 })).toHaveCount(2)
      await expect(firstLeg.getByText('Leg from Lyon')).toHaveCount(2)
      await expect(legs.getByText('Traveller: Ada Martin')).toHaveCount(2)
      const secondLeg = legs
        .getByRole('article')
        .filter({ has: page.getByRole('heading', { name: 'Turin → Milan' }) })
      await expect(secondLeg.getByRole('heading', { level: 3 })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-009: a code node whose whole content is one token prints an object as indented JSON, and nothing else does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page bound to a trip carrying an object (`fare`), an array of
      // objects per leg (`stops`) and a string holding markup (`remark`)
      await startServerWithSchema(tripPageApp)
      const id = await seedTrip(page, TRIP)

      // WHEN: the fare page is opened
      await page.goto(`/trips/${id}/fare`)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alps crossing')

      // THEN: a `code` node whose ENTIRE content is one token prints the object
      // as JSON indented by two spaces — the exact text, whitespace included
      expect(await codeText(page, 'fare-json')).toBe('{\n  "carrier": "SNCF",\n  "seats": 2\n}')

      // AND: the same holds for a token scoped by a repeat's name — an array
      // of objects, one leg's stops
      const stopsJson = await codeText(page, 'leg-stops-json')
      expect(stopsJson).toBe(
        JSON.stringify(
          [
            { city: 'Chambéry', minutes: 12 },
            { city: 'Modane', minutes: 25 },
          ],
          null,
          2
        )
      )

      // AND: a string holding markup is printed as that string — text, never
      // parsed into an element
      expect(await codeText(page, 'remark-code')).toBe('<b>window seat</b>')
      await expect(page.getByTestId('remark-code').locator('b')).toHaveCount(0)

      // AND: the rule is exactly "one token and nothing else". A token MIXED
      // with other text in a `code` node, and a lone object token in a `text`
      // node, keep the literal token: `[object Object]` looks like data,
      // and the literal is the one answer that names the key.
      expect(await codeText(page, 'fare-mixed')).toBe('Fare: $record.fare')
      await expect(page.getByTestId('fare-text')).toHaveText('$record.fare')
      await expect(page.locator('body')).not.toContainText('[object Object]')
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-010: a repeat inside a row template on a bound page is still refused, while one directly under the page boots',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a repeat nested in a component that reads rows of its own. There
      // `$record.` is the ROW, not the page's record, so the array the repeat
      // names is ambiguous and the page position does not reach it.
      // WHEN: the config is booted
      // THEN: it is refused, naming why
      const inRowTemplate = await bootRefusal(
        startServerWithSchema,
        boundTripPage([
          {
            type: 'container',
            dataSource: { table: 'trips' },
            children: [
              {
                type: 'container',
                repeat: { record: 'legs' },
                children: [{ type: 'text', element: 'h2', content: '$record.from' }],
              },
            ],
          },
        ])
      )
      expect(inRowTemplate).toMatch(/repeat/)
      expect(inRowTemplate).toMatch(/row template/i)

      // AND — the positive control: the same repeat directly under the bound page boots
      expect(
        await bootRefusal(
          startServerWithSchema,
          boundTripPage([
            {
              type: 'container',
              repeat: { record: 'legs' },
              children: [{ type: 'text', element: 'h2', content: '$record.from' }],
            },
          ])
        )
      ).toBe('')
    }
  )

  // ── A literal `$record.` in text a bound page prints (`-011`) ───────────────
  // A page bound to a record can still print the text `$record.` — a `code` specimen documenting a
  // card (`coverImage: $record.photo`), say. The escape is a backslash, as a seed value escapes a
  // leading `@`: `\$record.` prints `$record.`, and the substitutor leaves the token alone.

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-011: a backslash before a record token prints the token as written, on both bindings, beside tokens that are still filled',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page bound to one trip, documenting how a trip card is
      // written: a YAML snippet naming `\$record.photo`, a sentence naming
      // `\$record.traveller`, and a leg heading naming `\$leg.from` — each
      // beside an unescaped token of the same kind
      await startServerWithSchema(escapeApp)
      const id = await seedTrip(page, TRIP)

      // WHEN: the DB-bound page is opened
      await page.goto(`/trips/${id}/docs`)

      // THEN: the page is filled from the trip (positive control)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alps crossing')

      // AND: an escaped token prints as the token, without its backslash, in
      // a `code` node — while the unescaped one beside it is filled
      expect(await codeText(page, 'card-snippet')).toBe(CARD_SNIPPET)

      // AND: the same in a `text` node, and for a repeat's named scope
      await expect(page.getByTestId('token-help')).toHaveText(
        'Write $record.traveller to print the traveller: Ada Martin'
      )
      await expect(page.getByRole('heading', { level: 2 }).first()).toHaveText('$leg.from is Lyon')

      // WHEN / THEN: a page bound through a `{ system }` endpoint prints the
      // escaped token the same way
      await page.goto(`/trips/${id}/docs-system`)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alps crossing')
      expect(await codeText(page, 'card-snippet')).toBe(CARD_SNIPPET)
    }
  )
})

// ============================================================================
// A json column written by an automation repeats like one written by a client
// (APP-PAGES-SYSTEM-RECORD-SSR-012)
//
// An uptime monitor keeps its last checks in a `json` column that an automation rewrites after
// every check, from a template — `'{{json …}}'`. The template's result is TEXT holding JSON, while
// `repeat` iterates an array. A `json` column's value reaches the page's components as the
// structure it holds, whichever writer stored it.
// ============================================================================

/** Monitors whose `recent` checks an automation rewrites from a webhook payload. */
const monitorPageApp = {
  name: 'page-record-json-repeat-app',
  tables: [
    {
      name: 'monitors',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'recent', type: 'json' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  automations: [
    {
      name: 'record-checks',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'storeChecks',
          type: 'record',
          operator: 'update',
          props: {
            table: 'monitors',
            filter: {
              conditions: [{ field: 'name', operator: 'equals', value: '{{trigger.data.name}}' }],
            },
            data: { recent: '{{json trigger.data.recent}}' },
          },
        },
      ],
    },
  ],
  pages: [
    {
      id: 'monitor',
      name: 'monitor',
      path: '/monitors/:id',
      meta: { lang: 'en-US', title: 'Monitor', description: 'One monitor' },
      dataSource: { table: 'monitors', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.name' },
        {
          type: 'container',
          element: 'section',
          props: { 'aria-label': 'Recent checks' },
          repeat: { record: 'recent', as: 'check' },
          children: [{ type: 'text', element: 'p', content: '$check.at $check.status' }],
        },
      ],
    },
  ],
} as const

const RECENT_CHECKS = [
  { at: '14:01', status: 'up' },
  { at: '14:02', status: 'down' },
  { at: '14:03', status: 'up' },
]

/** Create one monitor through the records API; returns its id. */
async function seedMonitor(page: Page, data: Record<string, unknown>): Promise<string> {
  const created = await page.request.post('/api/tables/monitors/records', { data })
  expect(created.status(), await created.text()).toBe(201)
  const body = (await created.json()) as { id?: string | number }
  return String(body.id)
}

test.describe('US-PAGES-DATA-COMPONENTS-PAGE-SYSTEM-RECORD-SSR: a json column an automation wrote', () => {
  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-012: a repeat over a json column that an automation wrote from a template draws one copy per element, as it does for one the records API wrote',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: two monitors — the API monitor's checks written by a client as
      // an array, the shop monitor's still empty
      await startServerWithSchema(monitorPageApp)
      const apiMonitor = await seedMonitor(page, { name: 'api.example.com', recent: RECENT_CHECKS })
      const shopMonitor = await seedMonitor(page, { name: 'shop.example.com', recent: [] })

      // AND: the automation stores the shop monitor's three checks from its
      // payload, through `'{{json trigger.data.recent}}'`
      const run = await request.post('/api/automations/record-checks/webhook', {
        data: { name: 'shop.example.com', recent: RECENT_CHECKS },
      })
      expect(run.status(), await run.text()).toBe(200)

      // WHEN: the operator opens the API monitor
      await page.goto(`/monitors/${apiMonitor}`)
      const apiChecks = page.getByRole('region', { name: 'Recent checks' }).getByRole('paragraph')

      // THEN (control): a client-written array repeats, one item per check
      await expect(apiChecks).toHaveText(['14:01 up', '14:02 down', '14:03 up'])

      // WHEN: the operator opens the monitor whose checks the automation wrote
      await page.goto(`/monitors/${shopMonitor}`)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('shop.example.com')

      // THEN: the same three checks are drawn, in order
      await expect(
        page.getByRole('region', { name: 'Recent checks' }).getByRole('paragraph')
      ).toHaveText(['14:01 up', '14:02 down', '14:03 up'])
    }
  )
})

// ============================================================================
// A copy resolves its tokens in its text-bearing typed fields and its link and
// media props (APP-PAGES-SYSTEM-RECORD-SSR-013)
//
// A row drawn with `item` carries its words in `title` and `description`, a link names its target
// in `href`, and an image names its file in `src` and its words in `alt`. On a page bound to one
// record a copy's tokens resolve in these too, as in its `content`, its string children and its
// `data-*` props, under the same rule as everywhere else: a value is text, never markup.
// ============================================================================

const RUN_STEPS = [
  { name: 'Fetch', note: 'ok <b>x</b>', url: '/runs/1', icon: '/a.png' },
  { name: 'Send', note: 'done', url: '/runs/2', icon: '/b.png' },
]

/** A run whose steps are drawn as item rows, each with a link and an icon. */
const runPageApp = {
  name: 'page-record-repeat-typed-fields-app',
  tables: [
    {
      name: 'runs',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'steps', type: 'json' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'run',
      name: 'run',
      path: '/runs/:id',
      meta: { lang: 'en-US', title: 'Run', description: 'One run, step by step' },
      dataSource: { table: 'runs', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.title' },
        {
          type: 'container',
          element: 'section',
          props: { 'aria-label': 'Steps' },
          repeat: { record: 'steps', as: 'step' },
          children: [
            {
              type: 'item',
              title: '$step.name',
              description: '$step.note — $record.title',
            },
            { type: 'link', props: { href: '$step.url' }, content: 'Open' },
            { type: 'image', props: { src: '$step.icon', alt: '$step.name' } },
          ],
        },
      ],
    },
  ],
} as const

/** Create one run through the records API; returns its id. */
async function seedRun(page: Page, data: Record<string, unknown>): Promise<string> {
  const created = await page.request.post('/api/tables/runs/records', { data })
  expect(created.status(), await created.text()).toBe(201)
  const body = (await created.json()) as { id?: string | number }
  return String(body.id)
}

test.describe('US-PAGES-DATA-COMPONENTS-PAGE-SYSTEM-RECORD-SSR: a copy resolves its typed fields and link and media props', () => {
  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-013: a repeat on a page bound to one record resolves its tokens in an item title and description, a link href and an image src and alt, as text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page bound to one run whose `steps` json holds two steps — the
      // first with markup in its note — drawn as an item row, a link and an
      // image per step
      await startServerWithSchema(runPageApp)
      const id = await seedRun(page, { title: 'Weekly digest', steps: RUN_STEPS })

      // WHEN: the document is read exactly as the server sent it
      const html = await (await page.request.get(`/runs/${id}`)).text()

      // THEN: the page is filled from the run (positive control), and no step
      // token survived anywhere in the first response
      expect(html).toContain('Weekly digest')
      expect(html).not.toContain('$step.')

      // AND: one item row per step, its title read from the step
      await page.goto(`/runs/${id}`)
      const steps = page.getByRole('region', { name: 'Steps' })
      await expect(steps.locator('[data-slot="item-title"]')).toHaveText(['Fetch', 'Send'])

      // AND: the description reads the step, while `$record.` inside the named
      // copy still reads the page's run — and the markup in a note is printed
      // as text, never parsed into an element
      await expect(steps.locator('[data-slot="item-description"]')).toHaveText([
        'ok <b>x</b> — Weekly digest',
        'done — Weekly digest',
      ])
      await expect(steps.locator('b')).toHaveCount(0)

      // AND: each link points at its own step
      const links = steps.getByRole('link', { name: 'Open' })
      await expect(links).toHaveCount(2)
      await expect(links.nth(0)).toHaveAttribute('href', '/runs/1')
      await expect(links.nth(1)).toHaveAttribute('href', '/runs/2')

      // AND: each image names its own file and is described by its step
      await expect(steps.getByRole('img', { name: 'Fetch' })).toHaveAttribute('src', '/a.png')
      await expect(steps.getByRole('img', { name: 'Send' })).toHaveAttribute('src', '/b.png')
    }
  )
})

// ============================================================================
// A token may name a path into a nested object
// (APP-PAGES-SYSTEM-RECORD-SSR-014, -015)
//
// A record's `json` column, a repeat's element and a system read all carry nested objects: an
// order's delivery address, a parcel's carrier, a failed run's `failedStep`. A token walks a dotted
// path into a nested plain object at every site a token resolves — text, props, a fallback chain —
// with these limits:
//
//  - a SCALAR head prints itself and leaves the rest as text, so prose such as
//    `$record.reference.pdf` (a file name) reads `INV-204.pdf`;
//  - a missing nested key prints nothing, as a missing field does;
//  - a nested value that is itself an object stays its own literal, except in
//    a `code` node whose whole content is that one token (-009's JSON rule);
//  - `.raw` as the LAST segment keeps meaning the stored value.
// ============================================================================

const ORDER = {
  reference: 'INV-204',
  customer: 'Atelier Brun',
  address: {
    city: 'Lyon',
    postcode: '69002',
    mapUrl: 'https://maps.example/lyon-69002',
    geo: { lat: 45.76, lng: 4.83 },
  },
  parcels: [
    {
      label: 'Box A',
      carrier: { name: 'Colissimo', tracking: 'https://track.example/CA1' },
    },
    { label: 'Box B', carrier: { name: 'Chronopost' } },
  ],
}

/** An order page whose tokens walk into its `address` and each parcel's `carrier`. */
const orderPageApp = {
  name: 'page-record-nested-path-app',
  tables: [
    {
      name: 'orders',
      fields: [
        { name: 'reference', type: 'single-line-text' },
        { name: 'customer', type: 'single-line-text' },
        { name: 'address', type: 'json' },
        { name: 'parcels', type: 'json' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'order',
      name: 'order',
      path: '/orders/:id',
      meta: { lang: 'en-US', title: 'Order', description: 'One order and its delivery' },
      dataSource: { table: 'orders', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.customer' },
        {
          type: 'text',
          props: { 'data-testid': 'ship-to' },
          content: 'Ships to $record.address.city ($record.address.postcode)',
        },
        {
          type: 'text',
          props: { 'data-testid': 'region' },
          content: 'Region: $record.address.region|$record.address.city',
        },
        {
          type: 'text',
          props: { 'data-testid': 'floor' },
          content: 'Floor: [$record.address.floor]',
        },
        {
          type: 'text',
          props: { 'data-testid': 'invoice-file' },
          content: 'Invoice: $record.reference.pdf',
        },
        { type: 'text', props: { 'data-testid': 'geo-text' }, content: '$record.address.geo' },
        { type: 'code', props: { 'data-testid': 'geo-json' }, content: '$record.address.geo' },
        {
          type: 'link',
          props: { href: '$record.address.mapUrl', 'data-testid': 'map-link' },
          content: 'Open the map',
        },
        {
          type: 'container',
          element: 'section',
          props: { 'aria-label': 'Parcels' },
          repeat: { record: 'parcels', as: 'parcel' },
          children: [
            { type: 'text', element: 'h2', content: '$parcel.label via $parcel.carrier.name' },
            {
              type: 'text',
              element: 'p',
              content: 'Tracking: [$parcel.carrier.tracking] for $record.address.city',
            },
          ],
        },
      ],
    },
  ],
} as const

/** Create one order through the records API; returns its id. */
async function seedOrder(page: Page, data: Record<string, unknown>): Promise<string> {
  const created = await page.request.post('/api/tables/orders/records', { data })
  expect(created.status(), await created.text()).toBe(201)
  const body = (await created.json()) as { id?: string | number }
  return String(body.id)
}

test.describe('US-PAGES-DATA-COMPONENTS-PAGE-SYSTEM-RECORD-SSR: a token names a path into a nested object', () => {
  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-014: on a page bound to one record a dotted token reads a nested object in text, a fallback chain and an href, while a scalar head, a missing key and an object value keep their reading',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an order whose `address` json holds a city, a postcode, a map
      // address and a nested `geo` object, on a page bound to that order
      await startServerWithSchema(orderPageApp)
      const id = await seedOrder(page, ORDER)

      // WHEN: the document is read exactly as the server sent it
      const html = await (await page.request.get(`/orders/${id}`)).text()

      // THEN: the nested values are in the first response, and no path token
      // to them survived
      expect(html).toContain('Ships to Lyon (69002)')
      expect(html).not.toContain('$record.address.city')
      expect(html).not.toContain('$record.address.postcode')

      // AND: in the browser, each site reads as the order says
      await page.goto(`/orders/${id}`)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Atelier Brun')
      await expect(page.getByTestId('ship-to')).toHaveText('Ships to Lyon (69002)')

      // AND: a fallback chain moves past a nested key the address does not
      // carry to the next one that it does
      await expect(page.getByTestId('region')).toHaveText('Region: Lyon')

      // AND: a nested key the address does not carry prints nothing
      await expect(page.getByTestId('floor')).toHaveText('Floor: []')

      // AND: a scalar head prints itself and leaves the rest as text, so a file name can be written
      // after a token
      await expect(page.getByTestId('invoice-file')).toHaveText('Invoice: INV-204.pdf')

      // AND: a nested value that is itself an object stays its own literal in
      // text, and prints as JSON in a code node whose whole content is it
      await expect(page.getByTestId('geo-text')).toHaveText('$record.address.geo')
      expect(await codeText(page, 'geo-json')).toBe('{\n  "lat": 45.76,\n  "lng": 4.83\n}')

      // AND: a prop site walks the path too
      await expect(page.getByTestId('map-link')).toHaveAttribute(
        'href',
        'https://maps.example/lyon-69002'
      )
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-015: inside a repeat a dotted token reads a nested object of the element, in the first response, and a key one element lacks prints nothing on that copy only',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an order with two parcels, each naming its carrier in a nested
      // object, and only the first carrying a tracking address
      await startServerWithSchema(orderPageApp)
      const id = await seedOrder(page, ORDER)

      // WHEN: the document is read exactly as the server sent it
      const html = await (await page.request.get(`/orders/${id}`)).text()

      // THEN: each copy names its own carrier, and no element path token
      // survived
      expect(html).toContain('Box A via Colissimo')
      expect(html).toContain('Box B via Chronopost')
      expect(html).not.toContain('$parcel.')

      // AND: the first parcel prints its tracking address, the second — whose
      // carrier carries none — prints nothing there, and both still read the
      // page's record through `$record.` inside the named copy
      await page.goto(`/orders/${id}`)
      const parcels = page.getByRole('region', { name: 'Parcels' })
      await expect(parcels.getByRole('heading', { level: 2 })).toHaveText([
        'Box A via Colissimo',
        'Box B via Chronopost',
      ])
      await expect(parcels.getByRole('paragraph')).toHaveText([
        'Tracking: [https://track.example/CA1] for Lyon',
        'Tracking: [] for Lyon',
      ])
    }
  )
})

// ============================================================================
// A description list inside a repeat reads the element
// (APP-PAGES-SYSTEM-RECORD-SSR-016)
//
// Inside a copy, a `description-list` item's `term` and `detail` read the element as text, its
// `action.href` as the stored value, and an item whose `detail` is one lone token with a `format`
// formats the element's STORED value — exactly as a `$record.<field>` detail does on a bound page.
// A run page draws each step's facts that way.
// ============================================================================

const TIMED_STEPS = [
  { name: 'Fetch orders', durationMs: 180, log: '/logs/fetch-orders' },
  { name: 'Send digest', durationMs: 138_000, log: '/logs/send-digest' },
]

/** A run whose steps each list their facts in a description list. */
const stepFactsApp = {
  name: 'page-record-repeat-description-list-app',
  tables: [
    {
      name: 'runs',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'steps', type: 'json' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'run-facts',
      name: 'run-facts',
      path: '/runs/:id',
      meta: { lang: 'en-US', title: 'Run', description: 'One run, step by step' },
      dataSource: { table: 'runs', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.title' },
        {
          type: 'container',
          element: 'section',
          props: { 'aria-label': 'Steps' },
          repeat: { record: 'steps', as: 'step' },
          children: [
            {
              type: 'description-list',
              items: [
                { term: 'Step', detail: '$step.name' },
                { term: 'Duration', detail: '$step.durationMs', format: 'duration' },
                { term: '$step.name, in milliseconds', detail: '$step.durationMs ms' },
                {
                  term: 'Log',
                  detail: 'Kept with $record.title',
                  action: { label: 'View log', href: '$step.log' },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-PAGE-SYSTEM-RECORD-SSR: a description list inside a repeat', () => {
  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-016: inside a repeat a description list resolves the element in its terms, details and action hrefs, and a lone-token detail with a format formats the stored value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a run of two steps — 180 ms and 138 000 ms — each listing its
      // facts in a description list inside a repeat on a page bound to the run
      await startServerWithSchema(stepFactsApp)
      const id = await seedRun(page, { title: 'Weekly digest', steps: TIMED_STEPS })

      // WHEN: the document is read exactly as the server sent it
      const html = await (await page.request.get(`/runs/${id}`)).text()

      // THEN: no step token survived anywhere in the first response
      expect(html).toContain('Weekly digest')
      expect(html).not.toContain('$step.')

      // AND: each term reads the element, in order, copy by copy
      await page.goto(`/runs/${id}`)
      const steps = page.getByRole('region', { name: 'Steps' })
      await expect(steps.locator('dt')).toHaveText([
        'Step',
        'Duration',
        'Fetch orders, in milliseconds',
        'Log',
        'Step',
        'Duration',
        'Send digest, in milliseconds',
        'Log',
      ])

      // AND: each detail reads the element as text; the formatted one reads
      // the stored milliseconds as a duration, while the one mixed with text
      // prints the stored number as written; `$record.` still reads the run
      await expect(steps.locator('dd')).toContainText([
        'Fetch orders',
        '180 ms',
        '180 ms',
        'Kept with Weekly digest',
        'Send digest',
        '2 min 18 s',
        '138000 ms',
        'Kept with Weekly digest',
      ])

      // AND: each action points at its own step's log
      const logs = steps.getByRole('link', { name: 'View log' })
      await expect(logs).toHaveCount(2)
      await expect(logs.nth(0)).toHaveAttribute('href', '/logs/fetch-orders')
      await expect(logs.nth(1)).toHaveAttribute('href', '/logs/send-digest')
    }
  )
})

// ============================================================================
// A component inside a repeat may be gated on its element — `visibility.item`
// (APP-PAGES-SYSTEM-RECORD-SSR-017, -018)
//
// `visibility.record` is refused on and under a repeat: a copy has two records in reach, the page's
// and its element, and a gate built for rows would apply to neither. `visibility.item` is the gate
// on the ELEMENT of the nearest enclosing repeat, evaluated while a page bound to one record
// expands its repeats: a copy whose element fails it has the component left out of the HTML. It
// reuses `visibility.record`'s vocabulary and is refused where no server-side expansion runs —
// outside any repeat, and inside a record-bound drawer, whose copies are built in the browser.
// ============================================================================

const GATED_STEPS = [
  { name: 'Collect invoices', status: 'completed', note: '14 invoices collected' },
  {
    name: 'Upload to accounting',
    status: 'failed',
    note: 'accounting endpoint refused the upload',
  },
  { name: 'Email summary', status: 'skipped', note: 'not reached' },
]

/** A run whose failed step alone is flagged and opens its details. */
const gatedStepsApp = {
  name: 'page-record-repeat-item-gate-app',
  tables: [
    {
      name: 'runs',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'steps', type: 'json' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'run-gated',
      name: 'run-gated',
      path: '/runs/:id',
      meta: { lang: 'en-US', title: 'Run', description: 'One run, its failed step first' },
      dataSource: { table: 'runs', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.title' },
        {
          type: 'container',
          element: 'section',
          props: { 'aria-label': 'Steps' },
          repeat: { record: 'steps', as: 'step' },
          children: [
            {
              type: 'container',
              element: 'article',
              props: { 'data-step': '$step.name' },
              children: [
                { type: 'text', element: 'h2', content: '$step.name' },
                {
                  type: 'badge',
                  badgeVariant: 'destructive',
                  content: 'Needs attention',
                  visibility: { item: { field: 'status', eq: 'failed' } },
                },
                {
                  type: 'collapsible',
                  triggerLabel: 'Data in and out',
                  defaultOpen: true,
                  visibility: { item: { field: 'status', eq: 'failed' } },
                  children: [{ type: 'text', element: 'p', content: '$step.note' }],
                },
                {
                  type: 'collapsible',
                  triggerLabel: 'Data in and out',
                  visibility: { item: { field: 'status', neq: 'failed' } },
                  children: [{ type: 'text', element: 'p', content: '$step.note' }],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/** One leg rail under a repeat, its heading gated as `visibility` says — the -018 cases. */
const gatedLegRail = (visibility: unknown): unknown => ({
  type: 'container',
  element: 'section',
  repeat: { record: 'legs', as: 'leg' },
  children: [{ type: 'text', element: 'h2', content: '$leg.from → $leg.to', visibility }],
})

/** The occurrences of `needle` in `haystack`. */
const occurrences = (haystack: string, needle: string): number => haystack.split(needle).length - 1

test.describe('US-PAGES-DATA-COMPONENTS-PAGE-SYSTEM-RECORD-SSR: a component inside a repeat gated on its element', () => {
  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-017: visibility.item draws a component only in the copies whose element satisfies it, left out of the HTML of every other copy',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a run of three steps whose second failed, each step drawing a
      // badge and an open details region gated on `status: failed`, and a
      // closed one gated on any other status
      await startServerWithSchema(gatedStepsApp)
      const id = await seedRun(page, { title: 'Nightly export', steps: GATED_STEPS })

      // WHEN: the document is read exactly as the server sent it
      const html = await (await page.request.get(`/runs/${id}`)).text()

      // THEN: one copy per step (positive control), and the badge is in the
      // HTML once — in the failed step's copy, never in the others' source
      expect(html).toContain('Collect invoices')
      expect(html).toContain('Email summary')
      expect(occurrences(html, 'Needs attention')).toBe(1)

      // AND: each step draws exactly one details region, and only the failed
      // step's is open on arrival
      await page.goto(`/runs/${id}`)
      const steps = page.getByRole('region', { name: 'Steps' })
      const failed = steps.locator('[data-step="Upload to accounting"]')
      await expect(failed.getByText('Needs attention')).toBeVisible()
      await expect(steps.getByText('Needs attention')).toHaveCount(1)
      await expect(steps.locator('details')).toHaveCount(3)
      expect(
        await steps
          .locator('details')
          .evaluateAll((all) => all.map((el) => el.hasAttribute('open')))
      ).toEqual([false, true, false])
      await expect(failed.getByText('accounting endpoint refused the upload')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-018: visibility.item is refused at boot outside a repeat and inside a record-bound drawer, visibility.record stays refused under a repeat, and the same item gate under a repeat on a bound page boots',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: four configs — an item gate with no repeat around it, one under
      // a repeat in a record-bound drawer, a record gate under a page repeat,
      // and the item gate under a page repeat (the control)

      // WHEN: each config boots
      const noRepeat = await bootRefusal(
        startServerWithSchema,
        boundTripPage([
          {
            type: 'text',
            element: 'h1',
            content: '$record.name',
            visibility: { item: { field: 'from', eq: 'Lyon' } },
          },
        ])
      )
      const inDrawer = await bootRefusal(startServerWithSchema, {
        name: 'page-record-item-gate-drawer-app',
        tables: [tripTable],
        pages: [
          {
            id: 'trips',
            name: 'trips',
            path: '/trips',
            meta: { lang: 'en-US', title: 'Trips' },
            components: [
              {
                type: 'sheet',
                id: 'trip-detail',
                dataSource: { table: 'trips' },
                canEdit: false,
                recordFields: [{ name: 'name', type: 'single-line-text' }],
                children: [gatedLegRail({ item: { field: 'from', eq: 'Lyon' } })],
              },
            ],
          },
        ],
      })
      const recordUnderRepeat = await bootRefusal(
        startServerWithSchema,
        boundTripPage([gatedLegRail({ record: { field: 'traveller', eq: 'Ada Martin' } })])
      )
      const itemUnderRepeat = await bootRefusal(
        startServerWithSchema,
        boundTripPage([gatedLegRail({ item: { field: 'from', eq: 'Lyon' } })])
      )

      // THEN: the item gate with no element to read, and the one whose copies
      // are built in the browser, are refused, each naming the key
      expect(noRepeat).toMatch(/visibility\.item/)
      expect(inDrawer).toMatch(/visibility\.item/)

      // AND: the record gate under a repeat is refused
      expect(recordUnderRepeat).toMatch(/visibility\.record/)

      // AND: the item gate under a repeat on a page bound to one record boots
      expect(itemUnderRepeat).toBe('')
    }
  )
})

// ============================================================================
// A run page reads the engine's status beside the operator's word, and draws
// the run board (APP-PAGES-SYSTEM-RECORD-SSR-019, -020)
//
// A page bound to a run reads it through the runs endpoint, whose status the server relabels in the
// reader's language before the page is drawn — `completed` reads `Success`. That is right for the
// text, but a gate is written against the engine's value (`completed-with-errors`, `cancelled`).
// The relabelled run and each of its steps keep the engine's value under `status.raw` — the `.raw`
// convention a page already uses for "the stored value where a text site prints it formatted" — so
// `$record.status.raw` prints it and a gate on `field: status.raw` matches it.
//
// -020 is the board the console draws for a failed run, end to end: the
// failed step named by number and label from `failedStep`, each step's
// duration, and the failed step's details open.
// ============================================================================

const RUN_ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Runs Admin' }

/** A run page on the admin run detail, with gates on the engine's status. */
const runBoardApp = {
  name: 'page-system-record-run-board-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  automations: [
    {
      name: 'stock-check',
      label: 'Stock check',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'countStock',
          label: 'Count the stock',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { units: 42 } }' },
        },
        {
          name: 'recordCount',
          label: 'Record the count',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { recorded: true } }' },
        },
      ],
    },
    {
      name: 'nightly-export',
      label: 'Nightly accounting export',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'collectInvoices',
          label: 'Collect the invoices',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { invoices: 14 } }' },
        },
        {
          name: 'uploadToAccounting',
          label: 'Upload to accounting',
          type: 'code',
          operator: 'runTypescript',
          props: {
            code: 'async function execute() { throw new Error("accounting endpoint refused the upload") }',
          },
        },
        {
          name: 'emailSummary',
          label: 'Email summary',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { sent: true } }' },
        },
      ],
    },
  ],
  pages: [
    {
      id: 'run',
      name: 'run',
      path: '/runs/:id',
      meta: { lang: 'en-US', title: 'Run', description: 'One automation run' },
      dataSource: { system: { endpoint: '/api/admin/automations/runs/:id', param: 'id' } },
      components: [
        { type: 'text', element: 'h1', content: '$record.automationLabel' },
        { type: 'text', props: { 'data-testid': 'run-status' }, content: '$record.status' },
        { type: 'text', props: { 'data-testid': 'run-status-raw' }, content: '$record.status.raw' },
        {
          type: 'badge',
          badgeVariant: 'secondary',
          props: { 'data-testid': 'badge-completed' },
          content: 'Completed',
          visibility: { record: { field: 'status.raw', eq: 'completed' } },
        },
        {
          type: 'badge',
          badgeVariant: 'destructive',
          props: { 'data-testid': 'badge-failed' },
          content: 'Failed',
          visibility: { record: { field: 'status.raw', eq: 'failed' } },
        },
        {
          type: 'text',
          element: 'h2',
          props: { 'data-testid': 'failed-step' },
          content: 'Step $record.failedStep.number failed · $record.failedStep.label',
          visibility: { record: { field: 'failureKind', eq: 'step' } },
        },
        {
          type: 'container',
          element: 'section',
          props: { 'aria-label': 'Steps' },
          repeat: { record: 'steps', as: 'step' },
          children: [
            {
              type: 'container',
              element: 'article',
              props: { 'data-step': '$step.name' },
              children: [
                { type: 'text', element: 'h3', content: '$step.label' },
                {
                  type: 'text',
                  props: { 'data-testid': 'step-status' },
                  content: '$step.status ($step.status.raw)',
                },
                {
                  type: 'description-list',
                  items: [{ term: 'Duration', detail: '$step.durationMs', format: 'duration' }],
                },
                {
                  type: 'collapsible',
                  triggerLabel: 'Data in and out',
                  defaultOpen: true,
                  visibility: { item: { field: 'status.raw', eq: 'failed' } },
                  children: [
                    { type: 'text', element: 'p', content: 'Input and output of $step.label' },
                  ],
                },
                {
                  type: 'collapsible',
                  triggerLabel: 'Data in and out',
                  visibility: { item: { field: 'status.raw', neq: 'failed' } },
                  children: [
                    { type: 'text', element: 'p', content: 'Input and output of $step.label' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/** Fire one automation's webhook and return the id of its settled run. */
async function settledRunId(page: Page, automationName: string, status: string): Promise<string> {
  await page.request.post(`/api/automations/${automationName}/webhook`, {
    data: { night: '2026-10-20' },
  })
  const latest = async (): Promise<{ id: string; status: string } | undefined> => {
    const response = await page.request.get(
      `/api/admin/automations/runs?automationName=${automationName}`
    )
    const body = (await response.json()) as {
      items?: ReadonlyArray<{ id: string | number; status: string }>
    }
    const [first] = body.items ?? []
    return first === undefined ? undefined : { id: String(first.id), status: first.status }
  }
  await expect.poll(async () => (await latest())?.status).toBe(status)
  return (await latest())!.id
}

test.describe('US-PAGES-DATA-COMPONENTS-PAGE-SYSTEM-RECORD-SSR: a run page reads the engine status', () => {
  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-019: a page bound to a run prints the operator word under status and the engine value under status.raw, for the run and each step, and a record gate on status.raw matches the engine value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin on an app whose stock check has just completed, with
      // a page bound to the admin run detail
      await startServerWithSchema(runBoardApp, { adminBootstrap: RUN_ADMIN })
      await signIn({ email: RUN_ADMIN.email, password: RUN_ADMIN.password })
      const id = await settledRunId(page, 'stock-check', 'completed')

      // WHEN: the admin opens the run's page
      await page.goto(`/runs/${id}`)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Stock check')

      // THEN: the status reads the operator's word, and status.raw the
      // engine's own value
      await expect(page.getByTestId('run-status')).toHaveText('Success')
      await expect(page.getByTestId('run-status-raw')).toHaveText('completed')

      // AND: the gate on the engine's value draws the completed badge, and
      // the one on `failed` draws nothing
      await expect(page.getByTestId('badge-completed')).toHaveText('Completed')
      await expect(page.getByTestId('badge-failed')).toHaveCount(0)

      // AND: each step reads its word and its engine value side by side
      await expect(page.getByTestId('step-status')).toHaveText([
        'Success (completed)',
        'Success (completed)',
      ])

      // AND: nothing failed, so no failed-step title is drawn
      await expect(page.getByTestId('failed-step')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-020: the page of a run that failed on its second step titles it from failedStep, times each step, and opens the failed step’s details alone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin on an app whose nightly export failed on its second
      // step of three
      await startServerWithSchema(runBoardApp, { adminBootstrap: RUN_ADMIN })
      await signIn({ email: RUN_ADMIN.email, password: RUN_ADMIN.password })
      const id = await settledRunId(page, 'nightly-export', 'failed')

      // WHEN: the document is read exactly as the server sent it
      const html = await (await page.request.get(`/runs/${id}`)).text()

      // THEN: the failed step is titled by its number and label, in the first
      // response, with no path token left
      expect(html).toContain('Step 2 failed · Upload to accounting')
      expect(html).not.toContain('$record.failedStep')
      expect(html).not.toContain('$step.')

      // AND: the run reads as failed through its engine value
      await page.goto(`/runs/${id}`)
      await expect(page.getByTestId('failed-step')).toHaveText(
        'Step 2 failed · Upload to accounting'
      )
      await expect(page.getByTestId('badge-failed')).toHaveText('Failed')
      await expect(page.getByTestId('badge-completed')).toHaveCount(0)

      // AND: each step that ran prints its duration as a duration, never the
      // raw token
      const steps = page.getByRole('region', { name: 'Steps' })
      const collect = steps.locator('[data-step="collectInvoices"]')
      await expect(collect.locator('dd')).toHaveText(/^\d+(\.\d+)? (ms|s)$/)

      // AND: only the failed step's details are open on arrival
      await expect(steps.locator('details')).toHaveCount(3)
      expect(
        await steps
          .locator('details')
          .evaluateAll((all) => all.map((el) => el.hasAttribute('open')))
      ).toEqual([false, true, false])
      await expect(
        steps
          .locator('[data-step="uploadToAccounting"]')
          .getByText('Input and output of Upload to accounting')
      ).toBeVisible()
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// A `json` column holding something other than an array (APP-PAGES-SYSTEM-RECORD-SSR-021)
//
// `repeat` iterates an array. A monitor never checked holds `[]`, and a column
// a writer filled with an object or a bare string holds no list at all: each
// must draw ZERO copies and leave no template token in the document, where a
// half-handled value would ship `$check.at` to the browser as text. Read on
// `monitorPageApp`, so the regression checks it on the boot SSR-012 already pays.
// ─────────────────────────────────────────────────────────────────────────────

/** The monitors whose `recent` column holds no list to repeat over. */
const MONITORS_WITHOUT_A_LIST = [
  { name: 'never-checked.example.com', recent: [] },
  { name: 'object.example.com', recent: { at: '14:01', status: 'up' } },
  { name: 'string.example.com', recent: 'pending' },
] as const

/**
 * Open each monitor holding no list and assert it renders with no copy and no
 * token. Named `expect*` because it asserts.
 */
async function expectNoCopiesWithoutAList(page: Page): Promise<void> {
  for (const monitor of MONITORS_WITHOUT_A_LIST) {
    const id = await seedMonitor(page, monitor)

    // WHEN: its page is read as the server sent it
    const html = await (await page.request.get(`/monitors/${id}`)).text()

    // THEN: the page rendered its record — and not one copy nor one token reached it
    expect(html, monitor.name).toContain(monitor.name)
    expect(html, monitor.name).not.toContain('$check.')
    expect(html, monitor.name).not.toContain('$record.')
    await page.goto(`/monitors/${id}`)
    await expect(
      page.getByRole('region', { name: 'Recent checks' }).getByRole('paragraph')
    ).toHaveCount(0)
  }
}

test.describe('US-PAGES-DATA-COMPONENTS-PAGE-SYSTEM-RECORD-SSR: a json column holding no list', () => {
  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-021: a repeat over an empty array, an object or a string draws zero copies and leaves no token in the document',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a monitor with one check, as the control, and three whose
      // `recent` holds no list — never checked, an object, a bare string
      await startServerWithSchema(monitorPageApp)
      const control = await seedMonitor(page, {
        name: 'api.example.com',
        recent: [RECENT_CHECKS[0]],
      })

      // THEN (control): the monitor with a list draws its one copy
      await page.goto(`/monitors/${control}`)
      await expect(
        page.getByRole('region', { name: 'Recent checks' }).getByRole('paragraph')
      ).toHaveText(['14:01 up'])

      // WHEN / THEN: each monitor without a list draws none, and leaks no token
      await expectNoCopiesWithoutAList(page)
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// A multi-select and an array column on a page bound to one record, on both
// engines (APP-PAGES-SYSTEM-RECORD-SSR-023)
//
// PostgreSQL stores both as `TEXT[]` and its driver hands back a list; SQLite
// stores both as TEXT holding JSON and hands back that text. The records API
// reads both engines alike; the page bound to one record must too, or a
// reader on the default database sees the stored JSON text where the same
// config on PostgreSQL prints the values.
// ─────────────────────────────────────────────────────────────────────────────

const BOOK = {
  title: 'The Leopard',
  genres: ['Fiction', 'Classic'],
  keywords: ['Sicily', 'Risorgimento', 'nobility'],
}

const bookPageApp = {
  name: 'page-record-list-columns-app',
  tables: [
    {
      name: 'books',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'genres', type: 'multi-select', options: ['Fiction', 'Classic', 'Poetry'] },
        { name: 'keywords', type: 'array', itemType: 'string' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'book',
      name: 'book',
      path: '/books/:id',
      meta: { lang: 'en-US', title: 'Book', description: 'One book' },
      dataSource: { table: 'books', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.title' },
        { type: 'text', props: { 'data-testid': 'genres' }, content: '$record.genres' },
        { type: 'text', props: { 'data-testid': 'keywords' }, content: '$record.keywords' },
        { type: 'code', props: { 'data-testid': 'keywords-json' }, content: '$record.keywords' },
      ],
    },
  ],
} as const

/** Write the book through the records API and read what its bound page prints for the two list columns. */
async function readBookLists(
  page: Page
): Promise<{ readonly genres: string; readonly keywords: string; readonly json: string | null }> {
  const created = await page.request.post('/api/tables/books/records', { data: BOOK })
  expect(created.status(), await created.text()).toBe(201)
  const id = String(((await created.json()) as { id?: string | number }).id)
  await page.goto(`/books/${id}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('The Leopard')
  return {
    genres: (await page.getByTestId('genres').textContent()) ?? '',
    keywords: (await page.getByTestId('keywords').textContent()) ?? '',
    json: await codeText(page, 'keywords-json'),
  }
}

test.describe('US-PAGES-DATA-COMPONENTS-PAGE-SYSTEM-RECORD-SSR: list columns on both engines', () => {
  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-023: on SQLite, a multi-select and an array column print on a page bound to one record as they do on PostgreSQL, never as stored JSON text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the book page on PostgreSQL, and one book written through the records API
      await startServerWithSchema(bookPageApp)
      const onPostgres = await readBookLists(page)

      // GIVEN: the same config on SQLite, the default database — spawned,
      //        because an in-process worker stays bound to one engine
      await startServerWithSchema(bookPageApp, { mode: 'spawn', databaseEngine: 'sqlite' })

      // WHEN: the same book is written and its page opened
      const onSqlite = await readBookLists(page)

      // THEN: PostgreSQL prints the values as a list, and a lone-token `code`
      //       node prints the array as indented JSON
      expect(onPostgres).toEqual({
        genres: 'Fiction and Classic',
        keywords: 'Sicily, Risorgimento, nobility',
        json: '[\n  "Sicily",\n  "Risorgimento",\n  "nobility"\n]',
      })

      // AND: SQLite prints exactly what PostgreSQL prints, column by column
      expect(onSqlite).toEqual(onPostgres)
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// `repeat` on a collection page, and on a container bound to one record of its
// own (APP-PAGES-SYSTEM-RECORD-SSR-024 to -027)
//
// The manual defines "a page bound to one record" as three bindings: a page `dataSource` in single
// mode, a `collection` page, and a component bound in single mode. `repeat` honours all three. Each
// has its record on the server before the first byte: a collection page reads its record by slug
// before rendering, and a single-mode binding reads its row before substituting its `$record.`. So
// the copies are in the first response.
//
// THE FIXTURE is two trips on a collection page addressed by slug. The second trip's legs differ
// from the first's, so a container bound by its own filter to the SECOND trip, placed on the FIRST
// trip's page, prints legs only its own record carries. Both engines are read.
// ─────────────────────────────────────────────────────────────────────────────

const ALPS = { ...TRIP, slug: 'alps-crossing' }

const WEEKEND = {
  name: 'Milan weekend',
  traveller: 'Noor Haddad',
  slug: 'milan-weekend',
  legs: [
    { from: 'Paris', to: 'Milan', stops: [] },
    { from: 'Milan', to: 'Como', stops: [] },
    { from: 'Como', to: 'Paris', stops: [] },
  ],
  fare: { carrier: 'Trenitalia', seats: 1 },
  remark: 'aisle',
}

const sluggedTripTable = {
  ...tripTable,
  fields: [...tripTable.fields, { name: 'slug', type: 'single-line-text', unique: true }],
} as const

/** A rail of legs read from whichever record encloses it, each heading named `from → to`. */
const legHeadings = (label: string): unknown => ({
  type: 'container',
  element: 'section',
  props: { 'aria-label': label },
  repeat: { record: 'legs', as: 'leg' },
  children: [
    { type: 'text', element: 'h2', content: '$leg.from → $leg.to' },
    { type: 'text', element: 'p', content: 'Booked by $record.traveller' },
    {
      type: 'badge',
      content: 'Last leg home',
      visibility: { item: { field: 'to', eq: 'Paris' } },
    },
  ],
})

/** The same rail on a container that reads ONE trip of its own, by slug. */
const ownTripRail = (slug: string, label: string): unknown => ({
  ...(legHeadings(label) as Record<string, unknown>),
  dataSource: {
    table: 'trips',
    mode: 'single',
    filter: [{ field: 'slug', operator: 'eq', value: slug }],
  },
})

/** A trip collection page whose own record repeats, and a container reading the weekend trip on it. */
const tripCollectionApp = {
  name: 'collection-repeat-app',
  tables: [sluggedTripTable],
  pages: [
    {
      id: 'journey',
      name: 'journey',
      path: '/journeys/:slug',
      meta: { lang: 'en-US', title: '$record.name', description: 'One trip' },
      collection: { table: 'trips', slugField: 'slug' },
      components: [
        { type: 'text', element: 'h1', content: '$record.name' },
        legHeadings('Legs'),
        ownTripRail('milan-weekend', 'Featured trip'),
      ],
    },
    {
      // Bound to nothing: the container's own binding is the only record
      id: 'featured',
      name: 'featured',
      path: '/featured',
      meta: { lang: 'en-US', title: 'Featured', description: 'One trip, picked by slug' },
      components: [
        { type: 'text', element: 'h1', content: 'Featured trip' },
        ownTripRail('milan-weekend', 'Featured trip'),
      ],
    },
  ],
} as unknown as AppEncoded

/** The `from → to` headings of the copies drawn in one labelled region. */
async function legsIn(page: Page, label: string): Promise<readonly string[]> {
  return page
    .getByRole('region', { name: label })
    .getByRole('heading', { level: 2 })
    .allTextContents()
}

/** Seed both trips, then read the collection page and the unbound page as the server sent them. */
async function expectTripsRepeatOnTheServer(page: Page): Promise<void> {
  await seedTrip(page, ALPS)
  await seedTrip(page, WEEKEND)

  // WHEN: the first trip's collection page is read exactly as the server sent it
  const html = await (await page.request.get('/journeys/alps-crossing')).text()

  // THEN: its own legs are in the first response, one copy each, and no token
  //       of the repeat's name survived — the positive half first, so an
  //       absence cannot pass on a page that failed to render
  expect(html).toContain('Alps crossing')
  expect(html).toContain('Lyon → Turin')
  expect(html).toContain('Turin → Milan')
  expect(html).not.toContain('$leg.')
  expect(html).not.toContain('$record.')

  // AND: the rendered page draws the page record's legs under "Legs", and the
  //      featured container draws ITS OWN record's legs, not the page's
  await page.goto('/journeys/alps-crossing')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alps crossing')
  expect(await legsIn(page, 'Legs')).toEqual(['Lyon → Turin', 'Turin → Milan'])
  expect(await legsIn(page, 'Featured trip')).toEqual([
    'Paris → Milan',
    'Milan → Como',
    'Como → Paris',
  ])
  await expect(
    page.getByRole('region', { name: 'Featured trip' }).getByText('Booked by Noor Haddad')
  ).toHaveCount(3)
  await expect(
    page.getByRole('region', { name: 'Legs' }).getByText('Booked by Ada Martin')
  ).toHaveCount(2)

  // WHEN: the page bound to nothing is read
  const unbound = await (await page.request.get('/featured')).text()

  // THEN: the container's own binding is iterated there too, in the first response
  expect(unbound).toContain('Paris → Milan')
  expect(unbound).toContain('Como → Paris')
  expect(unbound).not.toContain('$leg.')
}

/** A repeat of the legs, unnamed. */
const repeatOfLegs = {
  type: 'container',
  repeat: { record: 'legs' },
  children: [{ type: 'text', element: 'h2', content: '$record.from' }],
}
/** A trip collection page whose `components` vary — the -026 cases. */
const collectionPage = (components: readonly unknown[]): unknown => ({
  name: 'collection-repeat-refusal-app',
  tables: [sluggedTripTable],
  pages: [
    {
      id: 'journey',
      name: 'journey',
      path: '/journeys/:slug',
      meta: { lang: 'en-US', title: 'Trip', description: 'One trip' },
      collection: { table: 'trips', slugField: 'slug' },
      components,
    },
  ],
})
/** A page bound to no record whose `components` vary — the -026 cases. */
const unboundPage = (components: readonly unknown[]): unknown => ({
  name: 'single-container-repeat-refusal-app',
  tables: [sluggedTripTable],
  pages: [
    {
      id: 'trips',
      name: 'trips',
      path: '/trips',
      meta: { lang: 'en-US', title: 'Trips', description: 'Every trip' },
      components,
    },
  ],
})

test.describe('US-PAGES-DATA-COMPONENTS-PAGE-SYSTEM-RECORD-SSR: repeat on a collection page and on a single-mode container', () => {
  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-024: a repeat on a collection page draws one copy per element of the page record, on the server, on PostgreSQL and on SQLite',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a trip collection page addressed by slug, whose `repeat` over
      //        the `legs` json column sits directly under the page
      await startServerWithSchema(tripCollectionApp)

      // WHEN: both trips are written and the collection page is read on PostgreSQL
      // THEN: the page record's legs are drawn on the server
      await expectTripsRepeatOnTheServer(page)

      // GIVEN: the same config on SQLite, the default database — spawned,
      //        because an in-process worker stays bound to one engine
      await startServerWithSchema(tripCollectionApp, { mode: 'spawn', databaseEngine: 'sqlite' })

      // WHEN: the same trips are written and read on SQLite
      // THEN: SQLite draws the same copies
      await expectTripsRepeatOnTheServer(page)
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-025: a repeat on a container bound to one record of its own iterates that record, on a page bound to another record and on a page bound to none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a container bound with `{ table, mode: single, filter }` to the
      //        weekend trip, whose `repeat` names the `legs` of THAT record —
      //        placed on the Alps trip's collection page, and on a page bound
      //        to no record at all
      await startServerWithSchema(tripCollectionApp)
      await seedTrip(page, ALPS)
      await seedTrip(page, WEEKEND)

      // WHEN: the unbound page is opened
      await page.goto('/featured')

      // THEN: the container draws one copy per leg of its own record, and
      //       `$record.` inside a named copy keeps naming that record
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Featured trip')
      expect(await legsIn(page, 'Featured trip')).toEqual([
        'Paris → Milan',
        'Milan → Como',
        'Como → Paris',
      ])
      await expect(page.getByText('Booked by Noor Haddad')).toHaveCount(3)

      // WHEN: the same container sits on the Alps trip's page
      await page.goto('/journeys/alps-crossing')

      // THEN: it still iterates its own record, never the page's
      expect(await legsIn(page, 'Featured trip')).toEqual([
        'Paris → Milan',
        'Milan → Como',
        'Como → Paris',
      ])
      await expect(
        page.getByRole('region', { name: 'Featured trip' }).getByText('Booked by Ada Martin')
      ).toHaveCount(0)

      // GIVEN: the same config on SQLite, the default database
      await startServerWithSchema(tripCollectionApp, { mode: 'spawn', databaseEngine: 'sqlite' })
      await seedTrip(page, ALPS)
      await seedTrip(page, WEEKEND)

      // WHEN / THEN: SQLite draws the container's own legs in the first response
      const html = await (await page.request.get('/featured')).text()
      expect(html).toContain('Paris → Milan')
      expect(html).toContain('Milan → Como')
      expect(html).toContain('Como → Paris')
      expect(html).not.toContain('$leg.')
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-026: a repeat inside a row template is still refused on a collection page and under a single-mode container, while the same repeat directly in either position boots',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: on a collection page, a repeat nested in a component that reads
      //        rows of its own — there `$record.` is the ROW, not the page's trip
      // WHEN: the config is booted
      // THEN: it is refused, and the refusal names the row template
      const inCollectionRows = await bootRefusal(
        startServerWithSchema,
        collectionPage([
          { type: 'container', dataSource: { table: 'trips' }, children: [repeatOfLegs] },
        ])
      )
      expect(inCollectionRows).toMatch(/inside a row template/i)

      // GIVEN: a single-mode container carrying a repeat, itself inside a
      //        list's row template
      // WHEN / THEN: refused the same way — its record is one per row
      const inListRows = await bootRefusal(
        startServerWithSchema,
        unboundPage([
          {
            type: 'container',
            dataSource: { table: 'trips' },
            children: [
              {
                ...repeatOfLegs,
                dataSource: {
                  table: 'trips',
                  mode: 'single',
                  filter: [{ field: 'slug', operator: 'eq', value: 'alps-crossing' }],
                },
              },
            ],
          },
        ])
      )
      expect(inListRows).toMatch(/inside a row template/i)

      // AND — the positive controls: directly under the collection page, and
      //       on a single-mode container directly on a page, the repeat boots
      expect(await bootRefusal(startServerWithSchema, collectionPage([repeatOfLegs]))).toBe('')
      expect(
        await bootRefusal(
          startServerWithSchema,
          unboundPage([
            {
              ...repeatOfLegs,
              dataSource: {
                table: 'trips',
                mode: 'single',
                filter: [{ field: 'slug', operator: 'eq', value: 'alps-crossing' }],
              },
            },
          ])
        )
      ).toBe('')
    }
  )

  test(
    'APP-PAGES-SYSTEM-RECORD-SSR-027: visibility.item gates a copy on the server on a collection page and under a single-mode container, left out of the HTML of every other copy',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: both rails draw a "Last leg home" badge gated on `to: Paris`;
      //        the Alps trip has no leg to Paris, the weekend trip one
      await startServerWithSchema(tripCollectionApp)
      await seedTrip(page, ALPS)
      await seedTrip(page, WEEKEND)

      // WHEN: the Alps trip's collection page is read as the server sent it
      const html = await (await page.request.get('/journeys/alps-crossing')).text()

      // THEN: both rails drew their copies (positive control), and the badge
      //       is in the HTML once — in the weekend trip's last copy alone
      expect(html).toContain('Lyon → Turin')
      expect(html).toContain('Como → Paris')
      expect(occurrences(html, 'Last leg home')).toBe(1)

      // AND: the rendered page places it in the featured rail, on its last leg
      await page.goto('/journeys/alps-crossing')
      await expect(
        page.getByRole('region', { name: 'Legs' }).getByText('Last leg home')
      ).toHaveCount(0)
      await expect(
        page.getByRole('region', { name: 'Featured trip' }).getByText('Last leg home')
      ).toHaveCount(1)

      // WHEN: the weekend trip's own collection page is read
      const weekend = await (await page.request.get('/journeys/milan-weekend')).text()

      // THEN: its page rail and its featured rail each gate their own last leg —
      //       twice in all, never on the legs bound for Milan or Como
      expect(weekend).toContain('Paris → Milan')
      expect(occurrences(weekend, 'Last leg home')).toBe(2)
    }
  )
})
