/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FilterBarTypeLiteral, FilterFieldKindSchema, filterBarFields } from './filter-bar'

const decode = Schema.decodeUnknownSync(Schema.Struct(filterBarFields))

/** The smallest legal bar: a channel and one field. */
const minimal = {
  publishes: { bindTo: 'invoices-filter' },
  fields: [{ name: 'status' }],
}

describe('FilterBarTypeLiteral', () => {
  test('decodes "filter-bar"', () => {
    // `decodeSync`, not `decodeUnknownSync`: the literal is already assignable
    // to the Encoded type, so the unknown door would discard the compile-time
    // check for nothing.
    expect(Schema.decodeSync(FilterBarTypeLiteral)('filter-bar')).toBe('filter-bar')
  })

  test('refuses a neighbouring name', () => {
    expect(() => Schema.decodeUnknownSync(FilterBarTypeLiteral)('filter')).toThrow()
  })
})

describe('filterBarFields: publishes', () => {
  test('needs only a channel and one field', () => {
    expect(decode(minimal).publishes.bindTo).toBe('invoices-filter')
  })

  test('refuses a missing publishes', () => {
    // Required, and unlike an unread styling key this is not inert: a bar with
    // no channel is a control a reader will operate and watch do nothing. There
    // is no default to guess either — that is the mistake
    // `SharedFilterPublisher.param` documents one namespace over.
    expect(() => decode({ fields: [{ name: 'status' }] })).toThrow()
  })

  test('refuses an empty channel', () => {
    expect(() => decode({ ...minimal, publishes: { bindTo: '' } })).toThrow()
  })

  test('takes an opt-in address mirror', () => {
    expect(
      decode({ ...minimal, publishes: { bindTo: 'invoices-filter', url: true } }).publishes
    ).toEqual({
      bindTo: 'invoices-filter',
      url: true,
    })
  })
})

describe('filterBarFields: fields', () => {
  test('takes the fields from one table instead of writing them out', () => {
    // `fieldsFrom` mirrors a grid's `columnsFrom`. Exactly one of the two keys
    // is declared; that pairing is a load-time rule, not a schema one, because
    // the component union has no per-branch refinement.
    const decoded = decode({
      publishes: { bindTo: 'invoices-filter' },
      fieldsFrom: { table: 'invoices' },
    })
    expect(decoded.fieldsFrom).toEqual({ table: 'invoices' })
    expect(decoded.fields).toBeUndefined()
  })

  test('refuses a fieldsFrom naming no table', () => {
    expect(() =>
      decode({ publishes: { bindTo: 'invoices-filter' }, fieldsFrom: { table: '' } })
    ).toThrow()
    expect(() => decode({ publishes: { bindTo: 'invoices-filter' }, fieldsFrom: {} })).toThrow()
  })

  test('refuses an empty fields', () => {
    // A bar offering no field can only ever show the conditions it was born
    // with, which is a chip list and not a filter.
    expect(() => decode({ ...minimal, fields: [] })).toThrow()
  })

  test('refuses a field with no name, or an empty one', () => {
    expect(() => decode({ ...minimal, fields: [{ label: 'Status' }] })).toThrow()
    expect(() => decode({ ...minimal, fields: [{ name: '' }] })).toThrow()
    expect(() => decode({ ...minimal, fields: [{ name: 'status', label: '' }] })).toThrow()
  })

  test('decodes the four field kinds', () => {
    for (const kind of ['text', 'number', 'date', 'select'] as const) {
      expect(Schema.decodeSync(FilterFieldKindSchema)(kind)).toBe(kind)
      expect(decode({ ...minimal, fields: [{ name: 'x', kind }] }).fields?.[0]?.kind).toBe(kind)
    }
  })

  test('refuses a kind outside the four categories', () => {
    // Four rather than the forty-odd field types, because the only thing the bar
    // decides from it is which operators to offer and what control to draw.
    expect(() => decode({ ...minimal, fields: [{ name: 'x', kind: 'boolean' }] })).toThrow()
  })

  test('`options` is INERT under a non-`select` kind, not refused', () => {
    // The docstring says so explicitly: a number has no option list, so the key
    // simply goes unread. That is a render-time reading the schema deliberately
    // does not encode — the catalogue refuses only keys whose presence loses an
    // author's work, and nothing is lost here.
    expect(() =>
      decode({
        ...minimal,
        fields: [{ name: 'amount', kind: 'number', options: [{ value: 'paid' }] }],
      })
    ).not.toThrow()
  })

  test('carries the choices of a select field', () => {
    const decoded = decode({
      ...minimal,
      fields: [
        {
          name: 'status',
          kind: 'select',
          options: [{ value: 'paid', label: 'Paid' }, { value: 'due' }],
        },
      ],
    })
    expect(decoded.fields?.[0]?.options?.length).toBe(2)
    expect(decoded.fields?.[0]?.options?.[0]?.label).toBe('Paid')
  })

  test('carries a table binding as the choices of a select field', () => {
    const decoded = decode({
      ...minimal,
      fields: [
        {
          name: 'project',
          kind: 'select',
          optionsSource: {
            table: 'projects',
            displayField: 'name',
            sort: [{ field: 'name', direction: 'asc' }],
          },
        },
      ],
    })
    expect(decoded.fields?.[0]?.optionsSource).toEqual({
      table: 'projects',
      displayField: 'name',
      sort: [{ field: 'name', direction: 'asc' }],
    })
  })

  test('refuses a table binding with no displayField', () => {
    // The binding's own rule, inherited unchanged: guessing the label column
    // draws a picker of blank choices.
    expect(() =>
      decode({
        ...minimal,
        fields: [{ name: 'project', kind: 'select', optionsSource: { table: 'projects' } }],
      })
    ).toThrow()
  })

  test('does not refuse `options` beside `optionsSource` at decode', () => {
    // The two together are refused at boot, naming the field — a cross-key rule
    // this open struct cannot carry without re-keying the published schema.
    const decoded = decode({
      ...minimal,
      fields: [
        {
          name: 'project',
          kind: 'select',
          options: [{ value: '1', label: 'Atlas' }],
          optionsSource: { table: 'projects', displayField: 'name' },
        },
      ],
    })
    expect(decoded.fields?.[0]?.options?.length).toBe(1)
  })
})

describe('filterBarFields: conditions', () => {
  test('decodes each of the eight server operators', () => {
    // The SERVER's eight, not the grid's seventeen: an operator the endpoint
    // does not parse would publish a filter that validates and narrows nothing.
    for (const operator of ['eq', 'neq', 'contains', 'gt', 'lt', 'gte', 'lte', 'in'] as const) {
      const decoded = decode({
        ...minimal,
        conditions: [{ field: 'status', operator, value: 'paid' }],
      })
      expect(decoded.conditions?.[0]?.operator).toBe(operator)
    }
  })

  test('refuses an operator the endpoint cannot execute', () => {
    // `ends with` has no server form, so it is not offered.
    expect(() =>
      decode({ ...minimal, conditions: [{ field: 'status', operator: 'endsWith', value: 'p' }] })
    ).toThrow()
  })

  test('refuses a condition missing any of its three parts', () => {
    expect(() => decode({ ...minimal, conditions: [{ operator: 'eq', value: 'paid' }] })).toThrow()
    expect(() => decode({ ...minimal, conditions: [{ field: 'status', value: 'paid' }] })).toThrow()
    expect(() =>
      decode({ ...minimal, conditions: [{ field: 'status', operator: 'eq' }] })
    ).toThrow()
  })

  test('refuses an empty field name but accepts an EMPTY value', () => {
    // The value carries no length check: filtering a column against the empty
    // string is a real query, and the endpoint coerces it against the column's
    // own type anyway.
    expect(() =>
      decode({ ...minimal, conditions: [{ field: '', operator: 'eq', value: 'paid' }] })
    ).toThrow()
    const decoded = decode({
      ...minimal,
      conditions: [{ field: 'status', operator: 'eq', value: '' }],
    })
    expect(decoded.conditions?.[0]?.value).toBe('')
  })

  test('a condition naming a field the bar does not offer is not refused', () => {
    // `field` is documented as having to name one of the bar's own `fields`, but
    // that is a cross-key reading an open struct cannot encode. Pinned so the
    // gap between the prose and the check stays visible.
    expect(() =>
      decode({ ...minimal, conditions: [{ field: 'unlisted', operator: 'eq', value: 'x' }] })
    ).not.toThrow()
  })
})

describe('filterBarFields: combinator and allowAdd', () => {
  test('decodes both combinators', () => {
    expect(decode({ ...minimal, combinator: 'and' }).combinator).toBe('and')
    expect(decode({ ...minimal, combinator: 'or' }).combinator).toBe('or')
  })

  test('refuses a combinator outside the two', () => {
    expect(() => decode({ ...minimal, combinator: 'not' })).toThrow()
  })

  test('carries allowAdd', () => {
    expect(decode({ ...minimal, allowAdd: false }).allowAdd).toBe(false)
  })
})

describe('filterBarFields: the full round trip', () => {
  test('carries every key at once', () => {
    const decoded = decode({
      publishes: { bindTo: 'invoices-filter' },
      fields: [
        { name: 'status', label: 'Status', kind: 'select', options: [{ value: 'paid' }] },
        { name: 'amount', label: 'Amount', kind: 'number' },
      ],
      conditions: [{ field: 'status', operator: 'eq', value: 'paid' }],
      combinator: 'or',
      allowAdd: true,
      visibility: { when: 'authenticated' },
    })
    expect(decoded.publishes.bindTo).toBe('invoices-filter')
    expect(decoded.fields?.length).toBe(2)
    expect(decoded.conditions?.[0]?.operator).toBe('eq')
    expect(decoded.combinator).toBe('or')
  })
})

describe('filterBarFields: online', () => {
  test('decodes an online choice with its default labels, beside no field list', () => {
    const decoded = decode({ publishes: { bindTo: 'people' }, online: {} })
    expect(decoded.online).toEqual({})
  })

  test('decodes the two labels of the online choice', () => {
    const decoded = decode({
      publishes: { bindTo: 'people' },
      online: { onlineLabel: 'Connected', offlineLabel: 'Away' },
    })
    expect(decoded.online).toEqual({ onlineLabel: 'Connected', offlineLabel: 'Away' })
  })

  test('refuses an empty label', () => {
    expect(() => decode({ publishes: { bindTo: 'people' }, online: { onlineLabel: '' } })).toThrow()
  })
})
