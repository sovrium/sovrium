/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  SUPPORTED_AI_PROVIDERS,
  apiKeyAliasEnvVar,
  baseUrlAliasEnvVar,
  defaultModelForProvider,
  isKnownModelForProvider,
  isSupportedAiProvider,
  providerDisplayName,
  providerRequiresApiKey,
  providerRequiresBaseUrl,
  providerSkipsModelValidation,
  resolveAiProvider,
  resolveApiKey,
  resolveBaseUrl,
} from './ai-providers'

describe('SUPPORTED_AI_PROVIDERS', () => {
  test('lists the canonical providers in the operator-facing order', () => {
    expect(SUPPORTED_AI_PROVIDERS).toEqual([
      'anthropic',
      'openai',
      'mistral',
      'google',
      'ollama',
      'openai-compatible',
    ])
  })
})

describe('isSupportedAiProvider', () => {
  test('accepts every canonical provider name', () => {
    for (const provider of SUPPORTED_AI_PROVIDERS) {
      expect(isSupportedAiProvider(provider)).toBe(true)
    }
  })

  test('accepts the "gemini" alias for "google"', () => {
    expect(isSupportedAiProvider('gemini')).toBe(true)
  })

  test('rejects unknown values', () => {
    expect(isSupportedAiProvider('chatgpt')).toBe(false)
    expect(isSupportedAiProvider('')).toBe(false)
    expect(isSupportedAiProvider('Anthropic')).toBe(false)
  })
})

describe('resolveAiProvider', () => {
  test('returns canonical provider names unchanged', () => {
    expect(resolveAiProvider('anthropic')).toBe('anthropic')
    expect(resolveAiProvider('openai-compatible')).toBe('openai-compatible')
  })

  test('maps the "gemini" alias to "google"', () => {
    expect(resolveAiProvider('gemini')).toBe('google')
  })

  test('returns undefined for unknown values', () => {
    expect(resolveAiProvider('chatgpt')).toBeUndefined()
    expect(resolveAiProvider('')).toBeUndefined()
  })
})

describe('providerSkipsModelValidation', () => {
  test('is true for open-ended catalogues (ollama, openai-compatible)', () => {
    expect(providerSkipsModelValidation('ollama')).toBe(true)
    expect(providerSkipsModelValidation('openai-compatible')).toBe(true)
  })

  test('is false for curated-catalogue providers', () => {
    expect(providerSkipsModelValidation('anthropic')).toBe(false)
    expect(providerSkipsModelValidation('openai')).toBe(false)
    expect(providerSkipsModelValidation('mistral')).toBe(false)
    expect(providerSkipsModelValidation('google')).toBe(false)
  })
})

describe('isKnownModelForProvider', () => {
  test('recognises curated model identifiers for their provider', () => {
    expect(isKnownModelForProvider('anthropic', 'claude-sonnet-5-6')).toBe(true)
    expect(isKnownModelForProvider('openai', 'gpt-5.4')).toBe(true)
    expect(isKnownModelForProvider('mistral', 'mistral-large-latest')).toBe(true)
    expect(isKnownModelForProvider('google', 'gemini-3.8-flash')).toBe(true)
  })

  test('rejects cross-provider and typo model identifiers', () => {
    expect(isKnownModelForProvider('anthropic', 'gpt-4o')).toBe(false)
    expect(isKnownModelForProvider('anthropic', 'claud-sonet')).toBe(false)
    expect(isKnownModelForProvider('openai', 'claude-sonnet-5-6')).toBe(false)
  })

  test('no longer recognises an identifier its provider has retired', () => {
    expect(isKnownModelForProvider('anthropic', 'claude-sonnet-4-5')).toBe(false)
    expect(isKnownModelForProvider('google', 'gemini-2.0-flash')).toBe(false)
  })

  test('accepts any model for open-ended-catalogue providers', () => {
    expect(isKnownModelForProvider('ollama', 'my-custom-finetuned-model')).toBe(true)
    expect(isKnownModelForProvider('openai-compatible', 'meta-llama/Meta-Llama-3.1-70B')).toBe(true)
  })
})

describe('defaultModelForProvider', () => {
  test('returns the current recommended model per provider', () => {
    expect(defaultModelForProvider('anthropic')).toBe('claude-sonnet-5-6')
    expect(defaultModelForProvider('openai')).toBe('gpt-5.4')
    expect(defaultModelForProvider('mistral')).toBe('mistral-large-latest')
    expect(defaultModelForProvider('google')).toBe('gemini-3.8-flash')
    expect(defaultModelForProvider('ollama')).toBe('llama3.1')
  })

  test.each(['anthropic', 'openai', 'mistral', 'google'] as const)(
    'the %s default is on its own list of known models',
    (provider) => {
      expect(isKnownModelForProvider(provider, defaultModelForProvider(provider) ?? '')).toBe(true)
    }
  )

  test('returns undefined for openai-compatible (no universal default)', () => {
    expect(defaultModelForProvider('openai-compatible')).toBeUndefined()
  })
})

describe('providerRequiresApiKey', () => {
  test('is true for hosted API-key providers and openai-compatible endpoints', () => {
    expect(providerRequiresApiKey('anthropic')).toBe(true)
    expect(providerRequiresApiKey('openai')).toBe(true)
    expect(providerRequiresApiKey('mistral')).toBe(true)
    expect(providerRequiresApiKey('google')).toBe(true)
    expect(providerRequiresApiKey('openai-compatible')).toBe(true)
  })

  test('is false for ollama (runs locally, no key)', () => {
    expect(providerRequiresApiKey('ollama')).toBe(false)
  })
})

describe('apiKeyAliasEnvVar', () => {
  test('maps providers to their provider-specific key env var', () => {
    expect(apiKeyAliasEnvVar('anthropic')).toBe('ANTHROPIC_API_KEY')
    expect(apiKeyAliasEnvVar('openai')).toBe('OPENAI_API_KEY')
    expect(apiKeyAliasEnvVar('mistral')).toBe('MISTRAL_API_KEY')
    expect(apiKeyAliasEnvVar('google')).toBe('GOOGLE_API_KEY')
  })

  test('returns undefined for providers without an alias', () => {
    expect(apiKeyAliasEnvVar('ollama')).toBeUndefined()
    expect(apiKeyAliasEnvVar('openai-compatible')).toBeUndefined()
  })
})

describe('providerDisplayName', () => {
  test('returns human-readable names used in startup errors', () => {
    expect(providerDisplayName('anthropic')).toBe('Anthropic')
    expect(providerDisplayName('google')).toBe('Google Gemini')
    expect(providerDisplayName('openai-compatible')).toBe('OpenAI-compatible')
  })
})

describe('resolveApiKey', () => {
  test('prefers AI_API_KEY over the provider-specific alias', () => {
    expect(resolveApiKey('anthropic', { AI_API_KEY: 'generic', ANTHROPIC_API_KEY: 'alias' })).toBe(
      'generic'
    )
  })

  test('falls back to the provider-specific alias when AI_API_KEY is unset', () => {
    expect(resolveApiKey('anthropic', { ANTHROPIC_API_KEY: 'sk-ant' })).toBe('sk-ant')
  })

  test('trims whitespace and treats blank values as absent', () => {
    expect(resolveApiKey('anthropic', { AI_API_KEY: '   ', ANTHROPIC_API_KEY: ' sk-ant ' })).toBe(
      'sk-ant'
    )
    expect(resolveApiKey('anthropic', { AI_API_KEY: '   ' })).toBeUndefined()
  })

  test('returns undefined when no key is present', () => {
    expect(resolveApiKey('anthropic', {})).toBeUndefined()
    expect(resolveApiKey('ollama', {})).toBeUndefined()
  })
})

describe('providerRequiresBaseUrl', () => {
  test('is true for endpoint-reached providers (ollama, openai-compatible)', () => {
    expect(providerRequiresBaseUrl('ollama')).toBe(true)
    expect(providerRequiresBaseUrl('openai-compatible')).toBe(true)
  })

  test('is false for cloud providers with a built-in endpoint', () => {
    expect(providerRequiresBaseUrl('anthropic')).toBe(false)
    expect(providerRequiresBaseUrl('openai')).toBe(false)
    expect(providerRequiresBaseUrl('mistral')).toBe(false)
    expect(providerRequiresBaseUrl('google')).toBe(false)
  })
})

describe('baseUrlAliasEnvVar', () => {
  test('maps ollama to its OLLAMA_BASE_URL alias', () => {
    expect(baseUrlAliasEnvVar('ollama')).toBe('OLLAMA_BASE_URL')
  })

  test('returns undefined for providers without a base-URL alias', () => {
    expect(baseUrlAliasEnvVar('anthropic')).toBeUndefined()
    expect(baseUrlAliasEnvVar('openai')).toBeUndefined()
    expect(baseUrlAliasEnvVar('openai-compatible')).toBeUndefined()
  })
})

describe('resolveBaseUrl', () => {
  test('prefers AI_BASE_URL over the provider-specific alias', () => {
    expect(
      resolveBaseUrl('ollama', {
        AI_BASE_URL: 'http://generic:11434',
        OLLAMA_BASE_URL: 'http://alias:11434',
      })
    ).toBe('http://generic:11434')
  })

  test('falls back to the provider-specific alias when AI_BASE_URL is unset', () => {
    expect(resolveBaseUrl('ollama', { OLLAMA_BASE_URL: 'http://localhost:11434' })).toBe(
      'http://localhost:11434'
    )
  })

  test('trims whitespace and treats blank values as absent', () => {
    expect(
      resolveBaseUrl('ollama', { AI_BASE_URL: '   ', OLLAMA_BASE_URL: ' http://localhost:11434 ' })
    ).toBe('http://localhost:11434')
    expect(resolveBaseUrl('ollama', { AI_BASE_URL: '   ' })).toBeUndefined()
  })

  test('returns undefined when no base URL is present', () => {
    expect(resolveBaseUrl('ollama', {})).toBeUndefined()
    expect(resolveBaseUrl('openai-compatible', {})).toBeUndefined()
  })

  test('defaults Mistral to its public API when no base URL is set', () => {
    expect(resolveBaseUrl('mistral', {})).toBe('https://api.mistral.ai/v1')
    expect(resolveBaseUrl('mistral', { AI_BASE_URL: '  ' })).toBe('https://api.mistral.ai/v1')
    expect(resolveBaseUrl('mistral', { AI_BASE_URL: 'http://127.0.0.1:4602/v1' })).toBe(
      'http://127.0.0.1:4602/v1'
    )
  })

  test('gives OpenAI, Anthropic and Google their published OpenAI-compatible endpoint', () => {
    expect(resolveBaseUrl('openai', {})).toBe('https://api.openai.com/v1')
    expect(resolveBaseUrl('anthropic', {})).toBe('https://api.anthropic.com/v1')
    expect(resolveBaseUrl('google', {})).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai'
    )
    expect(resolveBaseUrl('openai', { AI_BASE_URL: 'https://proxy.example/v1' })).toBe(
      'https://proxy.example/v1'
    )
  })
})
