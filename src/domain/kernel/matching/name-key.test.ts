/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { foldedName, nameFoldOf, nameSpellings } from '@/domain/models/app/tables/name-fold-service'
import { nameKeyOf } from './name-key'

const isSameName = (one: string, other: string): boolean => nameKeyOf(one) === nameKeyOf(other)

describe('nameKeyOf', () => {
  test('sets letter case and accents aside, however they are encoded', () => {
    expect(isSameName('nordic timber', 'Nordic Timber')).toBe(true)
    expect(isSameName('ecole', 'École')).toBe(true)
    expect(isSameName('Cafe\u0301', 'CAFÉ')).toBe(true)
    expect(isSameName('Андрей', 'АНДРЕЙ')).toBe(true)
  })

  test('keeps names apart that differ by a sign, a space or a word', () => {
    expect(isSameName('C', 'C#')).toBe(false)
    expect(isSameName('C#', 'C++')).toBe(false)
    expect(isSameName('Vis 1.5', 'Vis 15')).toBe(false)
    expect(isSameName('A & B', 'AB')).toBe(false)
    expect(isSameName('Nordic Timber', 'Nordic Timber 01')).toBe(false)
  })

  test('reads a no-break space as a space', () => {
    expect(isSameName('Nordic\u00a0Timber', 'Nordic Timber')).toBe(true)
  })

  test('keeps the marks that make another letter in their own script', () => {
    expect(isSameName('ガス', 'カス')).toBe(false)
    expect(isSameName('की', 'का')).toBe(false)
  })

  test('is a comparison the database lookup of a name can take', () => {
    const fold = nameFoldOf(nameKeyOf)
    for (const name of ['Électricité Moreau', 'C# & Søn, S.R.L.', 'Vis\u00a01.5']) {
      expect(foldedName(fold, name)).toBe(nameKeyOf(name))
      expect(nameSpellings(fold, nameKeyOf, name.toUpperCase())).toContain(foldedName(fold, name))
    }
    expect(nameSpellings(fold, nameKeyOf, 'C')).not.toContain(foldedName(fold, 'C#'))
    expect(nameSpellings(fold, nameKeyOf, 'ガス')).toContain(foldedName(fold, 'ガス'))
  })
})
