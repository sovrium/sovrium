/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The layout vocabulary — ONE data module read by ESLint AND by the drift
 * gates, so "where does this file go?" has one answer and one owner.
 *
 * ## Why a data module rather than rules
 *
 * The placement law is enforced from four directions at once: `boundaries` gates
 * layer→layer reach, `check-file` gates names and suffixes, `max-lines` gates size,
 * and `scripts/drift/check-layout.ts` gates everything structural a lint rule cannot
 * see (a singleton directory, a barrel that declares, a capability living outside
 * its home). Four copies of the slug list, the banned names and the ceilings would
 * disagree, and a tree could be green on every gate and non-deterministic to place a
 * file in.
 *
 * So the DATA lives here and nothing else does. This module holds no rule, no
 * walk and no I/O; a data module that read the filesystem could not be imported
 * by an ESLint config, and a list derived from the tree it governs cannot detect
 * a directory that should not be there. Reconciliation against the real tree is
 * `layout.test.ts`'s job, not this module's.
 *
 * ## Current versus target
 *
 * Rows carry `status: 'current' | 'target'` so a consumer can tell a law that
 * is already enforceable from one that is still a destination — and so a
 * report can say which.
 *
 * For {@link PINNED} that distinction is also a RATCHET: `layout.test.ts`
 * asserts `'current'` rows exist on disk and `'target'` rows do not. The second
 * half is deliberate. The change-set that creates a pinned file must flip its
 * row or the test fails and says so; a pin that silently landed without being
 * adopted is exactly what makes a pin list decorative.
 *
 * ## Where the rest of it lives
 *
 * `eslint/layout-policy.ts` holds the thirty-one directory contracts, the pins
 * and the ceilings, and is re-exported from here — so consumers import from ONE
 * place.
 *
 * The split is VOLUNTARY, and worth saying so plainly: `eslint/base.config.ts`
 * puts `eslint/**` in its ignore list, so no rule in this repository lints this
 * file and {@link CEILINGS}'s 400 code lines are not enforced against it. The
 * two halves are split anyway, because a law whose first act is to exempt itself
 * is not a law — and because this is the one file in the repository where that
 * exemption would be most visible. Each half is under the ceiling it declares.
 *
 * ## Why {@link CAPABILITY_HOMES} lives here
 *
 * The capability rows are DATA (which behaviour is allowed in which tree), so
 * they live with the rest of the vocabulary rather than in the gate that reads
 * them, `scripts/drift/check-layout.ts`.
 *
 * Full prose and both decision trees: `.claude/rules/layout.md`.
 */

export type { DirectoryPolicy, LayoutRoot } from './layout-policy'
export {
  ALL_RULES,
  CEILINGS,
  CLI_VERB_HELPER_DIRS,
  DIRECTORY_POLICY,
  ENFORCED_RULES,
  EXTERNALLY_NAMED_FILES,
  EXTERNALLY_SHAPED_DIRS,
  GENERATED_GLOBS,
  MAX_DEPTH,
  MIN_FILES_PER_DIR,
  PENDING_FLIPS,
  PINNED,
  PLANNED_FILES,
  RULE_ROOTS,
  SINGLETON_EXEMPT_PARENTS,
  SRC_DEFERRED,
  ceilingForPath,
  enforcementLabel,
  globToRegExp,
  isBarrelPassThrough,
  isExternallyNamed,
  isExternallyShapedDir,
  isGeneratedPath,
  isPinnedPath,
} from './layout-policy'

import { SLUG_ALIAS_EXEMPT_PREFIXES } from './layout-policy'
import type { LayoutRoot } from './layout-policy'

// ─── Feature slugs ────────────────────────────────────────────────────────────

/**
 * The canonical feature vocabulary (23).
 *
 * A slug is the SECOND axis of placement: the first is dependency kind (which
 * layer), the second is which feature. Coining a spelling is the single most
 * common way one concern ends up scattered — `automation` beside `automations`,
 * `command-search` beside `page-search` — so the list is closed, and the gate
 * flags anything outside it rather than letting a new one appear silently.
 */
export const SLUGS: readonly string[] = [
  'tables',
  'pages',
  'forms',
  'auth',
  'automations',
  'connections',
  'ai',
  'agents',
  'design',
  'admin',
  'buckets',
  'links',
  'redirects',
  'languages',
  'analytics',
  'activity',
  'realtime',
  'search',
  'mcp',
  'config',
  'seed',
  'server',
  'signatures',
]

const SLUG_SET: ReadonlySet<string> = new Set(SLUGS)

/** Whether a directory name is a canonical feature slug. */
export const isSlug = (name: string): boolean => SLUG_SET.has(name)

/**
 * The `AppSchema` property names, kebab-cased (32) — the ONLY legal top-level
 * directory names under `src/domain/models/app/`.
 *
 * This is a NARROWER vocabulary than {@link SLUGS}, and the two are not
 * interchangeable. A slug answers "which feature?" anywhere in `src/`; a
 * property answers "which key of the config file?" and is therefore decided by
 * `AppSchema`, not by this law. `ai` is a perfectly good slug, and
 * `src/domain/models/app/ai/` would still be refused by
 * `scripts/progress/check-progress.ts`, with an ERROR (`Folder "ai" is missing
 * index.ts entry point`, check #5) and a WARNING (`does not correspond to any
 * AppSchema property`, check #6). Both checks iterate every top-level entry
 * READ FROM DISK and consult no barrel, so no re-export argument reaches them;
 * and the available workaround is worse than the finding, because only #5 is an
 * error, so an `ai/index.ts` would green the gate while asserting an `app.ai`
 * property that must not exist.
 *
 * Written down rather than read off disk, for the reason the module header
 * gives — an ESLint config cannot import a filesystem walk, and `AppSchema` is
 * a `src/` import this module must not take. `layout.test.ts` reconciles it
 * against the real `AppSchema` AND against the real tree, so a property added
 * or renamed is a failing test rather than a silently wrong constant.
 *
 * Five of the thirty-four are scalar (`name`, `display-name`, `version`,
 * `description`, `badge`) and live as FILES at the app root; the other
 * twenty-nine are the directories. The list carries all thirty-four because the authority is the
 * schema rather than the current shape of the tree.
 */
export const DOMAIN_PROPERTY_SLUGS: readonly string[] = [
  'actions',
  'admin',
  'agents',
  'analytics',
  'assets',
  'auth',
  'automations',
  'badge',
  'buckets',
  'components',
  'connections',
  'consent',
  'decisions',
  'description',
  'design',
  'display-name',
  'env',
  'forms',
  'glossary',
  'install',
  'languages',
  'links',
  'llms',
  'name',
  'notifications',
  'pages',
  'palette',
  'postgres',
  'read-models',
  'redirects',
  'shared-folders',
  'signatures',
  'system-sources',
  'tables',
  'version',
]

const DOMAIN_PROPERTY_SET: ReadonlySet<string> = new Set(DOMAIN_PROPERTY_SLUGS)

/** Whether a name may be a top-level directory under `src/domain/models/app/`. */
export const isDomainProperty = (name: string): boolean => DOMAIN_PROPERTY_SET.has(name)

/**
 * Slugs that name a feature everywhere in `src/` and a property NOWHERE (8).
 *
 * DERIVED, never hand-written — a second hand-maintained list is the defect
 * this module exists to remove. Inside `src/domain/models/app/` each of these
 * folds to the property that owns the concern: `ai-chat` and `rag` to
 * `agents/`, `ai-compute` to `tables/`. Outside the domain they are ordinary
 * slugs, and `application/use-cases/config/`, `presentation/api/search/` and
 * `infrastructure/server/` are all correct.
 *
 * EIGHT, not the seven the amended rule names in prose. `seed` is the eighth,
 * and it is the one that was already fine: it lives at
 * `src/domain/models/seed/`, a SIBLING of `app/` rather than a child of it, so
 * the top-level-property rule never reaches it. Deriving the list is what stops
 * someone reconciling the discrepancy the wrong way round, by adding `seed` to
 * the property list and asserting a config key that does not exist.
 */
export const NON_PROPERTY_SLUGS: readonly string[] = SLUGS.filter(
  (slug) => !DOMAIN_PROPERTY_SET.has(slug)
)

/** One fold: spellings that all mean the same slug, and why they are the same. */
export interface SlugFold {
  readonly canonical: string
  readonly aliases: readonly string[]
  readonly why: string
  /**
   * Path prefixes where this row's aliases are NOT aliases.
   *
   * A carve-out is DATA because a `why` is prose: `vocabulary()` in
   * `scripts/drift/check-layout.ts` reads this field, not the sentence "the
   * island keeps its component-type directory" (islands are keyed by TYPE). A
   * law whose exception is unreadable to its own enforcer is the same defect as
   * a `require: ['*.ts']` silently killing the `forbid` beside it.
   *
   * Narrow by construction — it exempts an alias only where the ROW says so, not
   * everywhere. A whole SUBTREE that this rule does not govern is a different
   * statement and lives in {@link SLUG_ALIAS_EXEMPT_PREFIXES}.
   */
  readonly except?: readonly string[]
}

/**
 * The fold table — every non-canonical spelling measured in the tree.
 *
 * "LOGIC only" in a `why` means the SCHEMA directory of that name is legitimate
 * (it mirrors an `AppSchema` property — see {@link SCHEMA_ONLY_MIRRORS}) and
 * only the logic that grew beside it folds into the owning slug. Collapsing
 * those two halves is how a schema mirror gets deleted and `check-progress.ts`
 * starts reporting a missing property.
 */
export const SLUG_FOLDS: readonly SlugFold[] = [
  { canonical: 'auth', aliases: ['account'], why: 'one identity concern, two spellings' },
  {
    canonical: 'auth',
    aliases: ['oauth-consent', 'organization-team', 'admin-invitation'],
    why: 'authorisation surfaces; `admin-invitation` covers every `admin-invitation-*` prefix',
  },
  {
    canonical: 'buckets',
    aliases: ['attachments', 'image-transform', 'storage'],
    why: 'file storage as a FEATURE; `infrastructure/storage/` stays an AREA, not a slug',
    // `storage` folds to `buckets`. The carve-outs are where the word names
    // something other than the feature: the infrastructure AREA (the object-store
    // adapter), and the env shapes of `STORAGE_PROVIDER` & co. Below a
    // `models/api/<slug>/` directory a URL sub-resource is exempt by
    // `SLUG_ALIAS_EXEMPT_PREFIXES`. Report-only for `src/` like every `slug-alias`
    // finding there.
    except: ['src/infrastructure/', 'src/domain/models/process-env/'],
  },
  {
    canonical: 'search',
    aliases: ['command-search', 'page-search'],
    why: 'two surfaces of one feature; the island keeps its component-type directory',
    except: ['src/presentation/islands/'],
  },
  {
    canonical: 'admin',
    aliases: ['footprint', 'mount', 'favorites', 'recent', 'active-scope', 'user-directory'],
    why: 'operator-console concerns; none is a product feature of its own',
  },
  {
    canonical: 'tables',
    aliases: ['user-entity-lists', 'comments'],
    why: 'per-user record surfaces; `islands/comments/` stays — islands are keyed by TYPE',
    except: ['src/presentation/islands/'],
  },
  {
    canonical: 'ai',
    aliases: ['ai-chat', 'ai-compute', 'ai-mcp-status', 'rag'],
    why: 'model access; `rag-knowledge-access` is the exception and folds to `agents`',
  },
  { canonical: 'agents', aliases: ['rag-knowledge-access'], why: 'agent-scoped knowledge access' },
  {
    canonical: 'design',
    aliases: ['design-system', 'theme', 'palette'],
    why: 'LOGIC only — `models/app/palette/` is a schema-only mirror and stays',
  },
  {
    canonical: 'config',
    aliases: ['env', 'schema'],
    why: 'LOGIC only — the use-cases; `models/app/env/` is a schema-only mirror and stays',
  },
  {
    canonical: 'server',
    aliases: ['health', 'bootstrap', 'dev-reload', 'openapi-document'],
    why: 'process-lifetime concerns, not product features',
  },
  {
    canonical: 'pages',
    aliases: [
      'seo',
      'markdown-export',
      'content-dir',
      'feeds',
      'llms',
      'system-sources',
      'components',
      'url-canonicalization',
    ],
    why: 'LOGIC only — `llms`, `system-sources` and `components` are schema-only mirrors; `url-canonicalization` resolves a PAGE path',
  },
  // WHY THE FOLD GOES TO `pages`. The two files it governs —
  // `url-canonicalization-routes.ts` and `redirect-routes.ts` —
  // would make a two-file `api/redirects/`, which MIN_FILES_PER_DIR
  // refuses, and `middleware/host-redirect.ts` is not a third member: it is a
  // `use('*')`, which the decision tree sends to `api/middleware/`. Both
  // resolve a PAGE path and both mount inside the page chain, beside
  // `api/pages/content-dir-index-redirect-routes.ts`, which is already exactly
  // that shape — a 301 whose every import is `domain/models/app/pages/*`.
  //
  // `redirects` STAYS CANONICAL, and that is load-bearing rather than
  // leftover: it is in `SLUGS`, it is an `AppSchema` property, and
  // `src/domain/models/app/redirects/` is its directory. Nothing above
  // threatens it, because `slug-alias` flags alias KEYS and never canonical
  // names — so only a row with `redirects` on the left could flag the property
  // directory, and there is none.
  //
  // `realtime` AND `activity` ARE NOT FOLDED HERE, and why. Their route modules
  // live in `api/tables/`, and no row records it. Both `realtime` and `activity` are
  // CANONICAL entries of `SLUGS`, so adding them would first mean deleting them from
  // that list — and this table is TREE-BLIND (`vocabulary()` in `check-layout.ts` tests
  // every interior path segment against `SLUG_ALIASES`, with no notion of which layer
  // it is in). Four directories would start reporting: `src/infrastructure/realtime/`,
  // `src/application/use-cases/activity/`, `src/domain/models/api/realtime/` and
  // `src/domain/models/api/activity/`.
  //
  // The first of those is the decisive one, and the precedent is already in
  // this table: the `buckets` row folds `attachments` and `image-transform`
  // while its own `why` says `infrastructure/storage/` stays an AREA. An area
  // is not a misspelling of a slug. The presentation-side fold is a placement
  // decision about two route modules, not a claim that `activity` and
  // `realtime` are the wrong words — which is what a row here would assert.
  { canonical: 'links', aliases: ['qr-code'], why: 'LOGIC only — a link rendering' },
  {
    canonical: 'automations',
    aliases: ['automation', 'actions'],
    why: 'the plural names the feature, so the singular folds into it; `actions` is LOGIC only',
  },
]

/** Every non-canonical spelling, mapped to the slug it folds into. */
export const SLUG_ALIASES: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(SLUG_FOLDS.flatMap((fold) => fold.aliases.map((a) => [a, fold.canonical])))
)

/** Every alias, mapped to the row that declares it — so a reader can reach `except`. */
const SLUG_FOLD_BY_ALIAS: Readonly<Record<string, SlugFold>> = Object.freeze(
  Object.fromEntries(SLUG_FOLDS.flatMap((fold) => fold.aliases.map((a) => [a, fold] as const)))
)

/**
 * The slug a path SEGMENT folds into, or `undefined` where this law is silent.
 *
 * The single reader of {@link SLUG_ALIASES} for enforcement purposes, and the
 * only place the two kinds of silence are applied. They are different claims and
 * both are recorded next to the data rather than here:
 *
 *   * {@link SLUG_ALIAS_EXEMPT_PREFIXES} — a whole SUBTREE this law does not
 *     name at all, because AppSchema, the SQL schema, or the URL surface names
 *     it instead.
 *   * {@link SlugFold.except} — one row's aliases are not aliases in one place,
 *     which several rows have said in prose since the table was written.
 *
 * Exported so `eslint/layout.test.ts` can probe both directions: that a real
 * alias outside every exemption still folds, and that an exempted one does not.
 * A predicate only the gate can reach is a predicate only the gate's own green
 * run attests.
 */
export const slugAliasFor = (path: string, segment: string): string | undefined => {
  const fold = SLUG_FOLD_BY_ALIAS[segment]
  if (fold === undefined) return undefined
  const exempt = SLUG_ALIAS_EXEMPT_PREFIXES.some(
    (row) => path.startsWith(row.prefix) && (row.aliases?.includes(segment) ?? true)
  )
  if (exempt) return undefined
  if (fold.except?.some((prefix) => path.startsWith(prefix)) === true) return undefined
  return fold.canonical
}

// ─── Wire contracts (`src/domain/models/api/`) ───────────────────────────────

/**
 * One `/api/<segment>` route group whose wire contract lives under a SLUG
 * directory rather than a directory of its own URL segment.
 */
export interface ApiRouteFold {
  /** The first URL segment after `/api/` — the route DOMAIN a user story names. */
  readonly segment: string
  /** The canonical slug directory under `models/api/` that holds its contract. */
  readonly slug: string
  /**
   * Where inside `models/api/<slug>/` the contract lives: `<home>.ts` for a
   * one-file group (flattened), `<home>/index.ts` for a group with more than one
   * file. A STEM, so both shapes satisfy it.
   */
  readonly home: string
  readonly why: string
}

/**
 * The law for `models/api/`: every child directory is a CANONICAL SLUG, with no
 * allow-list, and a route group whose URL segment is not a slug files its
 * contract under the slug that owns its endpoints — the same slug
 * `src/presentation/api/` already files its route module under.
 *
 * TWO READERS, one table, which is the whole point. `unknown-api-slug` names
 * the row's `slug/home` in its finding, and the Tier-2 validator resolves a
 * route domain through the row: `/api/scim` is satisfied by
 * `models/api/auth/scim.ts`, not by a `scim/` directory, and `server/` is a
 * fold target rather than an orphan.
 *
 * `home` is what keeps the Tier-2 check REAL. A row without it would let
 * `/api/scim` be satisfied by `auth/` existing at all — and `auth/` exists for
 * `/api/auth`, so a story naming an endpoint with no contract would pass. The
 * validator requires the home, judges a directory home's files against the
 * folded group's own sub-resources, and accepts a home as a file of the slug
 * directory it lands in.
 *
 * Where `SLUG_ALIASES` already folds the segment, the row MUST agree with it
 * (`eslint/layout.test.ts` holds that): this table adds rows only for URL
 * segments that are not tree-wide aliases. `session`, `users`, `scim` and
 * `notifications` name ordinary things elsewhere in `src/`, so making them
 * `SLUG_FOLDS` rows would flag directories that should not move.
 */
export const API_ROUTE_FOLDS: readonly ApiRouteFold[] = [
  {
    segment: 'account',
    slug: 'auth',
    home: 'account',
    why: 'self-service identity; `SLUG_FOLDS` folds `account` into `auth`',
  },
  {
    segment: 'scim',
    slug: 'auth',
    home: 'scim',
    why: 'directory provisioning; its routes live in `presentation/api/auth/`',
  },
  {
    segment: 'organizations',
    slug: 'auth',
    home: 'organizations',
    why: 'customer organisations are identity; their routes live in `presentation/api/auth/`',
  },
  {
    segment: 'session',
    slug: 'admin',
    home: 'active-scope',
    why: 'the one session route is the active scope, an operator-console concern',
  },
  {
    segment: 'users',
    slug: 'admin',
    home: 'user-directory',
    why: '`/api/users/directory`; `admin/users/` is `/api/admin/users`, so the home is the alias spelling',
  },
  {
    segment: 'notifications',
    slug: 'automations',
    home: 'notifications',
    why: 'notifications are an automation action; its routes live in `presentation/api/automations/`',
  },
  {
    segment: 'health',
    slug: 'server',
    home: 'health',
    why: 'process-lifetime; `SLUG_FOLDS` folds `health` into `server`',
  },
  {
    segment: 'reads',
    slug: 'tables',
    home: 'batch-reads',
    why: 'the batch of the four table reads; its route lives in `presentation/api/tables/`',
  },
  {
    segment: 'read-models',
    slug: 'tables',
    home: 'read-models',
    why: 'declared reads across tables, answered through the records read plan; its route lives in `presentation/api/tables/`',
  },
  {
    segment: 'command-search',
    slug: 'search',
    home: 'command-search',
    why: 'one surface of search; `SLUG_FOLDS` folds `command-search` into `search`',
  },
  {
    segment: 'view-state',
    slug: 'tables',
    home: 'view-state',
    why: "a reader's kept grid arrangement; its routes serve the table grid, contract at `models/api/tables/view-state.ts`",
  },
]

/** The fold row for one `/api/<segment>`, or `undefined` when the segment is its own home. */
export const apiRouteFoldFor = (segment: string): ApiRouteFold | undefined =>
  API_ROUTE_FOLDS.find((row) => row.segment === segment)

/**
 * `AppSchema` property directories that hold ONLY files their `index.ts`
 * re-exports.
 *
 * They exist because `scripts/progress/check-progress.ts` mirrors the schema tree by
 * NAME and reports a missing property otherwise — so they are pinned by a
 * reader outside this law, and deleting one to satisfy the singleton rule
 * breaks a Tier-2 gate rather than tidying a tree.
 */
export const SCHEMA_ONLY_MIRRORS: readonly string[] = [
  'actions',
  'components',
  'env',
  'llms',
  'palette',
  'system-sources',
]

/**
 * Names that read like slugs and are NOT.
 *
 * `markdown` is the worked example: it appears as `kernel/markdown`,
 * `infrastructure/markdown` and `render/markdown`, and all three are correct —
 * it names a FORMAT, so it is a topic, an area and a tree name at three layers
 * rather than one feature with three homes. Flagging it as an unknown slug
 * would be a false positive; not listing it here is how that false positive
 * happens.
 */
export const NON_SLUG_KINDS: readonly string[] = ['markdown']

// ─── Domain kernel ────────────────────────────────────────────────────────────

/**
 * The feature-free helper topics (10), FROZEN.
 *
 * Frozen deliberately: a kernel that accepts new topics on demand is a `utils/`
 * directory with a better name, and the point of the whole law is that "no slug
 * fits" has a BOUNDED answer. `cycle-detection` belongs to `matching` for the
 * same reason.
 *
 * `redaction` is part of `sanitize`: `http-header-redaction` and
 * `redact-connection-url` do what every other member of `sanitize` does, make a
 * value safe to emit.
 *
 * `record-color` belongs to `color` (its only import is `option-chip-color`),
 * and `markdown-escaping` to `markdown` rather than `sanitize` (it escapes
 * values interpolated into GENERATED markdown).
 */
export const KERNEL_TOPICS: readonly string[] = [
  'format',
  'sanitize',
  'identity',
  'time',
  'url',
  'matching',
  'config-parsing',
  'sql',
  'color',
  'markdown',
]

// ─── Domain models ────────────────────────────────────────────────────────────

/**
 * The EXACT children of `src/domain/models/` — the layer manifest one level down.
 *
 * `LAYER_CHILDREN` stops at `domain: ['models', 'kernel', 'errors']`, so
 * without this list a new `models/<anything>/` sibling would land with no rule
 * noticing. Each child is a different KIND of model, and the decision tree's
 * step 4 is the sentence that picks one:
 *
 * - `app` — the `AppSchema` mirror; a top-level directory IS a property.
 * - `api` — wire contracts rendered into OpenAPI, one directory per endpoint group.
 * - `import` — the migration importer's canonical model and its source mappers,
 *   split by {@link IMPORT_SUBAREAS}.
 * - `process-env` — the decoded process environment.
 * - `seed` — the seed-data shapes, a SIBLING of `app` rather than a property.
 * - `config-types` — the TypeScript types an author writes a config against
 *   (`AppConfig`, `PageConfig`, `CodeContext`, …): the encoded side of `app`,
 *   which `sovrium types` ships as `sovrium.d.ts`. The pinned `src/index.ts`
 *   re-exports them so `scripts/build/build-types.ts` reads the same entry.
 *
 * Read by the `models-child-not-in-manifest` rule (enforcing for `src/`, see
 * `ENFORCED_RULES` in `eslint/layout-policy.ts`) and by `--explain`.
 */
export const MODELS_CHILDREN: readonly string[] = [
  'app',
  'api',
  'import',
  'process-env',
  'seed',
  'config-types',
]

/**
 * The sub-areas of `src/domain/models/import/`, by the cluster a file serves.
 *
 * What stays at the `import/` root is the shared core every cluster reads —
 * the canonical model (`canonical-*`), the field and table mappers, the report
 * — which has no cluster of its own to go to.
 *
 * - `flow` — automation flows (Zapier/Make/n8n graphs → automations)
 * - `formula` — the formula lexer, parser and emitters
 * - `form` — form logic, questions and branches
 * - `vendors` — one source product's adapter and cells/expression helpers,
 *   named by {@link IMPORT_VENDORS}
 *
 * Enforced by the `import-subarea` rule.
 */
export const IMPORT_SUBAREAS: readonly string[] = ['flow', 'formula', 'form', 'vendors']

/**
 * The source PRODUCTS the importer reads, as the file-name prefix that marks a
 * file as one product's adapter. A generic FORMAT (`csv-export`, `tabular`,
 * `postgres` type mappings) is not a vendor: it serves every source and stays at
 * the root with the core.
 */
export const IMPORT_VENDORS: readonly string[] = [
  'airtable',
  'baserow',
  'fillout',
  'google-forms',
  'jotform',
  'make',
  'microsoft-forms',
  'n8n',
  'notion',
  'retool',
  'sheets',
  'supabase',
  'tally',
  'typeform',
  'webflow',
  'zapier',
  'zite',
]

/**
 * The `import/` sub-area a file NAME belongs to, or `undefined` for the core.
 *
 * `formula-` is tested before `form-` for clarity only — the hyphen already keeps
 * `formula-ast.ts` out of `form`.
 */
export const importSubareaFor = (fileName: string): string | undefined => {
  if (fileName.startsWith('flow-')) return 'flow'
  if (fileName.startsWith('formula-')) return 'formula'
  if (fileName.startsWith('form-')) return 'form'
  return IMPORT_VENDORS.some((vendor) => fileName.startsWith(`${vendor}-`)) ? 'vendors' : undefined
}

/**
 * The subtrees of `src/presentation/render/` — decision-tree step 7, as data.
 *
 * A render path would otherwise print only its layer line, with no derivable
 * answer to "which render subtree?". `layout.test.ts` reconciles it with the
 * tree.
 */
export const RENDER_CHILDREN: readonly string[] = [
  'page',
  'resolve',
  'elements',
  'registry',
  'props',
  'styling',
  'i18n',
  'forms',
  'markdown',
  'scripts',
]

// ─── Infrastructure areas ─────────────────────────────────────────────────────

/**
 * Areas that may not exist under `src/infrastructure/`.
 *
 * `utils` is the grab-bag this law forbids: egress, process and server
 * middleware each have an area of their own. `schema` belongs to `config` (the
 * config loader, the discovery walk and the `$ref` resolver). The derivation
 * below is idempotent for an area that is not in {@link MEASURED_INFRA_AREAS}.
 * The command palette's full-text index lives in `database/schema/`
 * (`command-search-fts-ddl.ts`).
 */
export const RETIRED_INFRA_AREAS: readonly string[] = ['utils', 'schema', 'search']

/**
 * Areas planned ahead of their directory.
 *
 * There is no `errors` area: the pure tagged error classes live in
 * `src/domain/errors/`, and the infrastructure-bound errors in the areas that
 * raise them (`auth/better-auth/`, `server/`, `database/drizzle/`). An area
 * that only re-exports types is not a place.
 *
 * An area moves to {@link MEASURED_INFRA_AREAS} in the change that creates its
 * directory.
 */
const ADDED_INFRA_AREAS: readonly string[] = ['egress', 'process', 'layers', 'server']

/**
 * The `src/infrastructure/*` directories on disk.
 *
 * Written down rather than read off disk, for the reason the module header
 * gives. `layout.test.ts` compares this list against the real tree, so a
 * divergence is a failing test rather than a silently wrong constant.
 */
export const MEASURED_INFRA_AREAS: readonly string[] = [
  'ai',
  'analytics',
  'assets',
  'audit-log',
  'auth',
  'automations',
  // The browser-automation adapter (ADR-043).
  'browser',
  // The person's own machine (ADR-115): the desktop channel and the OS adapters.
  'computer',
  // `config` holds the config loader, the discovery walk and the `$ref`
  // resolver — not a schema, which is why `schema` folds into it and stays
  // listed in RETIRED_INFRA_AREAS.
  'config',
  'connections',
  'crypto',
  'css',
  'database',
  'devtools',
  'egress',
  'email',
  'export',
  'filesystem',
  'forms',
  'layers',
  'logging',
  'markdown',
  'process',
  'realtime',
  'scheduling',
  'server',
  'storage',
  'telemetry',
  'templates',
  'webhooks',
]

/** The target area list: measured − retired ∪ added, sorted and de-duplicated. */
export const INFRA_AREAS: readonly string[] = [
  ...new Set([
    ...MEASURED_INFRA_AREAS.filter((area) => !RETIRED_INFRA_AREAS.includes(area)),
    ...ADDED_INFRA_AREAS,
  ]),
].sort()

// ─── Islands ──────────────────────────────────────────────────────────────────

/**
 * Cross-island tiers, LOWEST first. An island file may import DOWN, never up.
 *
 * A strict order is what makes "where does this shared island helper go?"
 * answerable: one tier below every island that needs it.
 *
 * THERE IS NO `bus` TIER: it would hold one file, `event-bus.ts`, and
 * {@link MIN_FILES_PER_DIR} is 3, so that file lives in `runtime/` and the
 * ladder is three deep.
 *
 * ENFORCEMENT of the order lives in `eslint/boundaries.config.ts`, which
 * declares one element type per tier (`presentation-island-runtime`,
 * `presentation-island-hooks`, `presentation-island-parts`) ahead of the
 * `presentation-island` catch-all, and gives each a `to:` list holding its own
 * tier and the ones below it. Adding a name HERE creates no rule THERE; the two
 * are edited together or the new tier is ungoverned.
 */
export const ISLAND_TIERS: readonly string[] = ['runtime', 'hooks', 'parts']

/** Tier rank; a higher rank may import a lower one. `-1` for a non-tier name. */
export const islandTierRank = (name: string): number => ISLAND_TIERS.indexOf(name)

// ─── The HTTP surface ─────────────────────────────────────────────────────────

/**
 * The directories under `src/presentation/api/` that are TIERS, not slugs.
 *
 * Every slug may reach all three — that is what makes them tiers — so a slug
 * importing one is never a cross-slug edge. `runtime` holds the helpers two or
 * more slugs share, `middleware` the app-wide chain, `openapi` the document
 * assembly.
 */
export const API_TIERS: readonly string[] = ['runtime', 'middleware', 'openapi']

/** One measured import edge between two feature directories. */
export interface CrossFeatureEdge {
  readonly from: string
  readonly to: string
  readonly why: string
  /**
   * Narrow the `from` side of the generated ESLint rule to ONE file.
   *
   * Optional, for a reason worth stating: a slug-only edge permits every file
   * in the source slug, and a layout move can widen that without touching this
   * table. `tables -> agents` is needed by two files, and slug-only it would
   * give the permission to every file of `api/tables/`.
   *
   * The CENSUS in `check-layout.ts` keys on the slug pair and ignores this
   * field, which is correct — the measurement is "which slugs reach which", and
   * that has not changed. Only the ALLOW rule narrows.
   *
   * Set it when the edge is genuinely one file reading one function. Leave it
   * unset when the edge is a slug-wide relationship, as the three
   * `admin`/`agents`/`ai` rows are.
   */
  readonly fromPath?: string
}

/**
 * Every measured `api/<slug>/ -> api/<slug>/` import edge, with its reason.
 *
 * A MEASUREMENT, not a policy — the same instrument as the domain's
 * cross-feature list one layer up, and kept for the same two reasons: it is the
 * only record of WHY an edge exists, and an edge that stops being used becomes a
 * dead entry something can find.
 *
 * ## It lives HERE, in the data module, because it has TWO readers
 *
 * `eslint/boundaries.config.ts` turns each row into an `allow` rule, and
 * `scripts/drift/check-layout.ts` counts every real cross-slug import that is
 * NOT one of these rows. Two readers of one law is precisely the case this
 * module exists for: held in the config, the gate would need its own copy, and a
 * copy is how a gate comes to certify a law that has moved underneath it.
 *
 * (The domain's `DOMAIN_CROSS_FEATURE_EDGES` stays in `boundaries.config.ts`: it
 * has ONE reader. Move it here on the day a gate counts domain edges too, not in
 * advance.)
 *
 * ## Why these are not in `api/runtime/`
 *
 * A helper read by two slugs belongs in `api/runtime/`, whose allowance is
 * domain, ports, logging and its own tier. A helper that needs a use-case or an
 * infrastructure area is not a runtime helper:
 *
 *   agent-trigger-guard.ts needs `application-use-case` (`getUserRole`)
 *   chat-activity-log.ts needs `application-use-case` (`recordAiActivity`)
 *
 * Widening `runtime/` to admit them would delete the distinction that makes it
 * a tier rather than a junk drawer.
 *
 * The remaining two rows are not helpers in any reading. `oauth-flow.ts` and
 * `oauth2-props.ts` are the OAuth state machine, read by the admin console
 * that administers connections; `approval-store.ts` is the agent approval
 * store, of which `activity/routes.ts` reads exactly one function. Both are
 * the aggregator shape the domain list already records several times over — a
 * console surface reading the feature it administers.
 *
 * ## The `ai` / `agents` pair
 *
 * `ai` and `agents` never import each other. ADR-046 D6 draws the line by what
 * runs a loop: `ai` is one model call, `agents` is anything with a loop or a
 * conversation, the chat turn included, and `mcp` stays Sovrium's own MCP
 * server. The chat-turn files live under `api/agents/`, the anonymous AI limit
 * (shared with transcription, and needing `infrastructure-process`) in
 * `api/middleware/`. The census row in `check-layout.ts` reports either
 * direction.
 */
export const API_CROSS_SLUG_EDGES: readonly CrossFeatureEdge[] = [
  {
    from: 'admin',
    to: 'connections',
    why: 'the admin console ADMINISTERS connections: `connection-action-routes.ts` drives the OAuth state machine (`oauth-flow`) and its property shapes (`oauth2-props`) rather than duplicating them',
  },
  {
    from: 'mcp',
    to: 'tables',
    fromPath: 'src/presentation/api/mcp/write-tool-rules.ts',
    why: "an MCP write tool IS a records-API write over another transport, so it runs the records API's own payload compositions — `validateRecordCreation` and `checkRecordUpdateValues` in `record-rules` — rather than a copy that drifts; the chain spans the rule files of `api/tables/` (`field-rules`, `required-field-rules`, `single-select-rules`, `multi-select-rules`, `relationship-rules`, `reviewed-ai-value-rules`), so moving it to `runtime/` would move the records API's validation out of its own slug",
  },
]

// ─── Layer manifests ──────────────────────────────────────────────────────────

/**
 * The EXACT children each layer may have.
 *
 * Exact rather than minimum: an unlisted child is the mechanism by which a
 * fifth home for one concern appears.
 */
export const LAYER_CHILDREN: Readonly<Record<string, readonly string[]>> = Object.freeze({
  domain: ['models', 'kernel', 'errors'],
  application: ['use-cases', 'ports', 'errors'],
  presentation: ['api', 'render', 'islands', 'design'],
  infrastructure: INFRA_AREAS,
  // `runtime` and `commands` are different things: a `commands/` file is one
  // argv verb, and `runtime/` is what every verb shares before one is chosen —
  // `dispatch.ts` picks the verb, `command-help.ts` prints the list,
  // `schema-loader.ts` resolves the config every verb operates on. The name
  // matches the island and api tiers for the same reason it does there: it is
  // the floor a slug sits on, not a slug.
  //
  // `src/cli/index.ts` stays a LOOSE file at this root and is exempt by
  // {@link PINNED}, not by this list — see `layerManifest` in
  // `scripts/drift/check-layout.ts`. It is the binary's argv entry point, so
  // the module system chose the name and the position; a rule that flags the
  // one file it cannot move is a rule its reader learns to skip.
  cli: ['commands', 'runtime'],
  // ── The DATA trees, by exception (ADR-035) ────────────────────────────────
  //
  // Five of them — `docs`, `admin`, `library`, `skills`, `templates` — and none
  // is a layer in the dependency sense the other five are: nothing flows through
  // them, and the arrow `Presentation → Application → Domain ← Infrastructure`
  // does not gain a node for any of them. They are trees of DATA the binary
  // ships, declared here because this manifest is the ONE place `src/` says what
  // its children are — and because `layerManifest` in
  // `scripts/drift/check-layout.ts` fails CLOSED on an undeclared layer, so a
  // tree absent from this list is a tree that cannot land at all.
  //
  // `docs` is the cross-cutting half of the manual. Most prose is co-located
  // (`llms.docs.md` beside `llms.ts`); what is left is a workflow spanning
  // features, which belongs to none of them. `sections/` holds the typed
  // manifests naming the fragments, the other three hold those articles.
  //
  // `admin` is the operator console: every piece of code the binary ships lives
  // under `src/`. `config/` is the declarative app config and `assets/` the
  // images it references. It is config DATA, not a fifth home for logic: the
  // `admin-config` boundary element lets it reach `domain-app-root` and
  // `domain-feature` TYPE-ONLY and nothing else.
  //
  // `design/` is the console's Claude Design REFERENCE, kept beside the console
  // it governs: `design-system/` and `canvas/` are GENERATED by
  // `bun run design:console` (the bundle export's `adapters/claude-design/`
  // project and canvas), `prototype/` is GENERATED by the same command from that
  // canvas (`scripts/lib/console-prototype/`), all three two-way synced with
  // claude.ai/design, and a `README.md` explains the set.
  // It is DATA that no code imports and the binary never embeds — nothing reaches
  // it through the import graph and no embed generator walks it — so every gate
  // judging authored source leaves its three folders out through ONE predicate,
  // `isConsoleDesignReference` (`scripts/lib/drift/walk.ts`). It carries no
  // `DIRECTORY_POLICY` row on purpose: the layout walk never enters those
  // folders, so a row would govern nothing, silently. Its freshness against the
  // config is the report-only `Console Design Reference Drift`.
  //
  // `use-cases`: one short article per thing a non-technical person asks for, linking the
  // request to the config and the engine features that answer it
  // (`docs/architecture/patterns/reference-prose.md` §2a). Cross-cutting by construction,
  // like `guides`, which is why it is a sibling of the three article directories and not
  // a co-located fragment.
  docs: ['sections', 'get-started', 'guides', 'operations', 'use-cases'],
  admin: ['config', 'assets', 'design'],
  // ── The THIRD data tree: the installable library (ADR-035 A1) ─────────────
  //
  // Preconfigured blocks, connections and automation recipes an operator
  // copies INTO their own config with `sovrium library add`. Shipped in the
  // binary so the catalogue works offline; never executed at install — an
  // entry is a typed config fragment plus metadata, and installing one writes
  // a file the operator then owns. Reached LAZILY and only from the `library`
  // commands and the docs renderer: nothing on the `sovrium start` boot path
  // may import it (the boundary rules in ADR-035 A1 hold who may).
  //
  // Children are the entry KINDS plus the two things every kind shares:
  //
  // - `block`, `connection`, `recipe` — ONE FILE per entry, named by its slug,
  //   so the id `connection/qonto` IS the path `connection/qonto.ts`. Flat on
  //   purpose: a directory per entry would hold one file and a fragment, which
  //   is the click-that-yields-nothing `singleton-dir` exists to flatten.
  // - `manifest` — the entry SHAPE (`define.ts`) and the catalogue, the ONE
  //   module anything outside this tree may import. Not loose at the root:
  //   `loose-file-in-slug-parent` would refuse both, and neither has an outside
  //   authority naming its position the way `src/admin/app.ts` does.
  // - `generated` — machine output (per-provider operation tables). Its files
  //   are `.json.gz`, which the layout walk does not read, so it deliberately has
  //   NO `DIRECTORY_POLICY` row — a row there would govern nothing, silently.
  //   The gate that holds it is its own generator's drift check.
  //
  // A fourth kind (`bundle`) joins this list in the change-set that ships the
  // first bundle, not before: an exact manifest lists what exists or is about
  // to, never what might.
  //
  // - `kit` — the BUILDER code every `block/*.ts` composes with (`block-kit.ts`,
  //   `navigation-block-kit.ts`, … the `*-block-kit.ts` files and their parts).
  //   In `manifest/` they would sit against its stated purpose ("the entry
  //   shape and the catalogue"), which is how a data directory turns into a
  //   code directory nobody declared. The boundary element needs nothing:
  //   `library-catalogue` claims `src/library/**/*` already.
  library: ['manifest', 'kit', 'block', 'connection', 'recipe', 'generated'],
  // ── The FOURTH data tree: the Agent Skills (ADR-035 A2) ───────────────────
  //
  // Judgement Sovrium ships to the AI a user edits their config with —
  // workflow, patterns, anti-patterns — in the open Agent Skills format.
  // Embedded in the binary, written into a project by `sovrium init` and
  // `sovrium skills`, never executed, and NOT the manual: `sovrium docs` never
  // renders a skill, and a skill never restates an option list the manual owns.
  //
  // The list names SKILLS rather than kinds, unlike the three trees above, and
  // that is the format's decision rather than this law's: every host discovers
  // a skill as `<name>/SKILL.md`, one directory per skill, with the directory
  // name equal to the skill's `name`. A grouping directory between `skills/`
  // and the skill would make it undiscoverable. So each child IS a published
  // name, and the entry file is named by the format too — see
  // `EXTERNALLY_NAMED_FILES` in `layout-policy.ts`, which is how `SKILL.md`
  // passes `non-kebab` without a pin.
  //
  // Adding a skill is therefore a TWO-owner change: the prose (its owner's) and
  // one word here (this file's). An exact manifest lists what exists or is
  // about to, never what might.
  //
  // `'current'` in DIRECTORY_POLICY. There is no pin: an entry file needs no
  // exception.
  skills: [
    'sovrium-app',
    'sovrium-data-model',
    'sovrium-pages',
    'sovrium-automations',
    'sovrium-seo-geo',
    'sovrium-report-issue',
    'sovrium-design',
    'sovrium-security',
    'sovrium-performance',
    'sovrium-agents',
    'sovrium-translate',
  ],
  // ── The FIFTH data tree: the shipped templates (ADR-035 A4) ───────────────
  //
  // The demo apps `sovrium init --template <slug>` scaffolds and the binary
  // embeds: per template `app.yaml`, `config/`, `seed/`, `public/`, content
  // `*.md` and one `template.yaml`, plus `catalog.json` and a pinned
  // `README.md` at the root. Pure config DATA: no `.ts`, `.tsx` or `.js` (its
  // `DIRECTORY_POLICY` row forbids them), and the wrappers a scaffold carries
  // (`CLAUDE.md`, `.env.example`, a README, a licence) are GENERATED at the two
  // exits from `template.yaml`, never kept here.
  //
  // On the `skills` model: each child IS a published name — the slug a user passes to
  // `--template` and the `sovrium/<slug>-template` repository — so the list names
  // templates rather than kinds, and adding a template is a two-place change (the
  // content, and one word here). A template is named for the job it does, never for a
  // tool it imports from, and its stories and specs are found through
  // `scripts/lib/template-names.ts`.
  //
  // The NAME is shared with an infrastructure AREA, `templates` in
  // `MEASURED_INFRA_AREAS` (the Handlebars engine that renders automation
  // templates). The two never meet: a layer is the second segment of a path and
  // an area the third, under `infrastructure/`, so `src/templates/` and
  // `src/infrastructure/templates/` are different directories that no rule
  // reads as one. Both are kept rather than renaming either: each is the honest
  // word for what it holds.
  templates: [
    'automations',
    'backend',
    'client-intake',
    'crm',
    'equipment-loans',
    'expenses',
    'hello-world',
    'hiring',
    'inventory',
    'invoicing',
    'order-management',
    'projects',
    'prospecting',
    'registrations',
    'social-media',
    'staff-requests',
    'survey',
    'website',
  ],
})

// ─── Banned directory names ───────────────────────────────────────────────────

/**
 * Names that mean "I did not decide", and are therefore not decisions.
 *
 * A directory called `utils` accepts any file, which makes every file's home
 * defensible and none of them derivable — the exact property this law removes.
 */
export const BANNED_DIR_NAMES: readonly string[] = [
  'utils',
  'helpers',
  'shared',
  '_shared',
  'common',
  'misc',
  'lib',
  'core',
  'internal',
]

/**
 * Per-root exemptions, because the two trees genuinely differ.
 *
 * `scripts/lib/` is not a grab-bag: it has a WRITTEN membership rule — imported
 * by ≥2 scripts, run directly by none, no `import.meta.main` — which is exactly
 * what `src/utils/` never had. Banning the name there would rename the one
 * directory in the tooling whose contents ARE derivable, and buy nothing. Under
 * `src/` there is no such rule, and no exemption.
 */
export const BANNED_DIR_EXEMPTIONS: Readonly<Record<LayoutRoot, readonly string[]>> = Object.freeze(
  {
    src: [],
    scripts: ['lib'],
  }
)

/** Whether a directory name is banned under `root`. */
export const isBannedDirName = (root: LayoutRoot, name: string): boolean =>
  BANNED_DIR_NAMES.includes(name) && !BANNED_DIR_EXEMPTIONS[root].includes(name)

// ─── scripts/ ─────────────────────────────────────────────────────────────────

/**
 * The exact children `scripts/` may have — named after WHY a file runs.
 *
 * "Why it runs" rather than "what it does" is the trick: a check and a build
 * script can look identical and belong in different places, and the registry
 * that invokes them is the thing an agent can actually look up.
 *
 * There is no `db/`: the two files it would hold
 * (`generate-sqlite-migrations.ts` and `postprocess-drizzle-migrations.ts`) are
 * fewer than {@link MIN_FILES_PER_DIR}. Both are commands a developer runs from
 * `package.json`, so they live in `dev/`. Add `db` back the day a third one
 * appears.
 */
export const SCRIPTS_CHILDREN: readonly string[] = [
  'quality',
  'drift',
  'progress',
  'build',
  'release',
  'dev',
  'harness',
  'hooks',
  'test',
  'migration',
  'baselines',
  'lib',
]

/**
 * The SIX registries that make a script reachable.
 *
 * This is knip's `entry` set in the target layout, and it is six rather than
 * the four a first census found: `bunfig.toml` and `.claude/settings.json` each
 * invoke a script nothing imports, so a four-entry list reports live scripts as
 * dead.
 *
 * Paths are written in their TARGET spelling, so this doubles as the list the
 * `scripts/` layout has to make true.
 */
export const SCRIPTS_REGISTRIES: readonly string[] = [
  'package.json',
  '.github/workflows/*.yml',
  'scripts/quality/check-drift.ts',
  'scripts/quality/check-quality.ts',
  'bunfig.toml',
  '.claude/settings.json',
]
// ─── Capability homes ────────────────────────────────────────────────────────────

export interface CapabilityHome {
  readonly capability: string
  /**
   * Which tree this row governs.
   *
   * Load-bearing, and the omission of it was a measured false positive: SC2's
   * spawn ban is a rule about TOOLING, and applied to `src/` it reported
   * `src/cli/update.ts` — which spawns the installer, correctly, in a process
   * whose whole job is to spawn it. A capability row with no root is a rule
   * about the wrong tree.
   */
  readonly roots: readonly LayoutRoot[]
  readonly homes: readonly string[]
  readonly why: string
}

/**
 * Where each capability is allowed to live.
 *
 * A "capability" here is something a file DOES that decides which layer it
 * belongs to — registering an HTTP route, rendering React on the server,
 * starting a child process. These rows are what make placement derivable from
 * behaviour rather than from taste, and each prevents one defect: HTTP handling
 * in two layers, server rendering in two trees, a script spawning a child that
 * nothing kills on timeout.
 */
export const CAPABILITY_HOMES: readonly CapabilityHome[] = [
  {
    capability: 'hono-route',
    roots: ['src'],
    homes: [
      'src/presentation/api/',
      'src/infrastructure/server/compose-hono-app.ts',
      // The one PERMANENT carve-out, and it is not a route in the sense this
      // row governs. `static-assets.ts` registers nine Hono routes that serve
      // BUILD ARTEFACTS — the client bundle, the island chunks, the compiled
      // CSS, the public directory — off paths the bundler decides. It answers
      // no request about the app's data, holds no handler logic a slug could
      // own, and its inputs are `dist/` and the embedded asset manifest, so
      // moving it into `presentation/api/` would put a file whose entire
      // subject is the build output into the layer that must not know the
      // build output exists.
      //
      // Registered rather than left to report: a finding that is never actioned
      // teaches its reader to skip a line. The carve-out is the DIRECTORY:
      // `client-chunk-routes.ts` and `island-assets.ts` register the same
      // build-artefact routes. Every file in `route-setup/` serves `dist/` or the
      // embedded asset manifest, so the directory IS the carve-out. A data route
      // landing here would pass this rule, so review a new file there against the
      // paragraph above.
      'src/infrastructure/server/route-setup/',
    ],
    why: 'HTTP handling has one home; a route registered in another layer points an arrow backwards',
  },
  {
    capability: 'react-dom-server',
    roots: ['src'],
    homes: [
      'src/presentation/render/',
      'src/infrastructure/layers/page-renderer-layer.ts',
      'src/infrastructure/layers/form-renderer-layer.ts',
    ],
    why: 'server rendering has one home; a second one closes an import cycle',
  },
  {
    capability: 'spawn',
    roots: ['scripts'],
    homes: [
      'scripts/lib/effect/',
      'scripts/hooks/',
      // SELF-REFERENCE, not an exception to the rule. `check-layout.ts` holds
      // the regex that DEFINES this capability, so its source necessarily
      // contains the marker text — and the marker lives beside the scan that
      // uses it precisely so the two cannot drift apart. The gate's
      // comment-stripping (`withoutComments`) removes every prose mention; what
      // is left is one regex literal, which is real code and will always match.
      'scripts/drift/check-layout.ts',
      // RUNTIME, not preference. `ensure-binary.ts` is imported by
      // `specs/global-setup.ts`, which runs under plain NODE (ADR-028), and
      // `lib/effect/command-service.ts` imports Bun's own `bun` module — so the
      // service is unreachable from here by construction, not by choice. Its
      // own docblock has said so since long before this row existed, and
      // `node:child_process.spawnSync` is the one spawn primitive both runtimes
      // have. The spawn it makes is a single `bun build --compile` under an
      // explicit 15-minute deadline, not a long-lived child.
      'scripts/build/ensure-binary.ts',
    ],
    why: 'SC2 — a child started anywhere else is a child nobody kills on timeout',
  },
  {
    capability: 'readdir-sync',
    roots: ['scripts'],
    homes: [
      'scripts/lib/',
      // Two walkers `walkSync` cannot express, and converting them would LOSE
      // behaviour rather than gain it. `collectMigrationFolders` excludes named
      // subdirectories at depth 0 only and THROWS on a `migration.sql` found
      // deeper — the throw is the guard that stops the binary shipping a
      // migration the runtime migrator can never resolve. `walkTemplates`
      // prunes by `.gitignore` rules as it descends, so the pruning decision is
      // per-directory and cannot be expressed as a file filter. Neither
      // swallows a read failure, which is the defect this capability row is
      // actually about.
      'scripts/build/generate-embedded-static-assets.ts',
    ],
    why: 'SC6 — one tested walker; a hand-rolled one can swallow an unreadable root',
  },
  {
    capability: 'ts-create-source-file',
    roots: ['scripts'],
    homes: ['scripts/lib/'],
    why: 'SC6 — `lib/ts-ast-reader.ts` is the tested parser, and every check reads through it',
  },
  {
    capability: 'baseline-json-io',
    roots: ['scripts'],
    homes: ['scripts/lib/'],
    why: 'SC6 — one validated reader; a read-parse-cast can take a missing baseline for an empty one',
  },
  {
    capability: 'canary-interface',
    roots: ['scripts'],
    homes: ['scripts/lib/'],
    why: 'SC6 — one `Canary` shape and one runner, so every probe fails the same way',
  },
  {
    capability: 'unasserted-floor',
    roots: ['scripts'],
    homes: ['scripts/lib/'],
    why: 'SC6 — a `MIN_*` with no `assertFloor` beside it is a floor nothing enforces',
  },
]

export const isAtHome = (path: string, homes: readonly string[]): boolean =>
  homes.some((home) => (home.endsWith('/') ? path.startsWith(home) : path === home))
