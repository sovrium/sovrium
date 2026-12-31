/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { RecordFieldTypeLiteral, recordFieldFields } from './record-field'

describe('RecordFieldTypeLiteral', () => {
  const decode = Schema.decodeUnknownSync(RecordFieldTypeLiteral)

  test('should accept "record-field"', () => {
    expect(decode('record-field')).toBe('record-field')
  })

  test('should reject other values', () => {
    expect(() => decode('field')).toThrow()
    expect(() => decode('record')).toThrow()
  })
})

describe('recordFieldFields', () => {
  test('should include the shared props field (carries props.field)', () => {
    expect(recordFieldFields.props).toBeDefined()
  })

  test('exposes an optional own dataSource binding', () => {
    expect(recordFieldFields.dataSource).toBeDefined()
  })

  test('exposes an optional display format', () => {
    expect(recordFieldFields.format).toBeDefined()
  })
})

describe('recordFieldFields.format (display format override)', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct({ format: recordFieldFields.format }))

  test('accepts the column format vocabulary, byte sizes included', () => {
    // The SAME literals a data-table column declares — deliberately not a
    // second, narrower vocabulary, so a value cannot print one way in a grid
    // and another in a row template.
    expect(decode({ format: 'bytes' }).format).toBe('bytes')
    expect(decode({ format: 'currency' }).format).toBe('currency')
    expect(decode({ format: 'short-date' }).format).toBe('short-date')
  })

  test('is optional — an unformatted record-field keeps the field-type dispatch', () => {
    expect(decode({}).format).toBeUndefined()
  })

  test('refuses a format outside the vocabulary', () => {
    expect(() => decode({ format: 'kilobytes' })).toThrow()
    expect(() => decode({ format: 'bytes ' })).toThrow()
  })
})

describe('recordFieldFields.dataSource (optional own single-record binding)', () => {
  const decode = Schema.decodeUnknownSync(
    Schema.Struct({ dataSource: recordFieldFields.dataSource })
  )

  test('omitting dataSource is valid (inherits from the host container)', () => {
    const result = decode({})
    expect(result.dataSource).toBeUndefined()
  })

  test('accepts a DB-table single-record binding ({ table, mode, param })', () => {
    const result = decode({
      dataSource: { table: 'notes', mode: 'single', param: 'slug' },
    })
    expect(result.dataSource).toMatchObject({ table: 'notes', mode: 'single', param: 'slug' })
  })

  test('accepts a { system } detail-endpoint binding', () => {
    const result = decode({
      dataSource: {
        system: {
          endpoint: '/api/admin/automations/runs/:runId',
          param: 'runId',
          recordKey: 'run',
        },
      },
    })
    expect(result.dataSource).toEqual({
      system: { endpoint: '/api/admin/automations/runs/:runId', param: 'runId', recordKey: 'run' },
    })
  })

  test('rejects a system binding missing its endpoint', () => {
    expect(() => decode({ dataSource: { system: { param: 'runId' } } })).toThrow()
  })
})
