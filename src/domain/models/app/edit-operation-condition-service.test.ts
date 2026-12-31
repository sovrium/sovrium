/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts, type EntityPart } from './edit-operation-app-parts-service'
import { pageFilterOf } from './edit-operation-condition-filter-service'
import { conditionWords, recordsShown, resolveConditions } from './edit-operation-condition-service'
import type { ConditionTest } from '@/domain/models/api/config'

const DEALS = readAppParts(
  Bun.YAML.parse(`tables:
  - name: deals
    fields:
      - { name: name, label: Name, type: single-line-text }
      - { name: amount, label: Amount, type: currency }
      - { name: stage, label: Stage, type: single-select, options: [Open, Won, Lost] }
      - { name: closed_on, label: Closed on, type: date }
      - { name: owner, label: Owner, type: user }
`)
).entities[0] as EntityPart

/** What a condition on the day a deal closed is refused with. */
const summaryOf = (value: string): string => {
  const refused = resolveConditions(DEALS, [{ detail: 'Closed on', is: 'equal-to', value }])
  return 'kind' in refused && refused.kind === 'answer' ? refused.result.summary : ''
}

describe('resolveConditions', () => {
  test('reads an option in its own case, a number for money, and keeps today as the word', () => {
    const resolved = resolveConditions(DEALS, [
      { detail: 'stage', is: 'equal-to', value: 'open' },
      { detail: 'Amount', is: 'after', value: '500' },
      { detail: 'Closed on', is: 'before', value: 'Today' },
      { detail: 'Name', is: 'filled' },
    ])
    expect(Array.isArray(resolved)).toBe(true)
    const values = Array.isArray(resolved) ? resolved.map((each) => each.value) : []
    expect(values).toEqual(['Open', 500, 'today', undefined])
    expect(Array.isArray(resolved) ? conditionWords(resolved) : '').toBe(
      'Stage is Open, Amount is more than 500, Closed on is before today and Name is filled'
    )
  })

  test('a value a choice detail does not offer is refused with its choices, never the value', () => {
    const refused = resolveConditions(DEALS, [{ detail: 'Stage', is: 'equal-to', value: 'late' }])
    expect(refused).toMatchObject({
      kind: 'answer',
      result: { status: 'refused', reason: 'invalid-arguments' },
    })
    const summary = 'kind' in refused && refused.kind === 'answer' ? refused.result.summary : ''
    expect(summary).toContain('Open, Won and Lost')
    expect(summary).not.toMatch(/"value":\s*"late"/)
    // The condition asked, with a choice it has, and no other one beside it.
    expect(summary).toContain('{"detail": "Stage", "is": "equal-to", "value": "Open"}')
    expect(summary.match(/"detail"/g)).toHaveLength(1)
  })

  test('a detail the kind of thing lacks is refused with the nearest one', () => {
    const refused = resolveConditions(DEALS, [{ detail: 'Stag', is: 'equal-to', value: 'Open' }])
    expect(refused).toMatchObject({
      kind: 'answer',
      result: { status: 'refused', reason: 'unknown-name', suggestions: ['Stage'] },
    })
  })

  test('a value a date cannot hold is refused with the date before today, never the value', () => {
    const refused = resolveConditions(DEALS, [
      { detail: 'Closed on', is: 'equal-to', value: 'before today' },
    ])
    const summary = 'kind' in refused && refused.kind === 'answer' ? refused.result.summary : ''
    expect(summary).toContain('{"detail":"Closed on","is":"before","value":"today"}')
    expect(summary).not.toContain('before today"')
    expect(
      Array.isArray(
        resolveConditions(DEALS, [{ detail: 'Closed on', is: 'after', value: '2026-01-31' }])
      )
    ).toBe(true)
  })

  test('a value saying how long ago is refused with the test it means, or with both', () => {
    expect(summaryOf('more than 30 days ago')).toContain(
      '{"detail":"Closed on","is":"before","value":"30 days ago"}'
    )
    expect(summaryOf('> 30 days ago')).toContain('can mean two things')
  })

  test('a comparison without a value is refused, showing the condition with one', () => {
    const refused = resolveConditions(DEALS, [{ detail: 'Stage', is: 'equal-to' }])
    expect(refused).toMatchObject({ result: { reason: 'invalid-arguments' } })
  })
})

const filterOf = (conditions: Parameters<typeof resolveConditions>[1]) => {
  const resolved = resolveConditions(DEALS, conditions)
  return Array.isArray(resolved) ? pageFilterOf(resolved) : resolved
}

describe('pageFilterOf', () => {
  test('"this month" is its two bounds, "today" the day, "me" the reader', () => {
    expect(
      filterOf([
        { detail: 'Closed on', is: 'equal-to', value: 'This month' },
        { detail: 'Owner', is: 'equal-to', value: 'me' },
      ])
    ).toEqual([
      { field: 'closed_on', operator: 'gte', value: '$startOfMonth' },
      { field: 'closed_on', operator: 'lt', value: '$startOfNextMonth' },
      { field: 'owner', operator: 'eq', value: '$currentUser.id' },
    ])
    expect(filterOf([{ detail: 'Closed on', is: 'before', value: 'today' }])).toEqual([
      { field: 'closed_on', operator: 'lt', value: '$today' },
    ])
  })

  test('a span a page cannot read is refused, naming the words it reads', () => {
    expect(filterOf([{ detail: 'Closed on', is: 'equal-to', value: 'this week' }])).toMatchObject({
      result: { status: 'refused', reason: 'invalid-arguments' },
    })
  })
})

const shown = (is: ConditionTest, value: string) =>
  recordsShown(DEALS, [{ detail: 'Closed on', is, value }])

describe('recordsShown', () => {
  test('says the days counted, and a run of days as one a day is in', () => {
    expect(recordsShown(DEALS)).toBe('Deals')
    expect(shown('before', '1 month ago')).toBe('Deals where Closed on is before 30 days ago')
    expect(shown('equal-to', 'next 7 days')).toBe('Deals where Closed on is in the next 7 days')
    expect(shown('equal-to', 'ce mois-ci')).toBe('Deals where Closed on is this month')
  })
})

describe('resolveConditions: a word said in French', () => {
  test("reads aujourd'hui as today, with either apostrophe", () => {
    for (const said of ["aujourd'hui", 'Aujourd\u2019hui']) {
      const resolved = resolveConditions(DEALS, [
        { detail: 'Closed on', is: 'before', value: said },
      ])
      expect(Array.isArray(resolved) ? resolved[0]?.value : resolved).toBe('today')
    }
  })
})
