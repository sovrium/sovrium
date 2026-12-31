/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  kitDocument,
  kitStylesheetOf,
  renderedSpecimenOf,
  sampleMediaNamesOf,
  slotsOf,
  withSampleMediaAt,
  withoutSampleMedia,
} from './design-kit-document-service'

describe('renderedSpecimenOf', () => {
  test('keeps the body and drops every script', () => {
    const html =
      '<html><head><link rel="stylesheet" href="/assets/output-1.css"></head>' +
      '<body class="x"><p>Hi</p><script>alert(1)</script><script type="application/json">{}</script></body></html>'
    expect(renderedSpecimenOf(html)).toBe('<p>Hi</p>')
  })

  test('drops a script however its closing tag is spelled', () => {
    const html =
      '<body><p>a</p><script>x()</script ><p>b</p><SCRIPT>y()</SCRIPT\n x><p>c</p>' +
      '<script>if (a < b) "</scr" + "ipt>"</script><p>d</p></body>'
    expect(renderedSpecimenOf(html)).toBe('<p>a</p><p>b</p><p>c</p><p>d</p>')
  })

  test('drops a script nested inside the specimen and keeps its siblings', () => {
    const html =
      '<main><div><span>one</span><script type="module" src="/x.js"></script>' +
      '<div><script>z()</script><em>two</em></div></div></main>'
    expect(renderedSpecimenOf(html)).toBe('<div><span>one</span><div><em>two</em></div></div>')
  })

  test('keeps an attribute whose value spells a script tag', () => {
    const html = '<main><div title="<script>a()</script>">kept</div></main>'
    expect(renderedSpecimenOf(html)).toBe('<div title="<script>a()</script>">kept</div>')
  })

  test('drops an island entry marker with its content, and keeps any other template', () => {
    const html =
      '<main><template data-island-entry="/assets/islands/a.js"><p>gone</p></template>' +
      '<template id="row"><p>kept</p></template></main>'
    expect(renderedSpecimenOf(html)).toBe('<template id="row"><p>kept</p></template>')
  })

  test('keeps what the main holds, and none of the page chrome around it', () => {
    const html =
      '<body><a href="#main-content">Skip to main content</a>' +
      '<span id="sovrium-new-tab-notice" hidden="">(opens in a new tab)</span>' +
      '<main id="main-content" tabindex="-1"><div>specimen</div></main>' +
      '<template data-island-entry="/assets/islands/island-client-1.js"></template></body>'
    expect(renderedSpecimenOf(html)).toBe('<div>specimen</div>')
  })

  test('keeps the whole page wrapper when the page declares its own main inside it', () => {
    const html =
      '<body><a href="#main-content">Skip to main content</a>' +
      '<div data-testid="page-users" data-page-name="users" data-sovrium-search-body="true">' +
      '<div class="flex"><div data-sidebar="sidebar"><nav>side</nav></div>' +
      '<div id="admin-surface-content"><header>trail</header>' +
      '<main id="main-content" tabindex="-1"><div>content</div></main></div></div>' +
      '</div><div data-toast-container=""></div></body>'
    expect(renderedSpecimenOf(html)).toBe(
      '<div class="flex"><div data-sidebar="sidebar"><nav>side</nav></div>' +
        '<div id="admin-surface-content"><header>trail</header>' +
        '<main id="main-content" tabindex="-1"><div>content</div></main></div></div>'
    )
  })

  test('reads the page wrapper drawn as main, even with no page name', () => {
    const html =
      '<body><main id="main-content" tabindex="-1" data-sovrium-search-body="true">' +
      '<div>specimen</div></main><div data-toast-container=""></div></body>'
    expect(renderedSpecimenOf(html)).toBe('<div>specimen</div>')
  })
})

describe('sample media', () => {
  const html =
    '<img src="/assets/design-system/sample-still.avif"><video src="/assets/design-system/sample-motion.webm"></video>' +
    '<img src="/assets/design-system/sample-still.avif">'

  test('names each sample a specimen draws once', () => {
    expect(sampleMediaNamesOf(html)).toEqual(['sample-still.avif', 'sample-motion.webm'])
  })

  test('points every sample at the directory the markup is written beside', () => {
    const local = withSampleMediaAt(html, '../assets/')
    expect(local).toContain('src="../assets/sample-still.avif"')
    expect(local).not.toContain('/assets/design-system/')
  })

  test('drops every sample src and keeps the elements', () => {
    const bare = withoutSampleMedia(html)
    expect(bare).toBe('<img><video></video><img>')
    expect(withoutSampleMedia('<img src="/x.png">')).toBe('<img src="/x.png">')
  })
})

describe('kitDocument', () => {
  test('links the kit stylesheet and escapes the title', () => {
    const page = kitDocument('a <b>', '<p>body</p>')
    expect(page).toContain('<link rel="stylesheet" href="kit.css">')
    expect(page).toContain('<title>a &lt;b&gt;</title>')
    expect(page).toContain('<p>body</p>')
  })
})

describe('slotsOf', () => {
  test('lists each data-slot once, in document order', () => {
    expect(
      slotsOf(
        '<div data-slot="card"><h3 data-slot="card-title"></h3><div data-slot="card"></div></div>'
      )
    ).toEqual(['card', 'card-title'])
  })
})

describe('kitStylesheetOf', () => {
  const compiled = [
    "@font-face { src: url('fonts/geist-19f9c925.woff2') format('woff2'); }",
    ".bg-x { background-image: url('/a.png'); }",
    '.chev { background: url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\'/%3E"); }',
    ':root { --color-background: var(--background); --color-primary: #6b7f5e; }',
    "html:is(.dark, [data-theme='dark']) { --background: #0b0b0c; }",
  ].join('\n')
  const kit = kitStylesheetOf(compiled)

  test('points the fonts at the bundle font directory', () => {
    expect(kit).toContain("url('../fonts/geist-19f9c925.woff2')")
  })

  test('replaces a URL to an app file the bundle does not carry', () => {
    expect(kit).not.toContain('/a.png')
    expect(kit).toContain('background-image: none')
  })

  test('keeps a data URL untouched', () => {
    expect(kit).toContain('url("data:image/svg+xml,')
  })

  test('widens the dark palette to any .dark element', () => {
    expect(kit).toContain(
      ":is(html.dark, html[data-theme='dark'], .dark) { --background: #0b0b0c; }"
    )
    expect(kit).not.toContain("html:is(.dark, [data-theme='dark'])")
  })

  test('re-resolves only the indirect theme mappings inside .dark', () => {
    const scope = kit.slice(kit.lastIndexOf('.dark {'))
    expect(scope).toContain('--color-background: var(--background);')
    expect(scope).not.toContain('--color-primary')
  })
})
