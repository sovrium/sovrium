/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which `design.components` entries the app's stylesheet carries.
 *
 * An entry is compiled when its type can be drawn. Most types the engine also
 * draws on its own: a button in a toolbar, a calendar inside a date picker, a
 * menu in a spreadsheet, the inputs of a sign-in page or a hosted form, the
 * toast and the command palette every page carries. Those entries are always
 * compiled, because where the engine is unsure whether it draws a type, it
 * compiles.
 *
 * The types below are the exception: the engine draws them only where a page or
 * a template places one. An entry for one of them is compiled when the config
 * places that type somewhere, and otherwise adds nothing to the stylesheet. A
 * brand kit that carries an entry for every type then pays only for the types
 * the app draws.
 *
 * Read from the config alone, never from a rendered page or record data, so the
 * stylesheet stays one per app and its compile key a function of the config.
 */

/** The types the engine draws only where the config places them. */
export const PLACED_ONLY_ENTRY_TYPES: ReadonlySet<string> = new Set([
  'carousel',
  'chart',
  'event-calendar',
  'gallery',
  'graph',
  'kanban',
  'kpi',
  'map',
  'marquee',
  'matrix',
  'spreadsheet',
  'timeline',
  'tree',
])

/**
 * Whether the stylesheet carries the entry of `type`.
 *
 * @param type - The `design.components` key.
 * @param placed - The types the config places, on any page or template, at any
 *   depth; `'all'` when they cannot be read, which compiles every entry.
 */
export const entryCompiles = (type: string, placed: ReadonlySet<string> | 'all'): boolean =>
  placed === 'all' || !PLACED_ONLY_ENTRY_TYPES.has(type) || placed.has(type)

/**
 * The `design.components` block narrowed to the entries the stylesheet carries.
 *
 * @param components - The app's `design.components`, if any.
 * @param placed - See {@link entryCompiles}.
 */
export const compiledEntries = (
  components: unknown,
  placed: ReadonlySet<string> | 'all'
): unknown =>
  components === null || typeof components !== 'object' || placed === 'all'
    ? components
    : Object.fromEntries(
        Object.entries(components as Readonly<Record<string, unknown>>).filter(([type]) =>
          entryCompiles(type, placed)
        )
      )
