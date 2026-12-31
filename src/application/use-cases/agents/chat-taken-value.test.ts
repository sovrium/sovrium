/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DatabaseError } from '@/domain/errors'
import { UniqueConstraintViolationError } from '@/domain/errors/unique-constraint-violation-error'
import {
  isTakenValue,
  takenCreateMessage,
  takenFieldOf,
  takenUpdateMessage,
} from './chat-taken-value'

/** The driver's own refusal of a taken value, as SQLite words it. */
const sqliteTaken = Object.assign(new Error('UNIQUE constraint failed: invoices.invoice_number'), {
  code: 'SQLITE_CONSTRAINT_UNIQUE',
})

describe('isTakenValue', () => {
  test('recognises the tagged refusal a write road raises', () => {
    expect(isTakenValue(new UniqueConstraintViolationError('taken'))).toBe(true)
  })

  test("recognises the driver's refusal beneath a database failure", () => {
    expect(isTakenValue(new DatabaseError('Failed to update record', sqliteTaken))).toBe(true)
  })

  test('leaves every other failure alone', () => {
    expect(isTakenValue(new Error('connection reset'))).toBe(false)
  })
})

describe('takenFieldOf', () => {
  test('reads the field the write road attributed', () => {
    const taken = new UniqueConstraintViolationError('taken', undefined, 'email')
    expect(takenFieldOf(taken, { email: 'jane@press.example' })).toBe('email')
  })

  test("recovers the field from the driver's refusal, among the fields written", () => {
    const failure = new DatabaseError('Failed to update record', sqliteTaken)
    expect(takenFieldOf(failure, { invoice_number: 1001 })).toBe('invoice_number')
  })

  test('names no field the person did not write', () => {
    const failure = new DatabaseError('Failed to update record', sqliteTaken)
    expect(takenFieldOf(failure, { customer: 'Le Monde' })).toBeUndefined()
  })
})

describe('the sentences', () => {
  test('a create names the table and the field', () => {
    expect(takenCreateMessage('contacts', 'email')).toBe(
      'No record was created in "contacts": another record already holds this value of "email".'
    )
  })

  test('an update names the record, the table and the field', () => {
    expect(takenUpdateMessage('invoices', '2', 'invoice_number')).toBe(
      'Record #2 in "invoices" was not updated: another record already holds this value of "invoice_number".'
    )
  })

  test('a field that cannot be told is left unnamed', () => {
    expect(takenCreateMessage('contacts', undefined)).toBe(
      'No record was created in "contacts": another record already holds one of its values.'
    )
  })
})
