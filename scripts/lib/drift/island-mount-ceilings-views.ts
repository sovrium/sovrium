/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One part of the per-island mount-cost ceilings: the data views: chart, board, gallery, timeline, figure, list, calendars, map, tree and graph.
 *
 * Data only. The contract every row follows (the formula, why the values are
 * arrays, how a row is raised or lowered, the trailing reading) is the header of
 * `island-mount-ceilings.ts`, which merges the parts into `ISLAND_MOUNT_CEILINGS`
 * and refuses a key two parts both declare. A new island goes in the part its
 * surface belongs to.
 */
export const VIEW_ISLAND_CEILINGS: Readonly<Record<string, readonly number[]>> = {
  // FullCalendar; its stylesheet rides the chunk.
  'calendar-island': [425_000], // 411,087
  // Draws through shadcn's `chart` anatomy over recharts (ADR-045 D3,
  // `islands/parts/chart-primitives.tsx`), and recharts brings its redux toolkit, immer and
  // victory-vendor d3 with it. Its mount reaches both ComposedChart (bar, line, area,
  // multi-series) and PieChart (pie, donut), so most of the library is in this closure by design
  // rather than by a stray import. Lazy-only.
  'chart-island': [737_000], // 674,298
  // The board. A card's footer formats through the grid's `formatCellValue` rather than a
  // lighter copy, which would be a second home for the relative-time arithmetic; card navigation
  // goes through the shared `runtime/card-click.ts` chunk (kanban, gallery and calendar import
  // it), which runs a record-derived URL through `toSafeRedirectPath` before navigating. A card
  // template the browser fills prints each formatted field exactly as the server prints it:
  // formatting on one side only would make the same `$record.<field>` read differently before
  // and after hydration. It also measures itself as each drag starts, to scroll sideways only
  // under a card held near a side edge (`kanban/use-side-scroll.ts`).
  'kanban-island': [139_933], // 139,677
  // The cheapest DRAWING in the table. Three reasons, all structural: it FETCHES NOTHING (the
  // render path read the endpoint with the caller's credentials and handed the projection across
  // as props, so no TanStack Query is in its closure), it takes NO charting library (the layered
  // geometry is arithmetic, and its edge path is a four-line local generator rather than a d3
  // link helper), and its accessible twin is server-rendered OUTSIDE the island root, so none of
  // that table's markup or logic crosses.
  //
  // Ceiling below this table's formula. Worth watching in ONE direction: the cheapest way to
  // lose this number is importing recharts or a d3 package for a convenience the arithmetic
  // already covers.
  'graph-island': [19_000], // 15,613
  // The card, grid, image, overlay and pager share `utils/recipes/gallery-default-classes.ts`
  // with the SSR twin; a navigating card is a real link and an attachment cover reads its file
  // URL, both through the canonical `toSafeAssetUrl` scheme check; card navigation goes through
  // the shared `runtime/card-click.ts` chunk, whose redirect check is never copied per island.
  'gallery-island': [62_561], // 62,295
  // A card's button or `visibility.record` child; its condition matcher takes no Effect Schema.
  'gallery-card-control': [27_000], // 20,006
  // A list's or gallery's view groups.
  'grouped-records': [10_000], // 1,305
  // The Gantt extras (critical path, summary rows, milestones and their words) a timeline
  // declaring one loads; one chunk, importing no value the island imports.
  'timeline-gantt': [14_000], // 6,389
  // The timeline: drag-to-resize on the bars (the handles, the whole-day snap and the optimistic
  // records-API update), dependency connectors and the critical-path outline.
  'timeline-island': [51_324], // 50,816
  // The card, label, icon, value, trend and sparkline live in
  // `utils/recipes/kpi-default-classes.ts`, which the SSR skeleton reads too so the card does
  // not re-draw on mount.
  'kpi-island': [54_355], // 54,164
  // shadcn's Calendar (ADR-045): the date pickers' day-picker wrapper with no popover; the
  // booking picker adds times and a zone select, and is held under the formula on purpose.
  'day-calendar-island': [88_000], // 76,652
  'booking-picker-island': [92_500], // 89,247
  // The list. Its items format through the grid's `formatCellValue` and cell renderers, and it
  // shares one "Load more" control (`islands/parts/load-more-button.tsx`) with the gallery and
  // the table grid. An item opens its record the way a grid row does (`onRowClick`, DEC-189),
  // through `toSafeRedirectPath`, which the `no-unguarded-navigation` lint requires. Its click
  // runner stays in this chunk: behind an `import()` it would add a dependency entry to the
  // EAGER closure, which every visitor pays, and a chunk fetch between a click and the drawer.
  'list-island': [70_838], // 70,803
  // The QR encoder (`domain/models/app/links/qr-code-service.ts` with its SVG writer and its
  // version tables), `import()`ed by a board or gallery CARD that holds a `qr-code` child
  // (DEC-185). The encoder's body is ONE shared chunk: the record drawer reaches the same chunk
  // statically through `islands/runtime/qr-template.ts`, so a page with a board and a drawer
  // downloads it once.
  //
  // Held tight rather than at the formula: three first-party modules with no dependency, where
  // the thing to catch is a library or a recipe arriving behind the encoder, which the 8 KB arm
  // would absorb in silence. Its own cost is not all here: every lazy root adds an entry to
  // `island-entry.js`'s dependency table.
  'qr-code-service': [8500], // 7,817
  // The player an `audio` or `video` with `controls` draws, a lazy island mounted only where
  // such a component is placed.
  'media-player-island': [5430], // 5,166
  // Map and tree: a records query plus first-party drawing, no mapping or tree library. Held
  // under the formula, so a geo library or a virtualiser fails (`sidebar-disclosure-island`
  // precedent).
  'map-island': [42_388], // 41,696
  'tree-island': [36_125], // 36,079
}
