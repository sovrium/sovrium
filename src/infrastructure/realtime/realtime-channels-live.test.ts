/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  RealtimeChannels,
  type RealtimeChannel,
  type RealtimeEvent,
} from '@/application/ports/services/realtime-channels'
import {
  appPresenceChannel,
  recordActivityChannel,
  userNotificationsChannel,
} from './app-connections'
import { publishToChannel } from './channel-manager'
import { installRealtimeHub } from './current-realtime-hub'
import { DEV_RELOAD_CHANNEL } from './dev-reload-channel'
import { presenceChannel } from './presence-manager'
import { RealtimeChannelsLive } from './realtime-channels-live'
import { makeRealtimeHubState } from './realtime-hub-live'
import { KEPT_MS, keepTableChange } from './recent-table-changes'
import { tableChannel } from './record-change-publisher'

const channels = Effect.runSync(
  Effect.service(RealtimeChannels).pipe(Effect.provide(RealtimeChannelsLive))
)

/** Each test runs against its own server hub, as each server boot does. */
const hub: { uninstall: () => void } = { uninstall: () => undefined }

beforeEach(() => {
  hub.uninstall = installRealtimeHub(makeRealtimeHubState())
})

afterEach(() => {
  hub.uninstall()
})

/** Every channel the port names, with the name its publishers use on the hub. */
const NAMED: readonly (readonly [RealtimeChannel, string])[] = [
  [{ kind: 'table', appId: 'crm', table: 'deals' }, tableChannel('crm', 'deals')],
  [{ kind: 'page-presence', appId: 'crm', pagePath: '/deals' }, presenceChannel('crm', '/deals')],
  [{ kind: 'app-presence', appId: 'crm' }, appPresenceChannel('crm')],
  [{ kind: 'user-notifications', userId: 'u1' }, userNotificationsChannel('u1')],
  [
    { kind: 'record-activity', appId: 'crm', table: 'deals', recordId: '7' },
    recordActivityChannel('crm', 'deals', '7'),
  ],
  [{ kind: 'dev-reload' }, DEV_RELOAD_CHANNEL],
]

describe('RealtimeChannelsLive', () => {
  test('a listener hears what the publishers push on the channel it names, until it stops', () => {
    NAMED.forEach(([channel, name]) => {
      const heard: RealtimeEvent[] = []
      const stop = channels.listen(channel, (event) => heard.push(event))
      publishToChannel(name, { type: 'ping', name })
      stop()
      publishToChannel(name, { type: 'after', name })
      expect(heard).toEqual([{ type: 'ping', name }])
    })
  })

  test('a publish reaches the listeners of the module fan-out on the same name', () => {
    const heard: RealtimeEvent[] = []
    const stop = channels.listen({ kind: 'app-presence', appId: 'crm' }, (event) =>
      heard.push(event)
    )
    channels.publish({ kind: 'app-presence', appId: 'crm' }, { type: 'user-presence' })
    channels.publish({ kind: 'app-presence', appId: 'other' }, { type: 'user-presence' })
    stop()
    expect(heard).toEqual([{ type: 'user-presence' }])
  })

  test('a table replays what was kept since a moment within the window', () => {
    const since = Date.now() - 1000
    keepTableChange(tableChannel('crm', 'deals'), { type: 'change', recordId: '1' })
    expect(channels.tableChangesSince('crm', 'deals', since)).toEqual([
      { type: 'change', recordId: '1' },
    ])
    expect(channels.tableChangesSince('crm', 'other', since)).toEqual([])
  })

  test('a moment older than changes are kept is stale', () => {
    expect(channels.tableChangesSince('crm', 'deals', Date.now() - KEPT_MS - 1000)).toBe('stale')
  })

  test('with no server running nothing is heard, kept or joined', () => {
    hub.uninstall()
    const heard: RealtimeEvent[] = []
    const stop = channels.listen({ kind: 'dev-reload' }, (event) => heard.push(event))
    publishToChannel(DEV_RELOAD_CHANNEL, { type: 'reload' })
    stop()
    expect(heard).toEqual([])
    expect(channels.tableChangesSince('crm', 'deals', Date.now() - 1000)).toEqual([])
    expect(
      channels.joinPresence({
        appId: 'crm',
        connectionId: 'c',
        pagePath: '/',
        entry: {
          id: 'u1',
          name: 'U',
          pagePath: '/',
          joinedAt: '2026-01-01T00:00:00Z',
        },
      }).snapshot
    ).toEqual([])
  })
})
