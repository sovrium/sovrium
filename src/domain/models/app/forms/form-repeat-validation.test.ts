/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormRepeatGroups } from './form-repeat-validation'

const tables = [
  { name: 'registrations', fields: [{ name: 'team_name', type: 'single-line-text' }] },
  {
    name: 'attendees',
    fields: [
      { name: 'full_name', type: 'single-line-text' },
      { name: 'registration', type: 'relationship', relatedTable: 'registrations' },
    ],
  },
]
const group = {
  kind: 'repeat',
  name: 'attendees',
  label: 'Attendees',
  table: 'attendees',
  link: 'registration',
  fields: [{ kind: 'table-field', column: 'full_name' }],
}
const config = (form: object = {}, groupExtra: object = {}, extraFields: object[] = []) => ({
  tables,
  forms: [
    {
      name: 'team',
      submitTo: { table: 'registrations' },
      fields: [
        { kind: 'table-field', column: 'team_name' },
        { ...group, ...groupExtra },
        ...extraFields,
      ],
      ...form,
    },
  ],
})

describe('validateFormRepeatGroups', () => {
  test('accepts a well-placed group', () => {
    expect(validateFormRepeatGroups(config())).toEqual([])
  })

  test('refuses its table, link and columns, naming the form and the group', () => {
    const refusals = [
      validateFormRepeatGroups(config({}, { table: 'guests' })),
      validateFormRepeatGroups(config({}, { link: 'full_name' })),
      validateFormRepeatGroups(config({}, { fields: [{ kind: 'table-field', column: 'x' }] })),
      validateFormRepeatGroups(config({ submitTo: {} })),
    ]
    refusals.forEach((found) => {
      expect(found).toHaveLength(1)
      expect(found[0]).toContain('"team"')
      expect(found[0]).toContain('"attendees"')
    })
  })

  test('in an app with accounts, refuses a child table that records no creator', () => {
    const withAuth = { ...config(), auth: { strategies: [{ type: 'emailAndPassword' }] } }
    const refused = validateFormRepeatGroups(withAuth)
    expect(refused).toHaveLength(1)
    expect(refused[0]).toContain('"team"')
    expect(refused[0]).toContain('"attendees"')
    expect(refused[0]).toContain('created-by')
    const authored = {
      ...withAuth,
      tables: tables.map((table) =>
        table.name === 'attendees'
          ? { ...table, fields: [...table.fields, { name: 'created_by', type: 'created-by' }] }
          : table
      ),
    }
    expect(validateFormRepeatGroups(authored)).toEqual([])
  })

  test('refuses a condition or a limit in a row, an edit link, a summary and a reference', () => {
    const conditioned = { fields: [{ kind: 'table-field', column: 'full_name', visibleWhen: {} }] }
    const limited = {
      fields: [{ kind: 'table-field', column: 'full_name', options: [{ value: 'a', limit: 1 }] }],
    }
    expect(validateFormRepeatGroups(config({}, conditioned))).toHaveLength(1)
    expect(validateFormRepeatGroups(config({}, limited))).toHaveLength(1)
    expect(validateFormRepeatGroups(config({ editAfterSubmit: { window: '1h' } }))).toHaveLength(1)
    expect(
      validateFormRepeatGroups(config({ results: { questions: [{ name: 'attendees' }] } }))
    ).toHaveLength(1)
    const reader = {
      kind: 'standalone',
      name: 'notes',
      visibleWhen: { and: [{ field: 'attendees', operator: 'notEmpty' }] },
    }
    expect(validateFormRepeatGroups(config({}, {}, [reader]))[0]).toContain('"notes"')
    const recall = { kind: 'standalone', name: 'sum', label: 'You listed {{attendees}}' }
    expect(validateFormRepeatGroups(config({}, {}, [recall]))).toHaveLength(1)
  })
})
