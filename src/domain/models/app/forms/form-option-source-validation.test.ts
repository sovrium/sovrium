/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormOptionSources } from './form-option-source-validation'

const programmes = {
  name: 'programmes',
  fields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'code', type: 'single-line-text' },
    { name: 'internal_budget', type: 'single-line-text' },
    { name: 'coordinator_email', type: 'email' },
  ],
  permissions: { fields: [{ field: 'internal_budget', read: ['admin'] }] },
}
const relationship = {
  name: 'programme',
  type: 'relationship',
  relatedTable: 'programmes',
  displayField: 'name',
}
const enrolments = {
  name: 'enrolments',
  fields: [{ name: 'student', type: 'single-line-text' }, relationship],
}

const appWith = (
  fields: ReadonlyArray<Record<string, unknown>>,
  extra: { readonly access?: { readonly require: unknown }; readonly tables?: unknown } = {}
) =>
  ({
    tables: (extra.tables ?? [programmes, enrolments]) as never,
    forms: [
      {
        name: 'enrol',
        submitTo: { table: 'enrolments' },
        ...(extra.access !== undefined ? { access: extra.access } : {}),
        fields: fields as never,
      },
    ],
  }) as const

const track = (optionsSource: Record<string, unknown>, rest: Record<string, unknown> = {}) => ({
  kind: 'standalone',
  name: 'track',
  inputType: 'select',
  optionsSource,
  ...rest,
})

describe('validateFormOptionSources — accepted', () => {
  test('a standalone select and a relationship field over named, plain columns', () => {
    expect(
      validateFormOptionSources(
        appWith([
          { kind: 'table-field', column: 'programme' },
          track({ table: 'programmes', displayField: 'name', valueField: 'code' }),
        ])
      )
    ).toBeUndefined()
  })

  test('a hidden relationship field with no displayField (a hidden prefill)', () => {
    const noDisplay = { ...enrolments, fields: [{ ...relationship, displayField: undefined }] }
    expect(
      validateFormOptionSources(
        appWith([{ kind: 'table-field', column: 'programme', hidden: true }], {
          tables: [programmes, noDisplay],
        })
      )
    ).toBeUndefined()
  })

  test('a $currentUser filter once the form requires a signed-in visitor', () => {
    const source = {
      table: 'programmes',
      displayField: 'name',
      filter: [{ field: 'code', operator: 'eq', value: '$currentUser.id' }],
    }
    expect(
      validateFormOptionSources(appWith([track(source)], { access: { require: 'authenticated' } }))
    ).toBeUndefined()
  })
})

describe('validateFormOptionSources — structural refusals name the form and the field', () => {
  test('options and optionsSource together', () => {
    expect(
      validateFormOptionSources(
        appWith([
          track({ table: 'programmes', displayField: 'name' }, { options: [{ value: 'a' }] }),
        ])
      )
    ).toMatch(/enrol.*track.*mutually exclusive/)
  })

  test('an unknown table, and an unknown displayField', () => {
    expect(
      validateFormOptionSources(appWith([track({ table: 'programs', displayField: 'name' })]))
    ).toMatch(/enrol.*track.*programs/)
    expect(
      validateFormOptionSources(appWith([track({ table: 'programmes', displayField: 'title' })]))
    ).toMatch(/enrol.*track.*title.*programmes/)
  })

  test('optionsSource on an input that offers no choices', () => {
    expect(
      validateFormOptionSources(
        appWith([track({ table: 'programmes', displayField: 'name' }, { inputType: 'short-text' })])
      )
    ).toMatch(/enrol.*track.*optionsSource.*short-text/)
  })

  test('optionsSource on a table-field whose column is not a relationship', () => {
    expect(
      validateFormOptionSources(
        appWith([
          {
            kind: 'table-field',
            column: 'student',
            optionsSource: { table: 'programmes', displayField: 'name' },
          },
        ])
      )
    ).toMatch(/enrol.*student.*relationship column/)
  })

  test('a visible relationship field with nothing to label its choices with', () => {
    const noDisplay = { ...enrolments, fields: [{ ...relationship, displayField: undefined }] }
    expect(
      validateFormOptionSources(
        appWith([{ kind: 'table-field', column: 'programme' }], {
          tables: [programmes, noDisplay],
        })
      )
    ).toMatch(/enrol.*programme.*displayField/)
  })
})

describe('validateFormOptionSources — exposure refusals', () => {
  test('a read-restricted displayField', () => {
    expect(
      validateFormOptionSources(
        appWith([track({ table: 'programmes', displayField: 'internal_budget' })])
      )
    ).toMatch(/enrol.*track.*internal_budget.*read/)
  })

  test('a sensitive column, as the label or as the stored value', () => {
    expect(
      validateFormOptionSources(
        appWith([track({ table: 'programmes', displayField: 'coordinator_email' })])
      )
    ).toMatch(/enrol.*track.*coordinator_email.*email/)
    expect(
      validateFormOptionSources(
        appWith([
          track({ table: 'programmes', displayField: 'name', valueField: 'coordinator_email' }),
        ])
      )
    ).toMatch(/valueField 'coordinator_email'/)
  })

  test('a write-only column, even on a form only admins may open', () => {
    const withSecret = {
      ...programmes,
      fields: [
        ...programmes.fields,
        { name: 'api_token', type: 'single-line-text', writeOnly: true },
      ],
    }
    expect(
      validateFormOptionSources(
        appWith([track({ table: 'programmes', displayField: 'name', valueField: 'api_token' })], {
          access: { require: ['admin'] },
          tables: [withSecret, enrolments],
        })
      )
    ).toMatch(/valueField 'api_token'.*write-only/)
  })

  test('the column default of a relationship is held to the same rule', () => {
    const emailLabel = {
      ...enrolments,
      fields: [{ ...relationship, displayField: 'coordinator_email' }],
    }
    expect(
      validateFormOptionSources(
        appWith([{ kind: 'table-field', column: 'programme' }], {
          tables: [programmes, emailLabel],
        })
      )
    ).toMatch(/enrol.*programme.*coordinator_email/)
  })

  test('a $currentUser filter on a public form, in either spelling', () => {
    const stringRef = [{ field: 'code', operator: 'eq', value: '$currentUser.id' }]
    const objectRef = [
      { field: 'code', operator: 'eq', value: { kind: 'currentUser', path: { kind: 'scalar' } } },
    ]
    for (const filter of [stringRef, objectRef]) {
      expect(
        validateFormOptionSources(
          appWith([track({ table: 'programmes', displayField: 'name', filter })])
        )
      ).toMatch(/enrol.*track.*\$currentUser/)
    }
    expect(
      validateFormOptionSources(
        appWith([track({ table: 'programmes', displayField: 'name', filter: stringRef })], {
          access: { require: 'all' },
        })
      )
    ).toMatch(/\$currentUser/)
  })

  test('a public form whose filter names the reader in another spelling, or inside a list', () => {
    for (const value of ['$CurrentUser.id', ' $currentUser.id', ['a', '$currentUser.email']]) {
      const filter = [{ field: 'code', operator: 'in', value }]
      expect(
        validateFormOptionSources(
          appWith([track({ table: 'programmes', displayField: 'name', filter })])
        ),
        JSON.stringify(value)
      ).toMatch(/enrol.*track.*\$currentUser/)
    }
  })
})

describe('validateFormOptionSources — the columns a computed column reaches', () => {
  const cohorts = {
    name: 'cohorts',
    fields: [
      { name: 'name', type: 'single-line-text' },
      { name: 'programme', type: 'relationship', relatedTable: 'programmes' },
      { name: 'phone', type: 'phone-number' },
      {
        name: 'programme_name',
        type: 'lookup',
        relationshipField: 'programme',
        relatedField: 'name',
      },
      {
        name: 'email_lookup',
        type: 'lookup',
        relationshipField: 'programme',
        relatedField: 'coordinator_email',
      },
      {
        name: 'budget_lookup',
        type: 'lookup',
        relationshipField: 'programme',
        relatedField: 'internal_budget',
      },
      { name: 'with_phone', type: 'formula', formula: "name || ' ' || phone" },
    ],
    permissions: { fields: [] },
  }
  const tables = [programmes, enrolments, cohorts]
  const pick = (displayField: string, valueField?: string) =>
    validateFormOptionSources(
      appWith([track({ table: 'cohorts', displayField, ...(valueField ? { valueField } : {}) })], {
        tables,
      })
    )

  test('a lookup of a plain column is accepted', () => {
    expect(pick('programme_name')).toBeUndefined()
  })

  test('a lookup of an email column is refused as a label or a value, naming both columns', () => {
    expect(pick('email_lookup')).toMatch(/email_lookup.*programmes\.coordinator_email.*sensitive/)
    expect(pick('name', 'email_lookup')).toMatch(/valueField 'email_lookup'/)
  })

  test('a lookup of a read-restricted column is refused', () => {
    expect(pick('budget_lookup')).toMatch(/budget_lookup.*internal_budget.*read-restricted/)
  })

  test('a formula naming a phone column is refused', () => {
    expect(pick('with_phone')).toMatch(/with_phone.*cohorts\.phone.*phone-number/)
  })
})

describe('validateFormOptionSources — the built-in default read rules', () => {
  const tutors = {
    name: 'tutors',
    fields: [
      { name: 'name', type: 'single-line-text' },
      { name: 'speciality', type: 'single-line-text' },
      { name: 'salary', type: 'currency' },
    ],
  }
  const pick = (displayField: string, access?: { readonly require: unknown }, table = tutors) =>
    validateFormOptionSources(
      appWith([track({ table: 'tutors', displayField })], {
        tables: [programmes, enrolments, table],
        ...(access === undefined ? {} : { access }),
      })
    )

  test('a column hidden from a member or a viewer is refused on a public form', () => {
    expect(pick('salary')).toMatch(/salary.*'member'.*default/)
    expect(pick('speciality')).toMatch(/speciality.*'viewer'.*default/)
    expect(pick('name')).toBeUndefined()
  })

  test('a form only admins may open is not held to the member and viewer defaults', () => {
    expect(pick('speciality', { require: ['admin'] })).toBeUndefined()
    expect(pick('speciality', { require: ['viewer'] })).toMatch(/'viewer'.*default/)
  })

  test('a form a group may open is held to both defaults, whatever its members roles', () => {
    expect(pick('speciality', { require: ['group:staff'] })).toMatch(/'viewer'.*default/)
    expect(pick('salary', { require: ['admin', 'group:staff'] })).toMatch(/'member'.*default/)
  })

  test('the refusal spells the one-line grant that settles it', () => {
    expect(pick('speciality')).toContain(
      "permissions: { fields: [{ field: 'speciality', read: 'all' }] }"
    )
  })

  test('a table that declares its own permissions.fields replaces the defaults', () => {
    const declared = { ...tutors, permissions: { fields: [{ field: 'salary', read: ['admin'] }] } }
    expect(pick('speciality', undefined, declared)).toBeUndefined()
    expect(pick('salary', undefined, declared)).toMatch(/read-restricted/)
  })

  test('a relationship field default choices are held to the same rules', () => {
    const rel = { ...relationship, relatedTable: 'tutors', displayField: 'speciality' }
    expect(
      validateFormOptionSources(
        appWith([{ kind: 'table-field', column: 'programme' }], {
          tables: [tutors, { ...enrolments, fields: [{ name: 'student' }, rel] }],
        })
      )
    ).toMatch(/programme.*speciality.*default/)
  })
})

/** The enrolment form, its `track` choice filed into the programme link. */
const mappedInto = (optionsSource: Record<string, unknown>) =>
  ({
    tables: [programmes, enrolments] as never,
    forms: [
      {
        name: 'enrol',
        submitTo: { table: 'enrolments', mapping: { track: 'programme' } },
        fields: [track(optionsSource)] as never,
      },
    ],
  }) as const

describe('validateFormOptionSources — a question the mapping files into a link', () => {
  test("reads the link's related table and values its choices by id", () => {
    expect(
      validateFormOptionSources(mappedInto({ table: 'programmes', displayField: 'name' }))
    ).toBeUndefined()
    expect(
      validateFormOptionSources(
        mappedInto({ table: 'programmes', displayField: 'name', valueField: 'id' })
      )
    ).toBeUndefined()
  })

  test('another table, or choices valued by another field, are refused naming the form', () => {
    const refusal =
      'form "enrol": "track" is mapped into the link "enrolments.programme", so its optionsSource must read "programmes" and value its choices by id'
    expect(
      validateFormOptionSources(
        mappedInto({ table: 'programmes', displayField: 'name', valueField: 'code' })
      )
    ).toBe(refusal)
    expect(
      validateFormOptionSources(mappedInto({ table: 'enrolments', displayField: 'student' }))
    ).toBe(refusal)
  })
})
