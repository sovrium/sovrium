/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormOptionSubsets } from './form-option-subset-validation'

const tables = [
  {
    name: 'memberships',
    fields: [
      { name: 'email', type: 'email' },
      {
        name: 'plan',
        type: 'single-select',
        options: ['day-pass', 'flex-desk', 'founding-member'],
      },
      {
        name: 'extras',
        type: 'multi-select',
        options: [{ value: 'locker' }, { value: 'parking' }],
      },
    ],
  },
]

const join = (fields: ReadonlyArray<Record<string, unknown>>) => [
  { name: 'join', submitTo: { table: 'memberships' }, fields: fields as never },
]

const mapped = (
  fields: ReadonlyArray<Record<string, unknown>>,
  mapping: Readonly<Record<string, string>>
) => [{ name: 'join', submitTo: { table: 'memberships', mapping }, fields: fields as never }]

/** A page embedding the join form in a container, its inlinePrefill filling Plan with `plan`. */
const embedding = (plan: unknown) => [
  {
    name: 'home',
    components: [
      {
        type: 'container',
        children: [{ type: 'form', formRef: 'join', inlinePrefill: { prefill: { plan } } }],
      },
    ],
  },
]

describe('validateFormOptionSubsets', () => {
  test('accepts a subset of a single-select and of a multi-select column', () => {
    expect(
      validateFormOptionSubsets(
        join([
          {
            kind: 'table-field',
            column: 'plan',
            options: [{ value: 'flex-desk' }, { value: 'day-pass' }],
          },
          { kind: 'table-field', column: 'extras', options: [{ value: 'locker' }] },
        ]),
        tables
      )
    ).toBeUndefined()
  })

  test('refuses a value the column does not hold, naming form, field and value', () => {
    const refusal = validateFormOptionSubsets(
      join([{ kind: 'table-field', column: 'plan', options: [{ value: 'hot-desk' }] }]),
      tables
    )
    for (const phrase of ['join', 'plan', 'hot-desk', 'options']) expect(refusal).toContain(phrase)
  })

  test('refuses a value listed twice', () => {
    const refusal = validateFormOptionSubsets(
      join([
        {
          kind: 'table-field',
          column: 'plan',
          options: [{ value: 'day-pass' }, { value: 'day-pass' }],
        },
      ]),
      tables
    )
    expect(refusal).toContain("'day-pass' more than once")
  })

  test('refuses options on a column without options', () => {
    const refusal = validateFormOptionSubsets(
      join([{ kind: 'table-field', column: 'email', options: [{ value: 'a@b.example' }] }]),
      tables
    )
    for (const phrase of ['join', 'email', 'options', 'single-select'])
      expect(refusal).toContain(phrase)
  })

  test('refuses a field defaultValue outside the list, and accepts one inside it', () => {
    const field = { kind: 'table-field', column: 'plan', options: [{ value: 'day-pass' }] }
    expect(
      validateFormOptionSubsets(join([{ ...field, defaultValue: 'founding-member' }]), tables)
    ).toContain("defaultValue 'founding-member'")
    expect(
      validateFormOptionSubsets(join([{ ...field, defaultValue: 'day-pass' }]), tables)
    ).toBeUndefined()
  })

  test('reads each entry of a multi-select defaultValue', () => {
    const field = { kind: 'table-field', column: 'extras', options: [{ value: 'locker' }] }
    expect(
      validateFormOptionSubsets(join([{ ...field, defaultValue: 'locker, parking' }]), tables)
    ).toContain("defaultValue 'parking'")
  })

  test('accepts a reference defaultValue, which names no value until the form is opened', () => {
    const field = { kind: 'table-field', column: 'plan', options: [{ value: 'day-pass' }] }
    for (const reference of ['$query.plan', '$user.plan', '$parent.plan', '$now'])
      expect(
        validateFormOptionSubsets(join([{ ...field, defaultValue: reference }]), tables)
      ).toBeUndefined()
    expect(
      validateFormOptionSubsets(join([{ ...field, defaultValue: '$plan' }]), tables)
    ).toContain("defaultValue '$plan'")
  })

  describe('a prefill on a narrowed field', () => {
    const field = { kind: 'table-field', column: 'plan', options: [{ value: 'day-pass' }] }
    const prefilled = (prefill: Readonly<Record<string, unknown>>) => [
      { name: 'join', submitTo: { table: 'memberships' }, prefill, fields: [field] as never },
    ]
    test('refuses a literal in the form prefill outside the list, naming the form, the field and the value', () => {
      const refusal = validateFormOptionSubsets(prefilled({ plan: 'founding-member' }), tables)
      for (const phrase of ["form 'join'", "field 'plan'", "prefill 'founding-member'"])
        expect(refusal).toContain(phrase)
      expect(validateFormOptionSubsets(prefilled({ plan: 'day-pass' }), tables)).toBeUndefined()
    })

    test('refuses a literal in a nested inlinePrefill of a page embedding the form, naming the page', () => {
      const refusal = validateFormOptionSubsets(join([field]), tables, embedding('founding-member'))
      for (const phrase of ["page 'home'", "form 'join'", "inlinePrefill 'founding-member'"])
        expect(refusal).toContain(phrase)
    })

    test('accepts a reference, and ignores a page embedding another form', () => {
      for (const reference of ['$query.plan', '$user.plan', '$parent.plan', '$record.plan'])
        expect(
          validateFormOptionSubsets(join([field]), tables, embedding(reference))
        ).toBeUndefined()
      expect(
        validateFormOptionSubsets(join([field]), tables, [
          {
            name: 'home',
            components: [
              { type: 'form', formRef: 'other', inlinePrefill: { prefill: { plan: 'x' } } },
            ],
          },
        ])
      ).toBeUndefined()
    })

    test('reads each entry of a multi-select prefill, as a comma list or a list', () => {
      const extras = { kind: 'table-field', column: 'extras', options: [{ value: 'locker' }] }
      const form = (value: unknown) => [
        {
          name: 'join',
          submitTo: { table: 'memberships' },
          prefill: { extras: value },
          fields: [extras] as never,
        },
      ]
      expect(validateFormOptionSubsets(form('locker, parking'), tables)).toContain(
        "prefill 'parking'"
      )
      expect(validateFormOptionSubsets(form(['locker', 'parking']), tables)).toContain(
        "prefill 'parking'"
      )
      expect(validateFormOptionSubsets(form('locker'), tables)).toBeUndefined()
    })
  })

  describe('submitTo.mapping around a narrowed column', () => {
    const narrowed = { kind: 'table-field', column: 'plan', options: [{ value: 'day-pass' }] }
    const requested = { kind: 'standalone', name: 'requested_plan' }

    test('refuses another field mapped onto the narrowed column', () => {
      const refusal = validateFormOptionSubsets(
        mapped([narrowed, requested], { requested_plan: 'plan' }),
        tables
      )
      for (const phrase of ['join', 'requested_plan', 'plan', 'options'])
        expect(refusal).toContain(phrase)
    })

    test('refuses carrying the narrowing field to another column', () => {
      const refusal = validateFormOptionSubsets(mapped([narrowed], { plan: 'extras' }), tables)
      for (const phrase of ["field 'plan'", "column 'extras'", 'options'])
        expect(refusal).toContain(phrase)
    })

    test('keeps a column whose field lists no options mappable, and an identity entry harmless', () => {
      const everyPlan = { kind: 'table-field', column: 'plan' }
      expect(
        validateFormOptionSubsets(
          mapped([everyPlan, requested], { requested_plan: 'plan' }),
          tables
        )
      ).toBeUndefined()
      expect(
        validateFormOptionSubsets(mapped([narrowed], { plan: 'plan' }), tables)
      ).toBeUndefined()
    })
  })
})
