/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  normalizeTemplatedWriteValuesIn,
  templatedWriteValue,
} from './templated-write-value-service'

const tables = [
  {
    name: 'tasks',
    fields: [
      { name: 'title', type: 'single-line-text' },
      { name: 'priority', type: 'integer' },
      { name: 'budget', type: 'currency' },
      { name: 'project', type: 'relationship' },
      { name: 'owner', type: 'user' },
      { name: 'recent', type: 'json' },
    ],
  },
]

describe('templatedWriteValue', () => {
  test('an empty or blank string in a number, relationship or user column is null', () => {
    expect(templatedWriteValue('integer', '')).toBeNull()
    expect(templatedWriteValue('decimal', '  ')).toBeNull()
    expect(templatedWriteValue('relationship', '')).toBeNull()
    expect(templatedWriteValue('user', '')).toBeNull()
  })

  test('a text column keeps its empty string, and a non-empty value passes as written', () => {
    expect(templatedWriteValue('single-line-text', '')).toBe('')
    expect(templatedWriteValue('integer', '3')).toBe('3')
    expect(templatedWriteValue('relationship', 1)).toBe(1)
  })

  test('JSON text spelling an object or an array in a json column is parsed', () => {
    expect(templatedWriteValue('json', '[{"at":"14:01"}]')).toEqual([{ at: '14:01' }])
    expect(templatedWriteValue('json', ' {"score":7} ')).toEqual({ score: 7 })
  })

  test('other text in a json column, or JSON text in a text column, is left as written', () => {
    expect(templatedWriteValue('json', 'hello')).toBe('hello')
    expect(templatedWriteValue('json', '42')).toBe('42')
    expect(templatedWriteValue('json', '[not json')).toBe('[not json')
    expect(templatedWriteValue('long-text', '[1,2]')).toBe('[1,2]')
    const structure = { a: 1 }
    expect(templatedWriteValue('json', structure)).toBe(structure)
  })
})

describe('normalizeTemplatedWriteValuesIn', () => {
  test('reads each value as the column of the named table expects', () => {
    expect(
      normalizeTemplatedWriteValuesIn(tables, 'tasks', {
        title: '',
        priority: '',
        project: '',
        recent: '[1,2]',
        unknown: '',
      })
    ).toEqual({ title: '', priority: null, project: null, recent: [1, 2], unknown: '' })
  })

  test('returns the input itself when nothing changes, or when the table is unknown', () => {
    const fields = { title: 'Fix checkout', priority: 3 }
    expect(normalizeTemplatedWriteValuesIn(tables, 'tasks', fields)).toBe(fields)
    const other = { priority: '' }
    expect(normalizeTemplatedWriteValuesIn(tables, 'projects', other)).toBe(other)
    expect(normalizeTemplatedWriteValuesIn(undefined, 'tasks', other)).toBe(other)
  })
})
