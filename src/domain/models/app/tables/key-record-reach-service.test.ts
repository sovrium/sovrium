/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  admissionWithin,
  keyMayAddRecord,
  keyMayWriteFields,
  keyTableReach,
} from './key-record-reach-service'
import type { App } from '@/domain/models/app'

const text = { id: 1, name: 'title', type: 'single-line-text' }
const link = (name: string, relatedTable: string, relationType = 'many-to-one') => ({
  id: 2,
  name,
  type: 'relationship',
  relatedTable,
  relationType,
})
const tables = [
  { id: 1, name: 'notes', fields: [text, link('tags', 'tags', 'many-to-many')] },
  { id: 2, name: 'sightings', fields: [text, link('note', 'notes')] },
  { id: 3, name: 'measures', fields: [text, link('sighting', 'sightings')] },
  { id: 4, name: 'tags', fields: [text, link('notes', 'notes', 'many-to-many')] },
  { id: 5, name: 'species', fields: [text, link('seen', 'notes', 'one-to-many')] },
]
const app = { name: 'field-notes', tables } as unknown as App
const serving = {
  ...app,
  auth: { strategies: [], organizations: { sharedTables: ['species'] } },
} as unknown as App
const records = { table: 'notes', ids: ['1', '2'] }

describe('keyTableReach', () => {
  test('reaches its own table, and the tables linking directly to it', () => {
    expect(keyTableReach(app, 'notes', records)).toEqual({ kind: 'named' })
    expect(keyTableReach(app, 'sightings', records)).toEqual({
      kind: 'linking',
      links: [{ name: 'note', manyToMany: false }],
    })
    expect(keyTableReach(app, 'tags', records)).toMatchObject({ links: [{ manyToMany: true }] })
  })

  test('closes a table two links away, one linked from the other side, and an unknown one', () => {
    expect(keyTableReach(app, 'measures', records).kind).toBe('closed')
    expect(keyTableReach(app, 'species', records).kind).toBe('closed')
    expect(keyTableReach(serving, 'invoices', records).kind).toBe('closed')
  })

  test('keeps a table common to every organisation readable', () => {
    expect(keyTableReach(serving, 'species', records).kind).toBe('shared')
    expect(keyTableReach(serving, 'measures', records).kind).toBe('closed')
  })
})

describe('admissionWithin', () => {
  test('keeps the rows both admit', () => {
    expect(admissionWithin({ kind: 'every-row' }, ['1'])).toEqual({
      kind: 'granted-rows',
      ids: ['1'],
    })
    expect(admissionWithin({ kind: 'granted-rows', ids: ['1', '3'] }, ['1', '2'])).toEqual({
      kind: 'granted-rows',
      ids: ['1'],
    })
    expect(admissionWithin({ kind: 'no-row' }, ['1'])).toEqual({ kind: 'no-row' })
  })
})

describe('keyMayAddRecord', () => {
  test('adds only a record linked to one it names', () => {
    expect(keyMayAddRecord(app, 'sightings', { note: 1 }, records)).toBe(true)
    expect(keyMayAddRecord(app, 'sightings', { note: { id: 2 } }, records)).toBe(true)
    expect(keyMayAddRecord(app, 'tags', { notes: ['1', '2'] }, records)).toBe(true)
    expect(keyMayAddRecord(app, 'tags', { notes: ['1', '3'] }, records)).toBe(false)
    expect(keyMayAddRecord(app, 'sightings', { title: 'Nightjar' }, records)).toBe(false)
    expect(keyMayAddRecord(app, 'notes', { title: 'Another' }, records)).toBe(false)
    expect(keyMayAddRecord(app, 'measures', { sighting: 1 }, records)).toBe(false)
  })
})

describe('keyMayWriteFields', () => {
  test('changes its record, and never brings another within its reach', () => {
    expect(keyMayWriteFields(app, 'notes', { title: 'Renamed' }, records)).toBe(true)
    expect(keyMayWriteFields(app, 'notes', { tags: ['9'] }, records)).toBe(false)
    expect(keyMayWriteFields(app, 'sightings', { title: 'Woodlark' }, records)).toBe(true)
    expect(keyMayWriteFields(app, 'sightings', { note: '2' }, records)).toBe(true)
    expect(keyMayWriteFields(app, 'sightings', { note: '3' }, records)).toBe(false)
    expect(keyMayWriteFields(serving, 'species', { title: 'Newt' }, records)).toBe(false)
  })
})
