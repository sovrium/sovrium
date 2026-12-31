/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { relativeDateClockAt } from '@/domain/models/app/pages/components/relative-date-filter'
import { renderDocumentTemplate } from '@/infrastructure/templates/document-template-engine'
import {
  isTemplateHelper,
  renderTemplate,
  renderTemplateFor,
} from '@/infrastructure/templates/template-engine'
import {
  anyRecordEntryMayMatch,
  evaluateRecordTriggerCondition,
  judgeRecordAutomations,
  watchFieldsChanged,
} from './record-trigger-filters'
import type { TemplateRenderer } from '@/application/ports/services/template-engine'
import type { App } from '@/domain/models/app'
import type { ConditionGroup } from '@/domain/models/app/automations/conditions'

/** The production engine: these tests pin the resolvers' contract with it. */
const templates: TemplateRenderer = {
  render: renderTemplate,
  renderFor: renderTemplateFor,
  renderDocument: renderDocumentTemplate,
  isHelper: isTemplateHelper,
}

const app = {
  name: 'watch-fields',
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'views', type: 'number' },
        { id: 2, name: 'noted', type: 'single-line-text' },
      ],
    },
  ],
} as unknown as App

const changed = (
  previousRecord: Readonly<Record<string, unknown>> | undefined,
  record: Readonly<Record<string, unknown>>
): boolean =>
  watchFieldsChanged({ app, tableName: 'articles', watchFields: ['views'], record, previousRecord })

describe('watchFieldsChanged', () => {
  test('a raw numeric string and the same typed number are the same value', () => {
    expect(changed({ id: 1, views: '1', noted: null }, { id: 1, views: 1, noted: 'yes' })).toBe(
      false
    )
  })

  test('a watched number that moved is a change, whatever shape either side arrives in', () => {
    expect(changed({ id: 1, views: '1' }, { id: 1, views: 2 })).toBe(true)
    expect(changed({ id: 1, views: 1 }, { id: 1, views: '2' })).toBe(true)
  })

  test('a change to a column nobody watches is no change', () => {
    expect(changed({ id: 1, views: 3, noted: 'no' }, { id: 1, views: 3, noted: 'yes' })).toBe(false)
  })

  test('no previous row cannot be diffed, so the trigger fires', () => {
    expect(changed(undefined, { id: 1, views: 1 })).toBe(true)
  })
})

describe('evaluateRecordTriggerCondition', () => {
  const becamePaid = {
    conditions: [
      { field: '{{trigger.data.record.status}}', operator: 'equals', value: 'paid' },
      { field: '{{trigger.data.previousRecord.status}}', operator: 'notEquals', value: 'paid' },
    ],
  } as unknown as ConditionGroup

  test('a condition on the previous row names a transition, not a state', () => {
    expect(
      evaluateRecordTriggerCondition(templates, becamePaid, { status: 'paid' }, { status: 'sent' })
    ).toBe(true)
    expect(
      evaluateRecordTriggerCondition(templates, becamePaid, { status: 'paid' }, { status: 'paid' })
    ).toBe(false)
  })

  test('the short form {{previousRecord.<field>}} reads the same row', () => {
    const wasDraft = {
      conditions: [{ field: '{{previousRecord.status}}', operator: 'equals', value: 'draft' }],
    } as unknown as ConditionGroup
    expect(
      evaluateRecordTriggerCondition(templates, wasDraft, { status: 'sent' }, { status: 'draft' })
    ).toBe(true)
  })

  test('with no previous row (create, delete) the previous value is empty', () => {
    expect(evaluateRecordTriggerCondition(templates, becamePaid, { status: 'paid' })).toBe(true)
    const wasDraft = {
      conditions: [
        { field: '{{trigger.data.previousRecord.status}}', operator: 'equals', value: 'draft' },
      ],
    } as unknown as ConditionGroup
    expect(evaluateRecordTriggerCondition(templates, wasDraft, { status: 'draft' })).toBe(false)
  })

  test('a literal column name still reads the row after the event', () => {
    const isPaid = {
      conditions: [{ field: 'status', operator: 'equals', value: 'paid' }],
    } as unknown as ConditionGroup
    expect(
      evaluateRecordTriggerCondition(templates, isPaid, { status: 'paid' }, { status: 'sent' })
    ).toBe(true)
  })
})

/** Whether one condition on `field`, a column or a reference to one, holds for `row`. */
const holds = (
  field: string,
  operator: string,
  value: unknown,
  row: Readonly<Record<string, unknown>>
): boolean =>
  evaluateRecordTriggerCondition(
    templates,
    {
      conditions: [{ field, operator, value }],
    } as unknown as ConditionGroup,
    row
  )

describe('a condition on the value the row holds', () => {
  test('an amount named by its column compares as a number with a number', () => {
    expect(holds('amount', 'greaterThan', 1000, { amount: 900 })).toBe(false)
    expect(holds('amount', 'greaterThan', 1000, { amount: 1200 })).toBe(true)
    expect(holds('amount', 'lessThan', 1000, { amount: null })).toBe(false)
  })

  test('kept on purpose: an amount named by a reference compares as text, 900 after 1000', () => {
    for (const field of ['{{trigger.data.record.amount}}', '{{record.amount}}'])
      expect(holds(field, 'greaterThan', 1000, { amount: 900 })).toBe(true)
  })

  test('kept on purpose: an amount named by its column compares as text with a number in quotes', () => {
    expect(holds('amount', 'greaterThan', '1000', { amount: 900 })).toBe(true)
  })

  test('kept on purpose: an empty value named by a reference is a text, before any other and in no list', () => {
    for (const amount of [null, undefined, '']) {
      expect(holds('{{trigger.data.record.amount}}', 'lessThan', 1000, { amount })).toBe(true)
      expect(holds('{{trigger.data.record.amount}}', 'notIn', ['Won'], { amount })).toBe(true)
    }
    expect(holds('amount', 'lessThan', 1000, { amount: null })).toBe(false)
    expect(holds('amount', 'notIn', ['Won'], { amount: null })).toBe(false)
  })

  test('false is a box answered no, never one nobody set nor an amount of zero', () => {
    expect(holds('refused', 'equals', false, { refused: false })).toBe(true)
    for (const refused of [true, null, undefined])
      expect(holds('refused', 'equals', false, { refused })).toBe(false)
    expect(holds('refused', 'equals', true, { refused: true })).toBe(true)
    expect(holds('amount', 'equals', false, { amount: 0 })).toBe(false)
  })
})

/** Whether a call written with `row` starts the automation on 27 December in Paris. */
const startsToday = (
  condition: Readonly<Record<string, unknown>>,
  row: Record<string, unknown>
) => {
  const app = {
    name: 'calls',
    tables: [
      {
        ...{ id: 1, name: 'calls' },
        fields: [
          { id: 1, name: 'due', type: 'date' },
          { id: 2, name: 'called_at', type: 'datetime' },
          { id: 3, name: 'late', type: 'formula', formula: 'due < TODAY()', resultType: 'boolean' },
          { id: 4, name: 'length', type: 'integer' },
          { id: 5, name: 'weight', type: 'decimal' },
          { id: 6, name: 'price', type: 'currency', currency: 'EUR' },
          { id: 7, name: 'owed', type: 'formula', formula: 'price * 2', resultType: 'number' },
          { id: 8, name: 'note', type: 'single-line-text' },
        ],
      },
    ],
    automations: [
      {
        name: 'remind',
        triggers: [
          {
            ...{ type: 'record', table: 'calls', events: ['create'] },
            condition: { conditions: [condition] },
          },
        ],
        actions: [],
      },
    ],
  } as unknown as App
  const input = {
    ...{ app, tableName: 'calls', event: 'create' as const, record: row },
    ...{ previousRecord: undefined, pausedNames: new Set<string>(), dialect: 'sqlite' as const },
    clock: relativeDateClockAt(new Date('2026-12-27T09:00:00Z'), 'Europe/Paris'),
  }
  return (
    judgeRecordAutomations(input, { record: row, previousRecord: undefined, templates }).matches
      .length === 1
  )
}

describe('a relative date in the condition of a record trigger', () => {
  test('is the day it names on a date, and the instant that day begins on a date and time', () => {
    const due = { field: '{{trigger.data.record.due}}', operator: 'equals', value: '$today+2d' }
    expect(startsToday(due, { due: '2026-12-29' })).toBe(true)
    expect(startsToday(due, { due: '2026-12-28' })).toBe(false)
    const today = { field: 'called_at', operator: 'greaterThanOrEqual', value: '$today' }
    expect(startsToday(today, { called_at: '2026-12-26T23:30:00.000Z' })).toBe(true)
    expect(startsToday(today, { called_at: '2026-12-26T22:30:00.000Z' })).toBe(false)
    expect(startsToday(today, { called_at: null })).toBe(false)
  })

  test('an empty date is before and after no relative date, in both forms', () => {
    for (const field of ['due', '{{trigger.data.record.due}}', '{{record.due}}'])
      for (const operator of ['lessThan', 'lessThanOrEqual', 'greaterThan', 'greaterThanOrEqual'])
        expect(startsToday({ field, operator, value: '$today' }, { due: null })).toBe(false)
  })

  test('is plain text when it only starts like one: compared letter by letter, as it was', () => {
    const due = { field: '{{trigger.data.record.due}}', operator: 'equals', value: '$today+1m' }
    expect(startsToday(due, { due: '2027-01-27' })).toBe(false)
    expect(startsToday(due, { due: '$today+1m' })).toBe(true)
    const before = { ...due, operator: 'lessThan' }
    // "2027" comes after "$", and a missing day is the empty text, which comes before it.
    expect(startsToday(before, { due: '2027-01-27' })).toBe(false)
    expect(startsToday(before, { due: null })).toBe(true)
  })
})

describe('a worked out yes or no in the condition of a record trigger', () => {
  test('reads as what it gives on both engines, and no other field does', () => {
    for (const written of [(name: string) => name, (name: string) => `{{record.${name}}}`]) {
      const late = { field: written('late'), operator: 'equals', value: false }
      for (const held of [0, false]) expect(startsToday(late, { late: held })).toBe(true)
      for (const held of [1, true, null]) expect(startsToday(late, { late: held })).toBe(false)
      expect(startsToday({ ...late, value: true }, { late: 1 })).toBe(true)
      expect(startsToday({ ...late, field: written('length') }, { length: 0 })).toBe(false)
    }
  })
})

/** Whether a condition on `field`, named by its column, holds for a record holding `held`. */
const judged = (field: string, operator: string, value: unknown, held: unknown) =>
  startsToday({ field, operator, value }, { [field]: held })

/** The same, on the weight, written as a reference to the record. */
const byReference = (operator: string, value: unknown, weight: unknown) =>
  startsToday({ field: '{{trigger.data.record.weight}}', operator, value }, { weight })

describe('a number in the condition of a record trigger, named by its column', () => {
  test.each(['weight', 'price', 'owed'])('%s compares as a number in both shapes', (field) => {
    for (const [held, isMore] of [
      [900, false],
      ['900', false],
      ['900.00', false],
      [1200, true],
      ['1200', true],
    ] as const) {
      expect(judged(field, 'greaterThan', 1000, held)).toBe(isMore)
      expect(judged(field, 'lessThanOrEqual', 1000, held)).toBe(!isMore)
    }
    expect(judged(field, 'equals', 12.5, '12.50')).toBe(true)
    expect(judged(field, 'notEquals', 12.5, '12.50')).toBe(false)
  })

  test.each(['weight', 'price', 'owed'])('an empty %s is not zero', (field) => {
    for (const operator of ['equals', 'lessThan', 'lessThanOrEqual', 'greaterThanOrEqual'])
      expect(judged(field, operator, 0, null)).toBe(false)
    expect(judged(field, 'equals', 0, '')).toBe(false)
  })

  test('kept on purpose: a list, a number in quotes, a text and a reference compare as text', () => {
    expect(judged('weight', 'in', [12.5], '12.50')).toBe(false)
    expect(judged('weight', 'notIn', [12.5], '12.50')).toBe(true)
    expect(judged('weight', 'equals', '12.5', '12.50')).toBe(false)
    expect(judged('note', 'greaterThan', 1000, '900')).toBe(true)
    expect(byReference('greaterThan', 1000, '900')).toBe(true)
    expect(byReference('equals', 12.5, '12.50')).toBe(false)
  })
})

const watching = (operator: string, field: string, value: unknown) =>
  ({
    name: 'newsroom',
    tables: [
      {
        id: 1,
        name: 'articles',
        fields: [
          { id: 1, name: 'topics', type: 'multi-select', options: ['law', 'tax', 'it'] },
          {
            id: 2,
            name: 'labels',
            type: 'relationship',
            relatedTable: 'labels',
            relationType: 'many-to-many',
          },
        ],
        views: [{ id: 'watched', name: 'Watched', filters: { field, operator, value } }],
      },
      { id: 2, name: 'labels', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
    ],
    automations: [
      {
        name: 'announce',
        triggers: [{ type: 'record', table: 'articles', events: ['enter'], view: 'watched' }],
        actions: [],
      },
    ],
  }) as unknown as App

describe('a record entering a view that compares a field holding several values', () => {
  type Row = Record<string, unknown>
  const matchInput = (
    watched: App,
    event: 'create' | 'update' | 'delete',
    record: Row,
    previousRecord?: Row
  ) => ({
    ...{ app: watched, tableName: 'articles', event, record, previousRecord },
    pausedNames: new Set<string>(),
    dialect: 'sqlite' as const,
    clock: { now: new Date('2026-10-09T15:30:00Z'), zone: 'UTC' } as never,
  })
  /** Whether the write starts the automation, its rows hydrated with `links` as the dispatch does. */
  const starts = (
    input: ReturnType<typeof matchInput>,
    links: { readonly after?: Row; readonly before?: Row } = {}
  ) =>
    anyRecordEntryMayMatch(input) &&
    judgeRecordAutomations(input, {
      record: { ...input.record, ...links.after },
      previousRecord:
        input.previousRecord === undefined
          ? undefined
          : { ...input.previousRecord, ...links.before },
      templates,
    }).matches.length === 1

  test('a multi-select is judged by the options the row holds, before and after', () => {
    const law = watching('equals', 'topics', 'law')
    const update = (before: unknown, after: unknown) =>
      starts(matchInput(law, 'update', { id: 1, topics: after }, { id: 1, topics: before }))
    expect(update('["it"]', '["it","law"]')).toBe(true)
    expect(update('["law"]', '["it","law"]')).toBe(false)
    expect(update('["law"]', '["it"]')).toBe(false)
    const notLaw = watching('notEquals', 'topics', 'law')
    const create = (topics: unknown) => starts(matchInput(notLaw, 'create', { id: 1, topics }))
    expect(create(['it'])).toBe(true)
    expect(create(['it', 'law'])).toBe(false)
    expect(create([])).toBe(false)
  })

  test('a many-to-many is judged by the links the row had and has', () => {
    const linked = matchInput(watching('in', 'labels', ['7']), 'update', { id: 1 }, { id: 1 })
    expect(starts(linked, { before: { labels: ['8'] }, after: { labels: ['7', '8'] } })).toBe(true)
    expect(starts(linked, { before: { labels: ['7'] }, after: { labels: ['7', '8'] } })).toBe(false)
    const others = matchInput(watching('notIn', 'labels', ['7']), 'update', { id: 1 }, { id: 1 })
    expect(starts(others, { before: { labels: [] }, after: { labels: ['8'] } })).toBe(true)
    expect(starts(others, { before: { labels: ['8'] }, after: { labels: [] } })).toBe(false)
  })

  test('links that could not be read start nothing, and a delete enters no view', () => {
    const app = watching('notEquals', 'labels', '7')
    const update = matchInput(app, 'update', { id: 1 }, { id: 1 })
    expect(starts(update, { after: { labels: ['8'] } })).toBe(false)
    expect(starts(update, { before: { labels: [] } })).toBe(false)
    expect(anyRecordEntryMayMatch(matchInput(app, 'delete', { id: 1 }))).toBe(false)
  })
})
