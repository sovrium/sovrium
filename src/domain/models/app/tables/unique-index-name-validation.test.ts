/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectUniqueIndexNameRefusals } from './unique-index-name-validation'

const table = (name: string, ...ruleNames: readonly string[]) => ({
  name,
  fields: [{ id: 1, name: 'email', type: 'email' }],
  unique: ruleNames.map((ruleName) => ({ fields: ['email'], name: ruleName })),
})

const messagesOf = (config: unknown): readonly string[] => collectUniqueIndexNameRefusals(config)

describe('collectUniqueIndexNameRefusals', () => {
  test('refuses the second table taking a rule name another table took', () => {
    const messages = messagesOf({
      tables: [table('guests', 'uq_attendance'), table('speakers', 'uq_attendance')],
    })
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain(`Table 'speakers' unique rule "uq_attendance"`)
    expect(messages[0]).toContain(`table 'guests'`)
    expect(messages[0]).toContain('Give the rule a name of its own.')
    expect(messages[0]).not.toMatch(/refused from|deprecated|\d+\.\d+\.\d+/)
  })

  test('compares the names with letter case ignored, as SQLite does', () => {
    expect(
      messagesOf({ tables: [table('guests', 'uq_a'), table('speakers', 'UQ_A')] })
    ).toHaveLength(1)
  })

  test('refuses a second rule of the same table under the same name', () => {
    const [message] = messagesOf({ tables: [table('guests', 'uq_a', 'uq_a')] })
    expect(message).toContain('another rule of this table')
  })

  test('refuses a rule named like one of the engine indexes', () => {
    const [message] = messagesOf({ tables: [table('guests', 'account_userid_idx')] })
    expect(message).toContain('"account_userid_idx"')
    expect(message).toContain('the engine already keeps an index under that name on SQLite')
  })

  test('says nothing for names of their own, or for rules without a name', () => {
    expect(
      messagesOf({
        tables: [
          table('guests', 'uq_guest_attendance'),
          table('speakers', 'uq_speaker_attendance'),
          { name: 'rooms', unique: [{ fields: ['code'] }, 'code'] },
        ],
      })
    ).toEqual([])
  })

  test('reads nothing from a config that is not an object', () => {
    expect(messagesOf(undefined)).toEqual([])
    expect(messagesOf({ tables: 'nope' })).toEqual([])
  })
})
