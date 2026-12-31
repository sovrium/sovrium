/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  expandTemplateInputs,
  substitutableInputsOf,
} from '@/domain/models/app/pages/template-input-service'
import { DATA_PLAN_COVERAGE } from './coverage'
import { plannedReadsOf } from './planned-reads-service'
import { CHANNEL_OPENING, type PlannedRead } from './system-read-service'

/**
 * A page's READ BOUND: how many distinct planned reads its config can ask for,
 * compiled from the config alone, once per page of a compiled app. A request
 * of the page reserves that many units of its reader's read budget before
 * anything is read or drawn, and hands back, once the page is drawn, those no
 * read used (`application/use-cases/pages/run-page-data-plan.ts`).
 *
 * The bound never depends on the reader, the route values, the query string or
 * the rows: it is a property of the config. Each plan-capable element counts
 * at its place in the page (its own components, its layout, the templates its
 * references place, each placement on its own), with its side reads (a grid
 * switcher's views list, a figure's sparkline); an element written once but
 * drawn once per row (in a list's item, a card) is counted once, since the
 * config holds it once. Elements whose reads can only be the same read (the
 * same question, whatever the fields they draw) count once. The bound is
 * capped at {@link PAGE_READ_BOUND_MAX}.
 *
 * It may count more than a given render asks (an element not drawn for this
 * reader, two elements that turn out to ask one read); it never counts fewer
 * than any render can name, so an admitted page is never short of a unit for a
 * read its config can plan. The excess is handed back after the draw.
 *
 * Pure.
 */

/** The most planned reads one page makes: a batch's own cap. */
export const PAGE_READ_BOUND_MAX = 50

type Node = Readonly<Record<string, unknown>>

/** The component types whose island the plan answers, read off the coverage manifest. */
const PLAN_CAPABLE_TYPES: ReadonlySet<string> = new Set(
  Object.entries(DATA_PLAN_COVERAGE.componentTypes)
    .filter(([, entry]) => typeof entry === 'function')
    .map(([type]) => type)
)

/**
 * The node as the renderer hands it to its island when every element draws:
 * its aggregate and sparkline read from the API (the renderer's verdict for a
 * figure it can aggregate). A grid's switcher is set aside: the view it opens
 * on is resolved per reader, so its first read is identified by the node
 * itself below, and its views list is added beside it.
 */
const asDrawn = (node: Node): Node => {
  const { viewSwitcher: _switcher, ...drawn } = node
  return { ...drawn, ...withOpening(node), aggregateRead: true, sparklineRead: true }
}

/** Whether a node reads a system endpoint its channel narrows: its first read then follows the request's address. */
const readsChannelledSystem = (node: Node): boolean => {
  const source = node['dataSource']
  return (
    isRecord(source) &&
    isRecord(source['system']) &&
    (source['system']['bindTo'] ?? source['bindTo']) !== undefined
  )
}

/** The binding of such a node as the renderer hands it on: its channel's opening worked out. */
const withOpening = (node: Node): Node => {
  const source = node['dataSource']
  return readsChannelledSystem(node) && isRecord(source) && isRecord(source['system'])
    ? { dataSource: { ...source, system: { ...source['system'], [CHANNEL_OPENING]: {} } } }
    : {}
}

/** A grid switcher's views list: one read per table, whatever the switcher. */
const viewsListIdentity = (node: Node, context: string): readonly string[] => {
  const table = isRecord(node['dataSource']) ? node['dataSource']['table'] : undefined
  return typeof table === 'string'
    ? [`${context}\u0000key:/api/tables/${encodeURIComponent(table)}/views`]
    : []
}

/**
 * Whether a grid opens a view switcher: unless it says `viewSwitcher: false`,
 * whenever its table declares views (the renderer's own rule). Its first read
 * is then through the view it opens on for its reader, and its views list
 * beside it.
 */
const opensSwitcher = (node: Node, hasViews: (table: string) => boolean): boolean => {
  if (node['viewSwitcher'] === false) return false
  const table = isRecord(node['dataSource']) ? node['dataSource']['table'] : undefined
  return typeof table === 'string' && hasViews(table)
}

/** The node's own fields less what only draws: two nodes alike there ask the same rows. */
const questionOf = (node: Node): string => {
  const { props: _props, ...asked } = node
  return JSON.stringify(asked)
}

/**
 * The identities of the reads one plan-capable node can ask, in `context` (the
 * placements of the templates it sits in). A read is identified by its key
 * when the config alone fixes it (a figure, a chart, a board, a views list);
 * by the node's own question otherwise (a grid opening on a view resolved per
 * reader, a list whose row body the server prepares, an element bound to a
 * read model, whose params a request resolves), so two reads the config
 * cannot prove equal are never counted as one.
 */
const readIdentitiesOf = (node: Node, place: WalkPlace): readonly string[] => {
  const { type } = node
  if (typeof type !== 'string' || !PLAN_CAPABLE_TYPES.has(type)) return []
  const reads = plannedReadsOf(type, asDrawn(node)).filter(place.counts)
  if (reads.length === 0) return []
  const { context } = place
  const switcher = type === 'table' && opensSwitcher(node, place.hasViews)
  // A read model's params are resolved per request: its key is not the config's to fix.
  const readModel = isRecord(node['dataSource']) && 'readModel' in node['dataSource']
  const keyFixedByConfig =
    type !== 'list' && !switcher && !readModel && !readsChannelledSystem(node)
  const identities = reads.map((read, index) =>
    index === 0 && !keyFixedByConfig
      ? `${context}\u0000node:${questionOf(node)}`
      : `${context}\u0000key:${read.key}`
  )
  return switcher ? [...identities, ...viewsListIdentity(node, context)] : identities
}

/** The template a node places by name (`$ref`, or `component` holding a name), if any. */
const placedTemplateName = (node: Node): string | undefined => {
  if (typeof node['$ref'] === 'string') return node['$ref']
  return typeof node['component'] === 'string' ? node['component'] : undefined
}

/** The placement a reference makes: its own fields (its variables), its slotted children aside. */
const placementOf = (node: Node): string => {
  const { children: _children, ...placement } = node
  return JSON.stringify(placement)
}

/**
 * Where the walk is: the app's templates and which of its tables declare views,
 * the templates on its path (the cycle guard) and their placements.
 */
interface WalkPlace {
  readonly counts: (read: PlannedRead) => boolean
  readonly templates: ReadonlyMap<string, Node>
  readonly hasViews: (table: string) => boolean
  readonly path: ReadonlySet<string>
  readonly context: string
}

/**
 * The template `placement` draws: its declared inputs filled with the
 * placement's values, as the renderer fills them, so a read the template takes
 * from an input (`dataSource: $dataSource`) is counted where it is drawn. A
 * template declaring no input is walked as written.
 */
const placedTemplateOf = (template: Node, placement: Node): Node => {
  const inputs = substitutableInputsOf(template)
  if (inputs === undefined) return template
  const vars = isRecord(placement['vars']) ? placement['vars'] : undefined
  return expandTemplateInputs(template, inputs, vars).node
}

/**
 * The read identities of every node under `value`, at any depth (every array
 * element and every object value, so no shape is skipped), each template a
 * reference places walked again for that placement.
 */
const identitiesIn = (value: unknown, place: WalkPlace): readonly string[] => {
  if (Array.isArray(value)) return value.flatMap((item) => identitiesIn(item, place))
  if (!isRecord(value)) return []
  const node = value as Node
  const own = readIdentitiesOf(node, place)
  const nested = Object.values(node).flatMap((child) => identitiesIn(child, place))
  const name = placedTemplateName(node)
  const template = name === undefined ? undefined : place.templates.get(name)
  if (name === undefined || template === undefined || place.path.has(name))
    return [...own, ...nested]
  const placed = identitiesIn(placedTemplateOf(template, node), {
    ...place,
    path: new Set([...place.path, name]),
    context: `${place.context}\u0001${name}:${placementOf(node)}`,
  })
  return [...own, ...nested, ...placed]
}

/** The app's templates by name. */
const templatesByName = (templates: readonly unknown[]): ReadonlyMap<string, Node> =>
  new Map(
    templates.flatMap((template) =>
      isRecord(template) && typeof template['name'] === 'string'
        ? [[template['name'], template as Node] as const]
        : []
    )
  )

/** What the bound reads of an app besides the page: its templates, and which tables declare views. */
export interface ReadBoundApp {
  readonly components?: readonly unknown[]
  readonly tables?: readonly unknown[]
}

/**
 * Whether a table of `app` declares views. Without the app's tables, every
 * table may: the bound then counts a switcher's views list for every grid.
 */
const viewsDeclaredIn =
  (tables: readonly unknown[] | undefined) =>
  (name: string): boolean => {
    if (tables === undefined) return true
    const table = tables.find((candidate) => isRecord(candidate) && candidate['name'] === name)
    return isRecord(table) && Array.isArray(table['views']) && table['views'].length > 0
  }

/**
 * The read bound of `page`: the distinct reads its config can plan, the
 * templates its references place (`app.components`) walked where they are
 * placed, capped at {@link PAGE_READ_BOUND_MAX}. `0` for a page that can plan none.
 * `counts` keeps the reads the page's plan may run, when it runs only some of them.
 */
export function pageReadBound(
  page: unknown,
  app: ReadBoundApp = {},
  counts: (read: PlannedRead) => boolean = () => true
): number {
  const identities = identitiesIn(page, {
    templates: templatesByName(app.components ?? []),
    hasViews: viewsDeclaredIn(app.tables),
    path: new Set(),
    context: '',
    counts,
  })
  return Math.min(new Set(identities).size, PAGE_READ_BOUND_MAX)
}

/**
 * The read bound of every page of an app, by page: compiled once with the app,
 * so a request only looks its page up. A reloaded config is a new app and is
 * compiled anew.
 */
export function pageReadBounds(
  app: ReadBoundApp & { readonly pages?: readonly unknown[] }
): ReadonlyMap<unknown, number> {
  return new Map((app.pages ?? []).map((page) => [page, pageReadBound(page, app)] as const))
}
