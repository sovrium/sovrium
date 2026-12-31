/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts, type EntityPart } from './edit-operation-app-parts-service'
import { conditionsReadIn } from './edit-operation-condition-reading-service'

const PEOPLE = readAppParts(
  Bun.YAML.parse(`tables:
  - name: people
    fields:
      - { name: name, label: Name, type: single-line-text }
      - { name: called_on, label: Called on, type: date }
      - { name: seen_at, label: Seen at, type: datetime }
      - { name: owed, label: Owed, type: currency }
      - { name: owner, label: Owner, type: user }
`)
).entities[0] as EntityPart

const read = (sent: unknown) => conditionsReadIn(PEOPLE, sent)

describe('conditionsReadIn', () => {
  test('reads a sentence, a detail and its value, and one condition as a list, and says it', () => {
    expect(read('Owed more than 1000')).toEqual({
      conditions: [{ detail: 'Owed', is: 'after', value: '1000' }],
      assumed: 'Read the condition as Owed is more than 1000.',
    })
    expect(read({ client: 'me' })?.conditions).toEqual([
      { detail: 'Owner', is: 'equal-to', value: 'me' },
    ])
    expect(read({ detail: 'Owed', is: 'less-than', value: '10' })?.conditions).toEqual([
      { detail: 'Owed', is: 'before', value: '10' },
    ])
    expect(read([{ detail: 'Owed', is: 'more-than', value: '10' }])).toEqual({
      conditions: [{ detail: 'Owed', is: 'after', value: '10' }],
    })
  })

  test('says how long ago with the test it was read as, in English and in French', () => {
    for (const sent of ['Called on more than 30 days ago', { 'Called on': 'over 30 days ago' }])
      expect(read(sent)).toEqual({
        conditions: [{ detail: 'Called on', is: 'before', value: '30 days ago' }],
        assumed: 'Read the condition as Called on is before 30 days ago.',
      })
    expect(read('Seen at moins de il y a 7 jours')?.conditions).toEqual([
      { detail: 'Seen at', is: 'after', value: 'il y a 7 jours' },
    ])
  })

  test('refuses a test with two readings, whatever shape it is sent in, and leaves it as sent', () => {
    const condition = { detail: 'called on', is: 'more-than', value: '30 days ago' }
    for (const sent of [
      condition,
      [{ detail: 'Name', is: 'filled' }, condition],
      { 'Called on': '> 30 days ago' },
      'Name is filled and Called on < 30 days ago',
      'Seen at more than last 7 days',
      { 'Called on': { 'greater-than': '30 days ago' } },
      { 'Called on': '> 30 days ago', Name: 'Ada' },
      'Called on > 30 days ago or Name is Ada',
    ]) {
      expect(read(sent)?.refused).toContain('can mean two things')
      expect(read(sent)?.conditions).toBe(sent)
    }
  })

  test('takes a test holding its own value as the test it says', () => {
    expect(read([{ detail: 'Called on', is: 'more than 30 days ago' }])?.conditions).toEqual([
      { detail: 'Called on', is: 'before' },
    ])
  })

  test('reads nothing in what names no detail, and leaves what is no condition as sent', () => {
    expect(read('the late ones')).toBeUndefined()
    expect(read({ Name: 'Ada', Owed: '10' })).toBeUndefined()
    expect(read(undefined)).toBeUndefined()
    expect(read(['late'])).toEqual({ conditions: ['late'] })
  })
})
