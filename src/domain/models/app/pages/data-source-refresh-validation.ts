/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { locatedObjectNodes } from '@/domain/kernel/config-parsing/config-node-walk'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/**
 * Cross-config validation of a `system` read's `pollIntervalMs` on rows the
 * server draws.
 *
 * `pollIntervalMs` sits on the SHARED system read, so every component reading
 * an endpoint decodes it, while only the components drawn in the browser can
 * read it again on an interval. Two draw their rows on the server and run no
 * script for them, so an interval there would be accepted and do nothing: a
 * write of the page draws those rows again, never a timer.
 *
 *  - a `container` with a `dataSource`, repeating its children per record;
 *  - a `list` drawing its rows from `children` rather than
 *    `listDisplay.itemTemplate`.
 *
 * Both are refused, naming `listDisplay.itemTemplate` as the way to draw the
 * same rows so they are re-read. A list in `search` or `single` mode, or with
 * neither `children` nor an item template, is not refused. Runs inside
 * `decodeAppConfigObject`, so `validate`, `start` and `build` reach the same
 * verdict.
 */

/** The way to draw server-drawn rows so they are re-read on the interval. */
const REREAD_ALTERNATIVE =
  'draw the rows as a list with listDisplay.itemTemplate to have them re-read, or delete pollIntervalMs'

/** Why ONE typed node's binding cannot refresh, or `undefined` when it can (or declares nothing). */
const serverDrawnReason = (node: Readonly<Record<string, unknown>>): string | undefined => {
  if (node['type'] === 'container')
    return 'a container with a dataSource draws its rows on the server'
  if (node['type'] !== 'list') return undefined
  // Search and single mode are bindings of their own, drawn by the search list
  // and the record detail — the same split as `isListIslandMode`.
  const { mode } = node['dataSource'] as Readonly<Record<string, unknown>>
  if (mode === 'search' || mode === 'single') return undefined
  const display = isRecord(node['listDisplay']) ? node['listDisplay'] : undefined
  const { children } = node
  return display?.['itemTemplate'] === undefined && Array.isArray(children) && children.length > 0
    ? 'a list drawing its rows from children draws them on the server'
    : undefined
}

/** The refusal for one node, if its system read declares an interval it cannot honour. */
const checkNode = (node: Readonly<Record<string, unknown>>, path: string): readonly string[] => {
  const { dataSource } = node
  if (!isRecord(dataSource)) return []
  const { system } = dataSource
  if (!isRecord(system) || system['pollIntervalMs'] === undefined) return []
  const reason = serverDrawnReason(node)
  return reason === undefined
    ? []
    : [
        `${path}.dataSource.system.pollIntervalMs: ${reason}, so nothing re-reads them on an interval — ${REREAD_ALTERNATIVE}`,
      ]
}

const walk = (node: unknown, path: string): readonly string[] =>
  locatedObjectNodes(node, path).flatMap(({ node: at, path: where }) =>
    typeof at['type'] === 'string' ? checkNode(at, where) : []
  )

/** Report every `system` read's `pollIntervalMs` declared on rows the server draws. */
export function validateDataSourcePollIntervals(config: unknown): readonly string[] {
  return walk(isRecord(config) ? config['pages'] : undefined, 'pages')
}
