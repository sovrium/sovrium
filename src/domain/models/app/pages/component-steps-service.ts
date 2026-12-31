/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The steps a component offers its reader, each an `action` it runs when it is
 * chosen: a button's own, the one a confirmation asks about, a grid's row and
 * bulk actions, the rows of a menu at any depth, a sheet's footer actions. One
 * place names where each type keeps them, so a rule about a step is asked the
 * same way of all of them.
 *
 * A component kept for its steps leaves with the last of them: a button, an
 * alert dialog, a dropdown menu, a menu bar. Any other keeps what else it draws: a grid its
 * rows, its other columns and the steps the engine adds to its selection bar, a
 * sheet its record, a context menu the content it wraps.
 *
 * A form is none of these: it asks the questions its author wrote.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

type Node = Readonly<Record<string, unknown>>

/** Whether the reader is offered a step: what holds its `action`, a button itself or an entry. */
export type IsOffered = (step: Node) => boolean

/** `kept` unless it holds the very entries of `entries`, which is then handed back. */
const sameWhenUnchanged = (
  entries: readonly unknown[],
  kept: readonly unknown[]
): readonly unknown[] =>
  kept.length === entries.length && kept.every((entry, index) => entry === entries[index])
    ? entries
    : kept

/** The steps of a list its reader is offered; the list itself when it is every one. */
const offeredSteps = (steps: readonly unknown[], isOffered: IsOffered): readonly unknown[] =>
  sameWhenUnchanged(
    steps,
    steps.filter((step) => !isRecord(step) || isOffered(step))
  )

/** `node` with the list under `key` as `walk` leaves it, the key gone with its last entry. */
const withList = (
  node: Node,
  key: string,
  walk: (entries: readonly unknown[]) => readonly unknown[]
): Node => {
  const { [key]: entries, ...rest } = node
  if (!Array.isArray(entries) || entries.length === 0) return node
  const kept = walk(entries)
  if (kept === entries) return node
  return kept.length === 0 ? rest : { ...node, [key]: kept }
}

/** The entries of a list less those `withList` empties of what they hold under `key`. */
const heldEntries = (
  entries: readonly unknown[],
  key: string,
  walk: (held: readonly unknown[]) => readonly unknown[]
): readonly unknown[] =>
  sameWhenUnchanged(
    entries,
    entries.flatMap((entry) => {
      if (!isRecord(entry)) return [entry]
      const kept = withList(entry, key, walk)
      return kept === entry || kept[key] !== undefined ? [kept] : []
    })
  )

const isDivider = (row: unknown): boolean => isRecord(row) && row['separator'] === true
const isHeading = (row: unknown): boolean =>
  isRecord(row) && row['heading'] === true && !isDivider(row)

/** Menu rows less a heading or a divider with no row to introduce or to part. */
const withoutBareMarks = (rows: readonly unknown[]): readonly unknown[] => {
  const kept = rows.reduceRight<readonly unknown[]>((after, row) => {
    const [next] = after
    const isBare = next === undefined || isDivider(next) || (isHeading(row) && isHeading(next))
    return isBare && (isDivider(row) || isHeading(row)) ? after : [row, ...after]
  }, [])
  return isDivider(kept[0]) ? kept.slice(1) : kept
}

/** A menu's rows its reader is offered, a sub-menu left with none going with its row. */
const offeredRows = (rows: readonly unknown[], isOffered: IsOffered): readonly unknown[] => {
  const nested = heldEntries(rows, 'children', (children) => offeredRows(children, isOffered))
  const kept = offeredSteps(nested, isOffered)
  return kept === rows ? rows : withoutBareMarks(kept)
}

type StepsOf = (node: Node, isOffered: IsOffered) => Node | undefined

const menuOf: StepsOf = (node, isOffered) =>
  withList(node, 'menuItems', (rows) => offeredRows(rows, isOffered))

/** `written` unless the list it is kept for is gone from it. */
const unlessEmptied = (node: Node, written: Node, key: string): Node | undefined =>
  written === node || written[key] !== undefined ? written : undefined

/** A component running one step of its own. */
const ownStep: StepsOf = (node, isOffered) => (isOffered(node) ? node : undefined)

const STEPS_OF: Readonly<Record<string, StepsOf>> = {
  button: ownStep,
  'alert-dialog': ownStep,
  table: (node, isOffered) => {
    const steps = (entries: readonly unknown[]) => offeredSteps(entries, isOffered)
    const { columns } = node
    const kept = Array.isArray(columns) ? heldEntries(columns, 'actions', steps) : columns
    return withList(kept === columns ? node : { ...node, columns: kept }, 'bulkActions', steps)
  },
  sheet: (node, isOffered) => withList(node, 'actions', (steps) => offeredSteps(steps, isOffered)),
  'dropdown-menu': (node, isOffered) =>
    unlessEmptied(node, menuOf(node, isOffered) ?? node, 'menuItems'),
  menubar: (node, isOffered) =>
    unlessEmptied(
      node,
      withList(node, 'menus', (menus) =>
        heldEntries(menus, 'items', (rows) => offeredRows(rows, isOffered))
      ),
      'menus'
    ),
  'context-menu': (node, isOffered) => {
    const written = menuOf(node, isOffered) ?? node
    // With no menu left to open, what it wraps is drawn as it is.
    return unlessEmptied(node, written, 'menuItems') ?? { ...written, type: 'container' }
  },
}

/**
 * `node` less the steps `isOffered` refuses, `undefined` when it was there for
 * those alone; the node itself when it holds none of them.
 */
export function withOfferedSteps<N extends object>(node: N, isOffered: IsOffered): N | undefined {
  const { type } = node as Node
  const stepsOf = typeof type === 'string' ? STEPS_OF[type] : undefined
  return stepsOf === undefined ? node : (stepsOf(node as Node, isOffered) as N | undefined)
}
