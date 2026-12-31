/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SovriumValidateConfigActionSchema } from './validate-config'

const decode = Schema.decodeUnknownSync(SovriumValidateConfigActionSchema)

const base = {
  name: 'checkConfig',
  type: 'sovrium',
  operator: 'validateConfig',
} as const

describe('SovriumValidateConfigActionSchema', () => {
  // Both union arms are covered deliberately: member order drives decode
  // precedence, so an accidental reorder that made one arm shadow the other
  // would only show up if each is exercised on its own.
  describe('config — the object|string union', () => {
    test('accepts the OBJECT arm (what a code action holds)', () => {
      const result = decode({
        ...base,
        props: { config: { name: 'my-app', tables: [] } },
      })
      expect(result.props.config).toEqual({ name: 'my-app', tables: [] })
    })

    test('accepts the STRING arm', () => {
      const result = decode({ ...base, props: { config: '{"name":"my-app"}' } })
      expect(result.props.config).toBe('{"name":"my-app"}')
    })

    test('accepts a template reference on the string arm', () => {
      const result = decode({ ...base, props: { config: '{{trigger.data.config}}' } })
      expect(result.props.config).toBe('{{trigger.data.config}}')
    })

    test('preserves a nested object arm rather than stringifying it', () => {
      const nested = { name: 'my-app', tables: [{ name: 'notes', fields: [] }] }
      const result = decode({ ...base, props: { config: nested } })
      expect(result.props.config).toEqual(nested)
    })

    test('rejects a missing config', () => {
      expect(() => decode({ ...base, props: {} })).toThrow()
    })

    test('rejects a non-object, non-string config', () => {
      expect(() => decode({ ...base, props: { config: 42 } })).toThrow()
    })
  })

  describe('format', () => {
    test('is optional', () => {
      const result = decode({ ...base, props: { config: '{}' } })
      expect(result.props.format).toBeUndefined()
    })

    test.each(['json', 'yaml', 'auto'] as const)('accepts %s', (format) => {
      const result = decode({ ...base, props: { config: '{}', format } })
      expect(result.props.format).toBe(format)
    })

    test('rejects an unknown format', () => {
      expect(() => decode({ ...base, props: { config: '{}', format: 'toml' } })).toThrow()
    })
  })

  describe('discriminants', () => {
    test('rejects the retired data/validate-config pair', () => {
      expect(() =>
        decode({ name: 'x', type: 'data', operator: 'validate-config', props: { config: '{}' } })
      ).toThrow()
    })

    test('rejects a hyphenated operator — the family is camelCase', () => {
      expect(() =>
        decode({ ...base, operator: 'validate-config', props: { config: '{}' } })
      ).toThrow()
    })

    test('rejects an unknown sovrium operator', () => {
      expect(() =>
        decode({ ...base, operator: 'somethingElse', props: { config: '{}' } })
      ).toThrow()
    })
  })

  test('carries the base action fields', () => {
    const result = decode({ ...base, label: 'Check it', props: { config: '{}' } })
    expect(result.name).toBe('checkConfig')
    expect(result.label).toBe('Check it')
  })
})
