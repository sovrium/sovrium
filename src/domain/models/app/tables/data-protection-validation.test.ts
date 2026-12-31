/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateDataProtection } from './data-protection-validation'

const table = (patch: Record<string, unknown>) => ({
  name: 'customers',
  fields: [
    { name: 'card', type: 'single-line-text' },
    { name: 'contract', type: 'single-attachment' },
  ],
  permissions: { read: ['billing', 'assistant'] },
  ...patch,
})
const app = (patch: Record<string, unknown>) => ({
  auth: { roles: [{ name: 'billing' }, { name: 'assistant' }] },
  tables: [table(patch)],
})

describe('validateDataProtection', () => {
  test('accepts a mask rule over a text field revealed to a declared role', () => {
    expect(
      validateDataProtection(
        app({
          dataProtection: [
            { detect: 'card-number', fields: ['card'], action: 'mask', revealTo: ['billing'] },
          ],
          permissions: { read: ['billing', 'assistant'], export: ['billing'] },
        }) as never
      )
    ).toBeUndefined()
  })

  test('refuses a field that is not text, an undeclared role, and an export wider than read', () => {
    expect(
      validateDataProtection(
        app({
          dataProtection: [{ detect: 'iban', fields: ['contract'], action: 'block' }],
        }) as never
      )
    ).toContain('contract')
    expect(
      validateDataProtection(
        app({
          dataProtection: [{ detect: 'iban', action: 'mask', revealTo: ['treasurer'] }],
        }) as never
      )
    ).toContain('treasurer')
    expect(
      validateDataProtection(
        app({ permissions: { read: ['billing'], export: ['billing', 'assistant'] } }) as never
      )
    ).toContain('export')
    expect(
      validateDataProtection(app({ permissions: { read: ['billing'], export: 'all' } }) as never)
    ).toContain('export')
  })
})

const MASK = [{ detect: 'card-number', fields: ['card'], action: 'mask', revealTo: ['billing'] }]

const view = (shape: Record<string, unknown>) =>
  validateDataProtection(app({ dataProtection: MASK, views: [{ id: 'v', ...shape }] }) as never)

const page = (dataSource: Record<string, unknown>) =>
  validateDataProtection({
    ...app({ dataProtection: MASK }),
    pages: [
      {
        name: 'lookup',
        sections: [{ type: 'div', children: [{ type: 'list', dataSource }] }],
      },
    ],
  } as never)

const withPayments = (paymentFields: readonly Record<string, unknown>[]) => ({
  auth: { roles: [{ name: 'billing' }, { name: 'assistant' }] },
  tables: [
    table({ dataProtection: MASK }),
    {
      name: 'payments',
      fields: [
        { name: 'customer', type: 'relationship', relatedTable: 'customers' },
        ...paymentFields,
      ],
    },
  ],
})

describe('masked fields read by something else', () => {
  test('a rollup and a lookup over a masked field are refused, each named', () => {
    const rollup = validateDataProtection(
      withPayments([
        {
          name: 'cards_seen',
          type: 'rollup',
          relationshipField: 'customer',
          relatedField: 'card',
          aggregation: 'count',
        },
      ]) as never
    )
    expect(rollup).toContain('cards_seen')
    expect(rollup).toContain('mask')
    expect(
      validateDataProtection(
        withPayments([
          {
            name: 'card_seen',
            type: 'lookup',
            relationshipField: 'customer',
            relatedField: 'card',
          },
        ]) as never
      )
    ).toContain('card_seen')
  })

  test('a relationship displaying it, a formula, an AI prompt and unique are refused', () => {
    expect(
      validateDataProtection(
        withPayments([
          { name: 'shown', type: 'relationship', relatedTable: 'customers', displayField: 'card' },
        ]) as never
      )
    ).toContain('shown')
    const own = (field: Record<string, unknown>) =>
      validateDataProtection(
        app({
          dataProtection: MASK,
          fields: [{ name: 'card', type: 'single-line-text' }, field],
        }) as never
      )
    expect(own({ name: 'hint', type: 'formula', formula: 'RIGHT(CARD, 4)' })).toContain('hint')
    expect(own({ name: 'hint', type: 'formula', formula: "'card'" })).toBeUndefined()
    expect(own({ name: 'hint', type: 'formula', formula: 'UPPER("card")' })).toContain('hint')
    expect(own({ name: 'hint', type: 'formula', formula: 'UPPER({card})' })).toContain('hint')
    expect(
      validateDataProtection(
        app({
          dataProtection: MASK,
          fields: [
            { name: 'shout', type: 'formula', formula: "hint || '!'" },
            { name: 'card', type: 'single-line-text' },
            { name: 'hint', type: 'formula', formula: 'UPPER("card")' },
          ],
        }) as never
      )
    ).toContain('field "shout" reads')
    expect(
      own({ name: 'reply', type: 'ai-generate', sourceFields: [], prompt: 'Say {{ card }}' })
    ).toContain('reply')
    expect(
      validateDataProtection(
        app({
          dataProtection: MASK,
          fields: [{ name: 'card', type: 'single-line-text', unique: true }],
        }) as never
      )
    ).toContain('unique')
  })

  test('a view or a page source reading it is refused, its unmasked twin accepted', () => {
    expect(
      view({ filters: { or: [{ and: [{ field: 'card', operator: 'isEmpty' }] }] } })
    ).toContain('view "v"')
    expect(view({ groupBy: { field: 'card' } })).toContain('groups by')
    expect(view({ sorts: [{ field: 'contract', direction: 'asc' }] })).toBeUndefined()
    expect(page({ table: 'customers', mode: 'single', param: 'card' })).toContain('Page "lookup"')
    expect(page({ table: 'customers', sort: [{ field: 'card', direction: 'asc' }] })).toContain(
      'sorts by'
    )
    expect(
      page({ table: 'customers', sort: [{ field: 'contract', direction: 'asc' }] })
    ).toBeUndefined()
  })
})

/** A template `lookup` reading the customers through `dataSource`, placed on page `find` by `placement`. */
const templated = (
  dataSource: Record<string, unknown>,
  placement: Record<string, unknown> | undefined
) =>
  validateDataProtection({
    ...app({ dataProtection: MASK }),
    components: [{ name: 'lookup', type: 'list', dataSource: { table: '$table', ...dataSource } }],
    pages:
      placement === undefined
        ? []
        : [
            {
              name: 'find',
              path: '/find/:card',
              sections: [{ type: 'div', children: [placement] }],
            },
          ],
  } as never)

describe('a component template is judged where it is placed', () => {
  const byComponent = { component: 'lookup', vars: { table: 'customers' } }
  const byRef = { $ref: 'lookup', vars: { table: 'customers' } }

  test('a filter or a route parameter on a masked field is refused on the page placing it', () => {
    const filter = { filter: [{ field: 'card', operator: 'startsWith', value: '$param.card' }] }
    const single = { mode: 'single', param: 'card' }
    for (const placement of [byComponent, byRef]) {
      expect(templated(filter, placement)).toContain('Page "find"')
      expect(templated(filter, placement)).toContain('filters on')
      expect(templated(single, placement)).toContain('matches its route parameter against')
    }
  })

  test('placed nowhere, or with a table holding no mask, it is accepted', () => {
    const single = { mode: 'single', param: 'card' }
    expect(templated(single, undefined)).toBeUndefined()
    expect(templated(single, { $ref: 'lookup', vars: { table: 'invoices' } })).toBeUndefined()
  })
})

/** The app with one collection page over the customers, `collection` merged in. */
const collected = (collection: Record<string, unknown>, tableName = 'customers') =>
  validateDataProtection({
    ...app({ dataProtection: MASK }),
    pages: [
      {
        name: 'customer',
        path: '/customer/:slug',
        collection: { table: tableName, slugField: 'slug', ...collection },
      },
    ],
  } as never)

describe('a collection page is judged as a data source is', () => {
  test('a slug, a filter or a neighbours scope on a masked field is refused', () => {
    expect(collected({ slugField: 'card' })).toContain('Page "customer": the collection')
    expect(collected({ slugField: 'card' })).toContain('matches its route parameter against')
    expect(collected({ slugField: { en: 'slug', fr: 'card' } })).toContain('"card"')
    expect(
      collected({ filter: [{ field: 'card', operator: 'startsWith', value: '4242' }] })
    ).toContain('filters on')
    expect(collected({ scope: 'card' })).toContain('keeps its neighbours among records sharing')
  })

  test('a collection keyed and filtered by other fields, or on another table, is accepted', () => {
    expect(collected({ filter: [{ field: 'slug', operator: 'eq', value: 'a' }] })).toBeUndefined()
    expect(collected({ slugField: 'card' }, 'invoices')).toBeUndefined()
  })
})
