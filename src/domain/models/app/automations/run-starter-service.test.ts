/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  handStarterOfStoredRun,
  runsReadByAdminOnly,
  webhookStartsByHand,
} from './run-starter-service'
import type { Trigger } from './trigger'

describe('handStarterOfStoredRun', () => {
  test('a run nobody started carries on as the system', () => {
    expect(
      handStarterOfStoredRun({ startedByHand: false, triggeredByUserId: 'u-1' })
    ).toBeUndefined()
  })

  test('a hand-started run carries on as the person who started it', () => {
    expect(handStarterOfStoredRun({ startedByHand: true, triggeredByUserId: 'u-1' })).toEqual({
      startedByHand: true,
      userId: 'u-1',
    })
  })

  test('a run a visitor started carries on as a visitor', () => {
    expect(
      handStarterOfStoredRun({ startedByHand: true, startedAsGuest: true, triggeredByUserId: null })
    ).toEqual({ startedByHand: true, userId: undefined, startedAsGuest: true })
  })

  test('a hand-started run whose starter was erased names nobody', () => {
    expect(handStarterOfStoredRun({ startedByHand: true, triggeredByUserId: null })).toEqual({
      startedByHand: true,
      userId: undefined,
    })
  })
})

describe('webhookStartsByHand', () => {
  const session = {
    type: 'webhook',
    method: 'GET',
    auth: { type: 'session', requiredRole: 'admin' },
  } as unknown as Trigger
  const bearer = {
    type: 'webhook',
    method: 'GET',
    auth: { type: 'bearer', token: 'secret' },
  } as unknown as Trigger

  test('a session webhook a person called is started by hand by them', () => {
    expect(webhookStartsByHand(session, 'u-1', undefined)).toBe(true)
    expect(webhookStartsByHand(session, 'u-1', false)).toBe(true)
  })

  test('a session webhook acting as the system for a machine is not started by hand', () => {
    expect(webhookStartsByHand(session, 'u-1', true)).toBe(false)
  })

  test('a session webhook nobody identified, and any other auth, run as the system', () => {
    expect(webhookStartsByHand(session, undefined, undefined)).toBe(false)
    expect(webhookStartsByHand(bearer, 'u-1', undefined)).toBe(false)
  })
})

describe('runsReadByAdminOnly', () => {
  const webhook = (auth: Record<string, unknown>) =>
    ({ type: 'webhook', method: 'POST', auth }) as unknown as Trigger
  const manual = { type: 'manual' } as unknown as Trigger

  test('an automation with a webhook declaring runAs system is read by an admin only', () => {
    expect(
      runsReadByAdminOnly({
        triggers: [manual, webhook({ type: 'session', requiredRole: 'node', runAs: 'system' })],
      })
    ).toBe(true)
  })

  test('any other automation is not', () => {
    expect(runsReadByAdminOnly({ triggers: [webhook({ type: 'session' })] })).toBe(false)
    expect(runsReadByAdminOnly({ triggers: [manual] })).toBe(false)
  })
})
