/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CORE_EDIT_OPERATIONS, type EditOperationDefinition } from '@/domain/models/api/config'
import {
  argumentLevelsOf,
  emptyNeededKey,
  keyTakenNowhere,
  pageKindSaid,
  repairArguments,
} from './edit-operation-argument-repair-service'

const operation = (name: string): EditOperationDefinition => {
  const found = CORE_EDIT_OPERATIONS.find((candidate) => candidate.name === name)
  if (found === undefined) throw new Error(`no operation ${name}`)
  return found
}

const ADD_ENTITIES = operation('add_entities')
const ADD_FIELD = operation('add_field')
const SET_ACCESS = operation('set_access')
const ADD_AUTOMATION = operation('add_automation')

const DETAILS = [
  { name: 'Name', kind: 'text', required: true },
  { name: 'Hourly rate', kind: 'money' },
]

describe('argumentLevelsOf', () => {
  test('add_entities nests three levels, each knowing which keys may be left out', () => {
    const levels = argumentLevelsOf(ADD_ENTITIES)
    expect(levels.map((level) => level.what)).toEqual([
      'add_entities',
      'a kind of thing',
      'a detail',
    ])
    expect(levels[1]?.keys).toEqual(['name', 'fields'])
    expect(levels[1]?.optional).toEqual(['fields'])
    expect(levels[2]?.optional).toEqual(['required', 'choices', 'linksTo'])
  })

  test('every other operation is one level named after it', () => {
    const levels = argumentLevelsOf(ADD_FIELD)
    expect(levels).toHaveLength(1)
    expect(levels[0]?.what).toBe('add_field')
    expect(levels[0]?.optional).toEqual(['required', 'choices', 'linksTo'])
  })
})

describe('repairArguments: one kind of thing written flat', () => {
  const ROOMS = { entities: [{ name: 'Rooms', fields: DETAILS }] }

  test('the name beside its details', () => {
    expect(repairArguments(ADD_ENTITIES, { name: 'Rooms', fields: DETAILS })).toEqual(ROOMS)
  })

  test('the name beside a list of its details', () => {
    expect(repairArguments(ADD_ENTITIES, { name: 'Rooms', entities: DETAILS })).toEqual(ROOMS)
  })

  test('the name beside a list holding only it, unnamed or named the same in another number', () => {
    for (const inner of [{ fields: DETAILS }, { name: 'Room', fields: DETAILS }]) {
      expect(repairArguments(ADD_ENTITIES, { name: 'Rooms', entities: [inner] })).toEqual(ROOMS)
    }
  })

  test('a name beside two kinds of thing, or beside one with another name, is left as sent', () => {
    const two = {
      name: 'Rooms',
      entities: [
        { name: 'Room', fields: DETAILS },
        { name: 'Rate', fields: DETAILS },
      ],
    }
    const other = { name: 'Rooms', entities: [{ name: 'Engineers', fields: DETAILS }] }
    expect(repairArguments(ADD_ENTITIES, two)).toEqual(two)
    expect(repairArguments(ADD_ENTITIES, other)).toEqual(other)
  })

  test('a name beside both details and entities is left as sent', () => {
    const both = { name: 'Rooms', fields: DETAILS, entities: DETAILS }
    expect(repairArguments(ADD_ENTITIES, both)).toEqual(both)
  })

  test('no other operation is read flat', () => {
    const args = { entity: 'Bookings', name: 'Notes', kind: 'long-text' }
    expect(repairArguments(ADD_FIELD, args)).toEqual(args)
  })
})

describe('repairArguments: an empty value is no value', () => {
  test('passes over an empty optional key and an empty key taken nowhere, at every level', () => {
    expect(
      repairArguments(ADD_ENTITIES, {
        entities: [
          {
            name: 'Engineers',
            description: '',
            fields: [{ name: 'Name', kind: 'text', required: null, choices: ' ' }],
          },
        ],
      })
    ).toEqual({ entities: [{ name: 'Engineers', fields: [{ name: 'Name', kind: 'text' }] }] })
  })

  test('keeps an empty needed key, for the refusal to name it', () => {
    expect(repairArguments(ADD_FIELD, { entity: 'Bookings', name: '  ', kind: 'text' })).toEqual({
      entity: 'Bookings',
      name: '  ',
      kind: 'text',
    })
  })

  test('keeps a non-empty key taken nowhere: it may carry the intent', () => {
    const args = { entities: [{ name: 'Mics', description: 'lent per session' }] }
    expect(repairArguments(ADD_ENTITIES, args)).toEqual(args)
  })

  test('leaves what is not an object as it was sent', () => {
    expect(repairArguments(ADD_FIELD, 'Notes')).toBe('Notes')
  })
})

describe('emptyNeededKey', () => {
  test('names the needed key sent empty and what needs it', () => {
    expect(emptyNeededKey(ADD_FIELD, { entity: 'Bookings', name: ' ', kind: 'text' })).toBe(
      '"name" was sent empty, and add_field needs it. Nothing was changed.'
    )
    expect(emptyNeededKey(ADD_ENTITIES, { entities: [{ name: null }] })).toBe(
      '"name" was sent empty, and a kind of thing needs it. Nothing was changed.'
    )
  })

  test('says nothing when no value is empty', () => {
    expect(emptyNeededKey(ADD_FIELD, { entity: 'Bookings', name: 'Notes', kind: 'text' })).toBe(
      undefined
    )
  })
})

describe('keyTakenNowhere', () => {
  test('names the key and what the level it was sent at takes', () => {
    expect(
      keyTakenNowhere(ADD_ENTITIES, { entities: [{ name: 'Mics', description: 'lent' }] })
    ).toBe('"description" is not something a kind of thing takes: name, fields.')
    expect(keyTakenNowhere(ADD_FIELD, { entity: 'Bookings', colour: 'red' })).toBe(
      '"colour" is not something add_field takes: entity, name, kind, required, choices, linksTo.'
    )
  })

  test('says nothing when every key is taken where it was sent', () => {
    expect(keyTakenNowhere(ADD_ENTITIES, { entities: [{ name: 'Mics' }] })).toBe(undefined)
  })
})

describe('a list or a group sent as JSON text', () => {
  test('is read as what it holds, for an argument that takes one', () => {
    const entities = [{ name: 'Suppliers', fields: [{ name: 'Name', kind: 'text' }] }]
    expect(repairArguments(ADD_ENTITIES, { entities: JSON.stringify(entities) })).toEqual({
      entities,
    })
  })

  test('is kept as text for an argument that takes text, and when it is not JSON', () => {
    expect(
      repairArguments(ADD_FIELD, { entity: '["Clients"]', name: 'Phone', kind: 'phone' })
    ).toEqual({ entity: '["Clients"]', name: 'Phone', kind: 'phone' })
    expect(repairArguments(ADD_ENTITIES, { entities: '[{"name": "Suppliers"' })).toEqual({
      entities: '[{"name": "Suppliers"',
    })
  })
})

describe('repairArguments: a shape with one reading', () => {
  const REMOVE = operation('remove')

  test('kinds of thing keyed by name are the list of them', () => {
    expect(
      repairArguments(ADD_ENTITIES, { entities: { Suppliers: { fields: DETAILS }, Rooms: {} } })
    ).toEqual({
      entities: [{ fields: DETAILS, name: 'Suppliers' }, { name: 'Rooms' }],
    })
  })

  test('a keyed kind naming another kind inside, or no group, is left as sent', () => {
    const named = { entities: { Suppliers: { name: 'Rooms' } } }
    expect(repairArguments(ADD_ENTITIES, named)).toEqual(named)
    const listed = { entities: { Suppliers: DETAILS } }
    expect(repairArguments(ADD_ENTITIES, listed)).toEqual(listed)
  })

  test('a detail named as a group with its kind of thing is that detail in it', () => {
    expect(repairArguments(REMOVE, { thing: { entity: 'Invoices', field: 'Status' } })).toEqual({
      thing: 'Status',
      in: 'Invoices',
    })
  })

  test('a detail group beside "in", or holding more, is left as sent', () => {
    const beside = { thing: { entity: 'Invoices', field: 'Status' }, in: 'Clients' }
    expect(repairArguments(REMOVE, beside)).toEqual(beside)
    const more = { thing: { entity: 'Invoices', field: 'Status', page: '/invoices' } }
    expect(repairArguments(REMOVE, more)).toEqual(more)
  })
})

describe('repairArguments: the shapes small models send', () => {
  test('a name sent as a group holding it is that name', () => {
    expect(
      repairArguments(ADD_FIELD, { entity: { name: 'Clients' }, name: 'Phone', kind: 'phone' })
    ).toEqual({
      entity: 'Clients',
      name: 'Phone',
      kind: 'phone',
    })
  })

  test('a change of a detail sent as a group is that detail in its kind of thing', () => {
    expect(
      repairArguments(operation('change'), {
        thing: { entity: 'Clients', field: 'Email' },
        setting: 'unique',
        value: true,
      })
    ).toEqual({ thing: 'Email', in: 'Clients', setting: 'unique', value: true })
  })

  test('a word saying which part is meant is passed over, never a kind of detail', () => {
    expect(
      repairArguments(operation('remove'), {
        thing: { kind: 'detail', entity: 'Invoices', name: 'Status' },
      })
    ).toEqual({ thing: 'Status', in: 'Invoices' })
    expect(repairArguments(operation('where_is'), { thing: 'Email', kind: 'field' })).toEqual({
      query: 'Email',
    })
  })

  test('a kind of thing named alone is kept as a group for the removal to tell', () => {
    expect(
      repairArguments(operation('remove'), { thing: { kind: 'entity', name: 'Clients' } })
    ).toEqual({
      thing: { entity: 'Clients' },
    })
  })

  test('the access words in French and the American spelling of colour', () => {
    expect(
      repairArguments(operation('set_access'), {
        entity: 'Invoices',
        can: 'voir',
        who: 'signed-in',
      })
    ).toEqual({ entity: 'Invoices', can: 'see', who: 'signed-in' })
    expect(
      repairArguments(operation('change'), { thing: 'app', setting: 'color', value: 'green' })
    ).toEqual({
      thing: 'app',
      setting: 'colour',
      value: 'green',
    })
  })
})

describe("repairArguments: the operations' own words", () => {
  test('reads view, read and a list of one as see, and the other access words as their own', () => {
    const access = { entity: 'Deals', who: 'signed-in' }
    for (const [can, meant] of [
      ['view', 'see'],
      ['read', 'see'],
      ['["view"]', 'see'],
      ['create', 'add'],
      ['update', 'change'],
      ['remove', 'delete'],
    ] as const)
      expect(repairArguments(SET_ACCESS, { ...access, can }), can).toEqual({
        ...access,
        can: meant,
      })
    const two = { ...access, can: ['see', 'add'] }
    expect(repairArguments(SET_ACCESS, two)).toEqual(two)
  })

  test('reads new and create as added, change and update as changed', () => {
    const automation = { name: 'Hello', entity: 'Clients', do: 'email' }
    for (const [when, meant] of [
      ['new', 'added'],
      ['create', 'added'],
      ['change', 'changed'],
      ['update', 'changed'],
      ['schedule', 'schedule'],
    ] as const)
      expect(repairArguments(ADD_AUTOMATION, { ...automation, when }), when).toEqual({
        ...automation,
        when: meant,
      })
  })
})

describe('pageKindSaid', () => {
  test('reads the kinds of page in English and in French, never « tableau »', () => {
    expect(['list', 'liste', 'Calendrier', 'formulaire', 'board'].map(pageKindSaid)).toEqual([
      'list',
      'list',
      'calendar',
      'form',
      'board',
    ])
    expect(pageKindSaid('tableau')).toBeUndefined()
    expect(pageKindSaid('constructor')).toBeUndefined()
  })

  test("reads a French kind sent as add_page's pattern as the operation's own word", () => {
    const addPage = operation('add_page')
    expect(repairArguments(addPage, { entity: 'Tâches', pattern: 'calendrier' })).toEqual({
      entity: 'Tâches',
      pattern: 'calendar',
    })
  })
})
