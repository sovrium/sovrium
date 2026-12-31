/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { installRealtimeHub } from './current-realtime-hub'
import { makeRealtimeHubState } from './realtime-hub-live'
import {
  KEPT_MS,
  MAX_KEPT,
  keepTableChange,
  makeRecentTableChanges,
  tableChangesSince,
} from './recent-table-changes'

const JOBS = 'app:a:table:jobs'

describe('recent table changes', () => {
  test('answers the changes published from a moment on, oldest first, on that channel only', () => {
    const recent = makeRecentTableChanges()
    recent.keep(JOBS, { recordId: '1' }, 1000)
    recent.keep(JOBS, { recordId: '2' }, 2000)
    recent.keep('app:a:table:notes', { recordId: '9' }, 2500)
    expect(recent.since(JOBS, 1500, 3000)).toEqual([{ recordId: '2' }])
    expect(recent.since(JOBS, 2000, 3000)).toEqual([{ recordId: '2' }])
    expect(recent.since(JOBS, 0, 3000)).toEqual([{ recordId: '1' }, { recordId: '2' }])
  })

  test('forgets a change older than the kept window', () => {
    const recent = makeRecentTableChanges()
    recent.keep(JOBS, { recordId: '1' }, 1000)
    expect(recent.since(JOBS, 0, 1000 + KEPT_MS + 1)).toEqual([])
  })

  test('keeps at most the last changes of a channel', () => {
    const recent = makeRecentTableChanges()
    Array.from({ length: MAX_KEPT + 5 }, (_, n) => recent.keep(JOBS, { recordId: String(n) }, 1000))
    const kept = recent.since(JOBS, 0, 1000)
    expect(kept).toHaveLength(MAX_KEPT)
    expect(kept[0]).toEqual({ recordId: '5' })
  })

  test('a delete drops every earlier change of its record, rows of a resync included', () => {
    const recent = makeRecentTableChanges()
    const written = { type: 'change', event: 'insert', recordId: '7', record: { id: '7' } }
    recent.keep(JOBS, written, 1000)
    recent.keep(JOBS, { type: 'change', event: 'update', recordId: '8' }, 1100)
    recent.keep(JOBS, { type: 'resync', rows: [{ id: '7' }, { id: '8' }] }, 1200)
    recent.keep(JOBS, { type: 'resync', rows: [{ id: '7' }] }, 1300)
    const removal = { type: 'change', event: 'delete', recordId: '7' }
    recent.keep(JOBS, removal, 1400)
    expect(recent.since(JOBS, 0, 1500)).toEqual([
      { type: 'change', event: 'update', recordId: '8' },
      { type: 'resync', rows: [{ id: '8' }] },
      removal,
    ])
  })

  test('a channel written once is emptied by the next keep on any channel, once expired', () => {
    const recent = makeRecentTableChanges()
    recent.keep(JOBS, { recordId: '1' }, 1000)
    recent.keep('app:a:table:notes', { recordId: '2' }, 1000 + KEPT_MS + 1)
    expect(recent.since(JOBS, 0, 1000)).toEqual([])
  })
})

describe('the running hub', () => {
  const hub: { uninstall?: () => void } = {}
  afterEach(() => hub.uninstall?.())

  test('keeps nothing without a hub, and a new hub starts empty', () => {
    keepTableChange(JOBS, { recordId: '1' }, 1000)
    expect(tableChangesSince(JOBS, 0, 1000)).toEqual([])
    hub.uninstall = installRealtimeHub(makeRealtimeHubState())
    keepTableChange(JOBS, { recordId: '2' }, 1000)
    expect(tableChangesSince(JOBS, 0, 1000)).toEqual([{ recordId: '2' }])
    hub.uninstall()
    hub.uninstall = installRealtimeHub(makeRealtimeHubState())
    expect(tableChangesSince(JOBS, 0, 1000)).toEqual([])
  })
})
