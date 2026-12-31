/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  MAX_PROPOSAL_RECORDS,
  proposalsDismissedResponseSchema,
  proposalsRequestSchema,
  proposalsRequestedResponseSchema,
} from './proposals'

describe('proposalsRequestSchema', () => {
  const decode = decodeOrThrow(proposalsRequestSchema)

  test('accepts a field and record ids given as numbers or strings', () => {
    expect(decode({ field: 'summary', recordIds: [1, '2'] })).toEqual({
      field: 'summary',
      recordIds: [1, '2'],
    })
  })

  test(`accepts exactly ${MAX_PROPOSAL_RECORDS} records`, () => {
    const recordIds = Array.from({ length: MAX_PROPOSAL_RECORDS }, (_, index) => index + 1)
    expect(decode({ field: 'summary', recordIds }).recordIds).toHaveLength(MAX_PROPOSAL_RECORDS)
  })

  test('refuses no record and more than the ceiling', () => {
    expect(() => decode({ field: 'summary', recordIds: [] })).toThrow()
    const tooMany = Array.from({ length: MAX_PROPOSAL_RECORDS + 1 }, (_, index) => index + 1)
    expect(() => decode({ field: 'summary', recordIds: tooMany })).toThrow()
  })

  test('refuses an empty field name and a missing field', () => {
    expect(() => decode({ field: '', recordIds: [1] })).toThrow()
    expect(() => decode({ recordIds: [1] })).toThrow()
  })

  test('refuses a record id that is neither a string nor an integer', () => {
    expect(() => decode({ field: 'summary', recordIds: [1.5] })).toThrow()
    expect(() => decode({ field: 'summary', recordIds: [{ id: 1 }] })).toThrow()
  })
})

describe('proposal responses', () => {
  test('the ask answer carries how many records were asked for', () => {
    expect(decodeOrThrow(proposalsRequestedResponseSchema)({ requested: 2 })).toEqual({
      requested: 2,
    })
  })

  test('the dismiss answer carries how many proposals were removed', () => {
    expect(decodeOrThrow(proposalsDismissedResponseSchema)({ dismissed: 1 })).toEqual({
      dismissed: 1,
    })
  })
})
