/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  matchesSearchTerm,
  requestEndedAt,
  requestRecordLabel,
  signersSummary,
} from './signature-request-summary-service'

describe('requestEndedAt', () => {
  test('is the completion instant when there is one', () => {
    expect(requestEndedAt({ status: 'declined', completedAt: '2026-11-03T10:00:00.000Z' })).toBe(
      '2026-11-03T10:00:00.000Z'
    )
  })

  test('is the deadline of an expired request', () => {
    expect(requestEndedAt({ status: 'expired', expiresAt: '2026-11-04T00:00:00.000Z' })).toBe(
      '2026-11-04T00:00:00.000Z'
    )
  })

  test('is absent while the request is open', () => {
    expect(requestEndedAt({ status: 'pending', expiresAt: '2026-11-04T00:00:00.000Z' })).toBe(
      undefined
    )
  })
})

describe('signersSummary', () => {
  test('lists each signer in position order with her status in the API words', () => {
    expect(
      signersSummary([
        { name: 'manager', position: 1, status: 'waiting', displayName: 'Grace Hopper' },
        { name: 'employee', position: 0, status: 'invited', displayName: 'Ada Lovelace' },
      ])
    ).toBe('Ada Lovelace: sent · Grace Hopper: waiting')
  })

  test('falls back to the name in the flow once the display name is gone', () => {
    expect(signersSummary([{ name: 'employee', position: 0, status: 'signed' }])).toBe(
      'employee: signed'
    )
  })

  test('is empty for a request without signers', () => {
    expect(signersSummary([])).toBe('')
  })
})

describe('requestRecordLabel', () => {
  test('names the table and the id', () => {
    expect(requestRecordLabel({ tableName: 'contracts', recordId: '12' })).toBe('contracts · 12')
  })
})

describe('matchesSearchTerm', () => {
  test('matches everything without a term', () => {
    expect(matchesSearchTerm(['a'], undefined)).toBe(true)
  })

  test('matches a substring, case ignored', () => {
    expect(matchesSearchTerm(['employment_contract', 'Ada Lovelace: sent'], 'LOVE')).toBe(true)
  })

  test('treats wildcard characters literally', () => {
    expect(matchesSearchTerm(['contracts · 12'], '%')).toBe(false)
  })
})
