/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  assertNoKeyIn,
  costUsd,
  PROVIDERS,
  makeCostMeter,
  ollamaRoot,
  parseModelSpec,
  reachable,
  resolveModel,
  settingsForModel,
  type ModelSpec,
  type ResolvedModel,
} from './eval-providers'
import { DEFAULT_SETTINGS } from './eval-wire'

const KEY = 'sk-test-0123456789abcdef'

const spec = (raw: string): ModelSpec => {
  const parsed = parseModelSpec(raw)
  if ('error' in parsed) throw new Error(parsed.error)
  return parsed
}

const resolved = (raw: string, env: Record<string, string> = {}): ResolvedModel => {
  const model = resolveModel(spec(raw), { env, priceOverride: undefined })
  if ('error' in model) throw new Error(model.error)
  return model
}

// The rule is the engine's (`openAiCompatSettings`): these hold that the harness asks it.
describe('settingsForModel', () => {
  const LIMITED = { ...DEFAULT_SETTINGS, answerLimit: 4096 }

  test('a Mistral 5 model is asked without a temperature, whoever set it; the rest is kept', () => {
    for (const model of ['mistral:mistral-5', 'mistral:mistral-5-medium']) {
      expect(settingsForModel(spec(model), { ...LIMITED, temperature: 1 })).toEqual({
        numCtx: 16_384,
        think: false,
        answerLimit: 4096,
      })
    }
  })

  test('so is a recent Claude, as the engine asks it', () => {
    const settings = settingsForModel(spec('anthropic:claude-opus-5'), LIMITED)
    expect('temperature' in settings).toBe(false)
  })

  test('every other model keeps its settings: earlier Mistral, local, fake, and a host the engine does not name', () => {
    for (const model of [
      'mistral:mistral-small-latest',
      'mistral:ministral-8b-latest',
      'ollama:qwen2.5:7b',
      'openai:gpt-4.1-mini',
      'scaleway:mistral-5-medium',
      'fake',
    ]) {
      expect(settingsForModel(spec(model), LIMITED)).toEqual(LIMITED)
    }
  })
})

describe('parseModelSpec', () => {
  test('splits on the FIRST colon, so an Ollama tag survives', () => {
    expect(spec('ollama:qwen2.5:7b')).toEqual({
      spec: 'ollama:qwen2.5:7b',
      provider: 'ollama',
      model: 'qwen2.5:7b',
    })
    expect(spec('fake').model).toBe('perfect')
  })

  test('refuses an unknown provider and a remote spec with no model', () => {
    expect(parseModelSpec('acme:big')).toEqual({
      error: expect.stringContaining('unknown provider'),
    })
    expect(parseModelSpec('openai')).toEqual({ error: expect.stringContaining('names no model') })
  })
})

describe('resolveModel', () => {
  test('a remote model needs its key from the environment', () => {
    expect(resolveModel(spec('openai:gpt-4o-mini'), { env: {}, priceOverride: undefined })).toEqual(
      {
        error: expect.stringContaining('OPENAI_API_KEY'),
      }
    )
  })

  test('a remote model with no known price needs --price', () => {
    expect(
      resolveModel(spec('openai:some-new-model'), {
        env: { OPENAI_API_KEY: KEY },
        priceOverride: undefined,
      })
    ).toEqual({ error: expect.stringContaining('--price') })
    const priced = resolveModel(spec('openai:some-new-model'), {
      env: { OPENAI_API_KEY: KEY },
      priceOverride: [1, 2],
    })
    expect('error' in priced ? undefined : priced.price).toEqual([1, 2])
  })

  test('local and fake models are free and keyless', () => {
    expect(resolved('ollama:qwen2.5:7b').price).toEqual([0, 0])
    expect(resolved('ollama:qwen2.5:7b').headers()).toEqual({ 'content-type': 'application/json' })
    expect(resolved('fake').baseUrl).toBeUndefined()
  })

  test('scaleway: its EU endpoint, SCALEWAY_API_KEY only, and a stated price', () => {
    expect(
      resolveModel(spec('scaleway:mistral-small-3.2-24b-instruct-2506'), {
        env: { MISTRAL_API_KEY: KEY },
        priceOverride: [1, 2],
      })
    ).toEqual({ error: expect.stringContaining('SCALEWAY_API_KEY') })
    expect(
      resolveModel(spec('scaleway:qwen3.8-27b'), {
        env: { SCALEWAY_API_KEY: KEY },
        priceOverride: undefined,
      })
    ).toEqual({ error: expect.stringContaining('--price') })
    const model = resolveModel(spec('scaleway:qwen3.8-27b'), {
      env: { SCALEWAY_API_KEY: KEY },
      priceOverride: [1, 2],
    })
    if ('error' in model) throw new Error(model.error)
    expect(model.baseUrl).toBe('https://api.scaleway.ai/v1')
    expect(model.modelClass).toBe('remote')
    expect(model.headers()['authorization']).toBe(`Bearer ${KEY}`)
    expect(JSON.stringify(model)).not.toContain(KEY)
  })

  test('the key rides in the header and never in the serialised model', () => {
    const model = resolved('openai:gpt-4o-mini', { OPENAI_API_KEY: KEY })
    expect(model.headers()['authorization']).toBe(`Bearer ${KEY}`)
    expect(JSON.stringify(model)).not.toContain(KEY)
  })
})

describe('the spend ceiling', () => {
  test('costUsd prices input and output per million tokens', () => {
    expect(costUsd([0.15, 0.6], 1_000_000, 500_000)).toBeCloseTo(0.45)
  })

  test('a meter is exhausted once the spend reaches its ceiling, never on a free run', () => {
    const free = makeCostMeter(0)
    expect(free.exhausted()).toBe(false)
    const meter = makeCostMeter(0.01)
    meter.add(0.004)
    expect(meter.exhausted()).toBe(false)
    meter.add(0.006)
    expect(meter.exhausted()).toBe(true)
  })

  test('assertNoKeyIn throws on a result carrying a key', () => {
    const model = resolved('openai:gpt-4o-mini', { OPENAI_API_KEY: KEY })
    expect(() => assertNoKeyIn('{"ok":true}', [model])).not.toThrow()
    expect(() => assertNoKeyIn(`{"echo":"${KEY}"}`, [model])).toThrow('openai:gpt-4o-mini')
  })
})

describe('ollamaRoot', () => {
  test('the native root, whether OLLAMA_BASE_URL names it or its old /v1 endpoint', () => {
    expect(ollamaRoot(undefined)).toBe('http://127.0.0.1:11434')
    expect(ollamaRoot('http://gpu-box:11434/v1')).toBe('http://gpu-box:11434')
    expect(ollamaRoot('http://gpu-box:11434/')).toBe('http://gpu-box:11434')
  })

  test('Ollama goes over the native wire; every other provider over the OpenAI one', () => {
    expect(PROVIDERS['ollama']?.wire).toBe('ollama-native')
    expect(
      Object.entries(PROVIDERS)
        .filter(([name]) => name !== 'ollama')
        .every(([, provider]) => provider.wire === 'openai')
    ).toBe(true)
  })
})

describe('reachable', () => {
  test('a keyed endpoint is probed with its own key, so a 401 never reads as "does not answer"', async () => {
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) =>
        request.headers.get('authorization') === `Bearer ${KEY}`
          ? Response.json({ data: [] })
          : new Response('unauthorized', { status: 401 }),
    })
    try {
      const model = resolveModel(spec('scaleway:qwen3.8-27b'), {
        env: { SCALEWAY_API_KEY: KEY },
        priceOverride: [1, 2],
      })
      if ('error' in model) throw new Error(model.error)
      const local = { ...model, baseUrl: `http://127.0.0.1:${server.port}` }
      expect(await reachable(local)).toBe(true)
      expect(await reachable({ ...local, headers: () => ({}) })).toBe(false)
    } finally {
      server.stop(true)
    }
  })
})
