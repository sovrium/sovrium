/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  REALTIME_TRANSPORT_CONFIG,
  realtimeChangeEventSchema,
  realtimeCommentEventSchema,
  realtimeConflictEventSchema,
  realtimeConnectionStatusSchema,
  realtimeHeartbeatSchema,
  realtimeMessageSchema,
  realtimePresenceEntrySchema,
  realtimePresenceJoinSchema,
  realtimePresenceLeaveSchema,
  realtimePresenceSyncSchema,
  realtimeRecordPayloadSchema,
  realtimeResyncEventSchema,
  realtimeSubscribedSchema,
  realtimeUnsubscribedSchema,
  subscriptionHandshakeSchema,
  webSocketTransportConfigSchema,
} from './realtime'

describe('realtimeRecordPayloadSchema', () => {
  test('accepts a record with id and fields', () => {
    const result = decodeOrThrow(realtimeRecordPayloadSchema)({
      id: '1',
      fields: { title: 'Review PR' },
    })
    expect(result.id).toBe('1')
    expect(result.fields.title).toBe('Review PR')
  })

  test('accepts a string id', () => {
    const result = decodeOrThrow(realtimeRecordPayloadSchema)({
      id: 'abc-123',
      fields: {},
    })
    expect(result.id).toBe('abc-123')
  })

  test('rejects a numeric id: a record id reads as a string', () => {
    expect(() =>
      decodeOrThrow(realtimeRecordPayloadSchema)({ id: 1, fields: { title: 'Review PR' } })
    ).toThrow()
  })

  test('rejects a payload missing fields', () => {
    expect(() => decodeOrThrow(realtimeRecordPayloadSchema)({ id: '1' })).toThrow()
  })
})

/** An update of order 41, as the writer's session receives it. */
const orderChange = (mutationId: string) => ({
  type: 'change',
  event: 'update',
  table: 'orders',
  recordId: '41',
  mutationId,
  timestamp: '2026-11-26T09:00:00Z',
})

describe('realtimeChangeEventSchema', () => {
  test('accepts valid insert event with record payload', () => {
    const result = decodeOrThrow(realtimeChangeEventSchema)({
      type: 'change',
      event: 'insert',
      table: 'tasks',
      recordId: '123',
      record: { id: '123', fields: { title: 'New Task' } },
      timestamp: '2025-01-01T00:00:00Z',
    })
    expect(result.event).toBe('insert')
    expect(result.record?.fields.title).toBe('New Task')
  })

  test('accepts update event carrying oldRecord and subscriptionId', () => {
    const result = decodeOrThrow(realtimeChangeEventSchema)({
      type: 'change',
      event: 'update',
      table: 'tasks',
      recordId: '1',
      subscriptionId: 'sub-1',
      record: { id: '1', fields: { status: 'done' } },
      oldRecord: { id: '1', fields: { status: 'active' } },
      timestamp: '2025-01-01T00:00:00Z',
    })
    expect(result.subscriptionId).toBe('sub-1')
    expect(result.oldRecord?.fields.status).toBe('active')
  })

  test('accepts delete event without record', () => {
    const result = decodeOrThrow(realtimeChangeEventSchema)({
      type: 'change',
      event: 'delete',
      table: 'tasks',
      recordId: '42',
      timestamp: '2025-01-01T00:00:00Z',
    })
    expect(result.record).toBeUndefined()
  })

  test('carries the mutation id of the write on the writer session, and refuses a malformed one', () => {
    expect(decodeOrThrow(realtimeChangeEventSchema)(orderChange('m_01JD8ZK4T7')).mutationId).toBe(
      'm_01JD8ZK4T7'
    )
    expect(() => decodeOrThrow(realtimeChangeEventSchema)(orderChange('two, ids'))).toThrow()
    expect(() => decodeOrThrow(realtimeChangeEventSchema)(orderChange('a'.repeat(65)))).toThrow()
  })

  test('rejects an unknown event kind', () => {
    expect(() =>
      decodeOrThrow(realtimeChangeEventSchema)({
        type: 'change',
        event: 'merge',
        table: 'tasks',
        recordId: '1',
        timestamp: '2025-01-01T00:00:00Z',
      })
    ).toThrow()
  })
})

describe('realtimeConflictEventSchema', () => {
  test('accepts a conflict event with overwritten fields and writer', () => {
    const result = decodeOrThrow(realtimeConflictEventSchema)({
      type: 'conflict',
      table: 'tasks',
      recordId: '1',
      overwrittenFields: ['title'],
      overwrittenBy: { id: 'u2', name: 'Bob' },
      authoritativeRecord: { id: '1', fields: { title: 'Overwritten by Bob' } },
      timestamp: '2025-01-01T00:00:00Z',
    })
    expect(result.overwrittenFields).toEqual(['title'])
    expect(result.overwrittenBy.name).toBe('Bob')
  })

  test('rejects a conflict event with an empty overwrittenFields list', () => {
    expect(() =>
      decodeOrThrow(realtimeConflictEventSchema)({
        type: 'conflict',
        table: 'tasks',
        recordId: '1',
        overwrittenFields: [],
        overwrittenBy: { id: 'u2', name: 'Bob' },
        authoritativeRecord: { id: '1', fields: {} },
        timestamp: '2025-01-01T00:00:00Z',
      })
    ).toThrow()
  })
})

describe('realtimeHeartbeatSchema', () => {
  test('accepts valid heartbeat', () => {
    const result = decodeOrThrow(realtimeHeartbeatSchema)({
      type: 'heartbeat',
      timestamp: '2025-01-01T00:00:00Z',
    })
    expect(result.type).toBe('heartbeat')
  })
})

describe('realtimeResyncEventSchema', () => {
  test('accepts a bulk-change resync notice for a table', () => {
    const result = decodeOrThrow(realtimeResyncEventSchema)({
      type: 'resync',
      table: 'shipments',
      reason: 'bulk-change',
      timestamp: '2026-09-30T08:15:00Z',
    })
    expect(result.table).toBe('shipments')
  })

  test('carries the mutation id of a bulk write on the writer session', () => {
    const result = decodeOrThrow(realtimeResyncEventSchema)({
      type: 'resync',
      table: 'shipments',
      reason: 'bulk-change',
      mutationId: '2f1c9a0e-7b3d-4c55-9e21-8d0f6a4b7c12',
      timestamp: '2026-11-26T09:00:00Z',
    })
    expect(result.mutationId).toBe('2f1c9a0e-7b3d-4c55-9e21-8d0f6a4b7c12')
  })

  test('rejects a resync notice with an unknown reason', () => {
    expect(() =>
      decodeOrThrow(realtimeResyncEventSchema)({
        type: 'resync',
        table: 'shipments',
        reason: 'schema-change',
        timestamp: '2026-09-30T08:15:00Z',
      })
    ).toThrow()
  })
})

describe('realtimeSubscribedSchema', () => {
  test('accepts a minimal subscribed message', () => {
    const result = decodeOrThrow(realtimeSubscribedSchema)({
      type: 'subscribed',
      table: 'tasks',
    })
    expect(result.table).toBe('tasks')
  })

  test('accepts a subscribed message echoing filter and fields', () => {
    const result = decodeOrThrow(realtimeSubscribedSchema)({
      type: 'subscribed',
      table: 'tasks',
      subscriptionId: 'sub-1',
      filter: 'status:eq:active',
      fields: ['title', 'status'],
    })
    expect(result.filter).toBe('status:eq:active')
    expect(result.fields).toEqual(['title', 'status'])
  })
})

describe('realtimeUnsubscribedSchema', () => {
  test('accepts valid unsubscribed message', () => {
    const result = decodeOrThrow(realtimeUnsubscribedSchema)({
      type: 'unsubscribed',
      table: 'posts',
    })
    expect(result.table).toBe('posts')
  })
})

describe('realtimePresenceEntrySchema', () => {
  test('accepts a presence entry with page path and join timestamp', () => {
    const result = decodeOrThrow(realtimePresenceEntrySchema)({
      id: 'u1',
      name: 'Alice',
      pagePath: '/tasks',
      joinedAt: '2025-01-01T00:00:00Z',
    })
    expect(result.pagePath).toBe('/tasks')
    expect(result.joinedAt).toBe('2025-01-01T00:00:00Z')
  })

  test('rejects an entry missing the page path scope', () => {
    expect(() =>
      decodeOrThrow(realtimePresenceEntrySchema)({
        id: 'u1',
        name: 'Alice',
        joinedAt: '2025-01-01T00:00:00Z',
      })
    ).toThrow()
  })
})

describe('realtimePresenceJoinSchema', () => {
  test('accepts valid join event', () => {
    const result = decodeOrThrow(realtimePresenceJoinSchema)({
      type: 'join',
      user: {
        id: 'u1',
        name: 'Alice',
        pagePath: '/tasks',
        joinedAt: '2025-01-01T00:00:00Z',
      },
    })
    expect(result.user.name).toBe('Alice')
  })
})

describe('realtimePresenceLeaveSchema', () => {
  test('accepts a leave event scoped to a page path', () => {
    const result = decodeOrThrow(realtimePresenceLeaveSchema)({
      type: 'leave',
      userId: 'u1',
      pagePath: '/tasks',
    })
    expect(result.userId).toBe('u1')
    expect(result.pagePath).toBe('/tasks')
  })
})

describe('realtimePresenceSyncSchema', () => {
  test('accepts a presence sync snapshot', () => {
    const result = decodeOrThrow(realtimePresenceSyncSchema)({
      type: 'presence-sync',
      pagePath: '/tasks',
      users: [
        { id: 'u1', name: 'Alice', pagePath: '/tasks', joinedAt: '2025-01-01T00:00:00Z' },
        { id: 'u2', name: 'Bob', pagePath: '/tasks', joinedAt: '2025-01-01T00:01:00Z' },
      ],
    })
    expect(result.users).toHaveLength(2)
  })
})

describe('realtimeConnectionStatusSchema', () => {
  test('accepts each connectivity state', () => {
    for (const status of ['connected', 'reconnecting', 'disconnected'] as const) {
      const result = decodeOrThrow(realtimeConnectionStatusSchema)({
        type: 'connection-status',
        status,
        transport: 'websocket',
      })
      expect(result.status).toBe(status)
    }
  })

  test('rejects an unknown transport', () => {
    expect(() =>
      decodeOrThrow(realtimeConnectionStatusSchema)({
        type: 'connection-status',
        status: 'connected',
        transport: 'carrier-pigeon',
      })
    ).toThrow()
  })
})

describe('realtimeMessageSchema', () => {
  test('discriminates a change event', () => {
    const result = decodeOrThrow(realtimeMessageSchema)({
      type: 'change',
      event: 'update',
      table: 'posts',
      recordId: '1',
      timestamp: '2025-01-01T00:00:00Z',
    })
    expect(result.type).toBe('change')
  })

  test('discriminates a conflict event', () => {
    const result = decodeOrThrow(realtimeMessageSchema)({
      type: 'conflict',
      table: 'tasks',
      recordId: '1',
      overwrittenFields: ['title'],
      overwrittenBy: { id: 'u2', name: 'Bob' },
      authoritativeRecord: { id: '1', fields: { title: 'Server Wins' } },
      timestamp: '2025-01-01T00:00:00Z',
    })
    expect(result.type).toBe('conflict')
  })

  test('discriminates a resync notice', () => {
    const result = decodeOrThrow(realtimeMessageSchema)({
      type: 'resync',
      table: 'shipments',
      reason: 'bulk-change',
      timestamp: '2026-09-30T08:15:00Z',
    })
    expect(result.type).toBe('resync')
  })

  test('discriminates a presence sync event', () => {
    const result = decodeOrThrow(realtimeMessageSchema)({
      type: 'presence-sync',
      pagePath: '/tasks',
      users: [],
    })
    expect(result.type).toBe('presence-sync')
  })

  test('discriminates a connection status event', () => {
    const result = decodeOrThrow(realtimeMessageSchema)({
      type: 'connection-status',
      status: 'reconnecting',
      transport: 'sse',
    })
    expect(result.type).toBe('connection-status')
  })

  test('rejects an unknown message type', () => {
    expect(() => decodeOrThrow(realtimeMessageSchema)({ type: 'unknown' })).toThrow()
  })
})

describe('subscriptionHandshakeSchema', () => {
  test('accepts a minimal handshake with just a table', () => {
    const result = decodeOrThrow(subscriptionHandshakeSchema)({ table: 'tasks' })
    expect(result.table).toBe('tasks')
  })

  test('accepts a handshake with filter and field whitelist', () => {
    const result = decodeOrThrow(subscriptionHandshakeSchema)({
      table: 'tasks',
      subscriptionId: 'sub-1',
      filter: 'status:eq:active',
      fields: ['title', 'status'],
    })
    expect(result.filter).toBe('status:eq:active')
    expect(result.fields).toEqual(['title', 'status'])
  })

  test('rejects a handshake with an empty table slug', () => {
    expect(() => decodeOrThrow(subscriptionHandshakeSchema)({ table: '' })).toThrow()
  })

  test('rejects a handshake with an empty fields whitelist', () => {
    expect(() =>
      decodeOrThrow(subscriptionHandshakeSchema)({ table: 'tasks', fields: [] })
    ).toThrow()
  })
})

describe('webSocketTransportConfigSchema', () => {
  test('validates the canonical REALTIME_TRANSPORT_CONFIG', () => {
    const result = decodeOrThrow(webSocketTransportConfigSchema)(REALTIME_TRANSPORT_CONFIG)
    expect(result.reconnectBackoffMs).toEqual([1000, 2000, 4000, 8000])
    expect(result.maxReconnectDelayMs).toBe(30_000)
    expect(result.heartbeatIntervalMs).toBe(30_000)
    expect(result.maxConnectionsPerUser).toBe(10)
    expect(result.idleConnectionTimeoutMs).toBe(300_000)
    expect(result.presenceStaleTimeoutMs).toBe(60_000)
    expect(result.maxPresenceEntriesPerPage).toBe(50)
    expect(result.maxChangeEventsPerWrite).toBe(100)
    expect(result.grantRecheckIntervalMs).toBe(30_000)
    expect(result.grantChangedCloseCode).toBe(4001)
    expect(result.sessionEndedCloseCode).toBe(4401)
  })

  test('rejects a session-ended close code outside the application range', () => {
    expect(() =>
      decodeOrThrow(webSocketTransportConfigSchema)({
        ...REALTIME_TRANSPORT_CONFIG,
        sessionEndedCloseCode: 1008,
      })
    ).toThrow()
  })

  test('rejects a grant-changed close code outside the application range', () => {
    expect(() =>
      decodeOrThrow(webSocketTransportConfigSchema)({
        ...REALTIME_TRANSPORT_CONFIG,
        grantChangedCloseCode: 1000,
      })
    ).toThrow()
  })

  test('rejects a config with a non-positive heartbeat interval', () => {
    expect(() =>
      decodeOrThrow(webSocketTransportConfigSchema)({
        ...REALTIME_TRANSPORT_CONFIG,
        heartbeatIntervalMs: 0,
      })
    ).toThrow()
  })
})

describe('app-wide presence, typing and comment feed events', () => {
  test('a person going offline carries her last-seen time', () => {
    const result = decodeOrThrow(realtimeMessageSchema)({
      type: 'user-presence',
      userId: 'u-1',
      online: false,
      lastSeen: '2026-10-22T08:40:00.000Z',
    })
    expect(result.type).toBe('user-presence')
  })

  test('a typing event names the person and the record page only', () => {
    const result = decodeOrThrow(realtimeMessageSchema)({
      type: 'typing',
      userId: 'u-2',
      pagePath: '/channels/7',
      typing: true,
    })
    expect(result.type).toBe('typing')
  })

  test('a comment event names the change, never its content', () => {
    const result = decodeOrThrow(realtimeMessageSchema)({
      type: 'comment',
      event: 'created',
      table: 'tickets',
      recordId: '42',
      commentId: 'c-9',
      timestamp: '2026-10-22T09:00:00Z',
    })
    expect(result.type).toBe('comment')
    expect(() =>
      decodeOrThrow(realtimeMessageSchema)({
        type: 'comment',
        event: 'liked',
        table: 'tickets',
        recordId: '42',
        commentId: 'c-9',
        timestamp: '2026-10-22T09:00:00Z',
      })
    ).toThrow()
  })
})

describe('realtimeCommentEventSchema mutation id', () => {
  const posted = {
    type: 'comment',
    event: 'created',
    table: 'orders',
    recordId: '1043',
    commentId: '0193b8f2-7c1e-7a4d-9b3a-5f2e8c1d4a6b',
    timestamp: '2026-12-14T09:00:00Z',
  } as const

  test('carries the writing page its own mutation id, so it recognises its echo', () => {
    const result = decodeOrThrow(realtimeCommentEventSchema)({
      ...posted,
      mutationId: '2f1c9a0e7b3d4c559e218d0f6a4b7c12',
    })
    expect(result.mutationId).toBe('2f1c9a0e7b3d4c559e218d0f6a4b7c12')
  })

  test('is read without one, as every other connection receives it', () => {
    expect(decodeOrThrow(realtimeCommentEventSchema)(posted).mutationId).toBeUndefined()
  })

  test('refuses a mutation id outside the header alphabet', () => {
    expect(() =>
      decodeOrThrow(realtimeCommentEventSchema)({ ...posted, mutationId: 'not an id!' })
    ).toThrow()
  })
})

describe('notifications-changed', () => {
  test('signals that her notifications changed, naming none of them', () => {
    const result = decodeOrThrow(realtimeMessageSchema)({
      type: 'notifications-changed',
      timestamp: '2026-10-22T09:05:00Z',
    })
    expect(result.type).toBe('notifications-changed')
    expect(Object.keys(result)).toEqual(['type', 'timestamp'])
  })
})
