/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  accountChoiceReads,
  accountChoiceSets,
  collectFormOptionSources,
  collectFormUserColumnRoles,
  collectFormUserColumns,
  collectSubmittableSources,
  fieldOptionSource,
  mergeAccountChoices,
  optionSourceQuery,
  relationshipDefaultSource,
  rowsToOptions,
  toOption,
} from './form-option-source-service'

const programme = {
  name: 'programme',
  type: 'relationship',
  relatedTable: 'programmes',
  displayField: 'name',
}
const tables = [
  {
    name: 'enrolments',
    fields: [{ name: 'student', type: 'single-line-text' }, programme],
  },
]
const trackSource = { table: 'programmes', displayField: 'name', valueField: 'code' }

describe('relationshipDefaultSource', () => {
  test('reads the related table, labelled by the column displayField, stored by id', () => {
    expect(relationshipDefaultSource(programme)).toEqual({
      table: 'programmes',
      displayField: 'name',
      valueField: 'id',
    })
  })

  test('has nothing to offer without a displayField, or on another column type', () => {
    expect(relationshipDefaultSource({ ...programme, displayField: undefined })).toBeUndefined()
    expect(relationshipDefaultSource({ name: 'x', type: 'single-line-text' })).toBeUndefined()
  })
})

describe('fieldOptionSource', () => {
  test('a standalone field reads its own optionsSource', () => {
    expect(fieldOptionSource({ kind: 'standalone', optionsSource: trackSource }, undefined)).toBe(
      trackSource
    )
  })

  test('a relationship field prefers its override over the column default', () => {
    expect(fieldOptionSource({ kind: 'table-field', optionsSource: trackSource }, programme)).toBe(
      trackSource
    )
    expect(fieldOptionSource({ kind: 'table-field' }, programme)?.displayField).toBe('name')
  })

  test('any other column reads no table', () => {
    expect(fieldOptionSource({ kind: 'table-field' }, { name: 'student' })).toBeUndefined()
  })
})

describe('collectFormOptionSources', () => {
  test('lists every table-backed field under its submit identifier, skipping hidden ones', () => {
    const plans = collectFormOptionSources(
      {
        submitTo: { table: 'enrolments' },
        fields: [
          { kind: 'table-field', column: 'student' },
          { kind: 'table-field', column: 'programme' },
          { kind: 'standalone', name: 'track', optionsSource: trackSource },
          { kind: 'standalone', name: 'secret', hidden: true, optionsSource: trackSource },
          { kind: 'standalone', name: 'plain' },
        ],
      },
      tables
    )
    expect(plans.map((plan) => plan.field)).toEqual(['programme', 'track'])
  })

  test('is empty for a form that reads no table', () => {
    expect(
      collectFormOptionSources({ submitTo: {}, fields: [{ kind: 'standalone', name: 'a' }] }, [])
    ).toEqual([])
  })
})

const cohort = { name: 'cohort', type: 'relationship', relatedTable: 'cohorts' }
const withCohort = [{ name: 'enrolments', fields: [...tables[0]!.fields, cohort] }]
const enrolmentForm = (fields: ReadonlyArray<Record<string, unknown> & { kind: string }>) => ({
  submitTo: { table: 'enrolments' },
  fields,
})

describe('collectSubmittableSources', () => {
  test('judges a hidden field by the rows it would offer, a visible one by what it offers', () => {
    const plans = collectSubmittableSources(
      enrolmentForm([
        { kind: 'table-field', column: 'student', hidden: true },
        { kind: 'table-field', column: 'programme', hidden: true },
        { kind: 'standalone', name: 'secret', hidden: true, optionsSource: trackSource },
        { kind: 'standalone', name: 'track', optionsSource: trackSource },
      ]),
      withCohort
    )
    expect(plans).toEqual([
      {
        field: 'programme',
        source: { table: 'programmes', displayField: 'name', valueField: 'id' },
      },
      { field: 'secret', source: trackSource },
      { field: 'track', source: trackSource },
    ])
  })

  test('names a hidden relationship without a displayField by id', () => {
    expect(
      collectSubmittableSources(
        enrolmentForm([{ kind: 'table-field', column: 'cohort', hidden: true }]),
        withCohort
      )
    ).toEqual([
      { field: 'cohort', source: { table: 'cohorts', displayField: 'id', valueField: 'id' } },
    ])
  })

  test('leaves a visible relationship without a source to the load check', () => {
    expect(
      collectSubmittableSources(
        enrolmentForm([{ kind: 'table-field', column: 'cohort' }]),
        withCohort
      )
    ).toEqual([])
  })
})

describe('optionSourceQuery', () => {
  test('projects the two named columns only, live rows only, capped at the default 100', () => {
    expect(optionSourceQuery(trackSource)).toEqual({
      table: 'programmes',
      options: { fields: ['code', 'name'], pageSize: 100, liveOnly: true },
    })
  })

  test('carries filter and sort, collapses a shared column, and honours limit', () => {
    const query = optionSourceQuery({
      table: 'programmes',
      displayField: 'id',
      filter: [{ field: 'active', operator: 'eq', value: true }],
      sort: [{ field: 'name', direction: 'asc' }],
      limit: 20,
    })
    expect(query.options.fields).toEqual(['id'])
    expect(query.options.filter).toHaveLength(1)
    expect(query.options.sort).toHaveLength(1)
    expect(query.options.pageSize).toBe(20)
  })

  test('never lists more than 1000 choices, even from an undecoded config', () => {
    expect(optionSourceQuery({ ...trackSource, limit: 50_000 }).options.pageSize).toBe(1000)
  })
})

describe('toOption / rowsToOptions', () => {
  test('stringifies label and value', () => {
    expect(toOption({ id: 3, name: 'MBA' }, 'name', 'id')).toEqual({ value: '3', label: 'MBA' })
  })

  test('drops a row with no label or no value, keeping order', () => {
    const rows = [
      { code: 'A', name: 'Alpha' },
      { code: 'B', name: null },
      { code: null, name: 'Gamma' },
      { code: 'D', name: 'Delta' },
    ]
    expect(rowsToOptions(rows, trackSource)).toEqual([
      { value: 'A', label: 'Alpha' },
      { value: 'D', label: 'Delta' },
    ])
  })
})

describe('collectFormUserColumns', () => {
  const leads = [
    {
      name: 'leads',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'owner', type: 'user' },
        { name: 'reviewer', type: 'user' },
      ],
    },
  ]

  test('names the visible table fields bound to a user column', () => {
    const form = {
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field', column: 'name' },
        { kind: 'table-field', column: 'owner' },
        { kind: 'table-field', column: 'reviewer', hidden: true },
        { kind: 'standalone', name: 'note' },
      ],
    }
    expect(collectFormUserColumns(form, leads)).toEqual(['owner'])
  })

  test('names nothing when the form writes to no table', () => {
    const form = { submitTo: {}, fields: [{ kind: 'table-field', column: 'owner' }] }
    expect(collectFormUserColumns(form, leads)).toEqual([])
  })
})

describe('accountChoiceSets', () => {
  test('offers every user column the same accounts', () => {
    const accounts = [{ value: 'u1', label: 'Jonas Weber' }]
    expect(accountChoiceSets(['owner', 'reviewer'], accounts)).toEqual({
      owner: accounts,
      reviewer: accounts,
    })
  })

  test('a column with candidate roles offers only the accounts holding one, and no role leaves', () => {
    const accounts = [
      { value: 'u1', label: 'Nadia Benali', role: 'engineer' },
      { value: 'u2', label: 'Tomás Ruiz', role: 'client' },
      { value: 'u3', label: 'Nobody Yet' },
    ]
    const sets = accountChoiceSets(['lead', 'contact'], accounts, new Map([['lead', ['engineer']]]))
    expect(sets['lead']).toEqual([{ value: 'u1', label: 'Nadia Benali' }])
    expect(sets['contact']).toEqual([
      { value: 'u1', label: 'Nadia Benali' },
      { value: 'u2', label: 'Tomás Ruiz' },
      { value: 'u3', label: 'Nobody Yet' },
    ])
  })
})

describe('collectFormUserColumnRoles', () => {
  test('keys the candidate roles of each visible user column naming some', () => {
    const projects = [
      {
        name: 'projects',
        fields: [
          { name: 'lead', type: 'user', candidates: { roles: ['admin', 'engineer'] } },
          { name: 'contact', type: 'user' },
        ],
      },
    ]
    const form = {
      submitTo: { table: 'projects' },
      fields: [
        { kind: 'table-field', column: 'lead' },
        { kind: 'table-field', column: 'contact' },
      ],
    }
    expect([...collectFormUserColumnRoles(form, projects)]).toEqual([
      ['lead', ['admin', 'engineer']],
    ])
  })
})

describe('accountChoiceReads', () => {
  test('reads the whole directory once for the fields naming no candidates', () => {
    expect(accountChoiceReads(['owner', 'reviewer'], new Map())).toEqual([undefined])
  })

  test('reads each distinct candidate list once, whatever its order or repeats', () => {
    const roles = new Map([
      ['lead', ['engineer', 'admin']],
      ['second', ['admin', 'engineer', 'admin']],
      ['approver', ['admin']],
    ])
    expect(accountChoiceReads(['lead', 'second', 'approver', 'contact'], roles)).toEqual([
      ['engineer', 'admin'],
      ['admin'],
      undefined,
    ])
  })

  test('reads nothing for a form with no user field', () => {
    expect(accountChoiceReads([], new Map())).toEqual([])
  })
})

describe('mergeAccountChoices', () => {
  test('keeps each account once and orders them by label', () => {
    const merged = mergeAccountChoices([
      [
        { id: 'u2', label: 'Tomás', role: 'client' },
        { id: 'u1', label: 'Inès', role: 'admin' },
      ],
      [
        { id: 'u1', label: 'Inès', role: 'admin' },
        { id: 'u3', label: 'Nadia', role: 'engineer' },
      ],
    ])
    expect(merged.map((account) => account.id)).toEqual(['u1', 'u3', 'u2'])
  })

  test('lists a candidate the whole-directory page left out', () => {
    // The capped whole-directory read filled up with clients; the narrowed read found the engineer.
    const everyone = [{ id: 'c1', label: 'Aaron', role: 'client' }]
    const engineers = [{ id: 'e1', label: 'Zoé', role: 'engineer' }]
    const merged = mergeAccountChoices([everyone, engineers])
    const sets = accountChoiceSets(
      ['lead'],
      merged.map(({ id, label, role }) => ({ value: id, label, role })),
      new Map([['lead', ['engineer']]])
    )
    expect(sets).toEqual({ lead: [{ value: 'e1', label: 'Zoé' }] })
  })
})
