/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DescriptionListTypeLiteral, descriptionListFields } from './description-list'

const decode = Schema.decodeUnknownSync(Schema.Struct(descriptionListFields))

describe('DescriptionListTypeLiteral', () => {
  test('decodes "description-list"', () => {
    // `decodeSync`, not `decodeUnknownSync`: the literal is already assignable
    // to the Encoded type, so the unknown door would discard the compile-time
    // check for nothing.
    expect(Schema.decodeSync(DescriptionListTypeLiteral)('description-list')).toBe(
      'description-list'
    )
  })

  test('refuses the HTML element name it renders as', () => {
    // The type is named for what it MEANS, not for the tag it emits; `dl` is a
    // plausible guess and must not reach a renderer through this branch.
    expect(() => Schema.decodeUnknownSync(DescriptionListTypeLiteral)('dl')).toThrow()
  })
})

describe('descriptionListFields: items', () => {
  test('needs only one pair', () => {
    const decoded = decode({ items: [{ term: 'Client', detail: 'Sovrium' }] })
    expect(decoded.items[0]).toEqual({ term: 'Client', detail: 'Sovrium' })
  })

  test('accepts the bound record’s fields derived from its table, alone or after named pairs', () => {
    expect(decode({ items: [{ fieldsFrom: 'table' }] }).items).toEqual([{ fieldsFrom: 'table' }])
    expect(
      decode({ items: [{ term: 'Supplier', field: 'name' }, { fieldsFrom: 'table' }] }).items
    ).toEqual([{ term: 'Supplier', field: 'name' }, { fieldsFrom: 'table' }])
  })

  test('refuses fields derived from anything but the table', () => {
    expect(() => decode({ items: [{ fieldsFrom: 'form' }] })).toThrow()
  })

  test('refuses a missing items', () => {
    expect(() => decode({ layout: 'rows' })).toThrow()
  })

  test('refuses an empty items', () => {
    // A list of nothing is not a loading state — the module docstring is
    // explicit that an empty `<dl>` would hide a config that forgot its content
    // behind a blank strip.
    expect(() => decode({ items: [] })).toThrow()
  })

  test('refuses a pair missing its term or its detail', () => {
    expect(() => decode({ items: [{ detail: 'Sovrium' }] })).toThrow()
    expect(() => decode({ items: [{ term: 'Client' }] })).toThrow()
  })

  test('refuses an empty term', () => {
    expect(() => decode({ items: [{ term: '', detail: 'Sovrium' }] })).toThrow()
  })

  test('accepts an EMPTY detail, which draws the empty-value placeholder', () => {
    // The asymmetry with `term` is deliberate and documented: a missing fact
    // still has a name, and collapsing the row would change the shape of the
    // list every time a record happens to have a null column.
    const [item] = decode({ items: [{ term: 'Amount', detail: '' }] }).items
    expect(item !== undefined && 'detail' in item ? item.detail : undefined).toBe('')
  })
})

describe('descriptionListFields: the row action', () => {
  test('accepts a complete action', () => {
    const decoded = decode({
      items: [{ term: 'Client', detail: 'Sovrium', action: { label: 'Open', href: '/clients/1' } }],
    })
    expect(decoded.items[0]).toMatchObject({ action: { href: '/clients/1' } })
  })

  test('refuses an action with no href', () => {
    // Required by construction: the docstring calls a control with nowhere to go
    // a control that does nothing, which is worse than no control at all.
    expect(() =>
      decode({ items: [{ term: 'Client', detail: 'Sovrium', action: { label: 'Open' } }] })
    ).toThrow()
  })

  test('refuses an action with no label', () => {
    expect(() =>
      decode({ items: [{ term: 'Client', detail: 'Sovrium', action: { href: '/clients/1' } }] })
    ).toThrow()
  })

  test('refuses an empty label or href', () => {
    expect(() =>
      decode({ items: [{ term: 'C', detail: 'S', action: { label: '', href: '/x' } }] })
    ).toThrow()
    expect(() =>
      decode({ items: [{ term: 'C', detail: 'S', action: { label: 'Open', href: '' } }] })
    ).toThrow()
  })
})

describe('descriptionListFields: layout', () => {
  test('decodes both reading directions', () => {
    const items = [{ term: 'Client', detail: 'Sovrium' }]
    expect(decode({ items, layout: 'rows' }).layout).toBe('rows')
    expect(decode({ items, layout: 'stacked' }).layout).toBe('stacked')
  })

  test('refuses a layout outside the two', () => {
    expect(() => decode({ items: [{ term: 'C', detail: 'S' }], layout: 'inline' })).toThrow()
  })

  test('`dividers` is INERT under `stacked`, not refused', () => {
    // The docstring says the rule is unread when the pairs are stacked. That is
    // a render-time reading the schema deliberately does not encode — an open
    // struct has no per-value refinement hook, and nothing an author wrote is
    // lost by the key simply going unread.
    expect(() =>
      decode({ items: [{ term: 'C', detail: 'S' }], layout: 'stacked', dividers: true })
    ).not.toThrow()
  })
})

describe('descriptionListFields: the full round trip', () => {
  test('carries every key at once', () => {
    const decoded = decode({
      items: [
        { term: 'Client', detail: '$record.client' },
        { term: 'Amount', detail: '4,120.00 €', action: { label: 'Edit', href: '/invoices/1' } },
      ],
      layout: 'rows',
      dividers: false,
      visibility: { when: 'authenticated' },
    })
    expect(decoded.items.length).toBe(2)
    expect(decoded.items[1]).toMatchObject({ action: { label: 'Edit' } })
    expect(decoded.dividers).toBe(false)
  })
})

describe('description-list items bound to a record field', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(descriptionListFields))

  test('decodes a mix of text details and field details', () => {
    const decoded = decode({
      items: [
        { term: 'Owner', field: 'owner' },
        { term: 'Reference', detail: '$record.reference' },
      ],
    })
    expect(
      decoded.items.map((item) =>
        'field' in item ? item.field : 'detail' in item ? item.detail : undefined
      )
    ).toEqual(['owner', '$record.reference'])
  })

  test('refuses an empty field name', () => {
    expect(() => decode({ items: [{ term: 'Owner', field: '' }] })).toThrow('["items"][0]')
  })
})

describe('descriptionListFields: a text detail format', () => {
  test('accepts a grid column format on a text detail', () => {
    const decoded = decode({
      items: [{ term: 'Started', detail: '$record.startedAt', format: 'day-relative-time' }],
    })
    expect((decoded.items[0] as { readonly format?: string }).format).toBe('day-relative-time')
  })

  test('refuses a format the grid columns do not know', () => {
    expect(() =>
      decode({ items: [{ term: 'Took', detail: '$record.elapsed', format: 'seconds' }] })
    ).toThrow()
  })

  test('keeps a text detail with no format valid, as every shipped list is', () => {
    const decoded = decode({ items: [{ term: 'Took', detail: '$record.elapsed' }] })
    expect((decoded.items[0] as { readonly format?: string }).format).toBeUndefined()
  })
})
