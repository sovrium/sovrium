/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { otherCard } from './assist-change-words'

const STAGE = { kind: 'field', name: 'Stage', entity: 'Steps' } as const

describe('otherCard', () => {
  test('names each part changed once, and is empty when nothing changed', () => {
    expect(otherCard('en', 'change', [STAGE, STAGE])).toBe('Changed Stage.')
    expect(otherCard('fr', 'change', [STAGE, { kind: 'field', name: 'Note' }])).toBe(
      'Modifié : Stage et Note.'
    )
    expect(otherCard('en', 'change', [])).toBe('')
  })

  test('names every choice that left, and says that a new record starts with none', () => {
    const changed = [{ ...STAGE, gone: ['New', 'Lost'], startsWithNone: true }] as const
    expect(otherCard('en', 'change', changed)).toBe(
      'Changed Stage. Stage no longer offers New or Lost. A new step now starts with no Stage.'
    )
    expect(otherCard('fr', 'change', changed)).toBe(
      'Modifié : Stage. Stage ne propose plus New ni Lost. Une nouvelle fiche commence maintenant sans Stage.'
    )
  })

  test('says that a part was removed, whatever it was', () => {
    const bills = { kind: 'page', name: 'Bills' } as const
    expect(otherCard('en', 'remove', [bills])).toBe('Removed Bills.')
    expect(otherCard('fr', 'remove', [bills])).toBe('Supprimé : Bills.')
    expect(
      otherCard('en', 'remove', [
        { kind: 'entity', name: 'Bills' },
        bills,
        { kind: 'automation', name: 'Late bills' },
      ])
    ).toBe('Removed Bills and Late bills.')
    expect(otherCard('en', 'remove', [STAGE])).toBe('Removed Stage.')
  })

  test('says whose a detail is when two kinds of thing have one called so', () => {
    const phones = [
      { kind: 'field', name: 'Phone', entity: 'Bookings' },
      { kind: 'field', name: 'Phone', entity: 'Clients', gone: ['Fax'], startsWithNone: true },
    ] as const
    expect(otherCard('en', 'change', phones)).toBe(
      'Changed Phone (Bookings) and Phone (Clients). Phone (Clients) no longer offers Fax. A new client now starts with no Phone.'
    )
    expect(otherCard('fr', 'change', phones)).toBe(
      'Modifié : Phone (Bookings) et Phone (Clients). Phone (Clients) ne propose plus Fax. Une nouvelle fiche commence maintenant sans Phone (Clients).'
    )
  })
})
