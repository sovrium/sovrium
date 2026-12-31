/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  LIST_AGGREGATE_MAX_FIGURES,
  LIST_FIELDS_MAX_NAMES,
  LIST_FILTER_MAX_CONDITIONS,
  LIST_FILTER_MAX_LIST_VALUES,
  LIST_FILTER_MAX_VALUE_LENGTH,
  LIST_PARAMETER_MAX_LENGTH,
  LIST_SEARCH_MAX_LENGTH,
  aggregateParameterRefusal,
  fieldAndTextOf,
  fieldsParameterRefusal,
  filterParameterRefusal,
  filterShapeRefusal,
  groupByParameterRefusal,
  listParameterRefusal,
  namedParameterRefusal,
  searchParameterRefusal,
  sortParameterRefusal,
} from './list-parameter-bounds'

const condition = (index: number) => ({ field: 'stage', operator: 'equals', value: `S${index}` })
const conditions = (count: number) => Array.from({ length: count }, (_, i) => condition(i))

/** A filter whose one condition sits `levels` groups below the top-level `and` list. */
const nested = (levels: number): unknown =>
  Array.from({ length: levels }).reduce<unknown>(
    (inner, _, index) => ({ [index % 2 === 0 ? 'or' : 'and']: [inner] }),
    condition(0)
  )

/** A filter with one `in` condition over `length` values. */
const list = (length: number) => ({
  and: [{ field: 'sku', operator: 'in', value: Array.from({ length }, (_, i) => i) }],
})

/** A filter comparing a text of `length` characters. */
const valued = (length: number) => ({
  and: [{ field: 'note', operator: 'contains', value: 'é'.repeat(length) }],
})

/** `count` distinct names, comma-separated. */
const names = (count: number) => Array.from({ length: count }, (_, i) => `f${i}`).join(',')

describe('filterShapeRefusal', () => {
  test('accepts exactly the most conditions, refuses one more, at any depth', () => {
    expect(filterShapeRefusal('filter', { and: conditions(LIST_FILTER_MAX_CONDITIONS) })).toBe(
      undefined
    )
    const split = {
      and: [...conditions(LIST_FILTER_MAX_CONDITIONS - 1), { or: [condition(1), condition(2)] }],
    }
    expect(filterShapeRefusal('filter', split)).toContain(String(LIST_FILTER_MAX_CONDITIONS))
  })

  test('accepts three group levels below the top, refuses a fourth', () => {
    expect(filterShapeRefusal('filter', { and: [nested(3)] })).toBe(undefined)
    expect(filterShapeRefusal('filter', { and: [nested(4)] })).toContain('3 levels')
  })

  test('refuses a deep nesting without walking it all', () => {
    const deep = Array.from({ length: 100_000 }).reduce<unknown>((inner) => [inner], 1)
    expect(filterShapeRefusal('numerator', { and: [deep] })).toContain('Invalid numerator')
  })

  test('counts bare arrays as levels, as the other walkers read them', () => {
    expect(filterShapeRefusal('filter', { and: [[[[condition(0)]]]] })).toBe(undefined)
    expect(filterShapeRefusal('filter', { and: [[[[[condition(0)]]]]] })).toContain('levels')
  })

  test('bounds a list value by its length and each item by its characters', () => {
    expect(filterShapeRefusal('filter', list(LIST_FILTER_MAX_LIST_VALUES))).toBe(undefined)
    expect(filterShapeRefusal('filter', list(LIST_FILTER_MAX_LIST_VALUES + 1))).toContain(
      String(LIST_FILTER_MAX_LIST_VALUES)
    )
    const longItem = {
      and: [
        { field: 'sku', operator: 'in', value: ['a'.repeat(LIST_FILTER_MAX_VALUE_LENGTH + 1)] },
      ],
    }
    expect(filterShapeRefusal('filter', longItem)).toContain(String(LIST_FILTER_MAX_VALUE_LENGTH))
  })

  test('bounds a compared text by its characters', () => {
    expect(filterShapeRefusal('filter', valued(LIST_FILTER_MAX_VALUE_LENGTH))).toBe(undefined)
    expect(filterShapeRefusal('filter', valued(LIST_FILTER_MAX_VALUE_LENGTH + 1))).toContain(
      'Invalid filter'
    )
  })

  test('counts a node that names a field and holds a group as both', () => {
    const mixed = {
      and: [
        ...conditions(LIST_FILTER_MAX_CONDITIONS - 1),
        { field: 'stage', operator: 'equals', value: 'Won', or: [condition(1)] },
      ],
    }
    expect(filterShapeRefusal('filter', mixed)).toContain('conditions')
  })

  test('leaves shapes it does not bound to the parser', () => {
    expect(filterShapeRefusal('filter', 'stage')).toBe(undefined)
    expect(filterShapeRefusal('filter', { stage: 'Won' })).toBe(undefined)
  })
})

describe('filterParameterRefusal', () => {
  test('refuses text over the parameter length before reading it', () => {
    expect(filterParameterRefusal('filter', '{'.repeat(LIST_PARAMETER_MAX_LENGTH + 1))).toContain(
      String(LIST_PARAMETER_MAX_LENGTH)
    )
    expect(filterParameterRefusal('filter', undefined)).toBe(undefined)
  })

  test('bounds the value of the field:value shortcut', () => {
    expect(filterParameterRefusal('filter', `stage:${'w'.repeat(1000)}`)).toBe(undefined)
    expect(filterParameterRefusal('filter', `stage:${'w'.repeat(1001)}`)).toContain('1000')
  })

  test('reads a JSON filter through its shape', () => {
    const text = JSON.stringify({ and: conditions(LIST_FILTER_MAX_CONDITIONS + 1) })
    expect(filterParameterRefusal('denominator', text)).toContain('Invalid denominator')
  })
})

describe('fieldAndTextOf', () => {
  test('splits at the first colon, and keeps the others in the text', () => {
    expect(fieldAndTextOf('name:Nordic Timber')).toEqual({ field: 'name', text: 'Nordic Timber' })
    expect(fieldAndTextOf('name:Lot 4: oak')).toEqual({ field: 'name', text: 'Lot 4: oak' })
    expect(fieldAndTextOf('name:')).toEqual({ field: 'name', text: '' })
  })

  test('answers undefined when no field is named', () => {
    expect(fieldAndTextOf(':Nordic Timber')).toBe(undefined)
    expect(fieldAndTextOf('Nordic Timber')).toBe(undefined)
  })
})

describe('namedParameterRefusal', () => {
  test('bounds its text as a compared value, whatever the field is called', () => {
    const longest = 'w'.repeat(LIST_FILTER_MAX_VALUE_LENGTH)
    expect(namedParameterRefusal(`company_name:${longest}`)).toBe(undefined)
    expect(namedParameterRefusal(`company_name:${longest}w`)).toBe(
      'Invalid named: a compared value is at most 1000 characters.'
    )
    expect(namedParameterRefusal(undefined)).toBe(undefined)
  })

  test('bounds the whole parameter first, and leaves its shape to the route', () => {
    expect(namedParameterRefusal('w'.repeat(LIST_PARAMETER_MAX_LENGTH + 1))).toContain(
      String(LIST_PARAMETER_MAX_LENGTH)
    )
    expect(namedParameterRefusal('Nordic Timber')).toBe(undefined)
  })

  test('is one of the bounds a list request is held to', () => {
    const query: Readonly<Record<string, string>> = { named: `name:${'w'.repeat(1001)}` }
    expect(listParameterRefusal((name) => query[name])).toContain('Invalid named')
  })
})

describe('name lists', () => {
  test('sort takes ten fields, each once, whatever their direction', () => {
    expect(sortParameterRefusal(names(10))).toBe(undefined)
    expect(sortParameterRefusal(names(11))).toContain('10')
    expect(sortParameterRefusal('priority:desc,name:asc,priority:asc')).toContain('"priority"')
  })

  test('groupBy takes three levels, each a different field', () => {
    expect(groupByParameterRefusal('region,stage,owner')).toBe(undefined)
    expect(groupByParameterRefusal('region,stage,owner,city')).toContain('3 levels')
    expect(groupByParameterRefusal('stage, stage')).toContain('"stage"')
  })

  test('fields takes two hundred names, each once', () => {
    expect(fieldsParameterRefusal(names(LIST_FIELDS_MAX_NAMES))).toBe(undefined)
    expect(fieldsParameterRefusal(names(LIST_FIELDS_MAX_NAMES + 1))).toContain('200')
    expect(fieldsParameterRefusal('id,name,id')).toContain('"id"')
  })
})

describe('search and aggregate', () => {
  test('q is measured once trimmed', () => {
    expect(searchParameterRefusal(`  ${'z'.repeat(LIST_SEARCH_MAX_LENGTH)}  `)).toBe(undefined)
    expect(searchParameterRefusal('z'.repeat(LIST_SEARCH_MAX_LENGTH + 1))).toContain('500')
  })

  test('aggregate counts each function on each field, and count', () => {
    const fields = ['a', 'b', 'c', 'd', 'e']
    const atBound = JSON.stringify({ sum: fields, avg: fields, min: fields, max: fields })
    expect(aggregateParameterRefusal(atBound)).toBe(undefined)
    const over = JSON.stringify({ count: true, sum: fields, avg: fields, min: fields, max: fields })
    expect(aggregateParameterRefusal(over)).toContain(String(LIST_AGGREGATE_MAX_FIGURES))
    const shortcut = Array.from({ length: 21 }, (_, i) => `f${i}:sum`).join(',')
    expect(aggregateParameterRefusal(shortcut)).toContain('figures')
  })
})

describe('listParameterRefusal', () => {
  test('answers the first bound broken, in parameter order', () => {
    const query: Readonly<Record<string, string>> = {
      sort: 'a,b,c,d,e,f,g,h,i,j,k',
      q: 'z'.repeat(501),
    }
    expect(listParameterRefusal((name) => query[name])).toContain('Invalid sort')
  })

  test('answers undefined for an ordinary request', () => {
    const query: Readonly<Record<string, string>> = {
      filter: JSON.stringify({ and: [condition(0)] }),
      sort: 'priority:desc',
      fields: 'id,name',
      groupBy: 'stage',
      q: 'zinc',
      aggregate: 'amount:sum',
    }
    expect(listParameterRefusal((name) => query[name])).toBe(undefined)
  })
})
