/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  collidingFieldsOf,
  decideUniqueCollisionAnswer,
  distinctUniqueFieldSetsOf,
  probesAcrossOrganizations,
  requestRepeatsUniqueValue,
  uniqueCollisionNeedsHolders,
  uniqueInvolvedFieldsOf,
  uniqueProbesOf,
  writtenOverStored,
} from './unique-collision-visibility-service'

const TABLE = {
  fields: [
    { name: 'email', unique: true },
    { name: 'full_name' },
    { name: 'slug' },
    { name: 'tenant' },
    { name: 'code' },
  ],
  unique: [{ fields: ['slug'] }, { fields: ['tenant', 'slug'] }, { fields: ['code'] }],
}

const readsAll = () => true
const base = {
  callerReadsEverything: false,
  tableReadable: true,
  probes: [{ fields: ['email'], tuples: [['dana@studio.example']] }],
  fieldReadable: readsAll,
  requestRepeats: false,
}

describe('unique field sets', () => {
  test('a field, a top-level entry and a unique index each hold a set unique, each set once', () => {
    expect(
      distinctUniqueFieldSetsOf({ ...TABLE, unique: [...TABLE.unique, { fields: ['slug'] }] })
    ).toEqual([['email'], ['slug'], ['tenant', 'slug'], ['code']])
  })

  test('a composite entry adds its fields to the involved ones only', () => {
    expect(uniqueInvolvedFieldsOf(TABLE)).toEqual(['email', 'slug', 'tenant', 'code'])
  })
})

describe('uniqueProbesOf', () => {
  test('collects each written scalar once and leaves out unwritten columns', () => {
    expect(
      uniqueProbesOf(
        [['email'], ['code']],
        [{ email: 'a@x.example' }, { email: 'a@x.example' }, { email: 'b@x.example', code: null }]
      )
    ).toEqual([{ fields: ['email'], tuples: [['a@x.example'], ['b@x.example']] }])
  })

  test('a rule spanning several fields probes the tuple of a record writing all of them', () => {
    expect(
      uniqueProbesOf(
        [['room', 'slot']],
        [{ room: 'Orion', slot: '10:00' }, { room: 'Orion' }, { room: 'Orion', slot: '10:00' }]
      )
    ).toEqual([{ fields: ['room', 'slot'], tuples: [['Orion', '10:00']] }])
  })
})

describe('writtenOverStored', () => {
  const sets = [['email'], ['room', 'slot']]

  test('completes a rule the write names a field of with the stored values it leaves out', () => {
    expect(
      writtenOverStored(sets, { slot: '11:00' }, { email: 'a@x', room: 'Orion', slot: '15:00' })
    ).toEqual({ room: 'Orion', slot: '11:00' })
  })

  test('leaves a write naming no field of a rule, and one with no stored record, as written', () => {
    expect(writtenOverStored(sets, { topic: 'x' }, { email: 'a@x', room: 'Orion' })).toEqual({
      topic: 'x',
    })
    expect(writtenOverStored(sets, { slot: '11:00' }, undefined)).toEqual({ slot: '11:00' })
  })
})

describe('requestRepeatsUniqueValue', () => {
  test('true when two records write one value', () => {
    expect(requestRepeatsUniqueValue([['email']], [{ email: 'a' }, { email: 'a' }])).toBe(true)
  })

  test('false for distinct values and for missing ones', () => {
    expect(requestRepeatsUniqueValue([['email']], [{ email: 'a' }, { email: 'b' }, {}, {}])).toBe(
      false
    )
  })

  test('a rule spanning several fields repeats only on the whole tuple', () => {
    const sets = [['room', 'slot']]
    expect(
      requestRepeatsUniqueValue(sets, [
        { room: 'A', slot: '1' },
        { room: 'A', slot: '2' },
      ])
    ).toBe(false)
    expect(
      requestRepeatsUniqueValue(sets, [
        { room: 'A', slot: '1' },
        { room: 'A', slot: '1' },
      ])
    ).toBe(true)
  })
})

describe('collidingFieldsOf', () => {
  test('names the probed fields whose value the record holds, numbers read as text', () => {
    expect(
      collidingFieldsOf({ email: 'dana@studio.example', code: 42 }, [
        { fields: ['email'], tuples: [['dana@studio.example']] },
        { fields: ['code'], tuples: [['42']] },
        { fields: ['slug'], tuples: [['x']] },
      ])
    ).toEqual(['email', 'code'])
  })

  test('a record sharing only some fields of a rule holds nothing', () => {
    const probes = [{ fields: ['room', 'slot'], tuples: [['Orion', '10:00']] }]
    expect(collidingFieldsOf({ room: 'Orion', slot: '11:00' }, probes)).toEqual([])
    expect(collidingFieldsOf({ room: 'Orion', slot: '10:00' }, probes)).toEqual(['room', 'slot'])
  })
})

describe('uniqueCollisionNeedsHolders', () => {
  test('no lookup when every record and every involved field is readable', () => {
    expect(
      uniqueCollisionNeedsHolders({
        rowScoped: false,
        involvedFields: ['email'],
        fieldReadable: readsAll,
      })
    ).toBe(false)
  })

  test('a row-level read rule needs the holders', () => {
    expect(
      uniqueCollisionNeedsHolders({ rowScoped: true, involvedFields: [], fieldReadable: readsAll })
    ).toBe(true)
  })

  test('an unreadable involved field needs the holders', () => {
    expect(
      uniqueCollisionNeedsHolders({
        rowScoped: false,
        involvedFields: ['badge_number'],
        fieldReadable: () => false,
      })
    ).toBe(true)
  })
})

describe('decideUniqueCollisionAnswer', () => {
  test('a caller who reads everything keeps the conflict, whatever the holders', () => {
    expect(
      decideUniqueCollisionAnswer({
        ...base,
        callerReadsEverything: true,
        tableReadable: false,
        holders: [{ rowReadable: false, fields: ['email'] }],
      })
    ).toBe('conflict')
  })

  test('a caller who may not read the table is answered out of reach', () => {
    expect(decideUniqueCollisionAnswer({ ...base, tableReadable: false, holders: undefined })).toBe(
      'out-of-reach'
    )
  })

  test('no lookup needed: the conflict stands', () => {
    expect(decideUniqueCollisionAnswer({ ...base, holders: undefined })).toBe('conflict')
  })

  test('every holder readable, on a readable field: conflict', () => {
    expect(
      decideUniqueCollisionAnswer({ ...base, holders: [{ rowReadable: true, fields: ['email'] }] })
    ).toBe('conflict')
  })

  test('one holder out of the row-level rule masks the whole answer', () => {
    expect(
      decideUniqueCollisionAnswer({
        ...base,
        holders: [
          { rowReadable: true, fields: ['email'] },
          { rowReadable: false, fields: ['email'] },
        ],
      })
    ).toBe('out-of-reach')
  })

  test('a readable record whose colliding field is not readable masks the answer', () => {
    expect(
      decideUniqueCollisionAnswer({
        ...base,
        fieldReadable: (field) => field !== 'email',
        holders: [{ rowReadable: true, fields: ['email'] }],
      })
    ).toBe('out-of-reach')
  })

  test('no holder found fails closed', () => {
    expect(decideUniqueCollisionAnswer({ ...base, holders: [] })).toBe('out-of-reach')
  })

  test('no submitted unique value fails closed', () => {
    expect(decideUniqueCollisionAnswer({ ...base, probes: [], holders: [] })).toBe('out-of-reach')
  })

  test('no holder found but the request repeats its own value: conflict', () => {
    expect(decideUniqueCollisionAnswer({ ...base, holders: [], requestRepeats: true })).toBe(
      'conflict'
    )
  })
})

const probe = (field: string) => ({ fields: [field], tuples: [['harbour.example']] })

describe('a rule holding over every organisation', () => {
  const domains = {
    fields: [{ name: 'hostname' }, { name: 'label', unique: true }],
    unique: [{ fields: ['hostname'], across: 'all-organizations' }],
  }

  test('is told apart from the ones holding inside each', () => {
    expect(probesAcrossOrganizations(domains, [probe('hostname')])).toBe(true)
    expect(probesAcrossOrganizations(domains, [probe('label')])).toBe(false)
    expect(probesAcrossOrganizations(TABLE, [probe('slug')])).toBe(false)
  })

  test('answers the conflict when the holder is not one she could look up', () => {
    expect(decideUniqueCollisionAnswer({ ...base, holders: [], heldElsewhere: true })).toBe(
      'conflict'
    )
    expect(
      decideUniqueCollisionAnswer({
        ...base,
        holders: [{ rowReadable: false, fields: ['email'] }],
        heldElsewhere: true,
      })
    ).toBe('out-of-reach')
  })
})
