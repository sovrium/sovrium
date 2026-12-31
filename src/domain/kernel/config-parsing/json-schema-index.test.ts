/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  expandSchemaWithin,
  firstSentence,
  fitIndexChildren,
  indexSchemaNode,
  searchSchema,
} from './json-schema-index'
import type { JsonSchemaNode } from './json-schema-path'

const ROOT: JsonSchemaNode = {
  type: 'object',
  properties: {
    tables: { anyOf: [{ $ref: '#/$defs/Tables' }, { type: 'null' }], description: 'The tables.' },
  },
  $defs: {
    Tables: { type: 'array', items: { $ref: '#/$defs/Table' } },
    Table: {
      type: 'object',
      description: 'One table.',
      properties: { fields: { type: 'array', items: { $ref: '#/$defs/Field' } } },
    },
    Field: {
      anyOf: [
        {
          type: 'object',
          description: 'A money amount.',
          properties: { type: { enum: ['currency'] }, precision: { type: 'integer' } },
        },
        {
          type: 'object',
          description: 'A short text.',
          properties: { type: { const: 'single-line-text' }, maxLength: { type: 'integer' } },
        },
        { type: 'object', properties: { type: { type: 'string' } } },
      ],
    },
  },
}

describe('expandSchemaWithin', () => {
  test('writes every $ref out when it fits', () => {
    const expanded = expandSchemaWithin({ $ref: '#/$defs/Table' }, ROOT, 4096)
    expect(JSON.stringify(expanded)).not.toContain('$ref')
    expect(JSON.stringify(expanded)).toContain('precision')
  })

  test('answers nothing when it does not fit', () => {
    expect(expandSchemaWithin({ $ref: '#/$defs/Table' }, ROOT, 40)).toBeUndefined()
  })
})

describe('indexSchemaNode', () => {
  test('a list of kinds told apart by type is indexed by kind', () => {
    const index = indexSchemaNode(
      { type: 'array', items: { $ref: '#/$defs/Field' } },
      ROOT,
      'tables.fields'
    )
    expect(index.entries.map((entry) => entry.segment)).toEqual(['currency', 'single-line-text'])
    expect(index.kind).toContain('2 kinds')
  })
})

describe('fitIndexChildren', () => {
  test('narrows the descriptions, then the names, to fit', () => {
    const entries = Array.from({ length: 300 }, (_, index) => ({
      segment: `key_${String(index)}`,
      description: 'A long description of this key. '.repeat(4),
    }))
    const answer = fitIndexChildren(entries, (children) => ({ children }), 4096)
    expect(JSON.stringify(answer).length).toBeLessThanOrEqual(4096)
  })
})

describe('searchSchema', () => {
  test('finds a kind of field by its name, key matches first', () => {
    expect(searchSchema(ROOT, 'currency')[0]?.path).toBe('tables.fields.currency')
  })

  test('a blank word finds nothing', () => {
    expect(searchSchema(ROOT, ' ')).toEqual([])
  })
})

describe('firstSentence', () => {
  test('keeps the first sentence, cut to the width', () => {
    expect(firstSentence('One. Two.', 80)).toBe('One.')
    expect([...firstSentence('x'.repeat(100), 10)]).toHaveLength(10)
  })
})
