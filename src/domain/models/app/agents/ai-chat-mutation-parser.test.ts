/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseMutationIntent, type MutationTable } from './ai-chat-mutation-parser'

const contacts: MutationTable = {
  name: 'contacts',
  fields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'email', type: 'email' },
    { name: 'phone', type: 'single-line-text' },
  ],
}

const tickets: MutationTable = {
  name: 'tickets',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'status', type: 'single-select', options: ['open', 'resolved', 'closed'] },
  ],
}

const orders: MutationTable = {
  name: 'orders',
  fields: [{ name: 'status', type: 'single-select', options: ['draft', 'active'] }],
}

const employees: MutationTable = {
  name: 'employees',
  fields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'salary', type: 'number' },
  ],
}

describe('parseMutationIntent', () => {
  test('returns undefined when no table is referenced', () => {
    expect(parseMutationIntent('What is the weather today?', [contacts])).toBeUndefined()
  })

  test('returns undefined for an empty table list', () => {
    expect(parseMutationIntent('Create a contact named Bob', [])).toBeUndefined()
  })

  describe('create intent', () => {
    test('extracts name and email from a free-text create message', () => {
      const intent = parseMutationIntent('Create a new contact: John Doe, john@example.com', [
        contacts,
      ])
      expect(intent).toEqual({
        kind: 'create',
        table: 'contacts',
        data: { name: 'John Doe', email: 'john@example.com' },
      })
    })

    test('extracts a phone token into a phone-named field', () => {
      const intent = parseMutationIntent(
        'Create a new contact: Jane Roe, jane@example.com, phone 555-0123',
        [contacts]
      )
      expect(intent?.kind).toBe('create')
      if (intent?.kind === 'create') {
        expect(intent.data.phone).toBe('555-0123')
      }
    })

    test('maps an invalid quoted email value to the email field', () => {
      const intent = parseMutationIntent('Create contact with email "not-valid"', [contacts])
      expect(intent?.kind).toBe('create')
      if (intent?.kind === 'create') {
        expect(intent.data.email).toBe('not-valid')
      }
    })

    test('recognises the "add" verb', () => {
      const intent = parseMutationIntent('Add a contact: Sam Smith', [contacts])
      expect(intent?.kind).toBe('create')
    })
  })

  describe('update intent', () => {
    test('parses a single-record update with an explicit #id', () => {
      const intent = parseMutationIntent('Mark ticket #42 as resolved', [tickets])
      expect(intent).toEqual({
        kind: 'update',
        table: 'tickets',
        recordId: 42,
        data: { status: 'resolved' },
        bulk: false,
      })
    })

    test('flags a bulk update when the message says "all"', () => {
      const intent = parseMutationIntent("Set all orders to status 'active'", [orders])
      expect(intent?.kind).toBe('update')
      if (intent?.kind === 'update') {
        expect(intent.bulk).toBe(true)
        expect(intent.recordId).toBeUndefined()
        expect(intent.data).toEqual({ status: 'active' })
      }
    })

    test('an explicit #id update is never bulk even with the word "all"', () => {
      const intent = parseMutationIntent('Update all fields of ticket #7 to resolved', [tickets])
      expect(intent?.kind).toBe('update')
      if (intent?.kind === 'update') {
        expect(intent.bulk).toBe(false)
        expect(intent.recordId).toBe(7)
      }
    })

    test('extracts a number-typed field value from an update message', () => {
      const intent = parseMutationIntent("Update Alice's salary to 60000 in employees", [employees])
      expect(intent?.kind).toBe('update')
      if (intent?.kind === 'update') {
        expect(intent.data).toEqual({ salary: 60_000 })
      }
    })

    test('strips thousands separators from a number-typed update value', () => {
      const intent = parseMutationIntent('Set salary to 75,500 in employees', [employees])
      expect(intent?.kind).toBe('update')
      if (intent?.kind === 'update') {
        expect(intent.data).toEqual({ salary: 75_500 })
      }
    })
  })

  describe('delete intent', () => {
    test('parses a delete with a select-option filter', () => {
      const intent = parseMutationIntent('Delete all draft orders', [orders])
      expect(intent).toEqual({
        kind: 'delete',
        table: 'orders',
        filter: { column: 'status', value: 'draft' },
      })
    })

    test('parses a delete without a filter when no option is mentioned', () => {
      const intent = parseMutationIntent('Delete the orders', [orders])
      expect(intent).toEqual({ kind: 'delete', table: 'orders' })
    })
  })

  test('matches a table by its singular name', () => {
    const intent = parseMutationIntent('Mark ticket #1 as closed', [tickets])
    expect(intent?.table).toBe('tickets')
  })
})

describe('parseMutationIntent, email token', () => {
  test('takes the address without the full stop that ends the sentence', () => {
    const intent = parseMutationIntent(
      'Create a new contact: Élodie Roux, élodie@exemple.example.',
      [contacts]
    )
    expect(intent?.kind).toBe('create')
    if (intent?.kind === 'create') {
      expect(intent.data.email).toBe('élodie@exemple.example')
    }
  })
})
