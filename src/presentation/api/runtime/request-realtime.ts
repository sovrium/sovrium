/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context as EffectContext } from 'effect'
import { LiveConnections } from '@/application/ports/services/live-connections'
import { OnlinePeople } from '@/application/ports/services/online-people'
import { RealtimeChannels } from '@/application/ports/services/realtime-channels'
import { publishedDomainContext } from '@/infrastructure/logging/request-effect'
import type { Context } from 'hono'

/** The realtime ports one live connection is opened, held and closed through. */
export interface RequestRealtime {
  /** The channels it listens and publishes on, the changes it replays, the presence it joins. */
  readonly channels: EffectContext.Service.Shape<typeof RealtimeChannels>
  /** Its slot under its owner's per-user cap, and the doors that close it. */
  readonly connections: EffectContext.Service.Shape<typeof LiveConnections>
  /** Its owner, counted online while it is open. */
  readonly people: EffectContext.Service.Shape<typeof OnlinePeople>
}

/**
 * The realtime ports of the server answering this request.
 *
 * A live connection is held by callbacks that run outside any Effect fiber (a
 * socket's `onMessage`, a channel listener), so it cannot `yield*` a port the
 * way a use-case does: it reads them here once, at its handshake, from the
 * services the server's composition root published ahead of every route
 * (`domainContextMiddleware`), and keeps them for its lifetime. Nothing is
 * read per message.
 *
 * @param c - the request's context
 * @returns the realtime ports
 * @throws when no server published its services for this request
 */
export const requestRealtime = (c: Context): RequestRealtime => {
  const services = publishedDomainContext(c)
  if (services === undefined) {
    throw new Error(
      'No domain services on this request: a live connection opens only on a booted server.'
    )
  }
  return {
    channels: EffectContext.get(services, RealtimeChannels),
    connections: EffectContext.get(services, LiveConnections),
    people: EffectContext.get(services, OnlinePeople),
  }
}
