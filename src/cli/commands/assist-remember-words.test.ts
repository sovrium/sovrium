/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { firstLine, giveUpWords } from './assist-give-up-words'
import { rememberedCard } from './assist-remember-words'

const remember = (args: Record<string, unknown>) => ({
  id: 'call-1',
  name: 'sovrium_remember',
  arguments: args,
})

describe('rememberedCard', () => {
  test('a word and its meaning, then where to find it, on its own line', () => {
    expect(
      rememberedCard('en', remember({ term: 'Job', meaning: 'an invoice over 1,000 euros.' }))
    ).toBe('Remembered: “Job” means an invoice over 1,000 euros.\nYou find it in the Context tab.')
  })

  test('a rule in French, as said', () => {
    expect(rememberedCard('fr', remember({ rule: 'Pas de facture le dimanche' }))).toBe(
      'Retenu : Pas de facture le dimanche\nTu le retrouves dans l’onglet Contexte.'
    )
  })

  test('a word kept without a meaning names the word alone, in English and in French', () => {
    const kept = remember({ term: 'Job', for: 'invoices', avoid: 'quotes' })
    expect(rememberedCard('en', kept)).toBe('Remembered: “Job”.\nYou find it in the Context tab.')
    expect(rememberedCard('fr', kept)).toBe(
      'Retenu : « Job ».\nTu le retrouves dans l’onglet Contexte.'
    )
  })

  test('nothing for a forget, nor for another operation', () => {
    expect(rememberedCard('en', remember({ term: 'Job', forget: true }))).toBeUndefined()
    expect(
      rememberedCard('en', { id: 'call-2', name: 'sovrium_add_field', arguments: {} })
    ).toBeUndefined()
  })

  test('a stop or a give-up quotes its first line', () => {
    const card = rememberedCard('fr', remember({ rule: 'Pas de facture le dimanche' })) ?? ''
    expect(firstLine(card)).toBe('Retenu : Pas de facture le dimanche')
    expect(giveUpWords('fr', 'x', [card])).toContain(
      'J’ai fait une partie de ta demande : Retenu : Pas de facture le dimanche.'
    )
  })
})
