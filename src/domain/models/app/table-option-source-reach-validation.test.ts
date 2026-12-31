/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MAX_REACH_DEPTH,
  resolveChoiceColumnSources,
  roleHiddenByDefaultReadRules,
} from './table-option-source-reach-validation'

const programmes = {
  name: 'programmes',
  fields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'coordinator_email', type: 'email' },
  ],
  permissions: { fields: [] },
}
const mentors = { name: 'mentors', fields: [{ name: 'email', type: 'email' }] }
const cohorts = {
  name: 'cohorts',
  fields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'programme', type: 'relationship', relatedTable: 'programmes' },
    { name: 'mentors', type: 'relationship', relatedTable: 'mentors' },
    { name: 'phone', type: 'phone-number' },
    {
      name: 'email_lookup',
      type: 'lookup',
      relationshipField: 'programme',
      relatedField: 'coordinator_email',
    },
    { name: 'mentor_emails', type: 'rollup', relationshipField: 'mentors', relatedField: 'email' },
    { name: 'label', type: 'formula', formula: "name || ' · ' || phone" },
    { name: 'relabel', type: 'formula', formula: 'UPPER(label)' },
  ],
}
const tables = [programmes, mentors, cohorts]

const reached = (table: string, field: string, from = tables) =>
  resolveChoiceColumnSources(table, field, from).columns.map((c) => `${c.table}.${c.field}`)

describe('resolveChoiceColumnSources', () => {
  test('a plain column reaches only itself', () => {
    expect(reached('cohorts', 'name')).toEqual(['cohorts.name'])
  })

  test('a lookup reaches the related column it repeats', () => {
    expect(reached('cohorts', 'email_lookup')).toEqual([
      'cohorts.email_lookup',
      'programmes.coordinator_email',
    ])
  })

  test('a rollup reaches the related column it aggregates', () => {
    expect(reached('cohorts', 'mentor_emails')).toEqual(['cohorts.mentor_emails', 'mentors.email'])
  })

  test('a formula reaches every column it names, and follows a formula over a formula', () => {
    expect(reached('cohorts', 'relabel')).toEqual([
      'cohorts.relabel',
      'cohorts.label',
      'cohorts.name',
      'cohorts.phone',
    ])
  })

  test('a formula reaches a column it names in double quotes, in braces or in another case', () => {
    const notes = {
      name: 'n',
      fields: [
        { name: 'Secret', type: 'single-line-text' },
        { name: 'code', type: 'single-line-text' },
        { name: 'shown', type: 'formula', formula: 'UPPER("secret") || {CODE}' },
      ],
    }
    expect(resolveChoiceColumnSources('n', 'shown', [notes]).columns.map((c) => c.field)).toEqual([
      'shown',
      'Secret',
      'code',
    ])
  })

  test('a formula cycle ends', () => {
    const cyclic = {
      name: 't',
      fields: [
        { name: 'a', type: 'formula', formula: 'b + 1' },
        { name: 'b', type: 'formula', formula: 'a + 1' },
      ],
    }
    const result = resolveChoiceColumnSources('t', 'a', [cyclic])
    expect(result.truncated).toBe(false)
    expect(result.columns.map((c) => c.field)).toEqual(['a', 'b'])
  })

  test('a chain deeper than the bound is reported truncated', () => {
    const chain = {
      name: 'deep',
      fields: Array.from({ length: MAX_REACH_DEPTH + 3 }, (_, index) => ({
        name: `c${index}`,
        type: 'formula',
        formula: `c${index + 1} + 1`,
      })),
    }
    expect(resolveChoiceColumnSources('deep', 'c0', [chain]).truncated).toBe(true)
  })

  test('a lookup of a lookup reaches through both hops', () => {
    const terms = {
      name: 'terms',
      fields: [
        { name: 'cohort', type: 'relationship', relatedTable: 'cohorts' },
        {
          name: 'cohort_email',
          type: 'lookup',
          relationshipField: 'cohort',
          relatedField: 'email_lookup',
        },
      ],
    }
    expect(reached('terms', 'cohort_email', [...tables, terms])).toEqual([
      'terms.cohort_email',
      'cohorts.email_lookup',
      'programmes.coordinator_email',
    ])
  })

  test('a formula over a column named like a SQL keyword still reaches it', () => {
    const notes = {
      name: 'notes',
      fields: [
        { name: 'text', type: 'long-text' },
        { name: 'date', type: 'date' },
        { name: 'excerpt', type: 'formula', formula: 'LEFT(text, 20) || \' \' || "date"' },
      ],
    }
    expect(reached('notes', 'excerpt', [notes])).toEqual([
      'notes.excerpt',
      'notes.text',
      'notes.date',
    ])
  })

  test('a lookup over an undeclared relationship reaches nothing further', () => {
    expect(reached('cohorts', 'ghost', [cohorts])).toEqual(['cohorts.ghost'])
  })
})

describe('roleHiddenByDefaultReadRules', () => {
  const tutors = {
    name: 'tutors',
    fields: [
      { name: 'name', type: 'single-line-text' },
      { name: 'speciality', type: 'single-line-text' },
      { name: 'salary', type: 'currency' },
    ],
  }

  test('a table without permissions.fields is held to the built-in defaults', () => {
    const app = { tables: [tutors] }
    expect(roleHiddenByDefaultReadRules(app, 'tutors', 'salary', ['member', 'viewer'])).toBe(
      'member'
    )
    expect(roleHiddenByDefaultReadRules(app, 'tutors', 'speciality', ['member', 'viewer'])).toBe(
      'viewer'
    )
    expect(
      roleHiddenByDefaultReadRules(app, 'tutors', 'name', ['member', 'viewer'])
    ).toBeUndefined()
    expect(roleHiddenByDefaultReadRules(app, 'tutors', 'id', ['member', 'viewer'])).toBeUndefined()
  })

  test('only the roles asked about count', () => {
    expect(
      roleHiddenByDefaultReadRules({ tables: [tutors] }, 'tutors', 'speciality', ['member'])
    ).toBeUndefined()
  })

  test('declaring permissions.fields replaces the defaults', () => {
    const declared = { ...tutors, permissions: { fields: [] } }
    expect(
      roleHiddenByDefaultReadRules({ tables: [declared] }, 'tutors', 'salary', ['member', 'viewer'])
    ).toBeUndefined()
  })
})
