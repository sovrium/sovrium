/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  DEFAULT_STT_MAX_FILE_BYTES,
  DEFAULT_STT_TIMEOUT_MS,
  MAX_TIMER_MS,
  isCloudSpeechProvider,
  oversizedRecordingRefusal,
  parseSpeechEnv,
  resolveSpeechTierModel,
  speechCredentialRefusal,
  speechPrecedenceRefusal,
  type SpeechConfig,
} from './speech'

const configured = (env: Record<string, string>): SpeechConfig => {
  const parsed = parseSpeechEnv(env)
  if (!parsed.ok || parsed.config === undefined) {
    throw new Error('expected a configured speech endpoint')
  }
  return parsed.config
}

describe('parseSpeechEnv', () => {
  test('an unset STT_PROVIDER leaves speech off', () => {
    expect(parseSpeechEnv({})).toEqual({ ok: true, config: undefined })
  })

  test('a blank STT_PROVIDER is treated as unset', () => {
    expect(parseSpeechEnv({ STT_PROVIDER: '  ', STT_MODEL: 'large-v3' })).toEqual({
      ok: true,
      config: undefined,
    })
  })

  test('applies the timeout, size and base-URL defaults', () => {
    const config = configured({ STT_PROVIDER: 'whisper-cpp' })
    expect(config.timeoutMs).toBe(DEFAULT_STT_TIMEOUT_MS)
    expect(config.maxFileBytes).toBe(DEFAULT_STT_MAX_FILE_BYTES)
    expect(config.baseUrl).toBe('http://127.0.0.1:8080')
  })

  test('reads every variable and strips a trailing slash from the base URL', () => {
    const config = configured({
      STT_PROVIDER: 'openai-compatible',
      STT_BASE_URL: 'http://speech.local:8000/v1/',
      STT_API_KEY: 'secret',
      STT_MODEL: 'large-v3',
      STT_MODEL_FAST: 'large-v3-turbo',
      STT_MODEL_ACCURATE: 'canary-1b',
      STT_TIMEOUT_MS: '1000',
      STT_MAX_FILE_BYTES: '2048',
    })
    expect(config).toEqual({
      provider: 'openai-compatible',
      baseUrl: 'http://speech.local:8000/v1',
      apiKey: 'secret',
      model: 'large-v3',
      fastModel: 'large-v3-turbo',
      accurateModel: 'canary-1b',
      timeoutMs: 1000,
      maxFileBytes: 2048,
    })
  })

  test('an unknown provider fails with the supported list', () => {
    const parsed = parseSpeechEnv({ STT_PROVIDER: 'deepgram' })
    expect(!parsed.ok && parsed.error).toContain(
      'Supported: openai-compatible, whisper-cpp, openai, mistral'
    )
  })

  test('a non-numeric timeout fails', () => {
    const parsed = parseSpeechEnv({ STT_PROVIDER: 'openai', STT_TIMEOUT_MS: 'soon' })
    expect(!parsed.ok && parsed.error).toContain('STT_TIMEOUT_MS')
    // Past what a timer can hold, the runtime would fire it after 1 ms.
    const overflow = parseSpeechEnv({ STT_PROVIDER: 'openai', STT_TIMEOUT_MS: '3000000000' })
    expect(overflow.ok).toBe(false)
    expect(
      parseSpeechEnv({ STT_PROVIDER: 'openai', STT_TIMEOUT_MS: String(MAX_TIMER_MS) }).ok
    ).toBe(true)
  })

  test('a base URL that is not http(s) fails', () => {
    expect(parseSpeechEnv({ STT_PROVIDER: 'openai', STT_BASE_URL: 'ftp://x' }).ok).toBe(false)
  })
})

describe('tier resolution', () => {
  test('each tier uses its own variable, falling back to STT_MODEL', () => {
    const config = configured({
      STT_PROVIDER: 'openai-compatible',
      STT_MODEL: 'large-v3',
      STT_MODEL_FAST: 'large-v3-turbo',
    })
    expect(resolveSpeechTierModel(config, 'fast')).toBe('large-v3-turbo')
    expect(resolveSpeechTierModel(config, 'accurate')).toBe('large-v3')
  })

  test('a hosted provider falls back to its own default model', () => {
    expect(resolveSpeechTierModel(configured({ STT_PROVIDER: 'openai' }), 'accurate')).toBe(
      'whisper-1'
    )
  })

  test('a local server with no model lets the server choose', () => {
    expect(
      resolveSpeechTierModel(configured({ STT_PROVIDER: 'whisper-cpp' }), 'fast')
    ).toBeUndefined()
  })
})

describe('precedence', () => {
  test('only the hosted providers are cloud providers', () => {
    expect(isCloudSpeechProvider('openai')).toBe(true)
    expect(isCloudSpeechProvider('mistral')).toBe(true)
    expect(isCloudSpeechProvider('openai-compatible')).toBe(false)
    expect(isCloudSpeechProvider('whisper-cpp')).toBe(false)
  })

  test('local-only refuses a cloud provider and names it', () => {
    const refusal = speechPrecedenceRefusal(configured({ STT_PROVIDER: 'mistral' }), {
      ECO_AI_PROVIDER_PRECEDENCE: 'local-only',
    })
    expect(refusal).toContain('local-only')
    expect(refusal).toContain('STT_PROVIDER=mistral')
  })

  test('local-only accepts a local server; other precedences accept a cloud one', () => {
    expect(
      speechPrecedenceRefusal(configured({ STT_PROVIDER: 'whisper-cpp' }), {
        ECO_AI_PROVIDER_PRECEDENCE: 'local-only',
      })
    ).toBeUndefined()
    expect(speechPrecedenceRefusal(configured({ STT_PROVIDER: 'openai' }), {})).toBeUndefined()
  })
})

describe('credentials', () => {
  test('a hosted provider without STT_API_KEY is refused, naming the key and the provider', () => {
    const refusal = speechCredentialRefusal(configured({ STT_PROVIDER: 'openai', STT_API_KEY: '' }))
    expect(refusal).toContain('STT_API_KEY')
    expect(refusal).toContain('openai')
    expect(refusal).not.toContain('local-only')
  })

  test('a hosted provider with a key, and a local server without one, are accepted', () => {
    expect(
      speechCredentialRefusal(configured({ STT_PROVIDER: 'mistral', STT_API_KEY: 'sk-test' }))
    ).toBeUndefined()
    expect(speechCredentialRefusal(configured({ STT_PROVIDER: 'whisper-cpp' }))).toBeUndefined()
  })
})

describe('oversizedRecordingRefusal', () => {
  test('names the size, the limit and the variable when the recording is over it', () => {
    const refusal = oversizedRecordingRefusal(5_000_000, 1_000_000)
    expect(refusal).toContain('5000000')
    expect(refusal).toContain('1000000')
    expect(refusal).toContain('STT_MAX_FILE_BYTES')
  })

  test('accepts a recording exactly at the limit, and one under it', () => {
    expect(oversizedRecordingRefusal(1_000_000, 1_000_000)).toBeUndefined()
    expect(oversizedRecordingRefusal(80_000, 1_000_000)).toBeUndefined()
  })
})
