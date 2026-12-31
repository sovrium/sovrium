/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { aiMockControlOf, aiMockEnv, aiMockSeedBody, readyPortFrom } from './ai-mock'

describe('readyPortFrom', () => {
  test('reads the announced port from complete lines only', () => {
    expect(readyPortFrom('[ai-mock-server] READY port=5123')).toBeUndefined()
    expect(readyPortFrom('boot\n[ai-mock-server] READY port=51234 instance=abc\n')).toBe(51_234)
    expect(readyPortFrom('nothing\n')).toBeUndefined()
  })
})

describe('aiMockEnv', () => {
  test('the getEnv("openai") shape of the E2E fixture', () => {
    expect(aiMockEnv(4100, 'run-1')).toEqual({
      AI_PROVIDER: 'openai',
      AI_BASE_URL: 'http://127.0.0.1:4100/v1',
      AI_API_KEY: 'run-1',
      AI_MODEL: 'mock-model',
    })
  })
})

describe('aiMockControlOf', () => {
  test('reads the control address back off the host variables', () => {
    expect(aiMockControlOf(aiMockEnv(4100, 'run-1'))).toEqual({
      baseUrl: 'http://127.0.0.1:4100',
      testId: 'run-1',
    })
  })

  test('no mock, no control: a real provider is never seeded', () => {
    expect(aiMockControlOf(undefined)).toBeUndefined()
    expect(aiMockControlOf({ SMTP_HOST: '127.0.0.1' })).toBeUndefined()
    expect(
      aiMockControlOf({ ...aiMockEnv(4100, 'run-1'), AI_MODEL: 'mistral-small' })
    ).toBeUndefined()
  })
})

describe('aiMockSeedBody', () => {
  test('a tool-call turn carries its calls and an empty text', () => {
    const toolCalls = [{ name: 'record.read', arguments: { table: 'clients', id: 4 } }]
    expect(aiMockSeedBody({ pattern: 'Dubois', toolCalls, once: true })).toEqual({
      pattern: 'Dubois',
      response: '',
      toolCalls,
      once: true,
    })
  })

  test('a text answer carries no toolCalls key', () => {
    expect(aiMockSeedBody({ pattern: 'Dubois', response: 'Bonjour' })).toEqual({
      pattern: 'Dubois',
      response: 'Bonjour',
    })
  })
})
