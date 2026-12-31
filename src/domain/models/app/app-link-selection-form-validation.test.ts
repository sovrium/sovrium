/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateLinkSelectionForms } from './app-link-selection-form-validation'

const companies = (extra: Record<string, unknown> = {}) => ({
  id: 1,
  name: 'companies',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' },
    { id: 2, name: 'status', type: 'single-line-text' },
    { id: 3, name: 'manager', type: 'user' },
  ],
  permissions: {
    read: 'authenticated',
    fields: [
      { field: 'status', read: 'all' },
      { field: 'manager', read: 'all' },
    ],
  },
  views: [
    {
      id: 'active',
      name: 'Active',
      filters: { and: [{ field: 'status', operator: 'equals', value: 'active' }] },
      sorts: [{ field: 'name', direction: 'asc' }],
    },
  ],
  ...extra,
})

const deals = (selection: Record<string, unknown>) => ({
  id: 2,
  name: 'deals',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' },
    { id: 2, name: 'owner', type: 'single-line-text' },
    {
      id: 3,
      name: 'company',
      type: 'relationship',
      relatedTable: 'companies',
      relationType: 'many-to-one',
      selection,
    },
  ],
})

const intake = (extra: Record<string, unknown> = {}) => ({
  id: 1,
  name: 'intake',
  title: 'Intake',
  submitTo: { table: 'deals' },
  fields: [{ kind: 'table-field', column: 'company' }],
  ...extra,
})

const appOf = (
  selection: Record<string, unknown>,
  options: { readonly companies?: unknown; readonly form?: unknown } = {}
) => ({
  tables: [options.companies ?? companies(), deals(selection)],
  forms: [options.form ?? intake()],
})

describe('validateLinkSelectionForms', () => {
  test('a form writing a link limited to a view whose fields it may publish is accepted', () => {
    expect(validateLinkSelectionForms(appOf({ view: 'active' }))).toBe(true)
  })

  test('a form is refused a field the table withholds from some readers', () => {
    const restricted = companies({
      permissions: { read: 'authenticated', fields: [{ field: 'status', read: ['admin'] }] },
    })
    expect(validateLinkSelectionForms(appOf({ view: 'active' }, { companies: restricted }))).toBe(
      'deals.company: selection compares "companies.status", which form "intake" may write this link without being allowed to read'
    )
  })

  test('a form is refused a masked field, and a sort it may not publish', () => {
    const masked = companies({
      dataProtection: [{ detect: 'iban', fields: ['status'], action: 'mask' }],
    })
    expect(validateLinkSelectionForms(appOf({ view: 'active' }, { companies: masked }))).toBe(
      'deals.company: selection compares "companies.status", which form "intake" may write this link but reads only masked'
    )
    const sortedByManager = companies({
      permissions: { read: 'authenticated', fields: [{ field: 'manager', read: ['admin'] }] },
      views: [{ id: 'active', name: 'Active', sorts: [{ field: 'manager', direction: 'asc' }] }],
    })
    expect(
      validateLinkSelectionForms(appOf({ view: 'active' }, { companies: sortedByManager }))
    ).toBe(
      'deals.company: selection.view "active" sorts by "companies.manager", which form "intake" may write this link without being allowed to read'
    )
  })

  test('a form is refused a selection reading the record it is filling in', () => {
    const filter = { field: 'name', operator: 'equals', value: '$record.owner' }
    expect(validateLinkSelectionForms(appOf({ filter }))).toBe(
      'deals.company: selection reads $record.owner, and form "intake" writes this link: a form\'s choices are drawn before its answers are typed'
    )
  })

  test('a public form is refused $currentUser, a form behind a sign-in is not', () => {
    const filter = { field: 'manager', operator: 'equals', value: '$currentUser' }
    expect(validateLinkSelectionForms(appOf({ filter }))).toBe(
      'deals.company: selection reads $currentUser, and form "intake" writes this link without access.require: nobody is signed in to read it by'
    )
    const gated = intake({ access: { require: 'authenticated' } })
    expect(validateLinkSelectionForms(appOf({ filter }, { form: gated }))).toBe(true)
  })

  test("a repeating group's question writes the link of its child table", () => {
    const group = intake({
      submitTo: { table: 'teams' },
      fields: [
        {
          kind: 'repeat',
          name: 'deals',
          table: 'deals',
          link: 'team',
          fields: [{ kind: 'table-field', column: 'company' }],
        },
      ],
    })
    const filter = { field: 'name', operator: 'equals', value: '$record.owner' }
    expect(validateLinkSelectionForms(appOf({ filter }, { form: group }))).toMatch(
      /form "intake" writes this link/
    )
  })

  test('a question the mapping files into the link writes it, whatever its kind', () => {
    const filter = { field: 'name', operator: 'equals', value: '$record.owner' }
    const refusal =
      'deals.company: selection reads $record.owner, and form "intake" writes this link: a form\'s choices are drawn before its answers are typed'
    const standalone = intake({
      submitTo: { table: 'deals', mapping: { account: 'company' } },
      fields: [{ kind: 'standalone', name: 'account', inputType: 'short-text' }],
    })
    expect(validateLinkSelectionForms(appOf({ filter }, { form: standalone }))).toBe(refusal)
    const renamed = intake({
      submitTo: { table: 'deals', mapping: { name: 'company' } },
      fields: [{ kind: 'table-field', column: 'name' }],
    })
    expect(validateLinkSelectionForms(appOf({ filter }, { form: renamed }))).toBe(refusal)
    const elsewhere = intake({
      submitTo: { table: 'teams', mapping: { account: 'company' } },
      fields: [{ kind: 'standalone', name: 'account', inputType: 'short-text' }],
    })
    expect(validateLinkSelectionForms(appOf({ filter }, { form: elsewhere }))).toBe(true)
  })

  test('a form that does not write the link is not judged', () => {
    const filter = { field: 'name', operator: 'equals', value: '$record.owner' }
    const other = intake({ fields: [{ kind: 'table-field', column: 'name' }] })
    expect(validateLinkSelectionForms(appOf({ filter }, { form: other }))).toBe(true)
  })
})
