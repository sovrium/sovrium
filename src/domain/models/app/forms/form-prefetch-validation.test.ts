/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormPrefetch } from './form-prefetch-validation'

const members = (extra: object = {}) => ({
  name: 'members',
  fields: [
    { name: 'email', type: 'email' },
    { name: 'phone', type: 'single-line-text' },
  ],
  permissions: { read: 'authenticated' },
  ...extra,
})
const signups = { name: 'signups', fields: [{ name: 'diet', type: 'single-line-text' }] }
const config = (
  form: object = {},
  tables: object[] = [members(), signups],
  pages: object[] = []
) => ({
  tables,
  pages,
  forms: [
    {
      name: 'signup',
      access: { require: 'authenticated' },
      submitTo: { table: 'signups' },
      fields: [
        { kind: 'table-field', column: 'diet' },
        { kind: 'table-field', column: 'phone' },
      ],
      prefetch: {
        record: { table: 'members', match: { email: '$user.email' }, fields: { phone: 'phone' } },
        earlierSubmission: { labelField: 'diet' },
      },
      ...form,
    },
  ],
})

/** The members table with `phone` a formula over a salary only admins read. */
const withFormula = (formula: string, extra: object[] = []) =>
  config({}, [
    members({
      fields: [
        { name: 'email', type: 'email' },
        { name: 'salary', type: 'decimal' },
        ...extra,
        { name: 'phone', type: 'formula', formula },
      ],
      permissions: { read: 'authenticated', fields: [{ field: 'salary', read: ['admin'] }] },
    }),
    signups,
  ])

describe('validateFormPrefetch', () => {
  test('accepts a prefetch read for signed-in accounts', () => {
    expect(validateFormPrefetch(config())).toEqual([])
  })

  test("accepts an entry naming a table range's rangeEnd", () => {
    const stays = {
      name: 'members',
      fields: [
        { name: 'email', type: 'email' },
        { name: 'check_in', type: 'date' },
        { name: 'check_out', type: 'date' },
      ],
      permissions: { read: 'authenticated' },
    }
    const range = config(
      {
        submitTo: { table: 'members' },
        fields: [{ kind: 'table-field', column: 'check_in', rangeEnd: 'check_out' }],
        prefetch: {
          record: {
            table: 'members',
            match: { email: '$user.email' },
            fields: { check_in: 'check_in', check_out: 'check_out' },
          },
        },
      },
      [stays]
    )
    expect(validateFormPrefetch(range)).toEqual([])
  })

  test('refuses a form open to everyone and a form a page places', () => {
    expect(validateFormPrefetch(config({ access: { require: 'all' } }))).toHaveLength(2)
    const page = { name: 'club', components: [{ type: 'form', formRef: 'signup' }] }
    expect(validateFormPrefetch(config({}, undefined, [page]))[0]).toContain('"club"')
  })

  test('refuses an unknown table or column, and a write-only, masked or restricted column', () => {
    const cases = [
      config({
        prefetch: {
          record: { table: 'guests', match: { email: '$user.email' }, fields: { phone: 'phone' } },
        },
      }),
      config({
        prefetch: {
          record: {
            table: 'members',
            match: { email: '$user.email' },
            fields: { phone: 'mobile' },
          },
        },
      }),
      config({}, [
        members({
          fields: [
            { name: 'email', type: 'email' },
            { name: 'phone', type: 'single-line-text', writeOnly: true },
          ],
        }),
        signups,
      ]),
      config({}, [members({ dataProtection: [{ fields: ['phone'], action: 'mask' }] }), signups]),
      config({}, [
        members({
          permissions: { read: 'authenticated', fields: [{ field: 'phone', read: ['admin'] }] },
        }),
        signups,
      ]),
    ]
    expect(cases.map((c) => validateFormPrefetch(c).length)).toEqual([1, 1, 1, 1, 1])
  })

  test('refuses a formula over a column the audience may not read, in any spelling, however deep', () => {
    for (const formula of ['salary * 12', '"salary" * 12', '{SALARY} * 12', 'annual + 0']) {
      expect(
        validateFormPrefetch(
          withFormula(formula, [{ name: 'annual', type: 'formula', formula: 'salary * 12' }])
        ),
        formula
      ).toEqual([
        'Form "signup": prefetch.record reads "phone", whose read permission does not admit everyone the form admits',
      ])
    }
    expect(validateFormPrefetch(withFormula("email || ' salary'"))).toEqual([])
  })

  test('refuses a labelField that is not a question', () => {
    const [refusal] = validateFormPrefetch(
      config({ prefetch: { earlierSubmission: { labelField: 'venue' } } })
    )
    expect(refusal).toContain('venue')
  })
})
