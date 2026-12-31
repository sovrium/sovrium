/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SYSTEM_USER_ID } from '@/domain/models/app/auth/guest-session'
import { resolveRunAsActor } from '../action-handlers/record/record'
import { buildRecordEventChannel } from './record-event-channel'
import { MAX_RECORD_EVENT_DEPTH } from './record-event-depth'
import type { App } from '@/domain/models/app'

const app = {
  name: 'test',
  automations: [
    {
      name: 'on-deal-update',
      triggers: [{ type: 'record', table: 'deals', events: ['update'] }],
      actions: [],
    },
  ],
} as unknown as App

/** A channel whose background runner only COUNTS what it was handed. */
const channelAt = (depth: number) => {
  const started: unknown[] = []
  const channel = buildRecordEventChannel({
    app,
    automation: { name: 'writer', id: 'a1', userId: 'u-member' },
    recordEventDepth: depth,
    runProgram: (program) => {
      started.push(program)
      return Promise.resolve(undefined as never)
    },
  })
  return { channel, started }
}

describe('record-event channel (DEC-187)', () => {
  test('starts the record automations of a watched table, in the background', () => {
    const { channel, started } = channelAt(0)
    channel.dispatch({ tableName: 'deals', event: 'update', record: { id: 1 } })
    expect(started).toHaveLength(1)
  })

  test('starts nothing for a table or an event no automation watches', () => {
    const { channel, started } = channelAt(0)
    channel.dispatch({ tableName: 'notes', event: 'update', record: { id: 1 } })
    channel.dispatch({ tableName: 'deals', event: 'create', record: { id: 1 } })
    expect(started).toHaveLength(0)
    expect(channel.watches('deals', 'create')).toBe(false)
  })

  test('refuses a watched write at the depth limit, whatever the event', () => {
    const below = channelAt(MAX_RECORD_EVENT_DEPTH - 1).channel
    const at = channelAt(MAX_RECORD_EVENT_DEPTH).channel
    expect(below.refusal('deals', 'update')).toBeUndefined()
    expect(at.refusal('deals', 'update')).toContain(`depth limit of ${MAX_RECORD_EVENT_DEPTH}`)
    // An unwatched write starts nothing, so it can never deepen a chain.
    expect(at.refusal('notes', 'update')).toBeUndefined()
  })

  test('refuses an update only when it writes a field an update trigger watches', () => {
    const watching = {
      name: 'test',
      tables: [
        {
          id: 1,
          name: 'deals',
          fields: [
            { id: 1, name: 'stage', type: 'single-line-text' },
            { id: 2, name: 'note', type: 'single-line-text' },
            { id: 3, name: 'published_at', type: 'datetime' },
          ],
        },
      ],
      automations: [
        {
          name: 'on-stage',
          triggers: [
            { type: 'record', table: 'deals', events: ['update'], watchFields: ['stage'] },
          ],
          actions: [],
        },
      ],
    } as unknown as App
    const channel = buildRecordEventChannel({
      app: watching,
      automation: { name: 'writer', id: 'a1' },
      recordEventDepth: MAX_RECORD_EVENT_DEPTH,
      runProgram: () => Promise.resolve(undefined as never),
    })
    expect(channel.refusal('deals', 'update', ['published_at'])).toBeUndefined()
    expect(channel.refusal('deals', 'update', ['stage', 'note'])).toContain('depth limit')
    // Without watchFields a trigger watches every field.
    const every = channelAt(MAX_RECORD_EVENT_DEPTH).channel
    expect(every.refusal('deals', 'update', ['published_at'])).toContain('depth limit')
  })

  test('refuses an update that changes a watched derived or stamped field without naming it', () => {
    const derived = {
      name: 'test',
      tables: [
        {
          id: 1,
          name: 'deals',
          fields: [
            { id: 1, name: 'amount', type: 'decimal' },
            { id: 2, name: 'total', type: 'formula', formula: 'amount * 2' },
            { id: 3, name: 'touched_at', type: 'updated-at' },
            { id: 4, name: 'note', type: 'single-line-text' },
          ],
        },
      ],
      automations: ['total', 'touched_at', 'ghost', 'note'].map((watched) => ({
        name: `on-${watched}`,
        triggers: [{ type: 'record', table: 'deals', events: ['update'], watchFields: [watched] }],
        actions: [],
      })),
    } as unknown as App
    const at = (automations: readonly unknown[]) =>
      buildRecordEventChannel({
        app: { ...derived, automations } as unknown as App,
        automation: { name: 'writer', id: 'a1' },
        recordEventDepth: MAX_RECORD_EVENT_DEPTH,
        runProgram: () => Promise.resolve(undefined as never),
      })
    const [total, touched, ghost, note] = derived.automations ?? []
    // A formula, an engine-stamped field and an undeclared name may all change.
    for (const automation of [total, touched, ghost]) {
      expect(at([automation]).refusal('deals', 'update', ['amount'])).toContain('depth limit')
    }
    // A plain field the write does not name cannot.
    expect(at([note]).refusal('deals', 'update', ['amount'])).toBeUndefined()
  })
})

describe('automation write authority', () => {
  // An automation step writes with the AUTOMATION's authority — the durable
  // system actor — not with the permissions of the person whose write started
  // it. The operator's config is the grant: a member who cannot write `payroll`
  // can still start an automation the operator wrote to write it, exactly as a
  // records-API write can. Dispatching a step's own writes to further
  // automations does not widen that: the chained run carries the triggering
  // user's id for ATTRIBUTION (`runAs: 'triggering-user'`) and never a role.
  const automation = { name: 'writer', id: 'a1', userId: 'u-member' }

  test('writes as the system actor unless the step opts into attribution', () => {
    expect(resolveRunAsActor({}, automation)).toBe(SYSTEM_USER_ID)
    expect(resolveRunAsActor({ runAs: 'system' }, automation)).toBe(SYSTEM_USER_ID)
  })

  test('attributes to the triggering user only when asked, and only when one exists', () => {
    expect(resolveRunAsActor({ runAs: 'triggering-user' }, automation)).toBe('u-member')
    expect(resolveRunAsActor({ runAs: 'triggering-user' }, { name: 'cron', id: 'a2' })).toBe(
      SYSTEM_USER_ID
    )
  })
})
