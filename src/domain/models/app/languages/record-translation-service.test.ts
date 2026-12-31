/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  costAfterRequest,
  wouldPassCharacterLimit,
  keptReason,
  languageName,
  modelAsked,
  remainingWaitMs,
  tooLongReason,
  translationDecision,
  translationJob,
  translationMessages,
  translationSettingsHash,
} from './record-translation-service'
import { sha256Hex } from './translation-rules-service'

const settings = {
  tone: 'Warm and plain; short sentences.',
  formality: 'informal' as const,
  glossary: [
    { term: 'linen', translations: { fr: 'lin' }, note: 'The fabric, never bed linen.' },
    { term: 'workspace', translations: { fr: 'espace de travail' } },
  ],
  exclude: ['Atelier Lumen', 'Sovrium'],
}

const shirtName = translationJob({
  sourceText: 'Linen shirt by Atelier Lumen',
  sourceLanguage: 'en',
  targetLanguage: 'fr',
  table: 'products',
  field: 'name',
  settings,
  model: '',
})

describe('translationJob', () => {
  test('carries only the glossary entries and excluded terms the source uses', () => {
    expect(shirtName.glossary.map((entry) => entry.term)).toEqual(['linen'])
    expect(shirtName.exclude).toEqual(['Atelier Lumen'])
    expect(shirtName.formality).toBe('informal')
  })
})

describe('translationMessages', () => {
  test('is exactly the instructions and the source text, nothing else', () => {
    expect(translationMessages(shirtName)).toEqual([
      {
        role: 'system',
        content: [
          'Translate the text from English into French.',
          'Answer with the translation alone, as plain text, with no quotes and no comment.',
          'It is the "name" field of a record of the "products" table.',
          'Tone: Warm and plain; short sentences.',
          'Formality: informal.',
          'Glossary, each term translated exactly as given:',
          '- "linen" → "lin" (The fabric, never bed linen.)',
          'Never translate these terms; keep them exactly as written: "Atelier Lumen".',
        ].join('\n'),
      },
      { role: 'user', content: 'Linen shirt by Atelier Lumen' },
    ])
  })

  test('leaves out every setting the job does not carry', () => {
    const plain = translationJob({
      sourceText: 'Four napkins.',
      sourceLanguage: 'en',
      targetLanguage: 'de',
      table: 'products',
      field: 'description',
      settings: undefined,
      model: '',
    })
    expect(translationMessages(plain)).toEqual([
      {
        role: 'system',
        content: [
          'Translate the text from English into German.',
          'Answer with the translation alone, as plain text, with no quotes and no comment.',
          'It is the "description" field of a record of the "products" table.',
        ].join('\n'),
      },
      { role: 'user', content: 'Four napkins.' },
    ])
  })
})

describe('languageName', () => {
  test('names a language in English, or keeps a code it cannot name', () => {
    expect(languageName('fr')).toBe('French')
    expect(languageName('not a code')).toBe('not a code')
  })
})

describe('translationSettingsHash', () => {
  test('changes with a setting the job sends, and not with one it does not', () => {
    const base = translationSettingsHash(shirtName)
    expect(translationSettingsHash({ ...shirtName, tone: 'Formal.' })).not.toBe(base)
    expect(translationSettingsHash({ ...shirtName, model: 'mistral-small' })).not.toBe(base)
    const otherGlossary = translationJob({
      sourceText: 'Linen shirt by Atelier Lumen',
      sourceLanguage: 'en',
      targetLanguage: 'fr',
      table: 'products',
      field: 'name',
      settings: { ...settings, glossary: [settings.glossary[0]!] },
      model: '',
    })
    expect(translationSettingsHash(otherGlossary)).toBe(base)
  })
})

describe('translationDecision', () => {
  const memory = { sourceHash: 'source', settingsHash: 'settings', valueHash: sha256Hex('lin') }
  const decide = (
    current: string | undefined,
    overrides: Readonly<{ sourceHash?: string; replace?: 'own' | 'all' }> = {}
  ) =>
    translationDecision({
      memory,
      current,
      sourceHash: overrides.sourceHash ?? 'source',
      settingsHash: 'settings',
      replace: overrides.replace ?? 'own',
    })

  test('reuses an unchanged translation the step wrote', () => {
    expect(decide('lin')).toBe('reuse')
  })

  test('translates an empty language, and a stale one the step wrote', () => {
    expect(decide(undefined)).toBe('translate')
    expect(decide('lin', { sourceHash: 'changed' })).toBe('translate')
  })

  test('keeps a value a person wrote, unless every language is replaced', () => {
    expect(decide('toile')).toBe('keep')
    expect(decide('toile', { replace: 'all' })).toBe('translate')
    expect(
      translationDecision({
        memory: undefined,
        current: 'toile',
        sourceHash: 'source',
        settingsHash: 'settings',
        replace: 'own',
      })
    ).toBe('keep')
  })
})

describe('costAfterRequest', () => {
  test('a request cut by the time limit counts one call and its source characters', () => {
    expect(costAfterRequest({ calls: 2, characters: 40 }, 25)).toEqual({ calls: 3, characters: 65 })
  })

  test('keeps the rest of the tally as it was', () => {
    expect(costAfterRequest({ calls: 0, characters: 0, waitedMs: 7 }, 3)).toEqual({
      calls: 1,
      characters: 3,
      waitedMs: 7,
    })
  })
})

describe('wouldPassCharacterLimit', () => {
  test("a cut request's characters count toward maxCharacters", () => {
    const afterCut = costAfterRequest({ calls: 0, characters: 0 }, 30)
    expect(wouldPassCharacterLimit(afterCut, 20, 40)).toBe(true)
    expect(wouldPassCharacterLimit(afterCut, 10, 40)).toBe(false)
  })
})

describe('tooLongReason', () => {
  test('names the characters and the limit', () => {
    expect(tooLongReason(25_000, 20_000)).toBe('too long: 25000 characters over the 20000 limit')
  })
})

describe('keptReason', () => {
  test('says the step never wrote a value it has no memory of', () => {
    expect(keptReason(undefined)).toBe('not written by the step')
  })

  test('says a value changed since the step wrote it', () => {
    expect(keptReason({ sourceHash: 's', settingsHash: 'p', valueHash: 'v' })).toBe(
      'changed since the step wrote it'
    )
  })
})

/** The settings hash of the shirt's name, asked from `model`. */
const hash = (model: string) => translationSettingsHash({ ...shirtName, model })

describe('modelAsked', () => {
  test("the instance's model, else the provider's default", () => {
    const provider = 'ollama'
    expect(modelAsked({ instanceModel: 'llama3.2', provider })).toBe('llama3.2')
    expect(modelAsked({ instanceModel: ' ', provider })).toBe('ollama:default')
  })

  test('changing the instance model or the provider changes the settings hash', () => {
    const ollama = modelAsked({ instanceModel: undefined, provider: 'ollama' })
    const openai = modelAsked({ instanceModel: undefined, provider: 'openai' })
    const pinned = modelAsked({ instanceModel: 'llama3.2', provider: 'ollama' })
    expect(new Set([hash(ollama), hash(openai), hash(pinned)]).size).toBe(3)
  })
})

describe('remainingWaitMs', () => {
  test('a run may wait 120 seconds on the provider, never less than nothing', () => {
    expect(remainingWaitMs(0)).toBe(120_000)
    expect(remainingWaitMs(119_000)).toBe(1000)
    expect(remainingWaitMs(125_000)).toBe(0)
  })
})
