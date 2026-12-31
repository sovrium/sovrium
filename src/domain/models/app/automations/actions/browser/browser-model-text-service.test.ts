/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { textsWrittenIn } from './browser-model-text-service'

describe('textsWrittenIn', () => {
  test('lists every locator field a call names, each on its own', () => {
    const texts = textsWrittenIn({
      target: {
        role: 'button',
        name: 'Pay 482',
        label: 'Code',
        text: 'Confirm',
        placeholder: 'e.g. 123',
        testId: 'pay',
        selector: '#pay',
      },
    })
    for (const text of ['button', 'Pay 482', 'Code', 'Confirm', 'e.g. 123', 'pay', '#pay']) {
      expect(texts).toContain(text)
    }
  })

  test('lists a fill text, a choice, a key, an address and an answer', () => {
    expect(textsWrittenIn({ value: '4821' })).toContain('4821')
    expect(textsWrittenIn({ option: 'Card 4821' })).toContain('Card 4821')
    expect(textsWrittenIn({ key: '4821' })).toContain('4821')
    expect(textsWrittenIn({ url: 'https://a.example/?q=4821' })).toContain(
      'https://a.example/?q=4821'
    )
    const done = textsWrittenIn({ summary: 'Paid', output: { code: '4821', total: 12 } })
    expect(done).toContain('Paid')
    expect(done).toContain('4821')
    expect(done).toContain('12')
  })

  test('lists each key of an object, a key the engine may quote as unknown', () => {
    expect(textsWrittenIn({ target: { '4821': 'x' } })).toContain('4821')
  })

  test('lists an address decoded, with + read as a space', () => {
    const texts = textsWrittenIn({ url: 'https://a.example/?q=4970%201012+3456' })
    expect(texts).toContain('https://a.example/?q=4970 1012+3456')
    expect(texts).toContain('https://a.example/?q=4970 1012 3456')
  })

  test('lists an address as the browser reads it: its host lowercased, wide digits made plain', () => {
    const texts = textsWrittenIn({ url: 'https://４８２１.EXAMPLE.com/a' })
    expect(texts).toContain('https://4821.example.com/a')
    expect(textsWrittenIn({ url: 'https://ABC123.example.com' })).toContain(
      'https://abc123.example.com/'
    )
  })

  test('keeps a text that holds no valid encoding as written', () => {
    expect(textsWrittenIn({ name: '100%' })).toEqual(['name', '100%'])
  })

  test('lists a number as written and as an error counts it from one', () => {
    const texts = textsWrittenIn({ target: { role: 'button', nth: 481 } })
    expect(texts).toContain('481')
    expect(texts).toContain('482')
  })

  test('lists array items and never joins two fields', () => {
    const texts = textsWrittenIn({ list: ['48', '21'] })
    expect(texts).toContain('48')
    expect(texts).toContain('21')
    expect(texts).not.toContain('4821')
  })

  test('lists nothing for booleans, null and empty text', () => {
    expect(textsWrittenIn({ exact: true, none: null, empty: '' })).toEqual([
      'exact',
      'none',
      'empty',
    ])
  })
})
