/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CodeActionSchema } from './code-action'

describe('CodeActionSchema', () => {
  const decode = Schema.decodeUnknownSync(CodeActionSchema)
  const step = {
    name: 'step',
    type: 'code',
    operator: 'runTypescript',
    props: { code: 'return { doubled: 2 }' },
  }

  test('decodes the runTypescript step', () => {
    const result = decode(step)
    expect(result.type).toBe('code')
    expect(result.operator).toBe('runTypescript')
  })

  test('refuses any other code operator — runTypescript is the only one declared', () => {
    expect(() => decode({ ...step, operator: 'runPython' })).toThrow('["operator"]')
  })

  test('refuses a step of another action type', () => {
    expect(() => decode({ ...step, type: 'webhook' })).toThrow('["type"]')
  })
})
