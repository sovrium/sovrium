/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { foldedName, nameFoldOf, nameSpellings } from './name-fold-service'

/** A comparison of the same shape as the import's: marks, case and signs set aside. */
const keyOf = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')

const fold = nameFoldOf(keyOf)

describe('nameFoldOf', () => {
  test('folds a Latin name exactly as the comparison does', () => {
    const names = [
      'Électricité  Moreau',
      'ELECTRICITE-MOREAU',
      'Brasserie « du Port »',
      'Škoda & Søn’s Œuvre',
      'Țară și Împărat, S.R.L.',
      'Łódź_2½',
      'Cafe\u0301',
    ]
    names.forEach((name) => expect(foldedName(fold, name)).toBe(keyOf(name)))
  })

  test('holds no character the comparison leaves as it is', () => {
    expect(fold.every(([from, to]) => from !== to)).toBe(true)
    expect(fold.some(([from]) => from === 'a' || from === '7')).toBe(false)
  })
})

describe('nameSpellings', () => {
  test('gives one spelling for a Latin name', () => {
    expect(nameSpellings(fold, keyOf, 'Électricité Moreau')).toEqual(['electricitemoreau'])
  })

  test('gives the usual spellings of a name in another script', () => {
    const spellings = nameSpellings(fold, keyOf, 'иван петров')
    expect(spellings).toContain(foldedName(fold, 'Иван Петров'))
    expect(spellings).toContain(foldedName(fold, 'ИВАН ПЕТРОВ'))
  })
})
