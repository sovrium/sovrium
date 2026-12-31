/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { holdsHtmlTag, plainAnswerToHtml } from './form-plain-answer-service'

describe('holdsHtmlTag', () => {
  test('a < followed by a letter, a slash or a bang is a tag', () => {
    expect(holdsHtmlTag('<p>hi</p>')).toBe(true)
    expect(holdsHtmlTag('a</b')).toBe(true)
    expect(holdsHtmlTag('<!-- x -->')).toBe(true)
  })

  test('a lone < followed by a space or a digit is text', () => {
    expect(holdsHtmlTag('250 °C < 300 °C')).toBe(false)
    expect(holdsHtmlTag('1<2')).toBe(false)
    expect(holdsHtmlTag('plain')).toBe(false)
  })
})

describe('plainAnswerToHtml', () => {
  test('escapes, splits paragraphs at blank lines and breaks single lines', () => {
    expect(plainAnswerToHtml('I bake rye & spelt.\n\nOven: 250 °C < 300 °C\nevery morning')).toBe(
      '<p>I bake rye &amp; spelt.</p><p>Oven: 250 °C &lt; 300 °C<br>every morning</p>'
    )
  })

  test('reads Windows line breaks and several blank lines as one paragraph break', () => {
    expect(plainAnswerToHtml('one\r\n\r\n\r\ntwo > three')).toBe('<p>one</p><p>two &gt; three</p>')
  })

  test('an answer of spaces only gives no paragraph', () => {
    expect(plainAnswerToHtml('  \n \n ')).toBe('')
  })
})
