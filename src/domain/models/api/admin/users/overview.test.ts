/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { usersOverviewQuerySchema, usersOverviewResponseSchema } from './overview'

const roles = [
  { name: 'admin', count: 1 },
  { name: 'admin-editor', count: 0 },
  { name: 'admin-viewer', count: 0 },
  { name: 'member', count: 6 },
  { name: 'operator', count: 2 },
  { name: 'viewer', count: 1 },
]

const validResponse = {
  totals: {
    users: 10,
    active_24h: 4,
    new_in_period: 2,
    roles,
    without_role: 0,
    invited: 3,
  },
  series: {
    interval: '1h' as const,
    points: [
      { timestamp: '2026-05-08T10:00:00.000Z', signups: 1, sessions_started: 3 },
      { timestamp: '2026-05-08T11:00:00.000Z', signups: 1, sessions_started: 5 },
    ],
  },
}

describe('usersOverviewQuerySchema', () => {
  test('applies the period=24h default when no fields are supplied', () => {
    const result = decodeOrThrow(usersOverviewQuerySchema)({})
    expect(result.period).toBe('24h')
  })

  test('accepts each documented preset', () => {
    expect(decodeOrThrow(usersOverviewQuerySchema)({ period: '24h' }).period).toBe('24h')
    expect(decodeOrThrow(usersOverviewQuerySchema)({ period: '7d' }).period).toBe('7d')
    expect(decodeOrThrow(usersOverviewQuerySchema)({ period: '30d' }).period).toBe('30d')
  })

  test('rejects an unknown preset', () => {
    expect(() => decodeOrThrow(usersOverviewQuerySchema)({ period: '1y' })).toThrow()
  })
})

describe('usersOverviewResponseSchema', () => {
  test('accepts a fully-populated response', () => {
    const result = decodeOrThrow(usersOverviewResponseSchema)(validResponse)
    expect(result.totals.users).toBe(10)
    expect(result.totals.roles[0]).toEqual({ name: 'admin', count: 1 })
    expect(result.series.points).toHaveLength(2)
  })

  test('accepts a response with an empty points array (zero-traffic period)', () => {
    const result = decodeOrThrow(usersOverviewResponseSchema)({
      ...validResponse,
      series: { interval: '1d' as const, points: [] },
    })
    expect(result.series.points).toEqual([])
  })

  test('rejects an unknown series interval', () => {
    expect(() =>
      decodeOrThrow(usersOverviewResponseSchema)({
        ...validResponse,
        series: { interval: '5m', points: [] },
      })
    ).toThrow()
  })

  test('rejects a series point with a non-ISO timestamp', () => {
    expect(() =>
      decodeOrThrow(usersOverviewResponseSchema)({
        ...validResponse,
        series: {
          interval: '1h' as const,
          points: [{ timestamp: 'recently', signups: 0, sessions_started: 0 }],
        },
      })
    ).toThrow()
  })

  test('rejects a non-integer users count', () => {
    expect(() =>
      decodeOrThrow(usersOverviewResponseSchema)({
        ...validResponse,
        totals: { ...validResponse.totals, users: 1.5 },
      })
    ).toThrow()
  })
})

describe('usersOverviewResponseSchema — per-role breakdown', () => {
  const withRoles = validResponse

  test('accepts one row per assignable role, a role nobody holds included', () => {
    const result = decodeOrThrow(usersOverviewResponseSchema)(withRoles)
    expect(result.totals.roles).toEqual(roles)
    expect(result.totals.without_role).toBe(0)
    expect(result.totals.invited).toBe(3)
  })

  test('accepts a declared role name beside the built-in ones', () => {
    const result = decodeOrThrow(usersOverviewResponseSchema)({
      ...withRoles,
      totals: { ...withRoles.totals, roles: [...roles, { name: 'accountant', count: 4 }] },
    })
    expect(result.totals.roles.map((row) => row.name)).toContain('accountant')
  })

  test('rejects a body missing roles, without_role or invited', () => {
    const { roles: _roles, ...noRoles } = validResponse.totals
    const { without_role: _withoutRole, ...noWithoutRole } = validResponse.totals
    const { invited: _invited, ...noInvited } = validResponse.totals
    ;[noRoles, noWithoutRole, noInvited].forEach((totals) => {
      expect(() =>
        decodeOrThrow(usersOverviewResponseSchema)({ ...validResponse, totals })
      ).toThrow()
    })
  })

  test('rejects the retired three-bucket by_role breakdown in place of roles', () => {
    const { roles: _roles, ...noRoles } = validResponse.totals
    expect(() =>
      decodeOrThrow(usersOverviewResponseSchema)({
        ...validResponse,
        totals: { ...noRoles, by_role: { admin: 1, operator: 2, member: 6 } },
      })
    ).toThrow()
  })

  test('rejects a negative role count', () => {
    expect(() =>
      decodeOrThrow(usersOverviewResponseSchema)({
        ...withRoles,
        totals: { ...withRoles.totals, roles: [{ name: 'viewer', count: -1 }] },
      })
    ).toThrow()
  })

  test('rejects a fractional role count', () => {
    expect(() =>
      decodeOrThrow(usersOverviewResponseSchema)({
        ...withRoles,
        totals: { ...withRoles.totals, roles: [{ name: 'viewer', count: 0.5 }] },
      })
    ).toThrow()
  })

  test('rejects a role row with an empty name', () => {
    expect(() =>
      decodeOrThrow(usersOverviewResponseSchema)({
        ...withRoles,
        totals: { ...withRoles.totals, roles: [{ name: '', count: 1 }] },
      })
    ).toThrow()
  })

  test('rejects a negative without_role or invited count', () => {
    expect(() =>
      decodeOrThrow(usersOverviewResponseSchema)({
        ...withRoles,
        totals: { ...withRoles.totals, without_role: -1 },
      })
    ).toThrow()
    expect(() =>
      decodeOrThrow(usersOverviewResponseSchema)({
        ...withRoles,
        totals: { ...withRoles.totals, invited: -2 },
      })
    ).toThrow()
  })
})
