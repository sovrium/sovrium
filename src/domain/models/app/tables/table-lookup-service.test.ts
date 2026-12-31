/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fieldTypeOf, findTableByIdOrName, findTableByName } from './table-lookup-service'

const tables = [{ id: 1, name: 'projects' }, { id: 2, name: 'tasks' }, { name: 'notes' }] as const

describe('findTableByName', () => {
  test('returns the table declared under the name', () => {
    expect(findTableByName(tables, 'tasks')).toEqual({ id: 2, name: 'tasks' })
  })

  test('never matches a table by its id', () => {
    expect(findTableByName(tables, '1')).toBeUndefined()
  })

  test('is undefined for an unknown name, an undefined name, or no tables', () => {
    expect(findTableByName(tables, 'missing')).toBeUndefined()
    expect(findTableByName(tables, undefined)).toBeUndefined()
    expect(findTableByName(undefined, 'projects')).toBeUndefined()
  })

  test('a non-string key matches nothing', () => {
    expect(findTableByName(tables, 1)).toBeUndefined()
    expect(findTableByName(tables, { name: 'tasks' })).toBeUndefined()
  })
})

describe('findTableByIdOrName', () => {
  test('matches a table by its id compared as text', () => {
    expect(findTableByIdOrName(tables, '2')).toEqual({ id: 2, name: 'tasks' })
  })

  test('matches a table by its name', () => {
    expect(findTableByIdOrName(tables, 'projects')).toEqual({ id: 1, name: 'projects' })
  })

  test('returns the first table matching either key', () => {
    const clash = [
      { id: 7, name: 'first' },
      { id: 8, name: '7' },
    ]
    expect(findTableByIdOrName(clash, '7')).toEqual({ id: 7, name: 'first' })
  })

  test('is undefined when nothing matches or there are no tables', () => {
    expect(findTableByIdOrName(tables, 'missing')).toBeUndefined()
    expect(findTableByIdOrName(undefined, '1')).toBeUndefined()
  })
})

describe('findTableByIdOrName, the address every table route reads', () => {
  test('never matches a table by the database name its declared name derives', () => {
    const named = [{ id: 3, name: 'Workshop Registrations' }]
    expect(findTableByIdOrName(named, 'workshop_registrations')).toBeUndefined()
    expect(findTableByIdOrName(named, 'Workshop Registrations')).toEqual(named[0])
  })
})

describe('fieldTypeOf', () => {
  const typed = [
    {
      name: 'projects',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'budget', type: 'decimal' },
      ],
    },
    { name: 'tasks', fields: [{ name: 'done', type: 'checkbox' }] },
  ]

  test('answers the declared type of a field of a table', () => {
    expect(fieldTypeOf(typed, 'projects', 'budget')).toBe('decimal')
    expect(fieldTypeOf(typed, 'tasks', 'done')).toBe('checkbox')
  })

  test('is undefined for an unknown table, an unknown field, or no tables', () => {
    expect(fieldTypeOf(typed, 'missing', 'title')).toBeUndefined()
    expect(fieldTypeOf(typed, 'tasks', 'title')).toBeUndefined()
    expect(fieldTypeOf(undefined, 'projects', 'title')).toBeUndefined()
  })

  test('the first table and the first field of a name win, as a lookup by find does', () => {
    const doubled = [
      {
        name: 'a',
        fields: [
          { name: 'x', type: 'first' },
          { name: 'x', type: 'second' },
        ],
      },
      { name: 'a', fields: [{ name: 'x', type: 'third' }] },
    ]
    expect(fieldTypeOf(doubled, 'a', 'x')).toBe('first')
  })

  test('asking again of the same list answers the same; a new list is read afresh', () => {
    expect(fieldTypeOf(typed, 'projects', 'title')).toBe('single-line-text')
    expect(fieldTypeOf(typed, 'projects', 'title')).toBe('single-line-text')
    const reloaded = [{ name: 'projects', fields: [{ name: 'title', type: 'long-text' }] }]
    expect(fieldTypeOf(reloaded, 'projects', 'title')).toBe('long-text')
  })
})
