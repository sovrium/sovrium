/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { buildSpeechHealthStatus, speechHealthStatusSchema } from './speech-health'

describe('buildSpeechHealthStatus', () => {
  test('reports not_configured when STT_PROVIDER is unset', () => {
    expect(buildSpeechHealthStatus({})).toEqual({ status: 'not_configured' })
  })

  test('reports not_configured for an invalid provider rather than throwing', () => {
    expect(buildSpeechHealthStatus({ STT_PROVIDER: 'nope' })).toEqual({
      status: 'not_configured',
    })
  })

  test('names the provider and the model each tier resolves to', () => {
    expect(
      buildSpeechHealthStatus({
        STT_PROVIDER: 'openai-compatible',
        STT_MODEL: 'whisper-large-v3',
        STT_MODEL_FAST: 'whisper-large-v3-turbo',
      })
    ).toEqual({
      status: 'configured',
      provider: 'openai-compatible',
      models: { fast: 'whisper-large-v3-turbo', accurate: 'whisper-large-v3' },
    })
  })

  test('never includes the credential or the endpoint', () => {
    const status = buildSpeechHealthStatus({
      STT_PROVIDER: 'openai',
      STT_API_KEY: 'sk-secret-key',
      STT_BASE_URL: 'https://speech.example/v1',
    })
    expect(JSON.stringify(status)).not.toContain('sk-secret-key')
    expect(JSON.stringify(status)).not.toContain('speech.example')
  })

  test('the built status decodes against the published schema', () => {
    const status = buildSpeechHealthStatus({ STT_PROVIDER: 'whisper-cpp' })
    expect(decodeOrThrow(speechHealthStatusSchema)(status)).toEqual({
      status: 'configured',
      provider: 'whisper-cpp',
      models: {},
    })
  })

  test('the published schema names the provider from the closed STT_PROVIDER set', () => {
    expect(() =>
      decodeOrThrow(speechHealthStatusSchema)({ status: 'configured', provider: 'deepgram' })
    ).toThrow()
  })
})
