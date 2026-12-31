/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CALLER_READ_ONLY_KEY,
  consoleTableView,
  IMPORT_OPTION_LABELS_KEY,
  isTableOfCustomers,
  optionLabelsInEveryLanguage,
} from './console-table-view-service'
import { reachOfOrganization, reachOfStaff } from './organization-reach-service'
import type { SessionInfo } from './session-info'

const tasks = { name: 'tasks', fields: [{ name: 'due_date' }] }
const asWritten = (text: string) => text
const sessionAs = (role: string): SessionInfo => ({ userId: 'u-1', role }) as SessionInfo

describe('consoleTableView', () => {
  test('names the table and its fields readably for a caller who may change it', () => {
    const view = consoleTableView(tasks, {
      session: sessionAs('admin'),
      tables: [tasks],
      translate: asWritten,
    })
    expect(view as unknown).toEqual({
      name: 'tasks',
      labelPlural: 'Tasks',
      fields: [{ name: 'due_date', label: 'Due date' }],
    })
  })

  test('marks the table read-only for a role its update rule refuses', () => {
    const view = consoleTableView(tasks, {
      session: sessionAs('viewer'),
      tables: [tasks],
      translate: asWritten,
    }) as Readonly<Record<string, unknown>>
    expect(view[CALLER_READ_ONLY_KEY]).toBe(true)
  })

  test('leaves the table writable for a member whose group its update rule names', () => {
    const quotes = {
      name: 'quotes',
      fields: [],
      permissions: { update: ['admin', 'group:closers'] },
    }
    const closer = { userId: 'u-2', role: 'member', groups: ['closers'] } as SessionInfo
    const view = consoleTableView(quotes, {
      session: closer,
      tables: [quotes],
      translate: asWritten,
    }) as Readonly<Record<string, unknown>>
    expect(view[CALLER_READ_ONLY_KEY]).toBeUndefined()
    const outsider = consoleTableView(quotes, {
      session: sessionAs('member'),
      tables: [quotes],
      translate: asWritten,
    }) as Readonly<Record<string, unknown>>
    expect(outsider[CALLER_READ_ONLY_KEY]).toBe(true)
  })

  test('marks the table read-only when there is no caller', () => {
    const view = consoleTableView(tasks, {
      session: undefined,
      tables: [tasks],
      translate: asWritten,
    }) as Readonly<Record<string, unknown>>
    expect(view[CALLER_READ_ONLY_KEY]).toBe(true)
  })

  test('displays each declared label in the language of the caller, a field without one untouched', () => {
    const quotes = {
      name: 'quotes',
      fields: [
        { name: 'amount', label: '$t:amount' },
        { name: 'notes', label: 'Notes' },
        { name: 'sent_on' },
      ],
    }
    const dictionaries: ReadonlyArray<Readonly<Record<string, string>>> = [
      { '$t:amount': 'Net total' },
      { '$t:amount': 'Montant HT' },
    ]
    const labelsIn = dictionaries.map((words) => (text: string) => words[text] ?? text)
    const view = consoleTableView(quotes, {
      session: sessionAs('admin'),
      tables: [quotes],
      translate: labelsIn[1]!,
      labelsIn,
    }) as unknown as Readonly<Record<string, unknown>> & typeof quotes
    expect(view.fields[0]?.label).toBe('Montant HT')
  })

  test('carries each option label in every language, by option value', () => {
    const quotes = {
      name: 'quotes',
      fields: [
        {
          name: 'status',
          options: [{ value: 'Signed', label: '$t:signed' }, { value: 'Draft' }, 'Expired'],
        },
      ],
    }
    const dictionaries: ReadonlyArray<Readonly<Record<string, string>>> = [
      { '$t:signed': 'Signed off' },
      { '$t:signed': 'Signé' },
    ]
    const labelsIn = dictionaries.map((words) => (text: string) => words[text] ?? text)
    const view = consoleTableView(quotes, {
      session: sessionAs('admin'),
      tables: [quotes],
      translate: labelsIn[1]!,
      labelsIn,
    }) as unknown as Readonly<Record<string, unknown>>
    expect(view[IMPORT_OPTION_LABELS_KEY]).toEqual({ status: { Signed: ['Signed off', 'Signé'] } })
  })
})

describe('a table whose records belong to customers', () => {
  const plans = { name: 'plans', fields: [] }
  const app = {
    auth: { organizations: { sharedTables: ['plans'] } },
    tables: [tasks, plans],
  }
  const viewOf = (table: typeof tasks | typeof plans, reach: ReturnType<typeof reachOfStaff>) =>
    consoleTableView(table, {
      session: sessionAs('admin'),
      tables: app.tables,
      translate: asWritten,
      reach,
    })

  test('is marked, and read-only, for a caller reading those of every one', () => {
    const view = viewOf(tasks, reachOfStaff(app))
    expect(isTableOfCustomers([view], 'tasks')).toBe(true)
    expect((view as Readonly<Record<string, unknown>>)[CALLER_READ_ONLY_KEY]).toBe(true)
  })

  test('is not marked for one working in an organisation, nor is a shared table', () => {
    const hers = viewOf(tasks, reachOfOrganization(app, { id: 'org-a' }))
    const shared = viewOf(plans, reachOfStaff(app))
    expect(isTableOfCustomers([hers, shared], 'tasks')).toBe(false)
    expect(isTableOfCustomers([hers, shared], 'plans')).toBe(false)
    expect(isTableOfCustomers(undefined, 'tasks')).toBe(false)
    expect((shared as Readonly<Record<string, unknown>>)[CALLER_READ_ONLY_KEY]).toBeUndefined()
  })
})

describe('optionLabelsInEveryLanguage', () => {
  test('leaves out a field none of whose option labels the app translates', () => {
    const fields = [{ name: 'status', options: [{ value: 'Signed', label: '$t:missing' }] }]
    expect(optionLabelsInEveryLanguage(fields, [asWritten])).toEqual({})
  })
})
