/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { locatedObjectNodes } from '@/domain/kernel/config-parsing/config-node-walk'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/**
 * A system endpoint's filled-in values stay values. A placeholder in an
 * endpoint (`$record.<field>`, `$param.<name>`, a route parameter `:name`) is
 * filled with one value at request time, so it may stand only where a value
 * goes: inside a path segment after `/api/<area>/`, or inside a query value.
 * Anywhere else (before or in `/api/<area>`, in a query parameter's name) the
 * value would choose the route or the question instead, so the config is
 * refused when it is checked. Pure.
 */

/** A `$<namespace>.<name>` reference, as the record and route fillers read them. */
const SCOPED_PLACEHOLDER = /\$[A-Za-z_]\w*\.[A-Za-z_][\w.]*/g

/** A route parameter, `:name`, as the route filler reads it. */
const ROUTE_PLACEHOLDER = /:[A-Za-z_]\w*/g

/** Every placeholder a part of an endpoint holds, in order. */
const placeholdersIn = (part: string, routeParams: boolean): readonly string[] => [
  ...(part.match(SCOPED_PLACEHOLDER) ?? []),
  ...(routeParams ? (part.match(ROUTE_PLACEHOLDER) ?? []) : []),
]

/**
 * The placeholders of an endpoint's path that sit where they would choose the
 * route: in `/api/` or its area (the first two segments), or anywhere in a
 * path that does not start with `/api/`, all of which comes before the area.
 */
const routingPathPlaceholders = (path: string): readonly string[] => {
  const segments = path.split('/')
  if (segments[0] !== '' || segments[1] !== 'api') return placeholdersIn(path, true)
  return segments.slice(0, 3).flatMap((segment) => placeholdersIn(segment, true))
}

/** The placeholders of an endpoint's query that sit in a parameter's name. */
const routingQueryPlaceholders = (query: string): readonly string[] =>
  query.split('&').flatMap((pair) => placeholdersIn(pair.split('=', 1)[0] ?? '', false))

/** The placeholders of `endpoint` that sit where they would choose the route, in order. */
export const routingPlaceholdersOf = (endpoint: string): readonly string[] => {
  const at = endpoint.indexOf('?')
  const path = at === -1 ? endpoint : endpoint.slice(0, at)
  const query = at === -1 ? '' : endpoint.slice(at + 1)
  return [...routingPathPlaceholders(path), ...routingQueryPlaceholders(query)]
}

/** The message of one refused placeholder. */
const refusal = (where: string, placeholder: string, endpoint: string): string =>
  `${where}: "${placeholder}" sits where it would choose the route ("${endpoint}"); a filled-in value may stand only inside a path segment after /api/<area>/ or inside a query value`

/**
 * Every system endpoint of `page` (its own binding, its components and its
 * layout) whose placeholder would choose the route, one message each.
 */
export function endpointPlaceholderViolations(page: unknown, label: string): readonly string[] {
  if (!isRecord(page)) return []
  return locatedObjectNodes(page, '').flatMap(({ node, path }) => {
    const { system } = node
    const endpoint = isRecord(system) ? system['endpoint'] : undefined
    if (typeof endpoint !== 'string') return []
    const where = `${label} ${path === '' ? '' : `${path}.`}system.endpoint`
    return routingPlaceholdersOf(endpoint).map((found) => refusal(where, found, endpoint))
  })
}
