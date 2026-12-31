/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The menus of an app, wherever they are written: once in a part every page
 * wears, or again on each page. A menu is a sidebar, a navigation bar, a menu
 * bar or the list of commands; a line of it opens one address.
 *
 * Read and changed on the parsed document, whatever file each part is kept in.
 */

import { arrayOf, isRecord } from '@/domain/kernel/config-parsing/plain-object'

type Node = Readonly<Record<string, unknown>>

const MENU_TYPES: ReadonlySet<unknown> = new Set([
  'sidebar',
  'navigation-menu',
  'menubar',
  'command-palette',
])

/** Whether a component of the app is one of its menus. */
export const isMenu = (node: unknown): node is Node =>
  isRecord(node) && MENU_TYPES.has(node['type'])

/** A document without some of its menu lines, and the lines and groups taken out as they were written. */
export interface MenusCut {
  readonly node: unknown
  readonly removed: readonly unknown[]
}

/** Whether an address is one of those whose lines go. */
type Leads = (address: unknown) => boolean

/** The lists of lines `node` holds: a list of words, as the keys of a shortcut, is none. */
const listsOf = (node: Node): ReadonlyArray<readonly [string, readonly unknown[]]> =>
  Object.entries(node).flatMap(([key, value]) =>
    Array.isArray(value) && value.some(isRecord)
      ? [[key, value as readonly unknown[]] as const]
      : []
  )

/** The address an action goes to, when going there is what it does. */
const wentTo = (action: unknown): unknown =>
  isRecord(action) && action['type'] === 'navigate' ? action['path'] : undefined

/** The address a line opens: the one written on it, else the one its action goes to. */
const addressOf = (entry: Node): unknown => entry['href'] ?? wentTo(entry['action'])

/** A line that opens lines of its own, leading nowhere itself any more. */
const withoutAddress = (entry: Node): Node =>
  Object.fromEntries(
    Object.entries(entry).filter(
      ([key, value]) => key !== 'href' && (key !== 'action' || wentTo(value) === undefined)
    )
  )

/** `node` with each of its lists cut, a list left empty gone with its key. */
const withListsCut = (node: Node, leads: Leads): MenusCut & { readonly node: Node } => {
  const cuts = listsOf(node).map(([key, list]) => ({ key, list, cut: listCut(list, leads) }))
  const changed = cuts.filter(({ cut }) => cut.removed.length > 0)
  const now = new Map(changed.map(({ key, cut }) => [key, cut.node]))
  return {
    node:
      changed.length === 0
        ? node
        : Object.fromEntries(
            Object.entries(node).flatMap(([key, value]) => {
              const next = now.has(key) ? now.get(key) : value
              return now.has(key) && Array.isArray(next) && next.length === 0 ? [] : [[key, next]]
            })
          ),
    removed: changed.flatMap(({ cut }) => cut.removed),
  }
}

/**
 * A line or a group of a menu. A line that leads to a page taken out goes; one
 * that also opens lines of its own keeps them and leads nowhere itself. A group
 * goes once nothing is left under it.
 */
const entryCut = (entry: unknown, leads: Leads): MenusCut => {
  // A component placed inside a menu (a button at its foot) is no line of it.
  if (!isRecord(entry) || entry['type'] !== undefined) return { node: entry, removed: [] }
  const { node, removed } = withListsCut(entry, leads)
  const isEmptied = removed.length > 0 && listsOf(node).length === 0
  const address = addressOf(entry)
  if (leads(address)) {
    return listsOf(node).length === 0
      ? { node: undefined, removed: [entry] }
      : { node: withoutAddress(node), removed: [...removed, { href: address }] }
  }
  const standsAlone = address !== undefined || entry['source'] !== undefined
  return isEmptied && !standsAlone ? { node: undefined, removed: [entry] } : { node, removed }
}

const listCut = (list: readonly unknown[], leads: Leads): MenusCut => {
  const cuts = list.map((entry) => entryCut(entry, leads))
  return {
    node: cuts.flatMap(({ node }) => (node === undefined ? [] : [node])),
    removed: cuts.flatMap(({ removed }) => removed),
  }
}

/** `node` without the lines of its menus that lead to an address `leads` recognises. */
export const withoutMenuLines = (node: unknown, leads: Leads): MenusCut => {
  if (Array.isArray(node)) {
    const cuts = node.map((each) => withoutMenuLines(each, leads))
    return { node: cuts.map((cut) => cut.node), removed: cuts.flatMap(({ removed }) => removed) }
  }
  if (!isRecord(node)) return { node, removed: [] }
  if (isMenu(node)) return withListsCut(node, leads)
  const cuts = Object.entries(node).map(
    ([key, value]) => [key, withoutMenuLines(value, leads)] as const
  )
  return {
    node: Object.fromEntries(cuts.map(([key, cut]) => [key, cut.node])),
    removed: cuts.flatMap(([, { removed }]) => removed),
  }
}

/** A line to add to a menu; its icon is written where the other lines have one. */
export interface MenuLine {
  readonly label: string
  readonly href: string
  readonly icon: string
}

/** A line, and whether an address is one of a page of the same kind of thing. */
interface PlacedLine extends MenuLine {
  readonly isBeside: Leads
}

/** Every line under `entries`, those a line opens included. */
const linesUnder = (entries: unknown): readonly Node[] =>
  arrayOf(entries).flatMap((entry) =>
    isRecord(entry) && entry['type'] === undefined
      ? [
          ...(typeof entry['href'] === 'string' ? [entry] : []),
          ...listsOf(entry).flatMap(([, list]) => linesUnder(list)),
        ]
      : []
  )

/** The lines of a menu a page can be added to: a sidebar, or the bar at the top of a page. */
const linesOf = (menu: Node): readonly Node[] =>
  linesUnder(menu['type'] === 'sidebar' ? menu['groups'] : menu['navItems'])

const isForVisitorsAlone = ({ visibility }: Node): boolean =>
  isRecord(visibility) &&
  Array.isArray(visibility['roles']) &&
  visibility['roles'].every((role) => role === 'unauthenticated') &&
  visibility['roles'].length > 0

const takesLine = (menu: Node): boolean =>
  (menu['type'] === 'sidebar' ||
    (menu['type'] === 'navigation-menu' && menu['layout'] !== 'bottom-bar')) &&
  linesOf(menu).length > 0 &&
  !isForVisitorsAlone(menu)

const menusUnder = (node: unknown): readonly Node[] => {
  if (Array.isArray(node)) return node.flatMap(menusUnder)
  if (!isRecord(node)) return []
  return isMenu(node) ? [node] : Object.values(node).flatMap(menusUnder)
}

/** What tells one menu from another: the addresses it opens, in order. */
const signatureOf = (menu: Node): string =>
  linesOf(menu)
    .map(({ href }) => href)
    .join('\n')

/**
 * The menus a line goes in: those already leading to a page of the same kind of
 * thing, else the one the pages show most.
 */
const chosenMenus = (menus: readonly Node[], isBeside: Leads): ReadonlySet<Node> => {
  const near = menus.filter((menu) => linesOf(menu).some(({ href }) => isBeside(href)))
  if (near.length > 0) return new Set(near)
  const signatures = menus.map(signatureOf)
  const shownBy = signatures.map(
    (signature) => signatures.filter((each) => each === signature).length
  )
  const most = Math.max(0, ...shownBy)
  return new Set(menus.filter((_, index) => shownBy[index] === most))
}

/** `entries` with the line after the last one it goes beside, else at the end; with an icon when the others have one. */
const withEntry = (entries: readonly unknown[], line: PlacedLine): readonly unknown[] => {
  const beside = entries.findLastIndex((entry) =>
    linesUnder([entry]).some(({ href }) => line.isBeside(href))
  )
  const isIconed = entries.every((entry) => isRecord(entry) && entry['icon'] !== undefined)
  const added = {
    label: line.label,
    href: line.href,
    ...(isIconed ? { icon: line.icon } : {}),
  }
  return entries.toSpliced(beside === -1 ? entries.length : beside + 1, 0, added)
}

/** The group a line goes in: the one it goes beside a line of, else the one with the most lines. */
const groupFor = (groups: readonly unknown[], { isBeside }: PlacedLine): number => {
  const lines = groups.map((group) => linesUnder(isRecord(group) ? group['items'] : undefined))
  const near = lines.findIndex((each) => each.some(({ href }) => isBeside(href)))
  const counts = lines.map((each) => each.length)
  return near === -1 ? counts.indexOf(Math.max(...counts)) : near
}

const withLine = (menu: Node, line: PlacedLine): Node => {
  if (menu['type'] !== 'sidebar')
    return { ...menu, navItems: withEntry(arrayOf(menu['navItems']), line) }
  const groups = arrayOf(menu['groups'])
  const chosen = groupFor(groups, line)
  return {
    ...menu,
    groups: groups.map((group, index) =>
      isRecord(group) && index === chosen
        ? { ...group, items: withEntry(arrayOf(group['items']), line) }
        : group
    ),
  }
}

const mapMenus = (node: unknown, change: (menu: Node) => Node): unknown => {
  if (Array.isArray(node)) return node.map((each) => mapMenus(each, change))
  if (!isRecord(node)) return node
  if (isMenu(node)) return change(node)
  return Object.fromEntries(
    Object.entries(node).map(([key, value]) => [key, mapMenus(value, change)])
  )
}

/**
 * `node` with a line in the menus it holds, and whether it held one to add it to.
 *
 * @param line - the line to add.
 * @param beside - the addresses it goes beside, the closest first: the first
 *   set a menu leads to decides, else the line ends the longest group.
 */
export const withMenuLine = (
  node: unknown,
  line: MenuLine,
  beside: readonly ReadonlySet<string>[]
): { readonly node: unknown; readonly isPlaced: boolean } => {
  const all = menusUnder(node).filter(takesLine)
  const sidebars = all.filter(({ type }) => type === 'sidebar')
  const menus = sidebars.length > 0 ? sidebars : all
  if (menus.length === 0) return { node, isPlaced: false }
  const opened = new Set(menus.flatMap((menu) => linesOf(menu).map(({ href }) => String(href))))
  const closest = beside.find((addresses) => !addresses.isDisjointFrom(opened))
  const placed: PlacedLine = {
    ...line,
    isBeside: (address) => closest?.has(String(address)) === true,
  }
  const chosen = chosenMenus(menus, placed.isBeside)
  return {
    node: mapMenus(node, (menu) => (chosen.has(menu) ? withLine(menu, placed) : menu)),
    isPlaced: true,
  }
}
