/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { textWithoutTags } from './text-without-tags'

/** A `<` followed by what makes it a tag, a closing tag, a comment or an instruction. */
const TAG_START = /<[a-z/!?]/i

describe('textWithoutTags', () => {
  test('leaves out tags and keeps the words between them', () => {
    expect(textWithoutTags('<p>Your <b>orders</b> are ready</p>')).toBe('Your orders are ready')
    expect(textWithoutTags('One<br/>two <a href="/x">three</a><!-- note -->')).toBe('Onetwo three')
  })

  test('keeps ordinary text as it was written', () => {
    for (const words of [
      '',
      'Added the Clients page.',
      'a < b',
      'a <= b',
      'fewer than <10 orders',
      'I <3 it',
      '3 > 2',
      'a -> b',
      'ends with <',
    ])
      expect(textWithoutTags(words)).toBe(words)
  })

  test('keeps a comparison whole, whatever comes after it', () => {
    for (const words of [
      'Show orders where quantity < 5 and total > 100.',
      'a < b and c > d',
      'Between 1 <2 and 3> 2',
      '<- back, next ->',
    ])
      expect(textWithoutTags(words)).toBe(words)
    expect(textWithoutTags('Where total < 5, <b>and</b> tax > 1')).toBe(
      'Where total < 5, and tax > 1'
    )
  })

  test('leaves out each kind of tag, in any case', () => {
    for (const tag of [
      '<B>',
      '</B>',
      '<SCRIPT SRC="/x">',
      '<!-- note -->',
      '<!DOCTYPE html>',
      '<?xml?>',
      '</>',
    ])
      expect(textWithoutTags(`one ${tag}two`)).toBe('one two')
  })

  test('sets apart each kind of tag that is cut off', () => {
    for (const cut of ['B', 'SCRIPT', '!--', '/', '/b', '?', '?xml'])
      expect(textWithoutTags(`one <${cut}`)).toBe(`one < ${cut}`)
  })

  test('keeps a web address written between < and > as the bare address', () => {
    expect(textWithoutTags('See <https://example.com/a?b=1&c=2#d>.')).toBe(
      'See https://example.com/a?b=1&c=2#d.'
    )
    expect(textWithoutTags('<HTTP://example.com>')).toBe('HTTP://example.com')
    for (const tag of [
      '<https://example.com onclick="x">',
      '<https:>',
      '<javascript:x>',
      '<b https://a.b>',
    ])
      expect(textWithoutTags(`one ${tag}two`)).toBe('one two')
  })

  test('keeps the words after a < that nothing closes, set apart from it', () => {
    expect(textWithoutTags('Where price <limit, a card is shown.')).toBe(
      'Where price < limit, a card is shown.'
    )
    expect(textWithoutTags('Done. <a href="/clients')).toBe('Done. < a href="/clients')
  })

  test('returns no tag, however the tags are nested or cut off', () => {
    const pieces = [
      '<',
      '>',
      '<B>',
      '</',
      '<!--',
      '<?',
      'script',
      '<SCRIPT',
      '/',
      '!--',
      '-->',
      ' ',
      '5',
      'https://a',
      '<https://a>',
    ]
    const texts = pieces.flatMap((one) =>
      pieces.flatMap((two) =>
        pieces.flatMap((three) => pieces.map((four) => `${one}${two}${three}${four}`))
      )
    )
    expect(texts.filter((text) => TAG_START.test(text)).length).toBeGreaterThan(10_000)
    expect(texts.filter((text) => TAG_START.test(textWithoutTags(text)))).toEqual([])
  })

  test('changes nothing more on a second pass', () => {
    for (const text of [
      '<scr<b>ipt>x</scr</b>ipt>',
      '<<b>script>x',
      '<<https://a>',
      'a <b',
      '<!--<!---->-->',
    ])
      expect(textWithoutTags(textWithoutTags(text))).toBe(textWithoutTags(text))
  })
})
