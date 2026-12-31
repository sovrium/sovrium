/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  exampleKeepingCall,
  spacedJson,
  wouldRepeatRefusal,
} from './edit-operation-example-call-service'
import type { ArgumentLevel } from './edit-operation-argument-repair-service'

const level = (via: string | undefined, keys: readonly string[]): ArgumentLevel => ({
  via,
  keys,
  optional: [],
  where: 'here',
  what: 'this',
})

const KINDS = ['text', 'date', 'money']
const wordsOf = (key: string) => (key === 'kind' ? KINDS : undefined)

/** A whole call: every key `needed` is a word or a list, never an object. */
const whole =
  (needed: readonly string[]) =>
  (candidate: Readonly<Record<string, unknown>>): boolean =>
    needed.every((key) => typeof candidate[key] === 'string' || Array.isArray(candidate[key])) &&
    Object.values(candidate).every((value) => typeof value !== 'object' || Array.isArray(value))

const ADD_FIELD = {
  levels: [level(undefined, ['entity', 'name', 'kind'])],
  example: '{"entity": "Deals", "name": "Due on", "kind": "date"}',
  fresh: ['name', 'kind'],
  wordsOf,
  fits: whole(['entity', 'name', 'kind']),
}

const CHANGE = {
  levels: [level(undefined, ['thing', 'in', 'setting', 'value'])],
  example: '{"thing": "Name", "in": "Customers", "setting": "required", "value": true}',
  fresh: [],
  wordsOf: (key: string) => (key === 'setting' ? ['required', 'unique'] : undefined),
  fits: whole(['thing', 'setting']),
}

const ADD_ENTITIES = {
  levels: [
    level(undefined, ['entities']),
    level('entities', ['name', 'fields']),
    level('fields', ['name', 'kind']),
  ],
  example:
    '{"entities": [{"name": "Rooms", "fields": [{"name": "Hourly rate", "kind": "money"}]}]}',
  fresh: ['entities'],
  wordsOf,
  fits: whole(['entities']),
}

describe('spacedJson', () => {
  test('writes JSON as the examples are written', () => {
    expect(spacedJson({ a: [1, 'b'], c: { d: true } })).toBe('{"a": [1, "b"], "c": {"d": true}}')
  })
})

describe('exampleKeepingCall', () => {
  test('keeps what the call sent, past a key the operation does not take', () => {
    expect(
      exampleKeepingCall(ADD_FIELD, {
        entity: 'Invoices',
        name: 'Relance',
        kind: 'date',
        colour: 'red',
      })
    ).toBe('{"entity": "Invoices", "name": "Relance", "kind": "date"}')
  })

  test('keeps nested kinds and details, past a key their level does not take', () => {
    expect(
      exampleKeepingCall(ADD_ENTITIES, {
        entities: [
          { name: 'Projects', fields: [{ name: 'Status', kind: 'text', default: 'To do' }] },
        ],
      })
    ).toBe('{"entities": [{"name": "Projects", "fields": [{"name": "Status", "kind": "text"}]}]}')
  })

  test('fills a new thing from the example only when a whole call needs it', () => {
    expect(exampleKeepingCall(ADD_FIELD, { entity: 'Invoices', colour: 'red' })).toBe(
      '{"entity": "Invoices", "name": "Due on", "kind": "date"}'
    )
    expect(
      exampleKeepingCall({ ...ADD_FIELD, fresh: [] }, { name: 'Relance', colour: 'red' })
    ).toBe('{"entity": "Deals", "name": "Relance", "kind": "date"}')
  })

  test('leaves out a word outside its closed list', () => {
    expect(exampleKeepingCall(ADD_FIELD, { entity: 'Invoices', kind: 'datte' })).toBe(
      '{"entity": "Invoices", "name": "Due on", "kind": "date"}'
    )
  })

  test('takes names from an object sent where a name goes, never its structure', () => {
    expect(
      exampleKeepingCall(CHANGE, { thing: { name: 'Email', in: 'Customers' }, setting: 'unique' })
    ).toBe('{"thing": "Email", "in": "Customers", "setting": "unique", "value": true}')
  })

  test('gives a value back to the example when the call still does not fit', () => {
    expect(
      exampleKeepingCall(
        { ...CHANGE, fits: whole(['thing', 'setting', 'in']) },
        {
          thing: { kind: 'detail' },
          setting: 'unique',
        }
      )
    ).toBe('{"thing": "Name", "in": "Customers", "setting": "unique", "value": true}')
  })

  test.each([
    ['every Monday', 'every monday at 9:00'],
    ['whenever it rains', 'every weekday at 9:00'],
    ['0 9 * * 1', '0 9 * * 1'],
  ])('shows the schedule %j as %j, one the operation takes', (said, shown) => {
    const automation = {
      levels: [level(undefined, ['name', 'schedule'])],
      example: '{"name": "Welcome"}',
      fresh: [],
      wordsOf,
      fits: whole(['name']),
    }
    expect(exampleKeepingCall(automation, { name: 'Late', schedule: said })).toBe(
      `{"name": "Late", "schedule": "${shown}"}`
    )
  })

  test('shows the schedule `change` sets the same way', () => {
    const change = { ...CHANGE, wordsOf: () => undefined }
    expect(
      exampleKeepingCall(change, { thing: 'Late', setting: 'schedule', value: 'every Monday' })
    ).toContain('"value": "every monday at 9:00"')
  })

  test('answers nothing when no candidate is a whole call', () => {
    expect(exampleKeepingCall({ ...ADD_FIELD, fits: () => false }, { entity: 'Invoices' })).toBe(
      undefined
    )
  })

  test('answers nothing for a call that sent nothing the operation takes', () => {
    expect(exampleKeepingCall(ADD_FIELD, {})).toBeUndefined()
    expect(exampleKeepingCall(ADD_FIELD, { colour: 'red' })).toBeUndefined()
    expect(exampleKeepingCall(ADD_FIELD, 'text')).toBeUndefined()
  })
})

describe('wouldRepeatRefusal', () => {
  test('is a call refused for a value, never one of another shape', () => {
    const fits = whole(['entity', 'name'])
    expect(wouldRepeatRefusal({ entity: 'Tasks', name: 'the day after the fair' }, fits)).toBe(true)
    expect(wouldRepeatRefusal({ entity: 'Tasks' }, fits)).toBe(false)
    expect(wouldRepeatRefusal(undefined, fits)).toBe(false)
  })

  test('is never one of an operation that takes an empty call, which may still lack something', () => {
    expect(wouldRepeatRefusal({}, () => true)).toBe(false)
    expect(wouldRepeatRefusal({ term: 'Customer' }, () => true)).toBe(false)
  })

  test('is not one whose schedule can be read better', () => {
    expect(wouldRepeatRefusal({ schedule: 'every Monday' }, whole(['schedule']))).toBe(false)
    expect(wouldRepeatRefusal({ schedule: '0 9 * * 1' }, whole(['schedule']))).toBe(true)
  })
})

describe('exampleKeepingCall: no long value echoed', () => {
  test("never echoes a long value: the operation's own example answers instead", () => {
    const long = 'Votre commande est bien arrivée, merci de votre confiance. '.repeat(2)
    expect(exampleKeepingCall(ADD_FIELD, { entity: long, colour: 'red' })).toBeUndefined()
    expect(exampleKeepingCall(ADD_FIELD, { entity: 'Invoices', name: long, kind: 'date' })).toBe(
      '{"entity": "Invoices", "name": "Due on", "kind": "date"}'
    )
  })

  test('shows no example past its size, so the reason beside it always fits', () => {
    const wide = {
      ...ADD_FIELD,
      example: `{"entity": "Deals", "name": "${'Due '.repeat(60)}", "kind": "date"}`,
    }
    expect(exampleKeepingCall(wide, { entity: 'Invoices' })).toBeUndefined()
  })
})
