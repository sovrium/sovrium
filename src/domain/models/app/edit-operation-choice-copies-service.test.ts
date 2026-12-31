/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { copiesOf } from './edit-operation-choice-copies-service'

const table = (name: string, field: string, options: readonly unknown[]) => ({
  name,
  fields: [{ name: field, type: 'single-select', options }],
})
const KINDS = ['Email', 'Call']
const TABLES = [
  table('steps', 'kind', KINDS),
  table('messages', 'way', [{ value: 'Email', color: '#fff' }, { value: 'Call' }]),
  table('visits', 'kind', KINDS),
  table('letters', 'kind', ['Email']),
]
const creating = (into: string, data: object) => ({
  name: `prepare-${into}`,
  trigger: { type: 'record', table: 'steps' },
  actions: [{ type: 'record', operator: 'create', props: { table: into, data } }],
})
const STEP_KIND = { table: 'steps', field: 'kind' }
const MESSAGE_WAY = { table: 'messages', field: 'way' }

const run = (text: string) => ({
  name: 'run',
  actions: [{ type: 'code', props: { code: text } }],
})

describe('copiesOf', () => {
  test('is the detail an automation fills from this one, and this one from that', () => {
    const doc = {
      tables: TABLES,
      automations: [creating('messages', { way: '{{trigger.record.kind}}' })],
    }
    expect(copiesOf(doc, STEP_KIND)).toEqual([MESSAGE_WAY])
    expect(copiesOf(doc, MESSAGE_WAY)).toEqual([STEP_KIND])
  })

  test('reads the text of a step, and follows a copy of a copy', () => {
    const code =
      "const [step] = find('steps')\nawait create({ table: 'messages', data: { way: step.kind } })"
    const again =
      "find('messages').map((one) => create({ table: 'visits', data: { kind: one.way } }))"
    expect(copiesOf({ tables: TABLES, automations: [run(code), run(again)] }, STEP_KIND)).toEqual([
      MESSAGE_WAY,
      { table: 'visits', field: 'kind' },
    ])
  })

  test('reads a name as it is written, whatever signs it holds', () => {
    const tables = [
      table('steps (old', 'Kind (new', KINDS),
      table('a+b', 'way [2', KINDS),
      table('aab', 'way.2', KINDS),
    ]
    const automations = [creating('a+b', { 'way [2': '{{trigger.record.Kind (new}}' })]
    const named = automations.map((each) => ({
      ...each,
      trigger: { type: 'record', table: 'steps (old' },
    }))
    expect(
      copiesOf({ tables, automations: named }, { table: 'steps (old', field: 'Kind (new' })
    ).toEqual([{ table: 'a+b', field: 'way [2' }])
  })

  test('is never a list that only looks alike, nor one with other choices', () => {
    expect(copiesOf({ tables: TABLES }, STEP_KIND)).toEqual([])
    const automations = [
      creating('messages', { way: 'Email' }),
      creating('letters', { kind: '{{trigger.record.kind}}' }),
    ]
    expect(copiesOf({ tables: TABLES, automations }, STEP_KIND)).toEqual([])
  })
})
