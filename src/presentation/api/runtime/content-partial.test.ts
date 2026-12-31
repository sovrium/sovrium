/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DENSITY_HEADER,
  NEEDS_CLIENT_HEADER,
  PARTIAL_ECHO_HEADER,
  PARTIAL_HEADER,
  TITLE_HEADER,
  documentLoadsClientScript,
  extractDocumentTitle,
  extractElementsByAttribute,
  extractRegionElement,
  extractSurfaceContent,
  findRegionOpening,
  insertAtRegionEnd,
  isPartialRequest,
  openingTagsCarrying,
  partialEchoHeaders,
} from './content-partial'
import type { Context } from 'hono'

describe('extractDocumentTitle', () => {
  test('returns the title percent-encoded, ready for a latin1 header', () => {
    const html = '<html><head><title>Sovrium — Organisation</title></head><body></body></html>'
    const encoded = extractDocumentTitle(html)
    expect(encoded).toBeDefined()
    expect(decodeURIComponent(encoded ?? '')).toBe('Sovrium — Organisation')
  })

  test('encodes a non-latin1 title rather than letting it reach the wire raw', () => {
    // The whole reason the header is encoded: a raw `è` throws when the header
    // is SET, which would turn a French page title into a 500 on the partial.
    const encoded = extractDocumentTitle('<html><head><title>Paramètres</title></head></html>')
    expect(encoded).not.toContain('è')
    expect(decodeURIComponent(encoded ?? '')).toBe('Paramètres')
  })

  test('decodes the entities SSR escaped, so a swap and a cold load agree', () => {
    const encoded = extractDocumentTitle('<html><head><title>Ben &amp; Jerry</title></head></html>')
    expect(decodeURIComponent(encoded ?? '')).toBe('Ben & Jerry')
  })

  test('does not double-decode an author-written entity', () => {
    const encoded = extractDocumentTitle('<html><head><title>a &amp;lt; b</title></head></html>')
    expect(decodeURIComponent(encoded ?? '')).toBe('a &lt; b')
  })

  test('tolerates attributes on the title element', () => {
    const encoded = extractDocumentTitle('<html><head><title data-x="1">Records</title></head>')
    expect(decodeURIComponent(encoded ?? '')).toBe('Records')
  })

  test('returns undefined for a document with no title, so no header is sent', () => {
    expect(extractDocumentTitle('<html><head></head><body>hi</body></html>')).toBeUndefined()
  })

  test('returns undefined for an empty title rather than blanking the tab', () => {
    expect(extractDocumentTitle('<html><head><title></title></head></html>')).toBeUndefined()
  })
})

describe('extractSurfaceContent', () => {
  test('extracts the inner HTML of the content region from a full document', () => {
    const html =
      '<!DOCTYPE html><html><body>' +
      '<div class="shell"><aside data-dashboard-aside="true"></aside>' +
      '<div id="admin-surface-content" data-admin-content="true" class="flex">' +
      '<header>Breadcrumb</header><section>Body</section>' +
      '</div></div></body></html>'
    const inner = extractSurfaceContent(html)
    expect(inner).toBe('<header>Breadcrumb</header><section>Body</section>')
  })

  test('handles nested divs inside the content region (balanced walk)', () => {
    const html =
      '<div id="admin-surface-content" data-admin-content="true">' +
      '<div class="a"><div class="b">deep</div></div><div class="c">x</div>' +
      '</div>'
    const inner = extractSurfaceContent(html)
    expect(inner).toBe('<div class="a"><div class="b">deep</div></div><div class="c">x</div>')
  })

  test('does not include the sidebar island or the html wrapper', () => {
    const html =
      '<html><div id="admin-surface-content"><p>surface</p></div>' +
      '<div data-island="command"></div></html>'
    const inner = extractSurfaceContent(html)
    expect(inner).toBe('<p>surface</p>')
    expect(inner).not.toContain('command')
    expect(inner).not.toContain('<html')
  })

  test('returns undefined when the content marker is absent', () => {
    expect(extractSurfaceContent('<html><body>no marker</body></html>')).toBeUndefined()
  })
})

describe('extractRegionElement', () => {
  test('returns the outer element of a div region, opening tag through its close', () => {
    const html = '<body><div id="region" class="x"><p>hi</p></div><footer></footer></body>'
    expect(extractRegionElement(html, 'region')).toBe('<div id="region" class="x"><p>hi</p></div>')
  })

  test('balances a main region by its own tag, not by the divs inside it', () => {
    const html =
      '<body><nav></nav><main id="page" class="p"><div>a</div><div><div>b</div></div></main>' +
      '<footer>f</footer></body>'
    expect(extractRegionElement(html, 'page')).toBe(
      '<main id="page" class="p"><div>a</div><div><div>b</div></div></main>'
    )
  })

  test('balances a main nested inside the main region', () => {
    const html =
      '<main id="page"><section><main class="inner">x</main></section><p>tail</p></main><aside></aside>'
    expect(extractRegionElement(html, 'page')).toBe(
      '<main id="page"><section><main class="inner">x</main></section><p>tail</p></main>'
    )
  })

  test('does not count a longer tag name sharing the prefix as a nested open', () => {
    const html = '<main id="page"><mainline>x</mainline></main><p>after</p>'
    expect(extractRegionElement(html, 'page')).toBe('<main id="page"><mainline>x</mainline></main>')
  })

  test('does not take a data-id attribute for the marker', () => {
    const html = '<div data-id="page">decoy</div><main id="page">real</main>'
    expect(extractRegionElement(html, 'page')).toBe('<main id="page">real</main>')
  })

  test('returns undefined when the marker is missing', () => {
    expect(extractRegionElement('<main id="other">x</main>', 'page')).toBeUndefined()
  })

  test('text spelling the marker is no region: only an opening tag carries an id', () => {
    const html = '<p>write id="page" on it</p><main id="page">real</main>'
    expect(extractRegionElement(html, 'page')).toBe('<main id="page">real</main>')
    expect(extractRegionElement('<p>write id="page" on it</p>', 'page')).toBeUndefined()
  })

  test('with the region’s element named, another element given the same id is not the region', () => {
    // A record's rich text keeps the `id` of each of its tags, and can be drawn before the region.
    const banner = '<div data-page-banner=""><p id="main-content">from a record</p></div>'
    const region = '<main id="main-content" tabindex="-1"><p id="main-content">again</p>x</main>'
    const html = `<body>${banner}${region}<footer></footer></body>`
    expect(extractRegionElement(html, 'main-content', 'main')).toBe(region)
    expect(findRegionOpening(html, 'main-content', 'main')?.start).toBe(html.indexOf('<main'))
    expect(insertAtRegionEnd(html, 'main-content', '<i></i>', 'main')).toBe(
      html.replace('x</main>', 'x<i></i></main>')
    )
    // Unnamed, the first element carrying the id is taken, as for a region any element may be.
    expect(extractRegionElement(html, 'main-content')).toBe(
      '<p id="main-content">from a record</p>'
    )
  })

  test('returns undefined when the region never closes', () => {
    expect(extractRegionElement('<main id="page"><main>x</main>', 'page')).toBeUndefined()
  })
})

describe('partial wire headers', () => {
  // The browser spells these names on its own — it must never import this
  // server module — so the server half is pinned here and the two must agree.
  test('names the headers the client navigation module reads', () => {
    expect(PARTIAL_ECHO_HEADER).toBe(PARTIAL_HEADER)
    expect(TITLE_HEADER).toBe('X-Sovrium-Title')
    expect(DENSITY_HEADER).toBe('X-Sovrium-Density')
    expect(NEEDS_CLIENT_HEADER).toBe('X-Sovrium-Needs-Client')
  })
})

describe('partialEchoHeaders', () => {
  test('echoes the partial and carries the encoded title', () => {
    expect(partialEchoHeaders('<html><head><title>Paramètres</title></head></html>')).toEqual({
      [PARTIAL_ECHO_HEADER]: 'content',
      [TITLE_HEADER]: encodeURIComponent('Paramètres'),
    })
  })

  test('echoes the partial alone when the document declares no title', () => {
    expect(partialEchoHeaders('<html><head></head></html>')).toEqual({
      [PARTIAL_ECHO_HEADER]: 'content',
    })
  })

  test('says the region needs the client script when its document loads it', () => {
    const html = '<html><body><script type="module" src="/assets/client.js"></script></body></html>'
    expect(partialEchoHeaders(html)).toEqual({
      [PARTIAL_ECHO_HEADER]: 'content',
      [NEEDS_CLIENT_HEADER]: '1',
    })
  })
})

// Minimal Context stub exercising the pure header/param detection helper.
const ctx = (header?: string, param?: string) =>
  ({
    req: {
      // Hono's `header()` is case-insensitive; the stub is too.
      header: (name: string) => (name.toLowerCase() === 'x-sovrium-partial' ? header : undefined),
      query: (name: string) => (name === '_partial' ? param : undefined),
    },
  }) as unknown as Context

describe('isPartialRequest', () => {
  test('true for the header form', () => {
    expect(isPartialRequest(ctx('content', undefined))).toBe(true)
  })

  test('true for the query-param fallback', () => {
    expect(isPartialRequest(ctx(undefined, '1'))).toBe(true)
  })

  test('false for a full-document request (no signal)', () => {
    expect(isPartialRequest(ctx(undefined, undefined))).toBe(false)
  })

  test('false for a non-matching header value', () => {
    expect(isPartialRequest(ctx('other', undefined))).toBe(false)
  })
})

describe('documentLoadsClientScript', () => {
  test('true for the module tag the loader is emitted as', () => {
    const html =
      '<body><script type="module" src="/assets/client.js" data-sovrium-runtime="core"></script></body>'
    expect(documentLoadsClientScript(html)).toBe(true)
  })

  test('true under the content-hashed name, attribute order aside', () => {
    expect(
      documentLoadsClientScript('<script src="/assets/client-0a1b2c3d.js" defer=""></script>')
    ).toBe(true)
  })

  test('false for a chunk preload or another script', () => {
    const html =
      '<link rel="modulepreload" href="/assets/client-chunks/client-core-runtime-3e4r1s3x.js"/>' +
      '<script src="/assets/scroll-animation.js" defer=""></script>'
    expect(documentLoadsClientScript(html)).toBe(false)
  })
})

describe('findRegionOpening', () => {
  test('says where the opening tag starts, where its id ends and where it closes', () => {
    const html = '<body><main class="p" id="page" tabindex="-1">x</main></body>'
    const opening = findRegionOpening(html, 'page')
    expect(opening?.tag).toBe('main')
    expect(html.slice(opening?.start, opening?.idEnd)).toBe('<main class="p" id="page"')
    expect(html.slice(opening?.start, opening?.end)).toBe(
      '<main class="p" id="page" tabindex="-1">'
    )
  })

  test('finds nothing where no element carries the id', () => {
    expect(findRegionOpening('<main data-id="page">x</main>', 'page')).toBeUndefined()
    expect(findRegionOpening('<div id="page">x</div>', 'page', 'main')).toBeUndefined()
  })
})

describe('openingTagsCarrying', () => {
  test('each opening tag carrying the attribute, in document order, never text spelling it', () => {
    const html =
      '<h1>data-page-footer="" is a name</h1><div data-page-banner="">b</div>' +
      '<p>data-page-banner=""</p><div class="c" data-page-footer="">f</div>'
    expect(openingTagsCarrying(html, 'data-page-banner').map(({ start }) => start)).toEqual([
      html.indexOf('<div data-page-banner'),
    ])
    expect(openingTagsCarrying(html, 'data-page-footer')).toEqual([
      {
        start: html.indexOf('<div class="c"'),
        end: html.indexOf('>f</div>') + 1,
        tag: 'div',
        value: '',
      },
    ])
  })
})

describe('extractElementsByAttribute', () => {
  const html =
    '<body><div data-mark="a"><div>inner</div></div><p>data-mark=&quot;b&quot;</p><span data-mark="b">x</span><div data-mark="a">twice</div></body>'

  test('each element carrying one of the values, in document order, each value once', () => {
    expect(extractElementsByAttribute(html, 'data-mark', new Set(['b', 'a']))).toEqual([
      '<div data-mark="a"><div>inner</div></div>',
      '<span data-mark="b">x</span>',
    ])
  })

  test('a value nobody asked for, and an element that never closes, are left out', () => {
    expect(extractElementsByAttribute(html, 'data-mark', new Set(['c']))).toEqual([])
    expect(
      extractElementsByAttribute('<div data-mark="a"><p>x', 'data-mark', new Set(['a']))
    ).toEqual([])
  })
})
