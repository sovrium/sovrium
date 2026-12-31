/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ActionSchema } from '../action-union'
import { AiTranscribeActionSchema } from './transcribe'

const decode = Schema.decodeUnknownSync(AiTranscribeActionSchema)

describe('AiTranscribeActionSchema', () => {
  test('accepts the minimal step: only the recording to transcribe', () => {
    // GIVEN: a step that transcribes the recording attached to a new meeting record
    const input = {
      name: 'transcrire',
      type: 'ai',
      operator: 'transcribe',
      props: { source: '{{trigger.data.record.enregistrement}}' },
    }

    // WHEN / THEN: it decodes, and every optional prop stays absent (the
    // engine applies the `accurate` default, the schema does not invent it)
    const result = decode(input)
    expect(result.props.source).toBe('{{trigger.data.record.enregistrement}}')
    expect(result.props.quality).toBeUndefined()
    expect(result.props.language).toBeUndefined()
  })

  test('accepts every optional prop a French meeting transcription would set', () => {
    const result = decode({
      name: 'transcrire',
      type: 'ai',
      operator: 'transcribe',
      props: {
        source: '{{trigger.data.record.enregistrement}}',
        bucket: 'comptes-rendus',
        language: 'fr',
        quality: 'fast',
        prompt: 'Sovrium, SIRET, devis, Mme Lefèvre',
        timestamps: true,
      },
      retry: { maxAttempts: 2 },
      timeout: 120_000,
    })
    expect(result.props.bucket).toBe('comptes-rendus')
    expect(result.props.language).toBe('fr')
    expect(result.props.quality).toBe('fast')
    expect(result.props.timestamps).toBe(true)
    expect(result.retry?.maxAttempts).toBe(2)
  })

  test('takes no `model`: STT_MODEL and the tier chosen by `quality` decide', () => {
    expect(Object.keys(AiTranscribeActionSchema.fields.props.fields)).not.toContain('model')
  })

  test('rejects a step without a source', () => {
    expect(() =>
      decode({ name: 'transcrire', type: 'ai', operator: 'transcribe', props: { language: 'fr' } })
    ).toThrow()
  })

  test('rejects a language that is not a two-letter lowercase code', () => {
    for (const language of ['fr-FR', 'French', 'FR', 'f']) {
      expect(() =>
        decode({
          name: 'transcrire',
          type: 'ai',
          operator: 'transcribe',
          props: { source: 'recordings/reunion.wav', language },
        })
      ).toThrow()
    }
  })

  test('rejects an unknown quality tier', () => {
    expect(() =>
      decode({
        name: 'transcrire',
        type: 'ai',
        operator: 'transcribe',
        props: { source: 'recordings/reunion.wav', quality: 'best' },
      })
    ).toThrow()
  })

  test('rejects a bucket name the bucket schema would refuse', () => {
    expect(() =>
      decode({
        name: 'transcrire',
        type: 'ai',
        operator: 'transcribe',
        props: { source: 'recordings/reunion.wav', bucket: 'Comptes_Rendus' },
      })
    ).toThrow()
  })

  test('is reachable through the automation action union', () => {
    // GIVEN: the step as an automation config would carry it
    const step = {
      name: 'transcrire',
      type: 'ai',
      operator: 'transcribe',
      props: { source: 'recordings/reunion.wav', language: 'fr' },
    }

    // WHEN / THEN: the top-level union decodes it — a missing arm would make a
    // valid config fail to boot with no hint that the operator exists
    const result = Schema.decodeSync(ActionSchema)(step)
    expect(result).toMatchObject({ type: 'ai', operator: 'transcribe' })
  })
})
