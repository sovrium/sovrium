/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { choicesAsPosted } from './form-refused-choices'

const item = (value: string, index: number, last: boolean) =>
  `<li data-ranking-item=""><input type="hidden" name="top" value="${value}"/>` +
  `<span class="w-5" data-ranking-position="">${index + 1}</span><span>${value}</span>` +
  `<button type="button" data-ranking-move="up" aria-label="up"${index === 0 ? ' disabled=""' : ''}></button>` +
  `<button type="button" data-ranking-move="down" aria-label="down"${last ? ' disabled=""' : ''}></button></li>`

const form = [
  '<form>',
  '<input type="radio" name="ease" value="3" checked=""/>',
  '<input type="radio" name="ease" value="4"/>',
  '<input type="checkbox" name="channels[orders]" value="email"/>',
  '<input type="checkbox" name="channels[orders]" value="sms" checked=""/>',
  '<input type="checkbox" name="off" value="x" disabled="" checked=""/>',
  '<ol role="list" data-ranking-list="">',
  item('a', 0, false),
  item('b', 1, false),
  item('c', 2, true),
  '</ol></form>',
].join('')

describe('choicesAsPosted', () => {
  const html = choicesAsPosted(form, {
    ease: '4',
    'channels[orders]': ['email'],
    top: ['c', 'a', 'b'],
  })

  test('checks each radio and checkbox as posted, and leaves a disabled one as drawn', () => {
    expect(html).toContain('<input type="radio" name="ease" value="3"/>')
    expect(html).toContain('<input type="radio" name="ease" value="4" checked=""/>')
    expect(html).toContain('name="channels[orders]" value="email" checked=""/>')
    expect(html).toContain('name="channels[orders]" value="sms"/>')
    expect(html).toContain('name="off" value="x" disabled="" checked=""/>')
  })

  test('orders a ranking as posted, numbered again with its ends disabled', () => {
    const values = Array.from(html.matchAll(/name="top" value="(\w)"/g), (m) => m[1])
    expect(values).toEqual(['c', 'a', 'b'])
    const positions = Array.from(html.matchAll(/data-ranking-position="">(\d)/g), (m) => m[1])
    expect(positions).toEqual(['1', '2', '3'])
    expect(html.match(/disabled=""/g)?.length).toBe(3)
    expect(html).toContain('data-ranking-move="up" aria-label="up" disabled=""')
  })

  test('leaves a ranking that was not posted as drawn', () => {
    expect(choicesAsPosted(form, {})).toContain(item('a', 0, false))
  })
})
