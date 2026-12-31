/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  adminOverviewResponseSchema,
  overviewConnectionsSchema,
  overviewRunsSchema,
} from './overview'

/**
 * A fully-populated overview body. Mirrors the documented provenance: a small
 * app with records, submissions, a couple of recent runs, a few users, some
 * stored bytes, and two connections of which one is healthy.
 */
const validResponse = {
  records: { total: 124 },
  submissions: { total: 18 },
  runs: { recent: 12, successRate: 0.916_666_666_666_666_6 },
  users: { total: 4 },
  storage: { totalBytes: 1_048_576 },
  connections: { total: 2, healthy: 1 },
}

/**
 * The cold-start / nothing-configured shape every field must accept: zeroed
 * counts and a 100%-healthy (1.0) success rate (the "no runs ⇒ healthy by
 * default" convention inherited from automations-overview).
 */
const emptyResponse = {
  records: { total: 0 },
  submissions: { total: 0 },
  runs: { recent: 0, successRate: 1 },
  users: { total: 0 },
  storage: { totalBytes: 0 },
  connections: { total: 0, healthy: 0 },
}

describe('adminOverviewResponseSchema', () => {
  test('accepts a fully-populated cross-domain roll-up', () => {
    const result = decodeOrThrow(adminOverviewResponseSchema)(validResponse)
    expect(result.records.total).toBe(124)
    expect(result.submissions.total).toBe(18)
    expect(result.runs.recent).toBe(12)
    expect(result.users.total).toBe(4)
    expect(result.storage.totalBytes).toBe(1_048_576)
    expect(result.connections.total).toBe(2)
    expect(result.connections.healthy).toBe(1)
  })

  test('accepts the cold-start zeroed shape (nothing configured yet)', () => {
    const result = decodeOrThrow(adminOverviewResponseSchema)(emptyResponse)
    expect(result.records.total).toBe(0)
    expect(result.runs.successRate).toBe(1)
    expect(result.connections.healthy).toBe(0)
  })

  test('rejects a body missing a required domain block', () => {
    const { connections: _omitted, ...withoutConnections } = validResponse
    expect(() => decodeOrThrow(adminOverviewResponseSchema)(withoutConnections)).toThrow()
  })

  test('rejects a negative record count', () => {
    expect(() =>
      decodeOrThrow(adminOverviewResponseSchema)({
        ...validResponse,
        records: { total: -1 },
      })
    ).toThrow()
  })

  test('rejects a non-integer user count', () => {
    expect(() =>
      decodeOrThrow(adminOverviewResponseSchema)({
        ...validResponse,
        users: { total: 4.5 },
      })
    ).toThrow()
  })
})

describe('adminOverviewResponseSchema — the `degraded` marker', () => {
  test('a healthy body carries no marker on any block', () => {
    const result = decodeOrThrow(adminOverviewResponseSchema)(validResponse)
    expect(result.records.degraded).toBeUndefined()
    expect(result.submissions.degraded).toBeUndefined()
    expect(result.runs.degraded).toBeUndefined()
    expect(result.users.degraded).toBeUndefined()
    expect(result.storage.degraded).toBeUndefined()
    expect(result.connections.degraded).toBeUndefined()
  })

  test('a block whose source could not be read carries `degraded: true` beside its zero fallback', () => {
    const result = decodeOrThrow(adminOverviewResponseSchema)({
      ...emptyResponse,
      submissions: { total: 0, degraded: true },
    })
    expect(result.submissions.degraded).toBe(true)
    expect(result.submissions.total).toBe(0)
    // The other five stay unmarked — degradation is per block, not global.
    expect(result.records.degraded).toBeUndefined()
  })

  test('several blocks may be marked at once', () => {
    const result = decodeOrThrow(adminOverviewResponseSchema)({
      ...emptyResponse,
      records: { total: 0, degraded: true },
      storage: { totalBytes: 0, degraded: true },
    })
    expect(result.records.degraded).toBe(true)
    expect(result.storage.degraded).toBe(true)
    expect(result.users.degraded).toBeUndefined()
  })

  test('rejects `degraded: false` — absence is the only spelling for healthy', () => {
    // One state, one spelling. Admitting `false` would give a client two ways
    // to say "measured" and invite reading the absent key as a third case.
    expect(() =>
      decodeOrThrow(adminOverviewResponseSchema)({
        ...validResponse,
        users: { total: 4, degraded: false },
      })
    ).toThrow()
  })

  test('rejects a non-boolean marker', () => {
    expect(() =>
      decodeOrThrow(adminOverviewResponseSchema)({
        ...validResponse,
        runs: { recent: 12, successRate: 1, degraded: 'yes' },
      })
    ).toThrow()
  })

  test('accepts an explicit `undefined` marker (optionalField, not optionalKey)', () => {
    // `Schema.optionalKey` REJECTS a present key holding `undefined`, which is
    // how a caller that spreads an unset field gets a failure on the response
    // gate. `optionalField` is the half that accepts all three inputs, and the
    // marker must not reintroduce the narrow one.
    const result = decodeOrThrow(adminOverviewResponseSchema)({
      ...validResponse,
      storage: { totalBytes: 1_048_576, degraded: undefined },
    })
    expect(result.storage.degraded).toBeUndefined()
  })
})

describe('overviewRunsSchema', () => {
  test('accepts a successRate at the 0 and 1 bounds', () => {
    expect(decodeOrThrow(overviewRunsSchema)({ recent: 5, successRate: 0 }).successRate).toBe(0)
    expect(decodeOrThrow(overviewRunsSchema)({ recent: 5, successRate: 1 }).successRate).toBe(1)
  })

  test('rejects a successRate above 1', () => {
    expect(() => decodeOrThrow(overviewRunsSchema)({ recent: 5, successRate: 1.5 })).toThrow()
  })

  test('rejects a successRate below 0', () => {
    expect(() => decodeOrThrow(overviewRunsSchema)({ recent: 5, successRate: -0.1 })).toThrow()
  })

  test('rejects a non-integer recent run count', () => {
    expect(() => decodeOrThrow(overviewRunsSchema)({ recent: 5.5, successRate: 1 })).toThrow()
  })
})

describe('overviewConnectionsSchema', () => {
  test('accepts a connections block where healthy equals total', () => {
    const result = decodeOrThrow(overviewConnectionsSchema)({ total: 3, healthy: 3 })
    expect(result.total).toBe(3)
    expect(result.healthy).toBe(3)
  })

  test('accepts a connections block where none are healthy', () => {
    const result = decodeOrThrow(overviewConnectionsSchema)({ total: 2, healthy: 0 })
    expect(result.healthy).toBe(0)
  })

  test('rejects a negative healthy count', () => {
    expect(() => decodeOrThrow(overviewConnectionsSchema)({ total: 2, healthy: -1 })).toThrow()
  })
})
