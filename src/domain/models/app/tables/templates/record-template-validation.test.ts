/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateRecordTemplates } from './record-template-validation'
import type { RecordTemplate } from './record-template'

const tickets = (templates: readonly RecordTemplate[]) => ({
  name: 'tickets',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'status', type: 'single-select', options: ['triage', 'open'] },
    { name: 'reporter', type: 'user' },
    { name: 'reported_on', type: 'date' },
    { name: 'ref', type: 'autonumber' },
  ],
  templates,
})

const checks = {
  name: 'checks',
  fields: [
    { name: 'label', type: 'single-line-text' },
    { name: 'ticket', type: 'relationship', relatedTable: 'tickets', relationType: 'many-to-one' },
  ],
}

const verdict = (templates: readonly RecordTemplate[]) =>
  validateRecordTemplates({ tables: [tickets(templates), checks] })

describe('validateRecordTemplates', () => {
  test('accepts templates whose values and children fit the tables', () => {
    expect(
      verdict([
        {
          name: 'bug_report',
          default: true,
          values: { status: 'triage', reporter: '$currentUser', reported_on: '$today' },
          children: [{ table: 'checks', field: 'ticket', records: [{ label: 'Reproduce' }] }],
        },
      ])
    ).toBe(true)
  })

  test('refuses two templates of one name, and two defaults', () => {
    expect(verdict([{ name: 'question' }, { name: 'question' }])).toBe(
      'Table "tickets": two templates are named "question"'
    )
    expect(
      verdict([
        { name: 'a', default: true },
        { name: 'b', default: true },
      ])
    ).toBe('Table "tickets": more than one template is the default')
  })

  test('refuses an unknown or computed field', () => {
    expect(verdict([{ name: 'q', values: { severity: 'p1' } }])).toBe(
      'Template "q" of table "tickets": "severity" is not a field of the table, or is computed'
    )
    expect(verdict([{ name: 'q', values: { ref: 3 } }])).toBe(
      'Template "q" of table "tickets": "ref" is not a field of the table, or is computed'
    )
  })

  test('refuses a value a create would refuse', () => {
    expect(verdict([{ name: 'q', values: { status: 'closed' } }])).toContain(
      'Template "q" of table "tickets": the value of "status" is refused:'
    )
    expect(verdict([{ name: 'q', values: { title: '$today' } }])).toContain(
      'the value of "title" is refused: $today is written only to a date field'
    )
  })

  test('refuses a child link that does not point at the table', () => {
    expect(
      verdict([
        { name: 'q', children: [{ table: 'checks', field: 'label', records: [{ label: 'x' }] }] },
      ])
    ).toBe(
      'Template "q" of table "tickets": children.table "checks" has no field "label" linking its records to "tickets"'
    )
    expect(
      verdict([
        { name: 'q', children: [{ table: 'ghosts', field: 'ticket', records: [{ label: 'x' }] }] },
      ])
    ).toContain('children.table "ghosts" has no field "ticket"')
  })
})
