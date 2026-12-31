/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Filling values into an endpoint: A FILLED-IN VALUE IS ONE VALUE, NEVER STRUCTURE.
 *
 * A page element's endpoint may carry placeholders filled at render time — a
 * route segment (`:group`, `$param.group`), a declared query value
 * (`$query.status`), a field of the bound record (`$record.id`). Whatever the
 * value holds, it is one path segment where the template puts it in the path,
 * and one query value where the template puts it in the query: it never
 * reaches another route, never ends the path, never adds a parameter. A path
 * value that carries a slash, a backslash, a `?` or a `#`, or is a dot segment,
 * is refused rather than encoded; a query value is always encoded.
 *
 * Every substitution into an endpoint goes through {@link fillEndpoint}, so no
 * site can forget it.
 */

/**
 * Fills one part of an endpoint template — the path, then the query — writing
 * each value it substitutes through `encode`. The surrounding template text is
 * the author's and is never passed to `encode`.
 */
export type EndpointFill = (part: string, encode: (value: string) => string) => string

/**
 * The key under which the page schema declares every endpoint an element reads
 * from this app's own API: a system source, a detail source, a code block's
 * `contentFrom`, an option source, a chart, a figure, a graph, a matrix, a
 * sidebar badge, a command palette. A string under this key is an endpoint; no
 * other key holds one.
 */
export const ENDPOINT_KEY = 'endpoint'

/**
 * What an endpoint becomes when a value filled into it was refused: an address
 * `isOwnApiReadAddress` refuses by construction, so the element reads nothing
 * and shows its empty state rather than a request it did not mean.
 */
export const REFUSED_ENDPOINT = '/api/refused/..'

/** One value, encoded as one query value. */
const encodeValue = (value: string): string => encodeURIComponent(value.toWellFormed())

/**
 * What a path value that cannot be one segment is written as: a character no
 * encoded value and no endpoint template holds, so its presence in a filled
 * path refuses the endpoint.
 */
const REFUSED_VALUE = '\u0000'

/** A character a path value is never allowed to carry, even encoded. */
const PATH_STRUCTURE = /[/\\?#]/

/**
 * One value, encoded as one path segment — or {@link REFUSED_VALUE} when it
 * carries a slash, a backslash, a `?` or a `#`, or is a dot segment. Encoding
 * would keep those inside the segment, but a handler that decodes the segment
 * and builds another address from it would see the structure again.
 */
const encodePathValue = (value: string): string =>
  PATH_STRUCTURE.test(value) || value === '.' || value === '..' ? REFUSED_VALUE : encodeValue(value)

/**
 * Fill `template` with `fill`, every value encoded as one value.
 *
 * `undefined` when a value would not stay one value: a path value carrying a
 * slash, a backslash, a `?` or a `#`, or being a dot segment; a value filling a
 * whole path segment that is empty, or that decodes to `.` or `..`; or a result
 * whose shape differs from the template's (see {@link keepsEndpointShape}). In
 * the query, any value is encoded. A caller turns `undefined` into "no data" —
 * never into a request.
 *
 * A template with nothing to fill is returned as written.
 */
export const fillEndpoint = (template: string, fill: EndpointFill): string | undefined => {
  const { path, query } = splitEndpoint(template)
  const filledPath = fill(path, encodePathValue)
  if (filledPath.includes(REFUSED_VALUE)) return undefined
  const filled = query === undefined ? filledPath : `${filledPath}?${fill(query, encodeValue)}`
  return keepsEndpointShape(template, filled) ? filled : undefined
}

/**
 * Does `filled` keep the shape of `template`?
 *
 *  - its path keeps the template's ({@link keepsEndpointPath});
 *  - it carries a query exactly when the template does, with as many
 *    parameters, and a fragment only when the template does.
 */
export const keepsEndpointShape = (template: string, filled: string): boolean =>
  keepsEndpointPath(template, filled) &&
  !(filled.includes('#') && !template.includes('#')) &&
  parameterCount(splitEndpoint(template).query) === parameterCount(splitEndpoint(filled).query)

/**
 * Does the path of `address` keep the path of `template`? It starts with the
 * template's static prefix (everything before the first placeholder), has as
 * many segments, and each segment a value filled is neither empty nor, once or
 * twice decoded, `.` or `..`. The query is not compared: a reader may add its
 * own parameters (paging, sorting, a declared static query).
 */
export const keepsEndpointPath = (template: string, address: string): boolean => {
  const before = splitEndpoint(template).path
  const after = splitEndpoint(address).path
  if (!after.startsWith(staticPrefixOf(before))) return false
  const templateSegments = before.split('/')
  const filledSegments = after.split('/')
  return (
    templateSegments.length === filledSegments.length &&
    filledSegments.every(
      (segment, index) => segment === templateSegments[index] || isOneValueSegment(segment)
    )
  )
}

/**
 * Walk a config-shaped value and fill every string leaf: an {@link ENDPOINT_KEY}
 * string through {@link fillEndpoint} (a refused one becomes
 * {@link REFUSED_ENDPOINT}), every other string as text, its values written as
 * they are. Only arrays and plain objects are walked into.
 */
export const mapStringsFillingEndpoints = (value: unknown, fill: EndpointFill): unknown =>
  walk(value, fill, false)

const walk = (value: unknown, fill: EndpointFill, isEndpoint: boolean): unknown => {
  if (typeof value === 'string') {
    return isEndpoint ? (fillEndpoint(value, fill) ?? REFUSED_ENDPOINT) : fill(value, asWritten)
  }
  if (Array.isArray(value)) return value.map((item) => walk(item, fill, false))
  if (Object.prototype.toString.call(value) !== '[object Object]') return value
  return Object.fromEntries(
    Object.entries(value as object).map(([key, entry]) => [
      key,
      walk(entry, fill, key === ENDPOINT_KEY),
    ])
  )
}

const asWritten = (value: string): string => value

/** The path and, when there is one, the query of an endpoint. */
const splitEndpoint = (
  endpoint: string
): { readonly path: string; readonly query: string | undefined } => {
  const at = endpoint.indexOf('?')
  return at < 0
    ? { path: endpoint, query: undefined }
    : { path: endpoint.slice(0, at), query: endpoint.slice(at + 1) }
}

/**
 * Everything before the first placeholder: a `$` token (with the backslash that
 * escapes it, which a fill drops), or a `:name` segment.
 */
const staticPrefixOf = (path: string): string => {
  const at = path.search(/\\?\$|\/:/)
  if (at < 0) return path
  return path.slice(0, path[at] === '/' ? at + 1 : at)
}

/** A query's parameter count, `-1` for no query at all. */
const parameterCount = (query: string | undefined): number =>
  query === undefined ? -1 : query.split('&').length

/** One percent-decoding, or the text as written when it is not valid encoding. */
const decodedOnce = (text: string): string => {
  if (!text.includes('%')) return text
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** A segment a value filled: not empty, and not a dot segment once or twice decoded. */
const isOneValueSegment = (segment: string): boolean => {
  const once = decodedOnce(segment)
  return ![segment, once, decodedOnce(once)].some(
    (spelling) => spelling === '' || spelling === '.' || spelling === '..'
  )
}
