/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  DEFAULT_AI_PROVIDER_PRECEDENCE,
  parseAiProviderPrecedence,
  resolveAiEcoRouting,
  resolveOllamaBaseUrl,
} from './ai-eco-routing'

describe('parseAiProviderPrecedence', () => {
  test('defaults to local-first when unset', () => {
    expect(parseAiProviderPrecedence({})).toBe('local-first')
    expect(DEFAULT_AI_PROVIDER_PRECEDENCE).toBe('local-first')
  })

  test('accepts the three recognised values', () => {
    expect(parseAiProviderPrecedence({ ECO_AI_PROVIDER_PRECEDENCE: 'cloud-first' })).toBe(
      'cloud-first'
    )
    expect(parseAiProviderPrecedence({ ECO_AI_PROVIDER_PRECEDENCE: 'local-only' })).toBe(
      'local-only'
    )
    expect(parseAiProviderPrecedence({ ECO_AI_PROVIDER_PRECEDENCE: 'local-first' })).toBe(
      'local-first'
    )
  })

  test('falls back to the eco default for unrecognised / empty values', () => {
    expect(parseAiProviderPrecedence({ ECO_AI_PROVIDER_PRECEDENCE: 'bogus' })).toBe('local-first')
    expect(parseAiProviderPrecedence({ ECO_AI_PROVIDER_PRECEDENCE: '' })).toBe('local-first')
  })
})

describe('resolveOllamaBaseUrl', () => {
  test('prefers OLLAMA_BASE_URL', () => {
    expect(resolveOllamaBaseUrl({ OLLAMA_BASE_URL: 'http://x/ollama' })).toBe('http://x/ollama')
  })

  test('falls back to AI_BASE_URL only when AI_PROVIDER=ollama', () => {
    expect(resolveOllamaBaseUrl({ AI_PROVIDER: 'ollama', AI_BASE_URL: 'http://local:11434' })).toBe(
      'http://local:11434'
    )
    expect(
      resolveOllamaBaseUrl({ AI_PROVIDER: 'openai', AI_BASE_URL: 'http://api.openai.com/v1' })
    ).toBeUndefined()
  })

  test('returns undefined when nothing is configured', () => {
    expect(resolveOllamaBaseUrl({})).toBeUndefined()
  })
})

describe('resolveAiEcoRouting', () => {
  const ollama = { OLLAMA_BASE_URL: 'http://localhost:11434' }

  test('local-first routes to Ollama when reachable', () => {
    const routing = resolveAiEcoRouting({ AI_PROVIDER: 'anthropic', ...ollama }, true)
    expect(routing.resolvedProvider).toBe('ollama')
    expect(routing.precedence).toBe('local-first')
    expect(routing.ollamaReachable).toBe(true)
    expect(routing.fallbackReason).toBeUndefined()
  })

  test('local-first falls back to cloud (with reason) when Ollama unreachable', () => {
    const routing = resolveAiEcoRouting({ AI_PROVIDER: 'openai', ...ollama }, false)
    expect(routing.resolvedProvider).toBe('openai')
    expect(routing.ollamaReachable).toBe(false)
    expect(routing.fallbackReason).toMatch(/ollama.*unreachable/i)
  })

  test('local-first with no Ollama configured routes to cloud WITHOUT a fallback reason', () => {
    const routing = resolveAiEcoRouting({ AI_PROVIDER: 'openai' }, false)
    expect(routing.resolvedProvider).toBe('openai')
    expect(routing.fallbackReason).toBeUndefined()
  })

  test('cloud-first routes to the cloud provider even when Ollama is reachable', () => {
    const routing = resolveAiEcoRouting(
      { ECO_AI_PROVIDER_PRECEDENCE: 'cloud-first', AI_PROVIDER: 'openai', ...ollama },
      true
    )
    expect(routing.resolvedProvider).toBe('openai')
    expect(routing.precedence).toBe('cloud-first')
  })

  test('cloud-first falls back to a reachable Ollama when no cloud provider is configured', () => {
    const routing = resolveAiEcoRouting(
      { ECO_AI_PROVIDER_PRECEDENCE: 'cloud-first', ...ollama },
      true
    )
    expect(routing.resolvedProvider).toBe('ollama')
  })

  test('local-only resolves to Ollama only when reachable, otherwise disabled', () => {
    expect(
      resolveAiEcoRouting({ ECO_AI_PROVIDER_PRECEDENCE: 'local-only', ...ollama }, true)
        .resolvedProvider
    ).toBe('ollama')
    expect(
      resolveAiEcoRouting({ ECO_AI_PROVIDER_PRECEDENCE: 'local-only', ...ollama }, false)
        .resolvedProvider
    ).toBeUndefined()
  })

  test('reports AI disabled when neither a cloud provider nor Ollama is configured', () => {
    expect(resolveAiEcoRouting({}, false).resolvedProvider).toBeUndefined()
  })

  test('surfaces the raw AI_PROVIDER as `configured`', () => {
    expect(resolveAiEcoRouting({ AI_PROVIDER: 'anthropic', ...ollama }, true).configured).toBe(
      'anthropic'
    )
  })
})
