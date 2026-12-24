/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { parseJsonText } from '@/domain/kernel/format/json-text'
import { parseUrl } from '@/domain/kernel/url/parse-url'

/**
 * The one shape a sign-in client registered by `registerOAuthClient` takes,
 * and the rule its rendered return address must meet. Nothing here is
 * configurable: every other shape is a way to misuse such a client.
 */

/** The scopes the client may ask for, and nothing more. */
export const SIGN_IN_CLIENT_SCOPES: readonly string[] = ['openid', 'email', 'profile']

/** The metadata mark a client registered by these steps carries. */
export const SIGN_IN_CLIENT_MARK = 'sovrium-automation'

/** The three loopback hosts, spelled as a parsed URL's `hostname` spells them. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * Whether `raw` is a cleartext loopback return address a sign-in client may
 * use: `http`, on `localhost`, `127.0.0.1` or `[::1]` exactly, with no
 * credentials and no fragment, and WRITTEN as the parser reads it.
 *
 * The last clause is load-bearing. The URL parser rewrites a host before
 * anyone compares it: `127.1`, `LOCALHOST`, `%6Cocalhost`, `[0:0:0:0:0:0:0:1]`
 * or an explicit `:80` all parse to one of the three hosts. Requiring the
 * authority as written to equal the parsed one refuses every such spelling,
 * so the address stored is the address the browser is sent to, byte for byte.
 * The host test is on the parsed hostname, never a prefix of the string:
 * `localhost.example.net`, `localhost.` and `http://localhost@example.net`
 * name other hosts.
 */
export const isSignInClientLoopbackAddress = (raw: string): boolean => {
  if (!raw.startsWith('http://') || raw.includes('#')) return false
  const url = parseUrl(raw)
  if (url?.protocol !== 'http:') return false
  if (url.username !== '' || url.password !== '') return false
  if (!LOOPBACK_HOSTS.has(url.hostname)) return false
  const writtenAuthority = raw.slice('http://'.length).split(/[/?]/u)[0]
  return writtenAuthority === url.host
}

/** A control character: U+0000 to U+001F, or U+007F. */
// eslint-disable-next-line no-control-regex -- the control characters ARE what this refuses
const CONTROL_CHARACTER = /[\u0000-\u001F\u007F]/u

/** Why `raw` cannot be an address as written: a control character or a backslash. */
const writtenProblem = (raw: string): string | undefined => {
  if (CONTROL_CHARACTER.test(raw))
    return 'must not hold a control character such as a tab or a line break'
  return raw.includes('\\') ? 'must not hold a backslash' : undefined
}

/**
 * Why `raw` cannot be a sign-in client's return address, or `undefined` when
 * it can: an absolute `https` URL — `http` on a loopback host only, see
 * {@link isSignInClientLoopbackAddress} — with no fragment and no
 * credentials. The value is never echoed back.
 *
 * `raw` is read as rendered, BEFORE any trimming or parsing: the URL parser
 * drops a tab or a line break and reads a backslash as a slash, so the
 * address it would store is not the one written, and a sign-in naming the
 * written one would never match. Port 0 reaches no one.
 */
export const signInClientRedirectProblem = (raw: string): string | undefined => {
  const written = writtenProblem(raw)
  if (written !== undefined) return written
  const url = parseUrl(raw.trim())
  if (url === undefined) return 'is not an absolute URL'
  if (url.port === '0') return 'must not use port 0'
  if (url.protocol !== 'https:' && !isSignInClientLoopbackAddress(raw.trim()))
    return 'must use https (http is allowed on a loopback host only)'
  if (url.hash !== '' || raw.includes('#')) return 'must not carry a fragment'
  if (url.username !== '' || url.password !== '') return 'must not carry credentials'
  return undefined
}

/** The metadata a stored client row carries, whether the adapter parsed it or not. */
const metadataOf = (row: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> => {
  const raw = row['metadata']
  if (typeof raw === 'object' && raw !== null) return raw as Readonly<Record<string, unknown>>
  if (typeof raw !== 'string') return {}
  const parsed = parseJsonText(raw)
  return typeof parsed === 'object' && parsed !== null
    ? (parsed as Readonly<Record<string, unknown>>)
    : {}
}

/** Whether a stored column holds nothing (the adapters answer `null` or leave it out). */
const isAbsent = (value: unknown): boolean => value === undefined || value === null

/**
 * Whether a stored client is one these steps registered: it carries the
 * {@link SIGN_IN_CLIENT_MARK}, skips consent — which a dynamic registration is
 * refused — and belongs to no user. The mark alone is metadata; the other two
 * are fields no registration through the provider's API can give a client
 * without an admin, so a client an MCP client or a user registered is never
 * reached, whatever its metadata says.
 */
export const isSignInClientRow = (row: Readonly<Record<string, unknown>>): boolean =>
  metadataOf(row)['registeredBy'] === SIGN_IN_CLIENT_MARK &&
  row['skipConsent'] === true &&
  isAbsent(row['userId']) &&
  isAbsent(row['referenceId'])
