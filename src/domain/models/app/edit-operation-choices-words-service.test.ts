/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import {
  offeredWords,
  offeringChanged,
  type Offering,
} from './edit-operation-choices-words-service'

const OPTIONS = ['New', 'Won', 'Lost']

/** Stage of Steps, starting at `start`, once it offers `after` and its `dropped` choices are gone. */
const offering = (
  start: unknown,
  { dropped, startsAt }: { readonly dropped: readonly string[]; readonly startsAt?: unknown },
  labels: Readonly<Record<string, string>> = { label: 'Step', labelPlural: 'Steps' }
): Offering => {
  const raw = { id: 1, name: 'stage', label: 'Stage', type: 'single-select', options: OPTIONS }
  const field = start === undefined ? raw : { ...raw, default: start }
  const parts = readAppParts({ tables: [{ id: 1, name: 'steps', ...labels, fields: [field] }] })
  const [entity] = parts.entities
  const input = { text: '', parts, roles: [], signIn: true }
  return {
    detail: { input, entity: entity!, field: entity!.fields[0]! },
    after: { ...raw, ...(startsAt === undefined ? {} : { default: startsAt }) },
    dropped,
  }
}

describe('offeredWords', () => {
  test('names each choice that left, and says that a new record starts with none', () => {
    expect(offeredWords([offering('New', { dropped: ['New', 'Lost'] })], ['Won', 'On hold'])).toBe(
      'Stage of Steps now offers Won and On hold, and no longer New or Lost. A new step now starts with no Stage.'
    )
  })

  test('says nothing of the start while one stands, or when there never was one', () => {
    for (const each of [
      offering('New', { dropped: ['Lost'], startsAt: 'New' }),
      offering(undefined, { dropped: ['Lost'] }),
    ])
      expect(offeredWords([each], ['New', 'Won'])).toBe(
        'Stage of Steps now offers New and Won, and no longer Lost.'
      )
  })

  test('says nothing that left when a choice was only added', () => {
    const added = offering('New', { dropped: [], startsAt: 'New' })
    expect(offeredWords([added], [...OPTIONS, 'On hold'])).toBe(
      'Stage of Steps now offers New, Won, Lost and On hold.'
    )
  })

  test('names what only a copy of the detail loses', () => {
    const own = offering(undefined, { dropped: ['Lost'] })
    const copy = offering(undefined, { dropped: ['lost', 'Won'] }, { labelPlural: 'Messages' })
    expect(offeredWords([own, copy], ['New'])).toBe(
      'Stage of Steps now offers New, and no longer Lost. Stage of Messages no longer offers Won.'
    )
  })
})

describe('offeringChanged', () => {
  test('hands the choices that left and the lost start beside the detail', () => {
    expect(offeringChanged(offering('New', { dropped: ['New', 'Lost'] }))).toEqual([
      {
        kind: 'field',
        name: 'Stage',
        entity: 'Steps',
        gone: ['New', 'Lost'],
        startsWithNone: true,
      },
    ])
    expect(offeringChanged(offering('New', { dropped: [], startsAt: 'New' }))).toEqual([
      { kind: 'field', name: 'Stage', entity: 'Steps' },
    ])
  })
})
