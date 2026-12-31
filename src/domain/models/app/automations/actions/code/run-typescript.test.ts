/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CodeRunTypescriptActionSchema } from './run-typescript'

describe('CodeRunTypescriptActionSchema', () => {
  test('should accept valid code runTypescript action', () => {
    const input = {
      name: 'transform',
      type: 'code',
      operator: 'runTypescript',
      props: { code: 'return { result: trigger.data.value * 2 }' },
    }
    const result = Schema.decodeUnknownSync(CodeRunTypescriptActionSchema)(input)
    expect(result.type).toBe('code')
    expect(result.operator).toBe('runTypescript')
    expect(result.props.code).toContain('trigger.data.value')
  })

  test('should accept with inputData and timeout', () => {
    const input = {
      name: 'process',
      type: 'code',
      operator: 'runTypescript',
      props: {
        code: 'console.log(inputData.name)',
        inputData: { name: 'test' },
        timeout: 60_000,
      },
    }
    const result = Schema.decodeUnknownSync(CodeRunTypescriptActionSchema)(input)
    expect(result.props.inputData).toEqual({ name: 'test' })
    expect(result.props.timeout).toBe(60_000)
  })

  test('should reject empty code', () => {
    const input = {
      name: 'bad',
      type: 'code',
      operator: 'runTypescript',
      props: { code: '' },
    }
    expect(() => Schema.decodeUnknownSync(CodeRunTypescriptActionSchema)(input)).toThrow()
  })

  test('should reject timeout below minimum', () => {
    const input = {
      name: 'bad',
      type: 'code',
      operator: 'runTypescript',
      props: { code: 'return 1', timeout: 500 },
    }
    expect(() => Schema.decodeUnknownSync(CodeRunTypescriptActionSchema)(input)).toThrow()
  })

  test('should reject timeout above maximum', () => {
    const input = {
      name: 'bad',
      type: 'code',
      operator: 'runTypescript',
      props: { code: 'return 1', timeout: 500_000 },
    }
    expect(() => Schema.decodeUnknownSync(CodeRunTypescriptActionSchema)(input)).toThrow()
  })

  test('should accept String(function execute(...)) pattern output', () => {
    // Simulates what String(async function execute(context) { ... }) produces
    const code = String(async function execute(context: unknown) {
      return { result: context }
    })
    const input = {
      name: 'stringPattern',
      type: 'code',
      operator: 'runTypescript',
      props: { code },
    }
    const result = Schema.decodeUnknownSync(CodeRunTypescriptActionSchema)(input)
    expect(result.props.code).toContain('function execute')
    expect(result.props.code).toContain('return')
  })
})
