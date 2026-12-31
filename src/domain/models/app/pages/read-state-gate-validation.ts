/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/**
 * A page decode rule for the read gates (`hiddenWhenRead`, `disabledWhenRead`)
 * of a button and of a `dropdown-menu` item, a sub-menu row refused: the
 * source a gate follows must exist on the page.
 *
 * A `component` must be the `props.id` of a data component that announces its
 * reads — a `table`, `kanban`, `list`, `kpi`, `chart` or `message-scroller` —
 * and a `channel` must be one such
 * component's `dataSource.bindTo` (or its system source's). Either typo would
 * leave the gate following nothing, so a button hidden on `loading` would never
 * show: refused at startup, naming the gate and the name.
 *
 * A `dropdown-menu` applies its read gates, an `openImport` row and an
 * `openPrint` row to its top-level rows only, so any of them on a row inside a
 * sub-menu (`children`) is refused wherever the menu sits: nothing would apply
 * it. A menubar draws no print row at all, so `openPrint` in its menus is
 * refused too.
 *
 * Scoped so it cannot become a false refusal: a page that places a component
 * template (`$ref`, or `component:` in a placement's shape) may hold the source
 * inside that template, which this pass does not expand, so such a page is not
 * judged. A gate written inside a template is judged where it is placed, by
 * nothing yet: the template's own page is not visible here.
 *
 * Called from `collectPageBindingViolations` and from nowhere else, and shares
 * its contract: pure, no I/O, human-readable messages, empty when the page is
 * well-formed.
 *
 * @see ./page-binding-validation.ts — the caller, and the other families
 */

type Node = Readonly<Record<string, unknown>>

/** The data component types that announce the state of their reads. */
const ANNOUNCING_TYPES: ReadonlySet<unknown> = new Set([
  'table',
  'kanban',
  'list',
  'kpi',
  'chart',
  'message-scroller',
])

const GATE_KEYS = ['hiddenWhenRead', 'disabledWhenRead'] as const

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

/**
 * A template placement, which may hold a source this pass cannot see: a `$ref`,
 * or a `component` naming a template, whatever else it carries (`vars`, `key`,
 * `slots`, `children`), as the openDialog check reads one. Told apart from an
 * action naming a component (it has an `action`) and from a read gate itself
 * (it has a `state`).
 */
const placesTemplate = (node: Node): boolean =>
  text(node['$ref']) !== undefined ||
  (node['type'] === undefined &&
    text(node['component']) !== undefined &&
    node['action'] === undefined &&
    node['state'] === undefined)

/** The id and channels a data component can be followed by. */
const namesOf = (node: Node): { readonly id?: string; readonly channels: readonly string[] } => {
  const source = isRecord(node['dataSource']) ? node['dataSource'] : {}
  const system = isRecord(source['system']) ? source['system'] : {}
  const props = isRecord(node['props']) ? node['props'] : {}
  const id = text(props['id'])
  const channels = [text(source['bindTo']), text(system['bindTo'])].filter(
    (channel): channel is string => channel !== undefined
  )
  return id === undefined ? { channels } : { id, channels }
}

/** A node carrying a read gate, and how a refusal names it. */
interface Gated {
  readonly node: Node
  readonly what: string
}

const isGated = (node: Node): boolean => GATE_KEYS.some((key) => node[key] !== undefined)

/** The violation a gate under `key` makes, if its source is not on the page. */
const gateViolation = (
  gate: unknown,
  key: (typeof GATE_KEYS)[number],
  sources: { readonly ids: ReadonlySet<string>; readonly channels: ReadonlySet<string> },
  subject: string
): readonly string[] => {
  if (!isRecord(gate)) return []
  const component = text(gate['component'])
  if (component !== undefined && !sources.ids.has(component))
    return [
      `${subject} whose ${key} names component '${component}', but no data component on the page has that props.id — give the data component props: { id: ${component} }, or name one that exists`,
    ]
  const channel = text(gate['channel'])
  if (channel !== undefined && !sources.channels.has(channel))
    return [
      `${subject} whose ${key} names channel '${channel}', but no data component on the page subscribes to it — give the data component dataSource.bindTo: ${channel}, or name a channel one subscribes to`,
    ]
  return []
}

/** The rows of one menu level, records only. */
const rowsOf = (items: unknown): readonly Node[] =>
  Array.isArray(items) ? items.filter(isRecord) : []

/** Every row below a menu's top level (inside a `children` sub-menu), depth first. */
const subMenuRows = (items: unknown): readonly Node[] =>
  rowsOf(items).flatMap((item) => {
    const children = rowsOf(item['children'])
    return [...children, ...subMenuRows(children)]
  })

/** Whether a menu's top-level rows carry a read gate: what makes its page load the gates. */
export const menuHasReadGatedRow = (menuItems: unknown): boolean => rowsOf(menuItems).some(isGated)

const menuItemName = (item: Node): string => {
  const itemLabel = text(item['label'])
  return itemLabel === undefined ? 'a menu item' : `the menu item '${itemLabel}'`
}

/** The gated top-level rows of a `dropdown-menu`, each named by its label when it has one. */
const gatedMenuItems = (node: Node): readonly Gated[] =>
  node['type'] === 'dropdown-menu'
    ? rowsOf(node['menuItems'])
        .filter(isGated)
        .map((item) => ({ node: item, what: menuItemName(item) }))
    : []

const opens = (item: Node, verb: string): boolean =>
  isRecord(item['action']) && item['action']['action'] === verb

/** The keys of a sub-menu row nothing would apply: its read gates, an `openImport` and an `openPrint`. */
const unappliedKeys = (item: Node): readonly string[] => [
  ...GATE_KEYS.filter((key) => item[key] !== undefined),
  ...(opens(item, 'openImport') ? ['an openImport action'] : []),
  ...(opens(item, 'openPrint') ? ['an openPrint action'] : []),
]

/** Why a sub-menu row's `key` is refused, naming the row. */
const subMenuRefusal = (item: Node, key: string): string =>
  `${menuItemName(item)} inside a sub-menu with ${key}, but a dropdown-menu applies read gates, openImport and openPrint only to its top-level rows; gate the sub-menu's own row in menuItems, which hides or disables the whole sub-menu, or move this row to the top level`

/** A `dropdown-menu`'s sub-menu rows carrying a read gate, an `openImport` or an `openPrint`, refused. */
const subMenuViolations = (
  node: Node,
  label: string,
  keysOf: (item: Node) => readonly string[] = unappliedKeys
): readonly string[] =>
  node['type'] === 'dropdown-menu'
    ? subMenuRows(node['menuItems']).flatMap((item) =>
        keysOf(item).map((key) => `${label} declares ${subMenuRefusal(item, key)}`)
      )
    : []

/** The value at a dotted or bracketed `path` of `document`. */
const valueAt = (document: unknown, segments: readonly string[]): unknown =>
  segments.reduce<unknown>(
    (node, segment) =>
      isRecord(node) || Array.isArray(node) ? (node as Node)[segment] : undefined,
    document
  )

/** The `dropdown-menu` holding the sub-menu row at `segments`, when that row sits below its top level. */
const dropdownOfSubMenuRow = (document: unknown, segments: readonly string[]): Node | undefined => {
  const menu = segments.lastIndexOf('menuItems')
  if (menu < 0 || !segments.slice(menu).includes('children')) return undefined
  const owner = segments.slice(0, segments[menu - 1] === 'props' ? menu - 1 : menu)
  const component = valueAt(document, owner)
  return isRecord(component) && component['type'] === 'dropdown-menu' ? component : undefined
}

/**
 * The line the decode's unknown-key report adds when the key is a read gate on
 * a `dropdown-menu` sub-menu row. A sub-menu row decodes as a plain menu row,
 * which takes no read gate, so the decode refuses the key before the page rule
 * above can: this names the row and says why, as that rule does. Pure.
 */
export const subMenuReadGateKeyHint = (
  path: string,
  _discriminant: string | undefined,
  key: string,
  node?: { readonly document?: unknown }
): string | undefined => {
  if (!(GATE_KEYS as readonly string[]).includes(key)) return undefined
  const segments: readonly string[] = path.match(/[^.[\]]+/g) ?? []
  const row = valueAt(node?.document, segments)
  return dropdownOfSubMenuRow(node?.document, segments) !== undefined && isRecord(row)
    ? `A dropdown-menu declares ${subMenuRefusal(row, key)}.`
    : undefined
}

/** Every row of a menubar's menus (`menus[].items`, at any depth), its `props` included. */
const menubarRows = (node: Node): readonly Node[] => {
  const props = isRecord(node['props']) ? node['props'] : {}
  const rows = (items: unknown): readonly Node[] =>
    rowsOf(items).flatMap((item) => [item, ...rows(item['items']), ...rows(item['children'])])
  return rowsOf(node['menus'] ?? props['menus']).flatMap((menu) => rows(menu['items']))
}

/** A menubar's rows opening a print document, refused: a menubar draws no print row. */
const menubarPrintViolations = (node: Node, label: string): readonly string[] =>
  node['type'] === 'menubar'
    ? menubarRows(node)
        .filter((item) => opens(item, 'openPrint'))
        .map(
          (item) =>
            `${label} declares ${menuItemName(item)} inside a menubar with an openPrint action, but a menubar draws no print row; place the print on a button, or on a top-level row of a dropdown-menu`
        )
    : []

export function readStateGateViolations(nodes: readonly Node[], label: string): readonly string[] {
  const unapplied = nodes.flatMap((node) => [
    ...subMenuViolations(node, label),
    ...menubarPrintViolations(node, label),
  ])
  return [...unapplied, ...sourceViolations(nodes, label)]
}

/** The gates following a source that is not on the page. */
function sourceViolations(nodes: readonly Node[], label: string): readonly string[] {
  const gated: readonly Gated[] = [
    ...nodes
      .filter((node) => node['type'] === 'button' && isGated(node))
      .map((node) => ({ node, what: 'a button' })),
    ...nodes.flatMap(gatedMenuItems),
  ]
  if (gated.length === 0 || nodes.some(placesTemplate)) return []
  const named = nodes.filter((node) => ANNOUNCING_TYPES.has(node['type'])).map(namesOf)
  const sources = {
    ids: new Set(named.flatMap((names) => (names.id === undefined ? [] : [names.id]))),
    channels: new Set(named.flatMap((names) => names.channels)),
  }
  return gated.flatMap(({ node, what }) =>
    GATE_KEYS.flatMap((key) => gateViolation(node[key], key, sources, `${label} declares ${what}`))
  )
}

/** Every node of a tree: each object naming a `type`, at any depth, under any key. */
const nodesIn = (value: unknown): readonly Node[] => {
  if (Array.isArray(value)) return value.flatMap(nodesIn)
  if (!isRecord(value)) return []
  const own = typeof value['type'] === 'string' ? [value] : []
  return [...own, ...Object.values(value).flatMap(nodesIn)]
}

/** The one key of a sub-menu row this pass refuses in a shared component: an `openPrint`. */
const printKey = (item: Node): readonly string[] =>
  opens(item, 'openPrint') ? ['an openPrint action'] : []

/**
 * The `openPrint` rows of the app's shared components (`components`, placed
 * on a page with `$ref`) that nothing would draw: in a dropdown menu's
 * sub-menu, or in a menubar. Each refusal names the component. The read
 * gates and `openImport` of a shared component are not judged here.
 */
export function sharedComponentPrintViolations(config: unknown): readonly string[] {
  if (!isRecord(config)) return []
  return rowsOf(config['components']).flatMap((component) => {
    const name = text(component['name'])
    const label = name === undefined ? 'A shared component' : `Component '${name}'`
    return nodesIn(component).flatMap((node) => [
      ...subMenuViolations(node, label, printKey),
      ...menubarPrintViolations(node, label),
    ])
  })
}
