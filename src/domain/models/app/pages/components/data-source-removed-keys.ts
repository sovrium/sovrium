/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The keys a data source no longer accepts, and what replaces each.
 *
 * `targetId` named a data source so the `filter` page action could reach it.
 * Nothing ever read either half: no handler dispatched a `filter` action and no
 * resolver looked a data source up by `targetId`. A control narrows a data
 * component through its `publishes` on a shared-filter channel the component
 * subscribes to, so the key is refused with that pointer.
 *
 * `searchEngine` picked where a search list searched and `debounceMs` how long
 * it waited after a keystroke. Both are the engine's now: a list whose rows
 * all fit one records page is searched in the browser, a larger one by the
 * database (by word over a `fullTextSearch` field, by substring otherwise),
 * and a typed query is applied 250 ms after the last keystroke.
 *
 * `refreshMode` and a table source's `pollIntervalMs` asked for what the engine
 * now does by itself: a component bound to a table follows it live for every
 * signed-in reader and is refreshed after every write made on the page. Inside
 * a `system` read, `refreshMode` only switched the poll `pollIntervalMs`
 * already names, so the interval alone now polls. Each is refused on every node
 * a data source schema decodes (a component's `dataSource`, a page's, a tab's
 * `count`, a drawer's), whatever its value, the old default written out
 * included: a key accepted that does nothing is what the config surface rule
 * forbids. Each sentence ends with the line to delete.
 */

/** A component's own `dataSource`, at any depth of a page or a component template. */
const COMPONENT_DATA_SOURCE = /(^|\.)(components|children)\[\d+\]\.dataSource$/

/** Every node a data source schema decodes: a `dataSource` anywhere, and a tab's `count`. */
const ANY_DATA_SOURCE = /(^|\.)dataSource$|\]\.count$/

/** The `system` read of a data source (a component's, a KPI's). */
const SYSTEM_READ = /(^|\.)dataSource\.system$/

/** Keys removed from a component's `dataSource`. */
const REMOVED_ON_COMPONENT_DATA_SOURCE: ReadonlyMap<string, string> = new Map([
  [
    'targetId',
    '`dataSource.targetId` has been removed: nothing ever read it. To narrow this component from a control, give the control `publishes: { bindTo: <channel>, field, operator }` and subscribe the component with `dataSource.bindTo: <channel>` and `sharedFilter: {}`.',
  ],
  [
    'searchEngine',
    '`searchEngine` has been removed from a `dataSource`: the engine chooses where a search list searches. When every row fits one records page (100 rows) the browser searches them; past that each query goes to the database, by word when the table declares a `fullTextSearch` field and by substring otherwise. Delete the key; to search a large text field by word, mark it `fullTextSearch: true`.',
  ],
  [
    'debounceMs',
    '`debounceMs` has been removed from a `dataSource`: a search list applies what the reader types 250 ms after the last keystroke, and at once on Enter or a paste. Delete the key.',
  ],
])

/** Keys removed from every data source node. */
const REMOVED_ON_ANY_DATA_SOURCE: ReadonlyMap<string, string> = new Map([
  [
    'refreshMode',
    '`dataSource.refreshMode` has been removed: a component bound to a table now follows it live for every signed-in reader, and is refreshed after every write made on the page. A `table` with no `columns` no longer edits in place: declare its columns, with `editable: true` on those to edit. Delete the `refreshMode` line.',
  ],
  [
    'pollIntervalMs',
    '`dataSource.pollIntervalMs` has been removed from a table source: it only paced `refreshMode: poll`, and a table source now follows its table live. Delete the `pollIntervalMs` line; `pollIntervalMs` stays on a `system` read.',
  ],
])

/** Keys removed from a data source's `system` read. */
const REMOVED_ON_SYSTEM_READ: ReadonlyMap<string, string> = new Map([
  [
    'refreshMode',
    '`refreshMode` has been removed from a `system` read: `pollIntervalMs` alone now re-reads the endpoint on its interval, and a read without it is read once. Delete the `refreshMode` line. With `refreshMode: poll` and no `pollIntervalMs`, write `pollIntervalMs: 30000` to keep the 30-second default.',
  ],
])

/**
 * The migration message for a removed `dataSource` key, or `undefined` when
 * this module has nothing to say about it.
 *
 * @param path - Dotted path of the node holding the key, e.g.
 *   `pages[0].components[2].dataSource`.
 * @param key - The property name the author wrote.
 */
export const migrationHintForRemovedDataSourceKey = (
  path: string,
  key: string
): string | undefined => {
  if (SYSTEM_READ.test(path)) return REMOVED_ON_SYSTEM_READ.get(key)
  const onComponent = COMPONENT_DATA_SOURCE.test(path)
    ? REMOVED_ON_COMPONENT_DATA_SOURCE.get(key)
    : undefined
  return (
    onComponent ?? (ANY_DATA_SOURCE.test(path) ? REMOVED_ON_ANY_DATA_SOURCE.get(key) : undefined)
  )
}

/** Every removed key, for the test that pins each message. @internal */
export const REMOVED_DATA_SOURCE_KEYS: readonly string[] = [
  ...REMOVED_ON_COMPONENT_DATA_SOURCE.keys(),
  ...REMOVED_ON_ANY_DATA_SOURCE.keys(),
]
