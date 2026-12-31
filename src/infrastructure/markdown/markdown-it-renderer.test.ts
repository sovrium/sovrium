/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sanitizeRichTextHTML } from '@/domain/kernel/sanitize/html-sanitization'
import { renderChatMarkdown } from './chat-markdown-renderer'
import { renderCommentMarkdown } from './comment-markdown-renderer'
import { renderMarkdownInlineToHtml, renderMarkdownToHtml } from './markdown-it-renderer'

describe('renderMarkdownToHtml', () => {
  test('renders an h1 heading from a # prefix line', () => {
    const result = renderMarkdownToHtml('# Terms of Service\n\nBody text.')
    expect(result.html).toContain('<h1 id="terms-of-service">Terms of Service</h1>')
    expect(result.html).toContain('<p>Body text.</p>')
  })

  test('extracts a heading entry per heading line', () => {
    const result = renderMarkdownToHtml('# Top\n\n## Sub\n\n### Deep')
    expect(result.headings).toHaveLength(3)
    expect(result.headings[0]?.level).toBe(1)
    expect(result.headings[0]?.text).toBe('Top')
    expect(result.headings[1]?.level).toBe(2)
    expect(result.headings[2]?.level).toBe(3)
  })

  test('parses YAML frontmatter into a flat record', () => {
    const result = renderMarkdownToHtml(
      '---\ntitle: Privacy Policy\ndescription: How we handle your data\n---\n\n# Content'
    )
    expect(result.frontmatter).toEqual({
      title: 'Privacy Policy',
      description: 'How we handle your data',
    })
    expect(result.body).toContain('# Content')
    expect(result.html).toContain('<h1 id="content">Content</h1>')
  })

  test('drops raw HTML in author-supplied text, an inline script with its code', () => {
    const result = renderMarkdownToHtml('Hello <script>alert(1)</script> world')
    expect(result.html).not.toContain('script')
    expect(result.html).not.toContain('alert(1)')
    expect(result.html).toContain('Hello')
    expect(result.html).toContain('world')
  })

  test('drops an HTML comment, block or inline, leaving no text', () => {
    const result = renderMarkdownToHtml(
      '<!-- generated:changes start -->\n- Kiln schedules export\n<!-- generated:changes end -->\n\nOlder entries. <!-- reviewed -->\n'
    )
    expect(result.html).not.toContain('generated:changes')
    expect(result.html).not.toContain('reviewed')
    expect(result.html).not.toContain('&lt;')
    expect(result.html).toContain('<li>Kiln schedules export</li>')
    expect(result.html).toContain('Older entries.')
  })

  test('a comment inside a heading leaves neither its text nor its anchor', () => {
    const result = renderMarkdownToHtml('## Loading <!-- photos pending -->\n')
    expect(result.headings).toEqual([{ level: 2, id: 'loading', text: 'Loading' }])
    expect(result.html).toContain('<h2 id="loading">Loading')
    expect(result.html).not.toContain('photos pending')
  })

  test('drops an image tag carrying an error handler', () => {
    const result = renderMarkdownToHtml('<img src="x.png" onerror="alert(1)">\n\nAfter.\n')
    expect(result.html).not.toContain('onerror')
    expect(result.html).not.toContain('&lt;img')
    expect(result.html).toContain('After.')
  })

  test('renders inline bold and italic emphasis', () => {
    const result = renderMarkdownToHtml('A line with **bold** and *italic* text.')
    expect(result.html).toContain('<strong>bold</strong>')
    expect(result.html).toContain('<em>italic</em>')
  })

  test('renders bullet lists with - markers', () => {
    const result = renderMarkdownToHtml('- one\n- two\n- three')
    expect(result.html).toContain('<ul>')
    expect(result.html).toContain('<li>one</li>')
    expect(result.html).toContain('<li>three</li>')
  })

  test('extracts fenced code blocks with their language and raw source', () => {
    const result = renderMarkdownToHtml(
      '# Snippets\n\n```typescript\nexport const x: number = 1\n```\n\n```\nplain\n```\n'
    )
    expect(result.codeBlocks).toHaveLength(2)
    // The single trailing newline markdown-it stores on fence content is
    // stripped, so the highlighter does not render a stray empty last line.
    expect(result.codeBlocks[0]).toEqual({
      lang: 'typescript',
      code: 'export const x: number = 1',
    })
    expect(result.codeBlocks[1]).toEqual({ lang: '', code: 'plain' })
  })

  test('strips exactly one trailing newline but preserves interior blank lines', () => {
    const result = renderMarkdownToHtml('```ts\nconst a = 1\n\nconst b = 2\n```\n')
    expect(result.codeBlocks).toHaveLength(1)
    // Interior blank line kept; only the final trailing newline removed.
    expect(result.codeBlocks[0]).toEqual({ lang: 'ts', code: 'const a = 1\n\nconst b = 2' })
  })

  test('emits placeholder markup for fenced code blocks indexed by data-md-code', () => {
    const result = renderMarkdownToHtml('```typescript\nconst y = 2\n```\n')
    // The placeholder carries the language class for downstream selectors, an
    // index attribute so the highlighter can splice tokenised HTML in, and an
    // escaped copy of the raw source so an un-highlighted page still renders.
    expect(result.html).toContain('<pre><code class="language-typescript" data-md-code="0">')
    expect(result.html).toContain('const y = 2')
  })

  test('escapes raw fenced source so it survives without a highlighter', () => {
    const result = renderMarkdownToHtml('```html\n<script>alert(1)</script>\n```\n')
    // Raw `<script>` in code must be HTML-escaped — even before the canonical
    // sanitiser runs — so a renderer that skips the highlighter pass cannot
    // emit live script tags.
    expect(result.html).not.toContain('<script>alert')
    expect(result.html).toContain('&lt;script&gt;')
  })
})

describe('renderMarkdownToHtml — link-scheme allowlist (APP-PAGES-MARKDOWN-031)', () => {
  // Defense in depth: the canonical sanitiser also blocks javascript:/data:
  // hrefs at a higher layer, but the renderer's custom `link_open` rule is
  // the FIRST line of defense and is widely consequential because
  // `validateLink = () => true` widens markdown-it's default behaviour. These
  // unit tests fail FAST if a future contributor decorates `link_open`
  // without preserving the scheme allowlist.

  test('rewrites javascript: link href to "#"', () => {
    const result = renderMarkdownToHtml('[Click me](javascript:alert(1))')
    expect(result.html).toContain('href="#"')
    expect(result.html).not.toContain('javascript:')
  })

  test('rewrites data:text/html link href to "#"', () => {
    const result = renderMarkdownToHtml('[X](data:text/html,<script>1</script>)')
    expect(result.html).toContain('href="#"')
    expect(result.html).not.toContain('data:text/html')
  })

  test('rewrites vbscript: link href to "#"', () => {
    const result = renderMarkdownToHtml('[X](vbscript:msgbox)')
    expect(result.html).toContain('href="#"')
    expect(result.html).not.toContain('vbscript:')
  })

  test('preserves http and https schemes verbatim', () => {
    const http = renderMarkdownToHtml('[ok](http://example.com)')
    expect(http.html).toContain('href="http://example.com"')
    const https = renderMarkdownToHtml('[ok](https://example.com)')
    expect(https.html).toContain('href="https://example.com"')
  })

  test('preserves mailto: and tel: schemes verbatim', () => {
    const mailto = renderMarkdownToHtml('[m](mailto:a@b.example)')
    expect(mailto.html).toContain('href="mailto:a@b.example"')
    const tel = renderMarkdownToHtml('[t](tel:+15551234)')
    expect(tel.html).toContain('href="tel:+15551234"')
  })

  test('preserves relative URLs (no scheme)', () => {
    const result = renderMarkdownToHtml('[home](/docs)')
    expect(result.html).toContain('href="/docs"')
  })

  test('rewrites autolinked javascript: URLs (linkify path)', () => {
    // The `<javascript:...>` autolink syntax also flows through `link_open`,
    // so the allowlist must catch it too. The visible link TEXT is still
    // `javascript:alert(1)` (because markdown-it preserves the source text as
    // the anchor body) — what matters is the href attribute is "#".
    const result = renderMarkdownToHtml('<javascript:alert(1)>')
    expect(result.html).toContain('href="#"')
    expect(result.html).not.toContain('href="javascript:')
  })
})

// markdown-it 15 ships linkify-it 6, whose autolink defaults differ from those
// of 14. The renderer pins the markdown-it 14 reading; each case below is one
// difference between the two, rendered the 14 way.
const linkOf = (source: string): string => renderMarkdownToHtml(source).html.trim()

describe('renderMarkdownToHtml — autolinking keeps the markdown-it 14 reading', () => {
  test('autolinks a schemaless domain and a www. host', () => {
    expect(linkOf('see example.com now')).toBe(
      '<p>see <a href="http://example.com">example.com</a> now</p>'
    )
    expect(linkOf('www.example.com')).toBe(
      '<p><a href="http://www.example.com">www.example.com</a></p>'
    )
  })

  test('keeps the :port of a schemaless host', () => {
    expect(linkOf('example.com:8080/x')).toBe(
      '<p><a href="http://example.com:8080/x">example.com:8080/x</a></p>'
    )
  })

  test('links the whole credentialed URL, not just its scheme and user', () => {
    expect(linkOf('http://user:pw@example.com')).toBe(
      '<p><a href="http://user:pw@example.com">http://user:pw@example.com</a></p>'
    )
  })

  test('keeps non-ASCII punctuation inside a URL path', () => {
    expect(linkOf('https://example.com/«x»')).toBe(
      '<p><a href="https://example.com/%C2%ABx%C2%BB">https://example.com/«x»</a></p>'
    )
  })

  test('autolinks an email inside emphasis', () => {
    expect(linkOf('_foo@example.com_')).toBe(
      '<p><em><a href="mailto:foo@example.com">foo@example.com</a></em></p>'
    )
    expect(linkOf('_www.example.com_')).toBe(
      '<p><em><a href="http://www.example.com">www.example.com</a></em></p>'
    )
  })

  test('does not autolink an email with an unknown TLD or a quoted local part', () => {
    expect(linkOf('foo@example.c')).toBe('<p>foo@example.c</p>')
    expect(linkOf("write to 'foo@example.com' today")).toBe(
      "<p>write to 'foo@example.com' today</p>"
    )
  })

  test('does not autolink a bare IP address', () => {
    expect(linkOf('server 192.168.0.1 is up')).toBe('<p>server 192.168.0.1 is up</p>')
  })
})

// markdown-it does not read a tag holding a non-ASCII space (`<pw1\u3000>`) as
// HTML, so no renderer drops it as raw HTML and the author's text is kept:
// every renderer prints it as escaped text, and the canonical sanitizer leaves
// it escaped. It must never come out as a live tag.
describe('a tag holding a non-ASCII space: dropped by the page renderer → escaped text everywhere', () => {
  const renderers: ReadonlyArray<readonly [string, (source: string) => string]> = [
    ['page', (source) => renderMarkdownToHtml(source).html.trim()],
    ['inline', (source) => `<p>${renderMarkdownInlineToHtml(source)}</p>`],
    ['chat', (source) => renderChatMarkdown(source).html.trim()],
    ['comment', (source) => renderCommentMarkdown(source).trim()],
  ]

  for (const [name, render] of renderers) {
    test(`the ${name} renderer escapes it, before and after the sanitizer`, () => {
      const expected = '<p>hi &lt;pw1\u3000&gt; there</p>'
      expect(render('hi <pw1\u3000> there')).toBe(expected)
      expect(sanitizeRichTextHTML(render('hi <pw1\u3000> there'))).toBe(expected)
    })

    test(`the ${name} renderer never turns it into a live tag with a handler`, () => {
      const html = sanitizeRichTextHTML(render('hi <b\u3000onmouseover=alert(1)> there'))
      expect(html).toBe('<p>hi &lt;b\u3000onmouseover=alert(1)&gt; there</p>')
      expect(html).not.toContain('<b')
    })
  }
})

describe('renderMarkdownToHtml — directives (markdown-it-container)', () => {
  test('emits placeholder markup with class md-directive-<index> per directive', () => {
    const result = renderMarkdownToHtml('::: callout\nHello world\n:::\n')
    expect(result.html).toContain('<div class="md-directive md-directive-0">')
    expect(result.html).toContain('</div>')
    // The inner markdown is rendered inline as the placeholder's children.
    expect(result.html).toContain('<p>Hello world</p>')
  })

  test('captures one directives[] entry per `::: name ... :::` block', () => {
    const result = renderMarkdownToHtml('::: callout\nA note.\n:::\n\n::: cta\nGo!\n:::\n')
    expect(result.directives).toHaveLength(2)
    expect(result.directives[0]?.name).toBe('callout')
    expect(result.directives[0]?.innerMarkdown).toContain('A note.')
    expect(result.directives[1]?.name).toBe('cta')
    expect(result.directives[1]?.innerMarkdown).toContain('Go!')
  })

  test('parses key="value" attributes from the directive header', () => {
    const result = renderMarkdownToHtml('::: icon name="check" size="24"\n:::\n')
    expect(result.directives).toHaveLength(1)
    expect(result.directives[0]?.name).toBe('icon')
    expect(result.directives[0]?.attrs).toEqual({ name: 'check', size: '24' })
  })

  test('accepts unknown directive names (post-sanitisation splicer degrades them)', () => {
    const result = renderMarkdownToHtml('::: mystery\nstill **renders**\n:::\n')
    expect(result.directives).toHaveLength(1)
    expect(result.directives[0]?.name).toBe('mystery')
    // Inner markdown was still tokenised + rendered into the placeholder.
    expect(result.html).toContain('<strong>renders</strong>')
  })

  test('captures raw inner markdown verbatim (preserves nested fences)', () => {
    const result = renderMarkdownToHtml('::: code-block\n```ts\nconst x = 1\n```\n:::\n')
    expect(result.directives).toHaveLength(1)
    expect(result.directives[0]?.innerMarkdown).toContain('```ts')
    expect(result.directives[0]?.innerMarkdown).toContain('const x = 1')
  })
})

describe('renderMarkdownInlineToHtml', () => {
  test('opens every link in a new tab, with no opener', () => {
    expect(renderMarkdownInlineToHtml('[Guide](/guide)')).toBe(
      '<a href="/guide" target="_blank" rel="noopener noreferrer">Guide</a>'
    )
  })

  test('keeps relative, http(s) and mailto targets and neutralises the rest to #', () => {
    const html = renderMarkdownInlineToHtml(
      '[a](/x) [b](https://y.example) [c](mailto:z@w.v) [d](javascript:void0) [e](data:text/html,x) [f](tel:1) [g](//evil.example)'
    )
    expect(html).toContain('href="/x"')
    expect(html).toContain('href="https://y.example"')
    expect(html).toContain('href="mailto:z@w.v"')
    expect(html.match(/href="#"/g)).toHaveLength(4)
  })

  test('renders a single newline as a line break, and no paragraph', () => {
    expect(renderMarkdownInlineToHtml('one\ntwo')).toBe('one<br>\ntwo')
  })

  test('never draws an image, and runs no block rule', () => {
    const html = renderMarkdownInlineToHtml('# h\n![alt](/a.png)\n```\nx\n```')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<h1')
    expect(html).not.toContain('<pre')
    expect(html).toContain('# h')
  })

  test('escapes raw HTML', () => {
    expect(renderMarkdownInlineToHtml('<i onclick="x">y</i>')).toBe(
      '&lt;i onclick=&quot;x&quot;&gt;y&lt;/i&gt;'
    )
  })

  test('leaves the page renderer untouched: its links stay in the same tab', () => {
    expect(renderMarkdownToHtml('[a](/x)').html).not.toContain('target=')
  })
})

/**
 * The budget a separation-sized run must meet, in milliseconds. The input is
 * sized so code of the wrong cost would take over ten seconds while the correct
 * code takes a few milliseconds alone, so a second tells the two apart with
 * load headroom.
 */
const SEPARATION_BUDGET_MS = 1000

/** One run of `work`, timed. */
const timedRun = <A>(work: () => A): { readonly value: A; readonly ms: number } => {
  const started = performance.now()
  const value = work()
  return { value, ms: performance.now() - started }
}

/**
 * The fastest of up to three timed runs, stopping at the first within the
 * budget (code that met it once has the right cost) or past ten times it (no
 * load explains that; only the wrong cost does).
 */
const fastestRun = <A>(
  work: () => A,
  attemptsLeft = 3
): { readonly value: A; readonly ms: number } => {
  const run = timedRun(work)
  if (attemptsLeft <= 1 || run.ms <= SEPARATION_BUDGET_MS || run.ms > SEPARATION_BUDGET_MS * 10) {
    return run
  }
  const next = fastestRun(work, attemptsLeft - 1)
  return next.ms < run.ms ? next : run
}

describe('renderMarkdownInlineToHtml reads underline in linear time', () => {
  test('renders 400 KB of unclosed ++ openers without time squared', () => {
    // 100,000 openers: a rule that looks for each one's closer over the rest
    // of the text spends some twenty billion steps, far past ten seconds; the
    // linear rule measures about thirty milliseconds.
    const text = '++a '.repeat(100_000)
    const { value: html, ms } = fastestRun(() => renderMarkdownInlineToHtml(text))
    expect(ms).toBeLessThan(SEPARATION_BUDGET_MS)
    expect(html).not.toContain('<u>')
    expect(renderMarkdownInlineToHtml('a ++b++ and ++c++')).toBe('a <u>b</u> and <u>c</u>')
  })
})
