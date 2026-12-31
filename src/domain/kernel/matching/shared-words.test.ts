/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { guessBySharedWords, matchHeaderToField } from './shared-words'

const fields = ['number', 'amount_excl_tax', 'sent_on', 'email'] as const

describe('guessBySharedWords', () => {
  test('takes the field sharing the most words, accents and case aside', () => {
    expect(guessBySharedWords('Email Address', fields)).toBe('email')
    expect(guessBySharedWords('AMOUNT with TAX', ['tax', 'amount_excl_tax'])).toBe(
      'amount_excl_tax'
    )
    expect(guessBySharedWords('Numéro client', ['numero'])).toBe('numero')
  })

  test('takes the first in the alphabet of two that share as many', () => {
    expect(guessBySharedWords('Full name', ['last_name', 'first_name'])).toBe('first_name')
    expect(guessBySharedWords('Client name', ['name.fr', 'name'])).toBe('name')
  })

  test('names nothing where no whole word is shared', () => {
    expect(guessBySharedWords('Code chantier', fields)).toBeUndefined()
    expect(guessBySharedWords('Mail', fields)).toBeUndefined()
    expect(guessBySharedWords('—', fields)).toBeUndefined()
    expect(guessBySharedWords('Email', [])).toBeUndefined()
  })
})

describe('matchHeaderToField', () => {
  test('takes the field of that name before one sharing a word', () => {
    expect(matchHeaderToField('Address', ['address_line', 'address'])).toBe('address')
    expect(matchHeaderToField(' EMAIL ', fields)).toBe('email')
    expect(matchHeaderToField('Email Address', fields)).toBe('email')
  })

  test('leaves an empty or unknown header unmatched', () => {
    expect(matchHeaderToField('  ', fields)).toBeUndefined()
    expect(matchHeaderToField('Code chantier', fields)).toBeUndefined()
  })
})
