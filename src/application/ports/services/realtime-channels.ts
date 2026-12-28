/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context } from 'effect'
import type { RealtimePresenceEntry } from '@/domain/models/api/realtime/realtime'
import type { OrganizationPresence } from '@/domain/models/app/auth/organization-presence-service'

/** One event as it travels a channel. */
export type RealtimeEvent = Readonly<Record<string, unknown>>

/** A callback an open connection listens with; called synchronously on each publish. */
export type RealtimeListener = (event: RealtimeEvent) => void

/**
 * A channel of the running server, named by what it carries. Each is scoped
 * by the app's name, so two apps sharing a process never hear each other.
 */
export type RealtimeChannel =
  /** The record changes of one table. */
  | { readonly kind: 'table'; readonly appId: string; readonly table: string }
  /** Who joins and leaves one presence-enabled page. */
  | { readonly kind: 'page-presence'; readonly appId: string; readonly pagePath: string }
  /** Who comes online and goes offline in an app. */
  | { readonly kind: 'app-presence'; readonly appId: string }
  /** A change to one person's notifications. */
  | { readonly kind: 'user-notifications'; readonly userId: string }
  /** One record's comment changes and who types under it. */
  | {
      readonly kind: 'record-activity'
      readonly appId: string
      readonly table: string
      readonly recordId: string
    }
  /** The `--watch` hot swap and refused-save messages every open dev page hears. */
  | { readonly kind: 'dev-reload' }

/** Which entry of which page: what one joined connection is known by. */
export interface PresenceAddress {
  readonly appId: string
  readonly connectionId: string
  readonly pagePath: string
}

/**
 * Who is on a page, and the organisation she works in there. What the page's
 * channel says of her carries it too, so each reader is told of whom she hears
 * (`hearsPresenceOf`).
 */
export type PagePresence = RealtimePresenceEntry & OrganizationPresence

/** One joined connection: what it sees on joining, and how it stays and goes. */
export interface PresenceMembership {
  /** The page's entries AFTER the join, the joining connection's own included. */
  readonly snapshot: readonly PagePresence[]
  /** Refresh the entry's `lastSeen`, so a connection still there is not reaped. */
  readonly touch: () => void
  /** Deregister the entry and broadcast its `leave`. Leaving twice does nothing. */
  readonly leave: () => void
}

/**
 * The running server's channels: the fan-out every live event travels, the
 * recent table changes a late connection replays, and the presence entries of
 * each page. With no server running, nothing is heard, kept or joined.
 */
export class RealtimeChannels extends Context.Service<
  RealtimeChannels,
  {
    /** Listen on `channel`; answers the unsubscribe the connection MUST call when it closes. */
    readonly listen: (channel: RealtimeChannel, listener: RealtimeListener) => () => void
    /** Push `event` to every open connection on `channel`; one that throws holds no other back. */
    readonly publish: (channel: RealtimeChannel, event: RealtimeEvent) => void
    /**
     * The changes published on one table since `since` (epoch milliseconds),
     * oldest first, or `stale` when that is longer ago than changes are kept.
     */
    readonly tableChangesSince: (
      appId: string,
      table: string,
      since: number
    ) => readonly RealtimeEvent[] | 'stale'
    /**
     * Register a presence entry for one connection on a page, broadcasting its
     * `join` (the oldest entry is evicted first when the page is full).
     */
    readonly joinPresence: (
      address: PresenceAddress & { readonly entry: PagePresence }
    ) => PresenceMembership
    /** Look at who is on a page without being shown there: nothing registered or broadcast. */
    readonly watchPresence: (
      page: Pick<PresenceAddress, 'appId' | 'pagePath'>
    ) => PresenceMembership
  }
>()('RealtimeChannels') {}
