/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AddFieldArgumentsSchema, type ChangeArguments } from '@/domain/models/api/config'
import { readAppParts } from './edit-operation-app-parts-service'
import { findDetail, planDetailSetting, settingRefused } from './edit-operation-change-plan-service'
import { planAddField, type EditPlan, type PlanInput } from './edit-operation-plan-service'

const TEXT = `name: atelier
tables:
  - id: 1
    name: tasks
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text }
      - { id: 2, name: email, label: Email, type: email }
      - { id: 3, name: status, label: Status, type: single-select, options: [To do, Doing, Done] }
      - { id: 4, name: hours, label: Hours, type: decimal }
      - { id: 5, name: urgent, label: Urgent, type: checkbox }
`

const INPUT: PlanInput = {
  text: TEXT,
  parts: readAppParts(Bun.YAML.parse(TEXT)),
  roles: ['admin', 'member', 'viewer'],
  signIn: true,
}

const change = (args: ChangeArguments): EditPlan => {
  const found = findDetail(INPUT, args.thing, args.in)
  if (found === undefined || 'kind' in found) throw new Error('no detail')
  return planDetailSetting(INPUT, found.entity, found.field, args)
}

const counted = (plan: EditPlan, counts: readonly (number | undefined)[]): EditPlan =>
  plan.kind === 'count' ? plan.then(counts) : plan

const fieldOf = (plan: EditPlan, at: number): Readonly<Record<string, unknown>> => {
  expect(plan.kind).toBe('write')
  const app = plan.kind === 'write' ? Bun.YAML.parse(plan.content) : {}
  return (app as { tables: { fields: Record<string, unknown>[] }[] }).tables[0]?.fields[at] ?? {}
}

/** What an answer to a change of the detail `written` as says, in a kind of thing of its own. */
const answerOn = (
  written: object,
  setting: ChangeArguments['setting'],
  value: string | boolean
) => {
  const app = { tables: [{ id: 1, name: 'deals', label: 'Deals', fields: [written] }] }
  const text = Bun.YAML.stringify(app)
  const input = { ...INPUT, text, parts: readAppParts(app) }
  const [entity] = input.parts.entities
  const [field] = entity?.fields ?? []
  if (entity === undefined || field === undefined) throw new Error('no detail')
  const planned = planDetailSetting(input, entity, field, { thing: field.display, setting, value })
  const plan = counted(planned, [0, 0])
  return plan.kind === 'answer' ? plan.result.summary : plan.kind
}

describe('a setting the detail has already, or cannot have', () => {
  const PHONE = { id: 1, name: 'phone', label: 'Phone', type: 'phone-number' }

  test('is answered as already so, in one sentence', () => {
    expect([
      answerOn({ ...PHONE, required: false }, 'required', false),
      answerOn({ ...PHONE, required: true }, 'required', true),
      answerOn({ ...PHONE, unique: false }, 'unique', false),
      answerOn({ ...PHONE, unique: true }, 'unique', true),
      answerOn({ ...PHONE, default: '+33 1 99 00 12 34' }, 'default', '+33 1 99 00 12 34'),
    ]).toEqual([
      'Phone of Deals is already optional. Nothing was changed.',
      'Phone of Deals is already required. Nothing was changed.',
      'Phone of Deals may already be shared by several. Nothing was changed.',
      'Phone of Deals is already unique. Nothing was changed.',
      'Each new deals already starts with Phone +33 1 99 00 12 34. Nothing was changed.',
    ])
  })

  test('says that a detail nobody types in takes no starting value', () => {
    const total = { id: 1, name: 'total', label: 'Total' }
    for (const type of ['formula', 'rollup', 'lookup', 'count'])
      expect(answerOn({ ...total, type }, 'default', '5')).toBe(
        'Total is worked out from other details, so it takes no starting value. Nothing was changed.'
      )
    for (const type of ['created-at', 'updated-by', 'autonumber'])
      expect(answerOn({ ...total, type }, 'default', '5')).toBe(
        'Total is filled in by the app itself, so it takes no starting value. Nothing was changed.'
      )
    expect(answerOn({ ...total, type: 'relationship' }, 'default', '5')).toBe(
      'Total is a link detail, which takes no starting value. Nothing was changed.'
    )
  })

  test('says how to write a starting value the detail can hold', () => {
    const due = { id: 1, name: 'due', label: 'Due' }
    const said = 'the day after the fair'
    expect(answerOn({ ...due, type: 'date' }, 'default', said)).toBe(
      'Due is a date detail: "the day after the fair" is not a value it can hold, so it cannot start with it. Write "today" or a date as 2026-01-31. Nothing was changed.'
    )
    expect(answerOn({ ...due, type: 'datetime' }, 'default', said)).toContain(
      'Write "now", "today" or a date as 2026-01-31, its hour as 2026-01-31T14:30.'
    )
    expect(answerOn({ ...due, type: 'rating', max: 5 }, 'default', said)).toContain(
      'Due is a rating detail: "the day after the fair" is not a value it can hold, so it cannot start with it. A default it holds: {"thing": "Due", "in": "Deals", "setting": "default", "value": 3}.'
    )
  })
})

describe('change a detail', () => {
  test('unique is written when no two records share the detail, refused counted when some do', () => {
    const plan = change({ thing: 'Email', in: 'Tasks', setting: 'unique', value: true })
    expect(plan.kind === 'count' ? plan.targets : []).toEqual([
      { table: 'tasks', column: 'email', duplicates: true },
    ])
    expect(fieldOf(counted(plan, [0]), 1)['unique']).toBe(true)
    expect(counted(plan, [2])).toMatchObject({
      result: { reason: 'database-would-refuse', summary: expect.stringContaining('2') },
    })
  })

  test('required is refused while records lack the detail, naming those in the trash', () => {
    const plan = change({ thing: 'Email', in: 'Tasks', setting: 'required', value: true })
    expect(fieldOf(counted(plan, [3, 3]), 1)['required']).toBe(true)
    const said = (all: readonly number[], live: readonly number[]) => {
      const refused = counted(counted(plan, all), live)
      return refused.kind === 'answer' ? refused.result.summary : ''
    }
    expect(said([3, 2], [3, 2])).toBe(
      '1 task has no Email, so it cannot be required yet: fill it in on each first. Nothing was changed.'
    )
    expect(said([3, 2], [2, 2])).toBe(
      "1 task in the trash has no Email, so it cannot be required yet. An admin can restore it and fill in Email, or delete it for good; the manual's Soft Delete and Restore page says how. Nothing was changed."
    )
    expect(said([5, 2], [2, 1])).toStartWith(
      '1 task and 2 more in the trash have no Email, so it cannot be required yet: fill it in on each first. An admin can restore one in the trash and fill in Email, or delete it for good;'
    )
    expect(counted(plan, [undefined, undefined])).toMatchObject({
      result: { summary: expect.stringContaining('Some tasks have no Email') },
    })
  })

  test('a default of a choice takes the option as the detail spells it', () => {
    expect(
      fieldOf(change({ thing: 'Status', setting: 'default', value: 'doing' }), 2)['default']
    ).toBe('Doing')
    expect(change({ thing: 'Status', setting: 'default', value: 'Later' })).toMatchObject({
      result: { reason: 'invalid-arguments' },
    })
  })

  test('a default sent as text is the number or the yes it says, where the detail holds one', () => {
    const started = (thing: string, value: string, at: number) =>
      fieldOf(change({ thing, setting: 'default', value }), at)['default']
    expect(started('Hours', '2.5', 3)).toBe(2.5)
    expect(started('Urgent', 'True', 4)).toBe(true)
    expect(change({ thing: 'Hours', setting: 'default', value: 'two' })).toMatchObject({
      result: { reason: 'invalid-arguments' },
    })
  })

  test('a default the kind of the detail cannot hold is refused, naming the kind', () => {
    const refusedDefault = change({ thing: 'Email', setting: 'default', value: 'unique' })
    expect(refusedDefault).toMatchObject({
      result: { reason: 'invalid-arguments', summary: expect.stringContaining('an email detail') },
    })
    expect(change({ thing: 'Email', setting: 'default', value: true })).toMatchObject({
      result: { reason: 'invalid-arguments' },
    })
    expect(
      fieldOf(change({ thing: 'Email', setting: 'default', value: 'team@atelier.example' }), 1)[
        'default'
      ]
    ).toBe('team@atelier.example')
  })

  test('dropping a choice records hold is counted and asked first', () => {
    const plan = change({ thing: 'Status', setting: 'choices', value: ['To do', 'Done'] })
    expect(plan.kind === 'count' ? plan.targets : []).toMatchObject([
      { table: 'tasks', column: 'status', changing: { that: 'lost' } },
      { table: 'tasks', column: 'status', changing: { that: 'blocked' } },
    ])
    const asked = counted(plan, [1, 0])
    expect(asked.kind === 'write' ? asked.stakes?.losses[0]?.count : 0).toBe(1)
    expect(fieldOf(asked, 2)['options']).toEqual(['To do', 'Done'])
  })

  test('choices asked of a detail that is not a choice hand over an add_field call that is done', () => {
    const plan = change({ thing: 'Title', setting: 'choices', value: ['Small', 'Large'] })
    expect(plan).toMatchObject({ result: { reason: 'invalid-arguments' } })
    const summary = plan.kind === 'answer' ? plan.result.summary : ''
    const handed = /add_field, as in (\{.*?\}), then/.exec(summary)?.[1] ?? '{}'
    const args = Schema.decodeUnknownSync(AddFieldArgumentsSchema)(JSON.parse(handed))
    expect(args).toMatchObject({ kind: 'choice', choices: ['Small', 'Large'] })
    const added = planAddField(INPUT, args)
    expect(added.kind).toBe('write')
    expect(fieldOf(added, 5)).toMatchObject({ type: 'single-select' })
  })

  test('a kind change over held values is asked first', () => {
    const asked = counted(change({ thing: 'Title', setting: 'kind', value: 'number' }), [3, 3])
    expect(asked.kind === 'write' ? asked.stakes?.losses[0]?.count : 0).toBe(3)
    expect(fieldOf(asked, 0)['type']).toBe('decimal')
  })

  test('a page setting asked of a detail names the settings a detail takes', () => {
    const plan = change({ thing: 'Title', setting: 'title', value: 'Name' })
    const summary = plan.kind === 'answer' ? plan.result.summary : ''
    for (const setting of ['required', 'unique', 'default', 'choices', 'kind'])
      expect(summary).toContain(setting)
    expect(summary).toContain('"setting": "required"')
  })

  test('the refusal of a setting names what part takes it', () => {
    expect(settingRefused('app', 'on', { thing: 'app', setting: 'colour' })).toMatchObject({
      result: { summary: expect.stringContaining("an automation's") },
    })
  })
})
