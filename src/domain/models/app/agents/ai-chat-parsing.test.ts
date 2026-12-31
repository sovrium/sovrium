/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  findReferencedTable,
  findSelectOptionMention,
  normaliseSeparators,
  QUOTED_RE,
  type NamedTable,
  type OptionableField,
} from './ai-chat-parsing'

const tickets: NamedTable = { name: 'tickets' }
const adminLogs: NamedTable = { name: 'admin-logs' }
const contacts: NamedTable = { name: 'contacts' }

describe('normaliseSeparators', () => {
  test('lowercases the input', () => {
    expect(normaliseSeparators('Admin Logs')).toBe('admin logs')
  })

  test('collapses hyphens and underscores to single spaces', () => {
    expect(normaliseSeparators('admin-logs')).toBe('admin logs')
    expect(normaliseSeparators('customer_name')).toBe('customer name')
    expect(normaliseSeparators('a--b__c')).toBe('a b c')
  })
})

describe('findReferencedTable', () => {
  test('matches a plural table name', () => {
    expect(findReferencedTable('How many tickets are open?', [tickets])?.name).toBe('tickets')
  })

  test('matches the singular form of a plural table name', () => {
    expect(findReferencedTable('Create a new contact', [contacts])?.name).toBe('contacts')
  })

  test('matches a hyphenated table name against a space-separated phrase', () => {
    expect(findReferencedTable('Show admin logs', [adminLogs])?.name).toBe('admin-logs')
  })

  test('returns undefined when no table is referenced', () => {
    expect(findReferencedTable('How many widgets?', [tickets])).toBeUndefined()
  })

  test('returns the first matching table when several could match', () => {
    expect(findReferencedTable('list tickets and contacts', [tickets, contacts])?.name).toBe(
      'tickets'
    )
  })
})

describe('findSelectOptionMention', () => {
  const fields: ReadonlyArray<OptionableField> = [
    { name: 'status', options: ['open', 'resolved'] },
    { name: 'priority', options: ['low', 'high'] },
    { name: 'title' },
  ]

  test('finds a mentioned single-select option and its owning field', () => {
    expect(findSelectOptionMention('show open tickets', fields)).toEqual({
      field: 'status',
      value: 'open',
    })
  })

  test('matches on a word boundary, not inside a larger word', () => {
    // "lowest" must NOT match the "low" priority option.
    expect(findSelectOptionMention('the lowest ranked item', fields)).toBeUndefined()
  })

  test('returns undefined when no option of any field is mentioned', () => {
    expect(findSelectOptionMention('a plain message', fields)).toBeUndefined()
  })

  test('ignores fields without options', () => {
    expect(findSelectOptionMention('title', [{ name: 'title' }])).toBeUndefined()
  })
})

describe('QUOTED_RE', () => {
  test('captures a double-quoted literal', () => {
    expect('email is "not-valid"'.match(QUOTED_RE)?.[1]).toBe('not-valid')
  })

  test('captures a single-quoted literal', () => {
    expect("status to 'late'".match(QUOTED_RE)?.[1]).toBe('late')
  })

  test('does not match an unquoted string', () => {
    expect('no quotes here'.match(QUOTED_RE)).toBeNull()
  })
})
