/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import {
  holdsValues,
  leavingValuesOf,
  partNamed,
  takenValuesOf,
  valuesWords,
} from './edit-operation-leaving-values-service'
import type { LastTakenTables } from './tables/last-taken-service'

const entitiesOf = (...fields: readonly Readonly<Record<string, unknown>>[]) =>
  readAppParts({
    name: 'atelier',
    tables: [{ id: 1, name: 'clients', label: 'Client', labelPlural: 'Clients', fields }],
  }).entities

const PHONE = { id: 2, name: 'phone', label: 'Phone', type: 'single-line-text' }
const STAGE = { id: 3, name: 'stage', type: 'single-select', options: ['New', 'Won'] }

const leaving = (before: ReturnType<typeof entitiesOf>, after: ReturnType<typeof entitiesOf>) =>
  leavingValuesOf(before, after).map(({ entity, field, after: now }) => [
    valuesWords(entity, field, before),
    now?.['type'],
  ])

describe('partNamed()', () => {
  test('goes by the name, else by the number', () => {
    const [phone, mobile] = [
      { id: 3, name: 'phone' },
      { id: 2, name: 'mobile' },
    ]
    expect(partNamed([mobile, phone], { id: 2, name: 'phone' })).toBe(phone)
    expect(partNamed([mobile, phone], { id: 2, name: 'cell' })).toBe(mobile)
    expect(partNamed([mobile, phone], { name: 'cell' })).toBeUndefined()
  })
})

describe('leavingValuesOf()', () => {
  test('names a detail that goes, and one whose choices or kind change', () => {
    const before = entitiesOf(PHONE, STAGE)
    expect(leaving(before, entitiesOf(STAGE))).toEqual([['phone of clients', undefined]])
    expect(leaving(before, entitiesOf(PHONE, { ...STAGE, options: ['Won'] }))).toEqual([
      ['stage of clients', 'single-select'],
    ])
    expect(leaving(before, entitiesOf({ ...PHONE, type: 'integer' }, STAGE))).toEqual([
      ['phone of clients', 'integer'],
    ])
  })

  test('names nothing for a new name, a new detail or a kind of thing that goes whole', () => {
    const before = entitiesOf(PHONE)
    expect(leaving(before, entitiesOf({ ...PHONE, name: 'mobile' }, STAGE))).toEqual([])
    expect(leavingValuesOf(before, [])).toEqual([])
  })
})

const app = (...fields: readonly Readonly<Record<string, unknown>>[]) => ({
  tables: [{ id: 1, name: 'clients', allowDestructive: true, fields }],
})
const took = (...fields: readonly Readonly<Record<string, unknown>>[]) =>
  ({ kind: 'read', tables: app(...fields).tables }) as unknown as LastTakenTables
const taken = (...change: Parameters<typeof takenValuesOf>) =>
  takenValuesOf(...change).map(({ field, after, held, settled }) => ({
    name: field.name,
    goes: after === undefined,
    held: held && [held.table, held.column, held.shape['options']],
    settled,
  }))

describe('takenValuesOf()', () => {
  test('reads each detail where the database holds it, in the shape it has there', () => {
    const cell = { ...PHONE, name: 'cell' }
    const kept = { ...STAGE, options: ['New', 'Won', 'Lost'] }
    expect(taken(app(PHONE, STAGE), app({ ...STAGE, options: ['Won'] }), took(cell, kept))).toEqual(
      [
        { name: 'phone', goes: true, held: ['clients', 'cell', undefined], settled: false },
        {
          name: 'stage',
          goes: false,
          held: ['clients', 'stage', ['New', 'Won', 'Lost']],
          settled: false,
        },
      ]
    )
  })

  test('says nothing holds a detail the database never took', () => {
    expect(taken(app(PHONE, STAGE), app(STAGE), took(STAGE))).toEqual([
      { name: 'phone', goes: true, held: undefined, settled: false },
    ])
  })

  test('takes with it what an earlier change let go and the database still holds', () => {
    const names = taken(app(STAGE), app(), took(PHONE, STAGE)).map(({ name, settled }) => [
      name,
      settled,
    ])
    expect(names).toEqual([
      ['stage', false],
      ['phone', true],
    ])
  })
})

describe('valuesWords()', () => {
  test('says whose they are when another kind of thing has a detail called so', () => {
    const { entities } = readAppParts({
      name: 'atelier',
      tables: [
        { id: 1, name: 'clients', label: 'Client', labelPlural: 'Clients', fields: [PHONE, STAGE] },
        { id: 2, name: 'visits', label: 'Visit', labelPlural: 'Visits', fields: [PHONE] },
      ],
    })
    const [clients] = entities
    const [phone, stage] = clients?.fields ?? []
    if (clients === undefined || phone === undefined || stage === undefined) throw new Error('none')
    expect(valuesWords(clients, phone, entities)).toBe('Phone (Clients)')
    expect(valuesWords(clients, stage, entities)).toBe('stage of clients')
  })
})

describe('holdsValues()', () => {
  test('leaves out what the app works out, keeps the numbers it gives', () => {
    const [entity] = entitiesOf(
      PHONE,
      { id: 4, name: 'total', type: 'formula', formula: 'phone' },
      { id: 5, name: 'number', type: 'autonumber' },
      { id: 6, name: 'go', type: 'button' },
      { id: 7, name: 'jobs', type: 'relationship', relationType: 'many-to-many' },
      { id: 8, name: 'owner', type: 'relationship', relationType: 'many-to-one' }
    )
    expect(entity?.fields.filter(holdsValues).map(({ name }) => name)).toEqual([
      'phone',
      'number',
      'owner',
    ])
  })
})
