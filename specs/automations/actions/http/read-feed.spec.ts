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
 * E2E Tests for the `http/readFeed` operator
 *
 * User Story: US-AUTOMATIONS-ACTIONS-HTTP-READ-FEED
 * Source: src/domain/models/app/automations/actions/http/read-feed.ts
 *
 * A trade association follows its members' news feeds and files each new
 * post. The web is a site double inside the test (ephemeral port) serving an
 * RSS feed, an Atom feed, a feed that grows between two reads, a feed holding
 * a DOCTYPE, an HTML page, an oversized feed and a feed that never answers,
 * plus an "intranet" double on another port that a feed must never reach.
 */

test.use({ serverMode: 'inprocess' })

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>Atelier Lefort</title><link>https://lefort.example/</link>
<item><title>Nouvel atelier quai de la Fosse</title><link>https://lefort.example/fosse</link>
<guid isPermaLink="false">lefort-2026-11-02</guid><pubDate>Mon, 02 Nov 2026 08:30:00 +0100</pubDate>
<description><![CDATA[<p>Le menuisier ouvre <b>400&nbsp;m²</b> à Nantes.</p><script>track()</script>]]></description>
<author>contact@lefort.example (Paul Lefort)</author></item>
<item><title>Portes ouvertes</title><link>https://lefort.example/portes-ouvertes</link>
<pubDate>Fri, 30 Oct 2026 17:00:00 GMT</pubDate><description>Samedi de 10 h à 18 h.</description></item>
</channel></rss>`

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<title>Ferronnerie Duval</title><link rel="alternate" href="https://duval.example/"/>
<id>urn:uuid:duval-news</id><updated>2026-11-05T09:00:00Z</updated>
<entry><title type="html">Rampe &lt;em&gt;sur mesure&lt;/em&gt; livrée</title>
<link rel="alternate" href="https://duval.example/rampe"/><link rel="enclosure" href="https://duval.example/rampe.jpg"/>
<id>urn:uuid:duval-rampe</id><published>2026-11-04T10:15:00+01:00</published>
<updated>2026-11-05T09:00:00Z</updated><summary>Une rampe en acier pour la mairie.</summary>
<author><name>Claire Duval</name></author></entry>
</feed>`

/** A growing feed: its first read lists one post, every later read two. */
const growingFeed = (reads: number) =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>Quincaillerie Morel</title>${
    reads > 1 ? '<item><title>Arrivage de vis inox</title><guid>morel-2</guid></item>' : ''
  }<item><title>Horaires d'hiver</title><guid>morel-1</guid></item></channel></rss>`

const DOCTYPE_FEED = `<?xml version="1.0"?>
<!DOCTYPE rss [<!ENTITY secret SYSTEM "file:///etc/passwd">]>
<rss version="2.0"><channel><title>&secret;</title></channel></rss>`

/** A feed whose titles carry markup, escaped as HTML inside the XML, or in CDATA. */
const MARKUP_RSS = `<?xml version="1.0"?>
<rss version="2.0"><channel>
<title>Atelier &lt;b&gt;Lefort&lt;/b&gt;</title><link>https://lefort.example/</link>
<item><guid>lefort-soldes</guid><title><![CDATA[<b>Soldes</b> d'hiver]]></title>
<link>https://lefort.example/soldes</link>
<description>&amp;lt;b&amp;gt;Jusqu'à -30 %&amp;lt;/b&amp;gt;</description></item>
<item><guid>lefort-portes</guid><title>Portes &lt;em&gt;ouvertes&lt;/em&gt; &amp;amp; atelier</title>
<link>https://lefort.example/portes</link><description>Samedi.</description></item>
</channel></rss>`

/** An Atom feed whose entry says itself in XHTML. */
const XHTML_ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<title type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">Ferronnerie <em>Duval</em></div></title>
<id>urn:uuid:duval-news</id><updated>2026-11-05T09:00:00Z</updated>
<entry><id>urn:uuid:duval-portail</id><title>Portail livré</title>
<content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Un portail en <strong>fer forgé</strong> pour l'école.</p></div></content>
</entry></feed>`

/** A feed whose links are not all web addresses. */
const LINKS_RSS = `<?xml version="1.0"?>
<rss version="2.0"><channel>
<title>Quincaillerie Morel</title><link>javascript:alert(document.cookie)</link>
<item><guid>morel-promo</guid><title>Promotion</title><link>javascript:alert(document.cookie)</link></item>
<item><guid>morel-catalogue</guid><title>Catalogue</title><link>data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==</link></item>
<item><guid>morel-horaires</guid><title>Horaires</title><link>https://morel.example/horaires</link></item>
<item><title>Sans guid</title><link>  JavaScript:alert(1)</link></item>
</channel></rss>`

/**
 * A supplier's RSS feed dating its posts the RSS 2.0 way, RFC 822 with a zone
 * name: three names RFC 822 defines, and `IST`, which it does not and which
 * stands for several zones.
 */
const ZONES_RSS = `<?xml version="1.0"?>
<rss version="2.0"><channel>
<title>Shaker Hardware Co.</title><link>https://shaker-hardware.example/</link>
<item><guid>shaker-hinges</guid><title>Brass hinges back in stock</title><pubDate>Tue, 03 Nov 2026 09:00:00 EST</pubDate></item>
<item><guid>shaker-catalog</guid><title>Winter catalog</title><pubDate>Mon, 02 Nov 2026 16:30:00 PDT</pubDate></item>
<item><guid>shaker-fair</guid><title>Trade fair stand</title><pubDate>Sun, 01 Nov 2026 12:00:00 UT</pubDate></item>
<item><guid>shaker-mumbai</guid><title>Mumbai office opens</title><pubDate>Sat, 31 Oct 2026 10:00:00 IST</pubDate></item>
</channel></rss>`

/** One site double: its origin, the paths it was asked, and a stop. */
interface SiteDouble {
  readonly origin: string
  readonly port: number
  readonly asked: () => readonly string[]
  readonly stop: () => Promise<void>
}

type Answer = { status: number; type: string; body: string; location?: string }

/** Start a site whose answers `route` decides; `/hang` never answers. */
async function startSite(route: (path: string, times: number) => Answer): Promise<SiteDouble> {
  const asked: string[] = []
  const server: Server = createServer((req, res) => {
    const path = req.url ?? '/'
    asked.push(path)
    if (path === '/hang') return
    const answer = route(path, asked.filter((p) => p === path).length)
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

const xml = (type: string, body: string): Answer => ({ status: 200, type, body })

/** The members' sites; `intranet` is the origin a redirect must not reach. */
const memberSites =
  (intranet: string) =>
  (path: string, times: number): Answer => {
    switch (path) {
      case '/lefort.rss':
        return xml('application/rss+xml; charset=utf-8', RSS)
      case '/duval.atom':
        return xml('application/atom+xml', ATOM)
      case '/morel.xml':
        return xml('text/xml', growingFeed(times))
      case '/many.atom':
        return xml(
          'application/atom+xml',
          `<feed xmlns="http://www.w3.org/2005/Atom"><title>Many</title>${Array.from(
            { length: 12 },
            (_, i) =>
              `<entry><id>post-${String(i + 1)}</id><title>Post ${String(i + 1)}</title></entry>`
          ).join('')}</feed>`
        )
      case '/markup.rss':
        return xml('application/rss+xml', MARKUP_RSS)
      case '/xhtml.atom':
        return xml('application/atom+xml', XHTML_ATOM)
      case '/links.rss':
        return xml('application/rss+xml', LINKS_RSS)
      case '/zones.rss':
        return xml('application/rss+xml', ZONES_RSS)
      case '/doctype.rss':
        return xml('application/rss+xml', DOCTYPE_FEED)
      case '/news.html':
        return xml('text/html; charset=utf-8', '<html><title>News</title><p>Not a feed</p></html>')
      case '/huge.rss':
        return xml(
          'application/rss+xml',
          `<rss version="2.0"><channel><title>Huge</title>${'<item><title>x</title></item>'.repeat(60_000)}</channel></rss>`
        )
      case '/to-intranet.rss':
        return { status: 302, type: 'text/plain', body: '', location: `${intranet}/feed.rss` }
      default:
        return { status: 404, type: 'text/plain', body: 'not found' }
    }
  }

/** The association: a read of the feed a webhook names, and a filing of its new posts. */
const associationApp = () => ({
  name: 'trade-association',
  tables: [
    {
      id: 1,
      name: 'posts',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'read-feed',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'readNews',
          type: 'http' as const,
          operator: 'readFeed' as const,
          props: {
            url: '{{trigger.data.body.feed}}',
            maxItems: 10,
            maxBytes: 1_048_576,
            timeout: 1000,
          },
        },
      ],
    },
    {
      name: 'read-feed-quietly',
      confidential: true,
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'readNews',
          type: 'http' as const,
          operator: 'readFeed' as const,
          props: { url: '{{trigger.data.body.feed}}' },
        },
      ],
    },
    {
      name: 'file-new-posts',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'readNews',
          type: 'http' as const,
          operator: 'readFeed' as const,
          props: { url: '{{trigger.data.body.feed}}' },
        },
        {
          name: 'newPosts',
          type: 'state' as const,
          operator: 'filterNew' as const,
          props: {
            input: '{{readNews.items}}',
            key: 'id',
            namespace: 'members',
            initial: 'emit' as const,
          },
        },
        {
          name: 'filePosts',
          type: 'loop' as const,
          operator: 'each' as const,
          props: {
            items: '{{newPosts.items}}',
            actions: [
              {
                name: 'filePost',
                type: 'record' as const,
                operator: 'create' as const,
                props: { table: 'posts', data: { title: '{{loop.item.title}}' } },
              },
            ],
          },
        },
      ],
    },
  ],
})

type Fixtures = { request: APIRequestContext; executeQuery: ExecuteQueryFn }

/** Read `feed` through `automation`; answers the run and its first step. */
async function readFeed(fixtures: Fixtures, feed: string, automation = 'read-feed') {
  await fixtures.request.post(`/api/automations/${automation}/webhook`, { data: { feed } })
  const run = await getLatestRunByName(fixtures.executeQuery, automation)
  const [step] = await findRunSteps(fixtures.executeQuery, run.id)
  return { run, step }
}

/** Boot the two sites and the association, the members' site listed by host and port. */
async function openAssociation(startServerWithSchema: ServerFixtures['startServerWithSchema']) {
  const intranet = await startSite(() => xml('application/rss+xml', RSS))
  const site = await startSite(memberSites(intranet.origin))
  // Listed by host and port: the global private-outbound lift the harness sets
  // does not reach readFeed, as it does not reach readPage. The intranet is never listed.
  await startServerWithSchema(associationApp(), {
    env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${String(site.port)}` },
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

interface FeedOutput {
  readonly url: string
  readonly title: string
  readonly link: string | null
  readonly count: number
  readonly truncated?: boolean
  readonly items: readonly {
    readonly id: string | null
    readonly title: string
    readonly link: string | null
    readonly published: string | null
    readonly updated: string | null
    readonly summary: string
    readonly author: string | null
  }[]
}

test.describe('US-AUTOMATIONS-ACTIONS-HTTP-READ-FEED: Read Feed', () => {
  test(
    'APP-AUTOMATION-ACTION-HTTP-READ-FEED-001: An RSS feed is answered as its title, link and items, each with an id from its guid, a title, a link, a publication date in UTC and a summary as text without markup',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the association and a member's RSS feed
      const sites = await openAssociation(startServerWithSchema)
      try {
        // WHEN: the feed is read
        const { run, step } = await readFeed(
          { request, executeQuery },
          `${sites.site.origin}/lefort.rss`
        )

        // THEN: the feed's title and link, and its two items in the order listed
        expect(run.status).toBe('completed')
        const output = step?.output as FeedOutput
        expect(output).toMatchObject({
          title: 'Atelier Lefort',
          link: 'https://lefort.example/',
          count: 2,
        })
        expect(output.items.map((item) => item.title)).toEqual([
          'Nouvel atelier quai de la Fosse',
          'Portes ouvertes',
        ])

        // AND: the first item's id is its guid, its date in UTC, its summary
        // text with entities decoded and no script, its author as written
        expect(output.items[0]).toMatchObject({
          id: 'lefort-2026-11-02',
          link: 'https://lefort.example/fosse',
          published: '2026-11-02T07:30:00.000Z',
          summary: 'Le menuisier ouvre 400 m² à Nantes.',
          author: 'contact@lefort.example (Paul Lefort)',
        })
        expect(output.items[0]?.summary).not.toContain('track()')

        // AND: an item without a guid takes its link as id
        expect(output.items[1]).toMatchObject({
          id: 'https://lefort.example/portes-ouvertes',
          published: '2026-10-30T17:00:00.000Z',
        })
      } finally {
        await sites.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-READ-FEED-002: An Atom feed is answered in the same shape as RSS, its id, alternate link, dates, text title, summary and author name read from the entry',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the association and a member's Atom feed
      const sites = await openAssociation(startServerWithSchema)
      try {
        // WHEN: the feed is read
        const { step } = await readFeed(
          { request, executeQuery },
          `${sites.site.origin}/duval.atom`
        )

        // THEN: the entry reads in the RSS item's shape
        const output = step?.output as FeedOutput
        expect(output).toMatchObject({
          title: 'Ferronnerie Duval',
          link: 'https://duval.example/',
          count: 1,
        })
        expect(output.items[0]).toEqual({
          id: 'urn:uuid:duval-rampe',
          title: 'Rampe sur mesure livrée',
          link: 'https://duval.example/rampe',
          published: '2026-11-04T09:15:00.000Z',
          updated: '2026-11-05T09:00:00.000Z',
          summary: 'Une rampe en acier pour la mairie.',
          author: 'Claire Duval',
        })
      } finally {
        await sites.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-READ-FEED-003: A feed read followed by a filterNew step on the item id files only the posts that appeared since the last run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the association filing new posts from a feed that grows between two reads
      const sites = await openAssociation(startServerWithSchema)
      try {
        const feed = `${sites.site.origin}/morel.xml`

        // WHEN: the feed is filed twice, a post having appeared in between
        await request.post('/api/automations/file-new-posts/webhook', { data: { feed } })
        await request.post('/api/automations/file-new-posts/webhook', { data: { feed } })

        // THEN: the first run filed the one post there was, the second only the new one
        await expect
          .poll(async () => {
            const rows = await executeQuery('SELECT title FROM posts ORDER BY id')
            return rows.rows.map((row: { title: string }) => row.title)
          })
          .toEqual(["Horaires d'hiver", 'Arrivage de vis inox'])
      } finally {
        await sites.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-READ-FEED-004: A feed holding a DOCTYPE, an HTML page and a feed past maxBytes each fail the step by name, expanding nothing, and a feed longer than maxItems answers its first items and says it was cut',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the association and its members' sites
      const sites = await openAssociation(startServerWithSchema)
      const fixtures = { request, executeQuery }
      try {
        // WHEN: a feed declaring an entity on a file is read
        const doctype = await readFeed(fixtures, `${sites.site.origin}/doctype.rss`)

        // THEN: it is refused for its DOCTYPE, and no file content is in the step
        expect(doctype.step?.status).toBe('failed')
        expect(String(doctype.step?.error)).toContain('DOCTYPE')
        expect(JSON.stringify(doctype.step)).not.toContain('root:')

        // WHEN: an HTML page and an oversized feed are read
        const page = await readFeed(fixtures, `${sites.site.origin}/news.html`)
        const huge = await readFeed(fixtures, `${sites.site.origin}/huge.rss`)

        // THEN: the page fails naming its type, the feed naming the bound
        expect(page.step?.status).toBe('failed')
        expect(String(page.step?.error)).toContain('text/html')
        expect(huge.step?.status).toBe('failed')
        expect(String(huge.step?.error)).toContain('1048576')

        // WHEN: a feed of twelve entries is read with maxItems 10
        const many = await readFeed(fixtures, `${sites.site.origin}/many.atom`)

        // THEN: its first ten are answered, and the output says it was cut
        const output = many.step?.output as FeedOutput
        expect(output.items.map((item) => item.id)).toEqual(
          Array.from({ length: 10 }, (_, i) => `post-${String(i + 1)}`)
        )
        expect(output).toMatchObject({ count: 10, truncated: true })
      } finally {
        await sites.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-READ-FEED-005: A feed on an unlisted private address, a redirect to one and a feed that never answers fail the step, the first two with the same words naming the host, the last at its timeout, while a confidential automation keeps no feed content in its run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the association, one of whose reads is confidential, beside an
      // intranet it never lists
      const sites = await openAssociation(startServerWithSchema)
      const fixtures = { request, executeQuery }
      try {
        // WHEN: the intranet's feed is read, then a member's feed redirecting to it
        const direct = await readFeed(fixtures, `${sites.intranet.origin}/feed.rss`)
        const hop = await readFeed(fixtures, `${sites.site.origin}/to-intranet.rss`)

        // THEN: both fail, naming the intranet's host in the same words, and
        // the intranet was never asked
        const host = `127.0.0.1:${String(sites.intranet.port)}`
        expect(direct.step?.status).toBe('failed')
        expect(hop.step?.status).toBe('failed')
        expect(String(direct.step?.error)).toContain('127.0.0.1')
        expect(String(hop.step?.error).replaceAll(host, 'HOST')).toBe(
          String(direct.step?.error).replaceAll(host, 'HOST')
        )
        expect(sites.intranet.asked()).toEqual([])

        // WHEN: a feed that never answers is read under a one-second timeout
        const started = Date.now()
        const hang = await readFeed(fixtures, `${sites.site.origin}/hang`)

        // THEN: it fails at the timeout
        expect(hang.step?.status).toBe('failed')
        expect(Date.now() - started).toBeLessThan(10_000)

        // WHEN: a member's feed is read by the confidential automation (control: it reads)
        const read = await readFeed(
          fixtures,
          `${sites.site.origin}/lefort.rss`,
          'read-feed-quietly'
        )

        // THEN: the run completed, and no title of the feed is in its stored rows
        expect(read.run.status).toBe('completed')
        const stored = await executeQuery(
          'SELECT output::text AS output FROM system.automation_run_steps WHERE run_id = $1',
          [read.run.id]
        )
        expect(JSON.stringify(stored.rows)).not.toContain('Nouvel atelier')
      } finally {
        await sites.stop()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-HTTP-READ-FEED-006: The feed's title and each item's title are read as HTML once into text like summaries, a summary escaped twice reads as its literal text and an Atom content of type xhtml reads as its text",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the association and a member whose feed writes markup in its titles
      const sites = await openAssociation(startServerWithSchema)
      try {
        // WHEN: the feed is read
        const { step } = await readFeed(
          { request, executeQuery },
          `${sites.site.origin}/markup.rss`
        )

        // THEN: the feed's title and the items' titles read as text, markup removed
        const output = step?.output as FeedOutput
        expect(output.title).toBe('Atelier Lefort')
        expect(output.items.map((item) => item.title)).toEqual([
          "Soldes d'hiver",
          'Portes ouvertes & atelier',
        ])

        // AND: a summary escaped twice reads as the literal text of one decoding
        expect(output.items[0]?.summary).toBe("<b>Jusqu'à -30 %</b>")

        // WHEN: a feed written in XHTML is read
        const atom = await readFeed({ request, executeQuery }, `${sites.site.origin}/xhtml.atom`)

        // THEN: its title and its entry's content read as their text
        const xhtml = atom.step?.output as FeedOutput
        expect(xhtml.title).toBe('Ferronnerie Duval')
        expect(xhtml.items[0]?.summary).toBe("Un portail en fer forgé pour l'école.")
      } finally {
        await sites.stop()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-HTTP-READ-FEED-007: A feed's link and an item's link that are not http or https addresses are answered as null, and an item with no guid and no such link has a null id",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the association and a member whose feed links to script and data addresses
      const sites = await openAssociation(startServerWithSchema)
      try {
        // WHEN: the feed is read
        const { run, step } = await readFeed(
          { request, executeQuery },
          `${sites.site.origin}/links.rss`
        )

        // THEN: the read completes, and the feed's own link is null
        expect(run.status).toBe('completed')
        const output = step?.output as FeedOutput
        expect(output.link).toBeNull()

        // AND: only the web address survives among the items' links
        expect(output.items.map((item) => [item.id, item.link])).toEqual([
          ['morel-promo', null],
          ['morel-catalogue', null],
          ['morel-horaires', 'https://morel.example/horaires'],
          [null, null],
        ])
        expect(JSON.stringify(output)).not.toMatch(/javascript:|data:text/i)
      } finally {
        await sites.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-READ-FEED-008: An RSS date written with a zone name RFC 822 defines (EST, PDT, UT) is read as that instant in UTC, and one written with another zone name reads as null',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the association and a supplier whose feed dates its posts with zone names
      const sites = await openAssociation(startServerWithSchema)
      try {
        // WHEN: the feed is read
        const { run, step } = await readFeed(
          { request, executeQuery },
          `${sites.site.origin}/zones.rss`
        )

        // THEN: the read completes with every item, and each RFC 822 zone name
        // is read at its offset, while IST, which names several zones, is not guessed
        expect(run.status).toBe('completed')
        const output = step?.output as FeedOutput
        expect(output.items.map((item) => [item.id, item.published])).toEqual([
          ['shaker-hinges', '2026-11-03T14:00:00.000Z'],
          ['shaker-catalog', '2026-11-02T23:30:00.000Z'],
          ['shaker-fair', '2026-11-01T12:00:00.000Z'],
          ['shaker-mumbai', null],
        ])
      } finally {
        await sites.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-READ-FEED-REGRESSION: an association reads its members feeds into one shape, files only new posts, and refuses what is not a feed or not reachable',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // One boot serves every step: the association and its members' sites
      const sites = await openAssociation(startServerWithSchema)
      const fixtures = { request, executeQuery }
      try {
        await test.step('APP-AUTOMATION-ACTION-HTTP-READ-FEED-001: an RSS feed reads into items', async () => {
          const { step } = await readFeed(fixtures, `${sites.site.origin}/lefort.rss`)
          const output = step?.output as FeedOutput
          expect(output.items[0]).toMatchObject({
            id: 'lefort-2026-11-02',
            published: '2026-11-02T07:30:00.000Z',
            summary: 'Le menuisier ouvre 400 m² à Nantes.',
          })
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-READ-FEED-002: an Atom feed reads into the same shape', async () => {
          const { step } = await readFeed(fixtures, `${sites.site.origin}/duval.atom`)
          expect((step?.output as FeedOutput).items[0]).toMatchObject({
            id: 'urn:uuid:duval-rampe',
            title: 'Rampe sur mesure livrée',
            author: 'Claire Duval',
          })
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-READ-FEED-003: only new posts are filed', async () => {
          const feed = `${sites.site.origin}/morel.xml`
          await request.post('/api/automations/file-new-posts/webhook', { data: { feed } })
          await request.post('/api/automations/file-new-posts/webhook', { data: { feed } })
          await expect
            .poll(async () => {
              const rows = await executeQuery('SELECT title FROM posts ORDER BY id')
              return rows.rows.map((row: { title: string }) => row.title)
            })
            .toEqual(["Horaires d'hiver", 'Arrivage de vis inox'])
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-READ-FEED-004: a DOCTYPE is refused and a long feed is cut', async () => {
          const doctype = await readFeed(fixtures, `${sites.site.origin}/doctype.rss`)
          expect(String(doctype.step?.error)).toContain('DOCTYPE')
          const many = await readFeed(fixtures, `${sites.site.origin}/many.atom`)
          expect(many.step?.output).toMatchObject({ count: 10, truncated: true })
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-READ-FEED-006: titles read as HTML once, and an xhtml content as its text', async () => {
          const output = (await readFeed(fixtures, `${sites.site.origin}/markup.rss`)).step
            ?.output as FeedOutput
          expect(output.title).toBe('Atelier Lefort')
          expect(output.items.map((item) => item.title)).toEqual([
            "Soldes d'hiver",
            'Portes ouvertes & atelier',
          ])
          expect(output.items[0]?.summary).toBe("<b>Jusqu'à -30 %</b>")
          const xhtml = (await readFeed(fixtures, `${sites.site.origin}/xhtml.atom`)).step
            ?.output as FeedOutput
          expect(xhtml.title).toBe('Ferronnerie Duval')
          expect(xhtml.items[0]?.summary).toBe("Un portail en fer forgé pour l'école.")
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-READ-FEED-007: a link that is not an http or https address reads as null', async () => {
          const { run, step } = await readFeed(fixtures, `${sites.site.origin}/links.rss`)
          expect(run.status).toBe('completed')
          const output = step?.output as FeedOutput
          expect(output.link).toBeNull()
          expect(output.items.map((item) => [item.id, item.link])).toEqual([
            ['morel-promo', null],
            ['morel-catalogue', null],
            ['morel-horaires', 'https://morel.example/horaires'],
            [null, null],
          ])
          expect(JSON.stringify(output)).not.toMatch(/javascript:|data:text/i)
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-READ-FEED-008: an RSS date with an RFC 822 zone name is read, another zone name is null', async () => {
          const output = (await readFeed(fixtures, `${sites.site.origin}/zones.rss`)).step
            ?.output as FeedOutput
          expect(output.items.map((item) => item.published)).toEqual([
            '2026-11-03T14:00:00.000Z',
            '2026-11-02T23:30:00.000Z',
            '2026-11-01T12:00:00.000Z',
            null,
          ])
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-READ-FEED-005: an unlisted private host is refused, never asked', async () => {
          const direct = await readFeed(fixtures, `${sites.intranet.origin}/feed.rss`)
          expect(direct.step?.status).toBe('failed')
          expect(sites.intranet.asked()).toEqual([])
        })
      } finally {
        await sites.stop()
      }
    }
  )
})
