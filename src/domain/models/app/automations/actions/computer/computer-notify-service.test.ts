/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computerNotifyArgs, cutWithEllipsis } from './computer-notify-service'

describe('cutWithEllipsis', () => {
  test('leaves a text that fits unchanged', () => {
    expect(cutWithEllipsis('Invoice paid', 100)).toBe('Invoice paid')
    expect(cutWithEllipsis('x'.repeat(100), 100)).toBe('x'.repeat(100))
  })

  test('cuts a longer text to the cap, ellipsis included, without trailing spaces', () => {
    const cut = cutWithEllipsis('word '.repeat(30), 101)
    expect([...cut]).toHaveLength(100)
    expect(cut.endsWith('word…')).toBe(true)
  })

  test('counts characters as a person reads them, not UTF-16 units', () => {
    const emoji = '😀'.repeat(100)
    expect(cutWithEllipsis(emoji, 100)).toBe(emoji)
    expect([...cutWithEllipsis('😀'.repeat(101), 100)]).toHaveLength(100)
  })
})

describe('computerNotifyArgs', () => {
  test('passes a rendered title and body that fit', () => {
    expect(
      computerNotifyArgs({ title: 'Invoice 12 paid', body: 'ACME paid.', automationName: 'paid' })
    ).toEqual({ title: 'Invoice 12 paid', body: 'ACME paid.' })
  })

  test('cuts a title over 100 and a body over 500 characters', () => {
    const args = computerNotifyArgs({
      title: 't'.repeat(140),
      body: 'b'.repeat(900),
      automationName: 'paid',
    })
    expect([...args.title]).toHaveLength(100)
    expect([...String(args.body)]).toHaveLength(500)
    expect(args.body?.endsWith('…')).toBe(true)
  })

  test('shows the automation name for a title that renders empty, and leaves out an empty body', () => {
    expect(computerNotifyArgs({ title: '  ', body: '', automationName: 'invoice-paid' })).toEqual({
      title: 'invoice-paid',
    })
    expect(computerNotifyArgs({ title: undefined, body: 3, automationName: 'x' })).toEqual({
      title: 'x',
    })
  })
})
