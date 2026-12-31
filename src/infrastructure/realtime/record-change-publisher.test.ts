/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, it, expect } from 'bun:test'
import { REALTIME_TRANSPORT_CONFIG } from '@/domain/models/api/realtime/realtime'
import { mutationIdFor } from '@/domain/models/app/tables/realtime-mutation-echo-service'
import { scopeChangeToReader } from '@/domain/models/app/tables/realtime-row-scope-service'
import { addChannelListener, getChannelListenerCount } from './channel-manager'
import { installRealtimeHub } from './current-realtime-hub'
import { makeRealtimeHubState } from './realtime-hub-live'
import {
  publishRecordChange,
  publishRecordChanges,
  publishTableResyncs,
  tableChannel,
} from './record-change-publisher'

/** Each test runs against its own server hub, as each server boot does. */
const hub: { uninstall: () => void } = { uninstall: () => undefined }

beforeEach(() => {
  hub.uninstall = installRealtimeHub(makeRealtimeHubState())
})

afterEach(() => {
  hub.uninstall()
})

describe('tableChannel — multi-tenant key namespacing', () => {
  it('encodes both the appId and the tableName in the channel key', () => {
    expect(tableChannel('app-a', 'users')).toBe('app:app-a:table:users')
    expect(tableChannel('app-b', 'users')).toBe('app:app-b:table:users')
  })

  it('produces distinct channel keys for two apps sharing a table name', () => {
    expect(tableChannel('app-a', 'projects')).not.toBe(tableChannel('app-b', 'projects'))
  })
})

describe('publishRecordChange — cross-tenant isolation', () => {
  it('does not deliver app-A change events to app-B subscribers on the same table name', () => {
    // GIVEN: Two apps subscribe to a table with the same name (`projects`).
    const appAEvents: Array<Record<string, unknown>> = []
    const appBEvents: Array<Record<string, unknown>> = []
    const unsubA = addChannelListener(tableChannel('app-a', 'projects'), (event) =>
      appAEvents.push(event)
    )
    const unsubB = addChannelListener(tableChannel('app-b', 'projects'), (event) =>
      appBEvents.push(event)
    )

    try {
      // WHEN: A record mutation is published on app-A's `projects` table.
      publishRecordChange({
        appId: 'app-a',
        tableName: 'projects',
        event: 'insert',
        recordId: 'rec-1',
        record: { id: 'rec-1', name: 'Confidential A' },
      })

      // THEN: Only app-A's subscriber observes the event; app-B sees nothing.
      expect(appAEvents).toHaveLength(1)
      expect(appBEvents).toHaveLength(0)
      expect(appAEvents[0]?.['event']).toBe('insert')

      // AND: A mutation on app-B's same-named table is invisible to app-A.
      publishRecordChange({
        appId: 'app-b',
        tableName: 'projects',
        event: 'update',
        recordId: 'rec-9',
        record: { id: 'rec-9', name: 'Confidential B' },
        oldRecord: { id: 'rec-9', name: 'previous' },
      })
      expect(appAEvents).toHaveLength(1)
      expect(appBEvents).toHaveLength(1)
      expect(appBEvents[0]?.['event']).toBe('update')
    } finally {
      unsubA()
      unsubB()
    }
  })

  it('cleans up channel listeners independently per app', () => {
    const unsubA = addChannelListener(tableChannel('app-a', 'orders'), () => undefined)
    expect(getChannelListenerCount(tableChannel('app-a', 'orders'))).toBe(1)
    expect(getChannelListenerCount(tableChannel('app-b', 'orders'))).toBe(0)
    unsubA()
    expect(getChannelListenerCount(tableChannel('app-a', 'orders'))).toBe(0)
  })
})

/** Listen on one table's channel, recording every event. */
const collect = (appId: string, table: string) => {
  const events: Array<Record<string, unknown>> = []
  const unsubscribe = addChannelListener(tableChannel(appId, table), (event) => events.push(event))
  return { events, unsubscribe }
}

describe('publishRecordChanges — one write, every row it changed', () => {
  it('publishes one change event per row, each on its own table', () => {
    const tours = collect('freight', 'tours')
    const stops = collect('freight', 'stops')
    try {
      publishRecordChanges({
        appId: 'freight',
        changes: [
          { tableName: 'tours', event: 'delete', recordId: '1', oldRecord: { id: 1 } },
          { tableName: 'stops', event: 'delete', recordId: '1', oldRecord: { id: 1, tour_id: 1 } },
          { tableName: 'stops', event: 'delete', recordId: '2', oldRecord: { id: 2, tour_id: 1 } },
        ],
      })
      expect(tours.events.map((event) => event['recordId'])).toEqual(['1'])
      expect(
        stops.events.map((event) => [event['type'], event['event'], event['recordId']])
      ).toEqual([
        ['change', 'delete', '1'],
        ['change', 'delete', '2'],
      ])
    } finally {
      tours.unsubscribe()
      stops.unsubscribe()
    }
  })

  it('publishes a single resync, carrying the rows for judging, past the per-write limit', () => {
    const shipments = collect('freight', 'shipments')
    try {
      const count = REALTIME_TRANSPORT_CONFIG.maxChangeEventsPerWrite + 1
      publishRecordChanges({
        appId: 'freight',
        changes: Array.from({ length: count }, (_, index) => ({
          tableName: 'shipments',
          event: 'insert' as const,
          recordId: String(index + 1),
          record: { id: index + 1, reference: `FR-${index + 1}` },
        })),
      })
      expect(shipments.events).toHaveLength(1)
      expect(shipments.events[0]).toMatchObject({
        type: 'resync',
        table: 'shipments',
        reason: 'bulk-change',
      })
      expect(shipments.events[0]?.['rows']).toHaveLength(count)
    } finally {
      shipments.unsubscribe()
    }
  })
})

/** A reader whose row rule hides the head-office lines. */
const readsOutsideHq = (row: Readonly<Record<string, unknown>>) => row['region'] !== 'hq'

describe('publishRecordChanges asResync — a colour set by hand', () => {
  // The coloured rows, as the announcing scope hands them over: shaped as
  // records, so the hand colours are already gone; the table's row rule reads `region`.
  const coloured = [
    {
      tableName: 'budgets',
      event: 'update' as const,
      recordId: '101',
      record: { id: '101', line: 'Catering', region: 'east' },
      oldRecord: { id: 101, line: 'Catering', region: 'east' },
    },
  ]

  it('publishes one resync for a single coloured row, never a change', () => {
    const budgets = collect('desk', 'budgets')
    try {
      publishRecordChanges({ appId: 'desk', changes: coloured, asResync: true })
      expect(budgets.events.map((event) => event['type'])).toEqual(['resync'])
      // The rows ride along for judging only: no colour reaches the channel.
      expect(JSON.stringify(budgets.events)).not.toContain('#')
    } finally {
      budgets.unsubscribe()
    }
  })

  it('reaches a reader of a coloured row as the table name and nothing else', () => {
    const budgets = collect('desk', 'budgets')
    try {
      publishRecordChanges({
        appId: 'desk',
        changes: coloured,
        asResync: true,
        echo: { mutationId: 'omar-colours-catering', sessionId: 's-omar' },
      })
      const published = budgets.events[0] ?? {}
      // As the wire carries it: the echo rides under a symbol, which no frame serialises.
      const received = JSON.parse(
        JSON.stringify(scopeChangeToReader(published, readsOutsideHq))
      ) as unknown
      expect(received).toEqual({
        type: 'resync',
        table: 'budgets',
        reason: 'bulk-change',
        timestamp: published['timestamp'],
      })
      for (const trace of ['101', 'Catering', 'east', 'omar-colours', '#']) {
        expect(JSON.stringify(received)).not.toContain(trace)
      }
      // The mutation id reaches the writer's session only.
      expect(mutationIdFor(published, 's-omar')).toBe('omar-colours-catering')
      expect(mutationIdFor(published, 's-vic')).toBeUndefined()
    } finally {
      budgets.unsubscribe()
    }
  })

  it('reaches no reader whose row rule hides every coloured row', () => {
    const budgets = collect('desk', 'budgets')
    try {
      publishRecordChanges({
        appId: 'desk',
        changes: [
          {
            tableName: 'budgets',
            event: 'update',
            recordId: '104',
            record: { id: '104', line: 'Board dinner', region: 'hq' },
            oldRecord: { id: 104, line: 'Board dinner', region: 'hq' },
          },
        ],
        asResync: true,
      })
      expect(budgets.events).toHaveLength(1)
      expect(scopeChangeToReader(budgets.events[0] ?? {}, readsOutsideHq)).toBeUndefined()
    } finally {
      budgets.unsubscribe()
    }
  })
})

describe('publishTableResyncs — the engine telling every reader to read again', () => {
  it('publishes one row-free notice per table, a table named twice told once', () => {
    const tours = collect('freight', 'tours')
    const stops = collect('freight', 'stops')
    try {
      publishTableResyncs({ appId: 'freight', tableNames: ['tours', 'stops', 'tours'] })
      expect(tours.events).toHaveLength(1)
      expect(stops.events).toHaveLength(1)
      const notice = tours.events[0] ?? {}
      expect(Object.keys(notice).toSorted()).toEqual(
        ['reason', 'rows', 'table', 'timestamp', 'type'].toSorted()
      )
      expect(notice).toMatchObject({ type: 'resync', table: 'tours', reason: 'bulk-change' })
      // Judged by no row: every reader of the table hears it.
      expect(scopeChangeToReader(notice, () => false)).toEqual({
        type: 'resync',
        table: 'tours',
        reason: 'bulk-change',
        timestamp: notice['timestamp'],
      })
    } finally {
      tours.unsubscribe()
      stops.unsubscribe()
    }
  })

  it('carries the mutation id to the writer session only', () => {
    const tours = collect('freight', 'tours')
    try {
      publishTableResyncs({
        appId: 'freight',
        tableNames: ['tours'],
        echo: { mutationId: 'm-1', sessionId: 's-writer' },
      })
      const published = tours.events[0] ?? {}
      expect(mutationIdFor(published, 's-writer')).toBe('m-1')
      expect(mutationIdFor(published, 's-other')).toBeUndefined()
    } finally {
      tours.unsubscribe()
    }
  })
})
