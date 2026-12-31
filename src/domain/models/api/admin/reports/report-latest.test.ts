/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { reportInstallationResponseSchema, reportLatestResponseSchema } from './report-latest'

const ADDRESS =
  'https://github.com/sovrium/sovrium/issues/new?template=bug.yml&title=request%3A+TypeError+%5Bsig%3A1a2b3c4d%5D'

describe('reportLatestResponseSchema', () => {
  test('accepts the address and the request it is about', () => {
    const decoded = decodeOrThrow(reportLatestResponseSchema)({
      url: ADDRESS,
      requestId: '0b6c2f4e-9d1a-4c8e-b3f2-7a5d9e1c4b60',
    })
    expect(decoded.url).toBe(ADDRESS)
    expect(decoded.requestId).toBe('0b6c2f4e-9d1a-4c8e-b3f2-7a5d9e1c4b60')
  })

  test('rejects a body naming no request, or no absolute address', () => {
    expect(() => decodeOrThrow(reportLatestResponseSchema)({ url: ADDRESS })).toThrow()
    expect(() =>
      decodeOrThrow(reportLatestResponseSchema)({ url: ADDRESS, requestId: '' })
    ).toThrow()
    expect(() =>
      decodeOrThrow(reportLatestResponseSchema)({ url: '/issues/new', requestId: 'abc' })
    ).toThrow()
  })
})

describe('reportInstallationResponseSchema', () => {
  test('accepts the blank bug form address', () => {
    const url = 'https://github.com/sovrium/sovrium/issues/new?template=bug.yml&database=SQLite'
    expect(decodeOrThrow(reportInstallationResponseSchema)({ url }).url).toBe(url)
  })

  test('rejects a body without an absolute address', () => {
    expect(() => decodeOrThrow(reportInstallationResponseSchema)({})).toThrow()
  })
})
