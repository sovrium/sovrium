/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { runDetailSchema } from '@/domain/models/api/automations/runs'
import { buildDbRunDetailBody } from './run-read-handlers'
import type { PersistedRun } from '@/application/ports/repositories/automations/automation-run-repository'
import type { App } from '@/domain/models/app'

const app = { name: 'run-detail' } as App

const run = (fields: Partial<PersistedRun>): PersistedRun =>
  ({
    id: '0b8f5c2e-6d1a-4c3b-9e7f-2a4d6c8e0f13',
    automationName: 'nightly-digest',
    status: 'failed',
    triggerData: null,
    startedAt: '2026-11-27T09:00:00.000Z',
    completedAt: '2026-11-27T09:00:01.000Z',
    durationMs: 1000,
    error: 'boom',
    triggeredByUserId: null,
    startedByHand: false,
    startedAsGuest: false,
    triggerName: null,
    relay: null,
    valuesErasedAt: null,
    resumeAt: null,
    filesLedger: null,
    ...fields,
  }) as PersistedRun

describe('buildDbRunDetailBody', () => {
  test('the run a read model keeps for a repeated failure shows its count', () => {
    const body = buildDbRunDetailBody(app, run({ occurrences: 3 }), [])
    expect(body.occurrences).toBe(3)
    expect(Schema.decodeUnknownSync(runDetailSchema)(body).occurrences).toBe(3)
  })

  test('an ordinary run carries no count', () => {
    const body = buildDbRunDetailBody(app, run({}), [])
    expect('occurrences' in body).toBe(false)
    expect('occurrences' in Schema.decodeUnknownSync(runDetailSchema)(body)).toBe(false)
  })
})
