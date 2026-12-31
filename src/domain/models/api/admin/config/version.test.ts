/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { sovriumRuntimeSchema, configVersionResponseSchema } from './version'

describe('sovriumRuntimeSchema', () => {
  test('accepts "postgres" runtime literal', () => {
    expect(decodeOrThrow(sovriumRuntimeSchema)('postgres')).toBe('postgres')
  })

  test('accepts "sqlite-aio" runtime literal', () => {
    expect(decodeOrThrow(sovriumRuntimeSchema)('sqlite-aio')).toBe('sqlite-aio')
  })

  test('rejects an unknown runtime value', () => {
    expect(() => decodeOrThrow(sovriumRuntimeSchema)('mysql')).toThrow()
  })

  test('rejects non-string input', () => {
    expect(() => decodeOrThrow(sovriumRuntimeSchema)(42)).toThrow()
  })
})

describe('configVersionResponseSchema', () => {
  test('accepts a fully-populated production-shaped response', () => {
    const input = {
      version: '0.3.0',
      commit: '046405131',
      runtime: 'postgres',
      nodeVersion: '1.3.14',
      startedAt: '2026-05-09T07:42:00.000Z',
    }
    const result = decodeOrThrow(configVersionResponseSchema)(input)
    expect(result.version).toBe('0.3.0')
    expect(result.commit).toBe('046405131')
    expect(result.runtime).toBe('postgres')
    expect(result.nodeVersion).toBe('1.3.14')
    expect(result.startedAt).toBe('2026-05-09T07:42:00.000Z')
  })

  test('accepts a sqlite-aio runtime with semver pre-release tag', () => {
    const input = {
      version: '1.0.0-beta.4',
      commit: 'unknown',
      runtime: 'sqlite-aio',
      nodeVersion: '1.3.14',
      startedAt: '2026-05-09T00:00:00Z',
    }
    const result = decodeOrThrow(configVersionResponseSchema)(input)
    expect(result.version).toBe('1.0.0-beta.4')
    expect(result.commit).toBe('unknown')
    expect(result.runtime).toBe('sqlite-aio')
  })

  test('accepts a 40-char commit SHA (full git hash)', () => {
    const input = {
      version: '0.3.0',
      commit: 'a1b2c3d4e5f6789012345678901234567890abcd',
      runtime: 'postgres',
      nodeVersion: '1.3.14',
      startedAt: '2026-05-09T07:42:00.000Z',
    }
    expect(() => decodeOrThrow(configVersionResponseSchema)(input)).not.toThrow()
  })

  test('rejects a non-semver version string', () => {
    const input = {
      version: 'v0.3.0',
      commit: 'unknown',
      runtime: 'postgres',
      nodeVersion: '1.3.14',
      startedAt: '2026-05-09T07:42:00.000Z',
    }
    expect(() => decodeOrThrow(configVersionResponseSchema)(input)).toThrow()
  })

  test('rejects a commit SHA shorter than 7 chars', () => {
    const input = {
      version: '0.3.0',
      commit: 'abc123',
      runtime: 'postgres',
      nodeVersion: '1.3.14',
      startedAt: '2026-05-09T07:42:00.000Z',
    }
    expect(() => decodeOrThrow(configVersionResponseSchema)(input)).toThrow()
  })

  test('rejects a commit SHA with uppercase hex (regex requires lowercase)', () => {
    const input = {
      version: '0.3.0',
      commit: 'ABCDEF1',
      runtime: 'postgres',
      nodeVersion: '1.3.14',
      startedAt: '2026-05-09T07:42:00.000Z',
    }
    expect(() => decodeOrThrow(configVersionResponseSchema)(input)).toThrow()
  })

  test('rejects an empty nodeVersion', () => {
    const input = {
      version: '0.3.0',
      commit: 'unknown',
      runtime: 'postgres',
      nodeVersion: '',
      startedAt: '2026-05-09T07:42:00.000Z',
    }
    expect(() => decodeOrThrow(configVersionResponseSchema)(input)).toThrow()
  })

  test('rejects a non-ISO 8601 startedAt', () => {
    const input = {
      version: '0.3.0',
      commit: 'unknown',
      runtime: 'postgres',
      nodeVersion: '1.3.14',
      startedAt: '2026-05-09 07:42:00',
    }
    expect(() => decodeOrThrow(configVersionResponseSchema)(input)).toThrow()
  })

  test('rejects when a required field is missing', () => {
    const input = {
      version: '0.3.0',
      commit: 'unknown',
      runtime: 'postgres',
      nodeVersion: '1.3.14',
      // startedAt missing
    }
    expect(() => decodeOrThrow(configVersionResponseSchema)(input)).toThrow()
  })
})
