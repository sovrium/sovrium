/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts, type EntityPart } from './edit-operation-app-parts-service'
import {
  automationConditionsOf,
  namedInTrigger,
  readableConditions,
  valueToSet,
} from './edit-operation-automation-condition-service'
import { resolveConditions } from './edit-operation-condition-service'

const TASKS = readAppParts(
  Bun.YAML.parse(`tables:
  - name: tasks
    fields:
      - { name: title, label: Title, type: single-line-text }
      - { name: due, label: Due, type: date }
      - { name: cost, label: Cost, type: currency }
      - { name: done, label: Done, type: checkbox }
      - { name: added, label: Added, type: created-at }
      - { name: owner, label: Owner, type: user }
      - { name: tags, label: Tags, type: multi-select, options: [VIP, New] }
      - { name: stage, label: Stage, type: single-select, options: [New, Won, Décalé] }
      - { name: email, label: Email, type: email }
      - { name: client, label: Client, type: relationship, relatedTable: clients }
      - { name: total, label: Total, type: formula, formula: cost }
`)
).entities[0] as EntityPart

const detail = (name: string) => TASKS.fields.find((field) => field.name === name)!

const written = (conditions: Parameters<typeof resolveConditions>[1]) => {
  const resolved = resolveConditions(TASKS, conditions)
  if ('kind' in resolved) throw new Error('refused')
  return automationConditionsOf(resolved, ({ name }) => name)
}

describe('automationConditionsOf', () => {
  test('writes a number as a number, a yes or no as one, and nothing for a presence test', () => {
    expect(
      written([
        { detail: 'Cost', is: 'after', value: '1 000' },
        { detail: 'Done', is: 'equal-to', value: 'non' },
        { detail: 'Due', is: 'empty' },
      ])
    ).toEqual([
      { field: 'cost', operator: 'greaterThan', value: 1000 },
      { field: 'done', operator: 'equals', value: false },
      { field: 'due', operator: 'isEmpty' },
    ])
  })
})

describe('automationConditionsOf: days', () => {
  test('writes the tokens a page writes, a run of days as its two bounds', () => {
    expect(
      written([
        { detail: 'Due', is: 'equal-to', value: 'in 2 days' },
        { detail: 'Added', is: 'equal-to', value: "aujourd'hui" },
        { detail: 'Due', is: 'before', value: 'il y a 2 semaines' },
      ])
    ).toEqual([
      { field: 'due', operator: 'equals', value: '$today+2d' },
      { field: 'added', operator: 'greaterThanOrEqual', value: '$today' },
      { field: 'added', operator: 'lessThan', value: '$today+1d' },
      { field: 'due', operator: 'lessThan', value: '$today-14d' },
    ])
  })
})

describe('namedInTrigger', () => {
  test('is the stored name, and a reference for a detail taking several choices', () => {
    const named = ['cost', 'done', 'due', 'tags'].map((name) => namedInTrigger(detail(name)))
    expect(named).toEqual(['cost', 'done', 'due', '{{trigger.data.record.tags}}'])
  })
})

describe('readableConditions', () => {
  test('nobody is "me" in an automation', () => {
    const resolved = resolveConditions(TASKS, [{ detail: 'Owner', is: 'equal-to', value: 'me' }])
    if ('kind' in resolved) throw new Error('refused')
    expect(readableConditions(resolved)).toMatchObject({ result: { status: 'refused' } })
  })
})

/** What the refusal of a value says; the value to set when it is none. */
const refusal = (name: string, said: string) => {
  const plan = valueToSet(detail(name), said)
  return 'kind' in plan && plan.kind === 'answer' ? plan.result.summary : plan
}

describe('valueToSet', () => {
  test('a date is set to today or to a day as written, and to no other day', () => {
    expect(valueToSet(detail('due'), 'Today')).toEqual({ written: '{{today}}', words: 'today' })
    expect(valueToSet(detail('due'), '2026-01-31')).toEqual({
      written: '2026-01-31',
      words: '2026-01-31',
    })
    for (const said of ['in 2 days', 'this month', 'soon'])
      expect(valueToSet(detail('due'), said)).toMatchObject({ result: { status: 'refused' } })
  })

  test('a yes, an amount and a text keep what they are', () => {
    expect(valueToSet(detail('done'), 'yes')).toEqual({ written: true, words: 'yes' })
    expect(valueToSet(detail('cost'), '12,50')).toEqual({ written: 12.5, words: '12.5' })
    expect(valueToSet(detail('title'), 'today')).toEqual({ written: '{{today}}', words: 'today' })
  })

  test('a choice is written in the spelling of the app, in a list where several are taken', () => {
    expect(valueToSet(detail('stage'), 'won')).toEqual({ written: 'Won', words: 'Won' })
    expect(valueToSet(detail('stage'), 'decale')).toEqual({ written: 'Décalé', words: 'Décalé' })
    expect(valueToSet(detail('tags'), 'vip')).toEqual({ written: ['VIP'], words: 'VIP' })
  })

  test('a value the detail cannot hold is refused, saying what it holds', () => {
    expect(refusal('stage', 'Sold')).toBe(
      '"Sold" is not a choice of Stage: its choices are New, Won and Décalé. Nothing was changed.'
    )
    expect(refusal('cost', 'soon')).toBe(
      'An automation cannot set Cost to "soon": it is a money detail. It holds a value such as 0. Nothing was changed.'
    )
    expect(refusal('email', 'Marie')).toContain('It holds a value such as team@example.com.')
    expect(refusal('client', 'Halden')).toBe(
      'An automation cannot set Client to "Halden": it is a link detail. Nothing was changed.'
    )
    expect(refusal('owner', 'Marie')).toContain('it is a person detail')
    expect(refusal('total', '5')).toBe(
      'Total is worked out from other details, so an automation cannot set it. Nothing was changed.'
    )
  })

  test('a value quoted in braces is left as it is, and a linked record by its number', () => {
    expect(valueToSet(detail('stage'), '{Title}')).toMatchObject({ written: '{Title}' })
    expect(valueToSet(detail('client'), '12')).toMatchObject({ written: '12' })
  })
})
