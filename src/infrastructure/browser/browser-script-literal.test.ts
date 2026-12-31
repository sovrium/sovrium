/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { toScriptLiteral } from './browser-script-literal'

const SAMPLES: readonly unknown[] = [
  null,
  42,
  true,
  'plain text',
  '</script><script>',
  'a/b <c> \u2028 \u2029 "quoted" \\ back',
  { role: 'button', name: 'Send </b>', nth: 0 },
  ['x', { nested: ['<', '>', '/'] }],
]

describe('toScriptLiteral', () => {
  test('reads back as the same value JSON would carry', () => {
    for (const value of SAMPLES)
      expect(JSON.parse(toScriptLiteral(value))).toEqual(JSON.parse(JSON.stringify(value)))
  })

  test('holds none of the characters that could end a string or a script', () => {
    for (const value of SAMPLES) expect(toScriptLiteral(value)).not.toMatch(/[<>/\u2028\u2029]/)
  })

  test('writes those characters as unicode escapes', () => {
    expect(toScriptLiteral('</x>\u2028\u2029')).toBe(String.raw`"\u003C\u002Fx\u003E\u2028\u2029"`)
  })

  test('turns undefined into null', () => {
    expect(toScriptLiteral(undefined)).toBe('null')
  })

  test('leaves JSON without those characters untouched', () => {
    const value = { query: 'Submit', nth: 2, exact: false }
    expect(toScriptLiteral(value)).toBe(JSON.stringify(value))
  })
})
