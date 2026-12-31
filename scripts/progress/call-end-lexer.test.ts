/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { findCallEnd } from './call-end-lexer'

/**
 * `findCallEnd` — where a `test(` call ends.
 *
 * A body that is cut short loses the tag two lines under the title, so a
 * correctly tagged test is reported as MISSING_TAG. The hard case is a
 * template literal nested inside another one's `${…}`: a lexer that toggles on
 * every backtick reads the inner `${url()}/` as code, takes its `/` for a
 * regex, and the regex swallows the rest of the file. The fixtures are inline
 * copies, never reads of the real spec, so they stay true when the spec is
 * edited.
 */
/** The call spans all of `call`; `after` must not be swallowed into it. */
const endsExactly = (call: string, after = '\n\nconst next = 1\n') =>
  expect(findCallEnd(call + after, 0)).toBe(call.length)

describe('findCallEnd — a test body survives nested template literals', () => {
  test("a template literal inside another one's interpolation", () => {
    endsExactly('test(`${a}${f(b, `${c()}/`)}`, () => {})')
  })

  test('a backtick string inside an interpolation, with parentheses in both', () => {
    endsExactly('test(`x ${g(`(y)`)} z`, () => g(`(`))')
  })

  test('an interpolation holding an object literal closes at its own brace', () => {
    endsExactly('test(`${JSON.stringify({ a: { b: 1 } })}`, () => {})')
  })

  test('an escaped backtick does not close the template', () => {
    endsExactly('test(`a \\` (b`, () => {})')
  })

  test('a regex literal holding a slash in a class and a paren', () => {
    endsExactly("test('t', () => expect(p).toMatch(/[/(]\\.png$/))")
  })

  test('a division is not taken for a regex', () => {
    endsExactly("test('t', () => { const half = total / 2; return (half) / 3 })")
  })

  test('parentheses inside strings and comments are skipped', () => {
    endsExactly('test(\'a (b\', () => {\n  // c (d\n  /* e ( */ f(")")\n})')
  })

  test('an unbalanced call reports -1 rather than a guess', () => {
    expect(findCallEnd("test('t', () => {", 0)).toBe(-1)
  })

  test('the APP-TEMPLATE-LANDING-PAGE-010 shape, verbatim, keeps its tag', () => {
    const call = [
      'test(',
      "    'APP-TEMPLATE-LANDING-PAGE-010: each language shares with its own PNG card, and the site has a favicon',",
      "    { tag: ['@spec', '@domain:templates'] },",
      '    async ({ page }) => {',
      '      const images: string[] = []',
      "      for (const language of ['en', 'fr']) {",
      '        // GIVEN: a link to the page in one language, shared on a social network',
      '        // WHEN: the network reads the page head',
      '        await page.goto(`${url()}/${language}/`)',
      '        const content =',
      "          (await page.locator('meta[property=\"og:image\"]').first().getAttribute('content')) ?? ''",
      '',
      '        // THEN: it names an image that answers, as a PNG rather than an AVIF',
      "        expect(content, language).not.toBe('')",
      '        const path = pathOf(content, `${url()}/`)',
      '        expect(path, language).toMatch(/\\.png$/)',
      '        const image = await page.request.get(`${url()}${path}`)',
      '        expect(image.status(), path).toBe(200)',
      "        expect(image.headers()['content-type'], path).toContain('image/png')",
      '        images.push(path)',
      '      }',
      '',
      '      // AND: each language has its own',
      '      expect(images[0]).not.toBe(images[1])',
      '',
      '      // AND: the site has a favicon that answers',
      "      const icon = (await page.locator('link[rel~=\"icon\"]').first().getAttribute('href')) ?? ''",
      "      expect(icon).not.toBe('')",
      '      expect((await page.request.get(`${url()}${pathOf(icon, `${url()}/`)}`)).status()).toBe(200)',
      '    }',
      '  )',
    ].join('\n')
    endsExactly(call, "\n\n  test(\n    'APP-NEXT-011: next',\n  )\n")
  })
})

/**
 * Whether a `/` opens a regex. The hard shape: a regex right after an arrow,
 * holding a `(` in a character class. Lexed as code, the unbalanced paren
 * makes the call end at -1 and a tagged spec read as MISSING_TAG.
 */
describe('findCallEnd — a regex after an operator or keyword is skipped', () => {
  test('a regex right after an arrow, with a paren inside a class', () => {
    endsExactly("test('t', () => blocks.filter((b) => /(^|[\\s,(]):root\\b/.test(b.s)))")
  })

  test('a regex after a return keyword', () => {
    endsExactly("test('t', () => { return /[(]/.test(x) })")
  })

  test('a regex after a binary operator', () => {
    endsExactly("test('t', () => a && /[(]/.test(x))")
  })

  test('a division after an identifier, a call and a regex with flags stays a division', () => {
    endsExactly("test('t', () => [n / 2, f() / 3, /x/g.source.length / 4])")
  })

  test('an identifier ending in a keyword is not the keyword', () => {
    endsExactly("test('t', () => { const plugin = 4; return (plugin / 2) / (1) })")
  })
})
