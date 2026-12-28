/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lazy } from 'react'
// The two design-system preview islands stay STATIC on purpose, against the
// rule the rest of this file now follows. Both render `null` — they enhance
// server-rendered markup rather than owning it — so they add chunk graph but
// almost no bytes, and the frame must be sized before a reader meets it or a
// 40rem box is visibly seen collapsing. See their entries below for the full
// reasoning.
import DesignSystemRailIsland from './admin/design-system-rail-island'
import { CalendarIslandLazy, GalleryIslandLazy, KanbanIslandLazy } from './view-type-islands'

/**
 * A module loader for one island — the shape `React.lazy` consumes, so the same
 * loader serves both the priority-preload path and the Suspense path without
 * declaring the `import()` twice. One `import()` expression per island is what
 * keeps Bun emitting one chunk per island.
 */
export type IslandLoader = () => Promise<{
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Island props vary by type
  readonly default: React.ComponentType<any>
}>

/*
 * ---------------------------------------------------------------------------
 * WHY ALMOST EVERY ISLAND BELOW IS BEHIND `import()` — AND WHY TWO ARE NOT
 * ---------------------------------------------------------------------------
 *
 * There is exactly ONE island entry module for the whole app, and a browser
 * fetches an ES module's entire STATIC import closure before evaluating a line
 * of it. So `import X from './x-island'` here was never "eager for pages that
 * mount X" — it was eager for EVERY page that mounts ANY island.
 *
 * Measured by `[internal ref]` against the real
 * `buildRuntimeAssets`, by how many islands the entry imports statically:
 *
 *     14 static                           49 chunks   784.0 KB
 *      2 static                           17 chunks   566.0 KB
 *      0 static (this shape)               6 chunks   233.1 KB
 *
 * A page mounting one `tabs` and a page mounting one `accordion` fetched the
 * byte-identical set, because the set never depended on the page. It still does
 * not — the point of this change is that the fixed set is now much smaller, not
 * that it became page-specific.
 *
 * The trap that had kept this in place: removing any ONE of the 14 static
 * imports saved nothing. Measured per island, the saving ranged from -603 to
 * +5,865 bytes — noise — because those 14 share Base UI, react-hook-form
 * and floating-ui, so whichever ones remain hold the whole library set in the
 * closure anyway. Nothing improves until a whole cluster moves at once, which is
 * why this was taken in one step rather than island by island.
 *
 * WHAT REPLACES "EAGER" FOR THE URGENT ISLANDS
 * --------------------------------------------
 * Several islands genuinely must be MOUNTED before the first interaction: until
 * React takes over, the SSR skeleton owns the events, so a form that submits
 * natively, a file input that swallows `setInputFiles`, or a tab strip with no
 * `tablist` role are real regressions — each recorded on its `ISLANDS` line.
 *
 * A static import is one way to guarantee that, and an expensive one. What most
 * of those islands need is *"resolved before `mountIslandsWithin` runs"*, not
 * *"in the entry's static closure"*. {@link PRIORITY_ISLAND_LOADERS} names
 * them; `preloadIslandsWithin` (island-client.tsx) awaits the loaders for the
 * marker types PRESENT IN THE DOM, and the mount pass then commits them
 * synchronously through `flushSync` exactly as before.
 *
 * WHY `crud-form` AND `auth-form` NEED MORE THAN THE RUNTIME PRELOAD
 * -----------------------------------------------------------------
 * The runtime pass buys "resolved before the mount pass", NOT "resolved before
 * the `load` event". Measured: a deferred module script's top-level `await` does
 * not hold back `load`, so a marker whose chunk is fetched during that await
 * mounts shortly AFTER `load` — and `page.goto()` resolves on `load`.
 *
 * For most islands that is harmless: Playwright's actionability polling and a
 * one-chunk fetch overlap. For the crud-form it is not, and the failure is
 * silent rather than loud. The crud-form's chunk pulls a SUB-GRAPH
 * (react-hook-form, the field renderers), so its load is several round
 * trips rather than one, and it loses the race CONSISTENTLY rather than
 * occasionally: `setInputFiles` lands on the SSR `<input type="file">`, React
 * re-renders the field, the file is gone, the island's size/type validation
 * never runs, and the form renders perfectly while doing the wrong thing.
 *
 * Measured by mutation — the links emitted, then suppressed, on an
 * otherwise identical tree: 17/17 with them, **7/17 with them removed**. The ten
 * failures are in `[internal ref]`.
 *
 * What closes it is an SSR-emitted `<link rel="modulepreload">` in `<head>` for
 * the island types the page renders, so the chunk fetch starts at HTML-PARSE
 * time beside the entry instead of behind it. Every island type's own chunk gets
 * one now ([internal ref] D1), traced from this object by the registry scan in
 * `@/infrastructure/assets/island-reach`: each key must stay a property whose
 * value is a `lazy` over an `import("./…")` or over a loader bound to one, or
 * the scan finds no chunk for it and the page declares none (the islands still
 * mount, later). See `@/infrastructure/assets/island-preload-manifest`.
 *
 * ONE HAZARD THAT COSTS A WHOLE SURFACE
 * -------------------------------------
 * `island-client.tsx` bootstraps with a TOP-LEVEL `await`. A module reached
 * from a PRIORITY loader must therefore never STATICALLY import
 * `@/presentation/islands/island-client`: that closes an ES-module cycle across
 * a pending top-level await, which deadlocks. It throws nothing and logs
 * nothing — the surface simply renders with no island mounted, reading as
 * "the sidebar is missing" rather than as an import problem. It cost 10 of the
 * 10 `[internal ref]` specs until the SPA swap
 * module (`navigation/spa-nav-swap.ts`) became a dynamic `import()`, which is
 * also why `tabs-island.tsx` reaches the mounter that way.
 *
 * To add a new island type:
 * 1. Create the component in src/presentation/islands/
 * 2. Declare a loader below and add an `ISLANDS` entry (`lazy(loadX)`)
 * 3. Add it to PRIORITY_ISLAND_LOADERS *only* if it must own its events before
 *    the first interaction — and name that interaction in a comment. If its
 *    module needs the mounter, reach it with `import()`, never a static import.
 * 4. Add the SSR placeholder in island-components.tsx
 */

const loadAdminAgentConversations = () => import('./admin/agents/admin-agent-conversations-island')
const loadAdminReportLink = () => import('./admin/admin-report-link-island')
const loadAiChat = () => import('./ai-chat-island')
const loadCommand = () => import('./command/command-island')
const loadAuthForm = () => import('./auth-form/auth-form-island')
const loadCrudForm = () => import('./crud-form-island/crud-form-island')
const loadDatePicker = () => import('./date-picker/date-picker-island')
const loadSpaNav = () => import('./navigation/spa-nav-island')
const loadTabs = () => import('./disclosure/tabs-island')
const loadFileUpload = () => import('./file-upload/file-upload-island')
const loadNumberInput = () => import('./form-controls/number-input-island')
const loadTimePicker = () => import('./form-controls/time-picker-island')
const loadInputOtp = () => import('./form-controls/input-otp-island')
const loadResizable = () => import('./resizable/resizable-island')
const loadStepper = () => import('./disclosure/stepper-island')
const loadSignaturePad = () => import('./form-controls/signature-pad-island')
const loadSignaturePadFlow = () => import('./form-controls/signature-pad-flow-island')
const loadSignaturePadForm = () => import('./form-controls/signature-pad-form-island')
const loadSidebarGroups = () => import('./navigation/sidebar-groups-island')
const loadSidebarBadge = () => import('./navigation/sidebar-badge-island')
const loadSidebarDisclosure = () => import('./navigation/sidebar-disclosure-island')
const loadSidebarDrawer = () => import('./navigation/sidebar-drawer-island')
const loadRecordPicker = () => import('./parts/record-picker/record-picker-island')
const loadRecordDrawer = () => import('./overlays/record-drawer-island')
const loadPageRecordSystem = () => import('./page-record-system-island')
// One loader for each module two keys mount, so the entry spells its import once.
const loadDialog = () => import('./overlays/dialog-island')
const loadSelect = () => import('./select/select-island')

/**
 * Islands that must be RESOLVED before the mount pass, keyed exactly as in
 * {@link ISLANDS}.
 *
 * `preloadIslandsWithin` awaits only the entries whose `data-island` marker is
 * actually in the subtree being mounted, so a page pays for the urgency of the
 * islands it declares and for nothing else.
 *
 * Membership is a claim about EVENT OWNERSHIP, not about importance: an island
 * belongs here when the SSR skeleton would otherwise handle the user's — or the
 * spec's — first gesture. Every entry below keeps the guarantee a static
 * import would give; the reason is on its `ISLANDS` line.
 */
export const PRIORITY_ISLAND_LOADERS: Readonly<Record<string, IslandLoader>> = {
  resizable: loadResizable,
  // The first gesture on a stepper is Continue, and the SSR button carries no
  // handler — a stepper mounting one Suspense boundary later swallows it.
  stepper: loadStepper,
  // The first gesture on a pad is the stroke in its well, which does not exist
  // until the island has mounted.
  'signature-pad': loadSignaturePad,
  // The same pad on a flow's signing page, for the same reason.
  'signature-pad-flow': loadSignaturePadFlow,
  // And the well of a form's signature field.
  'signature-pad-form': loadSignaturePadForm,
  'page-record-system': loadPageRecordSystem,
  'ai-chat': loadAiChat,
  tabs: loadTabs,
  // The FIRST gesture on a sidebar disclosure is the click that opens it, and
  // the SSR button it lands on carries no handler — so a toggle that mounts one
  // Suspense boundary later silently swallows it. Same reason as `tabs`, whose
  // panel switch is the same control in a different shape.
  'sidebar-disclosure': loadSidebarDisclosure,
  // The FIRST gesture on a folded navigation is the press on its menu button,
  // which the server renders disabled until the island can open the drawer — so
  // a drawer that mounts one Suspense boundary later holds the reader on a
  // button that does not respond yet.
  'sidebar-drawer': loadSidebarDrawer,
  'record-drawer': loadRecordDrawer,
  'admin-spa-nav': loadSpaNav,
  command: loadCommand,
  'admin-agent-conversations': loadAdminAgentConversations,
  'file-upload': loadFileUpload,
  'number-input': loadNumberInput,
  // The first gesture is the click on the server's time field, whose list this island opens.
  'time-picker': loadTimePicker,
  // A code is typed the moment the page shows; the boxes must follow it.
  'input-otp': loadInputOtp,
  'date-picker': loadDatePicker,
  // The FIRST gesture on a picker is the click that opens its suggestions, and
  // the SSR skeleton it lands on is an inert, disabled box carrying no handler
  // — so a picker that mounts one Suspense boundary later swallows that click
  // and reads as a search box that finds nothing.
  'record-picker': loadRecordPicker,
  'auth-form': loadAuthForm,
  'crud-form': loadCrudForm,
}

/**
 * Island component registry — maps island type names to React components.
 *
 * Every value is a `React.lazy`, which is the mount-time FALLBACK: for a type in
 * {@link PRIORITY_ISLAND_LOADERS} whose loader `preloadIslandsWithin` has
 * already awaited, the mounter uses the resolved component and never reaches
 * this map's Suspense path. The `lazy` wrapper still matters for those types —
 * it is what a LATER scan falls back to (a tabs panel committing its markers, an
 * admin SPA content swap), so a marker discovered after the preload pass mounts
 * rather than being dropped.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Island props vary by type
export const ISLANDS: Record<string, React.ComponentType<any>> = {
  // The registry key follows the component TYPE (`table`), while the island's
  // own directory keeps its `data-table` name — the payload ceilings are
  // file-keyed, so renaming the directory would silently reset every one of
  // them. `check-island-drift.ts` asserts `ISLAND_COMPONENT_TYPES ⊆ ISLANDS`,
  // which is what forces the key and not the path.
  table: lazy(() => import('./data-table/island/data-table-island')),
  // A button whose action is `openImport`: the button and the CSV import
  // dialog it opens. Keyed by the action, not by a component type — the gate is
  // `opensImport` in `page-island-detection.ts`.
  'open-import': lazy(() => import('./data-table/import-csv-dialog/open-import-island')),
  // A button whose action is `openEmailExport`: the button and the dialog that
  // emails the table (or a view of it) as a file. Keyed by the action too.
  'open-email-export': lazy(
    () => import('./data-table/email-export-dialog/open-email-export-island')
  ),
  // `resizable` — two panels and a handle through react-resizable-panels. It
  // takes over the SSR-rendered static split by MOVING each pane's nodes into
  // its panel, so the nested islands inside each pane survive the takeover.
  // PRIORITY (same timing constraint as file-upload / number-input): the drag
  // must be live before the user (or the spec) drags the handle, so it cannot
  // wait for a Suspense fallback to resolve.
  resizable: lazy(loadResizable),
  // `stepper` — renders nothing; moves between the server-rendered step bodies.
  stepper: lazy(loadStepper),
  'signature-pad': lazy(loadSignaturePad),
  // A `signature-pad` on a flow's signing page: keyed apart so the inline pad pays nothing for it.
  'signature-pad-flow': lazy(loadSignaturePadFlow),
  // A signature field of a form: the well alone, its mark handed to the form's submit.
  'signature-pad-form': lazy(loadSignaturePadForm),
  // `tree` — reads its rows from the records API and nests them; lazy (eco R2).
  tree: lazy(() => import('./tree/tree-island')),
  // `map` — a dependency-free pin layer over the operator's tiles or a grid.
  map: lazy(() => import('./map/map-island')),
  // `spreadsheet` — a record's sheet field, virtualised by @tanstack/react-virtual,
  // which nothing else imports. The server draws its first sheet as a table under
  // the host, so it mounts on the Suspense path.
  spreadsheet: lazy(() => import('./sheet/sheet-island')),
  // The three record-view islands are bound in `view-type-islands.ts`, which
  // keeps each on its own lazy chunk (and all three off the universal island
  // payload).
  kanban: KanbanIslandLazy,
  'event-calendar': CalendarIslandLazy,
  gallery: GalleryIslandLazy,
  carousel: GalleryIslandLazy,
  chart: lazy(() => import('./chart/chart-island')),
  // `graph` — the Map lens' drawing. Lazy (eco R2), and unusually CHEAP for a
  // drawing: it fetches nothing (the render path already read the endpoint with
  // the caller's credentials and handed the projection across as props) and it
  // takes no charting library — the layout is arithmetic and the only third-
  // party code in its closure is one bezier path generator.
  graph: lazy(() => import('./graph/graph-island')),
  kpi: lazy(() => import('./kpi/kpi-island')),
  // Registry key `timeline`, island FILE still `timeline/timeline-island.tsx`.
  // The key follows the component type (which absorbed `data-timeline`) so the
  // gate needs no spelling translation; file names are load-bearing for the
  // payload ceilings and never move.
  timeline: lazy(() => import('./timeline/timeline-island')),
  // `list` (CAP-1) — a list with `listDisplay.itemTemplate` + a `dataSource`
  // (DB table OR system read endpoint) renders its items CLIENT-side via this
  // island. The search-mode list keeps the separate `search-list` island below.
  list: lazy(() => import('./list/list-island')),
  // `sidebar-groups` — the FETCHED half of a `sidebar` group: one entry per row
  // of a rows envelope. The group heading and its authored entries are
  // server-rendered and sit above this host, so navigation works without
  // JavaScript and this island carries only a fetch and a list. Lazy (eco R2).
  'sidebar-groups': lazy(loadSidebarGroups),
  // `sidebar-badge` — the live count beside an authored sidebar entry. The
  // other branch of `badge` is a literal, which the server renders and this
  // island never sees; a COUNT is stale the moment a config states it, so it is
  // read from an endpoint. Its own island rather than a mode of `sidebar-groups`
  // because it mounts INSIDE a server-rendered entry rather than replacing a
  // group's fetched half. Lazy (eco R2) — a fetch and a number.
  'sidebar-badge': lazy(loadSidebarBadge),
  // `sidebar-disclosure` — the toggle and the child list of an EXPANDABLE entry.
  // The entry's own link stays server-rendered beside this host, icon and badge
  // island included, so the destination never waits on a chunk; the island owns
  // only what cannot work without JavaScript. Its host carries
  // `display: contents`, so the button and list land in the row's grid as
  // though no wrapper existed. Lazy (eco R2).
  'sidebar-disclosure': lazy(loadSidebarDisclosure),
  // `sidebar-drawer` — the menu button and modal drawer of a navigation folded
  // below a breakpoint (`sidebar.drawer`, and the docs layout's navigation below
  // `lg`). Renders nothing: it lifts the server-rendered navigation into a
  // native `<dialog>` and back, so its entries, icons and nested islands stay
  // the server's. Lazy (eco R2) — a handful of listeners.
  'sidebar-drawer': lazy(loadSidebarDrawer),
  // `record-field-system` (CAP-2) — a `record-field` with its OWN
  // `dataSource.system` SELF-binds to a system DETAIL endpoint: it fetches ONE
  // record (the route id injected into the `:param` slot) and renders `props.field`
  // CLIENT-side. A record-field WITHOUT a dataSource keeps inheriting from its
  // container server-side (the SSR path), so this island only mounts for the
  // self-binding system variant. Lazy-loaded (eco R2) — tiny fetch-and-render.
  'record-field-system': lazy(() => import('./record-field-system-island')),
  // `record-field-button` — a `record-field` naming a `button` field on a record
  // page: the grid's button, mounted only where the server found it admitted.
  'record-field-button': lazy(() => import('./record-field-button-island')),
  // `page-record-system` (CAP-2) — a PAGE whose page-level `dataSource.system`
  // binds it to ONE record from a system DETAIL endpoint. A pure side-effect
  // enhancer: it fetches the detail record and distributes `$record.*` into the
  // SSR page text nodes in place (renders nothing). PRIORITY so the fetch fires
  // on the mount pass rather than a Suspense boundary later.
  'page-record-system': lazy(loadPageRecordSystem),
  // `api-key-manager` — the whole `/_admin/api-keys` surface: the operator's own
  // keys, the mint affordance, the show-once reveal (F1) and the revoke gate.
  // Lazy (eco R2): only one console surface ever mounts it.
  'api-key-manager': lazy(() => import('./api-keys/api-key-manager-island')),
  'search-list': lazy(() => import('./search/search-list-island')),

  // The four kit-addition islands. One `import()` each, which is what keeps Bun
  // emitting one chunk per island — and what lets the payload budget hold each
  // to its own ceiling rather than to a shared one calibrated on the largest.
  //
  // The two editors are deliberately SMALL: each owns its value and defers to
  // the existing field editor's chunk, so the ~848 KB of Tiptap and the ~428 KB
  // of CodeMirror stay on the far side of a second split point and are paid
  // only by a page that actually mounts one.
  'rich-text-editor': lazy(() => import('./form-controls/rich-text-editor-island')),
  'code-editor': lazy(() => import('./form-controls/code-editor-island')),
  'date-range-picker': lazy(() => import('./date-range-picker/date-range-picker-island')),
  'filter-bar': lazy(() => import('./filter-bar/filter-bar-island')),
  // PRIORITY like the rest, and the two island types whose SSR-emitted
  // `<link rel="modulepreload">` is a correctness fix, not only a speed-up: the
  // runtime preload alone loses their race against `load` (the header block has
  // the mutation measurement). The page declares them from its config as well as
  // from its markup (`island-preload-head.ts`), which is what makes them safe to
  // be lazy at all.
  'auth-form': lazy(loadAuthForm),
  'crud-form': lazy(loadCrudForm),
  // PRIORITY so the island mounts on the mount pass, taking over the input row
  // before the user can type into the SSR skeleton.
  'ai-chat': lazy(loadAiChat),

  // Base UI islands (lazy-loaded, code-split per component)
  // Phase 0
  dialog: lazy(loadDialog),
  'alert-dialog': lazy(loadDialog),
  // Phase 1 — Form Controls & Core
  select: lazy(loadSelect),
  combobox: lazy(loadSelect),
  // `mountIslandsWithin` (island-client.tsx) is the ONLY mount path and it keys
  // strictly off this object, so a key nothing emits is dead weight, not an
  // alias. Enforced by `[internal ref]`.
  accordion: lazy(() => import('./disclosure/accordion-island')),
  // `collapsible` under `hydrate: true` — an enhancement that renders nothing
  // and wires the server-drawn trigger. Lazy (eco R2): one listener.
  collapsible: lazy(() => import('./disclosure/collapsible-island')),
  // `message-scroller` — an enhancement that renders nothing: it places the
  // server-drawn frame's scroll and follows new turns. Lazy (eco R2).
  'message-scroller': lazy(() => import('./message-scroller-island')),
  // `questionnaire` — every screen is drawn here, where the answers are held
  // until the one submission. Lazy (eco R2).
  questionnaire: lazy(() => import('./questionnaire-island')),
  // `calendar` — the day grid drawn inline, through the shared react-day-picker
  // wrapper the date pickers mount in their popups. Lazy (eco R2).
  calendar: lazy(() => import('./form-controls/day-calendar-island')),
  // `tabs` — PRIORITY. The per-domain admin dashboards (tables / pages /
  // automations) make the 4-tab frame their PRIMARY content and the specs
  // interact with the tablist immediately after `page.goto` (assert the active
  // tab, click a tab). Left on the Suspense path, the SSR tab skeleton (no
  // `tablist` role) survives past the first assertion under worker contention,
  // so the tabs island must be resolved before the mount pass — same "wire
  // before first interaction" rationale as record-drawer / crud-form /
  // resizable.
  tabs: lazy(loadTabs),
  checkbox: lazy(() => import('./form-controls/checkbox-island')),
  'radio-group': lazy(() => import('./form-controls/radio-island')),
  switch: lazy(() => import('./form-controls/switch-island')),
  // `form-field` — a choice or a date field of a server-rendered form (a hosted
  // form, or a form a page or a dialog embeds), drawn as the Select or the date
  // picker over the skeleton the server wrote. Lazy: the skeleton holds the
  // value and refuses a click until it mounts.
  'form-field': lazy(() => import('./form-controls/form-field-island')),
  // `booking-picker` — an appointment question's month grid and times. Lazy (eco R2).
  'booking-picker': lazy(() => import('./form-controls/booking-picker-island')),
  // Phase 2 — Overlays & Feedback
  tooltip: lazy(() => import('./overlays/tooltip-island')),
  popover: lazy(() => import('./overlays/popover-island')),
  'hover-card': lazy(() => import('./overlays/hover-card-island')),
  sheet: lazy(() => import('./overlays/drawer-island')),
  // `drawer` — the panel rising from the bottom edge, on Base UI's Drawer.
  drawer: lazy(() => import('./overlays/bottom-drawer-island')),
  // `record-drawer` — record-detail/edit drawer specialization. PRIORITY so its
  // `sovrium:open-drawer` listener is wired before a data-table row click can
  // fire (the dispatch arrives synchronously on click); a Suspense fallback
  // would miss the first event.
  'record-drawer': lazy(loadRecordDrawer),
  'dropdown-menu': lazy(() => import('./overlays/menu-island')),
  'context-menu': lazy(() => import('./overlays/context-menu-island')),
  // `record-picker` — the UNBOUND picker. Lazy: it costs a search
  // hook and a listbox, and a page that declares none should pay for neither.
  'record-picker': lazy(loadRecordPicker),
  slider: lazy(() => import('./form-controls/slider-island')),
  toggle: lazy(() => import('./form-controls/toggle-island')),
  'toggle-group': lazy(() => import('./form-controls/toggle-group-island')),
  // Phase 3 — Navigation & Advanced
  menubar: lazy(() => import('./overlays/menubar-island')),
  'navigation-menu': lazy(() => import('./overlays/nav-menu-island')),
  'notification-bell': lazy(() => import('./navigation/notification-bell-island')),
  // The blocks of a customer organisation, one key for them all.
  organization: lazy(() => import('./organization/organization-island')),
  'scroll-area': lazy(() => import('./overlays/scroll-area-island')),
  // Page-level presence awareness. Mounted by `DynamicPage` on every
  // page configured with `presence: true` (not a schema-authored component).
  'presence-indicator': lazy(() => import('./presence-indicator-island')),
  // `admin-spa-nav` — the operator console's content-only (SPA) navigation.
  // Renders nothing; intercepts left-clicks on
  // `/_admin/*` links and swaps ONLY the `#admin-surface-content` region via a
  // content-only partial fetch (keeping the persistent sidebar + ⌘K palette
  // mounted), routes ⌘K palette selections through the same swap path, handles
  // back/forward via popstate, and falls back to a full nav on a non-OK partial.
  // PRIORITY so the global click interceptor is live before the first nav
  // click. Mounted via a `data-island` marker in the shell chrome (outside the
  // swap region so its listeners survive content swaps).
  'admin-spa-nav': lazy(loadSpaNav),
  // `command` — the ⌘K palette, through cmdk. In SEARCH mode its binding
  // arrives as props: `endpoint` (queried per keystroke with `?q=`),
  // `placeholder`, and `kindLabels` for the group headings. With no `endpoint`
  // it is the BUILT-IN palette, read from the page's
  // `[data-command-palette-config]` block, whose host is deferred until the
  // first open (see `COMMAND_PALETTE_CAPTURE_SCRIPT`). `⌘K` / `Ctrl+K` (and a
  // `data-command-palette-trigger` click) open the dialog. PRIORITY so the
  // open-intent listener is wired before the first keypress.
  command: lazy(loadCommand),
  // `admin-agent-conversations` — the operator console's agent conversations
  // surface. The ChatGPT-style read-only conversation
  // viewer: a conversation list (`GET /api/admin/agents/:name/conversations`) +
  // the selected conversation's message thread (`.../conversations/:id`).
  // PRIORITY: the viewer is the surface's primary content, so the specs read it
  // straight after `page.goto`. Mounted via a `data-island` marker on a generic
  // container.
  'admin-agent-conversations': lazy(loadAdminAgentConversations),
  // `admin-report-link` — "Report on GitHub" on a run page the engine closed
  // as a defect, and the two reports of the Report a problem page: asks a
  // report read and links what it answers. Lazy and not PRIORITY: it owns no first gesture, and the run page
  // reads in full without it. Mounted via a `data-island` marker.
  'admin-report-link': lazy(loadAdminReportLink),
  // The two halves of the design-system preview channel.
  // Both are pure enhancers rendering `null`, in the enhancer mould: the
  // console-side one drives the SSR-rendered iframe rather than rendering it,
  // because an island that owned the `<iframe>` would re-create it on hydration
  // and load the whole preview a second time. EAGER, unlike the two lazy
  // design-system islands above: the frame must be sized before the reader
  // meets it, and a lazily-resolved chunk would leave a 40rem box on screen
  // long enough to be seen collapsing. Both render nothing, so the eager cost
  // is eco-negligible.
  'design-system-rail': DesignSystemRailIsland,
  // File-upload (dropzone variant) — wires client-side size/count validation
  // on top of the SSR placeholder rendered by `renderFileUpload`. PRIORITY so
  // the React handler takes over BEFORE the test (or user) calls
  // `setInputFiles` on the SSR placeholder's <input>; on the Suspense path the
  // SSR input handles the change event and the validation island never sees
  // the file. Only mounted when the schema sets `dropZone: true` (see
  // interactive-components.ts).
  'file-upload': lazy(loadFileUpload),
  // Number-input — adds explicit `+` / `-` stepper buttons and on-blur
  // min/max value clamping on top of the native `<input type="number">`
  // (which gives us `role="spinbutton"` + ArrowUp/ArrowDown for free).
  // PRIORITY for the same reason as file-upload: the test (or user) typically
  // interacts immediately after `page.goto(...)`.
  'number-input': lazy(loadNumberInput),
  // Time-picker: the list of allowed times under the server's native time field.
  'time-picker': lazy(loadTimePicker),
  'input-otp': lazy(loadInputOtp),
  // Date-picker — composes a popover trigger with a react-day-picker
  // calendar grid. Supports `single` / `range` selection modes and
  // `minDate` / `maxDate` constraints. PRIORITY so the trigger button takes
  // over before the test interacts.
  'date-picker': lazy(loadDatePicker),
  // Page-search — wires the build-time TF-IDF index (under
  // `/sovrium-search/index.json`) to a live results panel. Lazy-loaded so
  // the chunk is only fetched on pages that actually carry a `pageSearch`
  // component.
  // Registry key `search-input`, island FILE still `page-search-island.tsx`.
  // The key follows the component type (which absorbed `pageSearch` and
  // `searchInput`) so the gate needs no spelling translation; the file name is
  // load-bearing for the payload ceilings and never moves.
  'search-input': lazy(() => import('./search/page-search-island')),
  // Comment thread + count (PG-01 / PG-02). The comment-count island
  // fetches the total from the existing comments-API pagination metadata;
  // the comment-thread island hydrates the section with the paged list,
  // authenticated form, edit/delete affordances, sort dropdown, and
  // load-more / numbered pagination. Both lazy-imported — no eager-timing
  // constraint (the SSR skeleton's `<p data-comments-empty-state>` /
  // SSR-rendered count label is the user-visible fallback until hydration).
  comments: lazy(() => import('./comments/comment-thread-island')),
  'comment-count': lazy(() => import('./comments/comment-count-island')),
  // The reply summary under a conversation turn: opens the record's thread in
  // a sheet. Lazy — the server draws the same summary button until it mounts.
  'reply-thread': lazy(() => import('./comments/comment-reply-sheet-island')),
  // The player of an `audio` or `video` with `controls`. Not a priority island: until it
  // mounts, the element keeps the browser's own controls, which the server drew.
  'media-player': lazy(() => import('./media-player/media-player-island')),
}

/**
 * The `rich-text` inline cell editor for the data-table grid.
 *
 * This module owns most of the island tree's dynamic imports, but not all of
 * them: the crud-form's own deferred `code` and `rich-text` fields declare
 * theirs next to their consumers, because a loader here would have to be
 * imported BACK by the crud-form island, which this file loads. Every dynamic
 * edge that is not reached through another island's own module belongs here;
 * the crud-form's two cannot.
 *
 * Tiptap is the largest single dependency any island pulls, so declaring this
 * edge is what lets a grid whose columns are all text/number/date skip an
 * editor it never opens (ecoconception R2). The chunk is fetched on the first
 * double-click into a `rich-text` cell — and, since the crud-form's rich-text
 * field now resolves the same underlying module, a page with both a grid and a
 * form downloads it once.
 *
 * Two deliberate departures from its siblings above:
 *
 * 1. It is NOT an entry in {@link ISLANDS}. That record is the `data-island`
 *    MARKER map — `mountIslandsWithin` builds those components' props by
 *    `JSON.parse`ing a `data-island-props` attribute. A cell editor's props are
 *    callbacks (`commit`, `cancel`, `tabNext`), which JSON cannot carry, so a
 *    marker entry would advertise a mount contract that throws the moment
 *    anyone used it. The grid imports this loader directly.
 *
 * 2. It is a plain loader, not `React.lazy` — Tiptap cannot survive Suspense.
 *    The mechanism, and why moving a `<Suspense>` boundary closer to the editor
 *    does not help, is documented once on `useDeferredComponent`
 *    (`components/deferred-component.ts`), which every deferred editor uses.
 */
export const loadRichTextCellEditor = () =>
  import('./data-table/editors/rich-text-editor').then((m) => m.default)

/**
 * The grid's `code` cell editor, on the same terms as the rich-text one above:
 * not an {@link ISLANDS} entry (its props are callbacks, which a
 * `data-island-props` attribute cannot carry), and fetched on the first
 * double-click into a `code` cell.
 *
 * CodeMirror plus its eight grammars is the second-largest payload any island
 * pulls, so declaring this edge is what lets a grid with no `code` column skip
 * it entirely (ecoconception R2). The crud-form's `code` field and the JSON and
 * YAML config editors resolve the same underlying module, so a page carrying a
 * grid and a form downloads it once.
 */
export const loadCodeCellEditor = () =>
  import('./data-table/editors/code-editor').then((m) => m.default)

// SSR's "which component types need a hydration script" set lives in
// `src/presentation/utils/island-component-types.ts` (a smaller subset
// of ISLANDS — not every registry entry triggers bundle building, only
// the ones that gate `<script src="islands.js">` emission). Don't add
// a parallel set here; the consolidated source of truth is upstream.
