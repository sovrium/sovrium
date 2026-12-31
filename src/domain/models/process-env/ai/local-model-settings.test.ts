/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { LOCAL_MODEL_SETTINGS, rejectedToolOf } from './local-model-settings'

describe('LOCAL_MODEL_SETTINGS', () => {
  test('holds the measured context, thinking and temperature', () => {
    expect(LOCAL_MODEL_SETTINGS.numCtx).toBe(16_384)
    expect(LOCAL_MODEL_SETTINGS.think).toBe(false)
    expect(LOCAL_MODEL_SETTINGS.temperature).toBe(0.1)
  })
})

describe('rejectedToolOf', () => {
  test("reads the tool Ollama's 500 names", () => {
    expect(rejectedToolOf(500, '{"error":"tool \'create_column\' not found"}')).toBe(
      'create_column'
    )
  })

  test('reads it inside a longer error message too', () => {
    expect(
      rejectedToolOf(500, 'AI provider returned HTTP 500: {"error":"tool \'x_y\' not found"}')
    ).toBe('x_y')
  })

  test('is undefined for a missing model or another status', () => {
    expect(rejectedToolOf(404, '{"error":"model \'m\' not found"}')).toBeUndefined()
    expect(rejectedToolOf(500, '{"error":"model \'m\' not found"}')).toBeUndefined()
    expect(rejectedToolOf(404, '{"error":"tool \'t\' not found"}')).toBeUndefined()
  })
})
