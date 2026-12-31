/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { eventPartMarks } from './calendar-dom-classes'

describe('eventPartMarks: an event class steps back only what it names', () => {
  test('an ink and a border each mark their own property; a fill needs no mark', () => {
    expect(eventPartMarks('bg-card')).toBe('')
    expect(eventPartMarks('text-white')).toBe('sv-event-ink')
    expect(eventPartMarks('border-2')).toBe('sv-event-edge')
    expect(eventPartMarks('border-red-500')).toBe('sv-event-edge-ink')
    expect(eventPartMarks('bg-card text-foreground border border-border')).toBe(
      'sv-event-ink sv-event-edge sv-event-edge-ink'
    )
  })

  test('a size with its line height, a wrap or a shadow is not a text colour', () => {
    expect(eventPartMarks('text-xs/5')).toBe('')
    expect(eventPartMarks('text-sm/[1.1]')).toBe('')
    expect(eventPartMarks('text-shadow-sm text-shadow-red-500')).toBe('')
    expect(eventPartMarks('text-[13px] text-(length:--size)')).toBe('')
  })

  test('variants and important marks are read through', () => {
    expect(eventPartMarks('[&>*]:text-red-500')).toBe('sv-event-ink')
    expect(eventPartMarks('!border-2 text-sm!')).toBe('sv-event-edge')
  })
})
