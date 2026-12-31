/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two shapes a security event is written in for the operator's SIEM:
 *
 *  - syslog, RFC 5424, facility `authpriv` (10): `notice` for a success,
 *    `warning` for a failure, app name `sovrium`, the event as the message id,
 *    its fields as one structured-data element; octet-counted (RFC 6587) on a
 *    stream transport (TCP, TLS), one datagram each on UDP;
 *  - OTLP/HTTP JSON logs: one log record per event, its fields as attributes.
 */

import { hostname } from 'node:os'
import { EVENT_FIELDS, type SecurityEvent } from './security-event'

const AUTHPRIV = 10
const SEVERITY = { success: 5, failure: 4 } as const // notice, warning

/**
 * Whether a character is one a value never carries raw: C0 (CR, LF and NUL
 * among them), DEL, C1 and the two Unicode line separators. Any of them could
 * end a message early or forge a second one.
 */
const isControl = (char: string): boolean => {
  const code = char.charCodeAt(0)
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x20_28 || code === 0x20_29
}

/** A control character as `\u` and its four hexadecimal digits. */
const escapedControl = (char: string): string =>
  `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`

/** A structured-data value, escaped as RFC 5424 §6.3.3 requires, control characters included. */
const sdValue = (value: string): string =>
  [...value.replace(/["\\\]]/g, (char) => `\\${char}`)]
    .map((char) => (isControl(char) ? escapedControl(char) : char))
    .join('')

/** A header token (host, message id): printable ASCII without spaces, or the nil value. */
const token = (value: string, max: number): string => {
  const cleaned = value.replace(/[^\x21-\x7e]/g, '').slice(0, max)
  return cleaned === '' ? '-' : cleaned
}

/** One RFC 5424 message, without framing. */
export const syslogMessage = (event: SecurityEvent): string => {
  const priority = AUTHPRIV * 8 + SEVERITY[event.outcome]
  const params = [
    `outcome="${event.outcome}"`,
    ...EVENT_FIELDS.flatMap((field) => {
      const value = event[field]
      return value === undefined ? [] : [`${field}="${sdValue(value)}"`]
    }),
  ].join(' ')
  const host = token(hostname(), 255)
  return `<${priority}>1 ${event.time} ${host} sovrium ${process.pid} ${token(event.name, 32)} [sovrium@32473 ${params}] ${event.name} ${event.outcome}`
}

/** A message framed for a stream transport: its length in bytes, a space, the message. */
export const octetCounted = (message: string): string =>
  `${Buffer.byteLength(message, 'utf8')} ${message}`

/** One OTLP log record's attribute. */
const attribute = (key: string, value: string) => ({ key, value: { stringValue: value } })

/** An OTLP/HTTP JSON logs body holding `events`. */
export const otlpLogsBody = (events: readonly SecurityEvent[]): string =>
  JSON.stringify({
    resourceLogs: [
      {
        resource: { attributes: [attribute('service.name', 'sovrium')] },
        scopeLogs: [
          {
            scope: { name: 'sovrium.security' },
            logRecords: events.map((event) => ({
              timeUnixNano: `${Date.parse(event.time)}000000`,
              severityNumber: event.outcome === 'failure' ? 13 : 9,
              severityText: event.outcome === 'failure' ? 'WARN' : 'INFO',
              body: { stringValue: event.name },
              attributes: [
                attribute('event.name', event.name),
                attribute('event.outcome', event.outcome),
                ...EVENT_FIELDS.flatMap((field) => {
                  const value = event[field]
                  return value === undefined ? [] : [attribute(`sovrium.${field}`, value)]
                }),
              ],
            })),
          },
        ],
      },
    ],
  })
