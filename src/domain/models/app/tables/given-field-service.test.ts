/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formulaGivenType, givenFieldOf } from './given-field-service'

interface Field {
  readonly name: string
  readonly type: string
  readonly [key: string]: unknown
}

const calls: readonly Field[] = [
  { name: 'called_at', type: 'datetime' },
  { name: 'day', type: 'date' },
  { name: 'minutes', type: 'integer' },
  { name: 'person', type: 'relationship', relatedTable: 'people', relationType: 'many-to-one' },
  { name: 'person_stage', type: 'lookup', relationshipField: 'person', relatedField: 'stage' },
  { name: 'person_last', type: 'lookup', relationshipField: 'person', relatedField: 'last_call' },
]

const people: readonly Field[] = [
  { name: 'stage', type: 'single-select', options: ['New', 'Won'] },
  { name: 'calls', type: 'relationship', relatedTable: 'calls', relationType: 'one-to-many' },
  {
    name: 'last_call',
    type: 'rollup',
    relationshipField: 'calls',
    relatedField: 'called_at',
    aggregation: 'max',
  },
  {
    name: 'talked',
    type: 'rollup',
    relationshipField: 'calls',
    relatedField: 'minutes',
    aggregation: 'SUM',
  },
  {
    name: 'days',
    type: 'rollup',
    relationshipField: 'calls',
    relatedField: 'day',
    aggregation: 'ARRAYUNIQUE',
  },
  { name: 'how_many', type: 'count', relationshipField: 'calls' },
  { name: 'last_news', type: 'formula', formula: 'x', resultType: 'date' },
  { name: 'untyped', type: 'formula', formula: 'x' },
  { name: 'every_day', type: 'lookup', relationshipField: 'calls', relatedField: 'day' },
  { name: 'born_on', type: 'date' },
]

const tables = [
  { name: 'calls', fields: calls },
  { name: 'people', fields: people },
]

const typeOf = (fields: readonly Field[], name: string): string =>
  givenFieldOf(
    fields.find((field) => field.name === name)!,
    fields,
    tables
  ).type

describe('formulaGivenType', () => {
  test('is what the formula declares it gives', () => {
    expect(
      ['number', 'Boolean', 'date', 'timestamp', 'text', undefined].map(formulaGivenType)
    ).toEqual(['decimal', 'checkbox', 'date', 'datetime', 'single-line-text', 'single-line-text'])
  })
})

describe('givenFieldOf', () => {
  test('a plain field is itself', () => {
    expect(givenFieldOf(people[9]!, people, tables)).toBe(people[9]!)
  })

  test('a formula is what its resultType says, a text without one', () => {
    expect(typeOf(people, 'last_news')).toBe('date')
    expect(typeOf(people, 'untyped')).toBe('single-line-text')
  })

  test('a rollup adding or counting is a number, the greatest of dates a date', () => {
    expect(typeOf(people, 'talked')).toBe('decimal')
    expect(typeOf(people, 'how_many')).toBe('decimal')
    expect(typeOf(people, 'last_call')).toBe('datetime')
    expect(typeOf(people, 'days')).toBe('single-line-text')
  })

  test('a lookup through a link to one record is the field it copies, its choices included', () => {
    const stage = givenFieldOf(calls[4]!, calls, tables)
    expect(stage).toMatchObject({ type: 'single-select', options: ['New', 'Won'] })
    expect(typeOf(calls, 'person_last')).toBe('datetime')
  })

  test('a lookup through a link to many records is a text', () => {
    expect(typeOf(people, 'every_day')).toBe('single-line-text')
  })

  test('without the tables, what cannot be followed is a text', () => {
    expect(givenFieldOf(people[2]!, people, undefined).type).toBe('single-line-text')
  })
})
