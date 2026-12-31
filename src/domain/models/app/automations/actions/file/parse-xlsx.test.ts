/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FileParseXlsxActionSchema } from './parse-xlsx'

describe('FileParseXlsxActionSchema', () => {
  const decode = Schema.decodeUnknownSync(FileParseXlsxActionSchema)

  test('decodes valid minimal action', () => {
    const result = decode({
      name: 'parseWorkbook',
      type: 'file',
      operator: 'parseXlsx',
      props: { source: '{{steps.uploadFile.result.key}}' },
    })
    expect(result.operator).toBe('parseXlsx')
    expect(result.props.source).toBe('{{steps.uploadFile.result.key}}')
  })

  test('accepts `key` as an alias for `source`', () => {
    const result = decode({
      name: 'parseWorkbook',
      type: 'file',
      operator: 'parseXlsx',
      props: { key: 'imports/book.xlsx' },
    })
    expect(result.props.key).toBe('imports/book.xlsx')
  })

  test('rejects props carrying neither `source` nor `key`', () => {
    expect(() =>
      decode({ name: 'parseWorkbook', type: 'file', operator: 'parseXlsx', props: {} })
    ).toThrow(/parseXlsx requires `source`/)
  })

  test('selects a sheet by name', () => {
    const result = decode({
      name: 'parseWorkbook',
      type: 'file',
      operator: 'parseXlsx',
      props: { source: 'book.xlsx', sheet: 'Invoices' },
    })
    expect(result.props.sheet).toBe('Invoices')
  })

  test('selects a sheet by zero-based index', () => {
    const result = decode({
      name: 'parseWorkbook',
      type: 'file',
      operator: 'parseXlsx',
      props: { source: 'book.xlsx', sheet: 2 },
    })
    expect(result.props.sheet).toBe(2)
  })

  test('rejects a negative or fractional sheet index', () => {
    expect(() =>
      decode({
        name: 'parseWorkbook',
        type: 'file',
        operator: 'parseXlsx',
        props: { source: 'book.xlsx', sheet: -1 },
      })
    ).toThrow()
    expect(() =>
      decode({
        name: 'parseWorkbook',
        type: 'file',
        operator: 'parseXlsx',
        props: { source: 'book.xlsx', sheet: 1.5 },
      })
    ).toThrow()
  })

  test('decodes with all optional props', () => {
    const result = decode({
      name: 'parseWorkbook',
      type: 'file',
      operator: 'parseXlsx',
      props: {
        source: 'imports/book.xlsx',
        sheet: 'Sheet2',
        header: true,
        range: 'A1:C10',
        skipRows: 3,
      },
    })
    expect(result.props.header).toBe(true)
    expect(result.props.range).toBe('A1:C10')
    expect(result.props.skipRows).toBe(3)
  })

  /**
   * `range` is deliberately NOT pattern-checked at decode time — it is a
   * template string, and a literal A1 pattern would reject an author threading
   * the range through the run context. A malformed range is a RUN-time error.
   */
  test('accepts a templated range without imposing an A1 pattern', () => {
    const result = decode({
      name: 'parseWorkbook',
      type: 'file',
      operator: 'parseXlsx',
      props: { source: 'book.xlsx', range: '{{trigger.data.range}}' },
    })
    expect(result.props.range).toBe('{{trigger.data.range}}')
  })

  test('rejects a negative skipRows', () => {
    expect(() =>
      decode({
        name: 'parseWorkbook',
        type: 'file',
        operator: 'parseXlsx',
        props: { source: 'book.xlsx', skipRows: -1 },
      })
    ).toThrow()
  })
})
