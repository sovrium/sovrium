/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SubmitToSchema } from './submit-to'

describe('SubmitToSchema', () => {
  test('accepts table-only destination', () => {
    const result = Schema.decodeSync(SubmitToSchema)({ table: 'leads' })
    expect(result.table).toBe('leads')
  })

  test('accepts automation-only destination', () => {
    const result = Schema.decodeSync(SubmitToSchema)({ automation: 'notify-sales' })
    expect(result.automation).toBe('notify-sales')
  })

  test('accepts ledger-only destination (storeSubmission: true)', () => {
    const result = Schema.decodeSync(SubmitToSchema)({ storeSubmission: true })
    expect(result.storeSubmission).toBe(true)
  })

  test('accepts table + automation + mapping', () => {
    const result = Schema.decodeSync(SubmitToSchema)({
      table: 'support_tickets',
      automation: 'page-on-call',
      mapping: { userEmail: 'email' },
    })
    expect(result.table).toBe('support_tickets')
    expect(result.automation).toBe('page-on-call')
    expect(result.mapping?.userEmail).toBe('email')
  })

  test('accepts default (empty submitTo — ledger is active by default)', () => {
    // When `storeSubmission` is omitted it defaults to true (ledger active),
    // so an empty submitTo is valid — every submission lands in the ledger.
    const result = Schema.decodeSync(SubmitToSchema)({})
    expect(result.table).toBeUndefined()
    expect(result.automation).toBeUndefined()
    expect(result.storeSubmission).toBeUndefined()
  })

  test('rejects table + storeSubmission: false (still ok because table is set)', () => {
    const result = Schema.decodeSync(SubmitToSchema)({
      table: 'leads',
      storeSubmission: false,
    })
    expect(result.storeSubmission).toBe(false)
  })

  test('rejects all-falsy submitTo (storeSubmission: false, no table/automation)', () => {
    expect(() => Schema.decodeSync(SubmitToSchema)({ storeSubmission: false })).toThrow(
      /at least one of: table, automation, storeSubmission/
    )
  })

  test('rejects automation name with invalid pattern', () => {
    expect(() => Schema.decodeSync(SubmitToSchema)({ automation: 'Invalid_Name' })).toThrow()
  })
})
