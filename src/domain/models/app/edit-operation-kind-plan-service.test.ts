/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import { planKind } from './edit-operation-kind-plan-service'
import { inBoth } from './edit-operation-loss-words-service'
import type { EditPlan } from './edit-operation-plan-service'

const TEXT = `name: studio
tables:
  - id: 1
    name: clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text }
  - id: 2
    name: steps
    label: Step
    labelPlural: Steps
    fields:
      - { id: 1, name: note, label: Note, type: long-text }
      - { id: 3, name: weight, label: Weight, type: decimal }
      - { id: 2, name: client, label: Client, type: relationship, relatedTable: clients, relationType: many-to-one }
`

const planned = (name: string, value: string): EditPlan => {
  const parts = readAppParts(Bun.YAML.parse(TEXT))
  const entity = parts.entities[1]!
  const field = entity.fields.find((each) => each.name === name)!
  const input = { text: TEXT, parts, roles: ['admin', 'member'], signIn: true }
  return planKind({ input, entity, field }, value)
}

const counted = (plan: EditPlan, counts: readonly (number | undefined)[]): EditPlan =>
  plan.kind === 'count' ? plan.then(counts) : plan

const allowsLoss = (plan: EditPlan): unknown =>
  plan.kind === 'write'
    ? (Bun.YAML.parse(plan.content) as { tables: { allowDestructive?: boolean }[] }).tables[1]
        ?.allowDestructive
    : 'not written'

describe('planKind', () => {
  test('values that all fit are kept, unasked, and the answer says so', () => {
    const plan = counted(planned('note', 'number'), [0, 0])
    expect(plan.kind === 'write' ? plan.stakes : 'not written').toBeUndefined()
    expect(plan.kind === 'write' ? plan.summary : '').toContain('What was recorded is kept.')
    expect(allowsLoss(plan)).toBeUndefined()
  })

  test('values that do not fit are counted and asked about', () => {
    const plan = counted(planned('note', 'number'), [1, 1])
    expect(plan.kind === 'write' ? plan.stakes?.losses : []).toEqual([
      { ...inBoth('Note of 1 step', 'Note de 1 step'), count: 1 },
    ])
    expect(allowsLoss(plan)).toBe(true)
  })

  test('values the new kind holds only in part are asked about, and not said to be cleared', () => {
    const asked = (counts: readonly (number | undefined)[]) => {
      const plan = counted(planned('weight', 'rating'), counts)
      expect(allowsLoss(plan)).toBe(true)
      return plan.kind === 'write' ? plan : undefined
    }
    const inPart = {
      ...inBoth('Weight of 2 steps (in part)', 'Weight de 2 steps (en partie)'),
      count: 2,
    }
    const rounded = asked([0, 0, 2])
    expect(rounded?.stakes?.losses).toEqual([inPart])
    expect(rounded?.stakes?.summary).toStartWith(
      'Making Weight rating would keep only part of what 2 steps hold there, the nearest a rating can hold; the rest is kept. Nothing was written'
    )
    expect(rounded?.summary).toBe(
      'Weight of Steps is now rating. Only part of what 2 steps held there is kept, the nearest a rating can hold; the rest is kept.'
    )

    const both = asked([1, 1, 2])
    expect(both?.stakes?.losses).toEqual([
      { ...inBoth('Weight of 1 step', 'Weight de 1 step'), count: 1 },
      inPart,
    ])
    expect(both?.stakes?.summary).toContain(
      'would clear what 1 step holds there, which does not fit, and keep only part of what 2 steps hold there, the nearest a rating can hold; the rest is kept.'
    )
    const whole = counted(planned('weight', 'rating'), [0, 0, 0])
    expect(whole.kind === 'write' ? whole.stakes : 'not written').toBeUndefined()
  })

  test('a blank text is emptied without being a loss: allowed, and nothing said to be cleared', () => {
    const plan = counted(planned('note', 'number'), [0, 2])
    expect(allowsLoss(plan)).toBe(true)
    expect(plan.kind === 'write' ? plan.summary : '').toContain('What was recorded is kept.')
  })

  test('a link records hold is refused, handing over a detail beside it', () => {
    const plan = counted(counted(planned('client', 'text'), [1]), [0])
    expect(plan).toMatchObject({ result: { reason: 'database-would-refuse' } })
    expect(plan.kind === 'answer' ? plan.result.summary : '').toContain('"name": "Client text"')
    expect(plan.kind === 'answer' ? plan.result.summary : '').toContain('in the trash holds there')
    expect(counted(planned('client', 'text'), [0]).kind).toBe('write')
  })

  test('a kind that needs its choices is refused', () => {
    const plan = planned('note', 'choice')
    expect(plan).toMatchObject({ result: { reason: 'invalid-arguments' } })
    expect(plan.kind === 'answer' ? plan.result.summary : '').toContain('needs its choices')
  })
})
