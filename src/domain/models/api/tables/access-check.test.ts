/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AccessCheckAnswerSchema, AccessCheckTableSchema } from './access-check'

const decodeTable = Schema.decodeUnknownSync(AccessCheckTableSchema)
const decodeAnswer = Schema.decodeUnknownSync(AccessCheckAnswerSchema)

const EMPLOYEES = {
  name: 'Employees',
  hidden: false,
  read: true,
  create: false,
  update: false,
  delete: false,
  hiddenDetails: ['Salary'],
  readOnlyDetails: ['Full name', 'Job title'],
  because: ['every signed-in person may read Employees', 'only admin may read Salary'],
}

describe('AccessCheckTableSchema', () => {
  test('accepts a kind of thing a member reads without its salary', () => {
    expect(decodeTable(EMPLOYEES).hiddenDetails).toEqual(['Salary'])
    expect(decodeTable(EMPLOYEES).someRecords).toBeUndefined()
  })

  test('accepts the note of a rule that narrows the records', () => {
    const narrowed = decodeTable({ ...EMPLOYEES, someRecords: 'only the ones they manage' })
    expect(narrowed.someRecords).toBe('only the ones they manage')
    expect(narrowed.read).toBe(true)
  })

  test('refuses a verdict that is not yes or no', () => {
    expect(() => decodeTable({ ...EMPLOYEES, read: 'depends' })).toThrow()
    expect(() => decodeTable({ ...EMPLOYEES, name: '' })).toThrow()
  })
})

describe('AccessCheckAnswerSchema', () => {
  test('accepts a window of kinds of thing with the true total', () => {
    const answer = decodeAnswer({
      as: 'member',
      summary: 'A member sees Employees but not their Salary.',
      tables: [EMPLOYEES],
      total: 20,
    })
    expect(answer.total).toBe(20)
    expect(answer.tables).toHaveLength(1)
  })

  test('refuses a negative total and an empty person', () => {
    expect(() => decodeAnswer({ as: 'member', summary: 'x', tables: [], total: -1 })).toThrow()
    expect(() => decodeAnswer({ as: '', summary: 'x', tables: [], total: 0 })).toThrow()
  })
})
