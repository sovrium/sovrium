/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FileGenerateCsvActionSchema } from './generate-csv'

describe('FileGenerateCsvActionSchema', () => {
  test('should accept minimal CSV generation', () => {
    const input = {
      name: 'exportData',
      type: 'file',
      operator: 'generateCsv',
      props: {
        data: '{{fetchRecords.result}}',
        filename: 'export.csv',
      },
    }
    const result = Schema.decodeUnknownSync(FileGenerateCsvActionSchema)(input)
    expect(result.props.filename).toBe('export.csv')
  })

  test('should accept with columns and options', () => {
    const input = {
      name: 'customExport',
      type: 'file',
      operator: 'generateCsv',
      props: {
        data: '{{records}}',
        filename: 'users.csv',
        columns: [
          { key: 'name', header: 'Full Name' },
          { key: 'email', header: 'Email Address' },
        ],
        delimiter: ';',
        includeHeaders: true,
      },
    }
    const result = Schema.decodeUnknownSync(FileGenerateCsvActionSchema)(input)
    expect(result.props.columns).toHaveLength(2)
    expect(result.props.delimiter).toBe(';')
  })

  test('should accept tab delimiter', () => {
    const input = {
      name: 'tsv',
      type: 'file',
      operator: 'generateCsv',
      props: { data: '{{d}}', filename: 'f.tsv', delimiter: '\t' },
    }
    const result = Schema.decodeUnknownSync(FileGenerateCsvActionSchema)(input)
    expect(result.props.delimiter).toBe('\t')
  })

  test('should reject invalid delimiter', () => {
    const input = {
      name: 'bad',
      type: 'file',
      operator: 'generateCsv',
      props: { data: 'd', filename: 'f', delimiter: ':' },
    }
    expect(() => Schema.decodeUnknownSync(FileGenerateCsvActionSchema)(input)).toThrow()
  })
})
