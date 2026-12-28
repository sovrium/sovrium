/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The hand tables of the CSS attribution walk (`./css-attribution.ts`): the
 * facts about the tree that no reader can derive from it — where every walk
 * stops, which `ISLANDS` keys each component type mounts, which islands every
 * page or only the console mounts, which resolvers gate one type's subtree,
 * and which paths belong to the operator console.
 */

// =============================================================================
// Hand tables — the three facts the tree does not state
// =============================================================================

/**
 * The files every walk stops at: each one reaches (nearly) everything, so
 * traversing it would attribute the whole tree to whichever type got there
 * first. Their own literals are CORE.
 */
export const STOP_SET: readonly string[] = [
  'src/presentation/render/registry/component-registry.ts',
  'src/presentation/render/registry/component-type-dispatcher.tsx',
  'src/presentation/islands/island-registry.ts',
  'src/presentation/islands/island-client.tsx',
  'src/presentation/islands/view-type-islands.ts',
]

/**
 * Component type → the `ISLANDS` keys its renderer mounts. A type is not an
 * island key: `form` mounts `crud-form` or `auth-form`, `sheet` a
 * `record-drawer`, `sidebar` six keys. Read off the `data-island="…"` markers
 * each renderer emits; a key may be mounted by several types (`collapsible`
 * by `collapsible` and `sidebar`, `record-drawer` by `sheet` and `table`).
 */
export const ISLANDS_BY_TYPE: Readonly<Record<string, readonly string[]>> = {
  table: ['table', 'record-drawer'],
  resizable: ['resizable'],
  stepper: ['stepper'],
  'signature-pad': ['signature-pad', 'signature-pad-flow'],
  tree: ['tree'],
  map: ['map'],
  spreadsheet: ['spreadsheet'],
  kanban: ['kanban'],
  'event-calendar': ['event-calendar'],
  gallery: ['gallery'],
  carousel: ['carousel'],
  chart: ['chart'],
  graph: ['graph'],
  kpi: ['kpi'],
  timeline: ['timeline'],
  list: ['list', 'search-list'],
  sidebar: [
    'sidebar-groups',
    'sidebar-badge',
    'sidebar-disclosure',
    'sidebar-drawer',
    'collapsible',
  ],
  'record-field': ['record-field-system', 'record-field-button'],
  'rich-text-editor': ['rich-text-editor'],
  'code-editor': ['code-editor'],
  'date-range-picker': ['date-range-picker'],
  'filter-bar': ['filter-bar'],
  form: ['crud-form', 'auth-form', 'form-field', 'signature-pad-form', 'booking-picker'],
  tabs: ['tabs', 'crud-form'],
  'ai-chat': ['ai-chat'],
  dialog: ['dialog'],
  'alert-dialog': ['alert-dialog'],
  select: ['select'],
  combobox: ['combobox'],
  accordion: ['accordion'],
  collapsible: ['collapsible'],
  'message-scroller': ['message-scroller', 'reply-thread'],
  // A `message` with replies draws its summary as a `reply-thread` host (`reply-summary.tsx`).
  message: ['reply-thread'],
  questionnaire: ['questionnaire'],
  calendar: ['calendar'],
  checkbox: ['checkbox'],
  'radio-group': ['radio-group'],
  switch: ['switch'],
  tooltip: ['tooltip'],
  popover: ['popover'],
  'hover-card': ['hover-card'],
  sheet: ['sheet', 'record-drawer'],
  drawer: ['drawer'],
  'dropdown-menu': ['dropdown-menu'],
  breadcrumb: ['dropdown-menu'],
  'context-menu': ['context-menu'],
  'record-picker': ['record-picker'],
  slider: ['slider'],
  toggle: ['toggle'],
  'toggle-group': ['toggle-group'],
  menubar: ['menubar'],
  'navigation-menu': ['navigation-menu'],
  'notification-bell': ['notification-bell'],
  'organization-api-keys': ['organization'],
  'organization-people': ['organization'],
  'organization-settings': ['organization'],
  'organization-switcher': ['organization'],
  'scroll-area': ['scroll-area'],
  input: ['date-picker', 'file-upload', 'number-input'],
  'file-upload': ['file-upload'],
  'number-input': ['number-input'],
  'input-otp': ['input-otp'],
  'date-picker': ['date-picker'],
  'time-picker': ['time-picker'],
  'search-input': ['search-input'],
  comments: ['comments', 'comment-count'],
  // An `audio` or `video` with `controls` draws its player in a `media-player` host.
  audio: ['media-player'],
  video: ['media-player'],
  // A `crud` delete button is a `crud-form` host (`crud-delete-button-renderer`),
  // an `openEmailExport` button an `open-email-export` host, and a page AI button
  // (`openAiSummary`, `openAiDrafts`) an `ai-chat` host, whose island draws its panel.
  button: ['open-import', 'open-email-export', 'crud-form', 'ai-chat'],
}

/**
 * Islands every page may mount regardless of its components → CORE.
 * `form-field` is not one, nor is a form's `signature-pad-form`: each is mounted
 * only by a server-rendered form — a page `form` component (the `form` type),
 * or a hosted form, whose islands are read off its own markup and walked with
 * `page:forms` and its parts ([internal ref] Amendment 3).
 */
export const PAGE_LEVEL_ISLANDS: readonly string[] = ['command', 'page-record-system']

/** Where the runtime declares the feature pseudo-types {@link FEATURE_TYPES} attributes. */
export const FEATURE_CSS_TYPES_FILE = 'src/infrastructure/css/feature-css-types.ts'

/**
 * Page FEATURES the config switches on outside any component list, each
 * attributed to a pseudo-type the runtime declares when the config asks for
 * the feature ({@link FEATURE_CSS_TYPES_FILE}, held equal to this table): the
 * markdown article a `markdown`, `contentDir` or `source` page renders in place
 * of its components, the consent banner an app with a `consent` block shows,
 * the presence indicator a `presence: true` page mounts, and the neutral page
 * an invalid signing link answers, which exists only for an app declaring a
 * signing flow (`signatures`), the pages where a person chooses, opens or joins
 * an organisation (`page:organizations`), the page where one approves a sign-in
 * of the command line (`page:device-approval`), and the hosted form (`page:forms`) an app with
 * a `forms` block serves on its own page or embeds in a page or a dialog. Each
 * `module` is also a CORE walk boundary, so the page shell reaching it does not
 * drag the feature's subtree into every page; each `island` is claimed here
 * instead of in {@link PAGE_LEVEL_ISLANDS}. A feature's modules are this table's
 * plus the doors {@link FEATURE_DOORS} reads off the tree.
 */
export const FEATURE_TYPES: Readonly<
  Record<string, { readonly modules: readonly string[]; readonly islands: readonly string[] }>
> = {
  'page:consent': { modules: ['src/presentation/render/page/consent-banner.tsx'], islands: [] },
  'page:device-approval': {
    modules: ['src/presentation/render/page/device-approval-page.tsx'],
    islands: [],
  },
  // The page shell's door into a hosted form: a page or dialog embedding one by
  // reference. The hosted page's own doors are read off the tree
  // ({@link FEATURE_DOORS}).
  'page:forms': { modules: ['src/presentation/render/forms/form-ref-resolver.ts'], islands: [] },
  'page:markdown': { modules: ['src/presentation/render/page/markdown-article.tsx'], islands: [] },
  'page:organizations': {
    modules: [
      'src/presentation/render/page/organization-page-step.ts',
      'src/presentation/render/page/organization-invitation-page.tsx',
      // The band a form shows when its page was drawn in another organisation.
      'src/presentation/render/scripts/organization-changed-script.ts',
    ],
    islands: [],
  },
  'page:signing': {
    modules: ['src/presentation/render/page/signing-link-invalid-page.tsx'],
    islands: [],
  },
  'page:presence': {
    modules: ['src/presentation/render/page/presence-indicator-mount.tsx'],
    islands: ['presence-indicator'],
  },
}

/**
 * Feature doors READ OFF THE TREE ([internal ref] Amendment 2): a module under
 * `within` that a module under one of `importers` imports at runtime is one of
 * the feature's {@link FEATURE_TYPES} modules, a root of its walk and a CORE
 * boundary.
 *
 * `page:forms`: the hosted form page is not drawn through the page shell. The
 * form renderer layer (`src/infrastructure/layers/`) and the form routes
 * (`src/presentation/api/forms/`) call into `src/presentation/render/forms/`
 * directly, and before this row every declaration they called was reached by
 * no component type, so it and everything it drew was CORE: every app paid for
 * every question control. Derived rather than listed, because each new
 * question type, screen or route adds a door, and a door nobody listed would
 * send its subtree back to CORE silently. A module the shell or another
 * renderer imports is NOT a door unless one of these importers also imports it:
 * a shared helper (`form-table-field.ts`, `form-part-classes.ts`) stays where
 * the walk puts it.
 */
export const FEATURE_DOORS: Readonly<
  Record<string, { readonly importers: readonly string[]; readonly within: string }>
> = {
  'page:forms': {
    importers: ['src/infrastructure/', 'src/presentation/api/forms/'],
    within: 'src/presentation/render/forms/',
  },
}

/**
 * Feature PARTS read off the tree ([internal ref] Amendment 3): a feature whose
 * renderer draws optional pieces (a question kind, a layout, a screen) is split
 * into the base feature and one pseudo-type per piece, so an app pays only for
 * the pieces its config declares.
 *
 * A part's DOOR is a top-level declaration under `within` whose JSDoc carries
 * `@cssPart <type>`, `<type>` starting with `prefix`: the declaration the
 * feature's renderer calls to draw that piece and nothing else (`ScaleInput`,
 * `FormBodyOneQuestion`). The parent feature's walk does not enter a door; the
 * part's walk starts there. What the door reaches is the part's, what the base
 * walk also reaches stays the base's, so a helper two parts share is served to
 * either and a helper the base draws is served to every app with the feature.
 *
 * The runtime declares each part from the config
 * (`declaredFeatureCssTypes`, held equal to the tags), and declares EVERY part
 * when it cannot read what a form uses: an untagged piece stays in the base
 * group (more CSS, never less), a tagged one is served only when declared.
 */
export const FEATURE_PARTS: Readonly<
  Record<string, { readonly within: string; readonly prefix: string }>
> = {
  'page:forms': { within: 'src/presentation/render/forms/', prefix: 'form:' },
}

/** Islands only the operator console mounts → the console set. */
export const CONSOLE_ISLANDS: readonly string[] = [
  'admin-spa-nav',
  'admin-agent-conversations',
  'admin-report-link',
  'api-key-manager',
  'design-system-rail',
]

/**
 * Registry keys never schema-authored: synthesized at render time and injected
 * into every page (or every record-bound container), so their classes are CORE.
 * Mirrors `SYNTHESIZED_COMPONENT_TYPES` in the registry — read from the source
 * so the two cannot drift silently.
 */
export const SYNTHESIZED_TYPES_FILE =
  'src/presentation/render/registry/synthesized-component-types.ts'

/**
 * The pages the engine draws itself — the default home page, the not-found
 * page and the error page — placed through the same component dispatcher as an
 * app's pages, with types the app's config never names. The component types
 * those pages place are CORE, or an app declaring none of them would render
 * its own 404 page half-styled. Read from the source (every `type: '…'`
 * literal in the file) so the two cannot drift.
 */
export const ENGINE_PAGES_FILE = 'src/presentation/render/page/default-page-configs.ts'

/**
 * Resolvers the CORE walk does not enter. Each runs on every page (so the page
 * shell imports it) but acts only when ONE component type is present, and its
 * imports are that type's subtree: entering it from the shell would attribute
 * the whole subtree to CORE. Each entry must be reached by a type walk — a
 * stale entry (the resolver moved, or no type reaches it any more) throws.
 */
export const CORE_WALK_BOUNDARY: readonly string[] = [
  // `field-specimen` only: renders every field control through
  // `elements/field-specimen-renderer.ts` → `islands/parts/crud-form/fields`.
  'src/presentation/render/resolve/field-specimen-resolver.ts',
  // An open specimen of `date-picker`, `date-range-picker` or `dropdown-menu`
  // only: draws the open popup through `elements/open-specimen-renderer.ts`.
  'src/presentation/render/resolve/open-specimen-markup.ts',
]

/** Files whose classes belong to the console alone, by path prefix. */
export const CONSOLE_PATH_PREFIXES: readonly string[] = [
  'src/admin/',
  'src/presentation/islands/admin/',
  'src/infrastructure/assets/embedded-admin-preset.generated.ts',
]
