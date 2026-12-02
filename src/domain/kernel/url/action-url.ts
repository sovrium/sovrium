/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  CONFIG_OWNED_ABSOLUTE,
  goesWhereWritten,
  REFUSED_ACTION_URL,
  staysOnThisSite,
} from './action-address-pin'
import { ENDPOINT_KEY, fillEndpoint, REFUSED_ENDPOINT, type EndpointFill } from './endpoint-value'
import { destinationOf } from './record-destination'

/**
 * Filling values into the address an action requests: A FILLED-IN VALUE IS ONE
 * VALUE, AND THE REQUEST GOES WHERE THE AUTHOR WROTE.
 *
 * An action's `url` may carry placeholders — a field of the record it acts on
 * (`$record.id`), a route segment (`$param.table`), a declared query value
 * (`$query.status`). Each is filled by the rule every endpoint follows
 * (`fillEndpoint`): one path segment where the template puts it in the path,
 * one query value where the template puts it in the query. The site the request
 * goes to is the config's (`goesWhereWritten`), never a value's.
 *
 * Every substitution into such an address goes through {@link fillActionUrl},
 * at render and in the browser alike, so no site can forget it.
 */

/**
 * The keys under which the page schema nests a request of its own, whose `url`
 * is the address it is sent to whatever else the object holds: a form's custom
 * submit (`endpoint`) and an upload's destination (`uploadAction`).
 */
const REQUEST_KEYS: ReadonlySet<string> = new Set(['endpoint', 'uploadAction'])

/**
 * Is `key` of `node` an address a request is sent to? Told by the page schema's
 * own shapes:
 *
 *  - the `url` of a `fetch` action in any mode that requests it (every mode but
 *    `navigate`, which moves the reader instead);
 *  - the `url` of an object held `under` one of {@link REQUEST_KEYS};
 *  - an `actionUrl`, the address a toast's action button posts to, on a placed
 *    toast and in every `onSuccess` / `onError` slot alike;
 *  - an `uploadAction` written as the address itself.
 *
 * `under` is the key `node` sits under in its parent, carried through lists.
 */
export const isRequestAddressKey = (
  node: Readonly<Record<string, unknown>>,
  key: string,
  under?: string
): boolean =>
  key === 'actionUrl' ||
  key === 'uploadAction' ||
  (key === 'url' &&
    ((node['type'] === 'fetch' && node['mode'] !== 'navigate') ||
      (under !== undefined && REQUEST_KEYS.has(under))))

/**
 * A stored file's own address, `/api/buckets/<bucket>/files/<key>`, whose key
 * is one part, which may hold a placeholder. A file key is a path of its own
 * (`invoices/2026/a.pdf`), so there — and only there — a value fills the key.
 */
const FILE_ADDRESS = /^(\/api\/buckets\/[^/?#]+\/files)\/([^/?#]+)(\?[^#]*)?$/

/**
 * Fill `template`, the address a request is sent to, every value one value.
 *
 * `undefined` when the template names a site the config did not write out, or
 * when a value would not stay one value (see `fillEndpoint`). A caller turns
 * `undefined` into a failed action — never into a request.
 *
 * In a stored file's address the key is filled as a file key: each of its parts
 * one encoded segment, none empty and none a dot segment, so it names a file of
 * that bucket and nothing else.
 */
export const fillActionUrl = (template: string, fill: EndpointFill): string | undefined => {
  if (!goesWhereWritten(template)) return undefined
  const file = FILE_ADDRESS.exec(template)
  const filled = file === null ? fillEndpoint(template, fill) : fillFileAddress(file, fill)
  // Judged again once filled: only a site the config wrote out may be named.
  const pinned = CONFIG_OWNED_ABSOLUTE.test(template.trim()) || staysOnThisSite(filled ?? '')
  return pinned ? filled : undefined
}

const fillFileAddress = (file: readonly string[], fill: EndpointFill): string | undefined => {
  const [, route = '', key = '', query = ''] = file
  const base = fillEndpoint(route + query, fill)
  const filledKey = fill(key, encodeFileKey)
  if (base === undefined || !filledKey.split('/').every(isKeyPart)) return undefined
  const at = base.indexOf('?')
  return at < 0 ? `${base}/${filledKey}` : `${base.slice(0, at)}/${filledKey}${base.slice(at)}`
}

/** A file key, each of its parts encoded as one path segment. */
const encodeFileKey = (value: string): string =>
  value
    .split('/')
    .map((part) => encodeURIComponent(part.toWellFormed()))
    .join('/')

/** One percent-decoding, or the text as written when it is not valid encoding. */
const decodedOnce = (text: string): string => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** A part of a file key: not empty, and not a dot segment once or twice decoded. */
const isKeyPart = (part: string): boolean => {
  const once = decodedOnce(part)
  return ![part, once, decodedOnce(once)].some(
    (spelling) => spelling === '' || spelling === '.' || spelling === '..'
  )
}

/** A stored file's address once filled: the route, then the key and its folders. */
const STORED_FILE_PATH = /^\/api\/buckets\/[^/]+\/files\/(.+)$/

/**
 * Is `path` (no query, no fragment) the address of a stored file of this app,
 * its key naming a file of that bucket and nothing else?
 */
export const isStoredFilePath = (path: string): boolean => {
  const key = STORED_FILE_PATH.exec(path)?.[1]
  return key !== undefined && key.split('/').every(isKeyPart)
}

/**
 * Walk a config-shaped value and fill every string leaf: an `endpoint` through
 * `fillEndpoint`, an address a request is sent to ({@link isRequestAddressKey})
 * through {@link fillActionUrl} — a refused one becomes an address nothing is
 * requested from — and every other string as text, its values written as they
 * are. Only arrays and plain objects are walked into. `under` is the key the
 * value sits under, when its caller knows one.
 */
export const mapStringsFillingAddresses = (
  value: unknown,
  fill: EndpointFill,
  under?: string
): unknown => {
  if (typeof value === 'string') return fill(value, asWritten)
  if (Array.isArray(value)) {
    return value.map((item) => mapStringsFillingAddresses(item, fill, under))
  }
  if (Object.prototype.toString.call(value) !== '[object Object]') return value
  const node = value as Readonly<Record<string, unknown>>
  return {
    ...Object.fromEntries(
      Object.entries(node).map(([key, entry]) => [
        key,
        fillEntry({ node, key, under }, entry, fill),
      ])
    ),
    ...navigateDestination(node, fill),
  }
}

/**
 * The `url` of a `fetch` action in `mode: navigate` is where the reader is
 * sent, not a request: once this pass fills it, it is the destination the
 * navigation rule gives it (`destinationOf`), and one that opens apart from the
 * app says so in `openInNewTab`. Nothing when this pass fills nothing in it.
 */
const navigateDestination = (
  node: Readonly<Record<string, unknown>>,
  fill: EndpointFill
): Readonly<Record<string, unknown>> => {
  const { url } = node
  if (node['type'] !== 'fetch' || node['mode'] !== 'navigate' || typeof url !== 'string') return {}
  if (fill(url, asWritten) === url) return {}
  const to = destinationOf(url, fill)
  return { url: to?.href ?? REFUSED_ACTION_URL, ...(to?.apart && { openInNewTab: true }) }
}

/**
 * One entry of a config-shaped object filled as {@link mapStringsFillingAddresses}
 * fills it: for a caller that walks an object's entries itself, so a string
 * entry is still told by its key.
 */
export const fillKeyedEntry = (key: string, entry: unknown, fill: EndpointFill): unknown =>
  fillEntry({ node: { [key]: entry }, key, under: undefined }, entry, fill)

/** Where an entry sits: its object, its key there, and the key that object sits under. */
interface EntryPlace {
  readonly node: Readonly<Record<string, unknown>>
  readonly key: string
  readonly under: string | undefined
}

const fillEntry = (place: EntryPlace, entry: unknown, fill: EndpointFill): unknown => {
  const { node, key, under } = place
  if (typeof entry !== 'string') return mapStringsFillingAddresses(entry, fill, key)
  if (key === ENDPOINT_KEY) return fillEndpoint(entry, fill) ?? REFUSED_ENDPOINT
  if (isRequestAddressKey(node, key, under)) return fillActionUrl(entry, fill) ?? REFUSED_ACTION_URL
  return fill(entry, asWritten)
}

const asWritten = (value: string): string => value
