/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  declaredKeysOf,
  isSameKey,
  keyPartsOf,
  linkFieldsOf,
  writesKey,
  writesKeyInPart,
} from './link-key-service'

const link = (name: string, relationType: string, more: object = {}) => ({
  name,
  type: 'relationship',
  relatedTable: 'sites',
  relationType,
  ...more,
})

const visits = {
  name: 'visits',
  fields: [
    { name: 'title', type: 'single-line-text' },
    link('site', 'many-to-one'),
    link('plan', 'one-to-one', { relatedField: 'id' }),
    link('coded', 'many-to-one', { relatedField: 'code' }),
    link('tags', 'many-to-many', { relatedField: 'code' }),
    link('notes', 'one-to-many'),
  ],
  foreignKeys: [
    { fields: ['room', 'floor'], referencedTable: 'rooms', referencedFields: ['number', 'level'] },
  ],
}

const plain = { tables: [visits] }
const customers = { ...plain, auth: { organizations: { sharedTables: ['plans'] } } }

describe('linkFieldsOf', () => {
  test('lists every relationship storing a key, and says which hold a list', () => {
    expect(linkFieldsOf(plain, 'visits')).toEqual([
      { name: 'site', relatedTable: 'sites', many: false },
      { name: 'plan', relatedTable: 'sites', many: false },
      { name: 'coded', relatedTable: 'sites', many: false },
      { name: 'tags', relatedTable: 'sites', many: true },
    ])
    expect(linkFieldsOf(plain, 'elsewhere')).toEqual([])
  })

  test('leaves a link by another column than id to the declared keys, on a customer table', () => {
    expect(linkFieldsOf(customers, 'visits').map(({ name }) => name)).toEqual([
      'site',
      'plan',
      'tags',
    ])
  })
})

describe('declaredKeysOf', () => {
  test('lists the links by another column, then the foreign keys, on a customer table', () => {
    expect(declaredKeysOf(customers, 'visits')).toEqual([
      { name: 'coded', fields: ['coded'], relatedTable: 'sites', columns: ['code'] },
      {
        name: 'room',
        fields: ['room', 'floor'],
        relatedTable: 'rooms',
        columns: ['number', 'level'],
      },
    ])
  })

  test('lists none where the records are not told apart', () => {
    expect(declaredKeysOf(plain, 'visits')).toEqual([])
    const shared = { ...plain, auth: { organizations: { sharedTables: ['visits'] } } }
    expect(declaredKeysOf(shared, 'visits')).toEqual([])
  })
})

describe('keyPartsOf', () => {
  test('reads every part as text, a number and its text alike', () => {
    expect(keyPartsOf({ room: 12, floor: '2' }, ['room', 'floor'])).toEqual(['12', '2'])
    expect(keyPartsOf({ at: new Date(0) }, ['at'])).toEqual(['1970-01-01T00:00:00.000Z'])
  })

  test('names nothing when one part is empty', () => {
    expect(keyPartsOf({ room: 12, floor: null }, ['room', 'floor'])).toBeUndefined()
    expect(keyPartsOf({ room: 12, floor: '' }, ['room', 'floor'])).toBeUndefined()
    expect(keyPartsOf({ room: 12 }, ['room', 'floor'])).toBeUndefined()
  })

  test('keeps a value no key can be, so it is looked up and not found', () => {
    expect(keyPartsOf({ room: { id: 12 } }, ['room'])).toEqual(['{"id":12}'])
    expect(keyPartsOf({ room: true }, ['room'])).toEqual(['true'])
  })
})

describe('isSameKey', () => {
  test('compares part by part, and nothing is the same as no key', () => {
    expect(isSameKey(['1', '2'], ['1', '2'])).toBe(true)
    expect(isSameKey(['1', '2'], ['2', '1'])).toBe(false)
    expect(isSameKey(['1'], ['1', '2'])).toBe(false)
    expect(isSameKey(undefined, undefined)).toBe(false)
  })
})

describe('writesKey', () => {
  const [, room] = declaredKeysOf(customers, 'visits')

  test('tells a change of the whole key from a change of a part of it', () => {
    expect(writesKey({ title: 'Roof' }, room!)).toBe(false)
    expect(writesKeyInPart({ title: 'Roof' }, room!)).toBe(false)
    expect(writesKey({ floor: null }, room!)).toBe(true)
    expect(writesKeyInPart({ floor: null }, room!)).toBe(true)
    expect(writesKeyInPart({ room: 1, floor: 2 }, room!)).toBe(false)
  })
})
