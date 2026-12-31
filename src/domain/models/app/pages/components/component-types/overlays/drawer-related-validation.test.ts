/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateDrawerRelatedReferences } from './drawer-related-validation'

const tables = [
  { name: 'companies', fields: [{ name: 'name', type: 'single-line-text' }] },
  { name: 'suppliers', fields: [{ name: 'name', type: 'single-line-text' }] },
  {
    name: 'contacts',
    fields: [
      { name: 'name', type: 'single-line-text' },
      { name: 'company', type: 'relationship', relatedTable: 'companies' },
      { name: 'supplier', type: 'relationship', relatedTable: 'suppliers' },
    ],
  },
]

const contactDrawer = {
  type: 'sheet',
  id: 'contact-detail',
  dataSource: { table: 'contacts' },
}

/** A config whose company drawer carries the given `related` entry. */
function configWith(
  entry: Record<string, unknown>,
  drawer: Record<string, unknown> = {},
  others: readonly unknown[] = [contactDrawer]
) {
  return {
    tables,
    pages: [
      {
        name: 'companies',
        path: '/companies',
        components: [
          {
            type: 'sheet',
            id: 'company-detail',
            dataSource: { table: 'companies' },
            related: [entry],
            ...drawer,
          },
          ...others,
        ],
      },
    ],
  }
}

const valid = { label: 'Contacts', table: 'contacts', field: 'company' }

describe('validateDrawerRelatedReferences', () => {
  test('accepts a relationship pointing back at the drawer table', () => {
    const config = configWith({
      ...valid,
      columns: [{ field: 'name' }, { field: 'id' }],
      sort: [{ field: 'name', direction: 'asc' }],
      onRowClick: { action: 'openSheet', component: 'contact-detail' },
    })
    expect(validateDrawerRelatedReferences(config)).toEqual([])
  })

  test('ignores configs with no pages or no related entries', () => {
    expect(validateDrawerRelatedReferences({ tables })).toEqual([])
    expect(validateDrawerRelatedReferences(configWith(valid, { related: [] }))).toEqual([])
  })

  test('refuses a field that is not a column of the table', () => {
    const [message] = validateDrawerRelatedReferences(configWith({ ...valid, field: 'employer' }))
    expect(message).toContain('related[0].field')
    expect(message).toContain("'employer'")
    expect(message).toContain("'companies'")
  })

  test('refuses a column that is not a relationship', () => {
    const [message] = validateDrawerRelatedReferences(configWith({ ...valid, field: 'name' }))
    expect(message).toContain('not a relationship')
    expect(message).toContain("'companies'")
  })

  test('refuses a relationship pointing at another table', () => {
    const [message] = validateDrawerRelatedReferences(configWith({ ...valid, field: 'supplier' }))
    expect(message).toContain("points at 'suppliers'")
    expect(message).toContain("'companies'")
  })

  test('refuses an unknown related table', () => {
    const [message] = validateDrawerRelatedReferences(configWith({ ...valid, table: 'people' }))
    expect(message).toContain("related[0].table: table 'people' not found")
  })

  test('refuses columns and sort naming fields the table lacks', () => {
    const messages = validateDrawerRelatedReferences(
      configWith({
        ...valid,
        columns: [{ field: 'nom' }],
        sort: [{ field: 'age', direction: 'desc' }],
      })
    )
    expect(messages).toHaveLength(2)
    expect(messages[0]).toContain("related[0].columns[0].field: field 'nom'")
    expect(messages[1]).toContain("related[0].sort[0].field: field 'age'")
  })

  test('refuses an openSheet target that is absent or bound to another table', () => {
    const missing = validateDrawerRelatedReferences(
      configWith({ ...valid, onRowClick: { action: 'openSheet', component: 'nope' } })
    )
    expect(missing[0]).toContain("no drawer with id 'nope'")
    const wrongTable = validateDrawerRelatedReferences(
      configWith(
        { ...valid, onRowClick: { action: 'openSheet', component: 'company-detail' } },
        {},
        []
      )
    )
    expect(wrongTable[0]).toContain("bound to table 'companies'")
  })

  test('accepts a navigate row click without a target drawer', () => {
    const config = configWith(
      { ...valid, onRowClick: { type: 'navigate', path: '/contacts/$record.id' } },
      {},
      []
    )
    expect(validateDrawerRelatedReferences(config)).toEqual([])
  })

  test('refuses related on a drawer bound to no table', () => {
    const [message] = validateDrawerRelatedReferences(
      configWith(valid, { dataSource: { system: { endpoint: '/x/:id', param: 'id' } } })
    )
    expect(message).toContain('dataSource.table')
  })
})
