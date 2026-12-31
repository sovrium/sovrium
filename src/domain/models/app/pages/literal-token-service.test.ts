/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  asLiteralValue,
  isDataKey,
  keepLiteralDollars,
  LITERAL_DOLLAR,
  printedLiterally,
  protectLiteralTokens,
  protectLiteralTokensDeep,
  protectLiteralTokensInApp,
  releaseLiteralTokens,
  tokenRunsIn,
} from './literal-token-service'
import type { App } from '@/domain/models/app'

/** A pass that fills `$app.name`, as the page's app pass does. */
const fill = (text: string) => text.replaceAll('$app.name', 'harbour-studio')

/** What a page prints for one authored string, with no pass in between. */
const printed = (text: string): string => releaseLiteralTokens(protectLiteralTokens(text))

describe('tokenRunsIn: what a token is', () => {
  test('a token runs from its `$` through its name and every `.segment`', () => {
    expect(tokenRunsIn('Hi $currentUser.email, see $record.a.raw')).toEqual([
      '$currentUser.email',
      '$record.a.raw',
    ])
  })

  test('a translation token takes one `:key`, dots included', () => {
    expect(tokenRunsIn('$t:hero.title and $t:save')).toEqual(['$t:hero.title', '$t:save'])
  })

  test('a bare name is a token, a page or template variable', () => {
    expect(tokenRunsIn('Berth $berth, $_private')).toEqual(['$berth', '$_private'])
  })

  test('a dollar before a digit, a space or nothing starts no token', () => {
    expect(tokenRunsIn('5$ a night, $5 a week, $ 3, $')).toEqual([])
  })

  test('the run stops at the first character outside its grammar', () => {
    expect(tokenRunsIn('$record.foo-bar and $app.name.')).toEqual(['$record.foo', '$app.name'])
  })

  test('two adjacent dollars: only the second starts a run', () => {
    expect(tokenRunsIn('$$label')).toEqual(['$label'])
  })
})

describe('protect, then release: the escape', () => {
  test('a backslash before a token prints the token, without the backslash', () => {
    expect(printed('Escaped \\$app.name')).toBe('Escaped $app.name')
    expect(printed('\\$t:greeting')).toBe('$t:greeting')
    expect(printed('Write \\$label here')).toBe('Write $label here')
  })

  test('only the backslash directly before the token is consumed', () => {
    expect(printed('Write \\\\$app.name')).toBe('Write \\$app.name')
    expect(printed('\\\\\\$app.name')).toBe('\\\\$app.name')
  })

  test('a backslash before anything that starts no token prints as written', () => {
    expect(printed('Saved in C:\\Harbour\\notes')).toBe('Saved in C:\\Harbour\\notes')
    expect(printed('A berth costs 5$ a night, \\$5 a week')).toBe(
      'A berth costs 5$ a night, \\$5 a week'
    )
    expect(printed('trailing \\')).toBe('trailing \\')
  })

  test('a live token is never touched', () => {
    expect(protectLiteralTokens('Live $app.name')).toBe('Live $app.name')
  })

  test('a protected token holds no `$`, so no pass keyed on `$` can fill it', () => {
    const protectedText = protectLiteralTokens('\\$app.name \\$query.q \\$berth')
    expect(protectedText).not.toContain('$')
    expect(protectedText).not.toContain('\\')
    expect(protectedText.replaceAll(/\$app\.name/g, 'harbour-studio')).toBe(protectedText)
  })

  test('once: protecting twice changes nothing more, and release is the only way back', () => {
    const once = protectLiteralTokens('\\$app.name')
    expect(protectLiteralTokens(once)).toBe(once)
    expect(once).toBe(`${LITERAL_DOLLAR}app.name`)
    expect(releaseLiteralTokens(once)).toBe('$app.name')
  })

  test('a pass between protect and release sees the escaped token as plain text', () => {
    // A fill that runs on the protected text cannot reach the escaped token,
    // while the live one beside it is filled.
    const page = fill(protectLiteralTokens('\\$app.name for $app.name'))
    expect(releaseLiteralTokens(page)).toBe('$app.name for harbour-studio')
  })

  test('text with no escape is returned as is', () => {
    const text = 'Nothing to see'
    expect(protectLiteralTokens(text)).toBe(text)
    expect(releaseLiteralTokens(text)).toBe(text)
  })
})

describe('releaseLiteralTokens: server text bare, browser payloads escaped', () => {
  const D = LITERAL_DOLLAR

  test('text the server prints, and a plain attribute, get a bare `$`', () => {
    expect(
      releaseLiteralTokens(
        `<p title="Slip ${D}param.slip" data-template="${D}app.name">${D}t:greeting</p>`
      )
    ).toBe('<p title="Slip $param.slip" data-template="$app.name">$t:greeting</p>')
  })

  test('an island prop keeps the escape, so the browser prints the token rather than filling it', () => {
    const props = JSON.stringify({ cell: `Write ${D}record.name here` }).replaceAll('"', '&quot;')
    const html = releaseLiteralTokens(`<div data-island-props="${props}"></div>`)
    const attribute = /data-island-props="([^"]*)"/.exec(html)?.[1] ?? ''
    expect(JSON.parse(attribute.replaceAll('&quot;', '"'))).toEqual({
      cell: 'Write \\$record.name here',
    })
  })

  test('an inline script keeps the escape, in JSON spelling', () => {
    const html = releaseLiteralTokens(
      `<script type="application/json">${JSON.stringify({ link: `/a?b=${D}record.slug` })}</script><p>${D}app.name</p>`
    )
    const json = /<script[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? ''
    expect(JSON.parse(json)).toEqual({ link: '/a?b=\\$record.slug' })
    expect(html.endsWith('<p>$app.name</p>')).toBe(true)
  })

  test('releases every stand-in, leaving none in the document', () => {
    const html = releaseLiteralTokens(
      `<script>var a = "${D}x"</script><i data-p="[&quot;${D}y&quot;]">${D}z</i>`
    )
    expect(html).not.toContain(D)
  })

  test('a script closed in another case or with space before its `>` still keeps the escape', () => {
    const upper = releaseLiteralTokens(`<SCRIPT>var a = "${D}x"</SCRIPT><p>${D}y</p>`)
    expect(upper).toBe('<SCRIPT>var a = "\\\\$x"</SCRIPT><p>$y</p>')
    const spaced = releaseLiteralTokens(`<script>var a = "${D}x"</script ><p>${D}y</p>`)
    expect(spaced).toBe('<script>var a = "\\\\$x"</script ><p>$y</p>')
    const attributed = releaseLiteralTokens(`<script>"${D}x"</script\n foo><b>${D}y</b>`)
    expect(attributed).toBe('<script>"\\\\$x"</script\n foo><b>$y</b>')
  })

  test('text after a script ends at its own close, not at a later script', () => {
    const html = releaseLiteralTokens(
      `<script>"${D}a"</script ><p>${D}b</p><script>"${D}c"</script>`
    )
    expect(html).toBe('<script>"\\\\$a"</script ><p>$b</p><script>"\\\\$c"</script>')
  })
})

describe('printedLiterally: browser text nothing fills', () => {
  test('a printed word in a JSON payload releases bare, while a filled one keeps its escape', () => {
    const config = JSON.stringify({
      message: printedLiterally(protectLiteralTokens('Pages that print \\$record.name')),
      matchValue: protectLiteralTokens('\\$session.email'),
    }).replaceAll('"', '&quot;')
    const html = releaseLiteralTokens(`<button data-confirm-config="${config}"></button>`)
    const attribute = /data-confirm-config="([^"]*)"/.exec(html)?.[1] ?? ''
    expect(JSON.parse(attribute.replaceAll('&quot;', '"'))).toEqual({
      message: 'Pages that print $record.name',
      matchValue: '\\$session.email',
    })
  })

  test('a string with no escape comes back unchanged', () => {
    expect(printedLiterally('Delete $record.name?')).toBe('Delete $record.name?')
  })
})

describe('protectLiteralTokensDeep', () => {
  test('protects every printed string: content, props, vars and slot children', () => {
    const node = {
      type: 'text',
      content: 'Escaped \\$app.name',
      props: { title: 'Slip \\$param.slip', alt: ['\\$query.q'] },
      vars: { label: 'Paid to \\$app.name' },
      slots: { note: [{ type: 'text', content: 'Fees \\$app.name' }] },
    }
    const out = protectLiteralTokensDeep(node)
    expect(JSON.stringify(out)).not.toContain('\\\\$')
    expect(out.content).toBe(`Escaped ${LITERAL_DOLLAR}app.name`)
    expect(out.slots.note[0]?.content).toBe(`Fees ${LITERAL_DOLLAR}app.name`)
  })

  test('leaves a data position exactly as written', () => {
    const node = {
      type: 'table',
      dataSource: { table: 'slips', filter: { field: 'code', value: '\\$query.q' } },
      filters: [{ value: '\\$query.q' }],
      fetch: { body: { code: '\\$app.name' } },
      visibility: { query: { q: '\\$x' } },
      access: { require: '\\$role' },
      where: '\\$record.a',
      prefill: { email: '\\$currentUser.email' },
      onSuccess: { message: 'Thanks \\$record.name' },
    }
    expect(protectLiteralTokensDeep(node)).toBe(node)
  })

  test('returns a value with nothing to protect by reference, at every depth', () => {
    const tree = [{ type: 'text', content: 'Live $app.name', props: { a: ['b'] } }]
    expect(protectLiteralTokensDeep(tree)).toBe(tree)
  })

  test('shares every untouched branch of a value it changes', () => {
    const untouched = { type: 'text', content: 'plain' }
    const tree = [untouched, { type: 'text', content: '\\$app.name' }]
    const out = protectLiteralTokensDeep(tree)
    expect(out).not.toBe(tree)
    expect(out[0]).toBe(untouched)
  })
})

describe('protectLiteralTokensInApp', () => {
  test('returns an app with no escape by reference', () => {
    const app = { name: 'harbour', pages: [{ name: 'home', path: '/' }] } as unknown as App
    expect(protectLiteralTokensInApp(app)).toBe(app)
  })

  test('protects pages, templates and translations, and nothing else', () => {
    const tables = [{ name: 'slips', fields: [{ name: 'note', default: '\\$x' }] }]
    const app = {
      name: 'harbour',
      tables,
      pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: '\\$app.name' }] }],
      components: [{ name: 'card', type: 'text', content: '\\$label' }],
      languages: { translations: { en: { hint: 'Type \\$app.name' } } },
    } as unknown as App
    const out = protectLiteralTokensInApp(app) as unknown as Record<string, unknown>
    expect(out['tables']).toBe(tables)
    expect(JSON.stringify(out['pages'])).toContain(LITERAL_DOLLAR)
    expect(JSON.stringify(out['components'])).toContain(LITERAL_DOLLAR)
    expect(JSON.stringify(out['languages'])).toContain(LITERAL_DOLLAR)
  })
})

describe('asLiteralValue', () => {
  test('holds each `$` that starts a token as text, and releases it as `$`', () => {
    const held = asLiteralValue('$record.code and $param.x')
    expect(held).toBe(`${LITERAL_DOLLAR}record.code and ${LITERAL_DOLLAR}param.x`)
    expect(releaseLiteralTokens(`<p>${held}</p>`)).toBe('<p>$record.code and $param.x</p>')
  })

  test('leaves a `$` that starts no token as written (the control)', () => {
    expect(asLiteralValue('5$ and $5 and plain')).toBe('5$ and $5 and plain')
  })
})

describe('keepLiteralDollars', () => {
  test('gives back a held `$` an address check percent-encoded', () => {
    const checked = new URL(`https://x.example/${asLiteralValue('$record.code')}`).href
    expect(keepLiteralDollars(checked)).toBe(`https://x.example/${LITERAL_DOLLAR}record.code`)
  })

  test('leaves any other encoding as it is (the control)', () => {
    expect(keepLiteralDollars('/a%20b%24c')).toBe('/a%20b%24c')
  })
})

describe('isDataKey', () => {
  test('names the subtrees a page reads rather than prints', () => {
    expect(isDataKey('dataSource')).toBe(true)
    expect(isDataKey('content')).toBe(false)
  })
})
