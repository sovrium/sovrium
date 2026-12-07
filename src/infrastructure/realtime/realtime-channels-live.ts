/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Layer } from 'effect'
import {
  RealtimeChannels,
  type RealtimeChannel,
} from '@/application/ports/services/realtime-channels'
import {
  appPresenceChannel,
  recordActivityChannel,
  userNotificationsChannel,
} from './app-connections'
import { addChannelListener, publishToChannel } from './channel-manager'
import { DEV_RELOAD_CHANNEL } from './dev-reload-channel'
import { joinPresence, presenceChannel, watchPresence } from './presence-manager'
import { KEPT_MS, tableChangesSince } from './recent-table-changes'
import { tableChannel } from './record-change-publisher'

/** The name a channel travels under on the hub's fan-out. */
const channelName = (channel: RealtimeChannel): string => {
  switch (channel.kind) {
    case 'table':
      return tableChannel(channel.appId, channel.table)
    case 'page-presence':
      return presenceChannel(channel.appId, channel.pagePath)
    case 'app-presence':
      return appPresenceChannel(channel.appId)
    case 'user-notifications':
      return userNotificationsChannel(channel.userId)
    case 'record-activity':
      return recordActivityChannel(channel.appId, channel.table, channel.recordId)
    case 'dev-reload':
      return DEV_RELOAD_CHANNEL
  }
}

/**
 * {@link RealtimeChannels} over the running server's realtime hub: the hub the
 * publishers reach (`./current-realtime-hub`). With none running nothing is
 * heard, kept or joined.
 */
export const RealtimeChannelsLive = Layer.succeed(
  RealtimeChannels,
  RealtimeChannels.of({
    listen: (channel, listener) => addChannelListener(channelName(channel), listener),
    publish: (channel, event) => {
      publishToChannel(channelName(channel), event)
    },
    tableChangesSince: (appId, table, since) => {
      const now = Date.now()
      return now - since > KEPT_MS
        ? 'stale'
        : tableChangesSince(tableChannel(appId, table), since, now)
    },
    joinPresence,
    watchPresence,
  })
)
