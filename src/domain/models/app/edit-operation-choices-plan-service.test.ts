/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import { planChoices } from './edit-operation-choices-plan-service'
import { inBoth } from './edit-operation-loss-words-service'
import type { EditPlan } from './edit-operation-plan-service'
import type { ChangeArguments } from '@/domain/models/api/config'

const TEXT = `name: studio
tables:
  - id: 1
    name: steps
    label: Step
    labelPlural: Steps
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text }
      - { id: 2, name: kind, label: Kind, type: single-select, options: [Email, Call, By hand] }
      - { id: 3, name: channel, label: Channel, type: single-select, options: [Email, Call], required: true }
      - { id: 4, name: stage, label: Stage, type: single-select, options: [New, Won], required: true, default: New }
      - { id: 5, name: progress, label: Progress, type: status, options: [{ value: Todo, color: '#111111' }, { value: Finished }] }
`

const planned = (name: string, value: readonly string[]): EditPlan => {
  const parts = readAppParts(Bun.YAML.parse(TEXT))
  const entity = parts.entities[0]!
  const field = entity.fields.find((each) => each.name === name)!
  const input = { text: TEXT, parts, roles: ['admin', 'member'], signIn: true }
  return planChoices({ input, entity, field }, value)
}

const counted = (plan: EditPlan, counts: readonly (number | undefined)[]): EditPlan =>
  plan.kind === 'count' ? plan.then(counts) : plan

const written = (plan: EditPlan) => {
  if (plan.kind !== 'write') throw new Error(`not written: ${JSON.stringify(plan)}`)
  const app = Bun.YAML.parse(plan.content) as {
    tables: { allowDestructive?: boolean; fields: Record<string, unknown>[] }[]
  }
  return { table: app.tables[0]!, plan }
}

/** What a refusal says, once the records out of the trash are counted too. */
const refusedWith = (plan: EditPlan, live: readonly (number | undefined)[]): string => {
  const answer = counted(plan, live)
  if (answer.kind !== 'answer') throw new Error(`not refused: ${JSON.stringify(answer)}`)
  expect(answer.result).toMatchObject({ status: 'refused', reason: 'invalid-arguments' })
  expect(answer.result).not.toHaveProperty('losses')
  return answer.result.summary
}

/** The call an answer shows. */
const shownIn = (summary: string): ChangeArguments =>
  JSON.parse(/\{.*\}/.exec(summary)?.[0] ?? '{}') as ChangeArguments

describe('planChoices', () => {
  test('counts the records that lose a choice and those that must keep one', () => {
    const plan = planned('kind', ['Email', 'By hand'])
    expect(plan.kind === 'count' ? plan.targets : []).toMatchObject([
      { table: 'steps', column: 'kind', changing: { that: 'lost' }, trashed: true },
      { table: 'steps', column: 'kind', changing: { that: 'blocked' }, trashed: true },
    ])
  })

  test('a choice no record holds goes unasked, and lets no value go', () => {
    const { table, plan } = written(counted(planned('kind', ['Email', 'By hand']), [0, 0]))
    expect(plan.stakes).toBeUndefined()
    expect(table.allowDestructive).toBeUndefined()
  })

  test('a choice records hold is asked about, and its values may then go', () => {
    const { table, plan } = written(counted(planned('kind', ['Email', 'By hand']), [1, 0]))
    expect(plan.stakes?.losses).toEqual([
      { ...inBoth('Kind Call of 1 step', 'Kind Call de 1 step'), count: 1 },
    ])
    expect(plan.summary).toContain('has nothing there now')
    expect(table.allowDestructive).toBe(true)
  })

  test('a detail that must be filled says which choice stands in', () => {
    const { plan } = written(counted(planned('stage', ['New']), [2, 0]))
    expect(plan.summary).toContain('2 steps held Won, and have New instead')
  })

  test('with nothing to stand in, refused naming the choice, the count and a call', () => {
    const plan = counted(counted(planned('channel', ['Email']), [1, 1]), [1])
    expect(plan).toMatchObject({ result: { reason: 'database-would-refuse' } })
    const summary = plan.kind === 'answer' ? plan.result.summary : ''
    expect(summary).toContain('1 step holds Call')
    expect(summary).toContain('"setting": "default"')
  })

  test.each([
    [
      [1, 0],
      `1 step in the trash holds Call, and each step must have Channel. An admin can restore it and give it another Channel, or delete it for good; the manual's Soft Delete and Restore page says how. Or give Channel a choice to start with, which the step would take: {"thing": "Channel", "in": "Steps", "setting": "default", "value": "Email"}. Nothing was changed.`,
    ],
    [
      [2, 1],
      `1 step and 1 more in the trash hold Call, and each step must have Channel. Give them another Channel first, or a choice to start with, which they would take: {"thing": "Channel", "in": "Steps", "setting": "default", "value": "Email"}. An admin can restore one in the trash and give it another Channel, or delete it for good; the manual's Soft Delete and Restore page says how. Nothing was changed.`,
    ],
  ] as const)('of %p (all, then live) that must keep it, the trash is named', (counts, said) => {
    const [all, live] = counts
    const again = counted(planned('channel', ['Email']), [all, all])
    expect(again.kind === 'count' ? again.targets : []).toEqual([
      expect.not.objectContaining({ trashed: true }),
    ])
    expect(counted(again, [live])).toMatchObject({ kind: 'answer', result: { summary: said } })
  })

  test('a list that adds a choice and leaves out a held one is refused with the whole list', () => {
    const summary = refusedWith(counted(planned('kind', ['Letter']), [2, 0]), [2])
    expect(summary).toBe(
      '2 steps hold Email, Call or By hand, which this list leaves out. To add Letter, send the whole list: {"thing": "Kind", "in": "Steps", "setting": "choices", "value": ["Email","Call","By hand","Letter"]}. To take a choice out, send a list that only leaves it out. Nothing was changed.'
    )
    const { plan } = written(planned('kind', shownIn(summary).value as string[]))
    expect(plan.stakes).toBeUndefined()
  })

  test.each([
    ['in the trash', [1, 0], [0], '1 step in the trash holds Call, which'],
    ['in the trash and out of it', [3, 0], [1], '1 step and 2 more in the trash hold Call, which'],
    [
      'of an unknown number',
      [undefined, undefined],
      [undefined],
      'An unknown number of steps hold Call, which',
    ],
  ] as const)('a record %s holds it back too', (_, counts, live, said) => {
    const plan = counted(planned('kind', ['Email', 'By hand', 'Letter']), counts)
    expect(refusedWith(plan, live)).toStartWith(said)
  })

  test('that refusal comes before the one of a detail that must be filled', () => {
    const summary = refusedWith(counted(planned('channel', ['Post']), [2, 2]), [2])
    expect(shownIn(summary).value).toEqual(['Email', 'Call', 'Post'])
  })

  test('a choice respelled while one is added is shown as the call spells it, and taken', () => {
    const summary = refusedWith(counted(planned('kind', ['EMAIL', 'Letter']), [1, 0]), [1])
    expect(shownIn(summary).value).toEqual(['EMAIL', 'Letter', 'Call', 'By hand'])
    const { table } = written(planned('kind', shownIn(summary).value as string[]))
    expect(table.fields[1]?.['options']).toEqual(['EMAIL', 'Letter', 'Call', 'By hand'])
  })

  test('another spelling is no addition: leaving a held choice out is asked about', () => {
    const { plan } = written(counted(planned('kind', ['EMAIL', 'By hand']), [1, 0]))
    expect(plan.stakes?.losses).toHaveLength(1)
  })

  test('a choice nothing holds gives way to a new one, unasked', () => {
    const { table, plan } = written(counted(planned('kind', ['Email', 'Call', 'Letter']), [0, 0]))
    expect(plan.stakes).toBeUndefined()
    expect(table.fields[1]?.['options']).toEqual(['Email', 'Call', 'Letter'])
  })

  test('another spelling is written unasked and keeps the colour of the choice', () => {
    const { table } = written(planned('progress', ['TODO', 'Finished']))
    expect(table.fields[4]?.['options']).toEqual([
      { value: 'TODO', color: '#111111' },
      { value: 'Finished' },
    ])
  })
})

const COPIED = `name: studio
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - id: 1
    name: steps
    label: Step
    labelPlural: Steps
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: kind, label: Kind, type: single-select, options: [{ value: Email, label: '$t:kind.email' }, { value: Call, label: '$t:kind.call' }] }
  - id: 2
    name: messages
    label: Message
    labelPlural: Messages
    fields:
      - { id: 1, name: kind, label: Kind, type: single-select, options: [{ value: Email, label: '$t:kind.email' }, { value: Call, label: '$t:kind.call' }] }
automations:
  - name: prepare
    trigger: { type: record, table: steps }
    actions: [{ type: record, props: { table: messages, data: { kind: '{{trigger.record.kind}}' } } }]
languages:
  default: en
  supported: [{ code: en, label: English }, { code: fr, label: Français }]
  translations: { en: { kind.email: Email, kind.call: Call }, fr: { kind.email: E-mail, kind.call: Appel } }
`

const asking = (value: readonly string[]): EditPlan => {
  const parts = readAppParts(Bun.YAML.parse(COPIED))
  const [entity] = parts.entities
  const field = entity!.fields[1]!
  return planChoices(
    { input: { text: COPIED, parts, roles: [], signIn: true }, entity: entity!, field },
    value
  )
}
const optionsIn = (plan: EditPlan) => {
  const app = Bun.YAML.parse(plan.kind === 'write' ? plan.content : '{}') as {
    tables: { fields: { name: string; options: unknown }[] }[]
  }
  return app.tables.map(({ fields }) => fields.find(({ name }) => name === 'kind')?.options)
}

describe('planChoices, in an app that copies a choice', () => {
  test('both offer it, named by a key in every language, and the answer says what is left', () => {
    const plan = asking(['Email', 'Letter', 'Call'])
    const letter = { value: 'Letter', label: '$t:kind.letter' }
    expect(optionsIn(plan)).toEqual([
      [expect.anything(), letter, expect.anything()],
      [expect.anything(), letter, expect.anything()],
    ])
    expect(plan.kind === 'write' ? plan.summary : '').toBe(
      'Kind of Steps now offers Email, Letter and Call. No page lets anyone choose Letter yet: a form for Steps would. Kind of Messages offers the same, as the app copies one from the other. Français shows the same words until they are translated.'
    )
  })

  test('the records of both that hold a dropped choice are counted and asked about', () => {
    const { plan } = written(counted(asking(['Email']), [2, 0, 1, 0]))
    expect(plan.stakes?.losses).toEqual([
      { ...inBoth('Kind Call of 2 steps', 'Kind Call de 2 steps'), count: 2 },
      { ...inBoth('Kind Call of 1 message', 'Kind Call de 1 message'), count: 1 },
    ])
    expect(plan.stakes?.summary).toStartWith(
      'Dropping Call from Kind would take it from 2 steps that hold it and 1 message that holds it.'
    )
    expect(plan.content.match(/allowDestructive: true/g)).toHaveLength(2)
    const alone = written(counted(asking(['Email']), [0, 0, 1, 0]))
    expect(alone.table.allowDestructive).toBeUndefined()
  })

  test('a list adding a choice is refused for the records of the filled detail too, and the call shown is taken', () => {
    const summary = refusedWith(counted(asking(['Email', 'Letter']), [0, 0, 1, 0]), [1])
    expect(summary).toStartWith('1 message holds Call, which this list leaves out.')
    expect(shownIn(summary)).toEqual({
      thing: 'Kind',
      in: 'Steps',
      setting: 'choices',
      value: ['Email', 'Letter', 'Call'],
    })
    expect(written(asking(shownIn(summary).value as string[])).plan.stakes).toBeUndefined()
    const both = refusedWith(counted(asking(['Letter']), [2, 0, 1, 0]), [2, 0])
    expect(both).toStartWith('2 steps and 1 message in the trash hold Email or Call, which')
  })
})
