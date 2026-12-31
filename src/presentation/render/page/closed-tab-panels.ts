/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The closed panels of a tab set that is an address are neither read nor drawn.
 *
 * A tab set whose `defaultTab` binds to a declared `page.query` property sends
 * its open panel only (`tabs-lazy-resolver.ts`); opening another tab asks the
 * server for that panel. So the server has no use for a closed panel's
 * content: here, once the address is substituted, each child of such a tab set
 * other than the open panel's becomes an empty container, and nothing is read
 * for it. A child whose resolution can decide the page's status keeps its
 * place, so the status is the same whichever tab the address opens: a record
 * the page binds or a specimen (as in a page sent in parts), a table the address
 * names for a control's options (a 404 when none is declared), and, for a reader
 * with no session, anything naming `$currentUser` or a template (a 401).
 *
 * Which panel is open is decided as the renderer decides it: the panel whose
 * id the address names, else the first. A tab set with a panel the author gave
 * no id is left whole: its ids are derived at render time. So is a tab set a
 * page export draws, every panel of it.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { valueNamesCurrentUser } from '@/domain/models/app/current-user-mention'
import { exportNodeIdOf } from '@/domain/models/app/pages/node-identity'
import { decidesStatus } from '@/presentation/render/page/page-sections'
import { isComponentReferenceNode } from '@/presentation/render/resolve/component-reference'
import { keyOf } from '@/presentation/render/resolve/component-rewrite'
import { someComponentInTree } from '@/presentation/render/resolve/component-template-walker'
import { resolvePageQueryProps } from '@/presentation/render/resolve/query-props-resolver'
import {
  LAZY_PANEL_PARAM_KEY,
  resolveTabsLazyPanels,
} from '@/presentation/render/resolve/tabs-lazy-resolver'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Components } from '@/domain/models/app/components'
import type { Page } from '@/domain/models/app/pages'

/** The index of the open panel of an addressed tab set, or `undefined` for any other node. */
const openPanelOf = (node: Readonly<Record<string, unknown>>): number | undefined => {
  // A page export draws every panel, the closed ones hidden: it keeps them all.
  if (typeof node[LAZY_PANEL_PARAM_KEY] !== 'string' || exportNodeIdOf(node) !== undefined) {
    return undefined
  }
  const { panels } = node
  if (!Array.isArray(panels) || !panels.every((panel) => typeof panel?.id === 'string')) {
    return undefined
  }
  const open = (panels as ReadonlyArray<{ readonly id: string }>).findIndex(
    (panel) => panel.id === node['defaultTab']
  )
  return open === -1 ? 0 : open
}

/** Whether `value`, or anything at any depth inside it, is one `test` accepts. */
const anyWithin = (value: unknown, test: (value: unknown) => boolean): boolean =>
  test(value) ||
  (Array.isArray(value)
    ? value.some((item) => anyWithin(item, test))
    : isRecord(value) && Object.values(value).some((item) => anyWithin(item, test)))

/** A control whose options come from a table the address names: a 404 when it names none. */
const optionsNamedByAddress = (value: unknown): boolean => {
  const table = keyOf(keyOf(value, 'optionsFrom'), 'table')
  return typeof table === 'string' && table.startsWith('$param.')
}

/**
 * What answers a request with no session 401: a `$currentUser` in any spelling,
 * or a reference left unexpanded, whose template is not looked into here.
 */
const needsSession = (value: unknown): boolean =>
  isComponentReferenceNode(value) || (!Array.isArray(value) && valueNamesCurrentUser(value))

/** How a closed panel's child is judged. */
interface UnreadContext {
  readonly templates: Components | undefined
  /** Whether the request has a session: without one, a `$currentUser` decides the status. */
  readonly signedIn: boolean
}

/** Whether a closed panel's child can decide the answer's status for this reader: it is then read. */
const decidesForReader = (child: unknown, ctx: UnreadContext): boolean =>
  someComponentInTree([child], ctx.templates, decidesStatus) ||
  anyWithin(child, optionsNamedByAddress) ||
  (!ctx.signedIn && anyWithin(child, needsSession))

const unreadIn = (node: unknown, ctx: UnreadContext): unknown => {
  if (!isRecord(node) || '$ref' in node) return node
  const { children } = node
  if (!Array.isArray(children)) return node
  const walked = (children as readonly unknown[]).map((child) => unreadIn(child, ctx))
  const open = openPanelOf(node)
  const kept =
    open === undefined
      ? walked
      : walked.map((child, index) =>
          index === open || decidesForReader(child, ctx) ? child : { type: 'container' }
        )
  return kept.every((child, index) => child === children[index])
    ? node
    : { ...node, children: kept }
}

/**
 * `page` with its `$query.<name>` references substituted, each addressed tab
 * set marked (before the substitution, which erases the binding) and its
 * closed panels emptied (after it, which names the open one).
 */
export function withAddressedPanelsOnly(
  page: Page,
  requestQuery: Readonly<Record<string, string>> | undefined,
  templates: Components | undefined,
  session: SessionInfo | undefined
): Page {
  const ctx: UnreadContext = { templates, signedIn: session !== undefined }
  const substituted = resolvePageQueryProps(resolveTabsLazyPanels(page), requestQuery)
  if (substituted.components === undefined || page.query === undefined) return substituted
  const components = substituted.components.map((component) => unreadIn(component, ctx))
  return components.every((component, index) => component === substituted.components?.[index])
    ? substituted
    : ({ ...substituted, components } as Page)
}
