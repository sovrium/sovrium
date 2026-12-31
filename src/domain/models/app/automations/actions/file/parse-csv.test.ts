/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FileParseCsvActionSchema } from './parse-csv'

describe('FileParseCsvActionSchema', () => {
  const decode = Schema.decodeUnknownSync(FileParseCsvActionSchema)

  test('decodes valid minimal action', () => {
    const result = decode({
      name: 'parseImport',
      type: 'file',
      operator: 'parseCsv',
      props: {
        source: '{{steps.uploadFile.result.key}}',
      },
    })
    expect(result.operator).toBe('parseCsv')
    expect(result.props.source).toBe('{{steps.uploadFile.result.key}}')
  })

  test('decodes with all optional props', () => {
    const result = decode({
      name: 'parseContacts',
      type: 'file',
      operator: 'parseCsv',
      props: {
        source: 'uploads/contacts.csv',
        columns: [
          { key: 'fullName', header: 'Full Name' },
          { key: 'email', header: 'Email Address' },
          { key: 'phone' },
        ],
        skipRows: 2,
        delimiter: ';',
      },
    })
    expect(result.props.columns).toHaveLength(3)
    expect(result.props.columns?.[0]?.header).toBe('Full Name')
    expect(result.props.columns?.[2]?.header).toBeUndefined()
    expect(result.props.skipRows).toBe(2)
    expect(result.props.delimiter).toBe(';')
  })

  test('accepts tab delimiter', () => {
    const result = decode({
      name: 'parseTsv',
      type: 'file',
      operator: 'parseCsv',
      props: { source: 'data.tsv', delimiter: '\t' },
    })
    expect(result.props.delimiter).toBe('\t')
  })

  test('decodes with inline content and no source/key', () => {
    const result = decode({
      name: 'parseInline',
      type: 'file',
      operator: 'parseCsv',
      props: {
        content: 'name,email\nAlice,alice@example.com',
      },
    })
    expect(result.props.content).toBe('name,email\nAlice,alice@example.com')
    expect(result.props.source).toBeUndefined()
    expect(result.props.key).toBeUndefined()
  })

  test('rejects missing required props', () => {
    expect(() =>
      decode({
        name: 'bad',
        type: 'file',
        operator: 'parseCsv',
        props: {},
      })
    ).toThrow()
  })

  test('rejects invalid delimiter', () => {
    expect(() =>
      decode({
        name: 'bad',
        type: 'file',
        operator: 'parseCsv',
        props: { source: 'f.csv', delimiter: ':' },
      })
    ).toThrow()
  })

  test('rejects negative skipRows', () => {
    expect(() =>
      decode({
        name: 'bad',
        type: 'file',
        operator: 'parseCsv',
        props: { source: 'f.csv', skipRows: -1 },
      })
    ).toThrow()
  })

  test('rejects non-integer skipRows', () => {
    expect(() =>
      decode({
        name: 'bad',
        type: 'file',
        operator: 'parseCsv',
        props: { source: 'f.csv', skipRows: 1.5 },
      })
    ).toThrow()
  })
})
