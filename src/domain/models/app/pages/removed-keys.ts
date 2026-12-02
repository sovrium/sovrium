/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The keys removed from a page itself (`pages[]`, outside its `meta` and its
 * components, which keep their own modules), and what replaces each.
 *
 * Each entry is the pattern of the node that held the key (`pages[N]`, or a
 * node of the page that no other module answers for) and, for each key
 * removed there, the sentence that names its replacement. The decoder refuses
 * the key as excess; this module only supplies the sentence appended to that
 * refusal.
 *
 * It also answers for a component node no component module owns:
 *
 * - `viewTransition` was never applied: no page drew a transition from it.
 * - A sidebar's fetched source (a group's `source`, an entry's `source`, and
 *   their `childrenSource`) inherited `refreshMode` and `pollIntervalMs` from
 *   the shared system source, and nothing in the sidebar read them: its
 *   entries are read when the page is drawn or a disclosure opens.
 * - A composer's `gif.provider` could only be `giphy` and was never read: the
 *   adapter that reads a provider's answer follows from the connection.
 *
 * A component's `autoSave` module lost its two tuning keys: an auto-saved
 * edit is saved 500 ms after the last keystroke, and its status is always
 * shown. The node is matched wherever a component sits (`components[N]` or
 * `children[N]`, at any depth, page-level or reusable).
 *
 * A `search-input` lost `debounceMs` (a typed query is published 250 ms after
 * the last keystroke), a `select` lost `clearable` (its clear control is drawn
 * unless its field is required), and a grid's `pagination` lost
 * `pageSizeOptions` (every numbered grid offers its own page size, 25, 50 and
 * 100).
 *
 * A chat's `voiceInput` lost `quality` and `maxDurationSeconds`: dictation
 * always uses the fast tier, since the person waits for the transcript, and a
 * recording stops by itself after five minutes.
 */

/** One node shape and the keys removed from it, each with its migration sentence. */
type RemovedOnNode = readonly [node: RegExp, removed: ReadonlyMap<string, string>]

/** One page of `pages[]`. */
const PAGE_PATH = /^pages\[\d+\]$/

/** A sidebar's fetched source: a group's or an entry's `source`, or its `childrenSource`. */
const SIDEBAR_SOURCE_PATH = /(^|\.)(groups|items|children)\[\d+\]\.source(\.childrenSource)?$/

/** The GIF picker of a page `form` drawn as a composer. */
const COMPOSER_GIF_PATH = /(^|\.)(components|children)\[\d+\]\.gif$/

/**
 * A component anywhere on a page or in a top-level component template:
 * `pages[0].components[1]`, `components[2].children[0].footer[1]`.
 */
const COMPONENT = /(^|\.)components\[\d+\](\.[A-Za-z]+\[\d+\])*$/
/** One column of a grid, wherever the grid stands. */
const TABLE_COLUMN = /\.columns\[\d+\]$/
/** A grid's `pagination` block. */
const GRID_PAGINATION = /(^|\.)components\[\d+\](\.[A-Za-z]+\[\d+\])*\.pagination$/
/** A board's `drag` block. */
const BOARD_DRAG = /(^|\.)components\[\d+\](\.[A-Za-z]+\[\d+\])*\.drag$/

/** The field types a column cannot sort or filter by: they hold no value to compare. */
const UNCOMPARABLE =
  'a `button`, `json`, `array`, `single-attachment`, `multiple-attachments`, `rich-text`, `geolocation`, `signature` or `sheet` field'

/** What the engine decides for a column, said once for both removed keys. */
const columnHint = (key: string): string =>
  `\`${key}\` has been removed from a table column: the engine decides from the field type. A column sorts and filters when its field holds a value that compares, and never when it is ${UNCOMPARABLE}. Over a system source, a column sorts by the keys the endpoint names. Delete the key.`

/** Keys removed from a page. */
const REMOVED_IN_PAGES: readonly RemovedOnNode[] = [
  [
    PAGE_PATH,
    new Map([
      [
        'viewTransition',
        '`viewTransition` has been removed from a page: no page ever drew a transition from it. Delete the key; nothing replaces it in the config.',
      ],
    ]),
  ],
  [
    TABLE_COLUMN,
    new Map([
      ['sortable', columnHint('sortable')],
      ['filterable', columnHint('filterable')],
    ]),
  ],
  [
    GRID_PAGINATION,
    new Map([
      [
        'pageSizeOptions',
        "`pageSizeOptions` has been removed from a grid's `pagination`: every numbered grid offers its own `pageSize` among 25, 50 and 100 rows per page, each once and in increasing order. Delete the key; `pageSize` still sets the page the grid opens on.",
      ],
    ]),
  ],
  [
    BOARD_DRAG,
    new Map([
      [
        'persistAction',
        '`persistAction` has been removed from a board’s `drag`: a drop always saves the card’s new column to the board’s own table, writing its `kanbanGroupBy` field (and the swimlane field on a two-axis board). Delete the key; to run something after a drop, use `drag.onDrop`.',
      ],
    ]),
  ],
  [
    SIDEBAR_SOURCE_PATH,
    new Map([
      [
        'refreshMode',
        '`refreshMode` has been removed from a sidebar source: the sidebar never re-read its entries on a timer. Its entries are read when the page is drawn and when a disclosure opens. Delete the key.',
      ],
      [
        'pollIntervalMs',
        '`pollIntervalMs` has been removed from a sidebar source: the sidebar never re-read its entries on a timer. Its entries are read when the page is drawn and when a disclosure opens. Delete the key.',
      ],
    ]),
  ],
  [
    COMPOSER_GIF_PATH,
    new Map([
      [
        'provider',
        "`provider` has been removed from a composer's `gif`: it could only be `giphy` and was never read. How the provider's answer is read follows from the `connection`; delete the key.",
      ],
    ]),
  ],
  [
    /(^|\.)(components|children)\[\d+\]\.autoSave$/,
    new Map([
      [
        'autoSaveDebounceMs',
        '`autoSaveDebounceMs` has been removed from `autoSave`: an auto-saved edit is now saved 500 ms after the last keystroke, on every component. Delete the key.',
      ],
      [
        'showSaveIndicator',
        '`showSaveIndicator` has been removed from `autoSave`: the save status is now always shown while an edit is saved. Delete the key; `saveIndicatorPosition` still says where it appears.',
      ],
    ]),
  ],
  [
    COMPONENT,
    new Map([
      [
        'hydrate',
        '`hydrate` has been removed from `dialog`: every dialog mounts as an island, which keeps the focus inside it while it is open and gives it back to what opened it. Delete the key. Only `collapsible` still takes `hydrate`.',
      ],
      [
        'debounceMs',
        '`debounceMs` has been removed from `search-input`: a search box publishes what the reader types 250 ms after the last keystroke, and at once on Enter or a paste. Delete the key; `minQueryLength` still sets the shortest query it sends.',
      ],
      [
        'clearable',
        '`clearable` has been removed from `select`: a select draws its clear control once a value is chosen, unless its field is required (`required: true` on the field around it, or `props.required`). Delete the key.',
      ],
      [
        'persist',
        '`persist` has been removed from `sidebar`: a folding sidebar always remembers its fold in the `sidebar_state` cookie, and the page is served folded after a reload. Delete the key.',
      ],
    ]),
  ],
  [
    /(^|\.)(components|children)\[\d+\]\.voiceInput$/,
    new Map([
      [
        'quality',
        "`quality` has been removed from a chat's `voiceInput`: dictation always uses the fast tier of the speech-to-text endpoint, since the person waits for the transcript. Delete the key; the operator still maps the tier to a model with `STT_MODEL_FAST`.",
      ],
      [
        'maxDurationSeconds',
        "`maxDurationSeconds` has been removed from a chat's `voiceInput`: a dictation now stops by itself after 300 seconds, on every chat. Delete the key.",
      ],
    ]),
  ],
]

/**
 * The migration message for a key removed from a page, or `undefined` when
 * this module has nothing to say about it.
 *
 * @param path - Dotted path of the NODE holding the key, e.g. `pages[0]`.
 * @param key - The property name the author wrote.
 */
export const migrationHintForRemovedPagesKey = (path: string, key: string): string | undefined =>
  REMOVED_IN_PAGES.find(([node, removed]) => node.test(path) && removed.has(key))?.[1].get(key)

/** Every removed key with its message, for the test that pins each message. @internal */
export const REMOVED_PAGES_HINTS: readonly (readonly [key: string, hint: string])[] =
  REMOVED_IN_PAGES.flatMap(([, removed]) => [...removed.entries()])
