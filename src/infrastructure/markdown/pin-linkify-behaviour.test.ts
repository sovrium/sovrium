/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderMarkdownToHtml } from './markdown-it-renderer'

// Rule 7 of pinLinkifyBehaviour: text glued after a NESTED balanced `)` stays
// outside the autolink. Every case renders through the real renderer, so these
// are the repeatable parity evidence for the markdown-it 15 autolinker.
const render = (source: string): string => renderMarkdownToHtml(source).html.trim()

describe('pinLinkifyBehaviour — text glued after a nested closing parenthesis', () => {
  test('a markdown link glued after the URL stays a separate link', () => {
    expect(render('https://x.com/a_(b_(c))[docs](/docs)')).toBe(
      '<p><a href="https://x.com/a_(b_(c))">https://x.com/a_(b_(c))</a><a href="/docs">docs</a></p>'
    )
  })

  test('a word glued after the URL stays plain text', () => {
    expect(render('https://x.com/a_(b_(c))and')).toBe(
      '<p><a href="https://x.com/a_(b_(c))">https://x.com/a_(b_(c))</a>and</p>'
    )
  })

  test('a URL glued on with a comma stays a separate link', () => {
    expect(render('https://x.com/a_(b_(c)),https://y.example')).toBe(
      '<p><a href="https://x.com/a_(b_(c))">https://x.com/a_(b_(c))</a>,<a href="https://y.example">https://y.example</a></p>'
    )
  })

  test('a schemaless URL follows the same rule', () => {
    expect(render('www.x.com/a_(b_(c))and')).toBe(
      '<p><a href="http://www.x.com/a_(b_(c))">www.x.com/a_(b_(c))</a>and</p>'
    )
  })

  test('the nested URL keeps its last ) and drops a trailing . or , ', () => {
    expect(render('https://x.com/a_(b_(c)).')).toBe(
      '<p><a href="https://x.com/a_(b_(c))">https://x.com/a_(b_(c))</a>.</p>'
    )
    expect(render('https://x.com/a_(b_(c)), next')).toBe(
      '<p><a href="https://x.com/a_(b_(c))">https://x.com/a_(b_(c))</a>, next</p>'
    )
  })

  test('a path, query or fragment after the nested ) stays in the link', () => {
    for (const rest of ['/d', '?q=1', '#f', '&b=2']) {
      const url = `https://x.com/a_(b_(c))${rest}`
      expect(render(url)).toBe(
        `<p><a href="${url.replace('&', '&amp;')}">${url.replace('&', '&amp;')}</a></p>`
      )
    }
  })

  test('a glued javascript: markdown link is split off and still neutralised', () => {
    expect(render('https://x.com/a_(b_(c))[docs](javascript:alert(1))')).toBe(
      '<p><a href="https://x.com/a_(b_(c))">https://x.com/a_(b_(c))</a><a href="#">docs</a></p>'
    )
  })
})

// A SINGLE pair is left exactly as markdown-it renders it.
describe('pinLinkifyBehaviour — single-level parentheses are unchanged', () => {
  test('a word glued after a single pair is linked with it', () => {
    expect(render('https://x.com/a_(b)and')).toBe(
      '<p><a href="https://x.com/a_(b)and">https://x.com/a_(b)and</a></p>'
    )
  })

  test('a markdown link glued after a single pair is linked with it', () => {
    expect(render('https://x.com/a_(b)[docs](/docs)')).toBe(
      '<p><a href="https://x.com/a_(b)%5Bdocs%5D(/docs)">https://x.com/a_(b)[docs](/docs)</a></p>'
    )
  })

  test('a trailing . stays outside', () => {
    expect(render('https://x.com/a_(b).')).toBe(
      '<p><a href="https://x.com/a_(b)">https://x.com/a_(b)</a>.</p>'
    )
  })

  test('a path, query or fragment after a single pair stays in the link', () => {
    expect(render('https://x.com/a_(b)/c')).toBe(
      '<p><a href="https://x.com/a_(b)/c">https://x.com/a_(b)/c</a></p>'
    )
    expect(render('https://x.com/a_(b)?q=1')).toBe(
      '<p><a href="https://x.com/a_(b)?q=1">https://x.com/a_(b)?q=1</a></p>'
    )
    expect(render('https://x.com/a_(b)#frag')).toBe(
      '<p><a href="https://x.com/a_(b)#frag">https://x.com/a_(b)#frag</a></p>'
    )
  })

  test('a URL wrapped in parentheses leaves the outer ) as text', () => {
    expect(render('(https://x.com/a_(b)) here')).toBe(
      '<p>(<a href="https://x.com/a_(b)">https://x.com/a_(b)</a>) here</p>'
    )
  })

  test('two adjacent single pairs and glued text link whole', () => {
    expect(render('https://x.com/(a)(b)tail')).toBe(
      '<p><a href="https://x.com/(a)(b)tail">https://x.com/(a)(b)tail</a></p>'
    )
  })
})

// Five autolink outputs of linkify-it 6.1.2 (markdown-it 15.1.1) that the pin
// does NOT restore: these cases record the accepted output, and a bump that
// moves it turns one red. Names read "before → now".
describe('pinLinkifyBehaviour — outputs accepted from linkify-it 6.1.2', () => {
  test('a . just before a closing ) is punctuation: (see …/a.) linked "…/a." → links "…/a"', () => {
    expect(render('(see https://x.com/a.)')).toBe(
      '<p>(see <a href="https://x.com/a">https://x.com/a</a>.)</p>'
    )
  })

  test("a ' followed by : and a letter stays in the path: linked only …/a → links …/a':b whole", () => {
    expect(render("https://x.com/a':b")).toBe(
      `<p><a href="https://x.com/a':b">https://x.com/a':b</a></p>`
    )
  })

  test('an ancient-script punctuation mark ends a host: a𐄀b.com linked whole → links only b.com', () => {
    expect(render('a\u{10100}b.com')).toBe('<p>a\u{10100}<a href="http://b.com">b.com</a></p>')
  })

  test('a schemaless host with 64 or more characters before its TLD: linked → plain text', () => {
    const longLabel = `${'a'.repeat(64)}.com`
    expect(render(longLabel)).toBe(`<p>${longLabel}</p>`)
    // The limit counts the whole host before the TLD, every label included.
    const longHost = `${'a'.repeat(40)}.${'b'.repeat(40)}.com`
    expect(render(longHost)).toBe(`<p>${longHost}</p>`)
    // Written with its scheme, the same host still links.
    expect(render(`https://${longHost}`)).toBe(
      `<p><a href="https://${longHost}">https://${longHost}</a></p>`
    )
    // 63 characters still link.
    const atLimit = `${'a'.repeat(63)}.com`
    expect(render(atLimit)).toBe(`<p><a href="http://${atLimit}">${atLimit}</a></p>`)
  })

  test('a host label ending in "-": xn--abc-.com linked → plain text', () => {
    expect(render('xn--abc-.com')).toBe('<p>xn--abc-.com</p>')
  })
})
