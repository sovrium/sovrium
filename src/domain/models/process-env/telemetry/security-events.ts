/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where the instance sends its security events (the operator's SIEM).
 *
 * - `SOVRIUM_SECURITY_EVENTS_SYSLOG`: `udp://host:port`, `tcp://host:port` or
 *   `tls://host:port`. RFC 5424 messages, octet-counted on TCP and TLS.
 * - `SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT`: an `http://` or `https://`
 *   OTLP/HTTP logs URL, used as written.
 * - `SOVRIUM_SECURITY_EVENTS_OTLP_HEADERS`: `key=value,key2=value2`, sent on
 *   every OTLP request; each pair split on its first `=`.
 *
 * Either destination, both or none. A value that cannot be read refuses to
 * start, naming the variable and why, and never quotes a header's value or a
 * password the URL carries. Pure: the environment is a parameter.
 */

export const SECURITY_EVENTS_SYSLOG_VAR = 'SOVRIUM_SECURITY_EVENTS_SYSLOG'
export const SECURITY_EVENTS_OTLP_ENDPOINT_VAR = 'SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT'
export const SECURITY_EVENTS_OTLP_HEADERS_VAR = 'SOVRIUM_SECURITY_EVENTS_OTLP_HEADERS'

/** A syslog destination. */
export interface SecurityEventsSyslog {
  readonly transport: 'udp' | 'tcp' | 'tls'
  readonly host: string
  readonly port: number
}

/** An OTLP/HTTP logs destination. */
export interface SecurityEventsOtlp {
  readonly url: URL
  readonly headers: Readonly<Record<string, string>>
}

/** The destinations read, or why the environment refuses to start. */
export type SecurityEventsReading =
  | {
      readonly ok: true
      readonly syslog: SecurityEventsSyslog | undefined
      readonly otlp: SecurityEventsOtlp | undefined
    }
  | { readonly ok: false; readonly refusal: string }

type Part<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly refusal: string }

const clean = (raw: string | undefined): string | undefined => {
  const value = (raw ?? '').trim()
  return value === '' ? undefined : value
}

const TRANSPORTS = ['udp', 'tcp', 'tls'] as const

const isTransport = (value: string): value is SecurityEventsSyslog['transport'] =>
  (TRANSPORTS as readonly string[]).includes(value)

const readPort = (port: string): number | undefined => {
  if (!/^\d{1,5}$/.test(port)) return undefined
  const number = Number(port)
  return number >= 1 && number <= 65_535 ? number : undefined
}

const readSyslog = (raw: string | undefined): Part<SecurityEventsSyslog | undefined> => {
  const value = clean(raw)
  if (value === undefined) return { ok: true, value: undefined }
  const refuse = (why: string): Part<SecurityEventsSyslog | undefined> => ({
    ok: false,
    refusal: `${SECURITY_EVENTS_SYSLOG_VAR} is not accepted (${why}); write udp://host:port, tcp://host:port or tls://host:port.`,
  })
  const match = /^([a-z]+):\/\/([^/?#@\s:]+|\[[0-9a-f:.]+\]):([^/?#\s]*)$/i.exec(value)
  if (match === null) return refuse('it is not a scheme, a host and a port')
  const [, scheme = '', host = '', port = ''] = match
  const transport = scheme.toLowerCase()
  if (!isTransport(transport)) return refuse(`"${transport}" is not udp, tcp or tls`)
  const number = readPort(port)
  if (number === undefined) return refuse('the port is not a number from 1 to 65535')
  return { ok: true, value: { transport, host, port: number } }
}

const readHeaders = (raw: string | undefined): Part<Readonly<Record<string, string>>> => {
  const value = clean(raw)
  if (value === undefined) return { ok: true, value: {} }
  const pairs = value
    .split(',')
    .map((pair) => pair.trim())
    .filter((pair) => pair !== '')
  const malformed = pairs.findIndex((pair) => pair.indexOf('=') <= 0)
  if (malformed !== -1) {
    return {
      ok: false,
      refusal: `${SECURITY_EVENTS_OTLP_HEADERS_VAR} is not accepted (pair ${malformed + 1} has no name before its =); write name=value pairs separated by commas.`,
    }
  }
  return {
    ok: true,
    value: Object.fromEntries(
      pairs.map((pair) => {
        const eq = pair.indexOf('=')
        return [pair.slice(0, eq).trim(), pair.slice(eq + 1).trim()]
      })
    ),
  }
}

const readOtlp = (
  rawEndpoint: string | undefined,
  rawHeaders: string | undefined
): Part<SecurityEventsOtlp | undefined> => {
  const headers = readHeaders(rawHeaders)
  if (!headers.ok) return headers
  const value = clean(rawEndpoint)
  if (value === undefined) return { ok: true, value: undefined }
  const refuse = (why: string): Part<SecurityEventsOtlp | undefined> => ({
    ok: false,
    refusal: `${SECURITY_EVENTS_OTLP_ENDPOINT_VAR} is not accepted (${why}); write the http:// or https:// URL of an OTLP/HTTP logs endpoint.`,
  })
  const url = URL.parse(value)
  if (url === null) return refuse('it is not a URL')
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return refuse('only http and https')
  if (url.hostname === '') return refuse('no host')
  return { ok: true, value: { url, headers: headers.value } }
}

/** Read the security-event destinations from the environment. */
export const parseSecurityEventsConfig = (
  env: Readonly<Record<string, string | undefined>>
): SecurityEventsReading => {
  const syslog = readSyslog(env[SECURITY_EVENTS_SYSLOG_VAR])
  if (!syslog.ok) return syslog
  const otlp = readOtlp(
    env[SECURITY_EVENTS_OTLP_ENDPOINT_VAR],
    env[SECURITY_EVENTS_OTLP_HEADERS_VAR]
  )
  if (!otlp.ok) return otlp
  return { ok: true, syslog: syslog.value, otlp: otlp.value }
}
