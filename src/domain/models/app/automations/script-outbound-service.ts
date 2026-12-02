/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * On a run received mail started, a script sends nothing out.
 *
 * What a script does with a value cannot be followed: a destination it
 * computes may be the message's, however it is written. So every call a
 * `code` step makes through `context.actions` that leaves the app is refused
 * before anything is sent, whatever its destination, even an address written
 * in the script: mail, web requests, webhooks, connection calls, invitations,
 * signing requests and notifications (whose channels may be text messages).
 * The script's reads and its writes inside the app run, and so does an
 * automation it calls, whose run is marked in its turn.
 */

/** The code a refused call rejects with, which the script may catch. */
export const SCRIPT_OUTBOUND_REFUSED = 'message-derived-destination'

/** The kinds of action whose every operator leaves the app. */
const OUTBOUND_TYPES: ReadonlySet<string> = new Set(['email', 'http', 'webhook', 'connection'])

/** The single operators of other kinds that leave the app. */
const OUTBOUND_ACTIONS: ReadonlySet<string> = new Set([
  'auth.inviteUser',
  'signature.send',
  'notification.sms',
  'notification.create',
])

/** Whether a call of `type` / `operator` leaves the app. */
export const isOutboundAction = (type: string, operator: string | undefined): boolean =>
  OUTBOUND_TYPES.has(type) || OUTBOUND_ACTIONS.has(`${type}.${operator ?? ''}`)

/** The sentence a refused script call rejects with, naming the call and never a value. */
export const scriptOutboundRefusal = (type: string, operator: string | undefined): string =>
  `${SCRIPT_OUTBOUND_REFUSED}: context.actions.${type}${operator === undefined ? '' : `.${operator}`} sends nothing from a run started by received mail. Send the script's result from a step after it, where the destination is checked.`
