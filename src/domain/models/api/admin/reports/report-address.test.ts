/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  reportAddressResponseSchema,
  reportFixResponseSchema,
  reportRequestParamsSchema,
  reportRequestResponseSchema,
  reportRunParamsSchema,
} from './report-address'

describe('reportRequestParamsSchema', () => {
  test('accepts the UUID a server assigns', () => {
    const { requestId } = decodeOrThrow(reportRequestParamsSchema)({
      requestId: '0b6c2f4e-9d1a-4c8e-b3f2-7a5d9e1c4b60',
    })
    expect(requestId).toBe('0b6c2f4e-9d1a-4c8e-b3f2-7a5d9e1c4b60')
  })

  test('accepts an id a proxy forwarded in X-Request-Id', () => {
    const { requestId } = decodeOrThrow(reportRequestParamsSchema)({ requestId: 'edge-7Hq2=' })
    expect(requestId).toBe('edge-7Hq2=')
  })

  test('rejects an id X-Request-Id would never have admitted', () => {
    for (const requestId of ['', 'a/b', 'id with space', 'x'.repeat(256)]) {
      expect(() => decodeOrThrow(reportRequestParamsSchema)({ requestId })).toThrow()
    }
  })
})

describe('reportRunParamsSchema', () => {
  test('accepts a UUID run id', () => {
    const { runId } = decodeOrThrow(reportRunParamsSchema)({
      runId: '11111111-2222-4333-8444-555555555555',
    })
    expect(runId).toBe('11111111-2222-4333-8444-555555555555')
  })

  test('rejects a run id that is not a UUID', () => {
    expect(() => decodeOrThrow(reportRunParamsSchema)({ runId: 'run-42' })).toThrow()
  })
})

describe('reportAddressResponseSchema', () => {
  test('accepts a prefilled new-issue address', () => {
    const url =
      'https://github.com/sovrium/sovrium/issues/new?template=bug.yml&title=start%3A+TypeError+%5Bsig%3A1a2b3c4d%5D'
    expect(decodeOrThrow(reportAddressResponseSchema)({ url }).url).toBe(url)
  })

  test('rejects a body without an absolute address', () => {
    expect(() => decodeOrThrow(reportAddressResponseSchema)({ url: '/issues/new' })).toThrow()
    expect(() => decodeOrThrow(reportAddressResponseSchema)({})).toThrow()
  })
})

describe('reportRequestResponseSchema', () => {
  test('accepts an address or a fix', () => {
    const url = 'https://github.com/sovrium/sovrium/issues/new?template=bug.yml'
    expect(decodeOrThrow(reportRequestResponseSchema)({ url })).toEqual({ url })
    expect(decodeOrThrow(reportRequestResponseSchema)({ fix: 'database-schema-drift' })).toEqual({
      fix: 'database-schema-drift',
    })
  })

  test('rejects a fix outside the closed vocabulary', () => {
    expect(() => decodeOrThrow(reportFixResponseSchema)({ fix: 'reboot' })).toThrow()
    expect(() => decodeOrThrow(reportRequestResponseSchema)({ fix: 'reboot' })).toThrow()
  })
})
