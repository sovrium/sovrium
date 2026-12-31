/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import boundaries from 'eslint-plugin-boundaries'
import { API_CROSS_SLUG_EDGES, ISLAND_TIERS, MEASURED_INFRA_AREAS } from './layout'
import type { CrossFeatureEdge } from './layout'
import type { Linter } from 'eslint'

// =============================================================================
// Reusable element type arrays (DRY — prevents omission bugs when adding types)
// =============================================================================

/**
 * Shorthand for an entity selector naming one element type.
 *
 * WRAPPED in `{ element: … }`, the plugin-v7 entity-selector shape. The flat
 * v6 shape `{ type }` still resolves — v7 normalises a bare element selector to
 * exactly this wrapper (`normalizeBackwardCompatibleElementSingleSelectorTo
 * EntitySingleSelector` in `@boundaries/elements`) — but it prints "Detected
 * element selectors used directly as entity selectors in N policies" on every
 * lint run and is removed at the next major. Same for {@link f} and {@link a}.
 */
const t = (type: string) => ({ element: { type } })

/**
 * Shorthand for an entity selector naming one FILE CATEGORY: the single-file
 * types (`app-entrypoint`, `infrastructure-app-layer`, ...) declared under
 * `boundaries/files` below.
 *
 * Plugin v7 element descriptors match folders only, so a type that names one
 * file cannot be an element; it is a category instead, matched on the file
 * layer. Such a file sits in NO element (`src/index.ts`, the two
 * `src/presentation/api/*.ts` roots, the `models/app/*.ts` roots) or in a host
 * element whose own selector excludes it ({@link hostType}).
 */
const fileType = (category: string) => ({ file: { categories: category } })

/**
 * Shorthand for an entity selector naming a HOST element: a folder element that
 * also contains single-file types (`infrastructure-layer` holds `app-layer.ts`,
 * `cli` holds the `cli-database*` and `cli-library` files).
 *
 * The element alone would match its children too, which the v6 `mode: 'file'`
 * elements never did (first match won per FILE). So the host is named on BOTH
 * layers: its element type, and the catch-all category of the same name that
 * `boundaries/files` declares after the children. A child file carries the
 * child's category, not the host's, and so is not the host to any rule.
 */
const hostType = (type: string) => ({ element: { type }, file: { categories: type } })

/** The island tree's root, spelled once — every half of the tier split reads it. */
const ISLANDS_ROOT = 'src/presentation/islands/'

/**
 * The boundary element type of one island TIER — a NAMING CONVENTION, not a table.
 *
 * `ISLAND_TIERS` in `./layout` is the ORDER, and it is the only place a tier
 * name is written. Everything here derives from it: the element patterns, the
 * rules, and {@link islandElementType}. It is not a lookup
 * TABLE: three lists keyed by the same three strings are three chances to
 * disagree, and the failure is silent in the worst direction: a `to:` selector
 * naming a type no element declares matches nothing, so the edge falls through
 * to `default: 'disallow'` and reads as a legitimate refusal.
 */
const islandTierType = (tier: string): string => `presentation-island-${tier}`

/**
 * Which of the four island element types claims a given island file.
 *
 * Mirrors the first-match ordering of the element declarations below — the three
 * tier patterns, then the `presentation-island` catch-all — so a `to:` selector
 * built from a path cannot drift away from the pattern that actually claims it.
 * See {@link RENDER_TO_ISLAND_PINS} for why that is worth a function.
 */
const islandElementType = (path: string): string => {
  const head = path.slice(ISLANDS_ROOT.length).split('/')[0] ?? ''
  return ISLAND_TIERS.includes(head) ? islandTierType(head) : 'presentation-island'
}

/**
 * The server's domain-runtime composition root, spelled once.
 *
 * Used as an element-selector `path` matcher, which is how one FILE inside a
 * directory-wide element type is singled out without splitting a new type out
 * of `infrastructure-server` (and re-threading it through
 * `ALL_INFRASTRUCTURE`, `INFRASTRUCTURE_WITHOUT_SERVER`, and every `to:` list
 * that names the server). See the rule that consumes it, below.
 */
const SERVER_DOMAIN_RUNTIME = 'src/infrastructure/server/domain-runtime.ts'

/**
 * The three composition roots that may import presentation, spelled once each.
 *
 * Same mechanism as {@link SERVER_DOMAIN_RUNTIME}, same reason:
 * `infrastructure-server` has no type-level reach into `presentation/api/**`,
 * and a composition root is a FILE, not a directory. All three are declared in
 * `PINNED` (`eslint/layout-policy.ts`) with the same reason, and
 * `eslint/layout.test.ts` asserts each exists on disk — so a rename that
 * forgets one of these constants fails there rather than silently unpinning a
 * root.
 */
const HONO_COMPOSITION_ROOT = 'src/infrastructure/server/compose-hono-app.ts'
const PAGE_RENDERER_LAYER = 'src/infrastructure/layers/page-renderer-layer.ts'
const FORM_RENDERER_LAYER = 'src/infrastructure/layers/form-renderer-layer.ts'

/**
 * All domain model element types (root + feature models + shared).
 *
 * The captured `domain-feature` element names each directory of
 * `src/domain/models/app/` with the directory's own name, so every slug is
 * isolated identically and the exceptions are the measured list in {@link
 * DOMAIN_CROSS_FEATURE_EDGES}.
 *
 * A type that matches no file is not neutral: it is an allow rule naming a set
 * that can never be reached, which reads as enforcement while governing
 * nothing. `Boundary Pattern Liveness` fails on that shape.
 */
const ALL_DOMAIN_MODELS = [fileType('domain-app-root'), t('domain-feature')]

/**
 * Everything OUTSIDE the island tree that any island file may reach.
 *
 * Spelled once because it is identical for all four island element types, and
 * the thing that actually differs between them — which island tiers they may
 * reach — is what each rule then states for itself. Keeping the shared half in
 * one constant and the ranked half per-rule is what makes the ladder readable:
 * the only difference between two island rules IS the ranking.
 *
 * `ALL_DOMAIN_MODELS`, deliberately, and NOT `ALL_DOMAIN`. That is standing rule
 * S4 expressed as config: `domain-model-process-env` is in the wider aggregate
 * and out of this one, which is what keeps `src/domain/models/process-env/**`
 * — whose parsers default their argument to `process.env` — out of every
 * browser chunk. Adding it here retires that silently.
 */
const ISLAND_REACHABLE_OUTSIDE = [
  ...ALL_DOMAIN_MODELS,
  t('domain-model-api'),
  t('domain-kernel'),
  // The neutral leaf — every `*-default-classes.ts` recipe an island shares
  // with the SSR renderer of the same component type.
  t('presentation-design'),
  // The RPC client, and ONLY the RPC client. `api/client.ts` is its own pinned
  // element, so the allowance does not reach the SSE stream helper, the Effect
  // runner or the error sanitizer, all of which are server code.
  fileType('presentation-api-client'),
]

/**
 * One `boundaries/dependencies` rule per island tier, LOWEST first.
 *
 * Tier `i` may reach tiers `0..i` — its own tier and every tier below it — plus
 * {@link ISLAND_REACHABLE_OUTSIDE}. It may NOT reach a tier above it, and it may
 * not reach `presentation-island` (the per-component-type directories), because
 * a shared helper reaching back into one component's island is the coupling the
 * ladder exists to refuse.
 *
 * SAME-TIER IS ALLOWED. `runtime/` holds twenty-five modules that legitimately
 * read each other (`action-executor` -> `refetch-server-rendered-region`,
 * `inline-confirm-dialog` -> `confirm-gate-runtime`), and a rule forbidding that
 * would be a rule against having a tier at all.
 *
 * Generated from `ISLAND_TIERS` rather than written out, for the reason
 * {@link islandTierType} records: the order, the element patterns and these
 * rules are three readings of one list, and a hand-written copy of a list is a
 * copy that goes stale.
 */
const ISLAND_TIER_RULES = ISLAND_TIERS.map((tier, rank) => ({
  from: [t(islandTierType(tier))],
  allow: {
    to: [
      ...ISLAND_REACHABLE_OUTSIDE,
      ...ISLAND_TIERS.slice(0, rank + 1).map((reachable) => t(islandTierType(reachable))),
    ],
  },
  message:
    `Island tier violation: \`islands/${tier}/\` may import ` +
    `{${ISLAND_TIERS.slice(0, rank + 1).join(', ')}} and nothing higher. ` +
    'Cross-island code goes DOWN a tier (<type>/ -> parts -> hooks -> runtime), never up; ' +
    'a helper a lower tier needs belongs in that lower tier, not behind an import back up.',
}))

/**
 * One feature-model selector, by slug.
 *
 * `domain-feature` is a CAPTURED element — its pattern names the slug directory
 * as `slug` — so a selector that mentions a slug is an object with a `captured`
 * block rather than a bare type. With `eslint-plugin-boundaries@6.0.2`, a
 * `pages` file importing a `tables` file reports *"no rule allowing
 * dependencies from elements of type "domain-feature" and slug "pages" to elements of type
 * "domain-feature" and slug "tables""*, and the same run allows
 * `tables -> tables` through {@link SAME_FEATURE}.
 */
const f = (slug: string) => ({ element: { type: 'domain-feature', captured: { slug } } })

/**
 * The self-edge: a feature model reaching its own slug.
 *
 * `{{from.slug}}` is v6 template syntax. The v5 spelling `${from.slug}` still
 * works — legacy templates are ON by default — but it prints a deprecation
 * warning to stdout on every lint run, which is noise a gate reader then has to
 * learn to ignore.
 */
const SAME_FEATURE = f('{{from.slug}}')

/**
 * One HTTP-surface selector, by slug — the `presentation-api` analogue of
 * {@link f}.
 *
 * `presentation-api` is captured the same way `domain-feature` is, so a
 * selector naming a slug is an object rather than a bare type. The self-edge
 * below uses the v6 `{{from.slug}}` spelling for the reason recorded on
 * {@link SAME_FEATURE}: the v5 `${from.slug}` still resolves but prints a
 * deprecation line on every lint run.
 */
const a = (slug: string) => ({ element: { type: 'presentation-api', captured: { slug } } })

/** The self-edge: an HTTP slug reaching its own files. */
const SAME_API_SLUG = a('{{from.slug}}')

// The infrastructure -> presentation arrow exists at THREE files, all pinned by
// path in the composition-root rule below: `compose-hono-app.ts` and the two
// renderer layers. (`src/index.ts` and `domain-runtime.ts` are composition
// roots too and appear in `PINNED`, but for a different edge — they reach
// `infrastructure-app-layer`, and neither names the presentation tree at all.)
//
// Verify rather than trust that sentence, and take the census in BOTH
// spellings:
//
//   rg "from '@/presentation" src/infrastructure -g '*.ts' -l
//   rg "from '\.\..*presentation/" src/infrastructure -g '*.ts' -l
//
// The second is not belt-and-braces: an edge written as a RELATIVE specifier is
// invisible to the `@/` census alone.
//
// Do not restore a type-level `presentation-*` allowance to
// `infrastructure-server` to unblock a new file. A server file that needs a
// presentation helper is a file in the wrong layer, or it is a composition
// root — and there are exactly three of those.

/**
 * Presentation files that read one module of `infrastructure/server/`.
 *
 * Path-scoped on BOTH sides, for the reason recorded throughout this file:
 * `t('infrastructure-server')` on the `to:` side would open every server file
 * to the slug.
 *
 * EXIT CONDITION: a MOVE rather than a port — these are pure modules
 * (`system-rows-fetcher` is SSR composition, `language-detection` is a
 * path-segment predicate), so they need a home, not an interface.
 *
 * `language-detection.ts` is a pure path-segment predicate with no HTTP in it,
 * so it belongs in `domain/kernel/url/` — and once it is there,
 * `markdown-export-routes.ts` reads `domain-kernel`, which every presentation
 * rule already allows.
 *
 * Delete an entry with the `git mv` that moves its target, and delete this
 * constant and its rule together when it empties.
 */
/**
 * The SSR tree's STANDING reach into island modules, pinned FILE by FILE.
 *
 * Pinned by path rather than by directory: a directory admits a new member
 * silently, and a pin does not.
 *
 * ## THESE ARE STANDING EXCEPTIONS, NOT A BACKLOG
 *
 * * `field-specimen-renderer.ts -> parts/crud-form/fields.tsx` and `->
 *   runtime/query-client.ts`. The design-system catalog renders the HYDRATED
 *   field markup, which is a product decision, not a placement accident:
 *   `long-text` is `input:text` in the SSR skeleton and `textarea` in the
 *   island, and the catalog documents what the user sees. `fields.tsx` drags
 *   five crud-form siblings and the query client is runtime behaviour; neither
 *   can join `design/`, whose whole contract is importing nothing but domain and
 *   itself.
 * * the six `open-specimen-renderer.ts` rows. Same shape: the catalog draws an
 *   island popup in its OPEN state as static markup.
 *
 * Closing any of these needs a CODE change, inverting the dependency so that the
 * catalog is handed its renderer.
 *
 * WHY `buildIslands` IS NOT ON THIS LIST. It reads like the biggest render ->
 * island edge in the tree and it is not an edge at all: `render-page.tsx` takes
 * an injected `IslandBuilder` interface (an `application-port` type) and the
 * implementation is supplied by `page-renderer-layer.ts`, which is PINNED as a
 * composition root.
 *
 * WHY THE `to` TYPE IS COMPUTED. The island tree has four element types (three
 * tiers plus the catch-all), so a pin naming `parts/crud-form/fields.tsx` must
 * select `presentation-island-parts` and one naming `runtime/query-client.ts`
 * must select `presentation-island-runtime`. {@link islandElementType} derives
 * that from the path rather than repeating it per row: a hand-written type
 * column is a second copy of the element declarations, and the two would
 * disagree the first time a pinned file moved tiers — silently, because a `to`
 * selector naming a type the file does not have matches nothing and the edge
 * falls through to `default: 'disallow'`.
 */
const RENDER_TO_ISLAND_PINS = [
  {
    from: 'src/presentation/render/elements/field-specimen-renderer.ts',
    to: 'src/presentation/islands/parts/crud-form/fields.tsx',
    linted: true,
    why: 'the design-system catalog renders the HYDRATED field markup rather than the SSR skeleton, because the two genuinely differ (`long-text` is `input:text` in the skeleton and `textarea` in the island). STANDING: `fields.tsx` pulls the crud-form island closure (CodeMirror, Tiptap, the record picker), so it cannot join `design/`',
  },
  {
    from: 'src/presentation/render/elements/field-specimen-renderer.ts',
    to: 'src/presentation/islands/runtime/query-client.ts',
    linted: true,
    why: '`createIslandQueryClient` supplies the provider those field components require at render time. STANDING: this is runtime BEHAVIOUR rather than a class recipe, so `design/` — which may import nothing but domain and itself — is not a home for it; the only close is inverting the dependency so the catalog is handed a client',
  },
  {
    from: 'src/presentation/render/elements/open-specimen-renderer.ts',
    to: 'src/presentation/islands/date-picker/date-format-helpers.ts',
    linted: true,
    why: 'the design-system catalog renders an island popup in its OPEN state as static markup, so the renderer reaches `parseIso` — the same shape as `field-specimen-renderer.ts`, allowed one file at a time',
  },
  {
    from: 'src/presentation/render/elements/open-specimen-renderer.ts',
    to: 'src/presentation/islands/date-picker/date-picker-popup.tsx',
    linted: true,
    why: 'the design-system catalog renders an island popup in its OPEN state as static markup, so the renderer reaches `DatePickerPopup` — the same shape as `field-specimen-renderer.ts`, allowed one file at a time',
  },
  {
    from: 'src/presentation/render/elements/open-specimen-renderer.ts',
    to: 'src/presentation/islands/date-range-picker/range-panel.tsx',
    linted: true,
    why: 'the design-system catalog renders an island popup in its OPEN state as static markup, so the renderer reaches `RangePanel` — the same shape as `field-specimen-renderer.ts`, allowed one file at a time',
  },
  {
    from: 'src/presentation/render/elements/open-specimen-renderer.ts',
    to: 'src/presentation/islands/date-range-picker/range-value.ts',
    linted: true,
    why: 'the design-system catalog renders an island popup in its OPEN state as static markup, so the renderer reaches `parseInterval` — the same shape as `field-specimen-renderer.ts`, allowed one file at a time',
  },
  {
    from: 'src/presentation/render/elements/open-specimen-renderer.ts',
    to: 'src/presentation/islands/overlays/menu-popup-body.tsx',
    linted: true,
    why: 'the design-system catalog renders an island popup in its OPEN state as static markup, so the renderer reaches `MenuPopupBody` — the same shape as `field-specimen-renderer.ts`, allowed one file at a time',
  },
  {
    from: 'src/presentation/render/elements/open-specimen-renderer.ts',
    to: 'src/presentation/islands/overlays/menu-item-types.ts',
    linted: true,
    why: 'the design-system catalog renders an island popup in its OPEN state as static markup, so the renderer reaches `MenuItem` / `MenuSurface` types — the same shape as `field-specimen-renderer.ts`, allowed one file at a time',
  },
] as const

/**
 * The measured `api/<slug> -> api/<slug>` edges live in `./layout`.
 *
 * They live there because they have a SECOND reader: Layout Drift's
 * `api-cross-slug-edge` census counts every real cross-slug import that is not
 * one of these rows, and a gate must not hold its own copy of the list it
 * certifies. `CrossFeatureEdge` lives with them, since the type and the data
 * have no reason to be apart.
 *
 * `DOMAIN_CROSS_FEATURE_EDGES` below stays here on purpose: it has ONE reader.
 * It moves the day a gate counts domain edges, not in anticipation of one.
 */

/**
 * Every measured `feature -> feature` import edge NOT covered by the two
 * blanket allowances (a feature reaching ITSELF, and any feature reaching
 * `auth`).
 *
 * This list is a MEASUREMENT, not a policy: every import specifier under
 * `src/domain/models/app/**`, grouped by (from-slug, to-slug).
 *
 * Written out rather than replaced by a blanket allow for two reasons: it is
 * the only record of WHY each edge exists, and an edge that stops being used
 * becomes a dead entry something can find.
 *
 * `auth` is blanket-allowed instead of listed because nine slugs reach it and
 * every one reaches it for the same reason — the permission ladder is a single
 * vocabulary (`permissions`, `permission-evaluation`, the evaluator) that every
 * feature's access check runs through. Nine identical rows would say less than
 * one sentence.
 */
const DOMAIN_CROSS_FEATURE_EDGES: readonly CrossFeatureEdge[] = [
  {
    from: 'design',
    to: 'pages',
    why: 'the design-system catalogue INTROSPECTS page component types: `type-introspection` walks all twenty component-type modules and `catalog-specimens/**` composes specimens out of `pages/components`',
  },
  {
    from: 'design',
    to: 'tables',
    why: '`design-console-component-validation` checks a console page against the FIELD-TYPE catalogue as well as the component catalogue',
  },
  {
    from: 'pages',
    to: 'forms',
    why: 'a page embeds a form: the `form` component and a dialog both reference `forms[].name`, and `page-cacheability` reads the form list',
  },
  {
    from: 'pages',
    to: 'tables',
    why: 'a page component binds to table data — `component-field-references` resolves field names and system fields; a table column and a visibility rule each name a condition operator',
  },
  {
    from: 'pages',
    to: 'redirects',
    why: '`page-path-resolvability` asks whether a path no page claims is nonetheless answered by a redirect',
  },
  {
    from: 'pages',
    to: 'languages',
    why: 'SEO metadata and the RSS feed resolve translated strings for a page',
  },
  {
    from: 'pages',
    to: 'analytics',
    why: '`page-requires` asks whether the app has analytics enabled before requiring its script',
  },
  {
    from: 'pages',
    to: 'assets',
    why: '`page-requires` asks whether the app ships a template asset (`resolveAssetKind`, `TEMPLATE_ASSET_KINDS`) before keeping a page that lists them',
  },
  {
    from: 'pages',
    to: 'components',
    why: '`components/` is a SCHEMA-ONLY MIRROR of `app.components[]`; page components reuse its props and reference schemas',
  },
  {
    from: 'pages',
    to: 'system-sources',
    why: '`system-sources/` is a SCHEMA-ONLY MIRROR; the data-table component names a system source',
  },
  {
    from: 'components',
    to: 'pages',
    why: 'the mirror resolves its children against the page component-type union — the other half of the pair above',
  },
  {
    from: 'tables',
    to: 'pages',
    why: 'two measured edges, both cell-shaped: `cell-value-format` reads the table COMPONENT schema for its column formats, and `row-level-evaluator-service` resolves a `currentUser` reference',
  },
  {
    from: 'tables',
    to: 'languages',
    why: "`record-transformer-service` localizes translatable cells (`localizeStoredValue`, `ALL_LANGUAGES`) to the reader's language on every record read",
  },
  {
    from: 'auth',
    to: 'tables',
    why: 'the permission evaluator reads `tables[].permissions`, and the AI-access rules refuse a reserved internal-table prefix',
  },
  {
    from: 'auth',
    to: 'buckets',
    why: '`role-validation` checks a role name against bucket permissions as well as table ones',
  },
  {
    from: 'buckets',
    to: 'tables',
    why: 'a bucket file condition (`permissions.fileRules`) IS the table row-rule language: it reuses `RowLevelWhenSchema`/`RowLevelExemptRolesSchema` and is judged by the row-level evaluator, so there is one rule language rather than two',
  },
  { from: 'ai', to: 'tables', why: 'an AI-compute baseline is applied to a table field' },
  {
    from: 'admin',
    to: 'redirects',
    why: '`admin-mount-validation` refuses an admin mount path a redirect already claims',
  },
  {
    from: 'links',
    to: 'redirects',
    why: 'a short link and a redirect compete for the same path space',
  },
  {
    from: 'forms',
    to: 'redirects',
    why: '`share-validation` refuses a share path a redirect already claims',
  },
  {
    from: 'automations',
    to: 'pages',
    why: 'an automation action reuses the page `ActionResponseSchema`',
  },
  { from: 'automations', to: 'forms', why: 'the form trigger references `forms[].name`' },
  {
    from: 'automations',
    to: 'links',
    why: 'the `link.create` action builds UTM parameters from the links schema',
  },
  {
    from: 'actions',
    to: 'automations',
    why: '`actions/` is a SCHEMA-ONLY MIRROR of `app.actions[]` and its union IS the automation action union',
  },
  {
    from: 'connections',
    to: 'automations',
    why: 'a connection prop is a template string, whose schema automations owns',
  },
  // The two `read-models` rows are VOCABULARY edges, bought with an exit
  // condition. The filter, literal and sort schemas and the aggregate op list
  // are the records read language, not feature-free helpers, so the frozen
  // kernel is not their home; `tables`, which already owns the row-level filter
  // vocabulary and the records read plan, is the candidate. Both rows leave the
  // day that vocabulary moves under `tables/`, replaced by one
  // `read-models -> tables` row.
  {
    from: 'read-models',
    to: 'pages',
    why: 'a read-model condition speaks the page filter vocabulary (`FilterOperatorSchema`, `FilterLiteralSchema`, `SortDirectionSchema`), one records read language rather than two; leaves when that vocabulary moves under `tables/`',
  },
  {
    from: 'read-models',
    to: 'automations',
    why: 'a read-model metric reuses `RECORD_AGGREGATE_OPS`, so a metric and the `record.aggregate` action name the same operations; leaves when that list moves under `tables/`',
  },
]

/**
 * All domain layer element types.
 *
 * `domain-error` and `domain-model-process-env` are members of THIS aggregate
 * but deliberately NOT of `ALL_DOMAIN_MODELS`, and the difference is the point.
 * `ALL_DOMAIN_MODELS` is spread into the client-reachable rules — the four
 * island element types (`presentation-island` plus the three tiers, which reach
 * it through `ISLAND_REACHABLE_OUTSIDE`) and `presentation-design`, the only
 * element types a browser chunk can contain — whereas `ALL_DOMAIN` is spread
 * only into server-side ones (use-cases, ports, infrastructure, api-routes,
 * `presentation-render`, whose SSR tree legitimately reads `process.env` at
 * render time). Keeping the two types out of the narrower aggregate is what
 * leaves `src/domain/models/process-env/**` closed to the island tree, which
 * matters because that tree's parsers default their argument to `process.env`
 * (`parseDataDir`, `parseTrustedProxyHops`, `parseMcpEnvConfig`, …) — exactly
 * what standing rule S4 forbids in the client bundle. Adding either type to
 * `ALL_DOMAIN_MODELS` silently retires that.
 */
const ALL_DOMAIN = [
  ...ALL_DOMAIN_MODELS,
  t('domain-model-api'),
  // The feature-free helper topics. It IS in every client-side `to:` list: an
  // island that read `domain/utils/option-chip-color` must still be able to read
  // it now that the file is `domain/kernel/color/option-chip-color`, and a
  // kernel topic imports nothing but other kernel topics, so it carries none of
  // the `process.env` hazard that keeps `domain-model-process-env` out.
  t('domain-kernel'),
  // Tagged-error constructors + the concrete config/driver error types
  // (`create-tagged-error`, `config-rejected`, `driver-failure`). Reached from
  // every server-side layer today — 36 measured edges across application,
  // infrastructure, presentation and the CLI — because an error type is a
  // cross-cutting domain vocabulary, not a feature model.
  t('domain-error'),
  // Environment-variable parsers/schemas (`ECO_*`, `DATABASE_URL`, `AI_PROVIDER`, …).
  t('domain-model-process-env'),
]

/**
 * All application use-case element types.
 *
 * THREE. The files under `src/application/use-cases/**` are covered by
 * `application-use-case-server`, `application-use-case-auth` and the
 * `application-use-case` fallback, which carries most of the tree.
 *
 */
const ALL_USE_CASES = [
  t('application-use-case-server'),
  t('application-use-case-auth'),
  t('application-use-case'),
]

/**
 * All infrastructure element types (excluding infrastructure-layer).
 *
 * A type is listed only while its directory exists. A dead pattern written into
 * an allow rule is expensive: the rule reads as a deliberate, narrow permission
 * and permits nothing at all, so the next reader budgets a widening they have
 * already "spent".
 */
export const ALL_INFRASTRUCTURE = [
  t('infrastructure-database'),
  t('infrastructure-auth'),
  t('infrastructure-email'),
  t('infrastructure-storage'),
  t('infrastructure-webhooks'),
  t('infrastructure-logging'),
  t('infrastructure-server'),
  t('infrastructure-css'),
  t('infrastructure-analytics'),
  t('infrastructure-devtools'),
  t('infrastructure-filesystem'),
  t('infrastructure-config'),
  // Two areas: network egress, and the running process's own in-memory surfaces.
  t('infrastructure-egress'),
  t('infrastructure-process'),
  // Newly registered (audit H1): without these, layer enforcement was decorative
  t('infrastructure-ai'),
  t('infrastructure-connections'),
  t('infrastructure-crypto'),
  t('infrastructure-export'),
  // The browser-automation adapter (ADR-043): the `browser/run` driver.
  t('infrastructure-browser'),
  // The person's own machine (ADR-115): the desktop channel and the OS adapters.
  t('infrastructure-computer'),
  t('infrastructure-realtime'),
  // Cron scheduler + shared automation runtime layer (T-2 / T-3 wiring)
  t('infrastructure-automations'),
  t('infrastructure-scheduling'),
  // Markdown SSR rendering surface (markdown-it + Shiki). markdown-it is a
  // side-effectful HTML renderer (mutable `renderer.rules`, `validateLink`,
  // `attrSet`) so it lives in infrastructure even though the pure pieces
  // (data types, frontmatter splitter, directive pre-scan) stay in
  // `src/domain/kernel/markdown/markdown-renderer.ts`.
  t('infrastructure-markdown'),
  // A directory under `src/infrastructure/` that matches NO element type cannot
  // be governed by `boundaries/dependencies` in either direction. Any allowlist
  // that omits it is not "strict", it is silently inapplicable — which would
  // make the application-layer boundary unenforceable for `telemetry`,
  // `templates`, `forms` and `audit-log` (all four are imported by use-cases).
  t('infrastructure-assets'),
  t('infrastructure-audit-log'),
  t('infrastructure-forms'),
  t('infrastructure-telemetry'),
  t('infrastructure-templates'),
]

/** Infrastructure types excluding server (base rule without server-only exceptions) */
const INFRASTRUCTURE_WITHOUT_SERVER = ALL_INFRASTRUCTURE.filter(
  (el) => el.element.type !== 'infrastructure-server'
)

/**
 * Infrastructure areas the APPLICATION layer may name.
 *
 * WHAT THE RULE ACTUALLY IS. Not "application must never name infrastructure" —
 * that rule would forbid `Effect.provide(XLive)`, which is how a use-case is
 * supposed to wire a port to its implementation. The enforced rule is:
 * **application logic must not reach infrastructure for BEHAVIOUR.** It may name
 * an infrastructure Layer at a composition seam, plus error types, logging and
 * pure utilities. The presentation layer already carries the same distinction
 * (see `presentation-api-route`, whose infrastructure entries are all labelled
 * "Composition root").
 *
 * WHY A LIST AND NOT `...ALL_INFRASTRUCTURE`. Permitting every area would enforce nothing. This
 * list is measured from what `src/application/use-cases/**` imports, so the areas NOT on it
 * (config, crypto, devtools, export, mcp, notifications, realtime, schema, search, server,
 * webhooks, and the shared `layers`/`services` composers) are closed, as are the areas listed
 * below. It is a ratchet against NEW coupling, not a claim that the listed areas are all clean.
 *
 * HONEST LIMITS — what this list does NOT catch:
 *   1. `eslint-plugin-boundaries` matches by DIRECTORY, so it cannot tell
 *      `database/repositories/x-repository-live` (a Layer, legitimate) from
 *      `database` (the raw `db` handle, a violation). Both are
 *      `infrastructure-database`. The barrel itself is therefore banned from
 *      `src/application/**` by `no-restricted-imports` in
 *      `eslint/infrastructure.config.ts` (Block C1), which IS specifier-precise.
 *   2. Several listed areas are still reached for behaviour on deep paths
 *      (`database/drizzle/dialect-schema`, `auth/better-auth`,
 *      `automations/typescript-validator`, …). Those are the residual backlog:
 *      drain them opportunistically when the file is touched anyway, by adding a
 *      port.
 *
 * Adding an entry here widens the boundary — prefer adding a port instead.
 *
 * CLOSED, because their capabilities are ports and a closed area is the only
 * kind a directory rule can enforce: `infrastructure-ai`, `-storage`,
 * `-filesystem`, `-forms` and `-audit-log` (`LocalAiProbe`,
 * `ImageTransformService`, `StaticSiteGenerator`, `SubmissionRateLimiter`,
 * `AuditLogRepository`), `infrastructure-connections` (`SentinelTokens`),
 * `-markdown` (`ContentDirReader.enumerate`) and `-templates`
 * (`TemplateEngine`).
 *
 * CAVEAT ON THE `message` FIELDS IN THIS FILE. `boundaries/dependencies` only
 * surfaces a rule's `message` when that rule MATCHED (a `disallow`/`deny` entry,
 * or an `allow` whose `to` matched). A violation that falls through to
 * `default: 'disallow'` — which is what every "forbidden import" in this config
 * actually is — reports the plugin's generic "There is no rule allowing
 * dependencies from elements of type X to elements of type Y" instead. The
 * `message` strings on the `allow` rules below therefore document intent for
 * maintainers rather than reaching the developer who trips them; put actionable
 * guidance in comments like this one, and do not "fix" a confusing error by
 * rewording a `message` that cannot fire.
 */
const APPLICATION_INFRASTRUCTURE_ALLOWLIST = [
  // --- Mostly not behaviour: types, cross-cutting concerns, read-only facts (each label names its exceptions) ---
  t('infrastructure-logging'), // Cross-cutting: structured logging (same allowance as every presentation rule)
  // `infrastructure-egress`: the `egress-failure` classifier (pure,
  // `action-handlers/http-failure.ts`) and the GIF media registry
  // (`connections/gif-programs.ts` — in-memory state, a RESIDUAL behaviour
  // reach whose port is still pending). Nothing in application opens a socket
  // through this area.
  t('infrastructure-egress'),
  // `infrastructure-process`: read-only facts about the running process — the
  // boot epoch and dev-timeline counters (`server-boot-instant`), the
  // `EcoIndexTrackerSnapshot` TYPE, `isFormAnalyticsEnabled` (`env`) — plus
  // `getSovriumVersion`, which reads `package.json` (or the build stamp) and is
  // therefore not pure. The operator timezone is NOT here: application sites
  // read `ProcessEnv` and parse it with the domain's `parseSovriumTimezone`;
  // `resolveOperatorTimezone(env)` is infrastructure-only.
  t('infrastructure-process'),
  // `infrastructure-telemetry`: cross-cutting span and metric emission — two
  // imports today: `traceAutomationRun` in `automations/run-automation.ts`, and
  // `countedCodeStepWorker` in `automations/action-handlers/code-step-session.ts`
  // (the live code-step worker gauge).
  t('infrastructure-telemetry'),
  // --- Composition seams + residual behaviour reaches (see HONEST LIMITS #2) ---
  t('infrastructure-database'), // `SHARED_POOL_FANOUT_CONCURRENCY` (a constant) — barrel banned separately
  // RESIDUAL behaviour reach: `use-cases/buckets/signing-secret.ts` ->
  // `auth/auth-secret` (`resolveAuthSecret`, a root-secret file read + scrypt).
  // Its one un-portable caller is the synchronous, env-threaded download-token
  // signer in `use-cases/tables/attachment-url-enricher.ts`; closing it means an
  // `AuthSecret` port read at the Effect boundary and the secret threaded to that
  // signer as a value, which is a change to the tables read path.
  t('infrastructure-auth'),
  // RESIDUAL behaviour reach: `use-cases/config/validate-code-actions.ts` lazily
  // imports `automations/typescript-validator/*` (the TypeScript compiler) behind
  // the already-existing `TypeScriptValidator` port's own call site.
  t('infrastructure-automations'),
  t('infrastructure-css'), // `withDesignSystemScope` / `withMountBasePath` — pure App-object stamps
  t('infrastructure-email'), // `renderSystemNotification` — a pure HTML/text template, no transport
]

/**
 * What `src/cli/**` (the `cli` element) may import.
 *
 * MEASURED, NOT ASPIRATIONAL. Every entry below is reached by the CLI tree
 * today; nothing is listed "in case". The value of the list is what it OMITS —
 * `auth`, `ai`, `storage`, `email`, `webhooks`, `realtime`, `mcp`, `analytics`,
 * `telemetry`, `notifications`, `search`, `crypto`, `export`, `connections`,
 * `forms`, `templates`, `markdown`, `audit-log`, `devtools`, `scheduling`,
 * `errors`, `config`, `automations`, `services`, the whole of
 * `presentation/`, and `infrastructure-app-layer`.
 *
 * DYNAMIC IMPORTS COUNT. `boundaries/dependencies` reports `await import(...)`
 * exactly like a static import — a dynamic import of a refused type gets the same
 * "There is no rule allowing dependencies from elements of type X to elements of type
 * Y" on the `import()` expression itself. So the deliberate laziness in
 * `src/cli/runtime/lazy-modules.ts` (`lazyImportIndex`, `lazyImportSchema`, …) needs
 * its targets listed here too. The corollary is the honest limit stated below: this
 * rule CANNOT distinguish a lazy import from an eager one, so it cannot enforce the
 * "stay bootable when the runtime is broken" invariant that motivates that laziness.
 */
const CLI_ALLOWLIST = [
  hostType('cli'),
  // Sibling CLI files regardless of capability tier: `index.ts` dispatches to
  // the `migrate` and `seed` handlers, and `seed.ts` imports the shared
  // `app-prelude` seam. The tiering restricts what those files may import, not
  // who may call them.
  fileType('cli-database'),
  fileType('cli-database-write'),
  // `sovrium library` (ADR-035 A1): the dispatcher names the verb and the docs
  // renderer names its manual projection. Granting the TIER is safe because the
  // library TREE is reached only through `cli-library`'s own rule below, never
  // through this list.
  fileType('cli-library'),
  // --- Domain: config models, pure helpers, the JSON-Schema generator ---
  ...ALL_DOMAIN_MODELS,
  t('domain-model-api'),
  t('domain-kernel'),
  t('domain-error'), // `ConfigRejectedError` — build, start and the --watch reload modules
  t('domain-model-process-env'), // `parseDataDir` (secret.ts) + `parseDatabaseDialectConfig` (app-prelude, migrate)
  // `sovrium import` (ADR-022 A14, the migration import): `commands/import*.ts`
  // and `runtime/import-help.ts` read the source vocabulary, the snapshot
  // manifest, the report schema and the mapping tables. Seed files are still
  // WRITTEN through the domain services and loaded by the `seed-*` commands,
  // so this grants no write tier. (Inherited by `CLI_DATABASE_ALLOWLIST` and
  // the docs manifests, which spread this list.)
  t('domain-model-import'),
  // --- The library entry point, reached LAZILY and only lazily ---
  //
  // `runtime/lazy-modules.ts` and the `admin`, `seed-accounts` and
  // `seed-unclaimed` commands reach `@/index` VALUES through `await import(...)`,
  // never a static import (the start/reload modules name only the
  // `SimpleServer` TYPE, which erases), because `@/index` statically
  // imports `infrastructure-app-layer` — the whole-runtime Layer that
  // `cli`/`cli-database` are deliberately denied. THIS ENTRY DOES NOT PRESERVE
  // THAT DISTINCTION AND CANNOT: `boundaries/dependencies` reports `import()`
  // identically to a static import, so no rule here can say "lazily only".
  // What the entry buys is that the edge `cli -> app-entrypoint -> app-layer`
  // is now WRITTEN DOWN instead of being invisible on both hops. The laziness
  // itself stays a convention held by the call sites' comments and by
  // `lazyImportIndex`; if it is ever to be enforced it needs a different
  // mechanism (a custom rule keyed on `ImportExpression`), not this one.
  fileType('app-entrypoint'),
  // --- Application: the use-cases each command orchestrates ---
  ...ALL_USE_CASES,
  // Port TAGS and their types. Only `seed-resolve.ts` needs one today
  // (`StorageService`), but this sits in the shared list deliberately: naming a
  // port is the sanctioned way for a composition root to reach infrastructure,
  // so it should be the path of least resistance. Widening the infrastructure
  // entries below is the thing to resist.
  t('application-port'),
  // --- Infrastructure: cross-cutting concerns + the process-level surfaces ---
  t('infrastructure-logging'), // cli-output, format-path, format-runtime-error, logger
  t('infrastructure-egress'), // validateOutboundUrl, withFetchTimeout, follow-redirects, the `sovrium import` fetchers
  t('infrastructure-process'), // version, package-paths, build-stamp, security-posture, app-self-seeder-live
  t('infrastructure-assets'), // embedded template dir for `sovrium init`
  t('infrastructure-server'), // lock-file (start/stop/restart/reload) + page cache
  t('infrastructure-config'), // config loader, discovery walk, $ref resolver
  t('infrastructure-css'), // CSS cache invalidation on `sovrium reload`
  // The adapters over the files and the stores of one install, which a command
  // provides as a composition root, the sanctioned seam for naming a Live:
  // `backupWorkspaceFor` (the files, archives, SQLite copies and PostgreSQL
  // client programs of backup, restore and bundle), the usage reader, the store
  // transfer and the owed-deletes ledger. Commands also call the area's plain
  // helpers directly: private modes, name comparison, project files.
  // `boundaries` matches the directory, so one entry grants both.
  t('infrastructure-filesystem'),
  t('docs-manifest'), // `sovrium docs` reads the section registry — ADR-035 D8's `cli-command -> docs-manifest` edge
]

/**
 * What the database-capable CLI files may import, on top of `CLI_ALLOWLIST`.
 *
 * One area, and it stays one area. `infrastructure-database` covers the
 * migrator, the schema initializer, the preflight and dry-run readers, the
 * dialect executor and the raw `db` handle — `boundaries` matches by DIRECTORY
 * and cannot separate them (the same limit recorded under HONEST LIMITS #1 for
 * the application allowlist). What it CAN do is keep that area out of the other
 * 20 CLI files, which is the whole point of the split.
 */
const CLI_DATABASE_ALLOWLIST = [
  ...CLI_ALLOWLIST,
  t('infrastructure-database'), // migrator, schema initializer, preflight/dry-run readers, dialect executor, `db` handle
]

export default [
  // Layer-based Architecture - Granular boundary enforcement
  // Based on: docs/architecture/layer-based-architecture/13-file-structure.md
  //
  // Dependency Direction: Presentation → Application → Domain ← Infrastructure
  //
  // Key Rules:
  // 1. Presentation depends on Application + Domain (NOT Infrastructure directly)
  // 2. Application depends on Domain + Ports (defines Infrastructure interfaces)
  // 3. Domain depends on NOTHING (pure, self-contained)
  // 4. Infrastructure depends ONLY on Domain + Ports (strict dependency inversion)
  // 5. Feature Isolation: domain/models/tables ≠> domain/models/automations (strict)
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: {
      boundaries,
    },
    settings: {
      'import/resolver': {
        typescript: {
          alwaysTryTypes: true,
          // Narrow-scope tsconfig (see tsconfig.eslint.json header) — avoids the
          // implicit whole-repo program that OOM-crashed cold `eslint .` runs.
          project: './tsconfig.eslint.json',
        },
      },
      'boundaries/include': ['src/**/*'],
      'boundaries/ignore': ['**/*.test.ts', '**/*.test.tsx', '**/*.spec.ts', '**/*.spec.tsx'],
      // `boundaries/no-unknown-files` IS enabled below: every governed file is claimed by
      // an element type (`bun run scripts/drift/check-boundary-liveness.ts --table` counts
      // the unclaimed ones). There is no `ignore` list here and there must not be one,
      // since a file parked in an ignore list is an unclaimed file that has stopped being
      // counted.
      //
      // A file that arrives unclaimed is a lint ERROR on the commit that adds it, and the
      // fix is its real element type, never a catch-all.
      //
      // PLUGIN v7 SHAPE. Every descriptor below is a FOLDER: `partialMatch: false`
      // matches `<pattern>/**/*` against the full path, and the element is that
      // folder, so imports inside it are "internal" (checked anyway, see
      // `checkInternals` on the rule). Single-file types live under
      // `boundaries/files`. Captures (`{{from.slug}}`) read the `<pattern>/**/*`
      // string. Held by `boundaries.config.test.ts` and `Boundary Pattern Liveness`.
      'boundaries/elements': [
        // ==========================================
        // DOMAIN LAYER - Feature Models (STRICT ISOLATION)
        // ==========================================
        // `domain-app-root` (`src/domain/models/app/*.{ts,tsx}`): single files, so file
        // categories under `boundaries/files` below rather than elements.
        // EVERY feature model, isolated by its own slug directory.
        //
        // One captured element covers every feature directory. The capture name
        // `slug` is what `f()` and `SAME_FEATURE` select on; the rule below
        // reads "a feature may import ITSELF" once instead of once per slug,
        // which is why adding a slug directory needs no edit here at all.
        //
        // The pattern is the slug FOLDER; `partialMatch: false` expands it to
        // `src/domain/models/app/*/**/*`, the exact string the v6 descriptor
        // spelled. The first `*` is the slug, and requiring a segment after it
        // is what excludes the root files categorised `domain-app-root`. Verified with `micromatch.capture` — the
        // pattern yields `['tables', '', 'x.ts']` for a one-level file and
        // `undefined` for `src/domain/models/app/name.ts`.
        {
          type: 'domain-feature',
          pattern: 'src/domain/models/app/*',
          partialMatch: false,
          capture: ['slug'],
        },
        // Environment-variable schemas and parsers (`ECO_*`, `DATABASE_URL`,
        // `AI_PROVIDER`, `SOVRIUM_DATA_DIR`, telemetry, storage, oauth, proxy…).
        //
        // NOT to be confused with `src/domain/models/app/env/**`, which is the
        // `app.env[]` CONFIG block and falls to `domain-feature` above with
        // slug `env`.
        // These two trees are unrelated: this one describes the PROCESS
        // environment the binary boots into; that one describes env vars an app
        // config declares. The patterns are disjoint (`models/env` vs
        // `models/app/env`), so no ordering hazard — but the names are one
        // segment apart, so read the path, not the type name.
        {
          type: 'domain-model-process-env',
          pattern: 'src/domain/models/process-env',
          partialMatch: false,
        },
        // Seed-file schemas (`seed-file`, `references`, `relative-date`,
        // `table-order`) — the shape `sovrium seed` reads.
        {
          type: 'domain-model-seed',
          pattern: 'src/domain/models/seed',
          partialMatch: false,
        },
        // `sovrium import` intermediate models — the source descriptor, the
        // snapshot manifest, the canonical base/flow/form shapes and the
        // tool-to-Sovrium mapping tables. A SIBLING of `app/` like `seed/`: it
        // describes what is read from another tool, not a config key.
        {
          type: 'domain-model-import',
          pattern: 'src/domain/models/import',
          partialMatch: false,
        },
        // The public config TYPES (`AppConfig`, `AutomationConfig`,
        // `CodeContext`) — the encoded side of `app/` an author writes a config
        // against, shipped as `sovrium.d.ts`. `src/index.ts` re-exports them
        // and is their only importer.
        {
          type: 'domain-model-config-types',
          pattern: 'src/domain/models/config-types',
          partialMatch: false,
        },

        // DOMAIN LAYER - Tagged error types
        //
        // `create-tagged-error` (the constructor factory), plus `config-rejected`
        // and `driver-failure` (the two concrete cross-cutting error vocabularies).
        // Every layer reaches this tree, so it needs its own type: a tree no
        // pattern matches is invisible to the dependency rule in both directions.
        { type: 'domain-error', pattern: 'src/domain/errors', partialMatch: false },

        // DOMAIN LAYER - API Contracts (Effect Schema, rendered into OpenAPI)
        { type: 'domain-model-api', pattern: 'src/domain/models/api', partialMatch: false },

        // DOMAIN LAYER - Kernel: the feature-free helpers, grouped by topic
        //
        // The topics are frozen in `eslint/layout.ts` (`KERNEL_TOPICS`); this
        // pattern does not enumerate them, because a topic that appears without
        // being in that list is a `Layout Drift` finding with a name, whereas an
        // unmatched file here would just be ungoverned.
        { type: 'domain-kernel', pattern: 'src/domain/kernel', partialMatch: false },

        // ==========================================
        // APPLICATION LAYER - Use Cases (Phase-based)
        // ==========================================
        {
          type: 'application-use-case-server',
          pattern: 'src/application/use-cases/server',
          partialMatch: false,
        },
        {
          type: 'application-use-case-auth',
          pattern: 'src/application/use-cases/auth',
          partialMatch: false,
        },
        {
          type: 'application-use-case',
          pattern: 'src/application/use-cases',
          partialMatch: false,
        }, // Fallback

        // APPLICATION LAYER - Ports & Services
        { type: 'application-port', pattern: 'src/application/ports', partialMatch: false },
        { type: 'application-error', pattern: 'src/application/errors', partialMatch: false },

        // ==========================================
        // INFRASTRUCTURE LAYER - Service Organization
        // ==========================================
        // The area elements are DERIVED from `MEASURED_INFRA_AREAS`
        // (`eslint/layout.ts`), not written out. A list whose members are written by
        // hand acquires a gap, and a directory matching NO element type is not a lint
        // finding in either direction, since an unmatched file is skipped rather than
        // reported and an element matching nothing is an allow rule over an empty set.
        //
        // `MEASURED_INFRA_AREAS` rather than `INFRA_AREAS`: the second is the TARGET
        // list (measured − retired ∪ added) and it excludes `schema`, an area whose
        // target home is `config` and which is still on disk. Deriving from the target
        // would leave six live files claimed by nothing, which
        // `boundaries/no-unknown-files: 'error'` correctly turns into a build failure.
        // `layout.test.ts` compares `MEASURED_INFRA_AREAS` against the real tree, so a
        // NEW infrastructure directory is a failing test rather than a silently
        // ungoverned one.
        //
        // `layers` is excluded because it needs TWO elements in a fixed order
        // (`infrastructure-app-layer` before the `infrastructure-layer`
        // catch-all), spelled out below. Its type name is also the only one that
        // is not `infrastructure-<area>` — it is singular.
        ...MEASURED_INFRA_AREAS.filter((area) => area !== 'layers').map((area) => ({
          type: `infrastructure-${area}`,
          pattern: `src/infrastructure/${area}`,
          partialMatch: false,
        })),
        // `infrastructure-app-layer` (`layers/app-layer.ts`): single files, so file
        // categories under `boundaries/files` below rather than elements.
        { type: 'infrastructure-layer', pattern: 'src/infrastructure/layers', partialMatch: false },

        // ==========================================
        // PRESENTATION LAYER - API, Rendering, Islands, Components
        // ==========================================
        // ── the HTTP surface ──────────────────────────────────────────────
        //
        // ORDER IS LOAD-BEARING, and it runs most-specific first: the three structural directories, then the
        // captured `<slug>` pattern that claims everything else. Move the
        // captured pattern up and it swallows `middleware/`, `runtime/` and
        // `openapi/` as slugs named "middleware", "runtime" and "openapi",
        // which silently replaces three hand-written allow rules with one.
        //
        // One captured pattern claims every directory of `api/`, so nothing
        // goes ungoverned; `Boundary Pattern Liveness` proves it on every run.
        //
        // The two PINNED root files (`compose-api-routes.ts`, `client.ts`) sit
        // above every folder here, so as file categories they need no ordering
        // against these elements: the folder patterns all require a segment
        // below `api/`.
        // `presentation-api-composition` and `presentation-api-client`: single files, so file
        // categories under `boundaries/files` below rather than elements.
        {
          type: 'presentation-api-middleware',
          pattern: 'src/presentation/api/middleware',
          partialMatch: false,
        },
        {
          type: 'presentation-api-runtime',
          pattern: 'src/presentation/api/runtime',
          partialMatch: false,
        },
        {
          type: 'presentation-api-openapi',
          pattern: 'src/presentation/api/openapi',
          partialMatch: false,
        },
        // The slug directory itself. `*/**/*` — a segment, then at least one
        // more — is the same shape `domain-feature` uses, and for the same
        // reason: it requires a directory under `api/`, so the two root files
        // above stay claimed by their own file patterns rather than by a slug
        // called `client.ts`.
        {
          type: 'presentation-api',
          pattern: 'src/presentation/api/*',
          partialMatch: false,
          capture: ['slug'],
        },
        // ── the SSR surface ───────────────────────────────────────────────
        //
        // Two element types, `render/` and `design/`. The measured edge set of the
        // tree is in the rule below.
        //
        // ORDER: both of these precede nothing that could swallow them today,
        // but they are declared BEFORE `presentation-island` for the same
        // reason the api tier patterns precede the captured slug — a future
        // `src/presentation/**` catch-all must never claim them first.
        {
          type: 'presentation-render',
          pattern: 'src/presentation/render',
          partialMatch: false,
        },
        // The neutral leaf. A class recipe BOTH an SSR renderer and an island
        // need cannot live in either tree — the two may not import each other —
        // so it lives here, and this element imports nothing but domain and
        // itself. That purity is the whole contract: widen it and `design/`
        // stops being reachable from the island side, which is the only reason
        // the directory exists.
        {
          type: 'presentation-design',
          pattern: 'src/presentation/design',
          partialMatch: false,
        },
        // ── the island tier ladder ────────────────────────────────────────
        //
        // ONE element type per tier, ahead of the `presentation-island`
        // catch-all. This is what turns `ISLAND_TIERS` from vocabulary into a
        // rule: with a single `presentation-island` type, an island importing
        // another island was one self-allowance and a `parts -> <type>/` import
        // was as legal as a `<type>/ -> runtime` one. Four types plus four
        // rules make the ladder a lint error in the wrong direction.
        //
        // ORDER IS LOAD-BEARING, and it is the same trap this file records for
        // the api tiers and for the retired `presentation-island-ssr`: element
        // patterns are FIRST-MATCH, so `src/presentation/islands/**/*` declared
        // ahead of these three would claim every tier file and the three
        // patterns would govern an empty set. `Boundary Pattern Liveness`
        // reports a pattern matching zero files, which is the backstop — but
        // the rules would read as live to a human in the meantime.
        //
        // WHY NOT ONE CAPTURED TYPE. `pattern: 'src/presentation/islands/:tier/**/*'`
        // with `capture: ['tier']` is the shape the api slugs use, and it does
        // not work here: a capture can express "same tier" (`${from.tier}`) but
        // not "this tier or any tier BELOW it", which is the whole law. Three
        // types with three `to:` lists say the ranking outright.
        //
        // GENERATED FROM `ISLAND_TIERS`, in its order, so the patterns cannot
        // disagree with the ladder or with `ISLAND_TIER_RULES`. The three that
        // come out of this today are `presentation-island-{runtime,hooks,parts}`
        // over `src/presentation/islands/{runtime,hooks,parts}/**/*`.
        ...ISLAND_TIERS.map((tier) => ({
          type: islandTierType(tier),
          pattern: `${ISLANDS_ROOT}${tier}`,
          partialMatch: false,
        })),
        // React islands (client-side interactive components): the per-component
        // -type directories, `admin/<surface>/`, and the flat `*-island.tsx`
        // entry points at the islands root. The TOP of the ladder — it may
        // reach every tier, and nothing may reach it.
        {
          type: 'presentation-island',
          pattern: 'src/presentation/islands',
          partialMatch: false,
        },

        // `app-entrypoint` (`src/index.ts`): single files, so file
        // categories under `boundaries/files` below rather than elements.

        // ==========================================
        // CLI LAYER - the binary's entry point and command handlers
        // ==========================================
        //
        // WHY THIS SECTION EXISTS. A file matching no element is skipped by
        // `boundaries/dependencies` entirely, and `default: 'disallow'` never sees it.
        // Without these patterns the CLI tree, the binary's whole surface, could
        // import anything at all, silently.
        //
        // `src/cli/` is a legitimate COMPOSITION ROOT: it parses argv and wires
        // use-cases to their Live implementations. The allowances below are
        // therefore wide by design, and are measured from what the tree imports
        // TODAY. They are a ratchet against NEW coupling, not a claim that the
        // current set is minimal.
        //
        // THE TWO NARROW TYPES ARE NAMED FOR A CAPABILITY, AND ENUMERATED ON
        // PURPOSE. `cli-database` and `cli-database-write` say what a file is
        // allowed to DO, not which command it happens to serve, so the names
        // survive new commands joining the set. Their patterns, however, are
        // explicit brace enumerations rather than a `commands/database/**`
        // directory — deliberately, because a directory element ADMITS A NEW
        // MEMBER SILENTLY: drop a file in and it inherits database access with
        // no config change and nothing for a reviewer to notice. An enumeration
        // fails loudly instead — a new command that touches the database is red
        // until someone edits THIS file, which is a diff a reviewer reads
        // differently from a new command file. The maintenance cost (one brace
        // entry per new capability holder) IS the enforcement mechanism; do not
        // "simplify" it into a directory glob.
        //
        // ORDER IS LOAD-BEARING (in `boundaries/files` now, where the three are
        // categories): the narrow types must precede the `cli` catch-all category, or the
        // broader `src/cli/**/*` pattern claims their files first and they become silently
        // unreachable (the reason the api tier patterns precede the captured slug above).
        // The two narrow patterns are disjoint, so their order relative to each other does
        // not matter. `cli-database`, `cli-database-write` and `cli-library`: single files,
        // so file categories under `boundaries/files` below rather than elements.
        {
          type: 'cli',
          pattern: 'src/cli',
          partialMatch: false,
        },
        {
          // The cross-cutting half of the in-binary manual (ADR-035): typed
          // section manifests naming every `*.docs.md` fragment, plus the
          // workflow articles that belong to no single feature.
          //
          // DECLARED WITH ITS TREE, NOT BEFORE IT: `Boundary Pattern Liveness`
          // fails a pattern matching zero files, with no ignore list (ADR-035
          // D8). The `admin-config` entry below follows the same rule.
          //
          // No pattern above captures `src/docs/**`, so the position at the end
          // of the list is safe today; keep it after any pattern that would.
          type: 'docs-manifest',
          pattern: 'src/docs',
          partialMatch: false,
        },
        {
          // The operator console, as declarative config (ADR-035 D3, which
          // supersedes ADR-033 D1 in its LOCATION only): `app.ts`, a `config/`
          // tree of page declarations, and the assets those pages name.
          //
          // DECLARED WITH ITS TREE, for the reason the `docs-manifest` entry
          // above records.
          //
          // No pattern above captures `src/admin/**`: the tree is new and no
          // layer glob reaches it. The position at the end of the list is
          // therefore safe today; keep it after any pattern that would.
          type: 'admin-config',
          pattern: 'src/admin',
          partialMatch: false,
        },
        {
          // The installable library (ADR-035 A1): typed entries — a config
          // FRAGMENT plus metadata each — and the catalogue that lists them.
          // DATA, like `docs-manifest` and `admin-config`: nothing flows
          // through it and it is never on the boot path.
          //
          // Declared with the first entry, for the reason those two record.
          // No pattern above captures `src/library/**`; keep it after any
          // pattern that would.
          type: 'library-catalogue',
          pattern: 'src/library',
          partialMatch: false,
        },
      ],
      // FILE CATEGORIES — the single-file types, and the two directories that host them.
      //
      // Plugin v7 element descriptors match FOLDERS only (`partialMatch: false`
      // expands a pattern to `<pattern>/**/*`), so a type naming ONE file cannot
      // be an element any more. Each such type is a file category here, and a
      // policy names it with `fileType()` (`{ file: { categories } }`).
      //
      // A directory that HOSTS such a file (`src/infrastructure/layers`, `src/cli`)
      // also carries a catch-all category of its own name, declared AFTER its
      // children. With `files-single-match` the first matching category wins —
      // exactly the first-match ordering the v6 `mode: 'file'` elements had — and a
      // policy names the host with `hostType()` (`{ element, file: { categories } }`),
      // so `app-layer.ts` is NOT an `infrastructure-layer` to any rule even though
      // it sits in that element's folder. ORDER IS LOAD-BEARING: a host category
      // above its children swallows them.
      'boundaries/files': [
        // App root — the whole-app files only (`name.ts`, `description.ts`,
        // `version.ts`, `requires-*.ts`, the manifest `index.ts`, and the four
        // `app-*.ts` helpers). One directory level, never deeper: the
        // `*.{ts,tsx}` is what keeps this disjoint from `domain-feature` below,
        // so the two need no ordering between them.
        {
          category: 'domain-app-root',
          pattern: 'src/domain/models/app/*.{ts,tsx}',
        },
        // `app-layer.ts` gets its OWN type, declared before the `layers/**`
        // catch-all (order is load-bearing — the catch-all would claim it
        // otherwise). It is not just another composition helper: it merges the
        // auth engine, the database, the server factory, the CSS compiler, the
        // static-site generator and the cron scheduler into one Layer, so
        // importing it drags the entire runtime in. `createAppLayer(...)` is
        // called as an ARGUMENT expression on the boot path (`src/index.ts` →
        // `Effect.provide(createAppLayer(...))`), i.e. it runs while the
        // program VALUE is being built, before any Effect executes. An app that
        // dies there never reaches its migration phase, so it could never apply
        // the migration that would fix it. Recovery commands must stay
        // reachable when that happens, which means never importing this module
        // statically.
        //
        // Zero ripple when this was split out: `src/index.ts` is its only
        // importer in the whole repo, and `src/index.ts` matches no element
        // (a separate, unfixed registration hole — see the report).
        {
          category: 'infrastructure-app-layer',
          pattern: 'src/infrastructure/layers/app-layer.ts',
        },
        { category: 'infrastructure-layer', pattern: 'src/infrastructure/layers/**/*' },
        {
          category: 'presentation-api-composition',
          pattern: 'src/presentation/api/compose-api-routes.ts',
        },
        {
          category: 'presentation-api-client',
          pattern: 'src/presentation/api/client.ts',
        },
        // ==========================================
        // ENTRY POINT - `src/index.ts`
        // ==========================================
        //
        // The library/runtime entry: `start`, `build`, `createAdmin`, and the
        // public type re-exports. It is a COMPOSITION ROOT and its allow-list is
        // correspondingly wide — see the rule below for what that does and does
        // not buy.
        //
        // It matched no element until now, which mattered more here than
        // anywhere else in this batch: `src/index.ts` is the ONLY importer of
        // `src/infrastructure/layers/app-layer.ts` in the whole repo, and
        // `infrastructure-app-layer` was split into its own element precisely so
        // that `createAppLayer` imports would be visible. With the importer
        // unmatched, that split governed nothing — the single edge it existed to
        // watch was skipped, and so was the `cli -> @/index` hop that reaches it.
        //
        // The pattern is the exact file, not `src/*.ts`: `src/index.ts` is the
        // only file at that level today, and a glob would silently adopt the
        // next one added beside it.
        {
          category: 'app-entrypoint',
          pattern: 'src/index.ts',
        },
        {
          // MAY OPEN THE DATABASE — reads plus DDL, and nothing else.
          //
          // `app-prelude.ts` is the shared seam (`applyDatabaseMigrations` ->
          // `runMigrations` + `initializeSchema`), extracted from `seed.ts` so
          // one copy carries the fix. `migrate*.ts` is `sovrium migrate` and its
          // report formatter, which additionally read the migration journal, the
          // preflight report and the dry-run plan. `advise.ts` is
          // `sovrium advise --database`, which reads table statistics
          // read-only (SQLite opened readonly, PostgreSQL in a READ ONLY
          // transaction, never ANALYZE); it is named EXACTLY, not `advise*`,
          // so a future `advise-<anything>.ts` does not inherit the database.
          //
          // Deliberately NOT granted `infrastructure-layer` or
          // `infrastructure-storage`. The whole point of `sovrium migrate` is
          // that it reaches the DATABASE without reaching the RUNTIME: it has to
          // stay usable on an instance whose schema is precisely what is broken.
          // Widening this to the runtime layers would silently retire that
          // guarantee.
          category: 'cli-database',
          pattern: 'src/cli/commands/{app-prelude*,migrate*,advise}.ts',
        },
        {
          // MAY OPEN THE DATABASE **AND** WRITE ROWS THROUGH THE TABLE RUNTIME.
          //
          // The `sovrium seed` family, and the only part of the CLI needing it:
          // `runTableProgram` from `table-layer` to insert records, and
          // `StorageServiceLive` to resolve `@asset:file` references. A strictly
          // larger capability than `cli-database`, kept separate so `migrate`
          // cannot drift into it. The entry is named EXACTLY (`seed`, not
          // `seed*`): since the helpers moved into `seed/`, a prefix would only
          // grant the write capability to a future `seed-<anything>.ts` beside
          // the entry without a diff here.
          category: 'cli-database-write',
          pattern: 'src/cli/commands/{seed,seed/*}.ts',
        },
        {
          // The `sovrium library` verb and its helpers (ADR-035 A1.3) — the
          // only CLI files that may reach the library catalogue. Declared
          // BEFORE `cli`, which would otherwise claim them.
          category: 'cli-library',
          pattern: 'src/cli/commands/{library,library/*}.ts',
        },
        { category: 'cli', pattern: 'src/cli/**/*' },
      ],
      'boundaries/files-single-match': true,
    },
    rules: {
      // Every file under `boundaries/include` must match an element pattern.
      //
      // ON, at zero. See the long note beside `boundaries/ignore` above. What
      // this rule buys that `boundaries/dependencies` cannot: an unmatched file
      // is SKIPPED by every dependency rule, so a new tree that no element
      // claims is not "allowed" — it is unexamined, and reports green for
      // exactly as long as nobody notices.
      //
      // `**/*.test.ts` and the spec extensions are already excluded by
      // `boundaries/ignore`, so this does not ask for a test's element type.
      'boundaries/no-unknown-files': 'error',
      'boundaries/dependencies': [
        'error',
        {
          default: 'disallow',
          // v7 folder elements make every import between two files of ONE folder
          // element an "internal" dependency, which the rule skips by default. The
          // v6 `mode: 'file'` elements made each file its own element, so every one
          // of those imports was checked; `checkInternals` keeps it that way.
          checkInternals: true,
          // `policies`, the plugin-v7 name of the option v6 called `rules`. The
          // old key still works and prints "The 'rules' option is deprecated"
          // on every lint run; the next major drops it.
          policies: [
            // ==========================================
            // DOMAIN LAYER - STRICT FEATURE ISOLATION
            // ==========================================

            // App root — composes the feature models into `AppSchema`.
            //
            // This is the ONE domain element that may reach every slug, and it
            // has to be: `index.ts` imports all twenty-two of them, and the four
            // `app-*.ts` helpers (`app-json-schema`, `app-render-checksum`,
            // `app-content-parsing`, `app-excess-property-report`) each operate
            // on the whole decoded config rather than on one feature.
            {
              from: [fileType('domain-app-root')],
              allow: {
                to: [...ALL_DOMAIN_MODELS, t('domain-model-api'), t('domain-kernel')],
              },
              message:
                'App root violation: `src/domain/models/app/*.ts` composes the feature models — it may import any slug, the API contracts and the kernel, and nothing outside the domain.',
            },

            // EVERY feature model, isolated by slug.
            //
            // Two blanket allowances and nothing else:
            //
            //   1. A feature may import ITSELF (`SAME_FEATURE`), written once.
            //   2. A feature may import `auth`. The permission ladder is one
            //      vocabulary that nine slugs run their access checks through,
            //      and its home is `models/app/auth/`: `permissions`,
            //      `permission-evaluation` and `permission-evaluator-service`.
            //      Nine identical rows would have said less than this sentence.
            //
            // Everything else is a MEASURED row in `DOMAIN_CROSS_FEATURE_EDGES`,
            // each carrying the reason it exists. A new cross-feature import is
            // therefore a red build and a decision, not a silent widening.
            {
              from: [t('domain-feature')],
              allow: {
                to: [
                  SAME_FEATURE,
                  f('auth'),
                  fileType('domain-app-root'),
                  t('domain-model-api'),
                  t('domain-kernel'),
                  // Declared at a measured ZERO: the alternative is widening an
                  // allow list under deadline the first time a feature model
                  // raises a tagged error, which is how an allow list stops
                  // meaning anything.
                  t('domain-error'),
                  // `src/domain/`'s children are exactly {errors, kernel,
                  // models}.
                ],
              },
              message:
                'Feature isolation violation: a `src/domain/models/app/<slug>/` file may import its OWN slug, `auth`, the app root, the API contracts and the kernel. Any other slug needs a measured row in DOMAIN_CROSS_FEATURE_EDGES (eslint/boundaries.config.ts) with the reason it exists.',
            },

            // The measured cross-feature edges, one rule per row.
            ...DOMAIN_CROSS_FEATURE_EDGES.map((edge) => ({
              from: [f(edge.from)],
              allow: { to: [f(edge.to)] },
              message: `Feature isolation: \`${edge.from}\` -> \`${edge.to}\` is an allowed edge — ${edge.why}.`,
            })),

            // ONE measured edge out of the feature models and into the process
            // environment, and it is a deliberate single-source-of-truth:
            // `automations/actions/ai/provider.ts` spreads
            // `SUPPORTED_AI_PROVIDERS` from the `AI_PROVIDER` parser rather than
            // restating it. A hand-written literal can list a provider the engine
            // does not support, or omit one it does; deriving it makes that class
            // of drift unrepresentable.
            //
            // Do not read this as "automations may read the environment" — the
            // config schema borrows an ENUM, it does not resolve a variable.
            // Scoping it to the `automations` slug rather than to every feature
            // is what keeps that true: the rule names the one file's slug, so a
            // second feature reaching for a parser is a red build.
            {
              from: [f('automations')],
              allow: { to: [t('domain-model-process-env')] },
              message:
                'Automation model violation: the ONLY sanctioned reach into `models/process-env/` is the `AI_PROVIDER` enum that `actions/ai/provider.ts` spreads. A feature model must not resolve an environment variable.',
            },

            // ─── Env-var parsers (`src/domain/models/process-env/**`) ─────────────
            //
            // MEASURED, and this one is genuinely narrow: the 34 internal edges
            // plus exactly two outward reaches, both now in `domain-kernel`
            // (`sanitize/email-validation` from `auth.ts`,
            // `sanitize/redact-connection-url` from `database-dialect.ts`).
            // Nothing else. The omissions carry the
            // value — no `domain-app-root` (an env parser must not depend on
            // the app config schema; the whole point is that it resolves BEFORE
            // a config is loaded), no `domain-service`, no infrastructure, no
            // application. That was unconstrained until this rule existed.
            {
              from: [t('domain-model-process-env')],
              allow: {
                to: [t('domain-model-process-env'), t('domain-kernel')],
              },
              message:
                'Env parser violation: `src/domain/models/process-env/**` may import only its own siblings and `domain/kernel`. It resolves the process environment before any app config exists, so it must not depend on the config schema, services, or any outer layer.',
            },

            // ─── Seed-file schemas (`src/domain/models/seed/**`) ──────────
            //
            // Self-contained today: five files, five internal edges, and not a
            // single import out of the tree. The rule records that rather than
            // pre-authorising a widening, so the first outward reach is a red
            // build and a deliberate decision.
            //
            // ONE widening, stated: `domain-kernel`. A seed's `@user:<address>` reference
            // is an email address, and addresses are checked by the kernel's
            // `isValidEmail` (DEC-1740, `docs/architecture/patterns/kernel-parsers.md`),
            // never by a private pattern; the kernel is pure and depends on nothing, so
            // the tree stays free of every outer layer.
            {
              from: [t('domain-model-seed')],
              allow: { to: [t('domain-model-seed'), t('domain-kernel')] },
              message:
                'Seed model violation: `src/domain/models/seed/**` reaches only its own files and `domain/kernel` (the kernel email check). Adding another edge is a deliberate widening — justify it here rather than reflexively allowing it.',
            },

            // ─── Import models (`src/domain/models/import/**`) ────────────
            //
            // The mapping tables name the Sovrium vocabulary they map ONTO —
            // `FieldType` (tables), `Action` and `Trigger` (automations) — as
            // type imports from the app models. That, its own siblings and the
            // kernel is the whole reach: no services, no API contracts, no
            // outer layer.
            //
            // `domain-model-seed` is the one sibling tree it reaches (ADR-022
            // A14, the migration import): the co-located `*-service.ts` files
            // emit the seed files `sovrium seed` later loads, so they read the
            // seed format's own constants (`SEED_JSONL_THRESHOLD`,
            // `SeedJsonlHeaderSchema`, `SeedRecordSchema`) rather than
            // restating them. One-way: the seed rule above still allows the
            // seed tree nothing outside itself.
            //
            // Who reaches INTO this tree, all granted by name in their own
            // rules rather than through an aggregate: `domain-model-api` (the
            // report contract's enums), `cli` (via `CLI_ALLOWLIST`), the
            // use-cases, `application-port` and `infrastructure-egress`.
            {
              from: [t('domain-model-import')],
              allow: {
                to: [
                  t('domain-model-import'),
                  ...ALL_DOMAIN_MODELS,
                  t('domain-kernel'),
                  t('domain-model-seed'),
                ],
              },
              message:
                'Import model violation: `src/domain/models/import/**` may import only its own siblings, the app models (for the vocabulary it maps onto), the seed-file format it emits, and `domain/kernel`.',
            },

            // ─── Config types (`src/domain/models/config-types/**`) ───────
            //
            // Type-only views over the app models: `AppEncoded`, the action
            // union. Its own siblings and the app models are the whole reach;
            // `src/index.ts` (the `app-entrypoint`) is the one importer, granted
            // by name in its own rule.
            {
              from: [t('domain-model-config-types')],
              allow: { to: [t('domain-model-config-types'), ...ALL_DOMAIN_MODELS] },
              message:
                'Config types violation: `src/domain/models/config-types/**` may import only its own siblings and the app models it derives the public config types from.',
            },

            // ─── Tagged error types (`src/domain/errors/**`) ──────────────
            //
            // The pure tagged error classes every layer raises and matches on
            // (`CSSCompilationError`, `NotFoundError`, `ServerCreationError`,
            // ...), plus `create-tagged-error` and `driver-failure.ts`, which
            // reads the active dialect from `domain-model-process-env` to
            // classify a driver failure. Nothing else: an error that needs an
            // infrastructure type (`auth-error`, `lock-file-write-error`,
            // `startup-maintenance-error`) lives in the infrastructure area
            // that raises it and imports THIS tree, never the reverse. Keeping
            // that direction one-way is what the rule is for.
            {
              from: [t('domain-error')],
              allow: { to: [t('domain-error'), t('domain-model-process-env')] },
              message:
                'Domain error violation: `src/domain/errors/**` may import only its own siblings and the env parsers. An error that needs an infrastructure type belongs in the infrastructure area that raises it, which imports this tree, never the reverse.',
            },

            // Domain API contracts - Can import domain models (for type references) and domain utils
            {
              from: [t('domain-model-api')],
              allow: {
                to: [
                  ...ALL_DOMAIN_MODELS,
                  t('domain-model-api'),
                  t('domain-kernel'),
                  // Four measured edges, all the same shape as the automations
                  // one above: `health.ts` and `admin/footprint/overview.ts`
                  // build their response enums from `SUPPORTED_AI_PROVIDERS` /
                  // `AiEcoRouting` rather than restating them, so the published
                  // OpenAPI contract cannot drift from what `AI_PROVIDER`
                  // actually accepts. A borrowed enum, not a read of the
                  // environment.
                  t('domain-model-process-env'),
                  // One measured edge, the same shape: `import/import-report.ts`
                  // builds its tool/kind/domain enums from `import-source.ts`
                  // rather than restating them. A borrowed enum.
                  t('domain-model-import'),
                ],
              },
              message:
                'Domain API contract violation: Can only import domain models and domain utils. Keep API schema definitions pure.',
            },

            // Domain kernel — the feature-free helpers, and the ONE domain
            // element whose reach is narrower than its neighbours'.
            //
            // `to: [kernel, error]` and nothing else. That is the whole
            // definition: a kernel file is one that needs no feature concept to
            // do its job, so the way to keep the topic list bounded is to make
            // "I need a model" a LINT ERROR rather than a judgement call. The
            // ten topics are frozen in `eslint/layout.ts`; the allow list is
            // what makes the freeze hold.
            //
            // `domain-error` is in, and it is the only concession: a kernel
            // helper that fails needs a tagged error to fail WITH, and
            // `domain-error`'s own rule (`to: [domain-error,
            // domain-model-process-env]`) cannot reach back here, so the edge
            // stays one-way by construction.
            //
            // Note that the kernel holds NO error-raising file: each one either
            // returns a value or throws a plain `Error`. The edge is declared
            // because the alternative is widening a "kernel imports nothing"
            // rule under deadline, which is how an allow list stops meaning
            // anything.
            {
              from: [t('domain-kernel')],
              allow: { to: [t('domain-kernel'), t('domain-error')] },
              message:
                'Domain kernel violation: `src/domain/kernel/**` may import ONLY other kernel topics and `domain/errors`. A helper that needs a model, a feature schema or an API contract is not feature-free, so it belongs in `domain/models/app/<slug>/` rather than in a kernel topic. Adding its dependency to this list instead is how `utils/` came back.',
            },

            // ==========================================
            // APPLICATION LAYER - USE CASES
            // ==========================================

            // Use cases - domain + ports + other application + a NAMED subset of
            // infrastructure (see APPLICATION_INFRASTRUCTURE_ALLOWLIST above).
            {
              from: [...ALL_USE_CASES],
              allow: {
                to: [
                  // All domain
                  ...ALL_DOMAIN,
                  // Seed-file schemas. Named HERE rather than in `ALL_DOMAIN`
                  // because exactly two element types reach them —
                  // `application-use-case` (`seed/seed-plan.ts`,
                  // `seed/seed-values.ts`) and `cli-database-write` — and a tree
                  // with two consumers does not belong in an aggregate spread
                  // into a dozen rules.
                  t('domain-model-seed'),
                  // `sovrium import` models (ADR-022 A14, the migration
                  // import), named for the same reason as the seed schemas:
                  // `use-cases/import/**` orchestrates a migration over the
                  // snapshot manifest and the mapping tables. Kept out of
                  // `ALL_DOMAIN` so the render tree and the API routes do not
                  // gain a tree they have no use for.
                  t('domain-model-import'),
                  // Application layer
                  t('application-port'),
                  t('application-error'),
                  // Other use cases
                  ...ALL_USE_CASES,
                  // Infrastructure — enumerated, NOT blanket
                  ...APPLICATION_INFRASTRUCTURE_ALLOWLIST,
                ],
              },
              message:
                'Use case violation: application logic must not reach infrastructure for BEHAVIOUR. Depend on a port in src/application/ports/ instead. Naming an infrastructure Layer at a composition seam is fine; the allowed infrastructure areas are enumerated in APPLICATION_INFRASTRUCTURE_ALLOWLIST (eslint/boundaries.config.ts) — if the area you need is absent, add a port rather than widening the list.',
            },

            // Application ports - Can import domain + other ports (interface definitions)
            {
              from: [t('application-port')],
              allow: {
                to: [
                  ...ALL_DOMAIN,
                  t('application-port'), // Ports can reference other port interfaces
                  // `ports/services/migrated-pages.ts` (ADR-022 A14, the
                  // migration import): its interface takes an
                  // `ImportSnapshotManifest` and returns the pages section.
                  t('domain-model-import'),
                ],
              },
              message:
                'Port violation: Can only import domain models and other ports for interface definitions. Keep ports lightweight.',
            },

            // Application errors - Can import domain + use-cases + infrastructure (cross-cutting concern)
            {
              from: [t('application-error')],
              allow: {
                to: [
                  // Domain models + API + utils
                  ...ALL_DOMAIN_MODELS,
                  t('domain-model-api'),
                  t('domain-kernel'),
                  // `createTaggedError` — the constructor factory both
                  // `app-validation-error.ts` and `missing-required-env-var-error.ts`
                  // are built on. The application error tree is a CONSUMER of the
                  // domain error vocabulary, which is the direction the
                  // `domain-error` rule keeps one-way.
                  t('domain-error'),
                  // Application errors (error classes and handlers can import each other)
                  t('application-error'),
                  // Application use-cases (for error type imports)
                  ...ALL_USE_CASES,
                  // Infrastructure (for error type imports)
                  ...ALL_INFRASTRUCTURE,
                ],
              },
              message:
                'Application error violation: Error handlers are cross-cutting concerns. Can import domain models, use-case errors, and infrastructure errors.',
            },

            // ==========================================
            // INFRASTRUCTURE LAYER - STRICT PORTS PATTERN
            // ==========================================

            // Base infrastructure rule (all EXCEPT server) - domain + ports + other infra
            {
              from: [...INFRASTRUCTURE_WITHOUT_SERVER],
              allow: {
                to: [
                  ...ALL_DOMAIN,
                  t('application-port'), // ONLY ports, NOT use-cases
                  // Allow infrastructure services to import each other
                  ...ALL_INFRASTRUCTURE,
                  hostType('infrastructure-layer'),
                ],
              },
              message:
                'Infrastructure violation: Can only import domain, application/ports, and other infrastructure services.',
            },

            // `infrastructure-egress` → `sovrium import` models (ADR-022 A14,
            // the migration import). The fetch framework behind
            // `sovrium import fetch` (`egress/import/*.ts`: token from
            // env, `withFetchTimeout`, the retry schedule, 429/Retry-After,
            // resumable cursors, attachments) types the cursors and manifest it
            // persists with `ImportSnapshotCursor` / `ImportSnapshotManifest`.
            // Granted to egress ALONE, additively, rather than through the base
            // rule above: no other infrastructure area reads a snapshot.
            {
              from: [t('infrastructure-egress')],
              allow: { to: [t('domain-model-import')] },
              message:
                'Only infrastructure/egress (the `sovrium import fetch` framework) may reach `src/domain/models/import/**` from the infrastructure layer.',
            },

            // `assets/admin-mounts.ts` — ONE file, path-scoped.
            //
            // The file resolves the operator console's embedded mount list once
            // at boot, through `buildEmbeddedAppMounts` /
            // `resolveScopedMountApp` in
            // `application/use-cases/admin/embedded-app-mount.ts`. It sits
            // beside `admin-preset.ts` — the embedded artifact it decodes,
            // which is the right home — and `infrastructure-assets` falls under
            // the base rule above, where use-cases are closed.
            //
            // So the edge did not appear; only the allowance covering it did.
            // It is re-granted by path rather than by type, because opening
            // `infrastructure-assets` would hand the use-case layer to the
            // codemirror plugin, the embedded runtime manifest and every other
            // artifact decoder in the area — a leaf area that must stay one.
            //
            // The alternative is to invert it, as `register-agent-schedules.ts`
            // does: have the caller pass the resolved mounts in. That is the
            // better ending.
            {
              from: [
                {
                  element: { type: 'infrastructure-assets' },
                  file: { path: 'src/infrastructure/assets/admin-mounts.ts' },
                },
              ],
              allow: { to: [t('application-use-case')] },
              message:
                'admin-mounts.ts resolves the console mount list at boot through application/use-cases/admin/embedded-app-mount.ts. Path-scoped: no other infrastructure/assets file may reach a use-case.',
            },

            // `assets/embedded-manual-live.ts` — ONE file, path-scoped: the
            // Live of the `EmbeddedManual` port (ADR-035 A6), which hands an
            // agent's `manual.search` / `manual.read` tools the section
            // registry and the fragment bodies of the manual the binary ships.
            //
            // Why a port and not a second consumer edge. D8 granted
            // `cli-command -> docs-manifest` for `sovrium docs`, but an agent
            // turn runs in the application layer, inside a server that an
            // in-process test boots without ever passing through the CLI. So
            // the registry has to be reachable from the runtime's own Layer
            // graph, and the application layer may not reach infrastructure for
            // behaviour (reading the embedded payload is behaviour). The port
            // carries the read; this file is its only implementation.
            //
            // Why this edge is safe to grant. `src/docs/**` imports nothing but domain
            // schemas, `effect` and `*.docs.md` fragments (tests excluded), so
            // infrastructure gains no reach into the application layer through it.
            // Path-scoped rather than by type for the reason the `admin-mounts.ts` entry
            // gives: every other `assets/` file stays a leaf that cannot name the manual.
            //
            // The registry must stay OFF the boot path: the Live reaches it with `await
            // import()` only, and `embedded-docs-boot.test.ts` fails a static import
            // (`boundaries` reports both spellings alike, so this rule cannot).
            {
              from: [
                {
                  element: { type: 'infrastructure-assets' },
                  file: { path: 'src/infrastructure/assets/embedded-manual-live.ts' },
                },
              ],
              allow: { to: [t('docs-manifest')] },
            },

            // Infrastructure scheduling — composition root that wires the
            // automation use case into the live cron scheduler's callback.
            // Mirrors `infrastructure-server`'s use-case allowance because
            // the cron scheduler IS the boot-time wiring layer for cron
            // triggers (analogous to how route-setup wires HTTP triggers).
            {
              from: [t('infrastructure-scheduling')],
              allow: {
                to: [
                  ...ALL_DOMAIN,
                  t('application-port'),
                  t('application-use-case'), // Fallback type for `automations/run-cron-automation`
                  ...ALL_INFRASTRUCTURE,
                  hostType('infrastructure-layer'),
                ],
              },
              message:
                'Infrastructure scheduling: Can import domain, ports, use-cases (automation runners), and other infrastructure for cron callback wiring.',
            },

            // Infrastructure server - extends base with use-cases + presentation (route wiring)
            {
              from: [t('infrastructure-server')],
              allow: {
                to: [
                  ...ALL_DOMAIN,
                  t('application-port'), // ONLY ports, NOT use-cases
                  // Exception: analytics use cases for purge middleware
                  t('application-use-case'), // Fallback type for analytics use cases
                  // Exception: auth use cases (admin invitation flow) — the
                  // route-setup wiring sits in infrastructure-server but the
                  // pure invitation logic belongs in the application layer.
                  t('application-use-case-auth'),
                  // Exception: server use cases (live SEO routes) — the
                  // /sitemap.xml + /robots.txt route-setup wiring lives in
                  // infrastructure-server but reuses the pure XML/policy
                  // generators in application/use-cases/server (shared with the
                  // `sovrium build` static-generation path). Same rationale as
                  // the auth exception above.
                  t('application-use-case-server'),
                  // Allow infrastructure services to import each other
                  ...ALL_INFRASTRUCTURE,
                  hostType('infrastructure-layer'),
                  // NO PRESENTATION TYPE.
                  //
                  // HTTP handling lives in one layer: the route chain is
                  // `presentation/api/compose-api-routes.ts`.
                  //
                  // What survives is three files with one import each, and they
                  // are named by path in the transitional rule below rather
                  // than re-opening the type. Do not restore a type-level
                  // allowance here to "unblock" a new file: a server file that
                  // needs a presentation helper is a file in the wrong layer,
                  // or it is a composition root, and there are exactly three of
                  // those (`compose-hono-app.ts` and the two renderer layers),
                  // each pinned by path.
                ],
              },
              message:
                'Infrastructure server: Can import domain, ports, use-cases (analytics, auth), and other infrastructure. NOT presentation — HTTP lives in `src/presentation/api/`.',
            },

            // The composition roots: the ONLY infrastructure files that may
            // import presentation, pinned by path rather than by type.
            //
            // `compose-hono-app.ts` assembles the Hono app out of the chain,
            // the middleware and the route-setup mounts; the two renderer
            // layers are the port inversion that wires `renderToString` into
            // `PageRenderer` / `FormRenderer`. All three are declared in
            // `PINNED` (`eslint/layout-policy.ts`), and `eslint/layout.test.ts`
            // asserts each one exists on disk.
            //
            // Path-scoped for the reason recorded on the `domain-runtime` rule
            // above: `t('infrastructure-server')` would open every file under
            // `src/infrastructure/server/**` to the presentation tree.
            {
              from: [
                {
                  element: { type: 'infrastructure-server' },
                  file: { path: HONO_COMPOSITION_ROOT },
                },
                { element: { type: 'infrastructure-layer' }, file: { path: PAGE_RENDERER_LAYER } },
                { element: { type: 'infrastructure-layer' }, file: { path: FORM_RENDERER_LAYER } },
              ],
              allow: {
                to: [
                  t('presentation-api'),
                  fileType('presentation-api-composition'),
                  t('presentation-api-middleware'),
                  t('presentation-api-runtime'),
                  t('presentation-api-openapi'),
                  t('presentation-render'),
                ],
              },
              message:
                'Composition root: compose-hono-app.ts and the two renderer layers are the only infrastructure files that may import presentation.',
            },

            // The rule above is the WHOLE of infrastructure -> presentation.

            // The scheduler takes its fire callback as a parameter, and the composition
            // root above supplies it, so no infrastructure file names the `agents` slug.

            // The SECOND composition root, and the only file outside
            // `src/index.ts` allowed to reach `infrastructure-app-layer`.
            //
            // WHY THE EDGE IS LEGITIMATE. The `ServerInstance` owns the domain
            // `ManagedRuntime`: `createServer` builds
            // `ManagedRuntime.make(createAppLayer(app.auth))` ONCE, threads the resolved
            // context to route setup as a parameter, and disposes it in
            // `createStopEffect`. That makes `domain-runtime.ts` a composition root beside
            // `src/index.ts` BY DECISION, not by drift —
            // `docs/infrastructure/framework/effect.md` → "Runtime and lifecycle" explains
            // it. The two alternatives are worse: making `app-layer.ts` a decorative
            // re-export moves the import without changing who reaches the runtime, and
            // composing a second whole-runtime Layer inside `infrastructure/server`
            // composes the runtime twice.
            //
            // WHY IT IS ITS OWN RULE, PATH-SCOPED. `fileType('infrastructure-app-layer')`
            // in the broad `infrastructure-server` allowance above would open
            // `createAppLayer` to every file under `src/infrastructure/server/**`,
            // which is exactly what splitting `app-layer.ts` into its own file-mode
            // element exists to prevent — importing it drags the entire runtime in, which
            // can deadlock the boot when it happens on a recovery path (see the element
            // declaration above). `path` is an element-selector matcher the plugin
            // supports natively (v6, `BaseElementSelectorData.path`); the element stays
            // file-mode on both sides, so this permits exactly ONE edge and a second
            // server file importing `createAppLayer` still fails with the generic "no rule
            // allowing ... infrastructure-server to infrastructure-app-layer".
            //
            // A `message:` on an allow rule never reaches the developer — a
            // fall-through reports the plugin's generic text — so the guidance
            // for whoever hits this lives here: do NOT widen the `path`. Route
            // the new need through the runtime `createServer` already owns
            // (`provideDomain`, re-exported via
            // `src/infrastructure/logging/request-effect.ts`), or make the case
            // for a third composition root explicitly.
            {
              from: [
                {
                  element: { type: 'infrastructure-server' },
                  file: { path: SERVER_DOMAIN_RUNTIME },
                },
              ],
              allow: { to: [fileType('infrastructure-app-layer')] },
              message:
                'Server domain runtime: the ServerInstance owns the domain ManagedRuntime, so this one file composes createAppLayer.',
            },

            // Infrastructure layers - Special case, can import all infrastructure for Effect Layer composition
            //
            // `infrastructure-app-layer` shares this rule on the FROM side: it
            // was split out of `infrastructure-layer` purely to restrict who may
            // import IT, not to change what it may import. Omitting it here
            // would have re-opened, for one file, exactly the registration hole
            // this change closes for `src/cli/**`.
            {
              from: [hostType('infrastructure-layer'), fileType('infrastructure-app-layer')],
              allow: {
                to: [
                  ...ALL_DOMAIN,
                  t('application-port'),
                  ...ALL_INFRASTRUCTURE,
                  hostType('infrastructure-layer'), // Allow layers to import other layers for composition
                  // Presentation rendering: Layer wiring (ports/adapters pattern)
                  // Infrastructure Layers act as composition roots that wire presentation
                  // rendering functions into application port interfaces (e.g., PageRendererLive).
                  // Seven edges, all from the two pinned
                  // renderer layers: `render/page/{render-page,render-error-pages,
                  // render-rss-feed}`, `render/resolve/data-source-resolver`, and
                  // `render/forms/{form-renderer,form-closed-renderer,form-prefill-resolver}`.
                  t('presentation-render'),
                ],
              },
              message:
                'Infrastructure layer composition: Can import domain, ports, all infrastructure services, and presentation rendering for Effect Layer composition.',
            },

            // ==========================================
            // PRESENTATION LAYER
            // ==========================================

            // ── the HTTP surface ──────────────────────────────────────────
            //
            // One rule for every `api/<slug>/` file. The `to:` list holds
            // measured edges only — see the label on `infrastructure-export`.
            // Four areas are OUT (ADR-072, stage C): `infrastructure-auth` (a
            // type-kind rule below) and `-storage`, `-realtime`, `-ai` (refused
            // outright below; the routes reach them through ports).
            //
            // The narrowing that matters is on the presentation side. A slug
            // may reach ITSELF ({@link SAME_API_SLUG}), the three structural
            // directories, and the SSR tree — but NOT a sibling slug. That is
            // what stops `tables` from quietly growing an import of
            // `realtime/presence-handlers.ts`, and it is the rule that decides
            // two placements: `subscribe-handlers.ts` is in `tables` because it
            // is chained at `/api/tables/:id/subscribe`, and
            // `favorites`/`recent`/`user-entity-lists` are in `search` together
            // because they share one parser.
            {
              from: [t('presentation-api')],
              allow: {
                to: [
                  ...ALL_DOMAIN,
                  t('application-port'), // Port types (Session, repository interfaces)
                  ...ALL_USE_CASES,
                  t('application-error'),
                  t('infrastructure-database'), // Composition root: routes provide Live layers to Effect programs
                  t('infrastructure-connections'), // Composition root: route effect-runner provides OAuthStateStoreLive layer
                  t('infrastructure-automations'), // Composition root: route effect-runner provides AutomationRuntimeLayer (shared with CronSchedulerLive)
                  hostType('infrastructure-layer'), // Composition root: routes consume shared Layer composers (e.g. table-layer for TableLive + notifications + automations)
                  t('infrastructure-webhooks'), // Composition root: record-mutation routes fire table webhooks (triggerTableWebhooks)
                  // Outbound HTTP, and the whole of it: `validateOutboundUrl`,
                  // `withFetchTimeout`, `egress-retry`. Never a
                  // loopback rows reader for the renderer
                  // (`sovrium/no-loopback-read-in-render`, `Data Plan Coverage`).
                  //
                  // The fetcher does real network I/O. The edge is safe because nothing in
                  // `egress/` takes a Layer or holds a handle, so consuming it cannot smuggle a
                  // service into a route. It is not a strict leaf: `validate-outbound-url` and
                  // `follow-redirects` read the SSRF opt-ins from `process/security-posture` — a
                  // dependency-free env reader that routes are allowed directly on the next
                  // line, so the edge widens nothing. A path list here would have to name every
                  // egress file each slug may touch, and would go stale on the next row rather
                  // than on the next violation.
                  t('infrastructure-egress'),
                  t('infrastructure-process'), // `security-posture`, the sliding-window limiter and the one 429 envelope. NOT `infrastructure-server`, which stays closed to routes.
                  t('infrastructure-logging'), // Cross-cutting concern: structured logging (unified logger — same allowance as api-middleware/api-util)
                  t('infrastructure-forms'), // Process-local form/comment rate limiters.
                  // `admin/users-routes.ts` and `admin/admin-read-host.ts` stream a CSV through
                  // `export/csv-exporter`. It is a pure formatter — no I/O, no DI — and both
                  // sites are response shaping, which is the presentation side of the split by
                  // definition. Two files, and the alternative (a port for "join cells with
                  // commas") would be ceremony.
                  t('infrastructure-export'),
                  SAME_API_SLUG, // A slug reaches its own files — and no sibling's.
                  t('presentation-api-middleware'),
                  t('presentation-api-runtime'),
                  t('presentation-api-openapi'),
                  // The SSR tree: routes that render a page or a document
                  // fragment. THREE measured edges — `admin/admin-read-host.ts`
                  // -> `render/styling/class-provenance-report`,
                  // `admin/design-system-share-reader-routes.ts` ->
                  // `render/page/design-system-share-document`, and
                  // `auth/oauth-consent-routes.ts` ->
                  // `render/page/oauth-consent-document`.
                  t('presentation-render'),
                  // There is no `presentation-design` entry: no api file reads
                  // `presentation/design/`, so one here would govern an empty
                  // set.
                ],
              },
              message:
                'API violation: Can import domain, application use cases/ports, infrastructure layers (composition root), its OWN slug, and api/{middleware,runtime,openapi}. FORBIDDEN: a sibling slug, direct infrastructure query imports, and infrastructure BEHAVIOUR (auth by value, storage, realtime, AI limits): reach it through a port yielded by a use-case (docs/architecture/patterns/ports-for-route-behaviour.md).',
            },

            // `infrastructure-auth`, by TYPE only (ADR-072). A route may name an auth TYPE
            // for a value the composition root hands it (`import type { createAuthInstance
            // }`, twenty-odd files); a VALUE import is refused. `eslint-suppressions.json`
            // holds none, and none may be added
            // (`docs/architecture/patterns/ports-for-route-behaviour.md`).
            {
              from: [t('presentation-api')],
              allow: { to: [t('infrastructure-auth')], dependency: { kind: 'type' } },
            },
            // The refusal that names the fix. Disjoint from the rule above (a
            // value import never matches `kind: 'type'`), so its only effect is
            // the message a red lint prints instead of the plugin's default.
            {
              from: [t('presentation-api')],
              disallow: { to: [t('infrastructure-auth')], dependency: { kind: 'value' } },
              message:
                'A route imports infrastructure/auth by VALUE: that is auth behaviour reaching a route. Declare a port (a Context.Service in application/ports/) implemented in infrastructure/auth, provided at the composition root and yielded by a use-case; a route may still name an auth TYPE with `import type` (docs/architecture/patterns/ports-for-route-behaviour.md, ADR-072 D2).',
            },

            // Storage, realtime and AI: refused for every route, by value and by type, and
            // the message names the fix. Each capability is behind a `Context.Service`
            // port (ADR-072): `UploadSpools`, `UploadLedger`, `ImageVariantCache`,
            // `ImageTransformService`, `RealtimeChannels`, `LiveConnections`,
            // `OnlinePeople`, `AgentGuard`, `PersonAiRateLimiter`. The allow rule above
            // does not name these areas, so the plugin would refuse them anyway; this rule
            // exists for its message. Test files are outside `boundaries`
            // (`boundaries/ignore`).
            {
              from: [t('presentation-api')],
              disallow: {
                to: [
                  t('infrastructure-storage'),
                  t('infrastructure-realtime'),
                  t('infrastructure-ai'),
                ],
              },
              message:
                'A route reaches infrastructure/{storage,realtime,ai} for behaviour (a cache to evict, a channel to join, a rate limit to charge). Declare a port (a Context.Service in application/ports/), implement it in a *-live.ts, provide it at the composition root and yield it from the use-case the route calls; a live connection reads its realtime ports through requestRealtime(c) (docs/architecture/patterns/ports-for-route-behaviour.md, ADR-072 D2).',
            },

            // The measured exceptions to "no sibling slug", one rule per row.
            // See {@link API_CROSS_SLUG_EDGES} for what each one is and why the
            // helper could not simply be moved.
            //
            // A row carrying `fromPath` narrows to that ONE file. The `tables
            // -> agents` edge has two files in `api/tables/`, and a slug-only
            // rule would give the permission to the whole directory without
            // anybody deciding to.
            ...API_CROSS_SLUG_EDGES.map((edge) => ({
              from: [
                edge.fromPath === undefined
                  ? a(edge.from)
                  : { ...a(edge.from), file: { path: edge.fromPath } },
              ],
              allow: { to: [a(edge.to)] },
              message: `Measured cross-slug edge (${edge.from} -> ${edge.to}${edge.fromPath === undefined ? '' : `, ${edge.fromPath.split('/').pop()} only`}): ${edge.why}.`,
            })),

            // API middleware - Can import domain, application errors/use-cases/ports, other middleware, logging
            {
              from: [t('presentation-api-middleware')],
              allow: {
                to: [
                  ...ALL_DOMAIN_MODELS,
                  t('domain-model-api'),
                  t('domain-kernel'),
                  t('domain-error'), // `validation.ts` re-exports the field-rule refusals (`FieldValidationError` & co.) that live in `domain/errors/field-rule-error.ts`; an inward edge, as for every other `presentation-api` tier
                  t('application-port'), // Port types (Session, service interfaces)
                  t('application-error'),
                  t('application-use-case'), // Middleware may enrich context via application services
                  t('infrastructure-logging'), // Cross-cutting concern: structured logging
                  t('infrastructure-process'), // `ai-anon-rate-limit.ts` / `api-ip-ceiling.ts` build on `sliding-window-limiter`; `data-api-cors.ts` / `cross-site-request-guard.ts` read the security posture. (The 429 envelope is in `api/runtime/rate-limit-response.ts`.)
                  // `infrastructure-auth` is NOT here: it has a rule of its own
                  // below (`kind: 'type'`); the signing-session seal is
                  // behind the `SigningSessionSeal` port.
                  t('domain-model-process-env'), // One edge: `client-ip.ts` reads `parseTrustedProxyHops` (TRUSTED_PROXY_HOPS) to decide how far down X-Forwarded-For to trust
                  t('presentation-api-middleware'),
                  t('presentation-api-runtime'),
                  t('presentation-api'), // `api-auth-guards.ts` mounts the per-slug rate limiters it guards.
                ],
              },
              message:
                'API middleware violation: Can import domain models/errors, application ports/errors/use-cases, logging, and other middleware.',
            },
            // `infrastructure-auth`, by TYPE only (ADR-072): `import type {
            // createAuthInstance }` in `admin-route-guards.ts`, `api-auth-guards.ts`,
            // `design-system-bundle-guards.ts` and `mcp-client-guards.ts`, for the
            // parameter they receive, and no value import. A separate rule because
            // `dependency.kind` applies to the whole allowance.
            {
              from: [t('presentation-api-middleware')],
              allow: { to: [t('infrastructure-auth')], dependency: { kind: 'type' } },
            },
            // The refusal that names the fix, disjoint from the rule above.
            {
              from: [t('presentation-api-middleware')],
              disallow: { to: [t('infrastructure-auth')], dependency: { kind: 'value' } },
              message:
                'API middleware imports infrastructure/auth by VALUE: that is auth behaviour reaching a route tier. Declare a port (a Context.Service in application/ports/) implemented in infrastructure/auth, provided at the composition root (src/infrastructure/layers/app-services-layer.ts) and yielded where the middleware needs it; middleware may still name an auth TYPE with `import type` (docs/architecture/patterns/ports-for-route-behaviour.md, ADR-072 D2).',
            },

            // `api/middleware/` reaches NO infrastructure area by a path-scoped
            // exception — only the areas its own rules name (auth under `kind:
            // 'type'`). `request-guards.ts` reads the six sliding-window
            // accessors of `api/auth/`, a middleware -> slug edge covered by
            // this tier's own `t('presentation-api')` entry above.

            // The `api/` runtime tier: helpers TWO OR MORE slugs read.
            //
            // Deliberately narrow: domain, ports, logging, and its own tier. A
            // helper that needs a use-case or an infrastructure area is not a
            // runtime helper — it belongs to the slug that needs it, which is
            // why `agent-chat-env.ts` and `mcp-client-config.ts` are in `ai/`.
            // And a helper the application layer needs cannot live in
            // presentation: `query-cap-parsers.ts` is in
            // `domain/kernel/format/`.
            {
              from: [t('presentation-api-runtime')],
              allow: {
                to: [
                  ...ALL_DOMAIN,
                  t('application-port'), // Port types (Session, service interfaces)
                  t('infrastructure-logging'), // Cross-cutting concern: structured logging
                  t('presentation-api-runtime'),
                  t('presentation-api-middleware'),
                  // There is no `presentation-design` entry: no file under
                  // `api/runtime/` reads it.
                ],
              },
              message:
                'API runtime violation: Cannot import from Infrastructure layer (except logging). Use Application layer ports/use cases instead.',
            },

            // Document assembly. The whole `api/openapi/` tree is
            // domain-pure today — measured: zero `@/infrastructure` and zero
            // `@/presentation` specifiers across all twelve descriptor
            // helpers — and `routes.ts` is the one file in it that answers a
            // request, which is where the four non-domain entries come from.
            {
              from: [t('presentation-api-openapi')],
              allow: {
                to: [
                  ...ALL_DOMAIN,
                  t('application-port'),
                  t('infrastructure-logging'), // `routes.ts` logs a document-build failure.
                  t('infrastructure-process'), // `document.ts` stamps the running version into `info.version`.
                  // `infrastructure-auth` is NOT here: the auth instance arrives as a
                  // parameter, so the edge is a type and has its own rule below.
                  // `routes.ts` lazily imports `getUserRole` to gate the
                  // document behind an admin tier. Presentation -> application
                  // is the correct direction.
                  t('application-use-case'),
                  t('presentation-api'), // The 20 per-slug descriptors it assembles.
                  t('presentation-api-openapi'),
                  t('presentation-api-runtime'),
                ],
              },
              message:
                'API openapi violation: the document assembler composes per-slug descriptors; it does not reach infrastructure for behaviour.',
            },
            // The auth instance, by TYPE only: `routes.ts:22` writes `import type
            // { createAuthInstance }` to name the parameter the composition root
            // hands it. A separate rule because `dependency.kind` applies to the
            // whole allowance; a value import from `infrastructure/auth` here is
            // a lint error, which is what makes the claim true rather than said
            // (`Type-Only Allowance Truth` holds every such comment to this).
            {
              from: [t('presentation-api-openapi')],
              allow: { to: [t('infrastructure-auth')], dependency: { kind: 'type' } },
            },

            // The registry names twenty-one descriptor groups, each a
            // `presentation-api` slug (`mcpGroup` included, in
            // `api/mcp/openapi.ts`), so the rule above permits them all.

            // The api chain — a composition root, and the presentation-side
            // twin of `compose-hono-app.ts`.
            //
            // It names every `<slug>/routes.ts` in the one order Hono's RPC
            // type inference requires, and it names the infrastructure pieces
            // that order needs: the boot-state resets, the eco stack, the form
            // renderer layer, the avatar store. That is what a composition root
            // IS, and pretending otherwise would mean threading a dozen
            // parameters through `compose-hono-app.ts` to hide an import that
            // is already the honest description of the file.
            //
            // The narrowing is that there is exactly ONE such file, pinned by
            // path in `eslint/layout-policy.ts`. A second one is a design
            // change, not a widening.
            //
            // Its auth reach is by VALUE, on purpose: `compose-api-routes.ts:29`
            // imports `createAvatarProfileStore` from
            // `infrastructure/auth/better-auth/avatar-profile-store` and hands
            // the store to `chainAccountRoutes`, which is the composition root
            // providing an implementation to a route. Its two other auth imports
            // (`createAuthInstance`, `AuthRuntime`) are `import type`. The
            // `presentation-api` -> `infrastructure-auth` type-only rule does
            // not govern this file: it is its own element type, and this rule
            // is the one that decides it.
            {
              from: [fileType('presentation-api-composition')],
              allow: {
                to: [
                  ...ALL_DOMAIN,
                  t('application-port'),
                  ...ALL_USE_CASES,
                  t('application-error'),
                  ...ALL_INFRASTRUCTURE,
                  hostType('infrastructure-layer'),
                  t('presentation-api'),
                  t('presentation-api-middleware'),
                  t('presentation-api-runtime'),
                  t('presentation-api-openapi'),
                ],
              },
              message:
                'API composition root: the ONE chain of every `<slug>/routes.ts`. A second file needing this reach is a design change.',
            },

            // The RPC client. Type-level by construction — it reads the chain's
            // inferred `ApiType` and nothing else — and it is the only file in
            // `api/` an island may import, which is what the pin buys.
            {
              from: [fileType('presentation-api-client')],
              allow: {
                to: [
                  ...ALL_DOMAIN_MODELS,
                  t('domain-model-api'),
                  t('presentation-api'),
                  fileType('presentation-api-composition'),
                ],
              },
              message:
                'API client: reads the chain type. It is the one api/ file an island may import.',
            },

            // The neutral leaf: class recipes and tokens BOTH trees read.
            //
            // A recipe that needs anything but domain vocabulary is not a
            // recipe. MEASURED: every non-test edge out of this directory lands
            // in `domain/models/app/{design,tables,pages}`. The two test-only
            // edges that reach further (`component-floor.test.ts` ->
            // `infrastructure/css/generated-css-assets.generated`,
            // `resolve-classes.test.ts` -> `render/registry/`) need no entry,
            // because `boundaries/ignore` excludes `**/*.test.ts` — see {@link
            // RENDER_TO_ISLAND_DRAIN} for why that exclusion is recorded rather
            // than relied on silently.
            {
              from: [t('presentation-design')],
              allow: {
                to: [
                  ...ALL_DOMAIN_MODELS,
                  t('domain-model-api'),
                  t('domain-kernel'),
                  t('presentation-design'),
                ],
              },
              message:
                'Design leaf violation: `src/presentation/design/` may import domain models and itself, and nothing else. It is the ONE place both the SSR tree and the islands can reach; an import from either tree destroys that.',
            },

            // The ONE server-side rendering tree.
            //
            // The allow-list is measured. `infrastructure-server` is not on it:
            // `render-page.tsx` takes an injected `IslandBuilder` interface and the
            // implementation is supplied by `page-renderer-layer.ts`, which is PINNED as a
            // composition root.
            //
            // The three infrastructure entries are each a pure derivation with no DI, no
            // DB and no live handle — the markdown engine, the versioned stylesheet hash,
            // and the unified logger.
            {
              from: [t('presentation-render')],
              allow: {
                to: [
                  ...ALL_DOMAIN,
                  t('application-port'), // Port types (PageRenderResult, IslandBuilder, repository interfaces)
                  // Markdown SSR rendering: markdown-it engine + Shiki highlighter. Both
                  // are SSR-only HTML rendering utilities (no DI, no DB) called inline
                  // from `markdown-page-resolver.ts` during page composition.
                  t('infrastructure-markdown'),
                  // Versioned stylesheet URL: `versioned-css-path.ts` is a pure
                  // derivation (theme + candidates → 8-hex hash) the SSR renderers
                  // embed as the <link href>. Same shape as the markdown allowance.
                  t('infrastructure-css'),
                  t('infrastructure-logging'), // Cross-cutting concern: structured logging (SSR render diagnostics via unified logger)
                  t('presentation-render'), // The tree imports itself across its ten subdirectories
                  t('presentation-design'), // 111 measured edges: every class recipe the SSR side reads
                ],
              },
              message:
                'Rendering violation: FORBIDDEN to import from Infrastructure layer directly (except the three pure derivations: markdown, versioned-css-path, logging). Use Application layer ports for database access, and `src/presentation/design/` for shared class recipes.',
            },

            // ─── The render -> island pins ────────────────────────────────
            //
            // Eight path-pinned edges, not a directory allowance. Read this
            // before adding a ninth.
            //
            // WHAT IT BUYS. Some SSR surfaces must emit the markup a HYDRATED
            // island draws, not the placeholder the SSR skeleton draws — the
            // design-system catalog's field specimens are the first, because
            // the two genuinely differ (`long-text` is `input:text` in the
            // skeleton and `textarea` in the island, and the user only ever
            // looks at the second).
            //
            // WHAT IT COSTS, AND WHY IT IS A PATH PIN AND NOT AN ALLOWANCE ON
            // `presentation-render`. A static import of an island module runs
            // that module's SCOPE in the server process. One island touching
            // `window`/`document` at module scope is then a boot crash, not a
            // client-side error. Confining that hazard to named FILES is the
            // whole point; widening the parent rule would license it for every
            // one of the ~300 files in the SSR tree.
            //
            // THE RULES FOR A FILE HERE. Import islands for their RENDER
            // FUNCTIONS only, never for runtime behaviour; verify the island's
            // module scope is side-effect free before importing it; and return
            // a string plus an honest verdict about the fidelity, because an
            // SSR string of a component that loads itself on mount is that
            // component's placeholder, permanently.
            //
            // (Guidance lives in this comment rather than in each rule's
            // `message`, which a fall-through violation never prints — the
            // plugin reports its own generic text instead.)
            ...RENDER_TO_ISLAND_PINS.filter((pin) => pin.linted).map((pin) => ({
              // Entity selectors (`element` + `file`), not the flat `{ type, path }`
              // form: eslint-plugin-boundaries 7 converts a flat selector's `path`
              // to the ELEMENT path, which for a folder-mode element is the
              // directory, so a file-scoped pin written flat stopped matching
              // anything and its edges fell through to a violation.
              from: [{ element: { type: 'presentation-render' }, file: { path: pin.from } }],
              allow: {
                to: [{ element: { type: islandElementType(pin.to) }, file: { path: pin.to } }],
              },
              message: `Render -> island pin: ${pin.from.split('/').pop()} may import ONLY \`${pin.to}\`, and only for its render function. ${pin.why}`,
            })),

            // ─── The island tier ladder ───────────────────────────────────
            //
            // One rule per tier, each naming its OWN tier and the ones below
            // it. `runtime` is the floor and may reach only itself; `parts` is
            // the ceiling of the shared tiers; the per-component-type
            // directories sit above all three and are the only element that may
            // reach every one.
            //
            // AN UP-EDGE IS A LINT ERROR. With one `presentation-island` type
            // and a self-allowance, `runtime/x.ts` importing `parts/y.tsx`
            // would be as legal as the reverse, and "one tier below every
            // island that needs it" would stop being answerable.
            //
            // The `to:` lists below are otherwise IDENTICAL to the island rule
            // that follows, and the duplication is deliberate rather than
            // factored into a shared array: each list is the complete statement
            // of what one tier may reach, and a reader checking "may a hook
            // touch the API client?" should find the answer in the rule, not by
            // resolving a spread three screens away. The client-safety property
            // that matters (`ALL_DOMAIN_MODELS` rather than `ALL_DOMAIN`, so
            // `domain-model-process-env` stays out of the browser — standing
            // rule S4) is asserted four times here for the same reason.
            ...ISLAND_TIER_RULES,

            // React Islands - Can import domain models (types), presentation hooks/utils, and API client
            // Islands are client-side: no infrastructure, no application use-cases
            //
            // This is the TOP of the ladder — the per-component-type
            // directories, `admin/<surface>/`, and the flat `*-island.tsx`
            // entry points. It may reach all three tiers plus itself; no tier
            // may reach it.
            {
              from: [t('presentation-island')],
              allow: {
                to: [
                  ...ISLAND_REACHABLE_OUTSIDE,
                  // Sibling component-type directories. This is the one
                  // island-to-island edge the ladder does NOT rank: two
                  // component types reading each other (the record drawer inside
                  // the data table) is composition, not a tier violation.
                  t('presentation-island'),
                  // …and every tier below, which is all of them.
                  ...ISLAND_TIERS.map((tier) => t(islandTierType(tier))),
                ],
              },
              message:
                'Island violation: Client-side islands can only import domain types, other islands, the three island tiers, design recipes and the API client. No infrastructure or application layer imports.',
            },

            // `domain-model-process-env` is inside `ALL_DOMAIN` (which
            // `presentation-render` gets, for SSR-only reads) and outside
            // `ALL_DOMAIN_MODELS` (which `presentation-island` and `presentation-design`
            // get): standing rule S4. If a file that reads it is ever pulled into a client
            // chunk, the omission stops being protection, because a boundary rule cannot
            // see bundling.

            // ==========================================
            // CLI LAYER
            // ==========================================
            //
            // READ THIS BEFORE WIDENING EITHER RULE. A `message:` on an `allow`
            // rule does not reach the developer who trips it — a fall-through to
            // `default: 'disallow'` reports the plugin's generic "There is no
            // rule allowing dependencies from elements of type X to elements of
            // type Y". The guidance therefore lives here:
            //
            //   * If a command needs a new infrastructure area, first ask
            //     whether the work belongs in a use-case that already has a
            //     port. The CLI's job is argv parsing plus Layer wiring.
            //   * `infrastructure-app-layer` is closed to BOTH rules and must
            //     stay closed. See its element comment: it is the whole-runtime
            //     Layer, constructed as an argument expression on the boot path,
            //     and a recovery command that statically imports it dies exactly
            //     when it is needed.
            //   * Adding a type here is cheap to type and expensive to remove.
            //     Prefer a port.

            // ==========================================
            // ENTRY POINT
            // ==========================================
            //
            // `src/index.ts` is a composition root and this allow-list is wide,
            // so be precise about what registering it buys — the honest answer
            // is VISIBILITY, plus a ratchet. Specifically:
            //
            //   WHAT IT BUYS
            //   1. The edge `app-entrypoint -> infrastructure-app-layer` is now
            //      a governed, written-down dependency. It is the only such edge
            //      in the repo, and `infrastructure-app-layer` was split into its
            //      own element FOR it — with the importer unmatched, that split
            //      watched nothing. Deleting `fileType('infrastructure-app-layer')`
            //      below now turns the boot path red instead of changing nothing.
            //   2. A NEW infrastructure area reached from the entry point is a
            //      red build and a diff in this file, rather than a silent
            //      import. That is the whole ratchet.
            //   3. `cli -> app-entrypoint` is visible on the CLI side too, so
            //      the two-hop route from a recovery command to the whole-runtime
            //      Layer is legible in one place.
            //
            //   WHAT IT DOES NOT BUY — do not overclaim any of these:
            //   a. It does NOT protect the boot path. `createAppLayer(...)` is
            //      evaluated as an ARGUMENT expression, before any Effect runs. A
            //      boundary rule sees the IMPORT, never when the value is built.
            //   b. It does NOT make the CLI's laziness enforceable.
            //      `boundaries/dependencies` reports `await import(...)`
            //      identically to a static import (verified by probe), so no
            //      rule can express "may reach X only lazily". If
            //      `runtime/lazy-modules.ts` swapped `lazyImportIndex` for a static
            //      import tomorrow, this config would stay green.
            //   c. It does NOT, alone, close the entry point's invisible edges: a
            //      file matching no element is SKIPPED by every dependency rule,
            //      so `src/index.ts -> <unmatched file>` would be neither allowed
            //      nor denied, only unexamined.
            //
            //      `boundaries/no-unknown-files` is what closes them: it is ON at
            //      zero, so every edge out of the entry point is examined, and a
            //      new unmatched file is a lint error rather than a silent skip.
            {
              from: [fileType('app-entrypoint')],
              allow: {
                to: [
                  // Public type re-exports. The aggregate rather than the seven
                  // types actually named today: this file IS the library's type
                  // barrel, every domain model is pure, and forcing a config edit
                  // to re-export one more buys no safety.
                  ...ALL_DOMAIN_MODELS,
                  t('domain-model-process-env'), // `parseDatabaseDialectConfig` — picks the dialect before the server starts
                  t('domain-model-config-types'), // the public config types it re-exports (`sovrium.d.ts`)
                  t('domain-error'), // `ConfigRejectedError`, `isDatabaseUnreachable`
                  // Use-cases: ENUMERATED, not `...ALL_USE_CASES`. Only three of
                  // the seven are reached (`auth` for `createAdminAccount`,
                  // `server` for start/generate-static/search-index, and the
                  // fallback type for `schema/*`). config, database, routing and
                  // automation are closed — the entry point orchestrates a boot,
                  // it is not a second dispatcher.
                  t('application-use-case-auth'),
                  t('application-use-case-server'),
                  t('application-use-case'),
                  // The ports the boot reads. By VALUE for the three service tags it provides
                  // (`ProcessEnv`, `ServerEnv`, `ServerFactory`), by type for `ServerInstance`
                  // (the shape `start()` returns), `AuthDatabaseError` and `PasswordReset`. A
                  // port names no implementation, so either kind is in-layer.
                  t('application-port'),
                  // Infrastructure: five areas, each a boot-sequence step.
                  fileType('infrastructure-app-layer'), // `createAppLayer` / `createStaticBuildLayer` — see (1) and (a) above
                  t('infrastructure-crypto'), // `provisionRootSecret` before anything reads a secret
                  t('infrastructure-database'), // `runMigrations` on the boot path
                  t('infrastructure-logging'), // `formatRuntimeError`, `logDebug`
                  t('infrastructure-server'), // `installShutdownHandlers` (SIGTERM/SIGINT owner)
                ],
              },
              message:
                'Entry-point violation: `src/index.ts` wires the boot sequence. It may name the domain models it re-exports, the auth/server use-cases it runs, the one port whose type it returns, and the five infrastructure areas that make up a boot. A new area here is a widening of the boot path — justify it in eslint/boundaries.config.ts.',
            },

            // CLI commands - composition root: argv -> use-case -> Live Layer.
            {
              from: [hostType('cli')],
              allow: { to: [...CLI_ALLOWLIST] },
              message:
                'CLI violation: commands may import domain models/helpers, application use-cases, and the logging/utils/assets/server/schema/css infrastructure areas. Add a port rather than a new infrastructure area.',
            },

            // Database-capable CLI files — `app-prelude` (the shared
            // migrate+initialize seam), the `migrate` command and the read-only
            // statistics reader behind `advise --database`. They open the
            // database and nothing else: no table runtime, no storage, and above
            // all no `infrastructure-app-layer`. `sovrium migrate` exists to
            // bring a schema forward on an instance that cannot boot, so every
            // area it gains is an area that can stop it working exactly when it
            // is needed.
            {
              from: [fileType('cli-database')],
              allow: { to: [...CLI_DATABASE_ALLOWLIST] },
              message:
                'CLI database violation: `app-prelude`, `migrate` and `advise` may open the database, but must not reach the table runtime, storage, or the app layer — they have to work when the runtime does not.',
            },

            // Database-WRITING CLI files — the `sovrium seed` family. Strictly
            // larger than `cli-database`: it writes rows through the table
            // programs and resolves storage assets. Still NOT
            // `infrastructure-app-layer`.
            {
              from: [fileType('cli-database-write')],
              allow: {
                to: [
                  ...CLI_DATABASE_ALLOWLIST,
                  t('domain-model-seed'), // the seed-file schemas these three commands decode (`seed.ts`, `seed/load.ts`, `seed/write.ts`) — kept off `CLI_ALLOWLIST` so `migrate` and the other 20 CLI files cannot reach them
                  hostType('infrastructure-layer'), // `runTableProgram` from `table-layer`
                  t('infrastructure-storage'), // `StorageServiceLive` + `buildUploadStorageKey` for `@asset:file` seed references
                ],
              },
              message:
                'CLI database-write violation: only the seed commands may reach the table runtime and storage on top of the database. No other CLI file may.',
            },

            // The in-binary manual's manifests (ADR-035 D8). A manifest names
            // the schemas whose option tables its fragments expand, BY VALUE
            // rather than by name, so that deleting a schema fails `tsc` here
            // instead of at the moment a reader asks for the article. That is
            // the whole reason it needs the `CLI_ALLOWLIST` reach: the same
            // domain models `sovrium docs` itself may name.
            //
            // `admin-config` joins the reach in a SECOND rule below rather than
            // in this list, because it joins type-only and this one is not.
            {
              from: [t('docs-manifest')],
              allow: { to: [...CLI_ALLOWLIST] },
              message:
                'Docs manifest violation: `src/docs/` is DATA — typed manifests and prose. It may name the domain schemas its option directives expand and the use-cases that render them, and nothing wider. A manifest that needs a new area is a manifest doing work that belongs in a use-case.',
            },

            // The manual's manifests naming the console's own config TYPES
            // (ADR-035 D8), for the admin articles whose subject is a page
            // declaration. Type-only, so a manifest can describe the console
            // without the console's config becoming a runtime dependency of the
            // `sovrium docs` payload — the admin page INVENTORY is rendered
            // from the preset through `resolveAdminPresetApp()`, which is an
            // `infrastructure-assets` import and already allowed above.
            //
            // Kept as its own rule rather than folded into the `to` list above
            // for one reason: `dependency.kind` applies to the whole allowance,
            // so adding `admin-config` there would have made every one of the
            // ~20 `CLI_ALLOWLIST` areas type-only too, silently retracting the
            // by-value reach that rule exists to grant.
            {
              from: [t('docs-manifest')],
              allow: { to: [t('admin-config')], dependency: { kind: 'type' } },
            },

            // The SAME manifests naming PROSE rather than code, and the one
            // rule in this file keyed on the import SPECIFIER instead of on the
            // element it resolves to.
            //
            // ADR-035 places a fragment beside the code it documents, so a
            // `*.docs.md` arrives from whatever directory that code lives in.
            // `CLI_ALLOWLIST` covers `src/domain/models/app/**` and not the
            // route articles of `src/presentation/api/**`. `boundaries` types a
            // file by the directory it sits in, so a co-located fragment
            // inherits its NEIGHBOURS' element type and a manifest naming one
            // reads as reaching into that layer.
            //
            // Of the trees that hold fragments, `src/cli/commands/**`,
            // `src/domain/kernel/config-parsing/` and
            // `src/infrastructure/config/` all resolve to types already inside
            // `CLI_ALLOWLIST` and raise nothing; only `presentation-api` (slugs
            // `tables`, `mcp`) and `presentation-api-openapi` need this edge.
            //
            // Nothing crosses a boundary when it does. The import carries
            // `with { type: 'file' }` and resolves through the ambient
            // `declare module '*.docs.md'` shim to a PATH STRING; no value, no
            // type and no module of the target element is reachable from it.
            // Markdown has no dependency direction.
            //
            // So the allowance is keyed on `dependency.source` with NO `to`.
            // That is the whole of its narrowness, and it is why the obvious
            // alternative was refused: a `docs-manifest -> presentation-api`
            // edge by element TYPE would let a future manifest import a route
            // HANDLER, which is exactly what the rule above exists to keep out.
            // A `to` entry per directory is refused for the same reason plus a
            // second — the placement rule guarantees the next directory is
            // already on its way, so the list would never be finished.
            //
            // Rules are last-write-wins and a rule only produces a verdict when
            // it MATCHES, so this entry is silent on every `.ts` specifier and
            // the `CLI_ALLOWLIST` rule above still decides all of them.
            //
            // `**/*.docs.md` matches an alias or root-relative specifier and
            // deliberately does NOT match `./x.docs.md` or `../x.docs.md`:
            // micromatch will not cross a leading dot segment with `**`. A
            // relative fragment import is therefore refused rather than waved
            // through — fail-closed, and unreachable anyway under the repo's
            // path-alias convention.
            //
            // No `message`: this entry can only ever ALLOW, and a `message` on
            // an allow rule never reaches the developer.
            {
              from: [t('docs-manifest')],
              allow: { dependency: { source: '**/*.docs.md' } },
            },

            // The operator console (ADR-035 D8). TWO element types and nothing
            // else, TYPE-ONLY — which is what makes "the console is config
            // DATA, not a fifth home for logic" a property rather than a claim,
            // and it is the assertion `check-admin-config-only.ts` retired in
            // favour of this rule.
            //
            // Why type-only is the whole of it. The standalone binary loads
            // `src/admin/app.ts` with module specifiers left UNRESOLVED, so a
            // value import there is not a layering opinion — it is a config
            // that fails to load in the shipped product. A type import is
            // erased at transpile time and cannot be. Before the move that
            // property rested on the `sovrium` package specifier resolving to
            // types and nothing else; under `src/` the console names
            // `@/domain/models/app`, which exports values too, so the property
            // needed a rule to hold it up. This is that rule.
            //
            // `domain-app-root` is the barrel all 44 imports name today;
            // `domain-feature` is the slug directory underneath it, allowed so
            // that a page declaration may reach for a narrower schema module
            // without widening anything. Nothing else: not `application`, not
            // `infrastructure`, not `presentation`.
            //
            // The `message` is on the DISALLOW side by construction: this is an
            // allow rule, so a violation falls through to the plugin's generic
            // "no rule allowing …" text. That is why the reason is written here
            // rather than in a `message` that would never reach a reader.
            {
              from: [t('admin-config')],
              allow: {
                to: [fileType('domain-app-root'), t('domain-feature')],
                dependency: { kind: 'type' },
              },
            },

            // The self-edge, and it is a SEPARATE rule rather than a third
            // entry in the list above for the reason that list's own note
            // gives: `dependency.kind` applies to the whole allowance. Folding
            // `admin-config` in there would have made `app.ts` importing its
            // own page modules a type-only edge, which is the opposite of what
            // it does — it composes them BY VALUE into `pages[]`.
            //
            // Every file is its own element instance (v7 keeps it with
            // `checkInternals`): without this rule the sibling imports of
            // `app.ts` and `preview.ts` would be refused as `admin-config ->
            // admin-config`. Same-type is not same-element.
            {
              from: [t('admin-config')],
              allow: { to: [t('admin-config')] },
            },

            // `sovrium library` (ADR-035 A1.3). The CLI reach, plus the
            // library tree, plus its own siblings. This is the ONE rule that
            // lets a CLI file name the catalogue; the docs renderer's
            // path-scoped rule below is the only other. The laziness of both
            // is not something a boundary rule can see — `import()` is
            // reported like a static import — so it is held by
            // `src/infrastructure/assets/library-boot.test.ts`.
            {
              from: [fileType('cli-library')],
              allow: { to: [...CLI_ALLOWLIST, t('library-catalogue'), fileType('cli-library')] },
              message:
                'Library command violation: the `library` commands may reach what any CLI command reaches, plus the library catalogue. A new area here is a widening of the CLI — justify it in eslint/boundaries.config.ts.',
            },

            // The docs renderer projecting the catalogue into the manual's
            // `library` section, PATH-scoped for the reason the
            // `domain-runtime` allowance is: granting the whole `cli` type the
            // edge would hand it to `start.ts`.
            {
              // Entity selector for the same reason as the render -> island pins:
              // a flat `{ type, path }` names the element path under plugin v7.
              from: [
                { element: { type: 'cli' }, file: { path: 'src/cli/commands/docs-render.ts' } },
              ],
              allow: { to: [t('library-catalogue')] },
            },

            // `sovrium assist` (ADR-092 A3), the desktop app's builder for one
            // app window, PATH-scoped like the docs renderer above: granting
            // the `cli` type these two areas would hand the AI providers and
            // the person's machine to `start.ts` and every other verb.
            //
            // It is a stdio-only composition root, never HTTP: it reads keyed
            // JSON lines on stdin and answers on stdout. `infrastructure-ai`
            // because it is the one place that PROVIDES the AiService over
            // exactly the provider the person chose (`makeChosenProviderAiService`,
            // never env), checks the local model server before any chat
            // (`localModelVersion`, `listenerOwnerOf`) and supplies the agent
            // runtime's `AgentApprovalStoreLive`. `infrastructure-computer`
            // for the keyed desktop channel's pure framing helpers
            // (`createLineSplitter`, `keyMatches`, `isChannelKey`, ADR-115),
            // reused rather than recoded. Nothing else is granted: everything
            // the verb's other helpers name is already `CLI_ALLOWLIST`'s.
            //
            // ENUMERATED, NOT `assist*`, for the reason the `cli-database`
            // note gives: a prefix would hand both areas to a future
            // `assist-<anything>.ts` with no diff here. A helper that needs
            // either area joins the brace list. No gate reads a `file.path`
            // selector (`Boundary Pattern Liveness` covers element patterns
            // only), so a name dropped here must be dropped from the list.
            {
              from: [
                {
                  element: { type: 'cli' },
                  file: { path: 'src/cli/commands/{assist,assist-provider,assist-session}.ts' },
                },
              ],
              allow: { to: [t('infrastructure-ai'), t('infrastructure-computer')] },
            },

            // The library tree itself. Entries call `defineLibraryEntry` and
            // the catalogue imports every entry, so the self-edge is by VALUE
            // (the self-edge rule is what admits it: under v6 every file was its own
            // element, and under v7 `checkInternals` keeps an intra-folder import checked). The config shapes a fragment is typed
            // against are TYPE-ONLY, in a separate rule because
            // `dependency.kind` applies to a whole allowance. Nothing else: an
            // entry that needs to decode, fetch or compute has become code and
            // belongs in a use-case.
            {
              from: [t('library-catalogue')],
              allow: { to: [t('library-catalogue')] },
            },
            {
              from: [t('library-catalogue')],
              allow: {
                to: [fileType('domain-app-root'), t('domain-feature')],
                dependency: { kind: 'type' },
              },
            },
            {
              from: [t('library-catalogue')],
              allow: { dependency: { source: '**/*.docs.md' } },
            },
          ],
        },
      ],
    },
  },
] satisfies Linter.Config[]
