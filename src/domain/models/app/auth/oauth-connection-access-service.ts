/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a connected AI client may do as the person who connected it: read
 * only, or read and change. The words are an API key's (`read`, `full`), so
 * one rule serves both credentials: a `read` caller is offered, and may call,
 * only the tools that change nothing.
 *
 * The choice belongs to the connection (the person's consent to the client),
 * never to a token, so a refresh keeps it and a change applies on the
 * client's next call.
 */

/** What a connection may do. */
export type ConnectionAccess = 'read' | 'full'

/** Whether `value` is one of the two words a connection's access is written in. */
export const isConnectionAccess = (value: unknown): value is ConnectionAccess =>
  value === 'read' || value === 'full'

/**
 * The access a stored consent grants: `full` only when `full` is recorded.
 * Anything else, an empty value included, reads as `read`, the narrower
 * answer. Connections made before the choice existed are not empty: the
 * migration that added the column recorded them `full`, what their consent
 * screen promised. An empty value is therefore a consent whose choice was
 * never recorded (an Allow interrupted after the sign-in library wrote it),
 * and it fails safe.
 */
export const storedConnectionAccess = (stored: unknown): ConnectionAccess =>
  stored === 'full' ? 'full' : 'read'

/**
 * The access to record when a person allows a client: `full` only when she
 * chose it on the screen and her account may change something through the AI
 * tools. A request carrying no choice, or a value this rule does not know, is
 * recorded `read`, the screen's own starting choice, so nothing a request
 * leaves out or garbles widens a new connection.
 */
export const chosenConnectionAccess = (
  posted: unknown,
  accountChangesNothing: boolean
): ConnectionAccess => (!accountChangesNothing && posted === 'full' ? 'full' : 'read')
