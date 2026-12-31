/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import { planWhereIs } from './edit-operation-find-plan-service'
import type { EditPlan, PlanInput } from './edit-operation-plan-service'

const TEXT = `name: atelier
tables:
  - id: 1
    name: clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text }
      - { id: 2, name: email, label: Email, type: email }
  - id: 2
    name: invoices
    fields:
      - { id: 1, name: reference, label: Reference, type: single-line-text }
      - { id: 2, name: amount, label: Amount, type: currency, currency: EUR }
      - { id: 3, name: status, label: Status, type: single-select, options: [Draft, Paid] }
    permissions:
      read: authenticated
pages:
  - name: invoices
    path: /invoices
    components:
      - type: table
        dataSource:
          table: invoices
`

const inputOf = (text: string): PlanInput => ({
  text,
  parts: readAppParts(Bun.YAML.parse(text)),
  roles: ['admin', 'member', 'viewer'],
  signIn: true,
})

const INPUT = inputOf(TEXT)

/** The answer a plan gives without writing. */
const answered = (plan: EditPlan) => {
  expect(plan.kind).toBe('answer')
  return plan.kind === 'answer' ? plan.result : undefined
}

describe('planWhereIs', () => {
  test('find a kind of thing and the page that shows it', () => {
    expect(answered(planWhereIs(INPUT, { query: 'invoice' }))).toMatchObject({
      status: 'found',
      places: [
        { kind: 'entity', name: 'Invoices', showMe: '/invoices' },
        { kind: 'page', showMe: '/invoices' },
      ],
    })
  })

  test('find a detail by its label, naming the kind of thing it belongs to', () => {
    expect(answered(planWhereIs(INPUT, { query: 'amount' }))).toMatchObject({
      places: [{ kind: 'field', name: 'Amount', entity: 'Invoices' }],
    })
  })

  test('find a choice, and a name said with the word for what it is beside it', () => {
    expect(answered(planWhereIs(INPUT, { query: 'Paid' }))).toMatchObject({
      summary: 'Paid is a choice of Status in Invoices, shown on /invoices.',
      places: [{ kind: 'field', name: 'Status', entity: 'Invoices', showMe: '/invoices' }],
    })
    expect(answered(planWhereIs(INPUT, { query: 'the invoices page' }))).toMatchObject({
      places: [{ kind: 'page', name: 'Invoices', showMe: '/invoices' }],
    })
  })

  test('offer the nearest name for a misspelt search', () => {
    expect(answered(planWhereIs(INPUT, { query: 'invocies' }))).toMatchObject({
      status: 'refused',
      reason: 'unknown-name',
      suggestions: ['Invoices'],
    })
  })

  test('answer a name nothing resembles with the details and both ways on', () => {
    const result = answered(planWhereIs(INPUT, { query: 'sound engineer' }))
    expect(result).toMatchObject({ status: 'found', places: [] })
    expect(result?.summary).toBe(
      'Nothing in this app is called "sound engineer" yet. In the app: Clients (Company, Email), Invoices (Reference, Amount, Status). To show only some records, call add_page with "if" on one of their details; to record it on a kind of thing, add it there as a detail with add_field (a name is text); to keep track of a new kind of thing, add_entities. Nothing was changed.'
    )
  })

  test('name kinds of thing while the summary fits, counting the rest', () => {
    const tables = Array.from(
      { length: 60 },
      (_, index) =>
        `  - { id: ${index + 1}, name: kind_number_${index + 1}, fields: [{ id: 1, name: name, type: single-line-text }] }`
    )
    const many = inputOf(`name: many\ntables:\n${tables.join('\n')}\n`)
    const summary = answered(planWhereIs(many, { query: 'sound engineer' }))?.summary ?? ''
    expect(new TextEncoder().encode(summary).length).toBeLessThanOrEqual(500)
    expect(summary).toMatch(/, and \d+ more\. To show only some records/)
    expect(summary).toContain('Kind number 1, Kind number 2,')
    expect(summary.endsWith('Nothing was changed.')).toBe(true)
  })

  test('point an app that tracks nothing to a kind of thing of its own', () => {
    const empty = inputOf('name: empty\n')
    expect(answered(planWhereIs(empty, { query: 'sound engineer' }))?.summary).toBe(
      'Nothing in this app is called "sound engineer" yet. It tracks nothing yet: add it as a kind of thing with add_entities. Nothing was changed.'
    )
  })
})
