/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Clone an ARBITRARY child template once per row of a SYSTEM read endpoint.
 *
 * ─── THE GAP THIS CLOSES ───────────────────────────────────────────────────
 *
 * `expandDataSourceChildren` — the pass that clones a child template per record
 * and substitutes `$record.*` — had exactly ONE caller, `resolveListMode`,
 * which reads through `db.fetchRecords`. A DB table. There was no `{ system }`
 * path into it, so a component carrying `dataSource: { system: … }` AND
 * `children` DECODED and then rendered its children ONCE, statically, with
 * every `$record.*` reaching the browser as a literal.
 *
 * System rows could otherwise reach a page only through FIXED island shapes: a
 * data-table's columns, a gallery/kanban/calendar card, `list` +
 * `listDisplay.itemTemplate`, a chart, a kpi. None of those can mint a per-row
 * `data-testid` or lay a card out the way a console page needs, which is what
 * kept every remaining console surface on a hand-written TypeScript builder.
 *
 * ─── WHY IT REUSES THE DB PATH'S OWN EXPANSION ─────────────────────────────
 *
 * `expandDataSourceChildren` is called here verbatim rather than reimplemented.
 * That is what makes `$record.*` substitution and per-row `visibility.record`
 * ONE implementation across both row sources: a gate that fired for a table row
 * and silently did nothing for a system row would be the worst kind of access
 * control, and until this pass existed that was exactly the situation.
 *
 * ─── IDENTITY: THE CALLER'S, NOT THE SERVER'S ──────────────────────────────
 *
 * The read runs on the RENDER path, so it borrows the requesting session's own
 * credentials through the injected {@link ReadEndpointRows} — the same seam
 * `page.redirectToFirst` and the `select` option source already use. A second
 * fetcher is never added: a render-path read on the SERVER's authority would
 * hand every visitor whatever the endpoint shows an administrator (rule S1).
 *
 * ─── FAIL-CLOSED; A FAILED READ SAYS SO, IN PLACE ──────────────────────────
 *
 * Every case with no data yields ZERO rows: no fetcher (a caller with no HTTP
 * context — a unit test, a static build), an endpoint the caller may not see,
 * an endpoint with nothing to list. The component renders its own empty state
 * — the same anti-enumeration degradation the option-source resolver takes.
 * A read that FAILED (a server error, the deadline, a cut connection) is not
 * "no data": the section draws its own alert saying it could not be loaded,
 * with Retry, and the rest of the page is drawn (`read-failure-alert.ts`).
 * A read the page only stopped waiting for (`page-read-wait.ts`) has not
 * failed: the section is drawn LOADING ({@link ROWS_PENDING_ATTRIBUTE}), and
 * the page's runtime draws it again from the page once loaded, the page's new
 * read joining the one still running (`channel-region-refresh.ts`). It carries
 * its failure state hidden ({@link ROWS_FAILED_ATTRIBUTE}), the alert this
 * resolver draws for a failed read, which the runtime shows in its place when
 * the section is still loading after its last try.
 *
 * ─── READ-ONLY ─────────────────────────────────────────────────────────────
 *
 * A live submit control inside the template is refused at DECODE
 * (`component-rule-validation.ts`), not here: a system row has no table
 * identity, so no field permissions to apply and no write path the platform
 * owns.
 */

import { isSystemReadFailed } from '@/domain/errors/system-read-failed-error'
import { ISLAND_COMPONENT_TYPES } from '@/presentation/render/registry/island-component-types'
import { isListIslandMode } from '@/presentation/render/registry/list-island-mode'
import { REDRAWN_REGION } from '@/presentation/render/resolve/channel-row-lists'
import {
  componentField,
  componentFields,
  entryAsComponent,
  keyOf,
  rewriteComponent,
  synthesizedComponent,
  type ComponentNode,
} from '@/presentation/render/resolve/component-rewrite'
import { expandDataSourceChildren } from '@/presentation/render/resolve/data-source-rows'
import { READ_FAILED, readFailureAlert } from '@/presentation/render/resolve/read-failure-alert'
import { rowsWithText } from '@/presentation/render/resolve/system-record-text'
import type { ReadEndpointRows } from '@/application/ports/services/page-endpoint-reads'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'
import type { RecordTextContext } from '@/presentation/render/props/record-value-format'

/** Marks a section drawn loading: its read was still running when the page stopped waiting. */
export const ROWS_PENDING_ATTRIBUTE = 'data-rows-pending'

/**
 * Marks the failure state a section drawn loading carries, hidden: shown in the
 * section's place by the page's runtime once its last refill leaves it loading
 * (`channel-region-refresh.ts`, which names it as it is: an island imports
 * nothing from a renderer).
 */
const ROWS_FAILED_ATTRIBUTE = 'data-rows-failed'

/** A read the page stopped waiting for: still running, so neither rows nor a failure. */
const READ_PENDING = 'read-pending' as const

/** What a rows read that rejected stands for: still running, failed, or (anything else) no rows. */
const failedReadOutcome = (error: unknown): typeof READ_PENDING | typeof READ_FAILED | [] =>
  isSystemReadFailed(error) ? (error.stillReading ? READ_PENDING : READ_FAILED) : []

/** Envelope default, shared with every other rows consumer. */
const DEFAULT_ROWS_KEY = 'items'

/**
 * Hard ceiling on the clones one binding may emit.
 *
 * The rows are server-rendered INTO the page, so an unbounded read inlines the
 * endpoint's whole corpus into the HTML — a page-weight cliff an author cannot
 * see coming from the config. Mirrors the option source's own ceiling.
 */
const MAX_EXPANDED_ROWS = 1000

/** How the walk reads a template's rows, and what it draws when that read fails. */
interface RowsReader {
  readonly fetchSystemRows: ReadEndpointRows | undefined
  readonly readFailed: () => Component
}

/** The `{ system }` half of a data-source binding, as the walk reads it. */
interface SystemBinding {
  readonly endpoint: string
  readonly rowsKey?: string
  readonly query?: Readonly<Record<string, string | number | boolean>>
}

/**
 * Whether a binding reads rows from an endpoint: a system source, or a read
 * model, which is bound to its system source before it is expanded.
 */
const readsRowsEndpoint = (dataSource: unknown): boolean =>
  (keyOf(dataSource, 'system') as SystemBinding | undefined)?.endpoint !== undefined ||
  typeof keyOf(dataSource, 'readModel') === 'string'

/**
 * True when a node is an arbitrary row TEMPLATE over a system source, or over
 * a read model, which is drawn as one (`read-model-binding.ts`).
 *
 * Three exclusions, each of which owns its own fetch and would be broken by a
 * server-side expansion underneath it:
 *
 *  - an ISLAND type (`table`, `gallery`, `kanban`, `chart`, `kpi`, …)
 *    receives the binding serialised into its props and fetches client-side;
 *  - a `list` in island mode (`listDisplay.itemTemplate`) is the same story
 *    under a type that is NOT in the island set;
 *  - `mode: 'single'` is a record DETAIL binding, not a rows one — it has no
 *    row set to clone over.
 *
 * The remaining case is the one with no other home: a plain layout node with
 * children, which is what a console card grid is.
 */
export function isSystemRowTemplate(node: unknown): node is Component {
  if (typeof node !== 'object' || node === null) return false
  const { dataSource, children, type } = componentFields(node)
  if (!readsRowsEndpoint(dataSource)) return false
  if (!Array.isArray(children) || children.length === 0) return false
  if (keyOf(dataSource, 'mode') === 'single') return false
  if (typeof type === 'string' && ISLAND_COMPONENT_TYPES.has(type)) return false
  return !isListIslandMode(entryAsComponent(node as ComponentNode))
}

/**
 * Append a binding's STATIC query parameters to its endpoint.
 *
 * Values are percent-encoded, so a parameter carrying an `&` cannot inject a
 * second one. Mirrors the option-source resolver rather than sharing its
 * private helper, so neither module reaches into the other's internals for a
 * six-line string build.
 */
function withStaticQuery(endpoint: string, query: SystemBinding['query']): string {
  if (query === undefined) return endpoint
  const entries = Object.entries(query)
  if (entries.length === 0) return endpoint
  const search = entries
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&')
  return `${endpoint}${endpoint.includes('?') ? '&' : '?'}${search}`
}

/**
 * Fetch a template's rows and expand it.
 *
 * `dataSource` is REMOVED from the expanded node. The binding has been spent,
 * and leaving it would send the node on to `resolveComponent` — which keys off
 * `component.dataSource`, finds no `table`, and answers with a
 * `table "undefined" not found` error banner over the rows just rendered.
 */
/**
 * How many `{ system }` row templates may sit inside one another AT RENDER.
 *
 * The mirror of the decode rule's `MAX_SYSTEM_ROW_TEMPLATE_DEPTH`, kept as its
 * own constant rather than imported: the decode rule REFUSES a third level and
 * this one STOPS at it, and a resolver that trusted the validator to have run
 * would fan out without bound on any path that reaches it another way. Two
 * cheap guards over one shared constant is the wrong trade when the failure is
 * an N x M render-path read an author cannot see coming.
 */
const MAX_TEMPLATE_DEPTH = 2

/** A template's rows, as its read ended: the rows, still running, or failed. */
const readRows = async (component: Component, { fetchSystemRows }: RowsReader) => {
  const system = keyOf(componentField(component, 'dataSource'), 'system') as
    SystemBinding | undefined
  if (fetchSystemRows === undefined || system === undefined) return []
  return fetchSystemRows(
    withStaticQuery(system.endpoint, system.query),
    system.rowsKey ?? DEFAULT_ROWS_KEY
  ).catch(failedReadOutcome)
}

/**
 * A section whose rows were not read: a read the page stopped waiting for still
 * runs, so the section is drawn loading, never failed (its alert carried
 * hidden, for a refill that never comes); a failed read draws the section's
 * alert, never its empty state: it knows nothing of the rows.
 */
function unreadSection(
  rest: Readonly<Record<string, unknown>>,
  read: typeof READ_PENDING | typeof READ_FAILED,
  reader: RowsReader
): Component {
  if (read === READ_FAILED)
    return synthesizedComponent({ ...rest, type: 'container', children: [reader.readFailed()] })
  const props = { ...(rest['props'] as object | undefined), 'aria-busy': 'true' }
  const failure = synthesizedComponent({
    type: 'container',
    props: { hidden: true, [ROWS_FAILED_ATTRIBUTE]: '' },
    children: [reader.readFailed()],
  })
  return synthesizedComponent({
    ...rest,
    props: { ...props, [ROWS_PENDING_ATTRIBUTE]: '', [REDRAWN_REGION]: '' },
    children: [failure],
  })
}

async function expandTemplate(
  component: Component,
  reader: RowsReader,
  depth: number
): Promise<Component> {
  const read = await readRows(component, reader)

  const { dataSource: _spent, ...rest } = componentFields(component)
  const unbound = synthesizedComponent(rest)
  if (read === READ_PENDING || read === READ_FAILED) return unreadSection(rest, read, reader)
  const rows = read

  // ZERO ROWS RENDER ZERO ROWS — never the template, and a list says its
  // `listDisplay.emptyMessage` instead.
  //
  // For a system template, drawing the template once would be a leak: nothing
  // substitutes, so `$record.key` reaches the browser as literal text and a
  // per-row `data-testid="row-$record.key"` becomes a real attribute naming a
  // record that does not exist. An endpoint legitimately answers with an empty
  // list (an app declaring no `env` block is the ordinary case, not an error),
  // so this is a state every such page reaches. The shared expansion handles
  // it the way the DB path does: no child, plus the empty-state markers the
  // list renderer reads, so a record with no change says "No change recorded
  // yet." rather than drawing a bare heading.
  if (rows.length === 0) return expandDataSourceChildren(unbound, [])

  // The children of an INNER template are left unsubstituted here: they have not
  // met their own rows yet, and consuming their `$record.` against this row
  // would blank them before the inner read ever runs. `deep` at the last
  // permitted level, so a leaf template keeps today's behaviour exactly.
  const expanded = expandDataSourceChildren(
    unbound,
    [...rows].slice(0, MAX_EXPANDED_ROWS),
    undefined,
    {
      substitution: depth < MAX_TEMPLATE_DEPTH ? 'stop-at-nested-binding' : 'deep',
      // An INNER row is wrapped in a `div`, never an `li`. An `<li>` start tag
      // closes any open `<li>` in list-item scope and a `<div>` does not break
      // that scope, so an inner `li` closes the outer ROW's wrapper and the
      // parser re-parents the inner rows as siblings of the card meant to hold
      // them. The outer level keeps `li` — there is no second one to close it.
      rowWrapper: depth === 1 ? 'li' : 'div',
    }
  )
  if (depth >= MAX_TEMPLATE_DEPTH) return asRowList(expanded, depth)

  // ONE more level, over the per-row CLONES. Each clone carries its own copy of
  // the inner binding with `$record.` already substituted from its own row, so
  // the N reads are N different reads — which is the whole reason the shape is
  // worth its cost.
  const children = await mapNode(expanded.children, reader, depth + 1)
  const listed = asRowList(expanded, depth)
  return children === expanded.children ? listed : rewriteComponent(listed, { children })
}

/**
 * The outer rows are `<li>`s, so their host must BE a list (WCAG 1.3.1, RGAA
 * 9.3): a `list` host is a `<ul>` already; any other host — a grid of swatches
 * drawn as a `div` — is given `role="list"`, which is what makes its `<li>`
 * rows list items rather than orphans. Inner rows are `div`s and change nothing.
 */
function asRowList(expanded: Component, depth: number): Component {
  if (depth !== 1 || expanded.type === 'list') return expanded
  return rewriteComponent(expanded, { props: { ...(expanded.props ?? {}), role: 'list' } })
}

/**
 * Walk one node, expanding any template found at or below it.
 *
 * `depth` counts TEMPLATES on the path, not nodes, so ordinary markup nests
 * freely and only a second data binding spends a level. An expanded node's
 * clones ARE walked again — once — because that is the nested shape a flat rows
 * binding cannot express: `rowsKey` is one flat `body[key]` lookup and
 * `$record.` walks no path, so a card listing its own subject's rows needs a
 * second read per card. A third level is refused here and at decode.
 */
async function mapNode(node: unknown, reader: RowsReader, depth = 1): Promise<unknown> {
  if (Array.isArray(node)) {
    const mapped = await Promise.all(node.map((child) => mapNode(child, reader, depth)))
    return mapped.every((child, i) => child === node[i]) ? node : mapped
  }
  if (typeof node !== 'object' || node === null) return node
  if (isSystemRowTemplate(node)) return expandTemplate(node, reader, depth)

  const { children } = componentFields(node)
  if (children === undefined) return node
  const mappedChildren = await mapNode(children, reader, depth)
  if (mappedChildren === children) return node
  return { ...node, children: mappedChildren }
}

/**
 * Expand every system-backed row template on a page.
 *
 * Returns the SAME page when nothing matched, so a page with no such binding —
 * which is nearly every page — pays one walk and no copy.
 */
export async function expandSystemRowTemplates(
  page: Page,
  input: {
    readonly fetchSystemRows?: ReadEndpointRows | undefined
    readonly retryAddress?: string | undefined
  },
  db: { readonly recordText?: RecordTextContext | undefined } = {}
): Promise<Page> {
  if (page.components === undefined) return page
  // Each row carries its ISO dates as text in the page language, for the
  // template's text sites; `.raw` keeps the stamp (`system-record-text.ts`).
  const fetchSystemRows = rowsWithText(input.fetchSystemRows, db.recordText)
  const address = input.retryAddress ?? ''
  const readFailed = () => readFailureAlert('page.sectionReadFailed', address, db.recordText ?? {})
  const components = await mapNode(page.components, { fetchSystemRows, readFailed })
  if (components === page.components) return page
  return { ...page, components: components as Page['components'] }
}
