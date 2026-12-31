/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Probe rows for removals on page components (the grid, its toolbar, the
 * shadcn renames, controls) and on `pages[]` themselves. A removal on a page's
 * `meta` goes to `meta.ts`, one on a `dataSource` to `data-source.ts`.
 */

import {
  componentKey,
  FORM,
  nestedKey,
  type Json,
  type Probe,
  type ProbeEntry,
  TABLE,
  topLevelKey,
} from './shapes'

const table = (extra: Json): Probe => ({ valid: TABLE, refused: { ...TABLE, ...extra } })
/**
 * A 0.31 `toolbar.*` row. The control is the grid WITHOUT a toolbar: the whole
 * `toolbar` key is refused from 0.39 (ADR-039 D2f), so a control carrying one
 * would be refused too. From 0.39 the refusal is the `toolbar` key's own, which
 * must therefore still cite the 0.31 replacements.
 */
const toolbar = (key: string): Probe => ({
  valid: TABLE,
  refused: { ...TABLE, toolbar: { [key]: true } },
})

/**
 * The seven component literals renamed to shadcn's spelling in 0.39, old → new.
 * Restated here rather than imported from the schema: a probe is a claim about
 * what a published guide row promises, so it must not move when the schema does.
 */
export const SHADCN_RENAMES: readonly (readonly [string, string])[] = [
  ['divider', 'separator'],
  ['empty-state', 'empty'],
  ['list-item', 'item'],
  ['split-pane', 'resizable'],
  ['command-palette', 'command'],
  ['drawer', 'sheet'],
  ['calendar', 'event-calendar'],
]
/**
 * The keys each probe carries, the same on both sides of the rename. `drawer` and
 * `calendar` were renamed away and then given back with shadcn's meaning, so a
 * BARE old literal now decodes as the new component by design; what the guide row
 * promises is that a config written for the OLD meaning is refused. That config
 * carries the old component's keys — every `drawer` in the frozen corpus carries
 * `drawerSide` — so the probe does too.
 */
const RENAMED_KEYS: Readonly<Record<string, Json>> = {
  sheet: { drawerSide: 'right' },
  'event-calendar': { dataSource: { table: 'deals' }, dateField: 'due' },
}
const renamedKeys = (to: string): Json => RENAMED_KEYS[to] ?? {}
/** The renamed literals given back with shadcn's meaning (ADR-045). */
export const REPURPOSED: ReadonlySet<string> = new Set(['drawer', 'calendar'])
const renamedType = (from: string, to: string): Probe => ({
  valid: { type: to, ...renamedKeys(to) },
  refused: { type: from, ...renamedKeys(to) },
})
const select = (extra: Json): Probe => {
  const control: Json = { type: 'select', options: [{ label: 'Open', value: 'open' }] }
  return { valid: control, refused: { ...control, ...extra } }
}
const GALLERY: Json = { type: 'gallery', dataSource: { table: 'deals' } }
const CARD: Json = { type: 'card' }
const EVENT_CALENDAR: Json = {
  type: 'event-calendar',
  dataSource: { table: 'deals' },
  dateField: 'due',
}

/**
 * The composed-controls removal of 0.39 (ADR-039 D2f). The grid's own toolbar,
 * one probe per sub-key, its values the smallest each accepted on 0.38.
 */
const TOOLBAR_SUB_KEYS: Json = {
  search: true,
  filters: true,
  sort: true,
  facets: ['stage'],
  export: true,
  refresh: true,
}
/** A graph-shaped source, the binding `graph` and `matrix` take instead of a table. */
const GRAPH_SOURCE: Json = { system: { endpoint: '/api/admin/organisation/graph' } }
/**
 * The thirteen components that carried the in-component `search` box, each in
 * the smallest config it validates with — the guide row's list, in its order.
 * Restated rather than read from the schema, like {@link SHADCN_RENAMES}.
 */
const SEARCH_CARRIERS: readonly Json[] = [
  TABLE,
  { type: 'kanban', dataSource: { table: 'deals' }, kanbanGroupBy: { field: 'stage' } },
  GALLERY,
  { type: 'carousel', dataSource: { table: 'deals' } },
  { type: 'list', dataSource: { table: 'deals' } },
  EVENT_CALENDAR,
  { type: 'timeline', dataSource: { table: 'deals' } },
  { type: 'chart', dataSource: { table: 'deals' } },
  { type: 'kpi', dataSource: { table: 'deals' } },
  FORM,
  { type: 'container', dataSource: { table: 'deals' } },
  { type: 'graph', dataSource: GRAPH_SOURCE },
  {
    type: 'matrix',
    dataSource: GRAPH_SOURCE,
    rows: { kinds: ['table'] },
    columns: { kinds: ['role'] },
    cell: { from: 'edges', kind: 'grant' },
  },
]
const BUTTON: Json = { type: 'button', label: 'Won only' }
/** A search box at the one `scope` 0.39 keeps: it must declare `scope: page` or `publishes`. */
const PAGE_SEARCH_INPUT: Json = { type: 'search-input', scope: 'page' }

/**
 * A page routed by `contentDir` holding one text, refused from 0.46 when the
 * text carries a `visibility.record` gate, beside the same page without it.
 * No `content/` folder exists where the check runs: `sovrium validate` only warns
 * about a missing `contentDir`, so the valid side still exits 0.
 */
const contentDirRecordGate: Probe = (() => {
  const guide = (component: Json): Json => ({
    pages: [
      {
        name: 'guide',
        path: '/guides/:slug',
        contentDir: { directory: 'content', slugFrom: 'filename' },
        components: [component],
      },
    ],
  })
  const text: Json = { type: 'text', content: 'For the duty engineer' }
  return {
    place: 'app',
    valid: guide(text),
    refused: guide({ ...text, visibility: { record: { field: 'audience', eq: 'on-call' } } }),
  }
})()

/** One `about` page, with `extra` merged into it. */
const aboutPage = (extra: Json): Json => ({
  pages: [{ name: 'about', path: '/about', components: [], ...extra }],
})

/** A `sidebar` whose one group lists projects, with `extra` merged into the group's source. */
const sidebarGroup = (extra: Json): Json => ({
  type: 'sidebar',
  groups: [
    {
      label: 'Projects',
      source: {
        endpoint: '/api/tables/deals/records',
        rowsKey: 'records',
        labelKey: 'title',
        hrefTemplate: '/deals/{title}',
        ...extra,
      },
    },
  ],
})

/** A chat page whose composer carries a GIF picker, with `extra` merged into its `gif`. */
const composerGif = (extra: Json): Json => ({
  env: [{ key: 'GIPHY_API_KEY', secret: true }],
  connections: [
    {
      name: 'giphy',
      type: 'apiKey',
      label: 'GIPHY',
      props: { key: '$env.GIPHY_API_KEY', query: 'api_key' },
      baseUrl: 'https://api.giphy.com',
    },
  ],
  tables: [
    {
      id: 1,
      name: 'messages',
      fields: [
        { id: 1, name: 'body', type: 'long-text' },
        { id: 2, name: 'gif', type: 'url' },
      ],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'new-message',
      title: 'New message',
      access: { require: 'authenticated' },
      submitTo: { table: 'messages' },
      fields: [
        { kind: 'table-field', column: 'body', label: 'Message' },
        { kind: 'table-field', column: 'gif', hidden: true },
      ],
    },
  ],
  pages: [
    {
      name: 'chat',
      path: '/chat',
      components: [
        {
          type: 'form',
          formRef: 'new-message',
          presentation: 'composer',
          gif: { connection: 'giphy', field: 'gif', ...extra },
        },
      ],
    },
  ],
})

/** A board over the probe app's deals, grouped by stage, whose cards move. */
const KANBAN: Json = {
  type: 'kanban',
  dataSource: { table: 'deals' },
  kanbanGroupBy: { field: 'stage' },
  drag: { enabled: true },
}

/** A table column carrying `extra`, beside the same column without it. */
const column = (field: string, extra: Json): Probe => ({
  valid: { ...TABLE, columns: [{ field }] },
  refused: { ...TABLE, columns: [{ field, ...extra }] },
})

export const PAGES_PROBES: readonly ProbeEntry[] = [
  [
    '`views` on a `table` (the grid / board / calendar / gallery switcher)',
    [table({ views: ['grid', 'kanban'] })],
  ],
  ['`viewLabels` on a `table`', [table({ viewLabels: { grid: 'Grid' } })]],
  ['`kanbanGroupBy` on a `table`', [table({ kanbanGroupBy: 'stage' })]],
  ['`dateField` on a `table`', [table({ dateField: 'due' })]],
  ['`groupBy` on a `table`', [table({ groupBy: { field: 'stage' } })]],
  ['`toolbar.viewSwitcher`', [toolbar('viewSwitcher')]],
  ['`toolbar.views` (the saved-views menu)', [toolbar('views')]],
  ['`toolbar.columnToggle`', [toolbar('columnToggle')]],
  ['`toolbar.density`', [toolbar('density')]],
  ['`toolbar.groupBy` (the runtime group-by picker)', [toolbar('groupBy')]],
  // 0.38 → 0.39: shadcn's names (ADR-045).
  ...SHADCN_RENAMES.map(([from, to]): ProbeEntry => [`\`type: ${from}\``, [renamedType(from, to)]]),
  [
    '`action: openDrawer`',
    [
      {
        valid: { ...TABLE, onRowClick: { action: 'openSheet', component: 'detail' } },
        refused: { ...TABLE, onRowClick: { action: 'openDrawer', component: 'detail' } },
      },
    ],
  ],
  ['`native: true` on a `select`', [select({ native: true })]],
  [
    '`searchable`, `searchPlaceholder` or `allowCustomValue` on a `select`',
    [
      select({ searchable: true }),
      select({ searchPlaceholder: 'Find' }),
      select({ allowCustomValue: true }),
    ],
  ],
  [
    '`inputType: one-time-code` on an `input`',
    [{ valid: { type: 'input' }, refused: { type: 'input', inputType: 'one-time-code' } }],
  ],
  [
    '`layout: carousel` on a `gallery`',
    [{ valid: GALLERY, refused: { ...GALLERY, layout: 'carousel' } }],
  ],
  ['`variant: bubble` on a `card`', [{ valid: CARD, refused: { ...CARD, variant: 'bubble' } }]],
  ['`side` on a `card` (`left` or `right`)', [{ valid: CARD, refused: { ...CARD, side: 'left' } }]],
  [
    '`size: md` on a `button`, `toggle`, `toggle-group`, `progress` or `avatar`',
    ['button', 'toggle', 'toggle-group', 'progress', 'avatar'].map((type): Probe => ({
      valid: { type },
      refused: { type, size: 'md' },
    })),
  ],
  // 0.38 → 0.39: the composed-controls keys (ADR-039 D2f).
  [
    '`toolbar` on a `table` (with its `search`, `filters`, `sort`, `facets`, `export` and `refresh`)',
    Object.entries(TOOLBAR_SUB_KEYS).map(([key, value]): Probe => ({
      valid: TABLE,
      refused: { ...TABLE, toolbar: { [key]: value } },
    })),
  ],
  [
    '`search` on a `table`, `kanban`, `gallery`, `carousel`, `list`, `event-calendar`, `timeline`, `chart`, `kpi`, `form`, `container`, `graph` or `matrix`',
    SEARCH_CARRIERS.map((carrier): Probe => ({
      valid: carrier,
      refused: { ...carrier, search: { enabled: true } },
    })),
  ],
  [
    '`scope: subscribers` on a `search-input`',
    [{ valid: PAGE_SEARCH_INPUT, refused: { ...PAGE_SEARCH_INPUT, scope: 'subscribers' } }],
  ],
  [
    '`action: { type: filter, targetDataSource }` on a page component',
    [
      {
        valid: BUTTON,
        refused: {
          ...BUTTON,
          action: { type: 'filter', targetDataSource: 'deals-grid', field: 'stage' },
        },
      },
    ],
  ],
  // 0.45 → 0.46: a record gate on a `contentDir` page, which hands a component no record (ADR-039 D2k).
  ['`visibility.record` on a component of a page routed by `contentDir`', [contentDirRecordGate]],
  // 0.47 → 0.48: an unapplied page key (ADR-039 D2r, G1).
  [
    '`pages[].viewTransition`',
    [
      topLevelKey(aboutPage({}), aboutPage({ viewTransition: { type: 'fade', duration: 200 } })),
      topLevelKey(aboutPage({}), aboutPage({ viewTransition: { type: 'none' } })),
    ],
  ],
  [
    "`refreshMode` and `pollIntervalMs` on a `sidebar` source (a group's or an entry's `source`, and its `childrenSource`)",
    [
      { valid: sidebarGroup({}), refused: sidebarGroup({ refreshMode: 'poll' }) },
      { valid: sidebarGroup({}), refused: sidebarGroup({ pollIntervalMs: 5000 }) },
    ],
  ],
  [
    '`gif.provider` on a `form` drawn as a composer',
    [topLevelKey(composerGif({}), composerGif({ provider: 'giphy' }))],
  ],
  // 0.47 → 0.48: an auto-saved edit waits a fixed 500 ms, and its status is always shown.
  ['`autoSave.autoSaveDebounceMs`', [autoSaved({ autoSaveDebounceMs: 1000 })]],
  ['`autoSave.showSaveIndicator`', [autoSaved({ showSaveIndicator: false })]],
  // 0.47 → 0.48: affordances the engine now decides (the schema declares the business).
  [
    '`columns[].sortable`, `columns[].filterable` on a `table`',
    [column('title', { sortable: true }), column('stage', { filterable: false })],
  ],
  [
    '`dialog` `hydrate`',
    [
      componentKey(
        { type: 'dialog', props: { id: 'notes', title: 'Release notes' } },
        { hydrate: false }
      ),
    ],
  ],
  [
    '`kanban` `drag.persistAction`',
    [
      componentKey(KANBAN, {
        drag: {
          enabled: true,
          persistAction: { type: 'crud', operation: 'update', table: 'deals' },
        },
      }),
    ],
  ],
  [
    '`sidebar` `persist`',
    [componentKey({ type: 'sidebar', collapsible: 'icon' }, { persist: 'none' })],
  ],
  // 0.47 → 0.48: the engine paces a search box, draws a select's clear control, and offers page sizes.
  ['`search-input` `debounceMs`', [componentKey(PAGE_SEARCH_INPUT, { debounceMs: 300 })]],
  [
    '`select` `clearable`',
    [
      componentKey(
        { type: 'select', options: [{ label: 'Open', value: 'open' }] },
        { clearable: true }
      ),
    ],
  ],
  [
    '`pagination.pageSizeOptions` on a `table`',
    [
      nestedKey(
        'component',
        { ...TABLE, pagination: { pageSize: 10 } },
        ['pagination', 'pageSizeOptions'],
        [10, 25]
      ),
    ],
  ],
  // 0.47 → 0.48: dictation is always the fast tier and stops at 300 s (DEC-1627).
  ['`voiceInput.quality` on an `ai-chat`', [dictatingChat({ quality: 'accurate' })]],
  ['`voiceInput.maxDurationSeconds` on an `ai-chat`', [dictatingChat({ maxDurationSeconds: 120 })]],
  // 0.52 → 0.53: how many events a day shows is the engine's to decide (ADR-039 D1d).
  [
    '`maxEventsPerDay` on an `event-calendar`',
    [componentKey(EVENT_CALENDAR, { maxEventsPerDay: 3 })],
  ],
]

/** An auto-saving grid, with `extra` merged into its `autoSave`. */
function autoSaved(extra: Json): Probe {
  const grid = (autoSave: Json): Json => ({
    ...TABLE,
    columns: [{ field: 'title', editable: true }],
    autoSave: { saveMode: 'auto', ...autoSave },
  })
  return { valid: grid({}), refused: grid(extra) }
}

/** A chat with push-to-talk dictation, with `extra` merged into its `voiceInput`. */
function dictatingChat(extra: Json): Probe {
  const chat = (voiceInput: Json): Json => ({
    type: 'ai-chat',
    voiceInput: { mode: 'draft', ...voiceInput },
  })
  return { valid: chat({}), refused: chat(extra) }
}
