/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { printJournalError } from '@/infrastructure/logging/cli-output'
import { isConsoleDesignReference } from '../drift/walk'
import { templateSpecDirs } from '../template-names'
import { FileSystemService } from './file-system-service'
import { SLUG_TIER_ROWS } from './spec-mapping-slug-tiers'
import {
  affinityScore,
  orderRankedSpecs,
  pathTokens,
  type RankedSpec,
} from './spec-selection-order'

/**
 * Mapping rule for source-to-spec relationships
 */
interface SourceToSpecRule {
  readonly sourcePattern: RegExp
  readonly specPatterns: (match: RegExpMatchArray) => readonly string[]
  readonly globPatterns?: readonly string[]
  /**
   * Globs that depend on the source match — a template slug selects its own
   * spec directory and no other. For the two STATIC readers (reachability and
   * the glob-root check) this is called with every capture group set to `*`,
   * so `specs/templates/${slug}/**` reads as `specs/templates/*\/**`: the
   * whole family is reachable and its root is the literal `specs/templates`.
   */
  readonly matchGlobPatterns?: (match: RegExpMatchArray) => readonly string[]
}

/**
 * A match whose every capture group is `*` — what a `matchGlobPatterns` rule
 * declares when no concrete source path is in hand. Ten groups is far more
 * than any rule uses; an unused index is simply never read.
 */
const WILDCARD_MATCH = ['', ...Array.from({ length: 10 }, () => '*')] as unknown as RegExpMatchArray

/** Every glob a rule can emit for a static reader — see `matchGlobPatterns`. */
const declaredGlobs = (rule: SourceToSpecRule): readonly string[] => [
  ...(rule.globPatterns ?? []),
  ...(rule.matchGlobPatterns?.(WILDCARD_MATCH) ?? []),
]

/** The globs a rule emits for one concrete source match. */
const globsForMatch = (rule: SourceToSpecRule, match: RegExpMatchArray): readonly string[] => [
  ...(rule.globPatterns ?? []),
  ...(rule.matchGlobPatterns?.(match) ?? []),
]

/**
 * Spec Mapping Service Interface
 */
export interface SpecMappingService {
  /**
   * Get E2E spec files that should run based on a source file change
   * @param sourcePath - Path to the changed source file
   * @returns List of related spec file paths
   */
  readonly getSpecsForSource: (sourcePath: string) => Effect.Effect<readonly string[], never>

  /**
   * Get all E2E specs that should run based on a list of changed files
   * Handles both direct spec file changes and source file mappings
   * @param changedFiles - List of changed file paths
   * @returns List of spec file paths to run
   */
  readonly getSpecsToRun: (
    changedFiles: readonly string[]
  ) => Effect.Effect<readonly string[], never>

  /**
   * Check if any changed files require E2E tests
   * @param changedFiles - List of changed file paths
   * @returns Boolean indicating if E2E tests should run
   */
  readonly shouldRunE2E: (changedFiles: readonly string[]) => Effect.Effect<boolean, never>
}

/**
 * Spec Mapping Service Tag (for dependency injection)
 */
export const SpecMappingService = Context.Service<SpecMappingService>('SpecMappingService')

/**
 * Domain-model segment -> live spec directory.
 *
 * A table, not a path constructed from the source path: no `specs/app/`
 * directory exists, so a constructed one would fail the `fs.exists` guard and
 * select nothing.
 *
 * Every entry below was verified to (a) exist on disk and (b) exercise the
 * matching source subtree. Segments with no verified spec home — `env`,
 * `palette`, `systemSources` — are deliberately ABSENT rather than guessed: an
 * unmapped segment selects nothing, whereas a wrong mapping would give a
 * confident wrong answer.
 *
 * `ai` is NOT here and must not be added: a top-level directory under
 * `models/app/` is an `AppSchema` property, and `app.ai` is not one. Its files
 * are under `agents/` and `tables/`, both of which this table covers.
 */
const DOMAIN_MODEL_SEGMENT_SPECS: Readonly<Record<string, readonly string[]>> = {
  actions: ['specs/automations/actions/**/*.spec.ts'],
  admin: ['specs/admin/**/*.spec.ts'],
  agents: ['specs/ai/agents/**/*.spec.ts'],
  analytics: ['specs/analytics/**/*.spec.ts'],
  assets: ['specs/assets/**/*.spec.ts'],
  auth: ['specs/authentication/**/*.spec.ts'],
  automations: ['specs/automations/**/*.spec.ts'],
  buckets: ['specs/buckets/**/*.spec.ts'],
  components: ['specs/pages/**/*.spec.ts'],
  connections: ['specs/automations/connections/**/*.spec.ts'],
  // `consent*` so the banner spec beside `consent-choice` is picked up when it lands.
  consent: [
    'specs/pages/interactivity/consent*.spec.ts',
    'specs/analytics/**/*.spec.ts',
    'specs/pages/creating-pages/page-names-scripts-and-toast-configuration.spec.ts',
  ],
  // The DESIGN property, not the theming ENGINE. `models/app/design/` holds the DTCG token
  // schemas, the design-console component descriptors and the catalogue specimens, which is
  // what `specs/design-system/**` exercises — 62 specs. `specs/theming/**` is deliberately NOT
  // included: it drives the CSS compiler, and the rule for `^src/infrastructure/css/` below
  // already owns it. Two rules claiming one tier is how a selector table starts selecting the
  // whole suite for every change.
  design: ['specs/design-system/**/*.spec.ts'],
  forms: ['specs/forms/**/*.spec.ts'],
  glossary: ['specs/ai/glossary.spec.ts', 'specs/ai/edit-operations.spec.ts'], // FILE globs
  languages: ['specs/internationalization/**/*.spec.ts'],
  links: ['specs/links/**/*.spec.ts'],
  llms: ['specs/pages/llms-txt/**/*.spec.ts'],
  notifications: ['specs/automations/actions/notification.spec.ts'],
  pages: ['specs/pages/**/*.spec.ts'],
  postgres: ['specs/tables/table-advanced.spec.ts'], // a FILE glob, as `redirects`: one spec of tables/
  'read-models': ['specs/pages/data-loading/read-models/**/*.spec.ts'],
  // A FILE glob: no `specs/redirects/` tier exists, the contract is two siblings under
  // `specs/pages/`, and `specs/pages/**` instead would select 313 specs to cover 2.
  redirects: ['specs/pages/redirects*.spec.ts'],
  'shared-folders': ['specs/cli/multi-file-config.spec.ts'], // a FILE glob: the loader's criteria
  tables: ['specs/tables/**/*.spec.ts'], // no `theme`: a rule below points at its two tiers
}

/** The template tree (ADR-035 A4). */
const TEMPLATE_TREE = /^src\/templates\//

/**
 * Source-to-spec mapping rules
 * Maps source file patterns to corresponding E2E spec patterns
 */
const SOURCE_TO_SPEC_RULES: readonly SourceToSpecRule[] = [
  // Domain models -> the live spec tier for that schema segment.
  ...Object.entries(DOMAIN_MODEL_SEGMENT_SPECS).map(([segment, globPatterns]) => ({
    sourcePattern: new RegExp(`^src/domain/models/app/${segment}/`),
    specPatterns: () => [],
    globPatterns,
  })),

  // Domain table field types -> tables field-types specs.
  // The directory is `app/tables/fields/field-types/`: plural `tables`, nested
  // under `fields/`.
  {
    sourcePattern: /^src\/domain\/models\/app\/tables\/fields\/field-types\//,
    specPatterns: () => [],
    globPatterns: ['specs/tables/field-types/**/*.spec.ts'],
  },

  // Auth infrastructure -> the live authentication + admin user-management tiers.
  // `specs/user-management/**` is included because the Better Auth admin plugin
  // lives in this subtree and those specs drive `/api/auth/admin/*` directly
  // (ban, set-role, impersonate).
  {
    sourcePattern: /^src\/infrastructure\/auth\//,
    specPatterns: () => [],
    globPatterns: ['specs/authentication/**/*.spec.ts', 'specs/user-management/**/*.spec.ts'],
  },

  // OpenAPI document assembly -> API specs in general.
  //
  // The whole `api/openapi/` tree, because the assembler is split into modules
  // and a rule on ONE file would leave the others unmatched.
  //
  // One spelling per rule: `spec-regex-liveness` asks whether the WHOLE regex
  // matches a file, so an alternation hides a dead branch from a liveness check
  // that measures the union.
  {
    sourcePattern: /^src\/presentation\/api\/openapi\//,
    specPatterns: () => [],
    globPatterns: ['specs/api/**/*.spec.ts'],
  },

  // ── the per-slug HTTP surface ─────────────────────────────────────────────
  //
  // One rule per `api/<slug>/` whose spec tier is NOT `specs/api/**`. A slug
  // absent from this block falls to the non-table catch-all at the end of the
  // table, which is the right answer when its specs genuinely live under
  // `specs/api/`. A slug that HAS its own tier and is missing here selects the
  // generic tier instead and reports green over the specs that actually cover
  // it: the error-path block further down guards the same class.
  //
  // `realtime` needs no rule of its own: its routes are `api/tables/` files, which
  // select `specs/tables/**` + `specs/records-api/**`, and
  // `specs/records-api/real-time-subscriptions/**` is the tier that covers them.
  {
    sourcePattern: /^src\/presentation\/api\/auth\//,
    specPatterns: () => [],
    globPatterns: ['specs/authentication/**/*.spec.ts', 'specs/user-management/**/*.spec.ts'],
  },
  // `mcp` — the tier that covers the MCP server is `specs/ai/mcp/**`, not the
  // generic `specs/api/**`.
  //
  // NOTE THE DIRECTORY: there is no `specs/api/mcp/`. Read the list off
  // `specs/` rather than off the route surface.
  //
  // The `api/` catch-all still adds `specs/api/**` on top, because rules here
  // ACCUMULATE (the loop has no `break`). Same shape as `agents`.
  //
  // A rule lands in the commit that brings its files, never before:
  // `spec-regex-liveness` refuses a pattern matching nothing.
  {
    sourcePattern: /^src\/presentation\/api\/mcp\//,
    specPatterns: () => [],
    globPatterns: ['specs/ai/mcp/**/*.spec.ts'],
  },
  {
    sourcePattern: /^src\/presentation\/api\/agents\//,
    specPatterns: () => [],
    globPatterns: ['specs/ai/**/*.spec.ts'],
  },
  {
    sourcePattern: /^src\/presentation\/api\/ai\//,
    specPatterns: () => [],
    globPatterns: ['specs/ai/**/*.spec.ts'],
  },
  {
    sourcePattern: /^src\/presentation\/api\/analytics\//,
    specPatterns: () => [],
    globPatterns: ['specs/analytics/**/*.spec.ts'],
  },
  {
    sourcePattern: /^src\/presentation\/api\/automations\//,
    specPatterns: () => [],
    globPatterns: ['specs/automations/**/*.spec.ts'],
  },
  {
    sourcePattern: /^src\/presentation\/api\/buckets\//,
    specPatterns: () => [],
    globPatterns: ['specs/buckets/**/*.spec.ts'],
  },
  {
    sourcePattern: /^src\/presentation\/api\/forms\//,
    specPatterns: () => [],
    globPatterns: ['specs/forms/**/*.spec.ts'],
  },
  // `search` holds the command palette AND the favorites / recent endpoints it
  // ranks by — one user-story family (US-PAGES-INTERACTIVITY-FAVORITES-RECENT),
  // which is why they share a slug and share this rule.
  {
    sourcePattern: /^src\/presentation\/api\/search\//,
    specPatterns: () => [],
    globPatterns: ['specs/pages/**/*.spec.ts'],
  },

  // CSS infrastructure -> Theming engine specs + the design-system token contract. Includes
  // `src/infrastructure/css/theme/default-theme-layer.ts` which defines the OKLCH foundation
  // tokens covered by `specs/design-system/foundations/`. (Those specs assert computed styles.)
  // The static-build contract lives under `specs/cli/`, and is mapped by the
  // `^src/application/use-cases/server/` rule, whose first glob is
  // `specs/cli/building-static.spec.ts`.
  //
  // The top-level `specs/design-system/*.spec.ts` glob is load-bearing: it picks up
  // `contract-tenant-override.spec.ts` (the `--sv-*` override channel) and
  // `contract-without-theme-layer.spec.ts` (the ECO_DESIGN_LAYER=off parity contract)
  // alongside `foundations.spec.ts` and `ui-kit.spec.ts`. All four are token-layer
  // contracts.
  {
    sourcePattern: /^src\/infrastructure\/css\//,
    specPatterns: () => [],
    globPatterns: [
      'specs/theming/**/*.spec.ts',
      'specs/design-system/*.spec.ts',
      'specs/design-system/foundations/**/*.spec.ts',
    ],
  },

  // Presentation islands -> the island's VISUAL contract and its BEHAVIOURAL one.
  //
  // Each `src/presentation/islands/<island>` has its visual contract verified by
  // `specs/design-system/component-types/<category>/<island>.spec.ts`. Run the
  // whole component-types tier on any islands change (categories are interleaved
  // and a single source change can affect siblings via shared tokens/styles).
  //
  // `specs/pages/**` is the behavioural half: an island is the interactive
  // runtime of a page component, so that tier is exactly where its behaviour is
  // asserted.
  //
  // The glob is deliberately the WHOLE `specs/pages/**` tier rather than a
  // hand-carved per-island map, for three reasons, in order of weight:
  //
  //   1. A per-island table would have to be maintained by hand and would rot
  //      silently — a new island directory gets no entry, and no canary can
  //      catch that, because a canary asking "does this directory select
  //      anything?" is answered YES by this prefix rule whatever the table says.
  //      A prefix rule cannot develop a hole.
  //   2. It encodes NO component-type literal. The island directory name is the
  //      stable key; the component-type spellings are not (renaming a type moves
  //      spec paths and config literals, but not this directory name).
  //   3. Relevance is handled by ranking, not by narrowing. Affinity lifts the
  //      matching specs to the front of the `specs/pages/**` group — `list/` ->
  //      `table-bound-list`, `chart/` -> `data-chart/*`, `kanban/` ->
  //      `data-kanban/*` — and round-robin guarantees the group is represented.
  //
  // Cost: the cap splits three ways, so a non-data island gives up a few
  // component-types specs for behavioural ones. That is the intended trade.
  {
    sourcePattern: /^src\/presentation\/islands\//,
    specPatterns: () => [],
    globPatterns: [
      'specs/design-system/component-types/**/*.spec.ts',
      'specs/theming/**/*.spec.ts',
      'specs/pages/**/*.spec.ts',
    ],
  },

  // Database infrastructure -> Migration and tables specs.
  // The second glob was the dead `specs/api/tables/**`, which is why a database
  // change historically selected migrations only — the table/record read+write
  // paths that sit directly on top of this subtree were never picked up.
  {
    sourcePattern: /^src\/infrastructure\/database\//,
    specPatterns: () => [],
    globPatterns: ['specs/migrations/**/*.spec.ts', 'specs/tables/**/*.spec.ts'],
  },

  // Application use cases -> Related specs (same dead `specs/static/**` correction).
  {
    sourcePattern: /^src\/application\/use-cases\/server\//,
    specPatterns: () => [],
    globPatterns: ['specs/cli/building-static.spec.ts', 'specs/api/**/*.spec.ts'],
  },

  // The SSR tree -> the pages spec tier.
  //
  // The coverage is `specs/pages/**`, whose `layout/content-blocks/` subtree is
  // the block surface.
  //
  // ONE pattern covers the page and element renderers AND the resolver tree
  // (`data-source-resolver.ts`, the page resolvers and the whole content and
  // markdown resolution chain): a file that decides what data a page renders
  // must select page specs.
  {
    sourcePattern: /^src\/presentation\/render\//,
    specPatterns: () => [],
    globPatterns: ['specs/pages/**/*.spec.ts'],
  },

  // ── ACCESSIBILITY — two rules, because the tree holds two very different costs ──
  //
  // `specs/accessibility/` is a PLATFORM guarantee (RGAA 4.1 / WCAG 2.1 AA),
  // not a feature tier: no source directory is named after it, so no segment or
  // slug rule could ever reach it. It is NOT listed in `UNMAPPED_SPEC_TREES`:
  // the code it guards has a definite home, and listing a tree with a definite
  // home is keeping the gap rather than documenting it.
  //
  // The two files differ by an order of magnitude in what one run costs, so
  // they get different triggers rather than one shared glob:
  //
  //   - `rgaa-criteria.spec.ts` boots one small inline config per criterion —
  //     skip link, new-tab announcements, focus rings, dialog focus, required
  //     fields, toasts, empty states, field labels, kanban headings, list roles.
  //     It is cheap, and each criterion is owned by a renderer, a class recipe
  //     or an island, so it takes the BROAD rule: page chrome, the form and
  //     element renderers, every shared class recipe and the theme layer.
  //
  //     Islands are the exception, and only three are named. An island change
  //     already splits the cap three ways (see the islands rule above), and a
  //     fourth group costs it a BEHAVIOURAL slot: adding `list` here would push
  //     `list-component-search-first-display.spec.ts` out of the cap for a
  //     `list/` change, which the list-island test pins. So an island is named
  //     only where the criterion is the island's OWN contract and no
  //     `specs/pages/**` spec asserts it: `overlays` (focus moved into a dialog and
  //     back to its trigger), `select` (the combobox's accessible name)
  //     and `auth-form` (field labels and error association). A change confined to
  //     the kanban, list or data-table islands therefore does NOT select the
  //     criteria file for its headings, list roles or row semantics: a stated
  //     trade against the behavioural tier, not an oversight.
  //
  //   - `rgaa-sweep.spec.ts` boots EVERY demo template on its own `app.yaml`
  //     and seed and runs axe over each one's routes, plus fr/en, dark mode,
  //     auth and the console. Selected from the broad rule it would spend a
  //     large slice of the Smart E2E budget on every class-recipe tweak, so it
  //     gets a NARROW trigger: the files whose change moves what every page of
  //     every template renders — the default theme/token layer and its
  //     generators, the generated token and default-design tables, and the
  //     page-wide accessibility chrome. Those are exactly the changes only a
  //     cross-template sweep can judge: the contrast a token yields depends on
  //     each template's own palette, which no single-config spec reproduces.
  //
  // Both are GLOBS (a file path is a valid glob root, cf. `redirects*` above),
  // not `specPatterns` literals: a literal is PINNED ahead of the cap, and the
  // sweep must compete for a slot like any other group rather than jump the
  // queue on every token edit. Round-robin still gives each group one slot.
  {
    sourcePattern:
      /^src\/(?:presentation\/(?:render\/(?:page|forms|elements)|design|islands\/(?:auth-form|overlays|select))|infrastructure\/css\/theme)\//,
    specPatterns: () => [],
    globPatterns: ['specs/accessibility/rgaa-criteria.spec.ts'],
  },
  {
    sourcePattern:
      /^src\/(?:infrastructure\/css\/theme\/(?:default-theme-layer|theme-generators|theme-layer-generators|theme-token-resolver)|presentation\/design\/tokens|domain\/models\/app\/design\/(?:default-design|inherited-tokens)|presentation\/render\/page\/page-accessibility-chrome)\./,
    specPatterns: () => [],
    globPatterns: ['specs/accessibility/rgaa-sweep.spec.ts'],
  },

  // ──────────────────────────────────────────────────────────────────────────
  // ADMIN CONSOLE SURFACES
  // ──────────────────────────────────────────────────────────────────────────
  // The specs of the operational data console of ADR-022. A spec tree no glob names can never
  // be selected, however good the ranking is; the `unmapped spec trees` canary in
  // `spec-mapping-service.test.ts` fails on any new tree in that state.
  //
  // Each rule takes the WHOLE `specs/admin/**` tier rather than a hand-carved
  // subtree, matching the islands rule's precedent: the console's surfaces share
  // a shell, a nav and a token set, so a single source change routinely moves a
  // sibling page. Ranking already handles the cost — affinity lifts
  // `admin/design-system-usage-facet.ts` -> `specs/admin/design-system/**`
  // above the rest of the tier, and round-robin keeps the co-matched
  // design-system and API tiers represented inside the cap.
  //
  // Every console surface is an authored preset page, and the rule keys on the
  // whole `use-cases/admin/` tree, which is where the endpoints those pages read
  // from live.

  // Admin use-cases: the endpoints the console's authored pages read from, the
  // overview projections, and search indexing.
  {
    sourcePattern: /^src\/application\/use-cases\/admin\//,
    specPatterns: () => [],
    globPatterns: ['specs/admin/**/*.spec.ts'],
  },

  // Admin islands. Accumulates with the generic islands rule above, so an admin
  // island change keeps its design-system visual contract AND gains the console
  // behaviour specs it never had.
  {
    sourcePattern: /^src\/presentation\/islands\/admin\//,
    specPatterns: () => [],
    globPatterns: ['specs/admin/**/*.spec.ts'],
  },

  // Admin API routes. Accumulates with the non-table API-route rule, which
  // already pins `error-response-contract.spec.ts` for this path.
  //
  // `favorites`, `recent`, `active-scope` and `user-directory` live in this
  // slug, so the rule selects `specs/admin/**` for them too.
  {
    sourcePattern: /^src\/presentation\/api\/admin\//,
    specPatterns: () => [],
    globPatterns: ['specs/admin/**/*.spec.ts'],
  },

  // The console's own CONFIG. `src/admin/` is the authored source of the
  // embedded preset the binary mounts at `/_admin` — the console is a
  // first-class Sovrium app (ADR-033 D1), under `src/` so that everything the
  // binary ships lives there (ADR-035 D3) — so an edit there changes the console
  // and must select its tier.
  //
  // ONE glob covers BOTH halves of the console's specs, which are filed by their
  // SUBJECT: `specs/admin/console/**` asserts the rendered preset UX (what
  // `src/admin/config/pages/**` draws), the rest of `specs/admin/**` asserts the
  // platform half the preset is mounted onto (the mount and its kill switch, the
  // guards and the 404 anti-enumeration contract, the `/api/admin/*` read
  // endpoints, pagination, the D4 design cascade). An edit to the config can
  // break either: a page rewrite obviously moves the first, and it moves the
  // second too the moment it changes what a guarded surface renders. Selecting
  // one half would leave the other silently unrun — which is why the console
  // half lives INSIDE `specs/admin/`: one glob cannot drop half of the tier.
  //
  // A narrowing here would be invisible. `src/admin/**` is matched by this rule
  // and by no other — no rule in this table has a bare `^src\/` pattern, and
  // every `^src\/<layer>\/` one names a layer the console is not — so the glob
  // below is the whole of what a console edit selects. Verified by the
  // co-located test's admin cases rather than by reading the table.
  {
    sourcePattern: /^src\/admin\//,
    specPatterns: () => [],
    globPatterns: ['specs/admin/**/*.spec.ts'],
  },

  // ──────────────────────────────────────────────────────────────────────────
  // ERROR-PATH SURFACES
  // ──────────────────────────────────────────────────────────────────────────
  // The surface where a wrong HTTP status is decided: `src/domain/errors/**`, the HTTP
  // route tree (`src/presentation/api/<slug>/**`),
  // `src/presentation/api/middleware/**` and `src/infrastructure/telemetry/**`.
  //
  // `specs/api/error-response-contract.spec.ts` is the shared contract for all
  // of them and is listed in `specPatterns` — NOT `globPatterns` — in each of
  // the six rules below. That placement is the whole guarantee: `specPatterns`
  // entries are PINNED by `orderRankedSpecs`, so they are emitted ahead of every
  // glob result and are inside the cap structurally.
  //
  // `spec-mapping-service.test.ts` asserts the contract survives the cap for all
  // six rules.
  //
  // If you add a seventh error-path rule, put the contract in `specPatterns`.

  // Error taxonomy + classification -> the response-contract spec.
  // These files decide which HTTP status a failure becomes.
  {
    sourcePattern: /^src\/domain\/errors\//,
    specPatterns: () => ['specs/api/error-response-contract.spec.ts'],
    globPatterns: ['specs/tables/**/*.spec.ts', 'specs/records-api/**/*.spec.ts'],
  },

  // API middleware (validation, auth guards) -> response-contract + API specs.
  {
    sourcePattern: /^src\/presentation\/api\/middleware\//,
    specPatterns: () => ['specs/api/error-response-contract.spec.ts'],
    globPatterns: ['specs/api/**/*.spec.ts'],
  },

  // Shared API error utilities (sanitizer, envelope) -> response-contract.
  {
    sourcePattern: /^src\/presentation\/api\/runtime\//,
    specPatterns: () => ['specs/api/error-response-contract.spec.ts'],
    globPatterns: ['specs/api/**/*.spec.ts'],
  },

  // Record comment routes -> the record-history comment specs.
  //
  // The selector is a BASENAME prefix rather than a directory: `comment-` is a
  // claim about a filename, so a `comment-something.ts` under `api/tables/`
  // that is NOT a comment route would be mis-selected into
  // `specs/records-api/record-history/**`. The files it names are
  // `comment-handlers.ts`, `comment-mutations.ts`, `comment-queries.ts` and
  // `comment-routes.ts`; re-measure with `ls
  // src/presentation/api/tables/comment-*` rather than trusting that list.
  //
  // Mis-selection is the cheap direction of the error — it runs extra specs —
  // and the alternative is worse: without this rule those four files fall to
  // the table rule below, which is the exact "selected green over the specs
  // that cover it" shape the error-path block exists to prevent.
  {
    sourcePattern: /^src\/presentation\/api\/tables\/comment-/,
    specPatterns: () => ['specs/api/error-response-contract.spec.ts'],
    globPatterns: ['specs/records-api/record-history/**/*.spec.ts'],
  },

  // The account-wide activity feed, filed under this slug because its payload is
  // `tableName` + `recordId` + record CRUD verbs.
  //
  // Rules ACCUMULATE, so these two files select `specs/admin/` from here PLUS
  // the table specs from the rule below. Without this rule `specs/admin/`, the
  // suite that actually exercises them, would be silently dropped.
  {
    sourcePattern:
      /^src\/presentation\/api\/tables\/(?:activity-feed-routes|openapi-activity)\.ts$/,
    specPatterns: () => [],
    globPatterns: ['specs/admin/**/*.spec.ts'],
  },

  // Table + record routes (status mapping, create/update helpers).
  //
  // The table validation rules (`validation.ts` and the `*-rules.ts` files) are
  // in `api/tables/`, where the `tables/` prefix selects them.
  {
    sourcePattern: /^src\/presentation\/api\/tables\//,
    specPatterns: () => ['specs/api/error-response-contract.spec.ts'],
    globPatterns: ['specs/tables/**/*.spec.ts', 'specs/records-api/**/*.spec.ts'],
  },

  // Any NON-table API route -> the response contract plus the API tier.
  //
  // Rules accumulate (every matching rule contributes), so this deliberately
  // excludes `tables/`: a table route's failure modes are pinned by
  // `specs/tables/**` + `specs/records-api/**`, and the generic `specs/api/**`
  // tier adds cost without adding a distinct relevance claim.
  //
  // This is a RELEVANCE choice, not a cap workaround: `orderRankedSpecs`
  // round-robins across glob groups, so the cap cannot erase a tier by dilution.
  // Removing the exclusion would only make table-route runs slower for nothing.
  //
  // The lookahead lists the three structural directories and the two pinned
  // root files. `middleware`, `runtime` and `openapi` each have their own rule
  // above; `client.ts` is island code and selects nothing here.
  //
  // Anchored on `api/` it covers every present and future slug by default. A
  // catch-all anchored on a sub-directory selects nothing the day that
  // directory empties, which is a blind spot that reports as a passing gate.
  {
    sourcePattern:
      /^src\/presentation\/api\/(?!tables\/|middleware\/|runtime\/|openapi\/|client\.ts|compose-api-routes\.ts)/,
    specPatterns: () => ['specs/api/error-response-contract.spec.ts'],
    globPatterns: ['specs/api/**/*.spec.ts'],
  },

  // Telemetry / error reporting -> the observability contract.
  // Instance 1 (the dropped `cause` chain) lived here and selected nothing.
  {
    sourcePattern: /^src\/infrastructure\/telemetry\//,
    specPatterns: () => [],
    globPatterns: ['specs/cli/observability/**/*.spec.ts', 'specs/cli/server-logging/**/*.spec.ts'],
  },

  // Email infrastructure -> the specs that read a delivered message back from
  // the mail catcher. The five are LITERAL (pinned), not a glob: many specs
  // touch the mail catcher somewhere, but these are the ones whose subject IS
  // the message — reset link, magic link, template rendering, verification, and
  // the automation `email` action — so they stay inside the cap whatever else
  // the change set selects.
  //
  // The sibling directories are slug rows or core paths.
  {
    sourcePattern: /^src\/infrastructure\/email\//,
    specPatterns: () => [
      'specs/authentication/password-recovery.spec.ts',
      'specs/authentication/magic-link-auth.spec.ts',
      'specs/authentication/email-templates.spec.ts',
      'specs/authentication/email-password-auth/email-verification-lifecycle.spec.ts',
      'specs/automations/actions/email.spec.ts',
    ],
  },

  // ─── THE SLUG TABLE ───────────────────────────────────────────────────────
  //
  // `Spec Mapping Coverage` (scripts/drift/check-spec-mapping-coverage.ts)
  // requires every shipped `src/` file to select a spec.
  //
  // Each row maps a FEATURE SLUG directory to the spec tier of the same
  // feature. The pairing is by the repository's own layout law — a slug names
  // one feature everywhere (`.claude/rules/layout.md`), and the spec tree is
  // filed by feature — not by inference from a file's contents. Where no tier
  // carries the feature's name, the row names the tier whose specs drive the
  // feature's endpoint, with the reason inline. A directory whose honest scope
  // is the whole suite is NOT here: it is a `CORE_PATHS` entry in
  // `scripts/lib/e2e-selection.ts`, which makes CI run everything for it.
  ...SLUG_TIER_ROWS.map(([pattern, globPatterns, pinned = []]): SourceToSpecRule => ({
    sourcePattern: pattern,
    specPatterns: () => pinned,
    globPatterns,
  })),

  // ─── TEMPLATES — the fifth DATA tree, `src/templates/` (ADR-035 A4) ───────
  //
  // `specs/templates/<slug>/` boots `src/templates/<slug>/app.yaml` and seeds
  // `src/templates/<slug>/seed/**`, so what those specs test is the TEMPLATE —
  // its config, seeds, public assets and `template.yaml` — not engine source.
  // `templateSpecDirs` says which spec directories are the template's. These rules run BEFORE
  // `IGNORE_PATTERNS` (see {@link isTemplateSourceFile}), which would drop every yaml/json/md.
  // The slug grammar is `check-progress.ts`'s (`TEMPLATE_STORY_FILE`). The PINNED spec loads
  // every template on SQLite and PostgreSQL: most templates' own specs run on SQLite alone.
  {
    sourcePattern: new RegExp(`${TEMPLATE_TREE.source}([a-z0-9][a-z0-9-]*)/`),
    specPatterns: () => ['specs/templates/catalogue-on-both-databases.spec.ts'],
    matchGlobPatterns: (match) =>
      templateSpecDirs(match[1] ?? '').map((dir) => `${dir}/**/*.spec.ts`),
  },
  // `template.yaml` is what `sovrium init --template` renders a scaffold's
  // `CLAUDE.md`/`.env.example` from (A4.3): the CLI scaffold specs read those.
  {
    sourcePattern: new RegExp(`${TEMPLATE_TREE.source}[a-z0-9-]+/template\\.yaml$`),
    specPatterns: () => [],
    globPatterns: ['specs/cli/code-examples.spec.ts', 'specs/cli/template-claude-bundle.spec.ts'],
  },
  // The catalogue and the index README describe EVERY template — the catalogue
  // is also what `init --template` and `sovrium templates` read — so they select
  // the whole template tier and those two verbs.
  {
    sourcePattern: new RegExp(`${TEMPLATE_TREE.source}(?:catalog\\.json|README\\.md)$`),
    specPatterns: () => ['specs/templates/catalogue-on-both-databases.spec.ts'],
    globPatterns: [
      'specs/templates/**/*.spec.ts',
      'specs/cli/templates-command.spec.ts',
      'specs/cli/init-command.spec.ts',
    ],
  },
]

/**
 * Every spec path pattern this table can ever emit — the reachability surface.
 *
 * `validateGlobRoots` below asks one direction of the question: does each glob
 * point at something that exists? This constant exists to ask the OTHER
 * direction, which had never been asked: is each spec tree pointed AT by
 * something? A tree no pattern names is unselectable no matter how correct the
 * rest of the pipeline is, and that is invisible from inside a rule — the rule
 * is fine, the tree simply has no rule. That asymmetry is what let
 * `specs/admin/**` sit unreachable while every existing guard stayed green.
 *
 * `specPatterns` is a function of the source match, so it cannot be read
 * statically in general. Every rule in this table returns a constant, so it is
 * invoked with a synthetic match and any rule that ever stops being constant
 * degrades to contributing nothing — under-reporting reachability, which makes
 * the canary noisier rather than blinder. That direction is the safe one.
 *
 * @public — consumed by `SpecMappingService.test.ts`
 */
export const DECLARED_SPEC_PATTERNS: readonly string[] = [
  ...new Set(
    SOURCE_TO_SPEC_RULES.flatMap((rule) => {
      const literal = ((): readonly string[] => {
        try {
          return rule.specPatterns([''] as unknown as RegExpMatchArray)
        } catch {
          return []
        }
      })()
      return [...literal, ...declaredGlobs(rule)]
    })
  ),
]

/*
 * There is no list of `src/infrastructure/` directories without specs. Each is a SLUG_TIER_ROWS
 * entry (`spec-mapping-slug-tiers.ts`) or, when it has no single root, a `CORE_PATHS` entry in
 * `scripts/lib/e2e-selection.ts`; `Spec Mapping Coverage` holds all of `src/` to it.
 */

/**
 * The source roots a changed file must sit under to be mapped to specs.
 *
 * `src/`, and `desktop/`: the shell's front end ships outside `src/`, and
 * `specs/desktop/` builds and drives it. Only rule-table input, never runtime
 * source: a `desktop/` or `specs/` file (a shared helper) no rule names is ignored, not `unmapped`.
 */
const MAPPED_SOURCE_ROOTS: readonly string[] = ['src/', 'desktop/', 'specs/']

/**
 * The template tree, mapped by rules of its own and read WHOLE: a template is
 * `app.yaml`, `config/**\/*.yaml`, `seed/**\/*.json`, `template.yaml` and
 * content `*.md`, every one of them on `IGNORE_PATTERNS`. Tested FIRST, because
 * since ADR-035 A4 the tree is inside `src/`, where that list would reach it.
 * @public
 */
export const isTemplateSourceFile = (file: string): boolean => TEMPLATE_TREE.test(file)

/**
 * Whether a changed file is a source file this table maps.
 *
 * There is no extension test, only `IGNORE_PATTERNS`: `.tsx` files are React
 * islands and SSR components, and the shipped non-TypeScript files under
 * `src/` — `.sql` migrations, `.json.gz` operation sets, the three client
 * `.js` scripts, the console's sample media — change behaviour as surely as a
 * `.ts` does, and an extension allow-list would make each of them select
 * nothing.
 */
const isMappedSourceFile = (file: string): boolean =>
  MAPPED_SOURCE_ROOTS.some((root) => file.startsWith(root)) && !shouldIgnoreFile(file)

/**
 * File patterns to ignore for E2E consideration
 */
const IGNORE_PATTERNS = [
  /\.test\.ts$/, // Unit test files
  /\.test\.tsx$/, // Unit test files (React)
  /\.d\.ts$/, // Type declaration files
  /\.md$/, // Documentation files
  /^(?!src\/admin\/config\/.*\.(?:page|template)\.json$|src\/domain\/models\/api\/.*-vectors\.json$).*\.json$/, // JSON, but console sidecars are pages and contract vectors are contracts
  /\.yml$/, // YAML config files
  /\.yaml$/, // YAML config files
  /^\./, // Hidden files
  /^scripts\//, // Script files (except if they affect runtime)
  /^docs\//, // Documentation directory
  /^\.github\//, // GitHub config
  /^node_modules\//, // Dependencies

  // GENERATED WHOLE-TREE ARTIFACTS — never a blast-radius signal.
  //
  // `generated-css-assets.generated.ts` is regenerated from a scan of the ENTIRE `src/`
  // tree (it harvests every identifier and JSDoc word for the Tailwind
  // candidate corpus). So renaming a variable or editing a comment ANYWHERE in
  // src/ perturbs it, and because it lives under `src/infrastructure/css/` it
  // matched that rule and pulled in 19 design-system + theming specs.
  //
  // Measured impact: an error-taxonomy migration touching `src/domain/errors/**`
  // selected 19 design-system specs and ZERO error-path specs. The run looked
  // substantial while covering none of the actual change. A file whose content
  // is a function of the whole tree carries no information about WHICH part of
  // the tree changed — so it must never select specs on its own.
  /^src\/infrastructure\/css\/generated-css-assets\.generated\.ts$/,
  /\.generated\.ts$/,
]

/** Ignored for E2E: the patterns, and the console design reference (never imported or embedded). */
const shouldIgnoreFile = (filePath: string): boolean =>
  IGNORE_PATTERNS.some((pattern) => pattern.test(filePath)) || isConsoleDesignReference(filePath)

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * PURE SELECTION OVER A KNOWN SPEC CORPUS
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The rule table is evaluated against a LIST of spec files rather than against
 * the filesystem, so the same selection can be computed where no Effect
 * runtime is wanted: the CI change-class gate (`e2e-gate.ts`), the history
 * replay harness and the source-coverage gate (`scripts/lib/e2e-selection.ts`). The Live layer
 * below builds the corpus once with ONE glob and delegates here, so there is
 * exactly one implementation of "what does this change select" — two would
 * eventually disagree, invisibly, since both would stay green.
 *
 * Equivalent to one `fs.glob` per pattern: every pattern a rule
 * emits is rooted under `specs/` and ends in `.spec.ts`, so filtering the
 * corpus `specs/**\/*.spec.ts` with `Bun.Glob#match` selects the same files a
 * scan of that pattern finds, and `orderRankedSpecs` sorts within every group,
 * so scan order never reaches the output.
 */

/** The one glob the corpus is listed with. @public */
export const SPEC_CORPUS_GLOB = 'specs/**/*.spec.ts'

const globMatcherCache = new Map<string, InstanceType<typeof Bun.Glob>>()
const globMatcher = (pattern: string): InstanceType<typeof Bun.Glob> => {
  const cached = globMatcherCache.get(pattern)
  if (cached) return cached
  const created = new Bun.Glob(pattern)
  globMatcherCache.set(pattern, created)
  return created
}

const collectRankedFromCorpus = (
  sourcePath: string,
  corpus: readonly string[],
  corpusSet: ReadonlySet<string>
): readonly RankedSpec[] => {
  const entries: RankedSpec[] = []
  const sourceTokens = pathTokens(sourcePath)
  for (const rule of SOURCE_TO_SPEC_RULES) {
    const match = sourcePath.match(rule.sourcePattern)
    if (!match) continue
    for (const specPath of rule.specPatterns(match)) {
      if (corpusSet.has(specPath)) {
        entries.push({
          path: specPath,
          groupKey: `pinned::${specPath}`,
          affinity: affinityScore(sourceTokens, specPath),
          pinned: true,
        })
      }
    }
    for (const pattern of globsForMatch(rule, match)) {
      const matcher = globMatcher(pattern)
      for (const specPath of corpus) {
        if (!matcher.match(specPath)) continue
        entries.push({
          path: specPath,
          groupKey: `${sourcePath}::${pattern}`,
          affinity: affinityScore(sourceTokens, specPath),
          pinned: false,
        })
      }
    }
  }
  return entries
}

/**
 * Whether a changed file is one the rule table is consulted for at all —
 * a template file whatever its extension, or a non-ignored `src/` `.ts`/`.tsx`.
 * @public
 */
export const isRuleTableInput = (file: string): boolean =>
  isTemplateSourceFile(file) || (!shouldIgnoreFile(file) && isMappedSourceFile(file))

/**
 * `getSpecsToRun`, evaluated over a spec corpus instead of the filesystem.
 * Same ignore list, same pinning of directly edited specs, same ranking.
 * @public
 */
export const selectSpecsFromCorpus = (
  changedFiles: readonly string[],
  corpus: readonly string[]
): readonly string[] => {
  const corpusSet = new Set(corpus)
  const entries: RankedSpec[] = []
  for (const file of changedFiles) {
    // A template file is source whatever its extension — see
    // `isTemplateSourceFile` — so it bypasses the extension ignore list.
    if (isTemplateSourceFile(file)) {
      entries.push(...collectRankedFromCorpus(file, corpus, corpusSet))
      continue
    }
    if (shouldIgnoreFile(file)) continue
    // A spec edited in this change set is PINNED: editing
    // `specs/theming/x.spec.ts` alongside a `src/domain/errors/` change must
    // not cap out YOUR OWN spec. Not existence-checked: a deleted spec
    // reaches Playwright as a path filter that matches nothing, harmlessly.
    if (file.endsWith('.spec.ts') && file.startsWith('specs/')) {
      entries.push({
        path: file,
        groupKey: `pinned::${file}`,
        affinity: Number.MAX_SAFE_INTEGER,
        pinned: true,
      })
      continue
    }
    // `.tsx` included deliberately — see `isMappedSourceFile`: excluding it
    // once made every React island and SSR component select zero specs.
    if (isMappedSourceFile(file)) entries.push(...collectRankedFromCorpus(file, corpus, corpusSet))
  }
  return orderRankedSpecs(entries)
}

/**
 * The literal path prefix of a glob pattern — everything before the first
 * wildcard segment. `specs/tables/**\/*.spec.ts` -> `specs/tables`;
 * a wildcard-free pattern is its own root.
 */
const globRoot = (pattern: string): string => {
  const segments = pattern.split('/')
  const firstWildcard = segments.findIndex((s) => s.includes('*') || s.includes('?'))
  return firstWildcard === -1 ? pattern : segments.slice(0, firstWildcard).join('/')
}

/**
 * Fail loudly when a rule's glob root does not exist on disk.
 *
 * WHY THIS EXISTS — the silent-zero failure mode this whole service suffered:
 * `glob()` returns `[]` for a non-existent root WITHOUT erroring, and
 * `getSpecsForSource` additionally swallows any glob error into `[]`. A dead
 * glob root was therefore indistinguishable from a legitimately empty match.
 * With no fallback rule, zero selected specs makes `shouldRunE2E` false — a
 * green quality run that tested nothing. Measured on the pre-fix rule table,
 * 8 of 12 probe source files selected ZERO specs, stranding 102 specs under
 * `specs/tables/` and 254 under `specs/pages/`.
 *
 * Validating at Layer construction (rather than per call) means the failure
 * NAMES the offending rule instead of surfacing as an empty result at some
 * unrelated call site. `console.error` is deliberate and load-bearing: the
 * caller in `scripts/quality/check-quality.ts` ends in a bare
 * `.catch(() => process.exit(1))`, so a defect alone would exit silently.
 */
const validateGlobRoots = (
  fs: Context.Service.Shape<typeof FileSystemService>
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const offenders: string[] = []
    for (const rule of SOURCE_TO_SPEC_RULES) {
      for (const pattern of declaredGlobs(rule)) {
        const root = globRoot(pattern)
        const exists = yield* fs.exists(root)
        if (!exists) {
          offenders.push(
            `  rule ${String(rule.sourcePattern)}\n    glob "${pattern}" -> missing root "${root}"`
          )
        }
      }
    }
    if (offenders.length > 0) {
      const message =
        `SpecMappingService: ${offenders.length} configured glob root(s) do not exist on disk.\n` +
        `A dead glob root selects zero specs silently, so smart E2E would report a green\n` +
        `run that tested nothing. Repoint or remove these rules:\n${offenders.join('\n')}`
      printJournalError('spec-mapping', message)
      return yield* Effect.die(new Error(message))
    }
  })

/**
 * Live Spec Mapping Service Implementation
 */
export const SpecMappingServiceLive = Layer.effect(
  SpecMappingService,
  Effect.gen(function* () {
    const fs = yield* FileSystemService

    // Construction-time contract check — see `validateGlobRoots`.
    yield* validateGlobRoots(fs)

    // The spec corpus, listed ONCE. A listing failure DIES rather than
    // degrading to `[]`: an empty corpus selects nothing for every change,
    // which is the silent-zero shape this whole service exists to prevent.
    const corpus = yield* fs.glob(SPEC_CORPUS_GLOB).pipe(
      Effect.tapCause((cause) =>
        Effect.logError(`spec-mapping: the spec corpus could not be listed — ${String(cause)}`)
      ),
      Effect.orDie
    )
    const corpusSet = new Set(corpus)

    const getSpecsForSource = (sourcePath: string): Effect.Effect<readonly string[], never> =>
      Effect.sync(() => orderRankedSpecs(collectRankedFromCorpus(sourcePath, corpus, corpusSet)))

    // Deduplicated and ordered by relevance — NOT `.sort()`. See the SELECTION
    // ORDER block above for the measurements behind this, and
    // `selectSpecsFromCorpus` for why `.tsx` and template files are inputs.
    const getSpecsToRun = (
      changedFiles: readonly string[]
    ): Effect.Effect<readonly string[], never> =>
      Effect.sync(() => selectSpecsFromCorpus(changedFiles, corpus))

    const shouldRunE2E = (changedFiles: readonly string[]): Effect.Effect<boolean, never> =>
      Effect.gen(function* () {
        const specs = yield* getSpecsToRun(changedFiles)
        return specs.length > 0
      })

    return SpecMappingService.of({
      getSpecsForSource,
      getSpecsToRun,
      shouldRunE2E,
    })
  })
)

/**
 * Helper functions for common operations
 */

/**
 * Get E2E specs for a source file
 * @public
 */
export const getSpecsForSource = (sourcePath: string) =>
  SpecMappingService.pipe(Effect.flatMap((s) => s.getSpecsForSource(sourcePath)))

/**
 * Get all specs to run based on changed files
 * @public
 */
export const getSpecsToRun = (changedFiles: readonly string[]) =>
  SpecMappingService.pipe(Effect.flatMap((s) => s.getSpecsToRun(changedFiles)))

/**
 * Check if E2E tests should run
 * @public
 */
export const shouldRunE2E = (changedFiles: readonly string[]) =>
  SpecMappingService.pipe(Effect.flatMap((s) => s.shouldRunE2E(changedFiles)))
