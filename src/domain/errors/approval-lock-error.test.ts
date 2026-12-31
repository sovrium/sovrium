/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { APPROVAL_LOCK_REFUSAL, isApprovalLockRefusal } from './approval-lock-error'
import { findConstraintViolation } from './driver-failure'

describe('approval-lock refusals', () => {
  test('recognises the trigger message, and nothing else', () => {
    expect(isApprovalLockRefusal(APPROVAL_LOCK_REFUSAL)).toBe(true)
    expect(isApprovalLockRefusal(`trigger: ${APPROVAL_LOCK_REFUSAL}`)).toBe(true)
    expect(isApprovalLockRefusal('maxPerTarget reached for "event"')).toBe(false)
    expect(isApprovalLockRefusal(undefined)).toBe(false)
  })

  test('the driver classifier reads a SQLite trigger abort carrying it as approval-lock', () => {
    const abort = Object.assign(new Error(APPROVAL_LOCK_REFUSAL), {
      name: 'SQLiteError',
      code: 'SQLITE_CONSTRAINT_TRIGGER',
    })
    expect(findConstraintViolation(abort)).toBe('approval-lock')
  })

  test('the driver classifier reads the PostgreSQL SQLSTATE as approval-lock', () => {
    const raised = Object.assign(new Error(APPROVAL_LOCK_REFUSAL), {
      name: 'PostgresError',
      errno: 'SV423',
      code: 'SV423',
    })
    expect(findConstraintViolation(raised)).toBe('approval-lock')
  })
})
