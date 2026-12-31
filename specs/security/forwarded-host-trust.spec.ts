/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as httpRequest } from 'node:http'
import { connect } from 'node:net'
import { resolve } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

/**
 * E2E specs for the trust placed in `X-Forwarded-Host`.
 *
 * Source: docs/user-stories/as-developer/security/forwarded-host-trust.md
 *
 * ──────────────────────────────────────────────────────────────────────────
 * SECURITY CONTRACT — a forwarding header is believed only behind a proxy the
 * operator declared.
 * ──────────────────────────────────────────────────────────────────────────
 * When `BASE_URL` is unset, the instance derives the address it PRINTS — a
 * page's `$app.origin`, the absolute `og:image` of a cacheable page, a
 * sitemap `<loc>` — from the request. `TRUSTED_PROXY_HOPS` already decides
 * whether `X-Forwarded-For` is believed (default `0`: no proxy, no forwarding
 * header). The host must answer to the same switch: with no proxy declared,
 * `X-Forwarded-Host` / `X-Forwarded-Proto` are whatever the CLIENT typed, and
 * a page sent `Cache-Control: public` carrying that host lets any caller plant
 * their own domain in a shared cache.
 *
 * HARNESS NOTE: Playwright's request context cannot send an arbitrary `Host`,
 * so each request here is a raw `node:http` GET to the fixture's listener with
 * both headers spelled out. The `Host` names `app.acme.localhost` — the name a
 * direct client addressed — and the forged forwarded host names
 * `phish.example`. The addressed name sits in the `.localhost` zone because a
 * loopback server with no `BASE_URL` and no declared proxy answers only the
 * names that resolve to the machine itself (API-SECURITY-FORWARDED-HOST-007).
 */

const ADDRESSED_HOST = 'app.acme.localhost'
const FORGED_HOST = 'phish.example'

interface RawResponse {
  readonly status: number
  readonly headers: Readonly<Record<string, string | string[] | undefined>>
  readonly body: string
}

/** GET `path` on the fixture listener with the given `Host` and forwarding headers. */
const getAddressedAs = async (
  page: Page,
  path: string,
  headers: Readonly<Record<string, string | string[]>>
): Promise<RawResponse> => {
  const target = new URL(path, page.url() === 'about:blank' ? undefined : page.url())
  return new Promise<RawResponse>((resolve, reject) => {
    const outgoing = httpRequest(
      {
        hostname: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method: 'GET',
        headers: { accept: 'text/html', ...headers },
      },
      (incoming) => {
        const chunks: Buffer[] = []
        incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
        incoming.on('end', () =>
          resolve({
            status: incoming.statusCode ?? 0,
            headers: incoming.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        )
        incoming.on('error', reject)
      }
    )
    outgoing.on('error', reject)
    outgoing.end()
  })
}

/** A request whose `Host` is honest and whose forwarding headers are forged. */
const FORGED_FORWARDING = {
  host: ADDRESSED_HOST,
  'x-forwarded-host': FORGED_HOST,
  'x-forwarded-proto': 'https',
} as const

const addressApp = {
  name: 'acme-status',
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Acme status', description: 'Where this status page lives' },
      components: [
        { type: 'text', element: 'h1', props: { id: 'title' }, content: 'Acme status' },
        { type: 'text', element: 'p', props: { id: 'address' }, content: 'Serving $app.origin' },
      ],
    },
    {
      id: 'launch',
      name: 'launch',
      path: '/launch',
      meta: {
        lang: 'en-US',
        title: 'Spring launch',
        description: 'Our spring release, in one page',
        openGraph: {
          type: 'website',
          title: 'Spring launch',
          description: 'Our spring release, in one page',
          image: '/og/spring-launch.png',
        },
      },
      components: [{ type: 'text', element: 'h1', content: 'Spring launch' }],
    },
  ],
} as const

/**
 * The status site plus a release-notes page syndicated as a feed, and a public
 * sign-up form hosted at `/forms/beta-waitlist`: the feed's links, like the
 * page's sharing image, are absolute on the address the request was addressed
 * to when no BASE_URL is declared, and the hosted form page draws on the same
 * address.
 */
const syndicatedApp = {
  ...addressApp,
  tables: [
    {
      id: 1,
      name: 'waitlist',
      fields: [{ id: 1, name: 'email', type: 'email', required: true }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'beta-waitlist',
      title: 'Join the beta waitlist',
      submitTo: { table: 'waitlist' },
      fields: [{ kind: 'table-field', column: 'email', required: true }],
    },
  ],
  pages: [
    ...addressApp.pages,
    {
      id: 'changelog',
      name: 'changelog',
      path: '/changelog',
      components: [],
      markdown: { file: 'release-notes.md' },
      rss: true,
    },
  ],
} as const

/** The headers one declared proxy writes for a visitor of `host` over https. */
const forwardedFor = (host: string) =>
  ({
    host: ADDRESSED_HOST,
    'x-forwarded-host': host,
    'x-forwarded-proto': 'https',
  }) as const

/** Where `release-notes.md` lives: the feed reads it through the content dir. */
const FEED_ENV = {
  SOVRIUM_CONTENT_DIR: resolve(process.cwd(), 'specs/fixtures/content/rss'),
} as const

/** Send one raw HTTP/1.0 request line, with no `Host` header, and read the status. */
const sendWithoutHost = async (page: Page, method: string, path: string): Promise<number> => {
  const target = new URL(page.url())
  return new Promise<number>((resolve, reject) => {
    const socket = connect(Number(target.port), target.hostname, () => {
      socket.write(`${method} ${path} HTTP/1.0\r\nAccept: */*\r\n\r\n`)
    })
    const chunks: Buffer[] = []
    socket.on('data', (chunk: Buffer) => chunks.push(chunk))
    socket.on('end', () => {
      const statusLine = Buffer.concat(chunks).toString('utf8').split('\r\n')[0] ?? ''
      resolve(Number(statusLine.split(' ')[1] ?? 0))
    })
    socket.on('error', reject)
  })
}

/** The lines of the server output that mention `needle`. */
const linesNaming = (output: string, needle: string): readonly string[] =>
  output.split('\n').filter((line) => line.includes(needle))

test.describe('US-SECURITY-FORWARDED-HOST-TRUST: The Address an Instance Prints Ignores Forwarding Headers No Declared Proxy Wrote', () => {
  test(
    'API-SECURITY-FORWARDED-HOST-001: with no trusted proxy, $app.origin prints the Host the request was addressed to, not X-Forwarded-Host',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: no BASE_URL and no TRUSTED_PROXY_HOPS — the zero-config binary
      await startServerWithSchema(addressApp)
      await page.goto('/')

      // WHEN: a client addressing app.acme.test forges a forwarded host and scheme
      const response = await getAddressedAs(page, '/', FORGED_FORWARDING)

      // THEN: the page prints the address it was actually reached on
      expect(response.status).toBe(200)
      expect(response.body).toContain(`Serving http://${ADDRESSED_HOST}`)

      // AND: nothing of the forged host reaches the document
      expect(response.body).not.toContain(FORGED_HOST)
    }
  )

  test(
    'API-SECURITY-FORWARDED-HOST-002: with no trusted proxy, a cached page og:image is made absolute on the Host, not X-Forwarded-Host',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: no BASE_URL and no TRUSTED_PROXY_HOPS; a cacheable page whose
      // sharing image is given as a site path
      await startServerWithSchema(addressApp)
      await page.goto('/launch')

      // WHEN: a client addressing app.acme.test forges a forwarded host
      const response = await getAddressedAs(page, '/launch', FORGED_FORWARDING)

      // THEN: the page is served
      expect(response.status).toBe(200)

      // AND: its sharing image names the Host the request was addressed to
      expect(response.body).toContain(
        `<meta property="og:image" content="http://${ADDRESSED_HOST}/og/spring-launch.png"`
      )
      expect(response.body).not.toContain(FORGED_HOST)
    }
  )

  test(
    'API-SECURITY-FORWARDED-HOST-003: with no trusted proxy, sitemap entries name the Host, not X-Forwarded-Host',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: no BASE_URL and no TRUSTED_PROXY_HOPS
      await startServerWithSchema(addressApp)
      await page.goto('/')

      // WHEN: the sitemap is read with a forged forwarded host
      const response = await getAddressedAs(page, '/sitemap.xml', FORGED_FORWARDING)

      // THEN: every <loc> is on the addressed host
      expect(response.status).toBe(200)
      expect(response.body).toContain(`<loc>http://${ADDRESSED_HOST}/launch</loc>`)
      expect(response.body).not.toContain(FORGED_HOST)
    }
  )

  test(
    'API-SECURITY-FORWARDED-HOST-004: behind a declared proxy, the forwarded host and scheme are honoured',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: one trusted proxy in front of the instance, and still no BASE_URL
      await startServerWithSchema(addressApp, { env: { TRUSTED_PROXY_HOPS: '1' } })
      await page.goto('/')

      // WHEN: the proxy forwards a request for status.acme.example over https
      const response = await getAddressedAs(page, '/', {
        host: ADDRESSED_HOST,
        'x-forwarded-host': 'status.acme.example',
        'x-forwarded-proto': 'https',
      })

      // THEN: the page prints the public address the proxy declared
      expect(response.status).toBe(200)
      expect(response.body).toContain('Serving https://status.acme.example')
    }
  )

  test(
    'API-SECURITY-FORWARDED-HOST-010: behind a declared proxy, the forwarded host and scheme are the entries the declared hops point at, counted from the right, read as one list across repeated headers; a single entry is believed at any count, and a longer list shorter than the hops is not',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: one trusted proxy in front of the instance, and no BASE_URL
      await startServerWithSchema(addressApp, { env: { TRUSTED_PROXY_HOPS: '1' } })
      await page.goto('/')

      // WHEN: the forwarded host and scheme arrive as lists: what the browser
      // sent first, then what the operator's proxy appended
      const listed = await getAddressedAs(page, '/', {
        host: ADDRESSED_HOST,
        'x-forwarded-host': 'mirror.acme.example, status.acme.example',
        'x-forwarded-proto': 'http, https',
      })

      // THEN: the page prints the entries the proxy wrote, nearest the server
      expect(listed.status).toBe(200)
      expect(listed.body).toContain('Serving https://status.acme.example')
      expect(listed.body).not.toContain('mirror.acme.example')

      // WHEN: the same list arrives as two separate header lines
      const repeated = await getAddressedAs(page, '/', {
        host: ADDRESSED_HOST,
        'x-forwarded-host': ['mirror.acme.example', 'status.acme.example'],
        'x-forwarded-proto': ['http', 'https'],
      })

      // THEN: they read as one list, and the proxy's entry is printed
      expect(repeated.status).toBe(200)
      expect(repeated.body).toContain('Serving https://status.acme.example')
      expect(repeated.body).not.toContain('mirror.acme.example')

      // GIVEN: two trusted proxies declared in front of the instance
      await startServerWithSchema(addressApp, {
        env: { TRUSTED_PROXY_HOPS: '2' },
        freshDatabase: true,
      })
      await page.goto('/')

      // WHEN: both proxies wrote their entry: the edge the public host, the
      // inner one the internal name it was reached on
      const twoHops = await getAddressedAs(page, '/', {
        host: ADDRESSED_HOST,
        'x-forwarded-host': 'status.acme.example, edge.internal',
        'x-forwarded-proto': 'https, http',
      })

      // THEN: the entry the outer proxy wrote is printed
      expect(twoHops.status).toBe(200)
      expect(twoHops.body).toContain('Serving https://status.acme.example')

      // WHEN: the inner proxy set each header to one value instead of
      // appending, as nginx, Caddy and Traefik do
      const single = await getAddressedAs(page, '/', {
        host: ADDRESSED_HOST,
        'x-forwarded-host': 'status.acme.example',
        'x-forwarded-proto': 'https',
      })

      // THEN: the single entry is believed, whatever the declared count
      expect(single.status).toBe(200)
      expect(single.body).toContain('Serving https://status.acme.example')

      // GIVEN: three trusted proxies declared in front of the instance
      await startServerWithSchema(addressApp, {
        env: { TRUSTED_PROXY_HOPS: '3' },
        freshDatabase: true,
      })
      await page.goto('/')

      // WHEN: the lists hold two entries, fewer than the three declared hops
      const short = await getAddressedAs(page, '/', {
        host: ADDRESSED_HOST,
        'x-forwarded-host': 'status.acme.example, edge.internal',
        'x-forwarded-proto': 'https, http',
      })

      // THEN: no forwarded host or scheme is believed: the Host, over http
      expect(short.status).toBe(200)
      expect(short.body).toContain(`Serving http://${ADDRESSED_HOST}`)
      expect(short.body).not.toContain('status.acme.example')
      expect(short.body).not.toContain('edge.internal')
    }
  )

  test(
    'API-SECURITY-FORWARDED-HOST-011: on an instance that answers any host and declares no BASE_URL, a public page, a feed and a hosted form page that print the request’s own address are answered private and Vary on the host, and the page served under one host never carries another host’s address; with BASE_URL declared their caching is unchanged',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: one trusted proxy in front of the instance, no BASE_URL, a page
      // with a sharing image, and a release-notes feed
      await startServerWithSchema(syndicatedApp, {
        env: { TRUSTED_PROXY_HOPS: '1', ...FEED_ENV },
      })
      await page.goto('/')

      // WHEN: an anonymous visitor reads the page, then the feed, through the proxy
      const launch = await getAddressedAs(page, '/launch', forwardedFor('status.acme.example'))
      const feed = await getAddressedAs(page, '/feed.xml', forwardedFor('status.acme.example'))

      // THEN: both print the host the proxy forwarded…
      expect(launch.status).toBe(200)
      expect(launch.body).toContain(
        '<meta property="og:image" content="https://status.acme.example/og/spring-launch.png"'
      )
      expect(feed.status).toBe(200)
      expect(feed.body).toContain('https://status.acme.example/changelog')

      // …and no shared cache may keep either one for another host
      for (const [name, response] of [
        ['page', launch],
        ['feed', feed],
      ] as const) {
        const cacheControl = String(response.headers['cache-control'])
        expect(cacheControl, name).toContain('private')
        expect(cacheControl, name).not.toContain('public')
        expect(String(response.headers['vary']).toLowerCase(), name).toContain('host')
      }

      // WHEN: another visitor reads the same page through the proxy for another host
      const other = await getAddressedAs(page, '/launch', forwardedFor('news.acme.example'))

      // THEN: her page carries her host's address, never the first one
      expect(other.status).toBe(200)
      expect(other.body).toContain(
        '<meta property="og:image" content="https://news.acme.example/og/spring-launch.png"'
      )
      expect(other.body).not.toContain('status.acme.example')

      // WHEN: a visitor opens the hosted sign-up form through the proxy
      const form = await getAddressedAs(
        page,
        '/forms/beta-waitlist',
        forwardedFor('status.acme.example')
      )

      // THEN: the form page is kept off shared caches and varies on both address headers
      expect(form.status).toBe(200)
      expect(form.body).toContain('Join the beta waitlist')
      expect(String(form.headers['cache-control'])).toContain('private')
      expect(String(form.headers['cache-control'])).not.toContain('public')
      const formVary = String(form.headers['vary']).toLowerCase()
      expect(formVary).toContain('host')
      expect(formVary).toContain('x-forwarded-host')

      // GIVEN (control): the operator declares the public address
      await startServerWithSchema(syndicatedApp, {
        env: { BASE_URL: 'https://status.acme.example', TRUSTED_PROXY_HOPS: '1', ...FEED_ENV },
        freshDatabase: true,
      })
      await page.goto('/')

      // WHEN: the page and the feed are read through the proxy
      const declaredLaunch = await getAddressedAs(
        page,
        '/launch',
        forwardedFor('status.acme.example')
      )
      const declaredFeed = await getAddressedAs(
        page,
        '/feed.xml',
        forwardedFor('status.acme.example')
      )

      // THEN: they name the declared address and stay shareable, as before
      expect(declaredLaunch.body).toContain(
        '<meta property="og:image" content="https://status.acme.example/og/spring-launch.png"'
      )
      expect(String(declaredLaunch.headers['cache-control'])).toContain('public')
      expect(String(declaredFeed.headers['cache-control'])).toContain('public')

      // AND: the hosted form page keeps its caching, with no address header in its Vary
      const declaredForm = await getAddressedAs(
        page,
        '/forms/beta-waitlist',
        forwardedFor('status.acme.example')
      )
      expect(declaredForm.status).toBe(200)
      expect(String(declaredForm.headers['cache-control'] ?? '')).not.toContain('private')
      expect(String(declaredForm.headers['vary'] ?? '').toLowerCase()).not.toContain(
        'x-forwarded-host'
      )
    }
  )

  // A `Host` that is not a host name — a path, markup, userinfo — is a malformed
  // request (RFC 9112 §3.2: a server MUST answer 400 to a Host with an invalid
  // field value). Every handler refuses it the same way, whatever it does with the address.
  const BOGUS_HOSTS = [
    'evil.example/<img src=x onerror=alert(1)>',
    'intruder@evil.example',
    'evil.example/admin',
  ] as const

  const ADDRESSED_PATHS = ['/', '/launch', '/sitemap.xml', '/robots.txt', '/api/health'] as const

  test(
    'API-SECURITY-FORWARDED-HOST-005: a request whose Host is not a host name is refused as malformed, never answered 500',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the zero-config instance, no BASE_URL and no declared proxy
      await startServerWithSchema(addressApp)
      await page.goto('/')

      for (const path of ADDRESSED_PATHS) {
        // THEN (control): an honest Host is served
        const honest = await getAddressedAs(page, path, { host: ADDRESSED_HOST })
        expect(honest.status, `${path} with an honest Host`).toBe(200)

        for (const host of BOGUS_HOSTS) {
          // WHEN: a client sends a Host that is not a host name
          const response = await getAddressedAs(page, path, { host })

          // THEN: the request is refused as malformed, never as a server failure
          expect.soft(response.status, `${path} with Host ${host}`).toBe(400)

          // AND: nothing of the bogus value is echoed back
          expect.soft(response.body, `${path} with Host ${host}`).not.toContain('evil.example')
        }
      }
    }
  )

  test(
    'API-SECURITY-FORWARDED-HOST-REGRESSION: an instance prints only addresses its own proxy vouched for',
    { tag: ['@regression', '@domain:security'] },
    async ({ page, startServerWithSchema, serverOutput }) => {
      // Eight boots: every one past the first is the proxy depth, the declared origin,
      // the journal of a fresh process or the syndicated app under test.
      test.setTimeout(180_000)

      await startServerWithSchema(addressApp)
      await page.goto('/')

      await test.step('API-SECURITY-FORWARDED-HOST-001: with no trusted proxy, $app.origin prints the Host the request was addressed to, not X-Forwarded-Host', async () => {
        const response = await getAddressedAs(page, '/', FORGED_FORWARDING)
        expect(response.body).toContain(`Serving http://${ADDRESSED_HOST}`)
        expect(response.body).not.toContain(FORGED_HOST)
      })

      await test.step('API-SECURITY-FORWARDED-HOST-002: with no trusted proxy, a cached page og:image is made absolute on the Host, not X-Forwarded-Host', async () => {
        const response = await getAddressedAs(page, '/launch', FORGED_FORWARDING)
        expect(response.body).toContain(
          `<meta property="og:image" content="http://${ADDRESSED_HOST}/og/spring-launch.png"`
        )
        expect(response.body).not.toContain(FORGED_HOST)
      })

      await test.step('API-SECURITY-FORWARDED-HOST-003: with no trusted proxy, sitemap entries name the Host, not X-Forwarded-Host', async () => {
        const response = await getAddressedAs(page, '/sitemap.xml', FORGED_FORWARDING)
        expect(response.body).toContain(`<loc>http://${ADDRESSED_HOST}/launch</loc>`)
        expect(response.body).not.toContain(FORGED_HOST)
      })

      await test.step('API-SECURITY-FORWARDED-HOST-005: a Host that is not a host name answers 400', async () => {
        for (const path of ADDRESSED_PATHS) {
          for (const host of BOGUS_HOSTS) {
            const response = await getAddressedAs(page, path, { host })
            expect(response.status, `${path} with Host ${host}`).toBe(400)
            expect(response.body).not.toContain('evil.example')
          }
        }
      })

      await test.step('API-SECURITY-FORWARDED-HOST-004: behind a declared proxy, the forwarded host and scheme are honoured', async () => {
        await startServerWithSchema(addressApp, { env: { TRUSTED_PROXY_HOPS: '1' } })
        await page.goto('/')
        const response = await getAddressedAs(page, '/', {
          host: ADDRESSED_HOST,
          'x-forwarded-host': 'status.acme.example',
          'x-forwarded-proto': 'https',
        })
        expect(response.body).toContain('Serving https://status.acme.example')
      })

      await test.step('API-SECURITY-FORWARDED-HOST-007: behind a declared proxy, the name the proxy forwards is served', async () => {
        const behindProxy = await getAddressedAs(page, '/', { host: 'status.acme.example' })
        expect(behindProxy.status).toBe(200)
        expect(behindProxy.body).toContain('Acme status')
      })

      await test.step('API-SECURITY-FORWARDED-HOST-010: behind one declared proxy, the forwarded host and scheme are the entries nearest the server, across repeated headers', async () => {
        const listed = await getAddressedAs(page, '/', {
          host: ADDRESSED_HOST,
          'x-forwarded-host': 'mirror.acme.example, status.acme.example',
          'x-forwarded-proto': 'http, https',
        })
        expect(listed.body).toContain('Serving https://status.acme.example')
        expect(listed.body).not.toContain('mirror.acme.example')
        const repeated = await getAddressedAs(page, '/', {
          host: ADDRESSED_HOST,
          'x-forwarded-host': ['mirror.acme.example', 'status.acme.example'],
          'x-forwarded-proto': ['http', 'https'],
        })
        expect(repeated.body).toContain('Serving https://status.acme.example')
        expect(repeated.body).not.toContain('mirror.acme.example')
      })

      await test.step('API-SECURITY-FORWARDED-HOST-010: behind two declared proxies, the outer entry is read and a single entry is believed; behind three, a two-entry list is not', async () => {
        await startServerWithSchema(addressApp, {
          env: { TRUSTED_PROXY_HOPS: '2' },
          freshDatabase: true,
        })
        await page.goto('/')
        const twoHops = await getAddressedAs(page, '/', {
          host: ADDRESSED_HOST,
          'x-forwarded-host': 'status.acme.example, edge.internal',
          'x-forwarded-proto': 'https, http',
        })
        expect(twoHops.body).toContain('Serving https://status.acme.example')
        const single = await getAddressedAs(page, '/', {
          host: ADDRESSED_HOST,
          'x-forwarded-host': 'status.acme.example',
          'x-forwarded-proto': 'https',
        })
        expect(single.body).toContain('Serving https://status.acme.example')
        await startServerWithSchema(addressApp, {
          env: { TRUSTED_PROXY_HOPS: '3' },
          freshDatabase: true,
        })
        await page.goto('/')
        const short = await getAddressedAs(page, '/', {
          host: ADDRESSED_HOST,
          'x-forwarded-host': 'status.acme.example, edge.internal',
          'x-forwarded-proto': 'https, http',
        })
        expect(short.body).toContain(`Serving http://${ADDRESSED_HOST}`)
        expect(short.body).not.toContain('status.acme.example')
      })

      // ── Story: API-SECURITY-FORWARDED-HOST-REGRESSION-3 ──
      {
        await test.step('API-SECURITY-FORWARDED-HOST-REGRESSION-3: an old client that sends no Host is still served', async () => {
          await startServerWithSchema(addressApp, { freshDatabase: true })
          await page.goto('/')
        })

        await test.step('API-SECURITY-FORWARDED-HOST-006: a request that sends no Host header is answered as it would be with a correct Host, never 500', async () => {
          for (const [method, path] of [
            ['OPTIONS', '/'],
            ['GET', '/robots.txt'],
          ] as const) {
            const withHost = await page.request.fetch(new URL(path, page.url()).href, { method })
            expect(await sendWithoutHost(page, method, path)).toBe(withHost.status())
          }
        })

        await test.step('API-SECURITY-FORWARDED-HOST-008: an undeclared proxy is named once in the journal', async () => {
          const { port } = new URL(page.url())
          const warnings = () => linesNaming(serverOutput(), 'TRUSTED_PROXY_HOPS').length
          const before = warnings()
          await getAddressedAs(page, '/', {
            host: `localhost:${port}`,
            'x-forwarded-proto': 'https',
          })
          await getAddressedAs(page, '/', { host: 'status.acme.example' })
          await expect.poll(warnings).toBe(before + 1)
          const latest = linesNaming(serverOutput(), 'TRUSTED_PROXY_HOPS').at(-1)
          expect(latest).toContain('BASE_URL')
          await getAddressedAs(page, '/', {
            host: `localhost:${port}`,
            'x-forwarded-proto': 'https',
          })
          expect(warnings()).toBe(before + 1)
        })

        await test.step('API-SECURITY-FORWARDED-HOST-007: a loopback server with no BASE_URL answers 404 under another name and serves its own', async () => {
          const { port } = new URL(page.url())
          for (const path of ['/', '/sitemap.xml', '/api/health'] as const) {
            const response = await getAddressedAs(page, path, {
              host: `rebind.attacker.example:${port}`,
            })
            expect.soft(response.status, path).toBe(404)
            expect.soft(response.body, path).not.toContain('Acme status')
          }
          for (const host of [
            `localhost:${port}`,
            `127.0.0.1:${port}`,
            `[::1]:${port}`,
            `${ADDRESSED_HOST}:${port}`,
          ]) {
            const response = await getAddressedAs(page, '/', { host })
            expect.soft(response.status, host).toBe(200)
            expect.soft(response.body, host).toContain('Acme status')
          }
        })

        await test.step('API-SECURITY-FORWARDED-HOST-009: with no BASE_URL, robots.txt and the sitemap are no-store and vary on Host', async () => {
          for (const path of ['/robots.txt', '/sitemap.xml'] as const) {
            const response = await getAddressedAs(page, path, { host: ADDRESSED_HOST })
            expect(response.status, path).toBe(200)
            expect(response.body, path).toContain(ADDRESSED_HOST)
            expect(String(response.headers['cache-control']), path).toContain('no-store')
            expect(String(response.headers['vary']).toLowerCase(), path).toContain('host')
          }
        })
      }

      // Reboot: a declared public origin
      {
        await test.step('API-SECURITY-FORWARDED-HOST-007: once BASE_URL declares the public origin, its name is served', async () => {
          await startServerWithSchema(addressApp, {
            env: { BASE_URL: 'https://status.acme.example' },
            freshDatabase: true,
          })
          await page.goto('/')
          const declared = await getAddressedAs(page, '/', { host: 'status.acme.example' })
          expect(declared.status).toBe(200)
          expect(declared.body).toContain('Acme status')
        })

        await test.step('API-SECURITY-FORWARDED-HOST-009: with BASE_URL declared, the sitemap names it and stays cacheable', async () => {
          const declared = await getAddressedAs(page, '/sitemap.xml', {
            host: 'status.acme.example',
          })
          expect(declared.body).toContain('<loc>https://status.acme.example/launch</loc>')
          expect(String(declared.headers['cache-control'])).not.toContain('no-store')
        })
      }

      // ── Story: a page and a feed that print the request's address, behind a proxy ──
      {
        await test.step('API-SECURITY-FORWARDED-HOST-011: with no BASE_URL behind a proxy, the page, the feed and the hosted form page are private and vary on the host', async () => {
          await startServerWithSchema(syndicatedApp, {
            env: { TRUSTED_PROXY_HOPS: '1', ...FEED_ENV },
            freshDatabase: true,
          })
          await page.goto('/')
          const launch = await getAddressedAs(page, '/launch', forwardedFor('status.acme.example'))
          const feed = await getAddressedAs(page, '/feed.xml', forwardedFor('status.acme.example'))
          expect(launch.body).toContain(
            '<meta property="og:image" content="https://status.acme.example/og/spring-launch.png"'
          )
          expect(feed.body).toContain('https://status.acme.example/changelog')
          for (const [name, response] of [
            ['page', launch],
            ['feed', feed],
          ] as const) {
            const cacheControl = String(response.headers['cache-control'])
            expect(cacheControl, name).toContain('private')
            expect(cacheControl, name).not.toContain('public')
            expect(String(response.headers['vary']).toLowerCase(), name).toContain('host')
          }
          const other = await getAddressedAs(page, '/launch', forwardedFor('news.acme.example'))
          expect(other.body).toContain(
            '<meta property="og:image" content="https://news.acme.example/og/spring-launch.png"'
          )
          expect(other.body).not.toContain('status.acme.example')
          const form = await getAddressedAs(
            page,
            '/forms/beta-waitlist',
            forwardedFor('status.acme.example')
          )
          expect(form.status).toBe(200)
          expect(String(form.headers['cache-control'])).toContain('private')
          expect(String(form.headers['vary']).toLowerCase()).toContain('x-forwarded-host')
        })

        await test.step('API-SECURITY-FORWARDED-HOST-011: with BASE_URL declared, the page and the feed stay public and the form page keeps its caching', async () => {
          await startServerWithSchema(syndicatedApp, {
            env: { BASE_URL: 'https://status.acme.example', TRUSTED_PROXY_HOPS: '1', ...FEED_ENV },
            freshDatabase: true,
          })
          await page.goto('/')
          const declaredLaunch = await getAddressedAs(
            page,
            '/launch',
            forwardedFor('status.acme.example')
          )
          const declaredFeed = await getAddressedAs(
            page,
            '/feed.xml',
            forwardedFor('status.acme.example')
          )
          expect(declaredLaunch.body).toContain(
            '<meta property="og:image" content="https://status.acme.example/og/spring-launch.png"'
          )
          expect(String(declaredLaunch.headers['cache-control'])).toContain('public')
          expect(String(declaredFeed.headers['cache-control'])).toContain('public')
          const declaredForm = await getAddressedAs(
            page,
            '/forms/beta-waitlist',
            forwardedFor('status.acme.example')
          )
          expect(declaredForm.status).toBe(200)
          expect(String(declaredForm.headers['cache-control'] ?? '')).not.toContain('private')
          expect(String(declaredForm.headers['vary'] ?? '').toLowerCase()).not.toContain(
            'x-forwarded-host'
          )
        })
      }
    }
  )

  // HTTP/1.0 does not require a `Host` header, and a client that omits one is
  // not malformed — it is old. The listener rebuilds the request URL against its own bind address,
  // so the request routes exactly as it would with a correct `Host`.
  test(
    'API-SECURITY-FORWARDED-HOST-006: a request that sends no Host header is answered as it would be with a correct Host, never 500',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the zero-config instance, no BASE_URL and no declared proxy
      await startServerWithSchema(addressApp)
      await page.goto('/')

      for (const [method, path] of [
        ['OPTIONS', '/'],
        ['GET', '/robots.txt'],
      ] as const) {
        // AND (control): the same request with a correct Host
        const withHost = await page.request.fetch(new URL(path, page.url()).href, { method })
        expect(withHost.status(), `${method} ${path} with a Host`).toBeLessThan(500)

        // WHEN: an HTTP/1.0 client sends it without any Host header
        const status = await sendWithoutHost(page, method, path)

        // THEN: it is answered exactly as the request with a Host was
        expect.soft(status, `${method} ${path} without a Host`).toBe(withHost.status())
      }
    }
  )

  // A browser on the operator's machine can be made to reach a local server
  // under a name an attacker controls: the attacker's domain first resolves to
  // their own server, then to 127.0.0.1, and the page — still on the attacker's
  // origin — reads the local server's answers as same-origin. Every name such a
  // page can use is a name the local server was never meant to serve, so a
  // loopback server with no BASE_URL and no declared proxy answers only the
  // names that point at the machine itself.
  const REBINDING_HOST = 'rebind.attacker.example'

  test(
    'API-SECURITY-FORWARDED-HOST-007: a loopback server with no BASE_URL and no declared proxy answers 404 to a request addressed to any other host name, and serves localhost, 127.0.0.1, [::1] and *.localhost',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the zero-config instance on its loopback bind, no BASE_URL and
      // no declared proxy — the shape of a developer's machine or the desktop app
      await startServerWithSchema(addressApp)
      await page.goto('/')
      const { port } = new URL(page.url())

      for (const path of ['/', '/sitemap.xml', '/api/health'] as const) {
        // WHEN: a request arrives addressed to a name that is not the machine's
        const response = await getAddressedAs(page, path, { host: `${REBINDING_HOST}:${port}` })

        // THEN: it is answered as an address that serves nothing here
        expect.soft(response.status, `${path} addressed to ${REBINDING_HOST}`).toBe(404)
        expect
          .soft(response.body, `${path} addressed to ${REBINDING_HOST}`)
          .not.toContain('Acme status')
      }

      // AND (control): every name that points at the machine itself is served
      for (const host of [
        `localhost:${port}`,
        `127.0.0.1:${port}`,
        `[::1]:${port}`,
        `${ADDRESSED_HOST}:${port}`,
      ]) {
        const response = await getAddressedAs(page, '/', { host })
        expect.soft(response.status, `/ addressed to ${host}`).toBe(200)
        expect.soft(response.body, `/ addressed to ${host}`).toContain('Acme status')
      }

      // AND: once a reverse proxy is declared, the name the proxy forwards is served
      await startServerWithSchema(addressApp, { env: { TRUSTED_PROXY_HOPS: '1' } })
      await page.goto('/')
      const behindProxy = await getAddressedAs(page, '/', { host: 'status.acme.example' })
      expect(behindProxy.status).toBe(200)
      expect(behindProxy.body).toContain('Acme status')

      // AND: once BASE_URL declares the public origin, its name is served too
      await startServerWithSchema(addressApp, { env: { BASE_URL: 'https://status.acme.example' } })
      await page.goto('/')
      const declared = await getAddressedAs(page, '/', { host: 'status.acme.example' })
      expect(declared.status).toBe(200)
      expect(declared.body).toContain('Acme status')
    }
  )

  test(
    'API-SECURITY-FORWARDED-HOST-008: a loopback server with no BASE_URL that receives a request for another host name or one forwarded over https prints one warning naming BASE_URL and TRUSTED_PROXY_HOPS, however many such requests arrive',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, serverOutput }) => {
      // GIVEN: the zero-config instance on its loopback bind, no BASE_URL and
      // no declared proxy — a clean startup banner
      await startServerWithSchema(addressApp)
      await page.goto('/')
      const { port } = new URL(page.url())
      expect(linesNaming(serverOutput(), 'TRUSTED_PROXY_HOPS')).toEqual([])

      // WHEN: a reverse proxy the operator put in front of it, but did not
      // declare, forwards requests over https — and one under the public name
      await getAddressedAs(page, '/', { host: `localhost:${port}`, 'x-forwarded-proto': 'https' })
      await getAddressedAs(page, '/launch', {
        host: `localhost:${port}`,
        'x-forwarded-proto': 'https',
      })
      await getAddressedAs(page, '/', { host: 'status.acme.example' })

      // THEN: the journal names what to set, once
      await expect.poll(() => linesNaming(serverOutput(), 'TRUSTED_PROXY_HOPS').length).toBe(1)
      const [warning] = linesNaming(serverOutput(), 'TRUSTED_PROXY_HOPS')
      expect(warning).toContain('BASE_URL')

      // AND: a later request of the same kind adds no second line
      await getAddressedAs(page, '/', { host: `localhost:${port}`, 'x-forwarded-proto': 'https' })
      await page.goto('/')
      expect(linesNaming(serverOutput(), 'TRUSTED_PROXY_HOPS')).toHaveLength(1)
    }
  )

  test(
    'API-SECURITY-FORWARDED-HOST-009: with no BASE_URL, robots.txt and the sitemap are answered Cache-Control no-store and Vary Host, so no shared cache serves one host the addresses of another',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the zero-config instance, no BASE_URL — robots.txt and the
      // sitemap name whichever host the request was addressed to
      await startServerWithSchema(addressApp)
      await page.goto('/')

      for (const path of ['/robots.txt', '/sitemap.xml'] as const) {
        // WHEN: the file is read
        const response = await getAddressedAs(page, path, { host: ADDRESSED_HOST })

        // THEN: it names the addressed host, and says no cache may keep it
        expect(response.status, path).toBe(200)
        expect(response.body, path).toContain(ADDRESSED_HOST)
        expect(String(response.headers['cache-control']), path).toContain('no-store')
        expect(String(response.headers['vary']).toLowerCase(), path).toContain('host')
      }

      // AND (control): with BASE_URL declared the documents name only it, and
      // stay cacheable
      await startServerWithSchema(addressApp, { env: { BASE_URL: 'https://status.acme.example' } })
      await page.goto('/')
      const declared = await getAddressedAs(page, '/sitemap.xml', { host: 'status.acme.example' })
      expect(declared.body).toContain('<loc>https://status.acme.example/launch</loc>')
      expect(String(declared.headers['cache-control'])).not.toContain('no-store')
    }
  )
})
