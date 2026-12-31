/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { VoiceSchema, VoiceToneSchema } from './voice'

const decodeVoice = Schema.decodeUnknownSync(VoiceSchema)
const decodeTone = Schema.decodeUnknownSync(VoiceToneSchema)

describe('VoiceToneSchema', () => {
  test('accepts all five moments — the four the voice pattern names, plus destructive', () => {
    const tone = {
      empty: 'Say what this is, then the one next action.',
      loading: 'Say how long, and that they can leave.',
      error: 'State the constraint, then offer two ways forward. Never accuse.',
      success: 'One line, ending in a period. No fireworks.',
      destructive: 'Name what is deleted, how many, and whether it is reversible.',
    }

    expect(decodeTone(tone)).toEqual(tone)
  })

  test('accepts a partial tone — an app that has thought about errors and not yet about the rest', () => {
    // Forcing all five would produce filler, which is worse than silence: an
    // invented tone instruction is guidance an agent will actually follow.
    const partial = { error: 'State the constraint, then offer two ways forward.' }

    expect(decodeTone(partial)).toEqual(partial)
  })

  test('accepts an empty tone object', () => {
    expect(decodeTone({})).toEqual({})
  })

  test('rejects an empty tone instruction', () => {
    expect(() => decodeTone({ empty: '' })).toThrow()
  })

  test('rejects a moment the voice contract does not name', () => {
    expect(() =>
      Schema.decodeUnknownSync(VoiceToneSchema, { onExcessProperty: 'error' })({
        error: 'State the constraint.',
        celebration: 'Throw confetti.',
      })
    ).toThrow()
  })
})

describe('VoiceSchema', () => {
  test('round-trips a complete voice declaration', () => {
    const voice = {
      personality: ['warm', 'direct', 'never condescending'],
      pronoun: 'tu',
      prefer: [
        'Lead a CTA with its verb: Déployer, Enregistrer, Supprimer.',
        'Every empty state carries a guidance line naming the next action.',
      ],
      avoid: ['No exclamation marks in product chrome.', 'No emoji.'],
      tone: {
        empty: 'Say what this is, then the one next action.',
        error: 'State the constraint, then offer two ways forward. Never accuse.',
      },
    }

    expect(decodeVoice(voice)).toEqual(voice)
  })

  test('accepts a non-Latin-script pronoun — the register contract is per-language', () => {
    // The reason `pronoun` is a free string rather than
    // `Literals(['tu','vous','you'])`: a three-member union is a French and
    // English contract wearing a universal name, and it refuses the first app
    // authored in a language it never enumerated.
    expect(decodeVoice({ pronoun: 'Sie' })).toEqual({ pronoun: 'Sie' })
    expect(decodeVoice({ pronoun: '您' })).toEqual({ pronoun: '您' })
  })

  test('accepts an empty voice object — every field is optional', () => {
    expect(decodeVoice({})).toEqual({})
  })

  test('rejects an empty pronoun', () => {
    expect(() => decodeVoice({ pronoun: '' })).toThrow()
  })

  test('rejects an empty entry inside prefer or avoid', () => {
    expect(() => decodeVoice({ prefer: ['Lead with the verb.', ''] })).toThrow()
    expect(() => decodeVoice({ avoid: [''] })).toThrow()
  })

  test('exposes `prefer` / `avoid`, never the reserved-word `do` / `dont` pair', () => {
    // `do` is a reserved word: legal as a property, but `const { do } = voice`
    // is a syntax error, so every downstream consumer would have to reach it by
    // bracket access. This asserts the naming decision is actually in the
    // schema rather than only in its prose.
    expect(() =>
      Schema.decodeUnknownSync(VoiceSchema, { onExcessProperty: 'error' })({
        do: ['Lead with the verb.'],
      })
    ).toThrow()
  })
})
