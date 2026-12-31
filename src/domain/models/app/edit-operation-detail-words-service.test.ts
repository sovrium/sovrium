/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import {
  callWords,
  changedOf,
  heldBackWords,
  opening,
  recordsWords,
  refusedByRecords,
  TRASH_MANUAL,
  trashWayOn,
} from './edit-operation-detail-words-service'

const TEXT = `name: studio
tables:
  - id: 1
    name: steps
    label: Step
    labelPlural: Steps
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text }
`
const parts = readAppParts(Bun.YAML.parse(TEXT))
const entity = parts.entities[0]!

const change = (them: string) => `change ${them}`

describe('the words about one detail', () => {
  test('records are counted in the words of the app, an unknown number said as such', () => {
    expect(recordsWords(1, entity)).toBe('1 step')
    expect(recordsWords(2, entity)).toBe('2 steps')
    expect(recordsWords(undefined, entity)).toBe('an unknown number of steps')
    expect(opening(recordsWords(undefined, entity))).toBe('An unknown number of steps')
  })

  test('the records that hold a change back say which are in the trash', () => {
    expect(heldBackWords({ count: 2, trashed: 0 }, entity)).toBe('2 steps')
    expect(heldBackWords({ count: 1, trashed: 1 }, entity)).toBe('1 step in the trash')
    expect(heldBackWords({ count: 3, trashed: 2 }, entity)).toBe('1 step and 2 more in the trash')
    expect(heldBackWords({ count: undefined, trashed: 0 }, entity)).toBe(
      'an unknown number of steps'
    )
  })

  test('the way on for the trash is said only when it holds one', () => {
    expect(trashWayOn({ count: 2, trashed: 0 }, change)).toBe('')
    expect(trashWayOn({ count: 2, trashed: 2 }, change)).toBe(
      ` An admin can restore them and change them, or delete them for good${TRASH_MANUAL}.`
    )
    expect(trashWayOn({ count: 2, trashed: 1 }, change)).toStartWith(
      ' An admin can restore one in the trash and change it, or delete it for good'
    )
  })

  test('a refusal counts again without the trash, and leaves the manual out when there is no room', () => {
    const refused = (name: string, live: number | undefined) => {
      const plan = refusedByRecords(
        { count: 1, targets: [{ table: 'steps', trashed: true }] },
        (held) => `${name} ${held.trashed}.${trashWayOn(held, () => 'change it')}`
      )
      if (plan.kind !== 'count') throw new Error('not counted again')
      expect(plan.targets).toEqual([{ table: 'steps' }])
      const answer = plan.then([live])
      return answer.kind === 'answer' ? answer.result.summary : ''
    }
    expect(refused('Trashed', 0)).toBe(
      `Trashed 1. An admin can restore it and change it, or delete it for good${TRASH_MANUAL}. Nothing was changed.`
    )
    expect(refused('Trashed', 1)).toBe('Trashed 0. Nothing was changed.')
    expect(refused('Trashed', undefined)).toBe('Trashed 0. Nothing was changed.')
    expect(refused('Long'.repeat(98), 0)).toEndWith('or delete it for good. Nothing was changed.')
  })

  test('a call reads as one a model can copy', () => {
    expect(JSON.parse(callWords({ thing: 'Kind', value: ['Email', 'Call'] }))).toEqual({
      thing: 'Kind',
      value: ['Email', 'Call'],
    })
    expect(callWords({ thing: 'Kind' })).toBe('{"thing": "Kind"}')
  })

  test('the changed part names the detail and its kind of thing', () => {
    const input = { text: TEXT, parts, roles: [], signIn: true }
    const changed = changedOf({ input, entity, field: entity.fields[0]! })
    expect(changed).toHaveLength(1)
    expect(changed[0]).toEqual({ kind: 'field', name: 'Title', entity: 'Steps' })
  })
})
