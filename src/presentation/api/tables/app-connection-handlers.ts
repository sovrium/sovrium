/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The app connection — `GET /api/realtime/connection`, a WebSocket each open
 * page of a signed-in reader holds.
 *
 * Under `auth.presence` it is what makes a person online: her first open
 * connection announces her online, each close dates her `lastSeen` (when
 * `lastSeen` is on), and the close of her last announces her offline. Those `user-presence`
 * frames reach only the connections of readers whose role is in `visibleTo`;
 * an anonymous visitor holds no connection at all (401) and is never sent the
 * script that would open one.
 *
 * Each connection counts against its owner's presence pool (429 past it) and
 * ends with her session or a change to her grants, as a presence stream does.
 * It holds no queue: a frame is written to the socket as it is published, and
 * a socket that cannot take it drops it.
 *
 * It follows the page its reader is on (`app-connection-follow.ts`): the row
 * events of the page's tables, and each comment thread drawn on it, once her
 * read of its record is admitted: the changes to that thread (filtered as the
 * thread is: a comment awaiting moderation reaches its moderators and its
 * author only), and, under `auth.presence.typing`, who types under the first
 * one, shown to readers in `visibleTo` by her display name. Each frame about a
 * record is sent only while she may still read it. When she moves to another
 * page in place, the browser names that page in a `follow` message and the
 * same connection follows it from then on, judged as on opening.
 */

import { upgradeWebSocket } from '@hono/bun'
import { recordLastSeenProgram } from '@/application/use-cases/auth/user-presence-programs'
import { REALTIME_TRANSPORT_CONFIG } from '@/domain/models/api/realtime/realtime'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { seesPresence } from '@/domain/models/app/auth/presence-audience-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { logError } from '@/infrastructure/logging/logger'
import { unauthorized } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext, getTableContext } from '@/presentation/api/runtime/context-helpers'
import { requestRealtime, type RequestRealtime } from '@/presentation/api/runtime/request-realtime'
import { runOnRequest } from '@/presentation/api/runtime/run-effect'
import {
  followRequestOf,
  forgetOnRecordChange,
  recordActivityOf,
  recordJudgeFor,
  resolveFollowing,
  type FollowRequest,
  type Following,
  type RecordJudge,
  type WatchedRecord,
} from './app-connection-follow'
import { sinceOf } from './app-connection-rows'
import { parseClientFrame, typingNameOf, typingRelay } from './app-connection-typing'
import { judgedDelivery, judgedPerBurst, orderedDelivery } from './ordered-delivery'
import { tooManyConnectionsResponse } from './subscribe-handlers'
import { accountStandingOf, stampSourceOf } from './subscription-grant'
import { withOwnMutationId } from './subscription-payload'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { AcceptedRegistration } from '@/application/ports/services/live-connections'
import type { PersonConnection } from '@/application/ports/services/online-people'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/** The `send`/`close` surface of a Hono WebSocket context. */
interface Socket {
  readonly send: (data: string) => unknown
  readonly close: (code?: number, reason?: string) => void
}

/** Write one frame; a socket already closed drops it, and `onClose` tears it down. */
const sendFrame = (ws: Socket, frame: Readonly<Record<string, unknown>>): void => {
  try {
    ws.send(JSON.stringify(frame))
  } catch {
    // Connection already torn down.
  }
}

/** One connection's owner, as the frames it receives are judged. */
interface Owner {
  readonly c: Context
  /** The realtime ports the connection was opened on, held for its lifetime. */
  readonly realtime: RequestRealtime
  readonly app: App
  readonly userId: string
  /** The session the connection was opened with. */
  readonly session: Readonly<UserSession>
  /** Whether her role is shown presence (`auth.presence.visibleTo`). */
  readonly sees: boolean
  /** Whether she moderates comments: she sees a change to one awaiting moderation. */
  readonly moderates: boolean
  /** Her display name, as her typing frames name her: read only when they can be sent. */
  readonly name: string | undefined
  /** What the connection follows for the page it opened on (`app-connection-follow.ts`). */
  readonly following: Following
  /** Whether her account still stands, judged once per burst of row events; absent when nothing is judged. */
  readonly standing: (() => Promise<boolean>) | undefined
  /** Whether she may still read a record it follows, judged before each frame about it. */
  readonly mayRead: RecordJudge
}

/** Announce a person online or offline to the readers shown presence. */
const announcePresence = (owner: Owner, online: boolean, lastSeen: Date | undefined): void => {
  const presence = owner.app.auth?.presence
  if (presence === undefined) return
  owner.realtime.channels.publish(
    { kind: 'app-presence', appId: owner.app.name },
    {
      type: 'user-presence',
      userId: owner.userId,
      online,
      ...(presence.lastSeen === true && { lastSeen: lastSeen?.toISOString() ?? null }),
    }
  )
}

/**
 * One of her connections has closed: date her `lastSeen` first — every close,
 * so once she is offline it is the time her last connection closed, and a
 * reader who finds her offline finds that time with it — then count her out,
 * announcing her offline when it was her last.
 */
const closeConnection = async (owner: Owner, person: PersonConnection): Promise<void> => {
  const seen = new Date()
  if (owner.app.auth?.presence?.lastSeen === true) {
    const written = await runOnRequest(owner.c, recordLastSeenProgram(owner.userId))
    if (written._tag === 'Failure') {
      logError('[presence] last-seen write failed; she reads as never seen', written.failure)
    }
  }
  if (person.disconnect()) announcePresence(owner, false, seen)
}

/**
 * The frame an event on the followed record sends this connection, or none:
 * someone else's typing, for a reader shown presence; a comment change, to
 * every reader when the comment is approved and otherwise to its moderators
 * and its author only — the change named, never its content.
 */
const recordFrameFor = (
  owner: Owner,
  event: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> | undefined => {
  if (event['type'] === 'typing') {
    return owner.sees && event['userId'] !== owner.userId ? event : undefined
  }
  const { frame, audience, authorId } = event
  if (typeof frame !== 'object' || frame === null) return undefined
  const admitted = audience === 'readers' || owner.moderates || authorId === owner.userId
  if (!admitted) return undefined
  // The writing session's own connections hear the write's mutation id, and no other.
  return withOwnMutationId({ ...(frame as Record<string, unknown>) }, event, owner.session.id)
}

/**
 * How the row events of one connection are sent: in the order they came, each
 * after her account's standing; one that cannot be sent, or an account that no
 * longer stands, closes the connection with the grant-changed code.
 */
const rowDelivery = (owner: Owner, ws: Socket) =>
  orderedDelivery<Readonly<Record<string, unknown>>>({
    send: (frame) => {
      ws.send(JSON.stringify(frame))
    },
    close: () => {
      ws.close(REALTIME_TRANSPORT_CONFIG.grantChangedCloseCode, 'grant-changed')
    },
    standing: owner.standing,
  })

/** Listen on what one page's following receives from; answers how to stop. */
const listenFollowing = (
  owner: Owner,
  following: Following,
  sends: {
    readonly row: (frame: Readonly<Record<string, unknown>>) => void
    readonly record: (record: WatchedRecord, frame: Readonly<Record<string, unknown>>) => void
  }
): readonly (() => void)[] => [
  ...following.rows.listen(sends.row),
  // A change to a followed record drops the judgement kept for it.
  ...forgetOnRecordChange(owner, following.records, owner.mayRead),
  ...following.records.map((record) =>
    owner.realtime.channels.listen(recordActivityOf(owner.app.name, record), (event) => {
      const frame = recordFrameFor(owner, event)
      if (frame !== undefined) sends.record(record, frame)
    })
  ),
]

/** Listen on the channels every connection receives from, whatever page it follows. */
const listenPerson = (owner: Owner, ws: Socket): readonly (() => void)[] => {
  const { channels } = owner.realtime
  return [
    channels.listen({ kind: 'app-presence', appId: owner.app.name }, (frame) => {
      if (owner.sees) sendFrame(ws, frame)
    }),
    // Her own notifications changed: a bell re-reads them.
    channels.listen({ kind: 'user-notifications', userId: owner.userId }, (frame) =>
      sendFrame(ws, frame)
    ),
  ]
}

/** How a connection sends what it follows: row events, and frames about followed records. */
type FollowingSends = Parameters<typeof listenFollowing>[2]

/**
 * What a connection follows now, and its listeners: started when the socket
 * opens, swapped when she moves to another page, stopped when it closes.
 */
const followingHolder = (owner: Owner) => {
  const held: {
    following: Following
    stops: readonly (() => void)[]
    sends?: FollowingSends
  } = { following: owner.following, stops: [] }
  return {
    current: (): Following => held.following,
    start: (sends: FollowingSends): void => {
      held.sends = sends
      held.stops = listenFollowing(owner, held.following, sends)
    },
    swap: (following: Following): void => {
      if (held.sends === undefined) return
      held.stops.forEach((stop) => stop())
      held.following = following
      held.stops = listenFollowing(owner, following, held.sends)
    },
    stop: (): void => held.stops.forEach((stop) => stop()),
  }
}

/**
 * Follow another page on an open connection: resolved as on opening (its
 * tables by her grant, its threads by her read), then handed to `swap`, so
 * nothing of the page she left is sent from then on. Only the newest request
 * is swapped in; one answering after a newer one, or after the close, is dropped.
 */
const pageFollower = (owner: Owner, swap: (following: Following) => void) => {
  const asked = { count: 0 }
  return {
    follow: (request: FollowRequest): void => {
      asked.count += 1
      const mine = asked.count
      void resolveFollowing(owner.c, owner.app, owner.session, request)
        .then((following) => {
          if (mine === asked.count) swap(following)
        })
        .catch((cause: unknown) => {
          logError('[realtime] following another page failed; the connection keeps the last', cause)
        })
    },
    cancel: (): void => {
      asked.count += 1
    },
  }
}

/** Bind an open socket to its registration: how it is closed, and how its grants are judged again. */
const bindSocket = (bind: Bind, ws: Socket, current: () => Following): void => {
  bind({
    close: (cause) => {
      try {
        ws.close(cause.code, cause.reason)
      } catch {
        // Already closing — `onClose` runs the teardown path.
      }
    },
    // The grants of the page it follows now, whichever that is.
    recheck: async (sweep) => (await current().rows.recheck?.(sweep)) ?? true,
  })
}

/** The per-connection callbacks of one upgraded socket. */
const connectionEvents = (
  owner: Owner,
  registration: { readonly release: () => void; readonly bind: Bind }
) => {
  // The connection's own state, owned by its callbacks alone.
  const state: {
    person: readonly (() => void)[]
    heartbeat?: ReturnType<typeof setInterval>
    connection?: PersonConnection
  } = { person: [] }
  const holder = followingHolder(owner)
  const typing = typingRelay(owner, () => holder.current().records[0])
  const follower = pageFollower(owner, (following) => {
    typing.stop()
    holder.swap(following)
  })
  return {
    onOpen(_event: Event, ws: Socket): void {
      holder.start({
        row: rowDelivery(owner, ws),
        record: judgedDelivery(owner.mayRead.judge, (frame) => sendFrame(ws, frame)),
      })
      state.person = listenPerson(owner, ws)
      // Said once its listeners are in place: from here on, nothing it follows is missed.
      sendFrame(ws, { type: 'connection-status', status: 'connected', transport: 'websocket' })
      state.connection = owner.realtime.people.connect(owner.app.name, owner.userId)
      if (state.connection.first) announcePresence(owner, true, undefined)
      state.heartbeat = setInterval(() => {
        sendFrame(ws, { type: 'heartbeat', timestamp: new Date().toISOString() })
      }, REALTIME_TRANSPORT_CONFIG.heartbeatIntervalMs)
      bindSocket(registration.bind, ws, holder.current)
    },
    onMessage(event: { readonly data: unknown }, ws: Socket): void {
      const message = parseClientFrame(event.data)
      if (message['type'] === 'ping' || event.data === 'ping') {
        sendFrame(ws, { type: 'pong', timestamp: new Date().toISOString() })
      }
      const request = followRequestOf(message)
      if (request !== undefined) follower.follow(request)
      typing.receive(message)
    },
    onClose(): void {
      typing.stop()
      follower.cancel()
      holder.stop()
      state.person.forEach((unsubscribe) => unsubscribe())
      if (state.heartbeat) clearInterval(state.heartbeat)
      registration.release()
      // A socket that closes before it opened was never counted in.
      if (state.connection !== undefined) void closeConnection(owner, state.connection)
    },
  }
}

type Bind = AcceptedRegistration['bind']

/** Who a connection is for, and everything resolved about her at the handshake. */
const ownerOf = async (
  c: Context,
  realtime: RequestRealtime,
  app: App,
  session: Readonly<UserSession>
): Promise<Owner> => {
  const { userRole } = getTableContext(c)
  const sees = seesPresence(app, { role: userRole, signedIn: true })
  const standing = accountStandingOf(c, session, app)
  const stamp = await stampSourceOf(c)
  return {
    c,
    realtime,
    app,
    userId: session.userId,
    session,
    sees,
    moderates: isAdminEquivalent(userRole, app),
    name: await typingNameOf(c, app, { userId: session.userId, sees }),
    following: await resolveFollowing(c, app, session, {
      page: c.req.query('page'),
      follow: c.req.query('follow'),
      since: sinceOf(c.req.query('since')),
    }),
    standing: standing === undefined ? undefined : judgedPerBurst(standing, { stamp }),
    mayRead: recordJudgeFor(c, app, stamp),
  }
}

/**
 * Handle `GET /api/realtime/connection`: a WebSocket for a signed-in reader,
 * 401 for anyone else, 426 for a request that does not ask for one.
 */
export async function handleAppConnection(c: Context, app: App): Promise<Response> {
  const session = getSessionContext(c)
  if (session === undefined || isGuestSession(session.userId)) return unauthorized(c)
  if ((c.req.header('upgrade') ?? '').toLowerCase() !== 'websocket') {
    return c.json(
      { success: false, message: 'WebSocket upgrade required', code: 'UPGRADE_REQUIRED' },
      426
    )
  }
  // The cap first: a reader already at it costs no grant resolution.
  const realtime = requestRealtime(c)
  const registration = realtime.connections.register(session.userId, session.id, {
    pool: 'presence',
  })
  if (!registration.accepted) {
    return tooManyConnectionsResponse(c, registration.current, registration.limit)
  }
  const owner = await ownerOf(c, realtime, app, session).catch((cause: unknown) => {
    // No socket will ever close: free its slot, then fail the request as before.
    registration.release()
    throw cause
  })
  const upgrade = upgradeWebSocket(() => connectionEvents(owner, registration))
  return Promise.resolve(upgrade(c, async () => undefined)).then((response) => {
    if (response !== undefined) return response
    // The handshake failed, so no socket will ever close: free its slot now.
    registration.release()
    return new Response(undefined, { status: 426 })
  })
}
