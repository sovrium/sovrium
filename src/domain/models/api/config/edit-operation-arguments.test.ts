/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  ADD_ENTITIES_MAX,
  AddAutomationArgumentsSchema,
  AddEntitiesArgumentsSchema,
  AddSummaryArgumentsSchema,
  AddFieldArgumentsSchema,
  AddPageArgumentsSchema,
  ChangeArgumentsSchema,
  RemoveArgumentsSchema,
  RenameLabelArgumentsSchema,
  SetAccessArgumentsSchema,
  SetBrandArgumentsSchema,
  WhereIsArgumentsSchema,
} from './edit-operation-arguments'

const strict = { onExcessProperty: 'error' } as const

describe('AddEntitiesArgumentsSchema', () => {
  const decode = Schema.decodeUnknownSync(AddEntitiesArgumentsSchema, strict)

  test('decodes two linked kinds of thing in one call', () => {
    const decoded = decode({
      entities: [
        { name: 'Clients', fields: [{ name: 'Company', kind: 'text', required: true }] },
        {
          name: 'Invoices',
          fields: [
            { name: 'Amount', kind: 'money' },
            { name: 'Client', kind: 'link', linksTo: 'Clients' },
          ],
        },
      ],
    })
    expect(decoded.entities.map((entity) => entity.name)).toEqual(['Clients', 'Invoices'])
  })

  test('refuses an empty call and one over the bound', () => {
    expect(() => decode({ entities: [] })).toThrow()
    const many = Array.from({ length: ADD_ENTITIES_MAX + 1 }, (_, i) => ({ name: `Kind ${i}` }))
    expect(() => decode({ entities: many })).toThrow()
  })

  test('asks for no id and no stored name: either is refused', () => {
    expect(() => decode({ entities: [{ name: 'Clients', id: 4 }] })).toThrow()
    expect(() => decode({ entities: [{ name: 'Clients', tableName: 'clients' }] })).toThrow()
  })
})

describe('AddFieldArgumentsSchema', () => {
  const decode = Schema.decodeUnknownSync(AddFieldArgumentsSchema, strict)

  test('is the field spec plus the kind of thing it goes on', () => {
    expect(decode({ entity: 'Invoices', name: 'Due date', kind: 'date' })).toEqual({
      entity: 'Invoices',
      name: 'Due date',
      kind: 'date',
    })
  })

  test('refuses a configuration field type in place of a kind', () => {
    expect(() => decode({ entity: 'Invoices', name: 'Due date', kind: 'datetime' })).toThrow()
  })
})

describe('SetAccessArgumentsSchema', () => {
  const decode = Schema.decodeUnknownSync(SetAccessArgumentsSchema, strict)

  test('decodes "only admins can see salaries"', () => {
    const decoded = decode({
      entity: 'Employees',
      field: 'Salary',
      can: 'see',
      who: 'roles',
      roles: ['admin'],
    })
    expect(decoded.roles).toEqual(['admin'])
  })

  test('refuses the configuration words for who', () => {
    expect(() => decode({ entity: 'Invoices', can: 'see', who: 'authenticated' })).toThrow()
  })
})

describe('AddPageArgumentsSchema', () => {
  const decode = Schema.decodeUnknownSync(AddPageArgumentsSchema, strict)

  test('decodes a public form', () => {
    expect(decode({ pattern: 'form', entity: 'Enquiries', who: 'anyone' }).who).toBe('anyone')
  })

  test('a page is for anyone or the signed-in team, never a role list', () => {
    expect(() => decode({ pattern: 'list', entity: 'Invoices', who: 'roles' })).toThrow()
  })
})

describe('RenameLabelArgumentsSchema and WhereIsArgumentsSchema', () => {
  test('decode their business words', () => {
    expect(
      Schema.decodeSync(
        RenameLabelArgumentsSchema,
        strict
      )({
        from: 'Status',
        to: 'Stage',
        in: 'Projects',
      }).in
    ).toBe('Projects')
    expect(Schema.decodeSync(WhereIsArgumentsSchema, strict)({ query: 'due date' })).toEqual({
      query: 'due date',
    })
  })

  test('where_is refuses an empty question', () => {
    expect(() => Schema.decodeSync(WhereIsArgumentsSchema, strict)({ query: '' })).toThrow()
  })
})

describe('SetBrandArgumentsSchema', () => {
  const decode = Schema.decodeUnknownSync(SetBrandArgumentsSchema, strict)

  test('decodes a name with an accent, an ampersand and a capital', () => {
    expect(decode({ name: 'Atelier Lune & Fils' })).toEqual({ name: 'Atelier Lune & Fils' })
    expect(decode({ name: "Café d'Anna" }).name).toBe("Café d'Anna")
  })

  test('refuses a blank name, a name on two lines and one over 100 characters', () => {
    expect(() => decode({ name: '' })).toThrow()
    expect(() => decode({ name: '   ' })).toThrow()
    expect(() => decode({ name: 'Atelier\nLune' })).toThrow()
    expect(() => decode({ name: 'A'.repeat(101) })).toThrow()
  })

  test('takes no identifier and no logo yet', () => {
    expect(() => decode({ name: 'Atelier Lune', appName: 'atelier' })).toThrow()
    expect(() => decode({ name: 'Atelier Lune', logo: '/logo.svg' })).toThrow()
  })
})

describe('AddAutomationArgumentsSchema', () => {
  const decode = Schema.decodeUnknownSync(AddAutomationArgumentsSchema, strict)

  test('decodes a scheduled reminder to the records the conditions select', () => {
    const decoded = decode({
      name: 'Remind late payers',
      entity: 'Invoices',
      when: 'schedule',
      schedule: 'every weekday at 9:00',
      if: [
        { detail: 'Status', is: 'equal-to', value: 'Sent' },
        { detail: 'Due date', is: 'before', value: 'today' },
      ],
      do: 'email',
      to: 'Client email',
      subject: 'Invoice {Reference} is overdue',
      message: 'It was due on {Due date}.',
    })
    expect(decoded.if?.map((condition) => condition.is)).toEqual(['equal-to', 'before'])
  })

  test('decodes a detail set on the record that changed', () => {
    expect(
      decode({
        name: 'Stamp the completion date',
        entity: 'Tasks',
        when: 'changed',
        if: [{ detail: 'Status', is: 'equal-to', value: 'Done' }],
        do: 'set',
        set: { detail: 'Completed on', value: 'today' },
      }).set
    ).toEqual({ detail: 'Completed on', value: 'today' })
  })

  test('refuses a trigger, an action or a test outside the closed words', () => {
    const base = { name: 'Tell me', entity: 'Orders', when: 'added', do: 'email' }
    expect(() => decode({ ...base, when: 'webhook' })).toThrow()
    expect(() => decode({ ...base, do: 'slack' })).toThrow()
    expect(() => decode({ ...base, if: [{ detail: 'Amount', is: 'greater-than' }] })).toThrow()
  })

  test('takes no configuration words and at most three conditions', () => {
    const base = { name: 'Tell me', entity: 'Orders', when: 'added', do: 'email' }
    expect(() => decode({ ...base, trigger: { type: 'record' } })).toThrow()
    const four = Array.from({ length: 4 }, () => ({ detail: 'Status', is: 'filled' }))
    expect(() => decode({ ...base, if: four })).toThrow()
  })
})

describe('AddSummaryArgumentsSchema', () => {
  const decode = Schema.decodeUnknownSync(AddSummaryArgumentsSchema, strict)

  test('decodes a count of the records that meet a condition', () => {
    expect(
      decode({
        entity: 'Deals',
        show: 'count',
        if: [{ detail: 'Stage', is: 'equal-to', value: 'Open' }],
      }).show
    ).toBe('count')
  })

  test('decodes a total per month on a page the app has', () => {
    const decoded = decode({
      entity: 'Orders',
      show: 'total',
      of: 'Amount',
      by: 'Ordered on',
      page: 'Sales',
    })
    expect([decoded.of, decoded.by, decoded.page]).toEqual(['Amount', 'Ordered on', 'Sales'])
  })

  test('refuses a figure outside the closed words and a component given by name', () => {
    expect(() => decode({ entity: 'Deals', show: 'median' })).toThrow()
    expect(() => decode({ entity: 'Deals', show: 'count', type: 'kpi' })).toThrow()
  })
})

describe('ChangeArgumentsSchema', () => {
  const decode = Schema.decodeUnknownSync(ChangeArgumentsSchema, strict)

  test('decodes one setting of a detail, of a page and of the app', () => {
    expect(decode({ thing: 'Email', in: 'Customers', setting: 'unique', value: true })).toEqual({
      thing: 'Email',
      in: 'Customers',
      setting: 'unique',
      value: true,
    })
    expect(
      decode({ thing: 'Invoices', setting: 'details', value: ['Reference', 'Due date'] }).value
    ).toEqual(['Reference', 'Due date'])
    expect(decode({ thing: 'app', setting: 'colour', value: '#1f6f50' }).setting).toBe('colour')
  })

  test('refuses a setting outside the closed words and a configuration key', () => {
    expect(() => decode({ thing: 'Email', setting: 'mandatory', value: true })).toThrow()
    expect(() =>
      decode({ thing: 'Email', setting: 'unique', value: true, field: 'email' })
    ).toThrow()
  })

  test('refuses an empty list as a value', () => {
    expect(() => decode({ thing: 'Status', setting: 'choices', value: [] })).toThrow()
  })
})

describe('RemoveArgumentsSchema', () => {
  const decode = Schema.decodeUnknownSync(RemoveArgumentsSchema, strict)

  test('decodes a part named as the person says it, or a page by its address', () => {
    expect(decode({ thing: 'Purchase order', in: 'Invoices' }).in).toBe('Invoices')
    expect(decode({ thing: '/invoices' }).thing).toBe('/invoices')
  })

  test('refuses a call that names nothing', () => {
    expect(() => decode({})).toThrow()
    expect(() => decode({ thing: '' })).toThrow()
  })
})
