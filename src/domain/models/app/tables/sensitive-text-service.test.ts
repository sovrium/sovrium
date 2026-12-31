/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  hiddenOriginals,
  originalSpan,
  replaceSpansWith,
  scannedText,
} from './sensitive-text-service'

describe('scannedText', () => {
  test('a plain text reads as written', () => {
    expect(scannedText('Card 4242 4242').text).toBe('Card 4242 4242')
  })

  test('fullwidth characters fold and any script digits read as digits', () => {
    expect(scannedText('４２ paul＠atelier').text).toBe('42 paul@atelier')
    expect(scannedText('٤٢٤١').text).toBe('4241')
    expect(scannedText('४२').text).toBe('42')
  })

  test('zero-width characters and the soft hyphen are removed', () => {
    expect(scannedText('42\u200b42\u00ad42\ufeff42').text).toBe('42424242')
  })

  test('every space character reads as a space, and a run of them as one', () => {
    expect(scannedText('42\u00a0\u00a042\t\n42  \u200b 42').text).toBe('42 42 42 42')
  })

  test('rich text reads as the text a reader sees', () => {
    expect(scannedText('<p>Card: 42 <strong>42</strong></p><p>a&amp;b&#52;</p>', true).text).toBe(
      ' Card: 42 42 a&b4 '
    )
    expect(scannedText('<p>42</p>').text).toBe('<p>42</p>')
  })

  test('a lone `<` is text, read in linear time', () => {
    const started = performance.now()
    expect(scannedText('<'.repeat(100_000), true).text).toHaveLength(100_000)
    expect(performance.now() - started).toBeLessThan(2000)
  })
})

describe('mapping back to the text as written', () => {
  test('a span maps to the original characters, a surrogate pair counted once', () => {
    const written = '🧾 ４２'
    const scanned = scannedText(written)
    expect(scanned.text).toBe('🧾 42')
    expect(originalSpan(scanned, { start: 3, end: 5 })).toEqual({ start: 3, end: 5 })
    expect(originalSpan(scanned, { start: 0, end: 2 })).toEqual({ start: 0, end: 2 })
  })

  test('a mask hides the letters and digits read, but the last four, where they are written', () => {
    const written = '<b>12</b>345678'
    const scanned = scannedText(written, true)
    const hidden = hiddenOriginals(scanned, { start: 0, end: scanned.text.length })
    expect(replaceSpansWith(written, hidden, '•')).toBe('<b>••</b>••5678')
  })
})

/** `written` masked as a span covering all it reads, the last four kept. */
const maskedWhole = (written: string): string => {
  const scanned = scannedText(written, true)
  return replaceSpansWith(
    written,
    hiddenOriginals(scanned, { start: 0, end: scanned.text.length }),
    '•'
  )
}

describe('rich-text attributes and character references', () => {
  test('an attribute value reads as text between two spaces', () => {
    expect(
      scannedText('<a href="https://x.example/c/4242" title=\'Card 42\'>Pay</a>', true).text
    ).toBe(' https://x.example/c/4242 Card 42 Pay')
  })

  test('a digit written as a character reference is masked whole', () => {
    const masked = maskedWhole('&#52;&#x34;&#49;&#X31;99887766')
    expect(masked).toBe('••••••••7766')
    expect(masked).not.toContain('#')
    expect(masked).not.toContain(';')
  })

  test('references mixed with astral, zero-width characters and tags keep their place', () => {
    const masked = maskedWhole('🧾<b>&#52;</b>\u200b&amp;4&nbsp;2<i>&#x31;</i>1234')
    expect(masked).toBe('🧾<b>•</b>\u200b&amp;•&nbsp;•<i>•</i>1234')
  })

  test('an entity inside an attribute is masked where it sits', () => {
    const masked = maskedWhole('<a href="/&#52;111">2222</a>')
    expect(masked).toBe('<a href="/••••">2222</a>')
  })
})
