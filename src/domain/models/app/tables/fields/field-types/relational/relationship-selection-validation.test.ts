/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateRelationshipSelections } from './relationship-selection-validation'
import type { App } from '@/domain/models/app'

const companies = {
  id: 1,
  name: 'companies',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' },
    { id: 2, name: 'status', type: 'single-line-text' },
    { id: 3, name: 'revenue', type: 'number' },
  ],
  views: [
    {
      id: 'active',
      name: 'Active',
      filters: { and: [{ field: 'status', operator: 'equals', value: 'active' }] },
    },
    { id: 'per_status', name: 'Per status', query: 'SELECT status FROM companies' },
  ],
}

/** The deals table with one company link carrying `link`'s keys. */
const appWith = (
  link: Record<string, unknown>,
  extra: {
    readonly companyRules?: unknown
    readonly dealRules?: unknown
    readonly dealFields?: readonly unknown[]
    readonly dealCreate?: readonly string[]
    readonly groups?: readonly string[]
  } = {}
): Pick<App, 'tables'> =>
  ({
    ...(extra.groups === undefined
      ? {}
      : { auth: { strategies: [], groups: extra.groups.map((name) => ({ name })) } }),
    tables: [
      {
        ...companies,
        permissions: { read: 'authenticated', fields: extra.companyRules },
      },
      {
        id: 2,
        name: 'deals',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          ...(extra.dealFields ?? []),
          {
            id: 9,
            name: 'company',
            type: 'relationship',
            relatedTable: 'companies',
            relationType: 'many-to-one',
            ...link,
          },
        ],
        permissions: { create: extra.dealCreate ?? ['admin', 'member'], fields: extra.dealRules },
      },
    ],
  }) as unknown as Pick<App, 'tables'>

/** A company link limited to companies whose `field` equals `value`. */
const byPerson = (field: string, value: unknown = '$currentUser') => ({
  selection: { filter: { field, operator: 'equals', value } },
})

describe('validateRelationshipSelections', () => {
  test('accepts a view, a filter on the related table and one reading the record', () => {
    expect(validateRelationshipSelections(appWith({ selection: { view: 'active' } }))).toBe(true)
    expect(
      validateRelationshipSelections(
        appWith({
          selection: { filter: { field: 'name', operator: 'equals', value: '$record.name' } },
        })
      )
    ).toBe(true)
    expect(validateRelationshipSelections(appWith({}))).toBe(true)
  })

  test('refuses a one-to-many link and an empty selection', () => {
    expect(
      validateRelationshipSelections(
        appWith({ relationType: 'one-to-many', selection: { view: 'active' } })
      )
    ).toBe(
      'deals.company: selection applies to a link this table stores (many-to-one, one-to-one or many-to-many), not to one-to-many'
    )
    expect(validateRelationshipSelections(appWith({ selection: {} }))).toBe(
      'deals.company: selection needs a view, a filter, or both'
    )
  })

  test('refuses a view written as a query, naming it and what to bind instead', () => {
    expect(validateRelationshipSelections(appWith({ selection: { view: 'Per status' } }))).toBe(
      "deals.company.selection.view: the view 'per_status' of table 'companies' is written as a query, which is never served as records. Bind the table directly, or a view described by fields, filters and sorts, instead."
    )
  })

  test('refuses a missing view, a missing related field and a missing record field', () => {
    expect(validateRelationshipSelections(appWith({ selection: { view: 'gone' } }))).toBe(
      'deals.company: selection.view "gone" is not a view of "companies"'
    )
    expect(
      validateRelationshipSelections(
        appWith({ selection: { filter: { field: 'country', operator: 'equals', value: 'NO' } } })
      )
    ).toBe('deals.company: selection.filter names "country", which "companies" does not have')
    expect(
      validateRelationshipSelections(
        appWith({
          selection: { filter: { field: 'name', operator: 'equals', value: '$record.account' } },
        })
      )
    ).toBe('deals.company: selection.filter reads $record.account, which "deals" does not have')
  })

  test('refuses $currentUser compared with a field that holds no person', () => {
    expect(validateRelationshipSelections(appWith(byPerson('name')))).toBe(
      'deals.company: selection compares "companies.name" with $currentUser, which is not a user, created-by or updated-by field'
    )
    expect(validateRelationshipSelections(appWith(byPerson('revenue', ['$currentUser.id'])))).toBe(
      'deals.company: selection compares "companies.revenue" with $currentUser, which is not a user, created-by or updated-by field'
    )
    // Another attribute of hers is a value like any other.
    expect(validateRelationshipSelections(appWith(byPerson('name', '$currentUser.email')))).toBe(
      true
    )
  })

  test('refuses a compared field a role writing the link may not read', () => {
    const companyRules = [{ field: 'revenue', read: ['admin'], write: ['admin'] }]
    expect(
      validateRelationshipSelections(
        appWith(
          { selection: { filter: { field: 'revenue', operator: 'greaterThan', value: 10 } } },
          { companyRules }
        )
      )
    ).toBe(
      'deals.company: selection compares "companies.revenue", which the role "member" may write this link without being allowed to read'
    )
  })

  test("refuses a view's filter field a writer may not read", () => {
    const companyRules = [{ field: 'status', read: ['admin'], write: ['admin'] }]
    expect(
      validateRelationshipSelections(appWith({ selection: { view: 'active' } }, { companyRules }))
    ).toBe(
      'deals.company: selection compares "companies.status", which the role "member" may write this link without being allowed to read'
    )
  })

  test('refuses a record field a writer may not read', () => {
    const dealRules = [{ field: 'budget', read: ['admin'], write: ['admin'] }]
    expect(
      validateRelationshipSelections(
        appWith(
          {
            selection: {
              filter: { field: 'revenue', operator: 'lessThan', value: '$record.budget' },
            },
          },
          { dealRules, dealFields: [{ id: 2, name: 'budget', type: 'number' }] }
        )
      )
    ).toBe(
      'deals.company: selection reads $record.budget, which the role "member" may write this link without being allowed to read'
    )
  })

  test('a group whose members write the link and read the field through it is accepted', () => {
    const companyRules = [{ field: 'revenue', read: ['admin', 'group:sales'], write: ['admin'] }]
    const filter = { field: 'revenue', operator: 'greaterThan', value: 10 }
    const extra = { companyRules, dealCreate: ['admin', 'group:sales'], groups: ['sales'] }
    expect(validateRelationshipSelections(appWith({ selection: { filter } }, extra))).toBe(true)
  })

  test('a group whose members write the link without reading the field is refused by name', () => {
    const companyRules = [{ field: 'revenue', read: ['admin'], write: ['admin'] }]
    const filter = { field: 'revenue', operator: 'greaterThan', value: 10 }
    const extra = { companyRules, dealCreate: ['admin', 'group:sales'], groups: ['sales'] }
    expect(validateRelationshipSelections(appWith({ selection: { filter } }, extra))).toBe(
      'deals.company: selection compares "companies.revenue", which the group "sales" may write this link without being allowed to read'
    )
  })

  test('a role writing the link whose read rests on a group some of her accounts lack is refused', () => {
    const companyRules = [{ field: 'revenue', read: ['admin', 'group:sales'], write: ['admin'] }]
    const filter = { field: 'revenue', operator: 'greaterThan', value: 10 }
    expect(
      validateRelationshipSelections(
        appWith({ selection: { filter } }, { companyRules, groups: ['sales'] })
      )
    ).toBe(
      'deals.company: selection compares "companies.revenue", which the role "member" may write this link without being allowed to read'
    )
  })

  test('a field a writer reads only masked is refused, compared or read on the record', () => {
    const app = appWith(
      { selection: { filter: { field: 'name', operator: 'equals', value: '$record.iban' } } },
      { dealFields: [{ id: 5, name: 'iban', type: 'single-line-text' }] }
    ) as unknown as { tables: Record<string, unknown>[] }
    const masked = {
      tables: [
        {
          ...app.tables[0],
          dataProtection: [{ detect: 'iban', fields: ['name'], action: 'mask' }],
        },
        app.tables[1],
      ],
    } as unknown as Pick<App, 'tables'>
    expect(validateRelationshipSelections(masked)).toBe(
      'deals.company: selection compares "companies.name", which the role "member" may write this link but reads only masked'
    )
    const ownMasked = {
      tables: [
        app.tables[0],
        {
          ...app.tables[1],
          dataProtection: [{ detect: 'iban', fields: ['iban'], action: 'mask' }],
        },
      ],
    } as unknown as Pick<App, 'tables'>
    expect(validateRelationshipSelections(ownMasked)).toBe(
      'deals.company: selection reads $record.iban, which the role "member" may write this link but reads only masked'
    )
  })

  test('a view sorting by a field a writer may not read is refused, naming the view', () => {
    const app = appWith(
      { selection: { view: 'active' } },
      { companyRules: [{ field: 'revenue', read: ['admin'], write: ['admin'] }] }
    ) as unknown as {
      tables: [{ views: Record<string, unknown>[] } & Record<string, unknown>, unknown]
    }
    const [related, deals] = app.tables
    const sorted = {
      tables: [
        {
          ...related,
          views: [{ ...related.views[0], sorts: [{ field: 'revenue', direction: 'desc' }] }],
        },
        deals,
      ],
    } as unknown as Pick<App, 'tables'>
    expect(validateRelationshipSelections(sorted)).toBe(
      'deals.company: selection.view "active" sorts by "companies.revenue", which the role "member" may write this link without being allowed to read'
    )
  })

  test('a many-to-many link the other table also writes takes no selection', () => {
    const app = appWith({
      relationType: 'many-to-many',
      reciprocalField: 'deals',
      selection: { view: 'active' },
    }) as unknown as { tables: [{ fields: unknown[] } & Record<string, unknown>, unknown] }
    const [related, deals] = app.tables
    const twoWay = {
      tables: [
        {
          ...related,
          fields: [
            ...related.fields,
            {
              id: 9,
              name: 'deals',
              type: 'relationship',
              relatedTable: 'deals',
              relationType: 'many-to-many',
            },
          ],
        },
        deals,
      ],
    } as unknown as Pick<App, 'tables'>
    expect(validateRelationshipSelections(twoWay)).toBe(
      'deals.company: selection applies to a many-to-many link no other field writes, and "companies.deals" writes this one from the other side'
    )
    expect(validateRelationshipSelections(app as unknown as Pick<App, 'tables'>)).toBe(true)
  })
})
