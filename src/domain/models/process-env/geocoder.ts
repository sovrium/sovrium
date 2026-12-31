/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Geocoder environment configuration.
 *
 * Env var: GEOCODER_URL.
 *
 * ## Why env and NOT AppSchema
 *
 * An address search sends what a respondent types to a third party. Which
 * party (if any) sees the readers' addresses is an OPERATOR decision about the
 * deployment, exactly as the map tiles are (`map-tiles.ts`), so it lives in
 * the environment and is never shipped inside an app config or a template.
 *
 * ## No default geocoder
 *
 * Unset, an address question draws its parts alone and no geocoder is ever
 * asked: a Sovrium app makes no third-party request the operator did not
 * configure.
 *
 * ## The address
 *
 * A Nominatim-compatible search endpoint: `https://`, or `http://` on this
 * machine only (`localhost`, `127.0.0.1`, `[::1]`), with no query, no fragment
 * and no credentials. A credential is refused without echoing the address, so
 * the refusal never prints a password.
 */

import { classifyOutboundHost } from '@/domain/kernel/url/outbound-host-class'
import {
  listsPrivateOutboundHost,
  parsePrivateOutboundHosts,
  PRIVATE_OUTBOUND_HOSTS_VAR,
} from './private-outbound-hosts'

/** The hosts an `http://` geocoder may be on: this machine. */
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]'])

/** The refusal of a geocoder address carrying a user name or a password. */
export const GEOCODER_CREDENTIALS_REFUSAL = 'GEOCODER_URL must not carry a user name or a password'

/** The refusal of any other address the server cannot ask, quoting it. */
const shapeRefusal = (value: string): string =>
  `GEOCODER_URL must be an https:// address, or an http:// address on this machine (localhost, 127.0.0.1 or [::1]), with no query or fragment; got ${JSON.stringify(value)}`

/** True when the address carries credentials, whether or not it otherwise parses. */
const carriesCredentials = (value: string, url: Readonly<URL> | null): boolean =>
  url === null
    ? /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i.test(value)
    : url.username !== '' || url.password !== ''

/**
 * Why a `GEOCODER_URL` value is refused, or `undefined` when the server may
 * ask it.
 */
export const geocoderUrlRefusal = (value: string): string | undefined => {
  const url = URL.parse(value)
  if (carriesCredentials(value, url)) return GEOCODER_CREDENTIALS_REFUSAL
  if (
    url === null ||
    url.search !== '' ||
    url.hash !== '' ||
    value.includes('?') ||
    value.includes('#')
  ) {
    return shapeRefusal(value)
  }
  const local = url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)
  return url.protocol === 'https:' || local ? undefined : shapeRefusal(value)
}

/** The operator's geocoder: none, the address the server may ask, or why it may not. */
export type GeocoderSetting =
  | { readonly kind: 'unset' }
  | { readonly kind: 'set'; readonly url: string }
  | { readonly kind: 'refused'; readonly refusal: string }

/**
 * The geocoder the server asks for address suggestions, read from the
 * environment. An empty variable is unset; a value {@link geocoderUrlRefusal}
 * refuses carries its sentence, which a start prints as it refuses to start.
 */
export const readGeocoderSetting = (
  processEnv: Readonly<Record<string, string | undefined>>
): GeocoderSetting => {
  const value = processEnv['GEOCODER_URL']?.trim()
  if (value === undefined || value === '') return { kind: 'unset' }
  const refusal = geocoderUrlRefusal(value)
  return refusal === undefined ? { kind: 'set', url: value } : { kind: 'refused', refusal }
}

/** The address the server may ask, or `undefined` when none is set or the one set is refused. */
export const geocoderUrlOf = (
  processEnv: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const setting = readGeocoderSetting(processEnv)
  return setting.kind === 'set' ? setting.url : undefined
}

/** True when the operator named a geocoder the server may ask. */
export const isGeocoderConfigured = (
  processEnv: Readonly<Record<string, string | undefined>>
): boolean => geocoderUrlOf(processEnv) !== undefined

/** Whether a parsed hostname is written as an address or as `localhost`, not a name to resolve. */
const isLiteralHost = (hostname: string): boolean =>
  hostname === 'localhost' || hostname.startsWith('[') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)

/** The port a URL is sent to: the one it writes, else its scheme's default. */
const portOf = (url: Readonly<URL>): number =>
  url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port)

/** Whether `entries` name `host` (with or without `port`) as written, a refused entry included. */
const writesHost = (raw: string | undefined, host: string, port: number): boolean =>
  (raw ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .some((entry) => entry === host || entry === `${host}:${port}`)

/**
 * The warning a start prints when `GEOCODER_URL` names a literal loopback,
 * private or link-local address, or `localhost`, that
 * `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` does not list: the outbound check
 * would refuse every lookup, so suggestions would never be offered. A warning,
 * not a refusal; a name that resolves to a private address is not resolved at
 * start, so it is not checked here. `undefined` when there is nothing to say.
 */
export const geocoderPrivateHostWarning = (
  processEnv: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const setting = readGeocoderSetting(processEnv)
  if (setting.kind !== 'set') return undefined
  const url = URL.parse(setting.url)
  if (url === null) return undefined
  const host = url.hostname.toLowerCase()
  if (!isLiteralHost(host) || classifyOutboundHost(host) === undefined) return undefined
  const raw = processEnv[PRIVATE_OUTBOUND_HOSTS_VAR]
  const parsed = parsePrivateOutboundHosts(raw)
  const listed =
    (parsed.ok && listsPrivateOutboundHost(parsed.hosts, url)) || writesHost(raw, host, portOf(url))
  return listed
    ? undefined
    : `GEOCODER_URL names a private address that ${PRIVATE_OUTBOUND_HOSTS_VAR} does not list, so address suggestions will be unavailable; list "${host}:${portOf(url)}" there or name another geocoder`
}
