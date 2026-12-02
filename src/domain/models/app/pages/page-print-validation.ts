/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The load-time refusals of a page's two prints. Pure.
 *
 * - An `openPrint` button whose `view` names a view written as a query: such a
 *   view is never served as records, so the print document would hold nothing
 *   its author meant. A view or a table the config does not declare is left to
 *   the button's own resolution, which does not draw it. (`onePerPage` on the
 *   table layout is refused by the action's own schema.)
 * - A `print` action anywhere but a button or a top-level row of a dropdown or
 *   context menu: nothing else draws a control that runs it. The slots that
 *   refuse `fill` and `seek` refuse it when decoding; everywhere else it is
 *   refused here, naming the place. A component with no `action` key at all
 *   (a badge) is refused by the decode, whose unknown-key report carries
 *   {@link printActionKeyHint}.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { validateQueryViewActions } from './page-email-export-validation'
import { asPagePrintAction } from './page-print-action-service'

/** What the refusal of a misplaced print says, after the place. */
const MISPLACED = 'A print action runs from a button or a menu item.'

/** The menus whose top-level rows run a print: the rows the menu island presses it from. */
const PRINTING_MENUS: ReadonlySet<unknown> = new Set(['dropdown-menu', 'context-menu'])

/** Whether a print held under `key` of `holder` runs: a button's action, or a menu row's. */
const runsHere = (holder: Readonly<Record<string, unknown>>, key: string, menuRow: boolean) =>
  key === 'action' && (holder['type'] === 'button' || menuRow)

/**
 * The path of every print action under `value` that nothing would run.
 * `menuRow` is true for the elements of a printing menu's `menuItems`.
 */
const misplacedIn = (value: unknown, path: string, menuRow = false): readonly string[] => {
  if (Array.isArray(value))
    return value.flatMap((item, index) => misplacedIn(item, `${path}[${index}]`, menuRow))
  if (!isRecord(value)) return []
  const menu = PRINTING_MENUS.has(value['type'])
  return Object.entries(value).flatMap(([key, child]) => {
    const at = path === '' ? key : `${path}.${key}`
    if (asPagePrintAction(child) !== undefined) return runsHere(value, key, menuRow) ? [] : [at]
    return misplacedIn(child, at, menu && key === 'menuItems')
  })
}

const arrayOf = (value: unknown): readonly Readonly<Record<string, unknown>>[] =>
  Array.isArray(value) ? value.filter(isRecord) : []

/** Every print action of a page or a shared component that nothing would run, named. */
const misplacedPrints = (config: Readonly<Record<string, unknown>>): readonly string[] => [
  ...arrayOf(config['pages']).flatMap((page) => {
    const name = typeof page['name'] === 'string' ? page['name'] : String(page['path'] ?? '')
    return misplacedIn(page['components'], 'components').map(
      (at) => `Page '${name}': ${at}: ${MISPLACED}`
    )
  }),
  ...arrayOf(config['components']).flatMap((component) => {
    const name = typeof component['name'] === 'string' ? component['name'] : 'a shared component'
    return misplacedIn(component, '').map((at) => `Component '${name}': ${at}: ${MISPLACED}`)
  }),
]

/** Every refusal of every page print, the view's and the page's, in page order. */
export const validatePagePrints = (config: unknown): readonly string[] =>
  isRecord(config)
    ? [...validateQueryViewActions(config, 'openPrint'), ...misplacedPrints(config)]
    : []

/** The value at a decode path (`pages[0].components[2]`) of the config as parsed. */
const valueAtPath = (document: unknown, path: string): unknown =>
  (path.match(/[^.[\]]+/g) ?? []).reduce<unknown>(
    (node, segment) =>
      isRecord(node) || Array.isArray(node)
        ? (node as Readonly<Record<string, unknown>>)[segment]
        : undefined,
    document
  )

/**
 * The line the decode's unknown-key report adds when the key is an `action`
 * holding a print, on a component that takes no action at all. Pure.
 */
export const printActionKeyHint = (
  path: string,
  _discriminant: string | undefined,
  key: string,
  node?: { readonly document?: unknown }
): string | undefined => {
  if (key !== 'action') return undefined
  const holder = valueAtPath(node?.document, path)
  return isRecord(holder) && asPagePrintAction(holder['action']) !== undefined
    ? MISPLACED
    : undefined
}
