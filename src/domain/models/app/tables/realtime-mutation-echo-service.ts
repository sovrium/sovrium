/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The mutation id a change event carries back to the session that made the
 * write, and to no other connection.
 *
 * A write that carried a mutation id publishes its events with the id and the
 * writer's session attached under {@link MUTATION_ECHO_KEY}, a symbol: it never
 * reaches the wire by itself, since a symbol key is not serialised. Each
 * subscription reads it off the event as published, before it judges and cuts
 * the event, and adds `mutationId` to the frame it sends only when the
 * connection was opened with that same session. Another device of the same
 * person (another session), another member and a visitor receive the same
 * change without it; an anonymous writer's events carry it nowhere.
 */

/** Where a published change event carries its mutation echo. */
export const MUTATION_ECHO_KEY: unique symbol = Symbol('sovrium.mutationEcho')

/** The mutation id of a write, and the session that made it. */
export interface MutationEcho {
  readonly mutationId: string
  readonly sessionId: string
}

/** The echo attached to a change event, as the publisher attaches it. */
export const withMutationEcho = <T extends Readonly<Record<string, unknown>>>(
  event: T,
  echo: MutationEcho | undefined
): T => (echo === undefined ? event : { ...event, [MUTATION_ECHO_KEY]: echo })

/**
 * The mutation id a connection opened with `sessionId` receives with `event`:
 * the write's id when that session made the write, otherwise none.
 */
export const mutationIdFor = (
  event: Readonly<Record<string | symbol, unknown>>,
  sessionId: string | undefined
): string | undefined => {
  const echo = event[MUTATION_ECHO_KEY] as MutationEcho | undefined
  return echo !== undefined && sessionId !== undefined && echo.sessionId === sessionId
    ? echo.mutationId
    : undefined
}
