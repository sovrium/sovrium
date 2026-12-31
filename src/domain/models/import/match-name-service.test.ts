/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isNamed,
  joinedPartsOf,
  matchFoldKeyOf,
  matchKeyOf,
  matchKeysOf,
  ownNamesOf,
} from './match-name-service'

describe('matchKeyOf', () => {
  test('sets case, accents, spaces and punctuation aside', () => {
    expect(matchKeyOf('E-mail')).toBe(matchKeyOf('email'))
    expect(matchKeyOf('  Sociétés ')).toBe('societes')
    expect(matchKeyOf('last_contacted')).toBe(matchKeyOf('Last contacted'))
  })

  test('keeps names whole, and other alphabets', () => {
    expect(matchKeyOf('Contacts archive')).not.toBe(matchKeyOf('Contacts'))
    expect(matchKeyOf('連絡先')).toBe('連絡先')
    expect(matchKeysOf(['—', 'Nom', 'nom'])).toEqual(new Set(['nom']))
  })

  test('sets signs and the marks of every script aside, where a plain name comparison keeps them', () => {
    expect(matchKeyOf('Durand-Fils')).toBe(matchKeyOf('Durand & Fils'))
    expect(matchKeyOf('Moreau SA.')).toBe(matchKeyOf('Moreau SA'))
    expect(matchKeyOf('ガス')).toBe('カス')
    expect(matchKeyOf('Nordic\u00a0Timber')).toBe('nordictimber')
  })

  test('keeps a sign written tight between two digits, the point and the comma being one', () => {
    expect(matchKeyOf('Branch 1.5')).toBe(matchKeyOf('BRANCH 1,5'))
    expect(matchKeyOf('Branch 1.5')).not.toBe(matchKeyOf('Branch 15'))
    expect(matchKeyOf('2024\u2013001')).toBe(matchKeyOf('2024-001'))
    expect(matchKeyOf('2024-001')).not.toBe(matchKeyOf('2024001'))
    expect(matchKeyOf('Pipe \u00bd')).toBe(matchKeyOf('Pipe 1/2'))
    expect(matchKeyOf('2024 - 001')).toBe('2024001')
    expect(matchKeyOf('2024_001')).toBe('2024001')
  })

  test('keeps a plus closing a word and a sharp after a single letter', () => {
    expect(matchKeyOf('Canal+')).not.toBe(matchKeyOf('Canal'))
    expect(matchKeyOf('C++')).toBe('c++')
    expect(matchKeyOf('C++lib')).toBe('clib')
    expect(matchKeyOf('+33 6')).toBe('336')
    expect(matchKeyOf('C#')).not.toBe(matchKeyOf('C'))
    expect(matchKeyOf('Order #')).toBe(matchKeyOf('Order'))
    expect(matchKeyOf('Invoice#')).toBe(matchKeyOf('Invoice'))
    expect(matchKeyOf('+ #')).toBe('')
  })
})

describe('matchFoldKeyOf', () => {
  test('reads names a sign tells apart as one', () => {
    expect(matchFoldKeyOf('Branch 1.5')).toBe(matchFoldKeyOf('Branch 15'))
    expect(matchFoldKeyOf('C#')).toBe('c')
  })
})

describe('isNamed', () => {
  test('knows an identifier under the name it was written from', () => {
    const own = ownNamesOf('budget_2024_2025', [])
    expect(isNamed(own, 'Budget 2024-2025')).toBe(true)
    expect(isNamed(own, 'Budget 20242025')).toBe(true)
    expect(isNamed(own, 'Budget 2024')).toBe(false)
  })

  test('tells names shown apart by their signs, and a text of signs names nothing', () => {
    const own = ownNamesOf('size_15', ['Size 15'])
    expect(isNamed(own, 'SIZE 15')).toBe(true)
    expect(isNamed(own, 'Size 1.5')).toBe(false)
    expect(isNamed(ownNamesOf('field', []), '\u2014')).toBe(false)
  })
})

describe('joinedPartsOf', () => {
  test('reads the parts in the order of the word', () => {
    expect(joinedPartsOf('prénom + nom')).toEqual(['prenom', 'nom'])
    expect(joinedPartsOf('nom')).toBeUndefined()
    expect(joinedPartsOf('nom +')).toBeUndefined()
  })
})
