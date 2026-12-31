/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataParseCsvActionSchema } from './parse-csv'

const decode = Schema.decodeUnknownSync(DataParseCsvActionSchema)

const readStock = (props: Record<string, unknown>) => ({
  name: 'readStock',
  type: 'data',
  operator: 'parseCsv',
  props: { csv: '{{trigger.data.body.export}}', ...props },
})

describe('DataParseCsvActionSchema', () => {
  test('should accept CSV text alone and every documented option', () => {
    expect(decode(readStock({})).props.header).toBeUndefined()
    const action = decode(
      readStock({ header: false, delimiter: ';', maxBytes: 2048, maxRows: 500 })
    )
    expect(action.props.delimiter).toBe(';')
    expect(action.props.maxRows).toBe(500)
  })

  test('should accept a tab and a bar as delimiters and refuse any other', () => {
    expect(decode(readStock({ delimiter: '\t' })).props.delimiter).toBe('\t')
    expect(decode(readStock({ delimiter: '|' })).props.delimiter).toBe('|')
    expect(() => decode(readStock({ delimiter: ':' }))).toThrow()
  })

  test('should refuse bounds outside their ranges', () => {
    expect(() => decode(readStock({ maxBytes: 10 * 1024 * 1024 + 1 }))).toThrow()
    expect(() => decode(readStock({ maxRows: 100_001 }))).toThrow()
    expect(() => decode(readStock({ maxRows: 0 }))).toThrow()
  })
})
