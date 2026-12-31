/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { transcriptionRequestFieldsSchema, transcriptionResponseSchema } from './transcriptions'

describe('transcriptionRequestFieldsSchema', () => {
  test('accepts a request that sends only the file (no text fields)', () => {
    const result = decodeOrThrow(transcriptionRequestFieldsSchema)({})
    expect(result.language).toBeUndefined()
    expect(result.quality).toBeUndefined()
  })

  test('accepts a French dictation on the fast tier', () => {
    const result = decodeOrThrow(transcriptionRequestFieldsSchema)({
      language: 'fr',
      quality: 'fast',
    })
    expect(result.language).toBe('fr')
    expect(result.quality).toBe('fast')
  })

  test('accepts a text field present but undefined, the shape a parsed multipart body produces', () => {
    const result = decodeOrThrow(transcriptionRequestFieldsSchema)({
      language: undefined,
      quality: undefined,
    })
    expect(result.language).toBeUndefined()
  })

  test('rejects a regional language tag', () => {
    expect(() => decodeOrThrow(transcriptionRequestFieldsSchema)({ language: 'fr-FR' })).toThrow()
  })

  test('rejects an unknown quality tier', () => {
    expect(() => decodeOrThrow(transcriptionRequestFieldsSchema)({ quality: 'best' })).toThrow()
  })
})

describe('transcriptionResponseSchema', () => {
  test('accepts a full response from an engine that reports language and duration', () => {
    const result = decodeOrThrow(transcriptionResponseSchema)({
      text: 'Bonjour, je voudrais relancer le devis de la semaine dernière.',
      language: 'fr',
      durationSeconds: 4.2,
      model: 'whisper-large-v3-turbo',
    })
    expect(result.text).toContain('devis')
    expect(result.durationSeconds).toBe(4.2)
  })

  test('accepts a minimal response from an engine that reports only the text', () => {
    const result = decodeOrThrow(transcriptionResponseSchema)({
      text: 'Bonjour.',
      model: 'parakeet-tdt-0.6b-v3',
    })
    expect(result.language).toBeUndefined()
    expect(result.durationSeconds).toBeUndefined()
  })

  test('rejects a response without the model that produced it', () => {
    expect(() => decodeOrThrow(transcriptionResponseSchema)({ text: 'Bonjour.' })).toThrow()
  })

  test('rejects a negative duration', () => {
    expect(() =>
      decodeOrThrow(transcriptionResponseSchema)({
        text: 'Bonjour.',
        model: 'whisper-large-v3',
        durationSeconds: -1,
      })
    ).toThrow()
  })
})
