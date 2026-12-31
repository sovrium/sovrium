/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { guestPlaceholderAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { buildAdminRunItem } from './automations-run-item'
import type { AdminAutomationRunRow } from '@/application/ports/repositories/automations/admin-automations-repository'
import type { App } from '@/domain/models/app'

const app = { name: 'runs' } as unknown as App

const row = (actedAsEmail: string | null): AdminAutomationRunRow => ({
  id: 'r1',
  automationName: 'nightly',
  status: 'success',
  triggerName: null,
  triggerData: null,
  startedAt: '2026-11-11T00:00:00.000Z',
  completedAt: '2026-11-11T00:00:01.000Z',
  durationMs: 1000,
  error: null,
  createdAt: '2026-11-11T00:00:00.000Z',
  valuesErasedAt: null,
  actedAsEmail,
  actedAsName: actedAsEmail === null ? null : 'Guest',
  relay: null,
})

describe('the account a run acted as, in the runs list', () => {
  test('an account without an address reads an empty address, never the placeholder', () => {
    const item = buildAdminRunItem(app, row(guestPlaceholderAddress('7f3a')), 1, 'en')
    expect(item.actedAs).toEqual({ email: '', name: 'Guest' })
  })

  test('an account with an address reads it', () => {
    const item = buildAdminRunItem(app, row('odile@example.com'), 1, 'en')
    expect(item.actedAs).toEqual({ email: 'odile@example.com', name: 'Guest' })
  })

  test('an erased account, or none, reads null', () => {
    expect(buildAdminRunItem(app, row(null), 1, 'en').actedAs).toBeNull()
  })
})
