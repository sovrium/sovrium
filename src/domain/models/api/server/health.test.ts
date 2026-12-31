/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  buildAiHealthStatus,
  healthCheckResponseSchema,
  healthMinimalResponseSchema,
  healthProbeResponseSchema,
  healthResponseSchema,
} from './health'

describe('healthResponseSchema', () => {
  const baselineCompute = {
    enabled: true,
    mode: 'baseline-then-refined',
    refinement: 'off',
  } as const

  test('validates valid health response', () => {
    const input = {
      status: 'ok',
      timestamp: '2025-01-15T10:30:00.000Z',
      app: { name: 'sovrium-test' },
      ai: { status: 'not_configured', compute: baselineCompute },
    }
    const result = decodeOrThrow(healthResponseSchema)(input)
    expect(result.status).toBe('ok')
    expect(result.app.name).toBe('sovrium-test')
    expect(result.ai.status).toBe('not_configured')
    expect(result.ai.compute).toEqual(baselineCompute)
  })

  test('validates a configured AI status', () => {
    const result = decodeOrThrow(healthResponseSchema)({
      status: 'ok',
      timestamp: '2025-01-15T10:30:00.000Z',
      app: { name: 'test-app' },
      ai: {
        status: 'configured',
        provider: 'anthropic',
        model: 'claude-sonnet-4-5',
        compute: { enabled: true, mode: 'baseline-then-refined', refinement: 'on' },
      },
    })
    expect(result.ai.provider).toBe('anthropic')
    expect(result.ai.model).toBe('claude-sonnet-4-5')
    expect(result.ai.compute.refinement).toBe('on')
  })

  test('validates timestamp with offset', () => {
    const input = {
      status: 'ok',
      timestamp: '2025-01-15T10:30:00.000+02:00',
      app: { name: 'test-app' },
      ai: { status: 'not_configured', compute: baselineCompute },
    }
    const result = decodeOrThrow(healthResponseSchema)(input)
    expect(result.timestamp).toBe('2025-01-15T10:30:00.000+02:00')
  })

  test('rejects non-ok status', () => {
    expect(() =>
      decodeOrThrow(healthResponseSchema)({
        status: 'error',
        timestamp: '2025-01-15T10:30:00.000Z',
        app: { name: 'test' },
        ai: { status: 'not_configured', compute: baselineCompute },
      })
    ).toThrow()
  })

  test('rejects invalid timestamp format', () => {
    expect(() =>
      decodeOrThrow(healthResponseSchema)({
        status: 'ok',
        timestamp: 'not-a-date',
        app: { name: 'test' },
        ai: { status: 'not_configured', compute: baselineCompute },
      })
    ).toThrow()
  })

  test('rejects missing app name', () => {
    expect(() =>
      decodeOrThrow(healthResponseSchema)({
        status: 'ok',
        timestamp: '2025-01-15T10:30:00.000Z',
        app: {},
        ai: { status: 'not_configured', compute: baselineCompute },
      })
    ).toThrow()
  })

  test('rejects missing ai status', () => {
    expect(() =>
      decodeOrThrow(healthResponseSchema)({
        status: 'ok',
        timestamp: '2025-01-15T10:30:00.000Z',
        app: { name: 'test' },
      })
    ).toThrow()
  })

  test('rejects missing fields', () => {
    expect(() => decodeOrThrow(healthResponseSchema)({ status: 'ok' })).toThrow()
    expect(() => decodeOrThrow(healthResponseSchema)({})).toThrow()
  })
})

describe('healthMinimalResponseSchema', () => {
  test('accepts the status alone or with the app version', () => {
    expect(decodeOrThrow(healthMinimalResponseSchema)({ status: 'ok' })).toEqual({ status: 'ok' })
    expect(decodeOrThrow(healthMinimalResponseSchema)({ status: 'ok', version: '2.4.0' })).toEqual({
      status: 'ok',
      version: '2.4.0',
    })
  })

  test('rejects a status other than ok and a non-string version', () => {
    expect(() => decodeOrThrow(healthMinimalResponseSchema)({ status: 'down' })).toThrow()
    expect(() => decodeOrThrow(healthMinimalResponseSchema)({ status: 'ok', version: 2 })).toThrow()
  })

  test('the published union admits both bodies', () => {
    expect(decodeOrThrow(healthCheckResponseSchema)({ status: 'ok', version: '1.0.0' })).toEqual({
      status: 'ok',
      version: '1.0.0',
    })
  })
})

describe('buildAiHealthStatus', () => {
  // AI-compute is always enabled (the deterministic baseline is the floor);
  // `refinement` mirrors whether a provider is configured.
  const computeOff = { enabled: true, mode: 'baseline-then-refined', refinement: 'off' } as const
  const computeOn = { enabled: true, mode: 'baseline-then-refined', refinement: 'on' } as const

  test('reports not_configured with refinement off when AI_PROVIDER is unset', () => {
    expect(buildAiHealthStatus({})).toEqual({ status: 'not_configured', compute: computeOff })
  })

  test('reports not_configured with refinement off when AI_PROVIDER is empty or unknown', () => {
    expect(buildAiHealthStatus({ AI_PROVIDER: '' })).toEqual({
      status: 'not_configured',
      compute: computeOff,
    })
    expect(buildAiHealthStatus({ AI_PROVIDER: 'chatgpt' })).toEqual({
      status: 'not_configured',
      compute: computeOff,
    })
  })

  test('reports configured with provider/model/endpoint and refinement on when set', () => {
    expect(
      buildAiHealthStatus({
        AI_PROVIDER: 'ollama',
        AI_MODEL: 'llama3',
        AI_BASE_URL: 'http://localhost:11434',
      })
    ).toEqual({
      status: 'configured',
      provider: 'ollama',
      model: 'llama3',
      endpoint: 'http://localhost:11434',
      compute: computeOn,
    })
  })

  test('surfaces the provider default model when AI_MODEL is unset', () => {
    // When the operator has not pinned AI_MODEL, the provider's current
    // default model is reported so the active model is never blank.
    expect(buildAiHealthStatus({ AI_PROVIDER: 'anthropic' })).toEqual({
      status: 'configured',
      provider: 'anthropic',
      endpoint: 'https://api.anthropic.com/v1',
      model: 'claude-sonnet-5-6',
      compute: computeOn,
    })
  })

  test('omits model when provider has no default and AI_MODEL is unset', () => {
    // `openai-compatible` endpoints vary, so there is no universal default;
    // the model field is omitted entirely until the operator sets AI_MODEL.
    expect(buildAiHealthStatus({ AI_PROVIDER: 'openai-compatible' })).toEqual({
      status: 'configured',
      provider: 'openai-compatible',
      compute: computeOn,
    })
  })
})

describe('healthProbeResponseSchema', () => {
  const decode = decodeOrThrow(healthProbeResponseSchema)

  test('accepts a ready answer with the app version', () => {
    expect(decode({ status: 'ok', version: '2.1.0', checks: { db: 'ok' } })).toEqual({
      status: 'ok',
      version: '2.1.0',
      checks: { db: 'ok' },
    })
  })

  test('accepts a degraded answer for each failing outcome', () => {
    expect(decode({ status: 'degraded', checks: { db: 'timeout' } }).checks.db).toBe('timeout')
    expect(decode({ status: 'degraded', checks: { db: 'error' } }).checks.db).toBe('error')
  })

  test('rejects an unknown check outcome', () => {
    expect(() => decode({ status: 'degraded', checks: { db: 'slow' } })).toThrow()
  })

  test('rejects a body without checks', () => {
    expect(() => decode({ status: 'ok' })).toThrow()
  })
})
