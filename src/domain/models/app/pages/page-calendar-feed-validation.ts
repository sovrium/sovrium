/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The load-time refusals of a `calendarFeed` action, the button that copies
 * the reader her own feed address for a table:
 *
 * - it names a table that declares no `calendarFeed`, so every press would be
 *   refused: the table is named, and the fix is to add the feed;
 * - it sits anywhere but a button's `action` (a menu item, a row action), where
 *   nothing runs it.
 *
 * Reads the config as written (`raw`), as the other page rules do. Pure.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

type Rec = Readonly<Record<string, unknown>>

/** What the refusal of a misplaced action says, after the place. */
const MISPLACED =
  'A calendarFeed action runs from a button only. Move it to a button, off the menu item or row action.'

const arrayOf = (value: unknown): readonly Rec[] =>
  Array.isArray(value) ? value.filter(isRecord) : []

/** The action `value` is, when it is a `calendarFeed` action. */
const asCalendarFeedAction = (value: unknown): Rec | undefined =>
  isRecord(value) && value['type'] === 'calendarFeed' ? value : undefined

/** One `calendarFeed` action under a page or a component, its path, and whether a button runs it. */
interface PlacedAction {
  readonly action: Rec
  readonly at: string
  readonly onButton: boolean
}

/** Every `calendarFeed` action under `value`, with its path. */
const actionsIn = (value: unknown, path: string): readonly PlacedAction[] => {
  if (Array.isArray(value))
    return value.flatMap((item, index) => actionsIn(item, `${path}[${index}]`))
  if (!isRecord(value)) return []
  return Object.entries(value).flatMap(([key, child]) => {
    const at = path === '' ? key : `${path}.${key}`
    const action = asCalendarFeedAction(child)
    if (action === undefined) return actionsIn(child, at)
    return [{ action, at, onButton: key === 'action' && value['type'] === 'button' }]
  })
}

/** The names of the tables that publish a feed. */
const feedTablesOf = (config: Rec): ReadonlySet<string> =>
  new Set(
    arrayOf(config['tables'])
      .filter((table) => table['calendarFeed'] !== undefined)
      .flatMap((table) => (typeof table['name'] === 'string' ? [table['name']] : []))
  )

/** The refusal of one placed action, or none. */
const refusalOf = (placed: PlacedAction, feeds: ReadonlySet<string>): readonly string[] => {
  if (!placed.onButton) return [`${placed.at}: ${MISPLACED}`]
  const { table } = placed.action
  if (typeof table !== 'string' || feeds.has(table)) return []
  return [
    `${placed.at}: the calendarFeed action names table '${table}', which declares no calendarFeed. Add calendarFeed to table '${table}', or name a table that has one.`,
  ]
}

/** Every refusal of every `calendarFeed` action of the pages and shared components, in order. */
export const validatePageCalendarFeeds = (config: unknown): readonly string[] => {
  if (!isRecord(config)) return []
  const feeds = feedTablesOf(config)
  const pages = arrayOf(config['pages']).flatMap((page) => {
    const name = typeof page['name'] === 'string' ? page['name'] : String(page['path'] ?? '')
    return actionsIn(page['components'], 'components').flatMap((placed) =>
      refusalOf(placed, feeds).map((refusal) => `Page '${name}': ${refusal}`)
    )
  })
  const components = arrayOf(config['components']).flatMap((component) => {
    const name = typeof component['name'] === 'string' ? component['name'] : 'a shared component'
    return actionsIn(component, '').flatMap((placed) =>
      refusalOf(placed, feeds).map((refusal) => `Component '${name}': ${refusal}`)
    )
  })
  return [...pages, ...components]
}
