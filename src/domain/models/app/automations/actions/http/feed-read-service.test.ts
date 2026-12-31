/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { MAX_SUMMARY_CHARACTERS, readFeedBytes } from './feed-read-service'

const BOUNDS = { maxItems: 100, maxOutputBytes: 33_554_432, url: 'https://news.example/feed' }

const read = (body: string, type = 'application/rss+xml', bounds = BOUNDS) =>
  readFeedBytes(new TextEncoder().encode(body), type, bounds)

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>Atelier &amp; Co</title>
<link>https://atelier.example/</link>
<item><title>Opening</title><link>https://atelier.example/opening</link><guid>a-1</guid>
<pubDate>Mon, 02 Nov 2026 08:30:00 +0100</pubDate>
<description><![CDATA[<p>Ouvre <b>400&nbsp;m²</b></p><script>track()</script><style>p{}</style>]]></description>
<dc:creator>Paul</dc:creator></item>
<item><title>No guid</title><link>https://atelier.example/no-guid</link></item>
<item><title>Nothing</title></item>
</channel></rss>`

describe('readFeedBytes: RSS', () => {
  test('reads the channel and its items into one shape', () => {
    const feed = read(RSS)
    expect(feed.ok).toBe(true)
    if (!feed.ok) return
    expect(feed.title).toBe('Atelier & Co')
    expect(feed.link).toBe('https://atelier.example/')
    expect(feed.items[0]).toEqual({
      id: 'a-1',
      title: 'Opening',
      link: 'https://atelier.example/opening',
      published: '2026-11-02T07:30:00.000Z',
      updated: null,
      summary: 'Ouvre 400 m²',
      author: 'Paul',
    })
  })

  test('takes the link as id without a guid, and null without either', () => {
    const feed = read(RSS)
    expect(feed.ok && feed.items.map((item) => item.id)).toEqual([
      'a-1',
      'https://atelier.example/no-guid',
      null,
    ])
  })

  test('reads an RSS 1.0 feed', () => {
    const rdf = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><channel><title>RDF</title></channel>
<item><title>One</title><link>https://rdf.example/1</link><dc:date>2026-11-01T10:00:00Z</dc:date></item></rdf:RDF>`
    const feed = read(rdf, 'application/rdf+xml')
    expect(feed.ok && feed.items).toEqual([
      expect.objectContaining({
        id: 'https://rdf.example/1',
        published: '2026-11-01T10:00:00.000Z',
      }),
    ])
  })
})

describe('readFeedBytes: Atom', () => {
  test('reads an entry, an html title read once as text, the alternate link', () => {
    const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><title>Duval</title>
<link rel="self" href="https://duval.example/feed"/><link href="https://duval.example/"/>
<entry><id>urn:1</id><title type="html">Rampe &lt;em&gt;sur&lt;/em&gt; &amp;amp; co</title>
<title>ignored</title>
<link rel="enclosure" href="https://duval.example/a.jpg"/><link rel="alternate" href="https://duval.example/rampe"/>
<updated>2026-11-05T09:00:00Z</updated><summary>A &lt;b&gt; is text here</summary>
<author><name>Claire</name></author></entry></feed>`
    const feed = read(atom, 'application/atom+xml')
    expect(feed.ok).toBe(true)
    if (!feed.ok) return
    expect(feed.link).toBe('https://duval.example/')
    expect(feed.items[0]).toMatchObject({
      id: 'urn:1',
      title: 'Rampe sur & co',
      link: 'https://duval.example/rampe',
      updated: '2026-11-05T09:00:00.000Z',
      published: null,
      summary: 'A <b> is text here',
      author: 'Claire',
    })
  })
})

describe('readFeedBytes: refusals and bounds', () => {
  test('refuses a DOCTYPE, expanding nothing', () => {
    const doctype =
      '<!DOCTYPE rss [<!ENTITY x SYSTEM "file:///etc/passwd">]><rss><channel><title>&x;</title></channel></rss>'
    const feed = read(doctype)
    expect(feed.ok ? '' : feed.reason).toContain('DOCTYPE')
  })

  test('refuses a type that is not a feed, naming it, and a document that is no feed', () => {
    expect(read('<html></html>', 'text/html').ok ? '' : 'refused').toBe('refused')
    const page = read('<html></html>', 'text/html; charset=utf-8')
    expect(page.ok ? '' : page.reason).toContain('text/html')
    const other = read('<invoice><n>1</n></invoice>', 'application/xml')
    expect(other.ok ? '' : other.reason).toContain('not an RSS or Atom feed')
  })

  test('keeps the first maxItems and says it was cut', () => {
    const items = Array.from({ length: 12 }, (_, i) => `<item><guid>p-${String(i)}</guid></item>`)
    const feed = read(
      `<rss><channel><title>t</title>${items.join('')}</channel></rss>`,
      'text/xml',
      {
        ...BOUNDS,
        maxItems: 10,
      }
    )
    expect(feed.ok && feed.items.length).toBe(10)
    expect(feed.ok && feed.truncated).toBe(true)
  })

  test('cuts a summary at its bound', () => {
    const long = 'x'.repeat(MAX_SUMMARY_CHARACTERS + 50)
    const feed = read(
      `<rss><channel><title>t</title><item><description>${long}</description></item></channel></rss>`
    )
    expect(feed.ok && feed.items[0]?.summary.length).toBe(MAX_SUMMARY_CHARACTERS)
  })

  test('fails at the item whose output would pass the step output bound', () => {
    const items = Array.from(
      { length: 50 },
      (_, i) =>
        `<item><guid>p-${String(i)}</guid><description>${'y'.repeat(1500)}</description></item>`
    )
    const feed = read(
      `<rss><channel><title>t</title>${items.join('')}</channel></rss>`,
      'text/xml',
      {
        ...BOUNDS,
        maxOutputBytes: 10_000,
      }
    )
    expect(feed.ok ? '' : feed.reason).toMatch(/item 7 .*SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES/)
  })
})

describe('readFeedBytes: titles and links', () => {
  test('titles are read as HTML once, and a summary escaped twice reads as written once', () => {
    const feed = read(`<?xml version="1.0"?><rss version="2.0"><channel>
<title>Atelier &lt;b&gt;Lefort&lt;/b&gt;</title>
<item><guid>s</guid><title><![CDATA[<b>Soldes</b> d'hiver]]></title>
<description>&amp;lt;b&amp;gt;-30 %&amp;lt;/b&amp;gt;</description></item>
<item><guid>p</guid><title>Portes &lt;em&gt;ouvertes&lt;/em&gt; &amp;amp; atelier</title></item>
</channel></rss>`)
    expect(feed.ok).toBe(true)
    if (!feed.ok) return
    expect(feed.title).toBe('Atelier Lefort')
    expect(feed.items.map((item) => item.title)).toEqual([
      "Soldes d'hiver",
      'Portes ouvertes & atelier',
    ])
    expect(feed.items[0]?.summary).toBe('<b>-30 %</b>')
  })

  test('an Atom construct of type xhtml reads as the text of its markup, in order', () => {
    const feed = read(
      `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
<title type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">Ferronnerie <em>Duval</em></div></title>
<entry><id>e-1</id><title type="html">&lt;b&gt;Portail&lt;/b&gt; livré</title>
<content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Un portail en <strong>fer forgé</strong> pour l'école.</p></div></content>
</entry></feed>`,
      'application/atom+xml'
    )
    expect(feed.ok).toBe(true)
    if (!feed.ok) return
    expect(feed.title).toBe('Ferronnerie Duval')
    expect(feed.items[0]?.title).toBe('Portail livré')
    expect(feed.items[0]?.summary).toBe("Un portail en fer forgé pour l'école.")
  })

  test('a link that is not an http or https address reads as null, and so does an id falling back to it', () => {
    const feed = read(`<?xml version="1.0"?><rss version="2.0"><channel>
<title>Morel</title><link>javascript:alert(1)</link>
<item><guid>a</guid><title>A</title><link>data:text/html;base64,PHA+</link></item>
<item><guid>b</guid><title>B</title><link>HTTPS://morel.example/b</link></item>
<item><title>C</title><link>  JavaScript:alert(1)</link></item>
</channel></rss>`)
    expect(feed.ok).toBe(true)
    if (!feed.ok) return
    expect(feed.link).toBeNull()
    expect(feed.items.map((item) => [item.id, item.link])).toEqual([
      ['a', null],
      ['b', 'HTTPS://morel.example/b'],
      [null, null],
    ])
    const atom = read(
      `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>T</title>
<link href="javascript:alert(1)"/><entry><title>E</title><link href="vbscript:x"/></entry></feed>`,
      'application/atom+xml'
    )
    expect(atom.ok && atom.link).toBeNull()
    expect(atom.ok && atom.items[0]?.link).toBeNull()
  })
})
