/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer, type Server } from 'node:http'
import { test, expect } from '@/specs/fixtures'
import { findRunSteps, getLatestRunByName } from '@/specs/fixtures/automations'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the `http/readPage` operator
 *
 * User Story: US-AUTOMATIONS-ACTIONS-HTTP-READ-PAGE
 * Source: src/domain/models/app/automations/actions/http/read-page.ts
 *
 * A newsroom reads the article a webhook links to, to summarise it. The web is a
 * site double inside the test (ephemeral port), serving an article, a redirect
 * to it, plain text, a PDF, oversized pages, a redirect chain, a page that never
 * answers and a missing one, plus an "intranet" double on another port that a
 * public page must never be allowed to reach.
 */

test.use({ serverMode: 'inprocess' })

const ARTICLE = `<!doctype html>
<html><head><title>L'atelier Lefort ouvre à Nantes</title>
<style>body { color: red }</style>
<script>document.write('tracking pixel')</script></head>
<body><nav><a href="/">Accueil</a></nav>
<article><h1>L'atelier Lefort ouvre à Nantes</h1>
<p>Le menuisier ouvre un atelier de 400&nbsp;m² quai de la Fosse.</p>
<p>Douze emplois sont prévus d'ici &laquo;&#160;l'été&#160;&raquo;.</p></article>
<noscript>Activez JavaScript</noscript><template><p>gabarit</p></template>
<svg><text>logo</text></svg></body></html>`

/** One site double: its origin, the paths it was asked, and a stop. */
interface SiteDouble {
  readonly origin: string
  readonly port: number
  readonly asked: () => readonly string[]
  readonly stop: () => Promise<void>
}

type Route = (path: string) => { status: number; type: string; body: string; location?: string }

/** Start a site whose answers `route` decides; `/hang` never answers. */
async function startSite(route: Route): Promise<SiteDouble> {
  const asked: string[] = []
  const server: Server = createServer((req, res) => {
    const path = req.url ?? '/'
    asked.push(path)
    if (path === '/hang') return
    const answer = route(path)
    res.writeHead(answer.status, {
      'Content-Type': answer.type,
      ...(answer.location === undefined ? {} : { Location: answer.location }),
    })
    res.end(answer.body)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('site did not bind')
  return {
    origin: `http://127.0.0.1:${String(address.port)}`,
    port: address.port,
    asked: () => [...asked],
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

const html = (body: string) => ({ status: 200, type: 'text/html; charset=utf-8', body })

/** The newsroom's public site; `intranet` is the origin a redirect must not reach. */
const newsSite =
  (intranet: string): Route =>
  (path) => {
    const hop = /^\/r(\d)$/.exec(path)
    if (hop !== null) {
      const n = Number(hop[1])
      return {
        status: 302,
        type: 'text/plain',
        body: '',
        location: n < 7 ? `/r${String(n + 1)}` : '/article',
      }
    }
    switch (path) {
      case '/article':
        return html(ARTICLE)
      case '/go':
        return { status: 301, type: 'text/plain', body: '', location: '/article' }
      case '/to-intranet':
        return { status: 302, type: 'text/plain', body: '', location: `${intranet}/payroll` }
      case '/plain.txt':
        return {
          status: 200,
          type: 'text/plain; charset=utf-8',
          body: 'Ligne 1\n  Ligne 2 avec  espaces',
        }
      case '/brochure.pdf':
        return { status: 200, type: 'application/pdf', body: '%PDF-1.7 brochure' }
      case '/huge':
        return html(`<p>${'mot '.repeat(400_000)}</p>`)
      case '/many':
        return html(`<div>${'<i></i>'.repeat(200_001)}</div>`)
      case '/control':
        return html('<title>Note</title><p>Code porte\u0007 4412</p>')
      default:
        return { status: 404, type: 'text/html', body: '<h1>Page introuvable</h1>' }
    }
  }

/** The newsroom: a read on the link a webhook sends, and a lenient read whose status a later step records. */
const newsroomApp = {
  name: 'newsroom',
  tables: [
    {
      id: 1,
      name: 'reads',
      fields: [{ id: 1, name: 'outcome', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'read-link',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'readPost',
          type: 'http' as const,
          operator: 'readPage' as const,
          props: {
            url: '{{trigger.data.body.link}}',
            maxBytes: 1_048_576,
            timeout: 1000,
          },
        },
      ],
    },
    {
      name: 'read-many',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'readPost',
          type: 'http' as const,
          operator: 'readPage' as const,
          props: { url: '{{trigger.data.body.link}}', maxBytes: 5_242_880 },
        },
      ],
    },
    {
      name: 'read-lenient',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'readPost',
          type: 'http' as const,
          operator: 'readPage' as const,
          continueOnError: true,
          props: { url: '{{trigger.data.body.link}}' },
        },
        {
          name: 'recordOutcome',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'reads', data: { outcome: '{{steps.readPost.status}}' } },
        },
      ],
    },
  ],
}

type Fixtures = { request: APIRequestContext; executeQuery: ExecuteQueryFn }

/** Read `link` through `automation`; answers the run and its first step. */
async function readLink(fixtures: Fixtures, link: string, automation = 'read-link') {
  await fixtures.request.post(`/api/automations/${automation}/webhook`, { data: { link } })
  const run = await getLatestRunByName(fixtures.executeQuery, automation)
  const [step] = await findRunSteps(fixtures.executeQuery, run.id)
  return { run, step }
}

/** Boot the two sites and the newsroom; `env` adds to the harness's environment. */
async function openNewsroom(
  startServerWithSchema: ServerFixtures['startServerWithSchema'],
  env: Record<string, string> = {}
) {
  const intranet = await startSite(() => html('<p>Fiches de paie</p>'))
  const site = await startSite(newsSite(intranet.origin))
  // The site is listed by host and port: the global private-outbound lift the harness sets does
  // not reach readPage (DEC-1421). The intranet is never listed.
  await startServerWithSchema(newsroomApp, {
    env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${String(site.port)}`, ...env },
  })
  return {
    site,
    intranet,
    stop: async () => {
      await site.stop()
      await intranet.stop()
    },
  }
}

/** -001: a redirect is followed to the article, answered as its final URL, title and text. */
async function expectArticleRead(fixtures: Fixtures, site: SiteDouble) {
  // WHEN: the webhook links to the short address of the article
  const { run, step } = await readLink(fixtures, `${site.origin}/go`)

  // THEN: the article is read from its final address
  expect(run.status).toBe('completed')
  const output = step?.output as {
    readonly url: string
    readonly status: number
    readonly title: string
    readonly text: string
  }
  expect(output.url).toBe(`${site.origin}/article`)
  expect(output.status).toBe(200)
  expect(output.title).toBe("L'atelier Lefort ouvre à Nantes")

  // AND: its text keeps the paragraphs, each on its own line, entities decoded
  expect(output.text).toContain('Le menuisier ouvre un atelier de 400 m² quai de la Fosse.')
  expect(output.text).toContain("Douze emplois sont prévus d'ici « l'été ».")
  expect(output.text).toMatch(/Fosse\.\n+Douze/)

  // AND: no script, style, noscript, template or svg content is in it
  for (const gone of ['tracking pixel', 'color: red', 'Activez JavaScript', 'gabarit', 'logo']) {
    expect(output.text, gone).not.toContain(gone)
  }
}

/** -003: another type, an oversized page and a page of too many elements fail by name. */
async function expectUnreadablePagesRefused(fixtures: Fixtures, site: SiteDouble) {
  const pdf = await readLink(fixtures, `${site.origin}/brochure.pdf`)
  expect(pdf.step?.status).toBe('failed')
  expect(String(pdf.step?.error)).toContain('application/pdf')

  const huge = await readLink(fixtures, `${site.origin}/huge`)
  expect(huge.step?.status).toBe('failed')
  expect(String(huge.step?.error)).toContain('1048576')

  const many = await readLink(fixtures, `${site.origin}/many`, 'read-many')
  expect(many.step?.status).toBe('failed')
  expect(String(many.step?.error)).toContain('200000')

  // Control: the article itself still reads in the same run of the server
  const article = await readLink(fixtures, `${site.origin}/article`)
  expect(article.step?.status).toBe('completed')
}

/** -004: a sixth redirect is refused and a page that never answers is aborted at the timeout. */
async function expectChainAndHangRefused(fixtures: Fixtures, site: SiteDouble) {
  const chain = await readLink(fixtures, `${site.origin}/r1`)
  expect(chain.step?.status).toBe('failed')
  expect(String(chain.step?.error)).toMatch(/redirect/i)
  expect(site.asked()).not.toContain('/r7')

  const started = Date.now()
  const hang = await readLink(fixtures, `${site.origin}/hang`)
  expect(hang.step?.status).toBe('failed')
  expect(String(hang.step?.error)).toMatch(/1000|timed? ?out/i)
  expect(Date.now() - started).toBeLessThan(10_000)
}

/** -005: a 404 fails the step; under continueOnError a later step reads it as failed. */
async function expectMissingPageFails(fixtures: Fixtures, site: SiteDouble) {
  const strict = await readLink(fixtures, `${site.origin}/gone`)
  expect(strict.step?.status).toBe('failed')
  expect(String(strict.step?.error)).toContain('404')

  const lenient = await readLink(fixtures, `${site.origin}/gone`, 'read-lenient')
  expect(lenient.run.status).toBe('completed-with-errors')
  const rows = await fixtures.executeQuery('SELECT outcome FROM reads')
  expect(rows.rows.map((row: { outcome: string }) => row.outcome)).toEqual(['failed'])
}

/** -006: plain text is answered as written; a control character in HTML is dropped. */
async function expectTextRules(fixtures: Fixtures, site: SiteDouble) {
  const plain = await readLink(fixtures, `${site.origin}/plain.txt`)
  expect((plain.step?.output as { text: string }).text).toBe('Ligne 1\n  Ligne 2 avec  espaces')

  const control = await readLink(fixtures, `${site.origin}/control`)
  expect(control.step?.status).toBe('completed')
  const text = (control.step?.output as { text: string }).text
  expect(text).toContain('Code porte')
  expect(text).toContain('4412')
  expect(text).not.toContain('\u0007')
}

/** A newsroom read whose `url` is written by the author around a value from the webhook (-008). */
const readUnder = (url: string) => ({
  name: 'read-under',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'readPost',
      type: 'http' as const,
      operator: 'readPage' as const,
      props: { url, timeout: 1000 },
    },
  ],
})

/** A site whose two pages each answer after `delayMs`, the first redirecting to the second (-010). */
async function startSlowSite(delayMs: number): Promise<SiteDouble> {
  const asked: string[] = []
  const server: Server = createServer((req, res) => {
    const path = req.url ?? '/'
    asked.push(path)
    setTimeout(() => {
      if (path === '/slow-1') {
        res.writeHead(302, { Location: '/slow-2' })
        res.end()
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end('<title>Lent</title><p>Arrivé</p>')
    }, delayMs)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('site did not bind')
  return {
    origin: `http://127.0.0.1:${String(address.port)}`,
    port: address.port,
    asked: () => [...asked],
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

/** A loopback port nothing listens on (-011): bound once, then closed. */
async function closedPort(): Promise<number> {
  const site = await startSite(() => html(''))
  await site.stop()
  return site.port
}

/** A step error with the host it names (and any port) written as `<host>`, to compare the words around it. */
const wordsAround = (error: unknown): string =>
  String(error).replace(/newsroom-archive\.invalid|127\.0\.0\.1(?::\d+)?/g, '<host>')

test.describe('US-AUTOMATIONS-ACTIONS-HTTP-READ-PAGE: Read a web page as text', () => {
  test(
    'APP-AUTOMATION-ACTION-HTTP-READ-PAGE-001: A read step follows a redirect to an article and answers its final URL, its title and its text with the script, style and navigation markup gone and its paragraphs on their own lines',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the newsroom and its public site
      const sites = await openNewsroom(startServerWithSchema)
      try {
        // WHEN: the webhook links to the short address of the article
        // THEN: the article is answered as its final URL, title and text
        await expectArticleRead({ request, executeQuery }, sites.site)
      } finally {
        await sites.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-READ-PAGE-002: A URL on a private address, and a public page redirecting to one, are refused naming the reason, and the private address is never requested',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a host keeping the private-address rule, which lifts it for the public site's port only
      const intranet = await startSite(() => html('<p>Fiches de paie</p>'))
      const site = await startSite(newsSite(intranet.origin))
      try {
        await startServerWithSchema(newsroomApp, {
          env: {
            SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
            SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${String(site.port)}`,
          },
        })
        const fixtures = { request, executeQuery }

        // WHEN: the webhook links to the intranet directly
        const direct = await readLink(fixtures, `${intranet.origin}/payroll`)

        // THEN: the step is refused for the private address
        expect(direct.step?.status).toBe('failed')
        expect(String(direct.step?.error)).toMatch(/private|loopback|blocked/i)

        // WHEN: a public page redirects to the intranet
        const hop = await readLink(fixtures, `${site.origin}/to-intranet`)

        // THEN: the redirect hop is refused before it is followed
        expect(hop.step?.status).toBe('failed')
        expect(String(hop.step?.error)).toMatch(/private|loopback|blocked/i)
        expect(site.asked()).toContain('/to-intranet')
        expect(intranet.asked()).toEqual([])

        // AND: the public site's own article still reads (control)
        expect((await readLink(fixtures, `${site.origin}/article`)).step?.status).toBe('completed')
      } finally {
        await site.stop()
        await intranet.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-READ-PAGE-003: A PDF answer fails the step naming its type, a page past `maxBytes` fails naming the bound, and a page of more than 200000 elements fails naming that bound',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the newsroom and its public site
      const sites = await openNewsroom(startServerWithSchema)
      try {
        // WHEN: a PDF, an oversized page and a page of too many elements are read
        // THEN: each fails by its type or bound, while the article still reads
        await expectUnreadablePagesRefused({ request, executeQuery }, sites.site)
      } finally {
        await sites.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-READ-PAGE-004: A sixth redirect is refused, and a page that never answers is aborted at `timeout`, each failing the step by name',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the newsroom and its public site
      const sites = await openNewsroom(startServerWithSchema)
      try {
        // WHEN: a seven-hop redirect chain and a page that never answers are read
        // THEN: the sixth redirect is refused and the hang is aborted at the timeout
        await expectChainAndHangRefused({ request, executeQuery }, sites.site)
      } finally {
        await sites.stop()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-HTTP-READ-PAGE-005: A 404 page fails the step naming the status; with `continueOnError` the run goes on and a later step reads the step's status as failed",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the newsroom and its public site
      const sites = await openNewsroom(startServerWithSchema)
      try {
        // WHEN: a missing page is read strictly, then leniently
        // THEN: the strict read fails on 404 and the lenient run records the step as failed
        await expectMissingPageFails({ request, executeQuery }, sites.site)
      } finally {
        await sites.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-READ-PAGE-006: A plain-text page is answered as written, and a control character inside an HTML page is dropped from the text rather than failing the read',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the newsroom and its public site
      const sites = await openNewsroom(startServerWithSchema)
      try {
        // WHEN: a plain-text page and an HTML page holding a control character are read
        // THEN: the text is answered as written and the control character is dropped
        await expectTextRules({ request, executeQuery }, sites.site)
      } finally {
        await sites.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-READ-PAGE-007: A page host outside SOVRIUM_EGRESS_ALLOW_HOSTS is refused naming the host before it is requested',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a host whose outbound allow-list names only the newsroom's CDN
      const sites = await openNewsroom(startServerWithSchema, {
        SOVRIUM_EGRESS_ALLOW_HOSTS: 'cdn.newsroom.example',
      })
      try {
        // WHEN: the webhook links to the public site
        const { step } = await readLink({ request, executeQuery }, `${sites.site.origin}/article`)

        // THEN: the step fails naming the host, which was never requested
        expect(step?.status).toBe('failed')
        expect(String(step?.error)).toContain('127.0.0.1')
        expect(sites.site.asked()).toEqual([])
      } finally {
        await sites.stop()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-HTTP-READ-PAGE-008: A value from run data written after the site's address in `url` is percent-encoded for its position, so the read stays on the written host and never reaches another",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the public site and the intranet, both lifted from the private rule by host
      // and port, so only the address's encoding keeps a read on the host the author wrote
      const intranet = await startSite(() => html('<p>Fiches de paie</p>'))
      const site = await startSite(newsSite(intranet.origin))
      try {
        await startServerWithSchema(
          {
            ...newsroomApp,
            automations: [readUnder(`${site.origin}{{trigger.data.body.suffix}}`)],
          },
          {
            env: {
              SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${String(site.port)},127.0.0.1:${String(intranet.port)}`,
            },
          }
        )

        // WHEN: the webhook's suffix is written as an address of its own
        await request.post('/api/automations/read-under/webhook', {
          data: { suffix: `@127.0.0.1:${String(intranet.port)}/payroll` },
        })

        // THEN: the read never reaches the intranet, and no page of it is answered
        const run = await getLatestRunByName(executeQuery, 'read-under')
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(intranet.asked()).toEqual([])
        expect(JSON.stringify(step?.output ?? null)).not.toContain('Fiches de paie')
      } finally {
        await site.stop()
        await intranet.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-READ-PAGE-009: Under SOVRIUM_ALLOW_PRIVATE_OUTBOUND a read of a loopback host not listed in SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS is refused and never requested, while a listed one is read',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a host lifting the private rule for every outbound call, and listing the public site
      const sites = await openNewsroom(startServerWithSchema, {
        SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1',
      })
      try {
        const fixtures = { request, executeQuery }

        // WHEN: the webhook links to the intranet, which no list names
        const { step } = await readLink(fixtures, `${sites.intranet.origin}/payroll`)

        // THEN: the step is refused and the intranet never asked
        expect(step?.status).toBe('failed')
        expect(sites.intranet.asked()).toEqual([])

        // AND: the listed site still reads (control)
        expect((await readLink(fixtures, `${sites.site.origin}/article`)).step?.status).toBe(
          'completed'
        )
      } finally {
        await sites.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-READ-PAGE-010: `timeout` bounds the whole read: two redirects each answering within it but together past it fail the step at the timeout',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a site whose redirect and page each answer after 700 ms, read with a 1 s timeout
      const slow = await startSlowSite(700)
      try {
        await startServerWithSchema(newsroomApp, {
          env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${String(slow.port)}` },
        })

        // WHEN: the webhook links to the redirect
        const started = Date.now()
        const { step } = await readLink({ request, executeQuery }, `${slow.origin}/slow-1`)

        // THEN: the read fails on its timeout, within about the second it was given
        expect(step?.status).toBe('failed')
        expect(String(step?.error)).toMatch(/1000|timed? ?out/i)
        expect(Date.now() - started).toBeLessThan(5000)
      } finally {
        await slow.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-READ-PAGE-011: A host that does not resolve, one the private rule refuses and one refusing the connection fail the step with the same message, naming the host',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a closed loopback port listed by host and port, and the private rule
      // otherwise kept (an in-process reboot keeps the harness's lift: blank it)
      const closed = await closedPort()
      const intranet = await startSite(() => html('<p>Fiches de paie</p>'))
      try {
        await startServerWithSchema(newsroomApp, {
          env: {
            SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
            SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${String(closed)}`,
          },
        })
        const fixtures = { request, executeQuery }

        // WHEN: the webhook links to a name that does not resolve, the intranet, and the closed port
        const unresolved = await readLink(fixtures, 'http://newsroom-archive.invalid/2026')
        const refused = await readLink(fixtures, `${intranet.origin}/payroll`)
        const unanswered = await readLink(fixtures, `http://127.0.0.1:${String(closed)}/feed`)

        // THEN: each step fails, naming its host in the same words
        for (const read of [unresolved, refused, unanswered]) {
          expect(read.step?.status).toBe('failed')
        }
        expect(String(unresolved.step?.error)).toContain('newsroom-archive.invalid')
        expect(String(refused.step?.error)).toContain('127.0.0.1')
        const words = wordsAround(unresolved.step?.error)
        expect(wordsAround(refused.step?.error)).toBe(words)
        expect(wordsAround(unanswered.step?.error)).toBe(words)
        expect(intranet.asked()).toEqual([])
      } finally {
        await intranet.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-READ-PAGE-REGRESSION: the newsroom reads linked pages as text, bounded and guarded',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // One boot serves -001 and -003 to -006; -002 and -007 boot their own host.
      const sites = await openNewsroom(startServerWithSchema)
      const fixtures = { request, executeQuery }
      try {
        await test.step('APP-AUTOMATION-ACTION-HTTP-READ-PAGE-001: the article is read as text', async () => {
          await expectArticleRead(fixtures, sites.site)
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-READ-PAGE-003: unreadable pages fail by name', async () => {
          await expectUnreadablePagesRefused(fixtures, sites.site)
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-READ-PAGE-004: a long chain and a hang are refused', async () => {
          await expectChainAndHangRefused(fixtures, sites.site)
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-READ-PAGE-005: a missing page fails, leniently readable', async () => {
          await expectMissingPageFails(fixtures, sites.site)
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-READ-PAGE-006: text rules for plain text and control characters', async () => {
          await expectTextRules(fixtures, sites.site)
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-READ-PAGE-009: the global private-outbound lift does not reach readPage, a listed host does', async () => {
          // The harness lifts the private rule for every outbound call; only the site is listed.
          const { step } = await readLink(fixtures, `${sites.intranet.origin}/payroll`)
          expect(step?.status).toBe('failed')
          expect(sites.intranet.asked()).toEqual([])
          expect((await readLink(fixtures, `${sites.site.origin}/article`)).step?.status).toBe(
            'completed'
          )
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-READ-PAGE-002: a private address is refused, hop included', async () => {
          await startServerWithSchema(newsroomApp, {
            env: {
              SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
              SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${String(sites.site.port)}`,
            },
            freshDatabase: true,
          })
          const hop = await readLink(fixtures, `${sites.site.origin}/to-intranet`)
          expect(String(hop.step?.error)).toMatch(/private|loopback|blocked/i)
          expect(sites.intranet.asked()).toEqual([])
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-READ-PAGE-011: an unresolved name, a refused private address and a closed port fail in the same words, naming the host', async () => {
          const closed = await closedPort()
          await startServerWithSchema(newsroomApp, {
            env: {
              SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
              SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${String(closed)}`,
            },
            freshDatabase: true,
          })
          const unresolved = await readLink(fixtures, 'http://newsroom-archive.invalid/2026')
          const refused = await readLink(fixtures, `${sites.intranet.origin}/payroll`)
          const unanswered = await readLink(fixtures, `http://127.0.0.1:${String(closed)}/feed`)
          expect(String(unresolved.step?.error)).toContain('newsroom-archive.invalid')
          expect(String(refused.step?.error)).toContain('127.0.0.1')
          const words = wordsAround(unresolved.step?.error)
          expect(wordsAround(refused.step?.error)).toBe(words)
          expect(wordsAround(unanswered.step?.error)).toBe(words)
          expect(sites.intranet.asked()).toEqual([])
        })

        await test.step("APP-AUTOMATION-ACTION-HTTP-READ-PAGE-008: a value written after the site's address in `url` is encoded for its position, so the read never reaches another host", async () => {
          await startServerWithSchema(
            {
              ...newsroomApp,
              automations: [readUnder(`${sites.site.origin}{{trigger.data.body.suffix}}`)],
            },
            {
              env: {
                SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1',
                SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${String(sites.site.port)},127.0.0.1:${String(sites.intranet.port)}`,
              },
              freshDatabase: true,
            }
          )
          await request.post('/api/automations/read-under/webhook', {
            data: { suffix: `@127.0.0.1:${String(sites.intranet.port)}/payroll` },
          })
          const run = await getLatestRunByName(executeQuery, 'read-under')
          const [step] = await findRunSteps(executeQuery, run.id)
          expect(sites.intranet.asked()).toEqual([])
          expect(JSON.stringify(step?.output ?? null)).not.toContain('Fiches de paie')
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-READ-PAGE-010: `timeout` bounds the whole read, two slow hops past it fail at the timeout', async () => {
          const slow = await startSlowSite(700)
          try {
            await startServerWithSchema(newsroomApp, {
              env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${String(slow.port)}` },
              freshDatabase: true,
            })
            const started = Date.now()
            const { step } = await readLink(fixtures, `${slow.origin}/slow-1`)
            expect(step?.status).toBe('failed')
            expect(String(step?.error)).toMatch(/1000|timed? ?out/i)
            expect(Date.now() - started).toBeLessThan(5000)
          } finally {
            await slow.stop()
          }
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-READ-PAGE-007: a host outside the allow-list is refused', async () => {
          await startServerWithSchema(newsroomApp, {
            env: { SOVRIUM_EGRESS_ALLOW_HOSTS: 'cdn.newsroom.example' },
            freshDatabase: true,
          })
          const before = sites.site.asked().length
          const { step } = await readLink(fixtures, `${sites.site.origin}/article`)
          expect(String(step?.error)).toContain('127.0.0.1')
          expect(sites.site.asked()).toHaveLength(before)
        })
      } finally {
        await sites.stop()
      }
    }
  )
})
