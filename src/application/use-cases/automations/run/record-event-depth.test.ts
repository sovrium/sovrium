/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildCommentEventChannel } from './comment-event-channel'
import { buildRecordEventChannel } from './record-event-channel'
import {
  commentLoopRefusal,
  MAX_RECORD_EVENT_DEPTH,
  multiEventLoopRefusal,
  recordEventLoopRefusal,
  recordEventLoopSentence,
} from './record-event-depth'
import type { App } from '@/domain/models/app'

const app = {
  name: 'help-desk',
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'status', type: 'single-line-text' },
      ],
    },
  ],
  automations: [
    {
      name: 'on-ticket-delete',
      triggers: [{ type: 'record', table: 'tickets', events: ['delete', 'restore'] }],
      actions: [],
    },
    {
      name: 'on-status',
      triggers: [{ type: 'record', table: 'tickets', events: ['update'], watchFields: ['status'] }],
      actions: [],
    },
    {
      name: 'on-comment',
      triggers: [{ type: 'comment', table: 'tickets' }],
      actions: [],
    },
  ],
} as unknown as App

const channelContext = {
  app,
  automation: { name: 'escalate', runId: 'run-1' },
  recordEventDepth: MAX_RECORD_EVENT_DEPTH,
  runProgram: () => Promise.resolve(undefined),
} as unknown as Parameters<typeof buildRecordEventChannel>[0]

describe('the record-event depth sentence', () => {
  test('names the event, the table, the depth it would start at and the limit', () => {
    expect(recordEventLoopSentence('create', 'tickets', 4)).toBe(
      "Stopped a record-event loop: this create in 'tickets' would start its record automations 5 automation writes deep, past the depth limit of 4."
    )
  })

  test("is the one a record step's channel refuses with", () => {
    const channel = buildRecordEventChannel(channelContext)
    expect(channel.refusal('tickets', 'delete')).toBe(
      recordEventLoopRefusal(app, MAX_RECORD_EVENT_DEPTH, 'tickets', { event: 'delete' })
    )
    expect(buildCommentEventChannel(channelContext).refusal('tickets')).toBe(
      commentLoopRefusal(app, MAX_RECORD_EVENT_DEPTH, 'tickets')
    )
  })
})

describe('recordEventLoopRefusal', () => {
  test('refuses only at the limit', () => {
    expect(recordEventLoopRefusal(app, 3, 'tickets', { event: 'delete' })).toBeUndefined()
    expect(recordEventLoopRefusal(app, 4, 'tickets', { event: 'delete' })).toContain(
      'depth limit of 4'
    )
  })

  test('never refuses a write nothing watches', () => {
    expect(recordEventLoopRefusal(app, 9, 'tickets', { event: 'create' })).toBeUndefined()
    expect(
      recordEventLoopRefusal(app, 9, 'tickets', { event: 'update', fields: ['title'] })
    ).toBeUndefined()
    expect(
      recordEventLoopRefusal(app, 9, 'tickets', { event: 'update', fields: ['status'] })
    ).toContain('update')
  })
})

describe('multiEventLoopRefusal', () => {
  test('names the first watched event in the order create, update, delete, restore', () => {
    const refusal = multiEventLoopRefusal(app, 4, 'tickets', [
      { event: 'restore' },
      { event: 'delete' },
      { event: 'update', fields: ['status'] },
      { event: 'create' },
    ])
    expect(refusal).toBe(recordEventLoopSentence('update', 'tickets', 4))
  })

  test('skips an update whose fields no watcher reads', () => {
    const refusal = multiEventLoopRefusal(app, 4, 'tickets', [
      { event: 'restore' },
      { event: 'update', fields: ['title'] },
    ])
    expect(refusal).toBe(recordEventLoopSentence('restore', 'tickets', 4))
  })

  test('refuses nothing below the limit or when no event is watched', () => {
    expect(multiEventLoopRefusal(app, 3, 'tickets', [{ event: 'delete' }])).toBeUndefined()
    expect(multiEventLoopRefusal(app, 4, 'tickets', [{ event: 'create' }])).toBeUndefined()
  })
})
