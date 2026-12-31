/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { BusinessRuleViolationError } from '@/domain/errors/business-rule-violation-error'
import { OrganizationErasingError } from '@/domain/errors/organization-erasing-error'
import { refusedWriteOf, retryVerdictOf, writeFailureOutcome } from './write-failure'

/** A driver failure wrapped the way the write path wraps it. */
const wrapped = (message: string, driver: Record<string, unknown>) =>
  Object.assign(new Error(message), { cause: Object.assign(new Error('driver'), driver) })

describe('refusedWriteOf', () => {
  test('a value already taken keeps only the column its write path attributed', () => {
    const tagged = Object.assign(new Error('Unique constraint violation'), {
      _tag: 'UniqueConstraintViolationError',
      fieldName: 'badge',
    })
    expect(refusedWriteOf(tagged, { badge: 'B-1042' })).toEqual({ unique: true, column: 'badge' })
    const onUpdate = wrapped('Failed to update record 101 in employees', {
      errno: '23505',
      message: 'duplicate key value violates unique constraint "employees_badge_key"',
      constraint: 'employees_badge_key',
    })
    expect(refusedWriteOf(onUpdate, { badge: 'B-2077' })).toEqual({ unique: true })
  })

  test('names the column whose value the driver echoed', () => {
    const failure = wrapped('Failed to create record in employees', {
      message: 'invalid input syntax for type integer: "58317.50"',
    })
    expect(refusedWriteOf(failure, { name: 'Théo', salary: '58317.50' })).toEqual({
      unique: false,
      column: 'salary',
    })
  })

  test('names no column when the refusal cannot be pinned on one', () => {
    const failure = wrapped('Failed to create record in employees', {
      message: 'integer out of range',
    })
    expect(refusedWriteOf(failure, { salary: 4_294_967_297 })).toEqual({ unique: false })
  })
})

describe('writeFailureOutcome', () => {
  test('keeps the operator sentence and carries the structured refusal beside it', () => {
    const failure = wrapped('Failed to create record in employees', {
      message: 'invalid input syntax for type integer: "58317.50"',
    })
    const outcome = writeFailureOutcome(failure, { salary: '58317.50' })
    expect(outcome.status).toBe('failure')
    expect(outcome.error).toContain('invalid input syntax')
    expect(outcome.refusedWrite).toEqual({ unique: false, column: 'salary' })
  })
})

describe('retryVerdictOf', () => {
  const refusal = new BusinessRuleViolationError('invoices', [
    { rule: 'frozen', field: 'amount', message: 'A validated invoice is final.' },
  ])

  test('a business-rule refusal is never retried, wrapped or not', () => {
    expect(retryVerdictOf(refusal)).toEqual({ retryable: false })
    expect(retryVerdictOf(Object.assign(new Error('update failed'), { cause: refusal }))).toEqual({
      retryable: false,
    })
    expect(writeFailureOutcome(refusal, { amount: 1350 })).toMatchObject({
      status: 'failure',
      retryable: false,
    })
  })

  test('a write in an organisation being erased is never retried', () => {
    const refused = new Error('create failed', { cause: new OrganizationErasingError() })
    expect(retryVerdictOf(refused)).toEqual({ retryable: false })
  })

  test('any other failure is left to the retry loop', () => {
    expect(retryVerdictOf(new Error('connection reset'))).toEqual({})
    expect(writeFailureOutcome(new Error('connection reset'), {})).not.toHaveProperty('retryable')
  })
})
