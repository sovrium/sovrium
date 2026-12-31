/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  automationOperationalStateSchema,
  automationCatalogItemSchema,
  automationsCatalogResponseSchema,
  automationPauseParamsSchema,
} from './pause'
import type { AutomationOperationalStateResponse } from './pause'
import type { AutomationOperationalState } from '@/domain/models/app/automations/automation-operational-state'

/**
 * COMPILE-TIME LOCKSTEP between the API contract's state enum and the domain
 * type the twelve-gate predicate actually decides with.
 *
 * These two mutual assignments fail `tsc` the moment either side gains, loses
 * or renames a member. That matters more than any runtime assertion here: the
 * console's Pause/Resume row actions gate on this field via `visibleWhen`, so a
 * value present in one and not the other renders a row with NO controls — a
 * silent UI dead-end rather than a loud failure.
 */
const _domainAssignableToResponse: AutomationOperationalStateResponse =
  null as unknown as AutomationOperationalState
const _responseAssignableToDomain: AutomationOperationalState =
  null as unknown as AutomationOperationalStateResponse
void _domainAssignableToResponse
void _responseAssignableToDomain

describe('automationOperationalStateSchema', () => {
  test.each(['active', 'paused', 'disabled'])('accepts the operator-visible state %s', (state) => {
    expect(decodeOrThrow(automationOperationalStateSchema)(state)).toBe(state)
  })

  test('rejects a state outside the three-value vocabulary', () => {
    // A fourth value reaching the console would render a row whose Pause/Resume
    // actions both evaluate their `visibleWhen` to false.
    expect(decodeSafe(automationOperationalStateSchema)('suspended').success).toBe(false)
  })

  test('rejects the empty string', () => {
    expect(decodeSafe(automationOperationalStateSchema)('').success).toBe(false)
  })
})

describe('automationCatalogItemSchema', () => {
  const activeItem = {
    name: 'sync-contacts',
    label: 'Sync contacts',
    trigger: 'cron',
    triggers: [{ type: 'cron', name: 'cron', label: 'Schedule · every 15 min' }],
    state: 'active' as const,
  }

  test('accepts an active row carrying no pause metadata', () => {
    const result = decodeOrThrow(automationCatalogItemSchema)(activeItem)
    expect(result.name).toBe('sync-contacts')
    expect(result.state).toBe('active')
    expect(result.pausedBy).toBeUndefined()
    expect(result.pausedAt).toBeUndefined()
  })

  test('accepts an imported row naming the placeholders left to set up and where they sit', () => {
    const result = decodeOrThrow(automationCatalogItemSchema)({
      ...activeItem,
      state: 'disabled',
      placeholderCount: 2,
      placeholders: [
        {
          name: 'channel',
          path: 'actions[0]',
          step: 'notifyChannel',
          label: 'notifyChannel · channel',
        },
        { name: 'webhookUrl', path: 'trigger', label: 'trigger · webhookUrl' },
      ],
    })
    expect(result.placeholderCount).toBe(2)
    expect(result.placeholders?.map((entry) => entry.name)).toEqual(['channel', 'webhookUrl'])
  })

  test('refuses a placeholder entry without its label', () => {
    expect(
      decodeSafe(automationCatalogItemSchema)({
        ...activeItem,
        placeholderCount: 1,
        placeholders: [{ name: 'channel', path: 'actions[0]', step: 'notifyChannel' }],
      }).success
    ).toBe(false)
  })

  test('refuses a placeholder count of zero: a row holding none carries no count', () => {
    expect(
      decodeSafe(automationCatalogItemSchema)({ ...activeItem, placeholderCount: 0 }).success
    ).toBe(false)
  })

  test('accepts the runs of the last 24 hours that were counted rather than kept', () => {
    const result = decodeOrThrow(automationCatalogItemSchema)({
      ...activeItem,
      unkeptRuns24h: { count: 412, clientErrors: 3, averageMs: 184.5, slowestMs: 1210 },
    })
    expect(result.unkeptRuns24h).toEqual({
      count: 412,
      clientErrors: 3,
      averageMs: 184.5,
      slowestMs: 1210,
    })
  })

  test('reads a row without unkept runs as before: the field is absent, never a zero count', () => {
    expect(decodeOrThrow(automationCatalogItemSchema)(activeItem).unkeptRuns24h).toBeUndefined()
    expect(
      decodeSafe(automationCatalogItemSchema)({
        ...activeItem,
        unkeptRuns24h: { count: 0, clientErrors: 0, averageMs: 0, slowestMs: 0 },
      }).success
    ).toBe(false)
  })

  test('refuses a tally whose 4xx answers outnumber its runs, or whose average beats its slowest run', () => {
    const tally = { count: 2, clientErrors: 1, averageMs: 40, slowestMs: 60 }
    expect(
      decodeSafe(automationCatalogItemSchema)({
        ...activeItem,
        unkeptRuns24h: { ...tally, clientErrors: 3 },
      }).success
    ).toBe(false)
    expect(
      decodeSafe(automationCatalogItemSchema)({
        ...activeItem,
        unkeptRuns24h: { ...tally, averageMs: 75 },
      }).success
    ).toBe(false)
  })

  test('accepts every trigger of a multi-trigger automation, by type and name, in order', () => {
    const result = decodeOrThrow(automationCatalogItemSchema)({
      ...activeItem,
      triggers: [
        { type: 'cron', name: 'nightly', label: 'Schedule · daily 06:00 · nightly' },
        { type: 'manual', name: 'on-demand', label: 'Manual · on-demand' },
      ],
    })
    expect(result.triggers).toEqual([
      { type: 'cron', name: 'nightly', label: 'Schedule · daily 06:00 · nightly' },
      { type: 'manual', name: 'on-demand', label: 'Manual · on-demand' },
    ])
  })

  test('rejects a trigger entry without its reading — the Triggers column prints it', () => {
    expect(
      decodeSafe(automationCatalogItemSchema)({
        ...activeItem,
        triggers: [{ type: 'cron', name: 'cron' }],
      }).success
    ).toBe(false)
  })

  test('rejects a row without its triggers — the catalog always lists them', () => {
    const { triggers: _omitted, ...withoutTriggers } = activeItem
    expect(decodeSafe(automationCatalogItemSchema)(withoutTriggers).success).toBe(false)
  })

  test('rejects a trigger entry without a name — the run filter could not address it', () => {
    expect(
      decodeSafe(automationCatalogItemSchema)({
        ...activeItem,
        triggers: [{ type: 'cron', label: 'Schedule' }],
      }).success
    ).toBe(false)
  })

  test('accepts a paused row with actor and ISO timestamp', () => {
    const result = decodeOrThrow(automationCatalogItemSchema)({
      ...activeItem,
      state: 'paused',
      pausedBy: 'Ada Lovelace',
      pausedAt: '2026-05-09T10:00:00.000Z',
    })
    expect(result.state).toBe('paused')
    expect(result.pausedBy).toBe('Ada Lovelace')
    expect(result.pausedAt).toBe('2026-05-09T10:00:00.000Z')
  })

  test('accepts a null pausedBy — the erased-operator case', () => {
    // `paused_by_user_id` is ON DELETE SET NULL, so erasing the operator who
    // paused an automation sheds the identifier while the pause survives
    // (GDPR Art. 17). Such a pause must still decode, never read as un-paused.
    const result = decodeOrThrow(automationCatalogItemSchema)({
      ...activeItem,
      state: 'paused',
      pausedBy: null,
      pausedAt: '2026-05-09T10:00:00.000Z',
    })
    expect(result.pausedBy).toBeNull()
  })

  test('accepts an automatic pause, reason consecutive-failures and no actor', () => {
    const result = decodeOrThrow(automationCatalogItemSchema)({
      ...activeItem,
      state: 'paused',
      pausedBy: null,
      pausedAt: '2026-05-09T10:00:00.000Z',
      reason: 'consecutive-failures',
    })
    expect(result.reason).toBe('consecutive-failures')
  })

  test('accepts a null reason — a pause an operator set', () => {
    const result = decodeOrThrow(automationCatalogItemSchema)({
      ...activeItem,
      state: 'paused',
      pausedBy: 'Ada Lovelace',
      pausedAt: '2026-05-09T10:00:00.000Z',
      reason: null,
    })
    expect(result.reason).toBeNull()
  })

  test('rejects a reason outside the vocabulary', () => {
    expect(
      decodeSafe(automationCatalogItemSchema)({ ...activeItem, state: 'paused', reason: 'manual' })
        .success
    ).toBe(false)
  })

  test('carries the label a person reads, declared or made readable', () => {
    const result = decodeOrThrow(automationCatalogItemSchema)({
      ...activeItem,
      label: 'Push quotes to Pennylane',
    })
    expect(result.label).toBe('Push quotes to Pennylane')
  })

  test('rejects a row without a label, or with an empty one', () => {
    const { label: _omitted, ...unlabelled } = activeItem
    expect(decodeSafe(automationCatalogItemSchema)(unlabelled).success).toBe(false)
    expect(decodeSafe(automationCatalogItemSchema)({ ...activeItem, label: '' }).success).toBe(
      false
    )
  })

  test('rejects a non-ISO pausedAt', () => {
    expect(
      decodeSafe(automationCatalogItemSchema)({ ...activeItem, pausedAt: '2026-05-09' }).success
    ).toBe(false)
  })

  test('rejects a row missing the required name', () => {
    expect(
      decodeSafe(automationCatalogItemSchema)({ trigger: 'cron', state: 'active' }).success
    ).toBe(false)
  })
})

describe('automationsCatalogResponseSchema', () => {
  test('wraps rows under the items key the console binds to', () => {
    // `rowsKey: 'items'` — a bare array would leave the data-table empty.
    const result = decodeOrThrow(automationsCatalogResponseSchema)({
      items: [
        {
          name: 'sync-contacts',
          label: 'Sync contacts',
          trigger: 'cron',
          triggers: [{ type: 'cron', name: 'cron', label: 'Schedule · every 15 min' }],
          state: 'active',
        },
      ],
      triggerNames: [{ name: 'cron', label: 'Schedule · every 15 min' }],
    })
    expect(result.items).toHaveLength(1)
    expect(result.items[0]?.name).toBe('sync-contacts')
  })

  test('accepts an empty catalog', () => {
    expect(
      decodeOrThrow(automationsCatalogResponseSchema)({ items: [], triggerNames: [] }).items
    ).toEqual([])
  })

  test('rejects a bare array', () => {
    expect(decodeSafe(automationsCatalogResponseSchema)([]).success).toBe(false)
  })
  test('rejects a catalog without its trigger names', () => {
    expect(decodeSafe(automationsCatalogResponseSchema)({ items: [] }).success).toBe(false)
  })

  test('accepts the distinct trigger names a run filter offers', () => {
    const result = decodeOrThrow(automationsCatalogResponseSchema)({
      items: [],
      triggerNames: [
        { name: 'nightly', label: 'Schedule · nightly' },
        { name: 'webhook', label: 'Webhook' },
      ],
    })
    expect(result.triggerNames).toEqual([
      { name: 'nightly', label: 'Schedule · nightly' },
      { name: 'webhook', label: 'Webhook' },
    ])
  })

  test('rejects a trigger choice without its reading — the filter prints it', () => {
    expect(
      decodeSafe(automationsCatalogResponseSchema)({ items: [], triggerNames: [{ name: 'cron' }] })
        .success
    ).toBe(false)
  })
})

describe('automationPauseParamsSchema', () => {
  test('accepts a config automation name', () => {
    expect(decodeOrThrow(automationPauseParamsSchema)({ name: 'sync-contacts' }).name).toBe(
      'sync-contacts'
    )
  })

  test('rejects an empty name', () => {
    // The route maps a params parse failure to 404, so this guard is what keeps
    // `POST /api/admin/automations//pause` off the mutation path.
    expect(decodeSafe(automationPauseParamsSchema)({ name: '' }).success).toBe(false)
  })
})

describe('the pause and resume answer, a catalog row', () => {
  const row = {
    name: 'sync-contacts',
    label: 'Sync contacts',
    trigger: 'cron',
    triggers: [],
    state: 'active',
  }

  test('is the whole catalog row: nothing the route answers is stripped', () => {
    const result = decodeOrThrow(automationCatalogItemSchema)({
      ...row,
      state: 'paused',
      pausedBy: 'Camille Martin',
      pausedAt: '2026-10-09T10:12:00.000Z',
      reason: null,
      pausedLabel: 'Camille Martin · Oct 9, 10:12',
    })
    expect(result.label).toBe('Sync contacts')
    expect(result.pausedLabel).toBe('Camille Martin · Oct 9, 10:12')
  })

  test('accepts the resume outcome with no pause metadata', () => {
    const result = decodeOrThrow(automationCatalogItemSchema)(row)
    expect(result.pausedBy).toBeUndefined()
    expect(result.pausedAt).toBeUndefined()
  })

  test('rejects a state outside the shared vocabulary', () => {
    expect(decodeSafe(automationCatalogItemSchema)({ ...row, state: 'stopped' }).success).toBe(
      false
    )
  })
})
