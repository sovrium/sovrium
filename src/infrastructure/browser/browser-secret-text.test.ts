/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { installPageCovers } from './browser-page-covers-runtime'
import { withTypedSecret } from './browser-page-state'
import { hideSecretsIn } from './browser-secret-text'

const CARD = '4970 1012 3456 7890'

describe('hideSecretsIn', () => {
  test('hides only the part of a text that shows the secret', () => {
    expect(hideSecretsIn(`Card ${CARD} accepted`, [CARD])).toBe('Card *** accepted')
    expect(hideSecretsIn('Token saved: tok_9f3a71c', ['tok_9f3a71c'])).toBe('Token saved: ***')
  })

  test('finds a secret without its spaces, with invisible characters, or in another Unicode form', () => {
    expect(hideSecretsIn('4970101234567890', [CARD])).toBe('***')
    expect(hideSecretsIn('n\u00B0 4970\u200B1012\u200C3456\uFEFF7890.', [CARD])).toBe(
      'n\u00B0 ***.'
    )
    expect(hideSecretsIn('mot de passe: caf\u00E9-42', ['cafe\u0301-42'])).toBe('mot de passe: ***')
  })

  test('finds a secret in an address, spelled as an address spells it', () => {
    const shown = hideSecretsIn(`https://pay.example/ok?card=4970+1012+3456+7890&step=2`, [CARD])
    expect(shown).toBe('https://pay.example/ok?card=***&step=2')
    expect(hideSecretsIn('https://pay.example/c/4970%201012%203456%207890', [CARD])).toBe(
      'https://pay.example/c/***'
    )
  })

  test('finds a secret in an address however the page or the browser encoded it', () => {
    const secret = "it's (hidden)!x~"
    for (const address of [
      'https://pay.example/?raw=it%27s%20(hidden)!x~',
      'https://pay.example/?form=it%27s+%28hidden%29%21x%7E',
      "https://pay.example/p/it's%20(hidden)!x~",
    ])
      expect(hideSecretsIn(address, [secret])).toMatch(/=\*\*\*$|\/p\/\*\*\*$/)
  })

  test('leaves a fragment, another case and a short value as they are', () => {
    expect(hideSecretsIn('\u2022\u2022\u2022\u2022 7890', [CARD])).toBe(
      '\u2022\u2022\u2022\u2022 7890'
    )
    expect(hideSecretsIn('HUNTER-TWO', ['hunter-two'])).toBe('HUNTER-TWO')
    expect(hideSecretsIn('code 42 sent', ['42'])).toBe('code 42 sent')
  })

  test('answers the very same text when nothing is found, and hides every place a secret shows', () => {
    const text = 'Total  1480.00 EUR'
    expect(hideSecretsIn(text, [CARD])).toBe(text)
    expect(hideSecretsIn(text, [])).toBe(text)
    expect(hideSecretsIn('abc-123 then abc-123', ['abc-123'])).toBe('*** then ***')
  })
})

/** The bracketed class of ignored characters a function's source spells. */
const ignoredClassIn = (source: string): readonly string[] =>
  source.match(/\[\\s\\u200B[^\]]*\]/g) ?? []

describe('the characters a secret is found without', () => {
  test('are the ones a screenshot ignores', () => {
    const own = ignoredClassIn(String(hideSecretsIn))
    expect(own).toHaveLength(1)
    expect(ignoredClassIn(String(installPageCovers))).toEqual(own)
  })

  test('are the ones the engine ignores when it decides whether a secret is long enough', () => {
    const disagree: string[] = []
    for (let code = 0; code <= 0xff_ff; code += 1) {
      if (code >= 0xd8_00 && code <= 0xdf_ff) continue
      const char = String.fromCharCode(code)
      const ignoredHere = hideSecretsIn(`x 1${char}23 y`, ['123']) === 'x *** y'
      const ignoredThere = withTypedSecret([], `12${char}`).length === 0
      if (ignoredHere !== ignoredThere) disagree.push(code.toString(16))
    }
    expect(disagree).toEqual([])
  })
})
