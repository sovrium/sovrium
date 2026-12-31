/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  accessCheckJson,
  accessCheckSummary,
  accessCheckText,
  fitAccessCheckAnswer,
  whoWords,
} from './access-check-answer-service'
import type { AccessCheckTable } from '@/domain/models/api/tables/access-check'

const visible = (name: string, overrides: Partial<AccessCheckTable> = {}): AccessCheckTable => ({
  name,
  hidden: false,
  read: true,
  create: false,
  update: false,
  delete: false,
  hiddenDetails: [],
  readOnlyDetails: [],
  because: [`every signed-in person may read ${name}`],
  ...overrides,
})

const hidden = (name: string): AccessCheckTable => ({
  ...visible(name),
  hidden: true,
  read: false,
  because: [
    `only admin may read ${name}`,
    `asking for ${name}, this person is told they are not found`,
  ],
})

const bytes = (text: string) => new TextEncoder().encode(text).length

describe('whoWords', () => {
  test('names the person', () => {
    expect(whoWords('member')).toBe('A member')
    expect(whoWords('admin')).toBe('An admin')
    expect(whoWords('anyone')).toBe('A visitor who is not signed in')
  })
})

describe('accessCheckSummary', () => {
  test('answers about one detail', () => {
    const employees = visible('Employees', { hiddenDetails: ['Salary'] })
    expect(accessCheckSummary('member', [employees], 'Salary')).toBe(
      'A member can see Employees, but not their Salary: it is hidden from them.'
    )
    expect(accessCheckSummary('member', [employees], 'Full name')).toBe(
      'A member can see the Full name of Employees, but cannot change it.'
    )
    expect(accessCheckSummary('member', [hidden('Payroll runs')], 'Period')).toContain('not found')
  })

  test('answers about one kind of thing', () => {
    expect(
      accessCheckSummary('member', [visible('Bookings', { create: true, update: true })])
    ).toBe('A member can see, add and change Bookings, but cannot delete them.')
    expect(accessCheckSummary('member', [hidden('Payroll runs')])).toBe(
      'A member cannot see Payroll runs: asking for them, they are told they are not found.'
    )
  })

  test('answers about the whole app, and stays within 500 bytes', () => {
    const tables = [visible('Employees', { hiddenDetails: ['Salary'] }), hidden('Payroll runs')]
    expect(accessCheckSummary('member', tables)).toBe(
      'A member can see 1 of the 2 kinds of thing; hidden from them, and not found when asked: Payroll runs; they cannot read the Salary of Employees.'
    )
    const many = Array.from({ length: 60 }, (_, index) =>
      visible(`A kind of thing with a very long name number ${String(index)}`, {
        hiddenDetails: ['A detail with a long label that nobody may read'],
      })
    )
    expect(bytes(accessCheckSummary('member', many))).toBeLessThanOrEqual(500)
  })

  test('says there is nothing to see in an app with no kinds of thing', () => {
    expect(accessCheckSummary('member', [])).toContain('nothing to see')
  })
})

describe('fitAccessCheckAnswer', () => {
  test('keeps every kind of thing when they fit', () => {
    const answer = fitAccessCheckAnswer('member', 'A member can see both.', [
      visible('Invoices'),
      visible('Clients'),
    ])
    expect(answer.tables.length).toBe(2)
    expect(answer.total).toBe(2)
    expect(accessCheckText(answer)).not.toContain('--about')
  })

  test('keeps a window within 4,096 bytes in both forms, with the true total', () => {
    const tables = Array.from({ length: 40 }, (_, index) =>
      visible(`Things number ${String(index)}`, {
        because: Array.from({ length: 6 }, () => 'only admin may read a detail with a long label'),
      })
    )
    const answer = fitAccessCheckAnswer('member', 'A member can see all 40 kinds of thing.', tables)
    expect(answer.total).toBe(40)
    expect(answer.tables.length).toBeGreaterThan(0)
    expect(answer.tables.length).toBeLessThan(40)
    expect(bytes(accessCheckJson(answer))).toBeLessThanOrEqual(4096)
    const text = accessCheckText(answer)
    expect(bytes(text)).toBeLessThanOrEqual(4096)
    expect(text).toContain(`${String(40 - answer.tables.length)} more kinds of thing`)
    expect(text).toContain('--about')
  })
})

describe('accessCheckText', () => {
  test('opens with the summary and gives one line per kind of thing', () => {
    const text = accessCheckText({
      as: 'member',
      summary: 'A member can see 1 of the 2 kinds of thing.',
      tables: [
        visible('Employees', {
          hiddenDetails: ['Salary'],
          readOnlyDetails: ['Badge'],
          someRecords: 'only the records whose Owner is this person',
        }),
        hidden('Payroll runs'),
      ],
      total: 2,
    })
    const lines = text.split('\n')
    expect(lines[0]).toBe('A member can see 1 of the 2 kinds of thing.')
    expect(lines[1]).toContain('hidden: Salary')
    expect(lines[1]).toContain('read-only: Badge')
    expect(lines[1]).toContain('only the records whose Owner is this person')
    expect(lines[2]).toContain('Payroll runs: hidden, not found when asked')
  })
})
