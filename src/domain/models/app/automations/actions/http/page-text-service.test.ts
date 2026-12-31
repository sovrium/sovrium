/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  decodeCharacterReferences,
  htmlPageText,
  MAX_PAGE_ELEMENTS,
  plainPageText,
} from './page-text-service'

const read = (html: string) => {
  const result = htmlPageText(html)
  if (!result.ok) throw new Error(result.reason)
  return result
}

describe('htmlPageText', () => {
  test('answers the title and the text, block elements on their own lines', () => {
    const page = read(
      '<html><head><title> Le  titre </title></head><body><h1>Titre</h1><p>Un <b>mot</b>\n  et   un autre.</p><p>Second</p></body></html>'
    )
    expect(page.title).toBe('Le titre')
    expect(page.text).toBe('Titre\nUn mot et un autre.\nSecond')
  })

  test('drops script, style, noscript, template and svg content', () => {
    const page = read(
      '<p>a</p><script>x()</script><style>p{}</style><noscript>n</noscript><template><p>t</p></template><svg><text>s</text><svg><text>inner</text></svg><text>s2</text></svg><p>b</p>'
    )
    expect(page.text).toBe('a\nb')
  })

  test('a script ends only at its own end tag, whatever `</` its text holds', () => {
    const page = read('<script>var s = "</div><p>no</p>"; if (a</b) {}</script ><p>yes</p>')
    expect(page.text).toBe('yes')
  })

  test('a script end tag is matched whatever its case, and not by a longer name', () => {
    expect(read('<SCRIPT>a</scripts>b</ScRiPt><p>c</p>').text).toBe('c')
  })

  test('comments, declarations and processing instructions are skipped; CDATA reads as a bogus comment', () => {
    const page = read('<!doctype html><!-- <p>hidden</p> --><?xml x?><p>shown<![CDATA[gone]]></p>')
    expect(page.text).toBe('shown')
  })

  test('an unclosed comment, tag, quote or script ends the page without throwing', () => {
    expect(read('<p>a</p><!-- open').text).toBe('a')
    expect(read('<p>a</p><div title="open>b').text).toBe('a')
    expect(read('<p>a</p><script>never closed <p>b</p>').text).toBe('a')
  })

  test('a `>` inside a quoted attribute does not close the tag', () => {
    expect(read('<a title="x > y" href=\'a>b\'>link</a>').text).toBe('link')
  })

  test('a `<` that opens no tag is text', () => {
    expect(read('<p>1 < 2 and 3 <= 4 <3</p>').text).toBe('1 < 2 and 3 <= 4 <3')
  })

  test('a no-break space stays one, other whitespace collapses', () => {
    expect(read('<p>400&nbsp;m²\t\t ici</p>').text).toBe('400\u00a0m² ici')
  })

  test('drops control characters from the text', () => {
    expect(read('<p>porte\u0007 4412\u0085</p>').text).toBe('porte 4412')
  })

  test('refuses a page of more elements than the bound, naming it', () => {
    const result = htmlPageText(`<div>${'<i></i>'.repeat(MAX_PAGE_ELEMENTS)}</div>`)
    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.reason).toContain(String(MAX_PAGE_ELEMENTS))
  })

  test('reads a page of exactly the bound', () => {
    expect(htmlPageText('<i></i>'.repeat(MAX_PAGE_ELEMENTS)).ok).toBe(true)
  })

  test('a 5 MiB page of `<` reads in linear time', () => {
    const started = performance.now()
    const page = read('<'.repeat(5 * 1024 * 1024))
    expect(page.text.length).toBe(5 * 1024 * 1024)
    expect(performance.now() - started).toBeLessThan(2000)
  })

  test('5 MiB of `</` inside an unclosed script reads in linear time', () => {
    const started = performance.now()
    expect(read(`<script>${'</'.repeat(2 * 1024 * 1024)}`).text).toBe('')
    expect(performance.now() - started).toBeLessThan(2000)
  })

  test('5 MiB of unterminated tags and comments reads in linear time', () => {
    const started = performance.now()
    read('<a '.repeat(1024 * 1024))
    read('<!'.repeat(2 * 1024 * 1024))
    read('&#'.repeat(2 * 1024 * 1024))
    expect(performance.now() - started).toBeLessThan(3000)
  })
})

describe('decodeCharacterReferences', () => {
  test('decodes named, decimal and hexadecimal references in one pass', () => {
    expect(
      decodeCharacterReferences('&laquo;&#160;l&apos;&eacute;t&#xE9;&#160;&raquo; &amp;lt;')
    ).toBe("«\u00a0l'été\u00a0» &lt;")
  })

  test('leaves an unknown or unterminated named reference as written', () => {
    expect(decodeCharacterReferences('&nope; &amp &toString; &__proto__;')).toBe(
      '&nope; &amp &toString; &__proto__;'
    )
  })

  test('replaces an invalid code point and drops a control one', () => {
    expect(decodeCharacterReferences('a&#0;b&#xD800;c&#x110000;d&#99999999999;e&#7;f')).toBe(
      'a\ufffdb\ufffdc\ufffdd\ufffdef'
    )
  })

  test('decodes a reference without its semicolon when it is numeric', () => {
    expect(decodeCharacterReferences('&#65B')).toBe('AB')
  })
})

describe('plainPageText', () => {
  test('keeps the text as written, its control characters aside', () => {
    expect(plainPageText('Ligne 1\n  Ligne 2\u0000 avec  espaces')).toBe(
      'Ligne 1\n  Ligne 2 avec  espaces'
    )
  })
})
