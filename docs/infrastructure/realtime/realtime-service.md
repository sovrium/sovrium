# Realtime — In-Process Fan-Out over WebSocket and SSE

## Overview

**Packages**: None (Bun's native WebSocket, `@hono/bun` `upgradeWebSocket`, `hono/streaming` SSE)
**Purpose**: Live record changes, comment changes, page presence, the per-page app connection, and the `--watch` dev reload
**Ports**: `RecordChangeFeed` (`src/application/ports/services/record-change-feed.ts`), `CommentChangeFeed` (`src/application/ports/services/comment-change-feed.ts`)

Realtime delivery is an **in-process** fan-out: one listener set per channel, held in
memory by `src/infrastructure/realtime/channel-manager.ts`. Every transport connection
(WebSocket or SSE) registers a listener on its channel; a publisher calls
`publishToChannel` and every listener on that channel receives the event. Nothing
crosses a process boundary, so one Sovrium instance is one realtime domain — scaling
out would mean replacing the listener set with a broker.

There is **no generic `RealtimeService` port**. An earlier one and its
`realtime-service-live.ts` layer were never wired into the server and were deleted on
2026-10-29. Application code reaches realtime only through the two change-feed ports
above; the transports live in the presentation layer.

## Configuration

No environment variables. Transport limits (heartbeat, reconnect backoff, per-user
connection cap, idle timeout, presence staleness, grant re-check interval) are
constants in `REALTIME_TRANSPORT_CONFIG`, `src/domain/models/api/realtime/realtime.ts`.
Read them there rather than from this page.

## Where each piece lives

| File                                                      | Role                                                                                                          |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `src/infrastructure/realtime/channel-manager.ts`          | The fan-out: `addChannelListener`, `publishToChannel`, `getChannelListenerCount`                              |
| `src/infrastructure/realtime/record-change-publisher.ts`  | Turns a committed record write into `insert`/`update`/`delete` events on the table's channel                  |
| `src/infrastructure/realtime/record-change-feed-live.ts`  | `RecordChangeFeedLive`: the Layer the write programs announce to; part of `TableLive`                         |
| `src/infrastructure/realtime/comment-change-feed-live.ts` | `CommentChangeFeedLive`: comment changes on a record's activity channel, naming the change, never its content |
| `src/infrastructure/realtime/connection-counter.ts`       | Registry of live connections by user and session: per-user caps, the grant and session re-check sweep         |
| `src/infrastructure/realtime/presence-manager.ts`         | Page presence (`join`/`leave`/`touch`) and its stale-entry reaper                                             |
| `src/infrastructure/realtime/app-connections.ts`          | The one-per-page app connection: who is online, and the per-user notification channel                         |
| `src/infrastructure/realtime/dev-reload-channel.ts`       | The channel a `--watch` hot swap pushes reload and config-error notices down                                  |
| `src/domain/models/api/realtime/realtime.ts`              | Event and frame schemas (Effect Schema) and `REALTIME_TRANSPORT_CONFIG`                                       |

## Endpoints

| Endpoint                                 | Transport        | Handler                                                  |
| ---------------------------------------- | ---------------- | -------------------------------------------------------- |
| `GET /api/tables/:tableId/subscribe`     | WebSocket or SSE | `src/presentation/api/tables/subscribe-handlers.ts`      |
| `GET /api/tables/:tableId/subscribe/sse` | SSE (explicit)   | same handler                                             |
| `GET /api/realtime/presence`             | SSE              | `src/presentation/api/tables/presence-handlers.ts`       |
| `GET /api/realtime/connection`           | WebSocket        | `src/presentation/api/tables/app-connection-handlers.ts` |

A request carrying `Upgrade: websocket` is upgraded through the `websocket` handler
the Bun listener mounts (`src/infrastructure/server/bun-listener.ts`); a plain `GET` opens an SSE stream. Both register the same kind
of channel listener.

## Rules worth knowing before changing it

- **Authorisation is judged per connection, before anything is sent.** An event
  travels with its audience (for a comment, `readers` or `moderators` plus the
  author's id); the connection decides whether its user may see it. A frame never
  carries the audience itself.
- **A grant or session change closes the connection** rather than filtering
  silently: the periodic sweep in `connection-counter.ts` re-checks each live
  connection and closes it with a dedicated close code.
- **Channel names are built by the helpers** (`tableChannel`, `presenceChannel`,
  `appPresenceChannel`, `recordActivityChannel`, `userNotificationsChannel`), each keyed
  by the app id so two apps sharing a process never see each other's events. Never
  write a channel string by hand.

## Testing

The pure parts carry co-located unit tests (`app-connections.test.ts`,
`connection-counter.test.ts`, `presence-manager.test.ts`,
`record-change-publisher.test.ts`). Transport behaviour is covered end to end under
`specs/records-api/real-time-subscriptions/`, presence included.

## References

- Hono WebSocket helper: https://hono.dev/docs/helpers/websocket
- Hono streaming helper: https://hono.dev/docs/helpers/streaming
- Bun WebSockets: https://bun.sh/docs/api/websockets
- Hono in Sovrium: `docs/infrastructure/framework/hono.md`
