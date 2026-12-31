/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  broughtValues,
  isEmptiedSince,
  listKeyOf,
  parseLastFields,
  parseLastRecords,
  renderLastFields,
  renderLastRecords,
  type LastRecord,
  type LastRecords,
} from './last-import-service'

const people = listKeyOf('people.csv', 'people')

const records: LastRecords = new Map<string, LastRecord>([
  ['p-1', { list: people, fields: { phone: ['1', '1'], role: ['Buyer'] } }],
  ['name:harbour', { fields: {} }],
])

describe('renderLastRecords and parseLastRecords', () => {
  test('give back the records as they were', () => {
    expect(parseLastRecords(renderLastRecords(records))).toEqual(records)
  })

  test('read nothing from a file cut short, or of another format', () => {
    const text = renderLastRecords(records)
    expect(parseLastRecords(text.slice(0, -10))).toBeUndefined()
    expect(parseLastRecords('{"format":"other","version":1,"lists":[]}\n')).toBeUndefined()
    expect(parseLastRecords('')).toBeUndefined()
  })

  test('refuse a value that is no pair', () => {
    const [header = ''] = renderLastRecords(new Map()).split('\n')
    expect(parseLastRecords(`${header}\n{"id":"a","fields":{"phone":"1"}}\n`)).toBeUndefined()
  })
})

describe('renderLastFields and parseLastFields', () => {
  test('give back the fields of each table', () => {
    const fields = { contacts: ['name', 'phone'] }
    expect(parseLastFields(renderLastFields(fields))).toEqual(fields)
  })

  test('read nothing from an unknown text', () => {
    expect(parseLastFields('not json')).toEqual({})
  })
})

describe('broughtValues', () => {
  test('gives what the source gave, and not what the app stored', () => {
    expect(broughtValues({ fields: { phone: ['1', '2'] } })).toEqual({ phone: '1' })
    expect(broughtValues(undefined)).toEqual({})
  })
})

describe('isEmptiedSince', () => {
  const last = new Map<string, LastRecords>([
    ['contacts', records],
    ['deals', new Map([['d-1', { fields: {} }]])],
  ])

  test('is judged on every table together', () => {
    const one = new Map([['deals', new Set(['d-1'])]])
    expect(isEmptiedSince(last, one)).toBe(false)
    expect(isEmptiedSince(last, new Map([['deals', new Set(['d-2'])]]))).toBe(true)
  })

  test('says nothing of a database nothing is remembered of', () => {
    expect(isEmptiedSince(new Map(), new Map())).toBe(false)
  })
})
