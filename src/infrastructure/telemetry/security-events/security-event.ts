/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One security event as it leaves the instance for the operator's SIEM.
 *
 * Built from an ALLOW-LIST of fields ({@link securityEventOf}), never by
 * redacting a larger object: what an event carries is exactly the fields
 * below — its name, `success` or `failure`, the time, the account's id, email
 * and role when there is one, the client address, the user agent, the surface
 * and the request id. A password, a code, a token, a cookie, an API key, a
 * session id, a request body or a record's values have no field to land in.
 */

/** The names of the events the auth surface emits beside every audit-log entry. */
export type AuthSecurityEventName =
  | 'auth.sign_in.succeeded'
  | 'auth.sign_in.failed'
  | 'auth.sign_out'
  | 'auth.password.reset'
  | 'auth.two_factor.enabled'
  | 'auth.two_factor.disabled'
  | 'auth.api_key.created'
  | 'auth.api_key.revoked'
  | 'auth.network.refused'
  | 'auth.session.replaced'
  | 'auth.password.breached'
  | 'auth.sms.limit_reached'

/** One security event, as it is sent. */
export interface SecurityEvent {
  /** The event, or the audit-log action it mirrors (`user.banned`). */
  readonly name: string
  readonly outcome: 'success' | 'failure'
  /** ISO 8601 UTC. */
  readonly time: string
  readonly userId?: string
  /** The account's address — for a failed sign-in, the address that was typed. */
  readonly email?: string
  readonly role?: string
  readonly clientAddress?: string
  readonly userAgent?: string
  /** Where it happened: `auth`, `api`, `mcp`, `console`, `app`. */
  readonly surface?: string
  readonly requestId?: string
}

/** What an emitter may hand over; anything else it holds is never read. */
export interface SecurityEventInput {
  readonly name: string
  readonly outcome: 'success' | 'failure'
  readonly userId?: unknown
  readonly email?: unknown
  readonly role?: unknown
  readonly clientAddress?: unknown
  readonly userAgent?: unknown
  readonly surface?: unknown
  readonly requestId?: unknown
  readonly at?: Date
}

/** A text field, trimmed, cut at `max` characters, absent when empty or not text. */
const textField = (value: unknown, max: number): string | undefined => {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed.slice(0, max)
}

/** Only the fields an event may carry, each bounded. */
export const securityEventOf = (input: SecurityEventInput): SecurityEvent => {
  const fields = {
    userId: textField(input.userId, 128),
    email: textField(input.email, 320),
    role: textField(input.role, 64),
    clientAddress: textField(input.clientAddress, 64),
    userAgent: textField(input.userAgent, 256),
    surface: textField(input.surface, 16),
    requestId: textField(input.requestId, 128),
  }
  return {
    name: input.name.slice(0, 64),
    outcome: input.outcome,
    time: (input.at ?? new Date()).toISOString(),
    ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)),
  }
}

/** The optional fields of an event, in the order the wire formats write them. */
export const EVENT_FIELDS = [
  'userId',
  'email',
  'role',
  'clientAddress',
  'userAgent',
  'surface',
  'requestId',
] as const
