/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  changeWords,
  refusedLiveSummary,
  wouldBreakSummary,
} from './edit-operation-refusal-service'
import type { AppPart } from '@/domain/models/api/config'

const bytes = (text: string): number => new TextEncoder().encode(text).length

const ENGINEER: readonly AppPart[] = [{ kind: 'field', name: 'Engineer', entity: 'Bookings' }]

/** What every would-break-app summary must hold to (the general rule). */
const followsTheRule = (summary: string): void => {
  expect(bytes(summary)).toBeLessThanOrEqual(500)
  expect(summary.toLowerCase()).not.toContain('another way')
  expect(summary).toContain('nothing')
  // No option name, file excerpt or engine error.
  expect(summary).not.toMatch(/auth|user field|type:|\.ya?ml|config|schema|decode/i)
}

describe('wouldBreakSummary', () => {
  test('names what the change touched and that it could not be made as asked', () => {
    const summary = wouldBreakSummary(ENGINEER)
    expect(summary).toBe(
      'The app would not start with this change to the detail Engineer of Bookings, so nothing was written. It could not be made as asked.'
    )
    followsTheRule(summary)
  })

  test('says "this change" when it touched nothing it can name', () => {
    const summary = wouldBreakSummary([])
    expect(summary).toContain('with this change, so nothing was written')
    followsTheRule(summary)
  })

  test('stays within 500 bytes with long names', () => {
    const long = 'Very long detail name '.repeat(8).trim()
    expect(
      bytes(wouldBreakSummary([{ kind: 'field', name: long, entity: 'Bookings' }]))
    ).toBeLessThanOrEqual(500)
  })
})

describe('changeWords', () => {
  test('names each kind of part as the person sees it', () => {
    expect(changeWords([])).toBe('this change')
    expect(
      changeWords([
        { kind: 'entity', name: 'Rooms' },
        { kind: 'page', name: 'Rooms', showMe: '/rooms' },
        { kind: 'access', name: 'Rooms' },
      ])
    ).toBe('this change to Rooms, the page Rooms and who may use Rooms')
    expect(changeWords([{ kind: 'label', name: 'Studio' }])).toBe('this change to the name Studio')
  })
})

describe('refusedLiveSummary', () => {
  test('says what the file holds now, naming the change, never "another way"', () => {
    const previous = refusedLiveSummary('previous', ENGINEER)
    expect(previous).toBe(
      'The running app refused this change to the detail Engineer of Bookings, so it was taken back and nothing changed. It could not be made as asked.'
    )
    followsTheRule(previous)
    expect(refusedLiveSummary('saved-since', ENGINEER)).not.toContain('taken back')
    expect(refusedLiveSummary('refused-change', ENGINEER)).toContain('still holds it')
  })
})
