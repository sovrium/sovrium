/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The per-directory contracts, the pinned paths and the size ceilings.
 *
 * This is the DATA half of `eslint/layout.ts`: the policy rows and the pins,
 * which do not fit beside the vocabulary under the 400-code-line ceiling
 * that module's own {@link CEILINGS} table declares. `layout.ts` re-exports
 * everything here, so consumers still import from ONE place and the split is
 * invisible to them.
 *
 * The ceiling is not ENFORCED here — `eslint/base.config.ts` ignores `eslint/**`
 * entirely, so nothing lints either file. Splitting anyway is the point: a law
 * whose first act is to exempt itself is not a law, and this is the pair of
 * files where that would be most visible.
 */

// ─── Shared types ─────────────────────────────────────────────────────────────

/** The two trees this law governs. They have DIFFERENT laws; see `layout.ts`. */
export type LayoutRoot = 'src' | 'scripts'

/**
 * Whether a row describes the tree as it IS, or as it is planned.
 *
 * Some of this law is enforceable and some is a destination. A consumer that
 * cannot tell the two apart either reports the whole target tree as drift on
 * day one, or waits for the last move to enforce anything.
 */
export type PolicyStatus = 'current' | 'target'

/** One directory's contract: what it is for, and what may and may not live in it. */
export interface DirectoryPolicy {
  readonly root: LayoutRoot
  readonly glob: string
  readonly purpose: string
  /** Allowed file shapes, as basename globs. Empty = any kebab-cased name. */
  readonly require: readonly string[]
  /** Shapes refused HERE even though they are legal elsewhere in the tree. */
  readonly forbid: readonly string[]
  readonly maxLines: number
  readonly status: PolicyStatus
}

/**
 * Row constructor with the two commonest defaults applied.
 *
 * `forbid: []` and `status: 'current'` are the majority answer, and spelling
 * them on every row costs sixty lines that say nothing. The defaults are
 * applied FIRST so a row that overrides them wins.
 */
const policy = (
  row: Omit<DirectoryPolicy, 'forbid' | 'status'> & Partial<DirectoryPolicy>
): DirectoryPolicy => ({ forbid: [], status: 'current', ...row })

// ─── src/ ─────────────────────────────────────────────────────────────────────

/**
 * The argv verbs that keep their private helpers in `src/cli/commands/<verb>/`.
 *
 * Five held eighteen to twenty-five `<verb>-*.ts` helpers in the flat directory,
 * the prefix doing the job a folder should: `seed`, `import`, `init`, `library`
 * and `design-system`. The sixth, `client`, holds the renderer beside the
 * runtime source it embeds verbatim in the generated client
 * (`scripts/build/generate-embedded-client-runtime.ts` reads `client/runtime.ts`
 * by path). The seventh, `organizations`, holds what its six acts do. Inside the folder the prefix is dropped (`seed-write.ts` became
 * `seed/write.ts`).
 *
 * Each name is the VERB a user types, not a feature slug: `init`,
 * `design-system` and `client` are no slug at all, and `seed`, `import` and
 * `library` merely coincide with one. That is why the slug-alias exemption
 * below names `design-system` for this prefix and nothing else.
 */
export const CLI_VERB_HELPER_DIRS: readonly string[] = [
  'client',
  'design-system',
  'import',
  'init',
  'library',
  'organizations',
  'seed',
]

const SRC_POLICY: readonly DirectoryPolicy[] = [
  policy({
    root: 'src',
    glob: 'src/*.ts',
    purpose: 'the Live composition root, and nothing else',
    require: ['index.ts'],
    forbid: ['*'],
    maxLines: 400,
  }),
  policy({
    root: 'src',
    glob: 'src/cli/commands/*.ts',
    purpose: 'one file per argv verb',
    require: ['*.ts'],
    maxLines: 400,
  }),
  // A verb whose private helpers outgrew a flat prefix family keeps them in a
  // subdirectory NAMED AFTER THE ARGV VERB, while its entry stays at
  // `commands/<verb>.ts`, the path the dispatcher and the dispatch table
  // resolve. The verbs that own one are ENUMERATED in
  // {@link CLI_VERB_HELPER_DIRS} rather than admitted by `*`, so an eighth is a
  // law change. Enumerating alone would not refuse it: `foreign-suffix` judges
  // only files a row MATCHES, and a file under an undeclared directory matches
  // no row and passes. The refusal is `eslint/layout.test.ts` ("the CLI verb
  // helper directories ARE the real tree"), which fails on a directory on disk
  // that the list does not name, and on a listed one without its entry.
  policy({
    root: 'src',
    glob: `src/cli/commands/{${CLI_VERB_HELPER_DIRS.join(',')}}/*.ts`,
    purpose: "a verb's private helpers; the verb's entry stays at `commands/<verb>.ts`",
    require: ['*.ts'],
    maxLines: 400,
  }),
  // It exists so that the CLI's shared machinery is not loose beside
  // `index.ts`: `dispatch.ts` chooses the verb, `command-help.ts` prints the
  // list of them, `schema-loader.ts` resolves the config every verb operates
  // on. None of the three IS a verb, so none of them belongs in `commands/`.
  //
  // `require: []` rather than a shape list, for the reason the api and render
  // rows below record at length: `require` is an allow-list that WINS
  // OUTRIGHT, so a `'*.ts'` in it silently kills every `forbid` beside it and
  // the row would govern nothing. The forbids are what this row can actually
  // decide — a CLI tier holds no port Live and registers no HTTP route.
  policy({
    root: 'src',
    glob: 'src/cli/runtime/*.ts',
    purpose: 'TIER: what every argv verb shares before one is chosen',
    require: [],
    forbid: ['*-live.ts', '*-routes.ts', '*-island.tsx'],
    maxLines: 400,
  }),
  // A `current` row matching nothing is vacuous, because `suffixes()` in
  // `scripts/drift/check-layout.ts` iterates the files that EXIST and looks up
  // the row, whereas a `target` row left standing after the files arrive
  // silently exempts all of them from the suffix law. Unlike `PINNED`, no
  // ratchet in `eslint/layout.test.ts` asserts either direction for
  // `DIRECTORY_POLICY`, so nothing reports a stale spelling.
  //
  // `maxLines: 400` restates the `src/**` default in
  // `eslint/size-limits.config.ts` rather than adding an override, and that is
  // deliberate: the widest file, `date-tokens.ts`, passes the same 400 under
  // `skipBlankLines`/`skipComments`.
  policy({
    root: 'src',
    glob: 'src/domain/kernel/*/*.ts',
    purpose: 'feature-free pure helpers, grouped by topic',
    require: ['*.ts'],
    forbid: ['*-live.ts', '*-routes.ts'],
    maxLines: 400,
  }),
  // `config-rejected.ts` and `driver-failure.ts` are ENUMERATED rather than
  // globbed, and that is a statement about the tree rather than an exemption for
  // two files. Everything else here is a tagged error named `<thing>-error.ts`;
  // these two are tagged errors named after the CONDITION. `eslint/file-naming.config.ts`
  // derives its `check-file` map from this table, so a policy row that does not
  // describe the tree fails the build instead of merely reading wrong.
  //
  // The FIX is a rename (`config-rejected-error.ts`, `driver-failure-error.ts`)
  // with every importer, after which these two entries go. Listing them is
  // how the row stays true until then; widening it to `*.ts` would have made the
  // whole row vacuous, which is the defect the api and infrastructure rows below
  // record.
  policy({
    root: 'src',
    glob: 'src/domain/errors/*.ts',
    purpose: 'tagged domain errors',
    require: [
      '*-error.ts',
      'create-tagged-error.ts',
      'config-rejected.ts',
      'driver-failure.ts',
      'index.ts',
    ],
    maxLines: 400,
  }),
  policy({
    root: 'src',
    glob: 'src/domain/models/app/*/*.ts',
    purpose: 'the AppSchema mirror: one directory per feature slug',
    require: ['*.ts', '*-validation.ts', '*-service.ts', 'index.ts'],
    forbid: ['*-live.ts'],
    maxLines: 800,
  }),
  policy({
    root: 'src',
    glob: 'src/domain/models/api/*/*.ts',
    purpose: 'wire contracts; the HTTP ones are rendered into OpenAPI',
    require: ['*.ts'],
    forbid: ['*-live.ts'],
    maxLines: 800,
  }),
  policy({
    root: 'src',
    glob: 'src/domain/models/process-env/*.ts',
    purpose: 'process environment shapes',
    require: ['*.ts'],
    maxLines: 800,
  }),
  // The migration importer. The ROOT row holds the shared core (the canonical
  // model, the field and table mappers, the report); the sub-area rows hold
  // `flow/`, `formula/`, `form/` and `vendors/` (see `IMPORT_SUBAREAS` in
  // `eslint/layout.ts`), and the enforcing `import-subarea` rule fails any root
  // file a sub-area claims. Code, not schema data: the `src/**` 400-line
  // ceiling applies.
  policy({
    root: 'src',
    glob: 'src/domain/models/import/*.ts',
    purpose:
      "the migration importer's shared core: canonical model, field and table mappers, report",
    require: ['*.ts'],
    forbid: ['*-live.ts'],
    maxLines: 400,
  }),
  // One row per sub-area rather than one `import/*/*.ts` glob: a row's ratchet
  // keys on the directory before its first wildcard, which for that glob is
  // `import/` itself — present today — so it would have read as "arrived".
  // Spelled out rather than mapped from `IMPORT_SUBAREAS`: this module may not
  // import `layout.ts`, which re-exports it.
  ...(
    [
      ['flow', 'automation flows (Zapier, Make, n8n graphs) mapped to automations'],
      ['formula', 'the formula lexer, parser and emitters'],
      ['form', 'form logic, questions and branches'],
      ['vendors', "one source product's adapter and helpers, named by its product prefix"],
    ] as const
  ).map(([area, purpose]) =>
    policy({
      root: 'src',
      glob: `src/domain/models/import/${area}/*.ts`,
      purpose: `importer sub-area: ${purpose}`,
      require: ['*.ts'],
      forbid: ['*-live.ts'],
      maxLines: 400,
    })
  ),
  // The public config TYPES. `src/index.ts` re-exports them, so
  // `scripts/build/build-types.ts` reads one entry.
  policy({
    root: 'src',
    glob: 'src/domain/models/config-types/*.ts',
    purpose: 'the TypeScript types a config is authored against, shipped as sovrium.d.ts',
    require: ['*.ts'],
    forbid: ['*-live.ts', '*-validation.ts', '*-service.ts'],
    maxLines: 400,
    status: 'current',
  }),
  policy({
    root: 'src',
    glob: 'src/application/use-cases/*/*.ts',
    purpose: 'Effect programs orchestrating ports; no loose files at the root',
    require: ['*.ts'],
    forbid: ['*-live.ts', '*-routes.ts'],
    maxLines: 400,
  }),
  policy({
    root: 'src',
    glob: 'src/application/ports/*/*.ts',
    purpose: 'port declarations: repositories, services, contracts',
    require: ['*.ts'],
    forbid: ['*-live.ts'],
    maxLines: 400,
  }),
  policy({
    root: 'src',
    glob: 'src/application/errors/*.ts',
    purpose: 'tagged application errors',
    require: ['*-error.ts', 'index.ts'],
    maxLines: 400,
  }),
  // `require` was `['*-live.ts', '*-adapter.ts', '*.ts']` and is now `[]`, which
  // is the same correction the api slug row and the render row record above: the
  // audit reads `require` as an allow-list that WINS OUTRIGHT, so the trailing
  // `*.ts` made the `forbid` beside it unreachable. The row read as "Lives and
  // adapters, never a route file" and in fact permitted any name at all,
  // including the route file it names.
  //
  // `[]` restores the forbid rather than imposing the two shapes, because an
  // infrastructure area legitimately holds more than a Live and an adapter —
  // `ollama-reachability.ts`, `signature.ts`, `channel-manager.ts` are each
  // named after what they hold, which is what the rest of this law asks for. No
  // `*-routes.ts` file exists anywhere under `src/infrastructure/`: the forbid
  // is a ratchet against the reverse import.
  policy({
    root: 'src',
    glob: 'src/infrastructure/*/*.ts',
    purpose: 'adapters and port Lives, one directory per area',
    require: [],
    forbid: ['*-routes.ts'],
    maxLines: 400,
  }),
  policy({
    root: 'src',
    glob: 'src/infrastructure/layers/*.ts',
    purpose: 'Layer composition only',
    require: ['*-layer.ts', 'index.ts'],
    maxLines: 400,
  }),
  // No `*.ts` catch-all beside `*-repository-live.ts`. A `require` list
  // containing `*.ts` permits everything, and `eslint/file-naming.config.ts`
  // derives its `check-file` map from this table, so a catch-all would silently
  // DROP the naming rule of this directory: every file here ends
  // `-repository-live.ts` (or `-repository-live.test.ts`, which
  // `ignoreMiddleExtensions` truncates to the same stem).
  policy({
    root: 'src',
    glob: 'src/infrastructure/database/repositories/*/*.ts',
    purpose: 'one repository Live per feature slug',
    require: ['*-repository-live.ts'],
    maxLines: 400,
  }),
  policy({
    root: 'src',
    glob: 'src/infrastructure/server/*.ts',
    purpose: 'the listener, its lifecycle, and the ONE Hono assembly',
    require: ['*.ts'],
    forbid: ['*-routes.ts'],
    maxLines: 400,
  }),
  // ── The HTTP surface ─────────────────────────────────────────────────────
  //
  // The three TIERS come first, and each forbids a route registration: a tier
  // holds what several slugs share, and a `routes.ts` in one would mean a URL
  // belonging to no feature. They are separate rows rather than carve-outs of
  // the slug row below because `globToRegExp` has no negation, so the slug glob
  // matches them too — and the audit loop returns on the FIRST violated row, so
  // overlapping rows compose correctly as long as each one only forbids what it
  // means.
  policy({
    root: 'src',
    glob: 'src/presentation/api/runtime/*.ts',
    purpose: 'TIER: helpers two or more api slugs share',
    require: [],
    forbid: ['routes.ts', '*-routes.ts', '*-live.ts'],
    maxLines: 400,
  }),
  policy({
    root: 'src',
    glob: 'src/presentation/api/middleware/*.ts',
    purpose: 'TIER: the app-wide Hono chain',
    require: [],
    forbid: ['routes.ts', '*-routes.ts', '*-live.ts'],
    maxLines: 400,
  }),
  // `openapi` is the one tier that DOES register routes, and the forbid the
  // other two carry is deliberately absent here: the document is assembled from every slug's fragment AND served from
  // `/api/openapi.json` plus the reference page, so `routes.ts` and
  // `expand-routes.ts` are correct in this directory. A tier that serves its own
  // artefact is still a tier — what makes `runtime` and `middleware` different
  // is that a URL in either would belong to no feature at all.
  policy({
    root: 'src',
    glob: 'src/presentation/api/openapi/*.ts',
    purpose: 'TIER: OpenAPI document assembly, and the endpoints that serve it',
    require: [],
    forbid: ['*-live.ts'],
    maxLines: 400,
  }),
  // The slug row.
  //
  // **There is no `require` allow-list.** One reading `{routes.ts, *-routes.ts,
  // *-handlers.ts, *-guards.ts, openapi.ts, validation.ts, *-parsers.ts}` would
  // reject `oauth-flow.ts`, `webhook-dedup.ts`, `chat-activity-log.ts`,
  // `signed-urls.ts`, `field-rules.ts` and the rest. Every one is named after
  // what it holds, which is what the rest of this law asks for.
  //
  // So the row now states what it can DECIDE — no infrastructure or island
  // shapes in the HTTP surface — and the conventional names (`routes.ts` as the
  // slug's entry point, `openapi.ts` for its document fragment) live in
  // `docs/architecture/layout.md` as prose, where a convention a machine cannot
  // adjudicate belongs.
  //
  // `require: []` is load-bearing: the audit reads `require` as an allow-list
  // that WINS OUTRIGHT, so a `'*.ts'` catch-all inside `require` silently kills
  // every `forbid` beside it.
  policy({
    root: 'src',
    glob: 'src/presentation/api/*/*.ts',
    purpose: 'everything that answers an HTTP request, by feature slug',
    require: [],
    forbid: ['*-live.ts', '*-repository-live.ts', '*-adapter.ts', '*-layer.ts'],
    maxLines: 400,
  }),
  // ── The SSR surface ──────────────────────────────────────────────────────
  //
  // The glob WIDENED from `render/*/*.{ts,tsx}` when the row went current, and
  // both halves of the widening are measured rather than defensive:
  //
  //   * `**/` instead of `*/` — `render/elements/crud-form/` and
  //     `render/scripts/client/` are depth 3, so a two-segment glob matches
  //     neither and seven files would have been exempt from the suffix law
  //     while the row read as governing the tree.
  //   * `.js` joins the extension set — `render/scripts/client/` holds the
  //     three STATIC browser scripts (`analytics.js`, `language-switcher.js`,
  //     `scroll-restoration.js`), copied verbatim into `dist/client-scripts/`
  //     rather than bundled. They are `.js` because nothing compiles them.
  //
  // `require` is `[]` and the shapes live in `forbid`, which is a CORRECTION
  // rather than a relaxation and the same one the api slug row records above:
  // the audit reads `require` as an allow-list that WINS OUTRIGHT, so the
  // drafted `require: ['*.ts', '*.tsx']` beside `forbid: ['*-island.tsx']`
  // would have made the forbid unreachable — `*-island.tsx` matches `*.tsx`.
  // The row would have banned nothing at all, silently, from the day it went
  // current.
  policy({
    root: 'src',
    glob: 'src/presentation/render/**/*.{ts,tsx,js}',
    purpose: 'the ONE server-side rendering tree',
    require: [],
    forbid: ['*-island.tsx', '*-live.ts', '*-adapter.ts', '*-layer.ts', '*-routes.ts'],
    maxLines: 400,
  }),
  // The neutral leaf.
  //
  // The `require` allow-list has seven shapes. `{*-recipes.ts, *-classes.ts,
  // *-tokens.ts}` alone would reject `class-merge.ts`, `css-var.ts`,
  // `component-floor.ts`, `component-recipe-defaults.ts`,
  // `tokens.generated.ts`, `auth-form-types.ts`, `avatar-initials.ts`,
  // `field-display.ts`, `field-type-behavior.ts`, `filter-expression.ts`,
  // `string-utils.ts`, `lucide-icon-node.ts` and the four `.tsx` glyph/parts
  // modules. Every one of them is a recipe INPUT or a recipe HELPER — the
  // things the `*-classes.ts` files are made of.
  //
  // AND THE `*-recipes.ts` SHAPE MUST NOT BECOME A REQUIREMENT. The
  // `*-default-classes.ts` files keep their basenames, because
  // `arbitrary-var-safelist.ts` matches
  // `entry.name.endsWith('-default-classes.ts')`; renaming them to
  // `design/<family>-recipes.ts` would silently empty the CSS arbitrary-value
  // safelist, with no error anywhere and a stylesheet missing every runtime
  // `v('sv-X', T.Y)` class.
  //
  // So the row states what it can DECIDE — no island entry point, no route
  // registration, no port Live in a leaf that both trees import — and
  // `require: []` says "any kebab name". Spelling the widened set as an
  // allow-list was tried first and rejected for the reason the render row above
  // records: a `require` containing `'*.ts'` WINS OUTRIGHT and kills every
  // `forbid` beside it, so the list would have read as seven documented shapes
  // while enforcing nothing. The conventional names (`*-default-classes.ts` for
  // a recipe, `*-tokens*.ts` for a token catalogue) live in
  // `docs/architecture/layout.md` as prose, where a convention a machine cannot
  // adjudicate belongs.
  //
  // `*.tsx` is not forbidden. Four `.tsx` files live here (`form-glyphs`,
  // `nav-menu-parts`, `step-rail`, `lucide-glyph`): they return React nodes
  // that BOTH an island and an SSR renderer mount, which is the definition of
  // this directory.
  policy({
    root: 'src',
    glob: 'src/presentation/design/*.{ts,tsx}',
    purpose: 'class recipes and tokens shared by render AND islands — a neutral leaf',
    require: [],
    forbid: ['*-island.tsx', '*-routes.ts', '*-live.ts', '*-adapter.ts', '*-layer.ts'],
    maxLines: 400,
  }),
  // ── the island tier ladder ─────────────────────────────────────────────
  //
  // Five rows for what was one. `src/presentation/islands/**/*.tsx` said
  // "browser code, one directory per component type" and that was true of about
  // half the tree: the other half was `_shared/`, `shared/`, `components/`,
  // `hooks/` and `recipes/`, five grab-bags the row could not describe and so
  // did not. The rows below say what each level of the tree IS.
  //
  // All five are `current`. The note on `domain/kernel` above says why the
  // status matters — a `current` row matching nothing is vacuous, a `target`
  // row left standing after the files arrive exempts every one of them
  // silently.
  //
  // `foreign-suffix` is report-only for `src/` (see `ENFORCED_RULES`), so these
  // rows PRINT rather than fail. That is the reason to get them exactly right
  // rather than roughly right: a report nobody can trust is read as noise.
  policy({
    root: 'src',
    glob: 'src/presentation/islands/*.{ts,tsx}',
    purpose: 'island ENTRY POINTS, plus the four files that mount them',
    // The four are enumerated rather than globbed, on the grounds this file
    // records for the CLI's database capabilities: a directory shape ADMITS A
    // NEW MEMBER SILENTLY, and the root of the island tree is exactly where a
    // stray helper would land. `client.ts` is the browser entry, `island-client.tsx`
    // the mount loop, `island-registry.ts` the lazy map (a `PINNED` path), and
    // `view-type-islands.ts` the view-type -> island-name table.
    require: [
      '*-island.tsx',
      'client.ts',
      'island-client.tsx',
      'island-registry.ts',
      'view-type-islands.ts',
    ],
    maxLines: 250,
  }),
  policy({
    root: 'src',
    glob: 'src/presentation/islands/runtime/*.{ts,tsx}',
    purpose: 'the tier FLOOR: runtime behaviour two or more islands share',
    require: [],
    // No island entry point: an island that mounts belongs to a component type,
    // not to the tier every component type imports.
    forbid: ['*-island.tsx', '*-routes.ts', '*-live.ts'],
    maxLines: 400,
  }),
  policy({
    root: 'src',
    glob: 'src/presentation/islands/hooks/*.ts',
    purpose: 'React hooks two or more islands share, and the policies they read',
    // `*-policy.ts` is a SHAPE, not an exception for the one file that has it
    // (`save-retry-policy.ts`): a hook's retry/backoff constants are data the
    // hook reads, and naming the single current file would have to be edited
    // the first time a second one appears.
    require: ['use-*.ts', '*-policy.ts'],
    maxLines: 400,
  }),
  policy({
    root: 'src',
    glob: 'src/presentation/islands/parts/**/*.{ts,tsx}',
    purpose: 'React parts two or more islands compose — the tier above hooks',
    require: [],
    // `*-island.tsx` is NOT forbidden here, and the exception is measured rather
    // than conceded: `parts/record-picker/record-picker-island.tsx` is a
    // registered island whose whole body is the shared record-picker part, so
    // the entry point and the part are one file. Forbidding the shape would
    // report a file nobody intends to move.
    forbid: ['*-routes.ts', '*-live.ts'],
    maxLines: 400,
  }),
  policy({
    root: 'src',
    glob: 'src/presentation/islands/admin/*/*.{ts,tsx}',
    purpose: 'one directory per admin console SURFACE',
    require: [],
    forbid: ['*-routes.ts', '*-live.ts'],
    maxLines: 250,
  }),
  policy({
    root: 'src',
    glob: 'src/presentation/islands/**/*.tsx',
    purpose: 'browser code, one directory per component type',
    require: ['*.tsx', '*.ts'],
    forbid: ['*-routes.ts'],
    maxLines: 250,
  }),
  // ── The two DATA trees (ADR-035) ──────────────────────────────────────────
  //
  // A row starts `'target'` because its directory does not exist yet and
  // `suffixes()` in `scripts/drift/check-layout.ts` skips a non-current row —
  // matching against one would report every file in a directory about to be
  // created. The change-set that creates each tree flips its rows, exactly as
  // the `PINNED` ratchet below requires. A `'target'` row over a directory that
  // exists means "unenforced", not "planned", so `eslint/layout.test.ts` fails
  // one.
  //
  // Note what is NOT here: a row for `src/**/*.docs.md`. A co-located fragment
  // is exempt from `require`/`forbid` by the `DOCS_SIBLING` predicate, on the
  // same argument that exempts `*.test.ts` — it is a sibling ABOUT the file
  // beside it, not a member of its directory's shape contract. Its size is
  // governed by {@link CEILINGS} instead.
  policy({
    root: 'src',
    glob: 'src/docs/sections/*.ts',
    purpose: 'one typed manifest per manual section — order, articles, directives',
    require: ['*.ts'],
    maxLines: 400,
  }),
  policy({
    root: 'src',
    glob: 'src/docs/get-started/*.md',
    purpose: 'the first-run walkthrough — prose spanning every feature at once',
    require: ['*.md'],
    maxLines: 400,
  }),
  policy({
    root: 'src',
    glob: 'src/docs/guides/*.md',
    purpose: 'a workflow spanning features, so it belongs to none of them',
    require: ['*.md'],
    maxLines: 400,
  }),
  policy({
    root: 'src',
    glob: 'src/docs/operations/*.md',
    purpose: 'running a deployed instance — policy, not configuration',
    require: ['*.md'],
    maxLines: 400,
  }),
  // `'current'` ahead of its first file, the templates argument: a current row
  // over an empty directory is vacuous (`suffixes()` walks files that exist),
  // whereas a `'target'` row would need a flip somebody could forget.
  policy({
    root: 'src',
    glob: 'src/docs/use-cases/*.md',
    purpose: 'one request a person makes, linked to the config and engine features that answer it',
    require: ['*.md'],
    maxLines: 100,
  }),
  policy({
    root: 'src',
    glob: 'src/admin/config/**/*.ts',
    purpose: 'the operator console as declarative config — one file per page or page group',
    require: ['*.ts'],
    // No route module and no Live layer: the console is CONFIG. A `*-routes.ts`
    // here would be the presentation layer growing a second home, which is the
    // defect `admin-config-only` already gates from the other direction.
    forbid: ['*-routes.ts', '*-live.ts', '*-island.tsx'],
    maxLines: 800,
  }),
  policy({
    root: 'src',
    glob: 'src/admin/assets/**/*',
    purpose: 'media the console config references; AVIF per the ecoconception R1 rule',
    require: [],
    forbid: ['*.png', '*.jpg', '*.jpeg'],
    maxLines: 400,
    // `**/*`, not `*`: every file the row governs sits one level down, in
    // `assets/samples/`. A glob that matches nothing raises nothing, ever, and
    // reads as a live rule for as long as nobody checks.
  }),
  // ── The THIRD data tree: the installable library (ADR-035 A1) ─────────────
  //
  // The change-set that creates a directory flips ITS row to `'current'` —
  // `eslint/layout.test.ts` fails a `'target'` row whose directory exists,
  // since such a row leaves the tree unenforced.
  //
  // One row per directory rather than one brace glob over all four, so each
  // flips with the directory it describes: a `{manifest,block,…}` glob roots at
  // `src/library/` and would force all four flips the day any one lands.
  //
  // `require: []` everywhere, for the reason the `cli/runtime` row records:
  // `require` is an allow-list that wins outright, so a `'*.ts'` there would
  // silently kill every `forbid` beside it. The forbids ARE the contract — an
  // entry is data, so no route, no Live layer and no browser code, ever. A
  // co-located `<slug>.docs.md` is exempt by `DOCS_SIBLING`, like a test.
  //
  // There is no row for `generated/`: its files are `.json.gz`, the layout walk
  // reads `.ts`/`.tsx`/`.js`/`.md` only, and a row over a shape the walk never
  // produces reads as enforcement and is not.
  policy({
    root: 'src',
    glob: 'src/library/manifest/*.{ts,tsx}',
    purpose:
      'the library entry SHAPE and the catalogue — the one module outside code may import, lazily',
    require: [],
    forbid: ['*-routes.ts', '*-live.ts', '*.tsx'],
    maxLines: 400,
    status: 'current',
  }),
  // The block BUILDERS.
  policy({
    root: 'src',
    glob: 'src/library/kit/*.{ts,tsx}',
    purpose: 'the builder code every library block composes with (`*-block-kit.ts` and its parts)',
    require: [],
    forbid: ['*-routes.ts', '*-live.ts', '*.tsx'],
    maxLines: 400,
    status: 'current',
  }),
  policy({
    root: 'src',
    glob: 'src/library/block/*.{ts,tsx}',
    purpose:
      'one installable UI block per file, named by its slug — a composition of existing component types',
    require: [],
    forbid: ['*-routes.ts', '*-live.ts', '*.tsx'],
    maxLines: 400,
    status: 'current',
  }),
  policy({
    root: 'src',
    glob: 'src/library/connection/*.{ts,tsx}',
    purpose: 'one installable connection per file, named by its provider slug',
    require: [],
    forbid: ['*-routes.ts', '*-live.ts', '*.tsx'],
    maxLines: 400,
    status: 'current',
  }),
  policy({
    root: 'src',
    glob: 'src/library/recipe/*.{ts,tsx}',
    purpose: 'one installable automation recipe per file, named by its slug',
    require: [],
    forbid: ['*-routes.ts', '*-live.ts', '*.tsx'],
    maxLines: 400,
    status: 'current',
  }),
  // ── The FOURTH data tree: the Agent Skills (ADR-035 A2) ───────────────────
  //
  // Unlike the library rows, `require` is the contract here and names exact
  // shapes, because the FORMAT decides them: the `src/*.ts` row above already
  // uses the exact-name form (`['index.ts']`), and `suffixes()` compiles each
  // shape with `globToRegExp`, so `'SKILL.md'` matches that basename and
  // nothing else — a `README.md` or a `notes.md` beside a skill's entry file is
  // a `foreign-suffix`, which is right: the format gives a skill directory one
  // file and three subdirectories.
  //
  // `evals/` follows the `claude plugin eval` suite layout
  // (`claude plugin eval --help`) — one DIRECTORY per case, not a single
  // `evals.json`:
  //
  //   evals/<case>/prompt.md           frontmatter + the prompt (or case.yaml)
  //   evals/<case>/graders/<name>.md   frontmatter `type`/`weight` + rubric
  //   evals/<case>/mocks/…             optional, overrides the suite mocks
  //   evals/<group>/<case>/…           grouping: a directory that is not a case
  //   evals/mocks/<server>/<tool>.md   suite-wide MCP mocks, `_server.md` too
  //   evals/results/<timestamp>/       run output — gitignored, never committed
  //   evals/<case>/case.yaml           `context.scaffold_script` names a `*.sh`
  //   evals/<case>/scaffold.sh         run by `--scaffold` with the run's cwd
  //   evals/fixtures/<app>/…           what a scaffold copies (not a case: no prompt.md)
  //
  // `**/*` rather than `*` so every one of those depths is governed; a `*` row
  // would match nothing at all, since no file sits directly in `evals/`. The
  // walk reads `.md` only, so `case.yaml`, `_tools.json` and fixtures are
  // listed for the reader rather than checked (the scaffold and the mocks:
  // `docs/infrastructure/testing/claude-plugin-eval.md`). Mock file names are
  // RAW MCP tool names (`browser_snapshot.md`), which the format decides — hence the
  // second `EXTERNALLY_NAMED_FILES` entry; case and grader names stay kebab.
  // Depth: grouping a case AND giving it case-level mocks reaches 8 segments
  // and fails `depth-over-7`; group, or mock per case, not both.
  policy({
    root: 'src',
    glob: 'src/skills/*/*',
    purpose: 'one Agent Skill Sovrium ships to its users — the entry file, named by the format',
    require: ['SKILL.md'],
    maxLines: 500,
    status: 'current',
  }),
  policy({
    root: 'src',
    glob: 'src/skills/*/references/*.md',
    purpose: 'detail a skill loads on demand; `*.generated.md` files are rendered from the schema',
    require: ['*.md'],
    maxLines: 400,
    status: 'current',
  }),
  policy({
    root: 'src',
    glob: 'src/skills/*/evals/**/*',
    purpose:
      'trigger/outcome evaluations for the skill (`claude plugin eval` layout); never embedded, never written by `sovrium skills`',
    require: ['*.md', '*.yaml', '*.json', '*.jsonl', '*.sh'],
    maxLines: 400,
    status: 'current',
  }),
  // ── The FIFTH data tree: the shipped templates (ADR-035 A4) ───────────────
  //
  // `src/templates/<slug>/**` is config DATA: `app.yaml`, `config/**`, `seed/**`,
  // `public/**`, `template.yaml`, and the content markdown a template's pages
  // read. The layout walk reads `.ts`/`.tsx`/`.js`/`.md` under `src/`, so of
  // all that it sees only the content `*.md` — which is what `require` allows —
  // and any code file, which is what `forbid` refuses: a `.ts` here is a
  // `foreign-suffix` finding, the mechanical half of "a template is pure data".
  // The yaml, json and assets are listed for the reader, not checked.
  //
  // `*/**/*` rather than `**/*`: the two root files (`catalog.json`, the
  // pinned `README.md`) are not inside a slug, and the slug directory itself is
  // `LAYER_CHILDREN.templates`' question. 800 lines because content prose is
  // data a template's pages render, not a module with one job.
  //
  // `'current'` from the commit that declared it, ahead of the files, and that
  // is the safe direction of the two: `suffixes()` iterates the files that
  // EXIST, so a current row over an empty set is vacuous, whereas a `'target'`
  // row left standing after the move would silently exempt every template file
  // from the suffix law. (`file-naming.config.ts` derives no `check-file` entry
  // from it either: `*.md` reduces to a catch-all stem, so the row is skipped
  // there and governed here.)
  //
  // Each template also COMMITS its design records, written by
  // `sovrium design-system <slug>/app.yaml --format design-md`: `DESIGN.md` and
  // `PRODUCT.md` at the slug root (their names are the formats', hence the two
  // `EXTERNALLY_NAMED_FILES` entries below), `.impeccable/design.json`, and one
  // `.impeccable/surfaces/<target>.md` brief per `design.zones` target. The
  // Impeccable format fixes those two paths, so `design.json` is a shape this
  // row accepts by NAME. It is an answer for `--explain` and for the reader
  // rather than a check: the walk reads neither `.json` nor a dot-directory.
  policy({
    root: 'src',
    glob: 'src/templates/*/**/*',
    purpose:
      'one shipped template: its config, seed, public assets, content, `template.yaml` and its design records — config DATA, never code',
    require: ['*.md', 'design.json'],
    forbid: ['*.ts', '*.tsx', '*.js'],
    maxLines: 800,
    status: 'current',
  }),
]

// ─── scripts/ ─────────────────────────────────────────────────────────────────

const SCRIPTS_POLICY: readonly DirectoryPolicy[] = [
  policy({
    root: 'scripts',
    glob: 'scripts/quality/*.ts',
    purpose: 'the steps `check-quality.ts` runs, and the orchestrator itself',
    require: ['check-*.ts', '*.test.ts'],
    maxLines: 820,
  }),
  policy({
    root: 'scripts',
    glob: 'scripts/drift/*.ts',
    purpose: 'the checks `check-drift.ts` registers; basenames ARE the gate names',
    require: ['check-*.ts', '*.test.ts'],
    maxLines: 820,
  }),
  policy({
    root: 'scripts',
    glob: 'scripts/progress/*.ts',
    purpose: 'the Tier-2 content pipeline',
    require: ['*.ts'],
    maxLines: 820,
  }),
  policy({
    root: 'scripts',
    glob: 'scripts/build/*.ts',
    purpose: 'artifact producers invoked by package.json or CI',
    require: ['*.ts'],
    forbid: ['check-*.ts'],
    maxLines: 820,
  }),
  // The template sources `generate-templates.ts` composes into `src/templates/`:
  // `catalog.yaml`, archetype trees and overlays. DATA, exactly like the
  // templates they become, so the same suffixes and the same refusal of code.
  // The walk reads only `.md` of these (and any code file, which `forbid`
  // refuses); the yaml, json and images are listed for the reader.
  policy({
    root: 'scripts',
    glob: 'scripts/build/template-sources/**/*',
    purpose:
      'the sources `generate-templates.ts` composes into `src/templates/`: catalogue, archetype trees, overlays — DATA, never code',
    require: [
      '*.md',
      '*.yaml',
      '*.yml',
      '*.json',
      '*.svg',
      '*.avif',
      '*.png',
      '*.jpg',
      '*.pdf',
      '*.ico',
      '*.txt',
      '*.css',
      '*.html',
      '.gitkeep',
    ],
    forbid: ['*.ts', '*.tsx', '*.js'],
    maxLines: 800,
    status: 'current',
  }),
  policy({
    root: 'scripts',
    glob: 'scripts/release/*',
    purpose: 'the release path',
    require: ['*.ts', '*.sh'],
    forbid: ['check-*.ts'],
    maxLines: 820,
  }),
  policy({
    root: 'scripts',
    glob: 'scripts/dev/*',
    purpose: 'commands a developer runs by hand',
    require: ['*.ts', '*.sh'],
    forbid: ['check-*.ts'],
    maxLines: 820,
  }),
  policy({
    root: 'scripts',
    glob: 'scripts/harness/**/*.ts',
    purpose: 'measurement tools that gate nothing',
    require: ['*.ts'],
    maxLines: 820,
  }),
  policy({
    root: 'scripts',
    glob: 'scripts/hooks/*.ts',
    purpose: 'Claude Code PreToolUse hooks; stdout is a protocol',
    require: ['*.ts'],
    maxLines: 820,
  }),
  policy({
    root: 'scripts',
    glob: 'scripts/test/*.ts',
    purpose: 'test-runner plug-ins: the bun test preload and the Playwright live reporter',
    require: ['*.ts'],
    maxLines: 820,
  }),
  policy({
    root: 'scripts',
    glob: 'scripts/baselines/*.json',
    purpose: 'every committed baseline and manifest a gate reads or writes',
    require: ['*.json'],
    forbid: ['*.ts'],
    maxLines: 820,
  }),
  policy({
    root: 'scripts',
    glob: 'scripts/lib/**/*.ts',
    purpose: 'imported by ≥2 scripts, run directly by none',
    require: ['*.ts'],
    forbid: ['check-*.ts'],
    maxLines: 820,
  }),
]

/** Every directory contract, `src/` first. */
export const DIRECTORY_POLICY: readonly DirectoryPolicy[] = [...SRC_POLICY, ...SCRIPTS_POLICY]

// ─── Pinned paths ─────────────────────────────────────────────────────────────

/** One sanctioned exception to the placement or boundary law. */
export interface PinnedPath {
  readonly path: string
  readonly reason: string
  readonly status: PolicyStatus
  /** For a pin that is a DRAIN rather than a permanent exception: what ends it. */
  readonly exit?: string
}

/**
 * The complete list of cross-layer exceptions.
 *
 * Every entry is a composition root or a deliberate port inversion, and each
 * carries its reason in the row rather than in a comment somewhere else: a pin
 * whose justification is not attached to it is indistinguishable from a pin
 * nobody has re-examined.
 *
 * `layout.test.ts` asserts that every `'current'` row exists on disk and every
 * `'target'` row does not — see the header of `layout.ts` for why the second
 * half of that is a feature.
 */
export const PINNED: readonly PinnedPath[] = [
  { path: 'src/index.ts', reason: 'the ONE Live composition root', status: 'current' },
  { path: 'src/cli/index.ts', reason: 'the argv entry point', status: 'current' },
  {
    path: 'src/infrastructure/layers/app-layer.ts',
    reason: 'composes every Live layer, so it names them all by construction',
    status: 'current',
  },
  {
    path: 'src/infrastructure/server/domain-runtime.ts',
    reason: 'builds the server-owned ManagedRuntime; imports createAppLayer',
    status: 'current',
  },
  {
    path: 'src/infrastructure/layers/page-renderer-layer.ts',
    reason: 'port inversion: infrastructure provides a presentation renderer',
    status: 'current',
  },
  {
    path: 'src/infrastructure/layers/form-renderer-layer.ts',
    reason: 'port inversion: infrastructure provides a presentation renderer',
    status: 'current',
  },
  {
    path: 'src/presentation/api/client.ts',
    reason: 'the only api file islands may import',
    status: 'current',
  },
  {
    path: 'src/presentation/islands/island-registry.ts',
    reason: 'the lazy island map; its dynamic imports are the bundle boundary',
    status: 'current',
  },
  {
    path: 'src/infrastructure/css/generated-css-assets.generated.ts',
    reason: 'generated; moves only with its generator',
    status: 'current',
  },
  {
    path: 'src/infrastructure/server/compose-hono-app.ts',
    reason: 'the ONE Hono assembly, and the only infra file that may import presentation routes',
    // The boundary rule that makes the pin MEAN something closes
    // `infrastructure-server`'s presentation allowances to everything else.
    status: 'current',
  },
  {
    path: 'src/presentation/api/compose-api-routes.ts',
    reason: 'the one chain of every `<slug>/routes.ts`',
    // It names each `<slug>/routes.ts` directly, which is what the reason above
    // describes.
    status: 'current',
  },
  // ── The five island entry points spelled `index.tsx` ────────────────────
  //
  // Each of these IS an island — a mounted component with a lazy chunk of its
  // own — that happens to be SPELLED `index.tsx`, exactly as `src/index.ts` and
  // `src/cli/index.ts` above are composition roots that happen to be spelled
  // `index`. The barrel rules and the 60-line ceiling read the filename and
  // conclude "re-export only"; here the filename is not a role, so all three
  // reported a component for being a component.
  //
  // WHY THE FIX IS A PIN AND NOT A RENAME, TODAY. The obvious repair is to
  // rename each to `<name>-island.tsx`, which would put it under the 250-line
  // island ceiling it actually belongs to. That is NOT a `git mv`:
  // the island payload budget derives a
  // chunk key from the BASENAME — `…/data-table/index.tsx` keys as `index` —
  // and `ISLAND_MOUNT_CEILINGS` in `scripts/drift/check-island-payload-budget.ts`
  // is keyed by that same string. Renaming without re-baselining the budget
  // silently drops each island's per-island mount ceiling, which is the one
  // guard on browser payload growth. So the rename and the re-key land together.
  //
  // Their `no-declarations-in-barrel` suppression keys in
  // `eslint-suppressions.json` stay until that rename for the same reason; see
  // `docs/architecture/layout.md`.
  ...(
    [
      'src/presentation/islands/ai-chat-island/index.tsx',
      'src/presentation/islands/data-table/import-csv-dialog/index.tsx',
      'src/presentation/islands/parts/code-editor-field/index.tsx',
      'src/presentation/islands/parts/rich-text-editor-field/index.tsx',
    ] as const
  ).map((path) => ({
    path,
    reason:
      'an island ENTRY POINT spelled `index.tsx`; the module system chose the name, not this law',
    status: 'current' as const,
    exit:
      'renamed to `<name>-island.tsx` and re-keyed in ISLAND_MOUNT_CEILINGS in the same change-set ' +
      '(islandChunkKey is basename-derived, so the rename is not a git mv)',
  })),
  // ── ADR-035: the four loose files at the roots of the two DATA trees ──────
  //
  // Each is a file at a LAYER ROOT, which `loose-file-in-slug-parent` refuses —
  // correctly, for code. These four are not code that could move down a level:
  // three of them are named by something outside this law, and the fourth is
  // the tree's own entry point.
  //
  // The rows started `'target'`, so `layout.test.ts` asserted the path did NOT
  // exist yet. That is the ratchet: the change-set that creates one must flip
  // its row to `'current'` or the test fails and says which path arrived. The
  // docs shim arrived with `src/docs/` and was flipped; the three `src/admin/`
  // rows are still ahead of their move.
  {
    path: 'src/docs/docs-fragments.d.ts',
    reason:
      'the ambient `declare module "*.docs.md"` shim; TypeScript 6 has no import-attribute ' +
      'module syntax, so the whole manifest tree fails to typecheck without it',
    status: 'current',
  },
  {
    // The other rows are pinned because something outside this law chose their
    // NAME. This one is pinned because its SUBJECT chose its position: it
    // asserts the manual's tree — every fragment has a manifest row and every
    // row a fragment, slugs unique across sections, no directive inside a
    // guide — and those facts span `sections/` and the three article
    // directories at once. Filed under any one child it would claim a narrower
    // subject than it has, and most of the fragments it checks live under
    // `src/domain/` anyway, so there is no child that would be more honest
    // than the root.
    path: 'src/docs/docs-structure.test.ts',
    reason:
      'the structure test of the docs tree as a whole; its subject spans every child of ' +
      'src/docs/ and the co-located fragments outside it, so no single child is its home',
    status: 'current',
  },
  {
    path: 'src/admin/app.ts',
    reason: 'the console app config entry point; `resolveAdminPresetApp()` imports it by this path',
    status: 'current',
  },
  {
    path: 'src/admin/preview.ts',
    reason: '`bun run app:admin` boots this file by name — the live preview entry point',
    status: 'current',
  },
  {
    path: 'src/admin/app.test.ts',
    reason:
      'the co-located unit test of the pinned `src/admin/app.ts` (it asserts the console ' +
      'declares no `design`, ADR-045 D12); a test sits beside the file it tests, and that ' +
      'file is pinned at the root of `admin/`, so its test is too',
    status: 'current',
  },
  {
    path: 'src/admin/assets/samples/README.md',
    reason:
      'a directory README, named by the universal convention every forge and editor renders ' +
      'on sight — the same authority that named the other pins, one layer further out than ' +
      'this repository. It documents the three sample media beside it, including the ffmpeg ' +
      'graphs that reproduce them, so it has to sit in that directory rather than anywhere ' +
      'this law would prefer. Surfaced by the `src/admin/` move: `non-kebab` walks `.md` for ' +
      '`src/` and is ENFORCING there, while `scripts/` keeps its own READMEs only because ' +
      'the walk declines that tree',
    status: 'current',
  },
  {
    path: 'src/admin/design/README.md',
    reason:
      'the directory README of the console design reference, named by the same universal ' +
      'convention as `assets/samples/README.md`: it explains the three data folders beside ' +
      'it (`design-system/`, `canvas/`, `prototype/`, which the layout walk never enters — ' +
      '`isConsoleDesignReference`) and how `bun run design:console` and claude.ai/design ' +
      'keep them in step, so it has to sit at their root',
    status: 'current',
  },
  // ── ADR-035 A1: the library's single entry point ──────────────────────────
  //
  // Two reasons for the pin, both about the file:
  //
  // 1. Its LENGTH is the entry count. One lazy `() => import('../connection/qonto')`
  //    line per entry — a literal specifier each, because a computed one is not
  //    bundled into the compiled binary — so it grows by exactly one line per
  //    entry and by nothing else.
  // 2. It is the ONE path outside code may name. The boundary rules in ADR-035
  //    A1 let the `library` commands and the docs renderer reach this tree and
  //    nothing else; a stable, pinned path is what those call sites import.
  {
    path: 'src/library/manifest/catalogue.ts',
    reason:
      'the library catalogue: one literal lazy-import line per entry, so its length IS the ' +
      'entry count; and the one module the `library` commands and the docs renderer import',
    status: 'current',
  },
  // The config-editor agent file (ADR-035 A2.9): a Claude Code subagent written
  // to `.claude/agents/sovrium-config-editor.md` by `sovrium init` and
  // `sovrium skills`. It is LOOSE in `src/skills/` rather than inside a skill
  // because it projects the whole SET — every reader of `LAYER_CHILDREN.skills`
  // treats a child directory as a skill, and a file inside one skill would
  // belong to that skill. The pin lifts the file-size ceiling; Skills Reference
  // Drift holds its body to `AGENT_BODY_MAX` lines and its frontmatter instead.
  // The templates' index (ADR-035 A4): one README at the tree's root describing
  // every template and how the tree is shaped. Loose at the layer root, where
  // `layer-child-not-in-manifest` would refuse a file that is no slug, and
  // upper-case by the README convention, which `non-kebab` would refuse.
  // `'current'` since the change-set that moved the tree under `src/`.
  {
    path: 'src/templates/README.md',
    reason:
      'the templates index: one README at the root of the template tree, describing every ' +
      'template; loose beside the slugs it indexes, and named by the README convention',
    status: 'current',
  },
  {
    path: 'src/skills/sovrium-config-editor.agent.md',
    reason:
      'the config-editor agent file: projects the whole skill set, so it sits beside the ' +
      'skills rather than inside one; the skills generator embeds it as a second export',
    status: 'current',
  },
]

// ─── Set-keyed parents ────────────────────────────────────────────────────────

/** A parent whose children are a KEYED SET, so a child's size is not its worth. */
export interface SetKeyedParent {
  readonly dir: string
  readonly why: string
}

/**
 * Parents whose children are exempt from {@link MIN_FILES_PER_DIR}.
 *
 * The floor asks "has this directory earned its name?", and for most of the
 * tree that is exactly the right question: a `foo/` holding one file is a click
 * that yields nothing, and the fix is to flatten it.
 *
 * It is the WRONG question for a directory that is one member of a KEYED SET.
 * Under the four parents below, the set of children is decided by something
 * outside this law — the feature vocabulary, or the URL surface — and every key
 * gets a directory whether its feature is large or small. A thin slug filed as
 * a loose file beside fat slugs filed as directories is not a tidier tree: it is
 * the same concern in two shapes, which is the defect the whole placement law
 * exists to remove. So the floor would push the tree toward the thing it is
 * meant to prevent.
 *
 * NOT a general small-directory exemption. A grouping directory inside a
 * mostly-flat parent — `use-cases/admin/config/`, `infrastructure/css/cache/`
 * — is not a member of any set, so it still has to earn its name and still
 * reports. That is the line: a set is uniform by construction, a grouping is a
 * choice somebody made.
 */
export const SINGLETON_EXEMPT_PARENTS: readonly SetKeyedParent[] = [
  {
    dir: 'src/application/use-cases',
    why: 'one directory per feature slug; a thin slug filed flat beside fat slugs filed in directories is the two-homes defect',
  },
  {
    dir: 'src/application/ports/repositories',
    why: 'one port per feature slug — the count is the number of slugs, not the amount written',
  },
  {
    dir: 'src/infrastructure/database/repositories',
    why: 'one repository Live per feature slug, paired 1:1 with the port directory above',
  },
  {
    dir: 'src/domain/models/api',
    why: 'one directory per feature SLUG holding wire contracts, keyed by the slug rather than by size — see API_ROUTE_FOLDS in eslint/layout.ts. A route group folded into a slug lands as a FILE there (`auth/scim.ts`) unless it has three files of its own, so no fold creates a one-file directory below this level',
  },
  {
    dir: 'src/domain/models/api/admin',
    why: "the admin console's endpoint groups, the same URL-keyed set one level down",
  },
]

// ─── Slug-alias scope ─────────────────────────────────────────────────────────

/** A subtree where a directory name is decided by something other than the slug vocabulary. */
export interface SlugAliasExemptPrefix {
  readonly prefix: string
  readonly why: string
  /**
   * Narrow the exemption to these alias spellings only. Omit to exempt the whole
   * subtree.
   *
   * Load-bearing for the database row, and the asymmetry it avoids is
   * easy to miss: exempting `src/infrastructure/database/` wholesale would also
   * silence `database/repositories/design-system/` and
   * `database/repositories/footprint/` — whose PORT siblings under
   * `application/ports/repositories/` keep reporting. A rule that flags one half
   * of a 1:1 pair and not the other is worse than one that flags both, because
   * the finding then reads as a fact about ports.
   */
  readonly aliases?: readonly string[]
}

/**
 * Subtrees the `slug-alias` rule does not govern, and what names them instead.
 *
 * The rule tests EVERY interior path segment against {@link SLUG_ALIASES}, with
 * no notion of which tree the segment is in. That is right for most of `src/`,
 * where a directory name is a feature spelling and a second spelling scatters
 * one concern. It is a category error in the three subtrees below, where the
 * name is decided by a different authority — and most of the rule's findings
 * would be in these three.
 *
 * Each row names the OTHER authority, because that is what makes the exemption
 * checkable rather than a tolerance. What none of them can check is that the
 * name is still a live property, table or URL — only that this law is not the
 * thing that decides it.
 */
export const SLUG_ALIAS_EXEMPT_PREFIXES: readonly SlugAliasExemptPrefix[] = [
  {
    prefix: 'src/domain/models/app/',
    why: 'every segment is an AppSchema PROPERTY PATH or a discriminant value — `pages/components/` is `app.pages[].components[]`, `automations/actions/automation/` is the action whose `type` is `automation`. AppSchema and `check-progress.ts` name this tree; the gate already declines depth and singletons here for the same reason',
  },
  {
    prefix: 'src/infrastructure/database/',
    aliases: ['schema'],
    why: '`schema` here is the SQL schema — the Drizzle table definitions and the dialect mirrors — not a spelling of the `config` slug. Scoped to that ONE spelling so the repository directories under this prefix keep reporting in step with their ports',
  },
  {
    prefix: 'src/domain/models/api/',
    why: 'BELOW the slug directory, a segment is a URL SUB-RESOURCE of the endpoint whose wire contract it holds: `models/api/admin/design-system/` is `/api/admin/design-system/*`, and renaming it to an internal slug would divorce the contract from the path it describes. The FIRST segment is not exempt in substance: `unknown-api-slug` holds it to the canonical slugs with no allow-list, and a route group whose URL segment is not a slug folds by `API_ROUTE_FOLDS` (decided 2026-10-30, W5-A2) — the same slug `src/presentation/api/` files its route module under',
  },
  {
    prefix: 'src/cli/commands/',
    aliases: ['design-system'],
    why: 'a directory here is named after the ARGV VERB whose private helpers it holds — `commands/design-system/` is `sovrium design-system` — so the CLI help text names it, not the slug vocabulary. Renaming it to a slug would divorce the helpers from the command a user types. Scoped to the ONE alias spelling present, `design-system` (32 findings without it): a seventh verb directory whose name is another alias is a law change, not a free pass',
  },
  {
    prefix: 'src/admin/config/',
    why: 'the SAME authority as the first row, one tree over: every segment is an AppSchema property path, because this tree IS an app config. `config/pages/` is `app.pages[]` and `config/components/` is `app.components[]` — two distinct keys an operator writes, so folding `components` into `pages` here would say two config keys are one spelling of a third thing. `config/pages/design-system/` is the console`s own route group, named after the URL an operator opens.',
  },
]

// ─── Barrels ──────────────────────────────────────────────────────────────────

/**
 * One top-level statement of a barrel, in the only two fields this law reads.
 *
 * Deliberately structural rather than an ESTree or a TypeScript node type. The
 * law has TWO readers with different parsers — `sovrium/no-declarations-in-barrel`
 * walks the ESTree `Program.body`, and `Layout Drift`'s `barrel-declares` row
 * walks a TypeScript `SourceFile.statements` — and the thing that must not
 * diverge between them is the ANSWER, not the parser. So each reader adapts its
 * own nodes to this shape and neither owns the rule.
 *
 * A regex listing `const|let|var|function|class|enum|interface|type` is a
 * keyword enumeration rather than a law. It misses a bare expression
 * statement, an `export default`, a re-export with no source (`export { x }`),
 * and `declare`/`abstract` — every one of which is a declaration a reader
 * cannot find by name, which is the whole reason the rule exists.
 */
export interface BarrelStatement {
  /** ESTree node type, or a TypeScript statement mapped onto one. */
  readonly type: string
  /** The module specifier, when the statement carries one. */
  readonly source?: unknown
}

/**
 * True when a statement is one of the three things a barrel may hold.
 *
 * An `import`, an `export … from` re-export (named or `*`), and nothing else.
 * Comments never reach here — neither parser reports them as statements — which
 * is why a documented barrel stays legal.
 *
 * Note what this deliberately REFUSES: `export { x }` with no `from`. It reads
 * like a re-export and is not one; the binding has to be imported or declared
 * in the file first, so the declaration is either present (a violation) or the
 * import is (in which case writing `export { x } from './x'` is both shorter
 * and findable).
 */
export const isBarrelPassThrough = (statement: BarrelStatement): boolean => {
  if (statement.type === 'ImportDeclaration') return true
  if (statement.type !== 'ExportNamedDeclaration' && statement.type !== 'ExportAllDeclaration') {
    return false
  }
  return statement.source !== undefined && statement.source !== null
}

// ─── Ceilings ─────────────────────────────────────────────────────────────────

/** One size ceiling. */
export interface Ceiling {
  readonly glob: string
  readonly maxLines: number
  readonly why: string
}

/**
 * File-size ceilings, MOST SPECIFIC FIRST — order is the rule.
 *
 * `index.*` at 60 beats every tree ceiling, because a barrel past sixty lines is
 * declaring things, and that is a different defect from a long module: the fix
 * is to move the declarations out, not to split the file.
 */
export const CEILINGS: readonly Ceiling[] = [
  { glob: '**/index.{ts,tsx}', maxLines: 60, why: 'a barrel re-exports; it does not declare' },
  {
    glob: 'src/presentation/islands/**/*-island.tsx',
    maxLines: 250,
    why: 'every byte ships to the browser',
  },
  // ADR-035, and it sits ABOVE the two tree rows below rather than beside the
  // `src/**` default, because `ceilingForPath` reads PREFIXES where this table
  // reads globs. `src/domain/models/{app,api}/**/*.ts` cannot match a `.md` at
  // all, but the cascade's equivalent branch is `startsWith('src/domain/
  // models/…')` — so a fragment in the schema mirror would take 800 and one
  // anywhere else 400, neither of which is what "a fragment documents one
  // thing" means. Order is the rule in both readers, so both say it here.
  {
    glob: 'src/**/*.docs.md',
    maxLines: 200,
    why: 'a fragment documents ONE thing — past 200 lines it is documenting two, and the second has its own file to sit beside',
  },
  // ADR-035 A2. Markdown, so `max-lines` never reads these rows — only the
  // gate's `ceilingForPath` does, and it must agree. The generated catalogue
  // references (`*.generated.md`) are exempt through GENERATED_GLOBS: their
  // length is the schema's, not an author's.
  {
    glob: 'src/skills/*/SKILL.md',
    maxLines: 500,
    why: 'the Agent Skills format caps an entry file at ~500 lines; past that, detail belongs in references/',
  },
  {
    glob: 'src/skills/*/references/*.md',
    maxLines: 400,
    why: 'one reference is one topic a skill loads on demand — the src/ default, stated for markdown',
  },
  {
    glob: 'src/domain/models/{app,api}/**/*.ts',
    maxLines: 800,
    why: 'schema DATA — the arms are mutually independent, so length is not load',
  },
  {
    glob: 'src/admin/config/**/*.ts',
    maxLines: 800,
    why: 'config DATA, on the same argument as the schema mirror: page declarations are mutually independent, so length is not load',
  },
  // ADR-035 A4. Markdown, so only the gate's `ceilingForPath` reads it, and it
  // must agree. Measured before the row: the longest content `.md` a template
  // carries is 65 lines and the index README 127, so 800 is the data ceiling
  // stated for prose, not a number fitted to a file.
  {
    glob: 'src/templates/**/*.md',
    maxLines: 800,
    why: 'template content is DATA a template renders, on the schema-mirror argument: length is not load',
  },
  // A use case is held to about 2 KB by `Docs Readability` (report-only); this
  // is the hard line ceiling under it, generous enough for a YAML diff, tight
  // enough that a use case cannot grow into a guide. Markdown, so only the
  // gate's `ceilingForPath` reads it.
  {
    glob: 'src/docs/use-cases/*.md',
    maxLines: 100,
    why: 'a use case answers one request in about 2 KB; past 100 lines it is a guide',
  },
  // The upgrade guide is a release LEDGER: one `## Upgrading from X to Y`
  // section per release, mutually independent, each a removed-key table the
  // `Config Compatibility` gate holds row for row (a row stays while a frozen
  // config that predates it is held, so sections cannot simply be dropped).
  // Its length is the number of releases in the probed window, not load —
  // the schema-mirror argument, stated for prose, at the same data ceiling.
  // Added when 0.44's section took `upgrade-rollback.md` from 400 to 410 with
  // its sibling `upgrade-notes-earlier.md` at 395, so neither could absorb it.
  // Splitting the ledger along release lines stays the article owner's call.
  {
    glob: 'src/docs/guides/upgrade-*.md',
    maxLines: 800,
    why: 'a per-release ledger of independent removed-key sections: its length is the release count, not load',
  },
  { glob: 'scripts/**/*.ts', maxLines: 820, why: 'tooling carries its rationale inline' },
  { glob: 'src/**/*.{ts,tsx}', maxLines: 400, why: 'the default: a file has one job' },
]

/** Generated files are exempt from every ceiling — their size is their generator's. */
export const GENERATED_GLOBS: readonly string[] = [
  '**/*.generated.{ts,tsx}',
  // The skills' catalogue references, rendered from the schema annotations
  // (ADR-035 A2). Scoped to that one directory shape rather than `**/*.generated.md`:
  // a hand-written markdown file elsewhere that merely borrowed the suffix
  // should not thereby escape every rule.
  'src/skills/*/references/*.generated.md',
]

/** Every rule this check can report, in the order the report groups them. */
export const ALL_RULES: readonly string[] = [
  'banned-dir-name',
  'singleton-dir',
  'depth-over-7',
  'non-kebab',
  'layer-child-not-in-manifest',
  'loose-file-in-slug-parent',
  'unknown-slug',
  'slug-alias',
  'foreign-suffix',
  'barrel-declares',
  'barrel-over-60',
  'file-over-ceiling',
  'schema-only-mirror-holds-logic',
  'manifest-reexports-logic',
  'capability-outside-home',
  'scripts-root-ts',
  'lib-has-main',
  'registered-check-without-test',
  'orchestrator-not-on-steps',
  'api-cross-slug-edge',
  // Every one REPORT-ONLY until the work named in {@link PENDING_FLIPS} drains
  // it and flips it.
  'models-child-not-in-manifest',
  'import-subarea',
  'unknown-api-slug',
  'loose-use-case',
  'pure-logic-in-application',
]

/**
 * Which trees each rule can report on, and therefore which SECTION scores it.
 *
 * `check-layout-scorecard.ts` groups rows by rule id. A rule that fires in BOTH
 * trees must be counted per tree, or its combined count prints under `src/` and
 * the scorecard cannot say when `src/` is done.
 *
 * Read off the DETECTORS, not guessed. `scriptsShape` is `scripts/`-only by its
 * first line; `kernelAndMirrors` and `detectApiCrossSlugEdges` only ever build a
 * path under `src/domain/` or `src/presentation/api/`; `naming`, `barrels`,
 * `sizes`, `suffixes`, `capabilities` and `detectSingletons` all run over both.
 * `layer-child-not-in-manifest` is produced from BOTH `layerManifest` (via
 * `LAYER_CHILDREN`, `src/` only) and `scriptsShape` (via `SCRIPTS_CHILDREN`), so
 * it is a two-tree rule with two producers.
 *
 * `buildScorecard` throws on a finding whose root this table does not declare,
 * which is what keeps the list from rotting: a rule that grows a second tree
 * fails the gate rather than printing its findings in the wrong section.
 */
export const RULE_ROOTS: Readonly<Record<string, readonly LayoutRoot[]>> = Object.freeze({
  'banned-dir-name': ['src', 'scripts'],
  'singleton-dir': ['src', 'scripts'],
  'depth-over-7': ['src', 'scripts'],
  'non-kebab': ['src', 'scripts'],
  'layer-child-not-in-manifest': ['src', 'scripts'],
  'loose-file-in-slug-parent': ['src'],
  'unknown-slug': ['src'],
  'slug-alias': ['src', 'scripts'],
  'foreign-suffix': ['src', 'scripts'],
  'barrel-declares': ['src', 'scripts'],
  'barrel-over-60': ['src', 'scripts'],
  'file-over-ceiling': ['src', 'scripts'],
  'schema-only-mirror-holds-logic': ['src'],
  'manifest-reexports-logic': ['src'],
  'capability-outside-home': ['src', 'scripts'],
  'scripts-root-ts': ['scripts'],
  'lib-has-main': ['scripts'],
  'registered-check-without-test': ['scripts'],
  'orchestrator-not-on-steps': ['scripts'],
  'api-cross-slug-edge': ['src'],
  'models-child-not-in-manifest': ['src'],
  'import-subarea': ['src'],
  'unknown-api-slug': ['src'],
  'loose-use-case': ['src'],
  'pure-logic-in-application': ['src'],
})

/**
 * Which rules FAIL the gate, and in which tree.
 *
 * Scoped per ROOT rather than per rule, because the two trees do not hold the
 * same rules at zero. A flat set of rule ids would force the choice between
 * enforcing `non-kebab` over a tree that has known violations and leaving it
 * unenforced over a tree that has none — and the second is how a closed rule
 * quietly re-opens.
 *
 * A root joins a rule's set in the same change-set that brings the rule to zero
 * for it. Empty set, or absent rule, means report-only everywhere.
 */
export const ENFORCED_RULES: ReadonlyMap<string, ReadonlySet<LayoutRoot>> = new Map([
  // The `scripts/` layout. Every one of these is at zero for `scripts/`.
  ['scripts-root-ts', new Set<LayoutRoot>(['scripts'])],
  ['lib-has-main', new Set<LayoutRoot>(['scripts'])],
  ['orchestrator-not-on-steps', new Set<LayoutRoot>(['scripts'])],
  // Rules at ZERO for `src/`, so none of them fails anything and each fails the
  // commit that re-opens it. Where a rule also enforces for `scripts/`, the set
  // holds both roots.
  ['banned-dir-name', new Set<LayoutRoot>(['scripts', 'src'])],
  ['non-kebab', new Set<LayoutRoot>(['scripts', 'src'])],
  ['layer-child-not-in-manifest', new Set<LayoutRoot>(['scripts', 'src'])],
  ['loose-file-in-slug-parent', new Set<LayoutRoot>(['src'])],
  ['unknown-slug', new Set<LayoutRoot>(['src'])],
  ['schema-only-mirror-holds-logic', new Set<LayoutRoot>(['src'])],
  ['manifest-reexports-logic', new Set<LayoutRoot>(['src'])],
  ['api-cross-slug-edge', new Set<LayoutRoot>(['src'])],
  // More rules at zero for `scripts/`, so each fails the commit that re-opens
  // it. Five of them hold for both roots.
  ['depth-over-7', new Set<LayoutRoot>(['scripts', 'src'])],
  ['foreign-suffix', new Set<LayoutRoot>(['scripts', 'src'])],
  ['barrel-declares', new Set<LayoutRoot>(['scripts', 'src'])],
  ['barrel-over-60', new Set<LayoutRoot>(['scripts', 'src'])],
  ['singleton-dir', new Set<LayoutRoot>(['scripts'])],
  ['slug-alias', new Set<LayoutRoot>(['scripts'])],
  ['registered-check-without-test', new Set<LayoutRoot>(['scripts'])],
  // The `models/import/` sub-areas, both at ZERO for `src/`, so each fails the
  // commit that re-opens it.
  ['models-child-not-in-manifest', new Set<LayoutRoot>(['src'])],
  ['import-subarea', new Set<LayoutRoot>(['src'])],
  // The `models/api` slug law, at ZERO for `src/`: every `API_ROUTE_FOLDS` row
  // is applied, with no allow-list.
  ['unknown-api-slug', new Set<LayoutRoot>(['src'])],
  // The use-case slugs, at ZERO for `src/`: no loose file at the `use-cases/`
  // root.
  ['loose-use-case', new Set<LayoutRoot>(['src'])],
])

/**
 * The `scripts/` rules that are not enforced here, and why.
 *
 * The `scripts/` counterpart of {@link SRC_DEFERRED} below, kept for the same
 * reason. Read the live numbers off the scorecard:
 *
 *   bun run scripts/drift/check-layout-scorecard.ts
 *
 * * `file-over-ceiling`: the validation logic of `scripts/progress/check-progress.ts`
 *   changes only on the maintainer's decision, so the file is not split, and there is
 *   no exemption list: one that exempts the only thing blocking a row turns the row
 *   off.
 *
 * Neither is staged as commented-out enforcement, for the reason
 * {@link SRC_DEFERRED} gives: a rule enforced by a comment somebody has to
 * uncomment is a rule nobody enforces.
 *
 * `file-over-ceiling` is measured in PHYSICAL lines and ENFORCED by
 * `File Size Ceilings` (`scripts/drift/check-file-size-ceilings.ts`), a
 * per-file ratchet over `scripts/baselines/file-size-ceilings.json`: a frozen
 * file may not grow and a new one may not be born over. The row stays
 * report-only here so the two gates do not fail twice on one file; read the
 * live backlog off the ratchet's last line.
 */

/**
 * The `src/` rules that are not enforced by this gate, and why. Read the live
 * numbers off the scorecard:
 *
 *   bun run scripts/drift/check-layout-scorecard.ts
 *
 * * `singleton-dir`: three grouping directories inside mostly-flat parents
 *   (`use-cases/admin/{audit-log,footprint}`, `use-cases/tables/permissions`) and five
 *   thin infrastructure sub-areas. Each is a placement call; the structural ones are
 *   {@link SINGLETON_EXEMPT_PARENTS}.
 * * `slug-alias`: genuine spelling variants (`ai-compute`, `attachments`, `user-views`,
 *   `css/theme/`), once the category errors are scoped out by {@link
 *   SLUG_ALIAS_EXEMPT_PREFIXES} and `SlugFold.except`.
 * * `file-over-ceiling`: `islands/overlays/record-drawer-content.tsx` does three jobs
 *   in one file (structured-value rendering, field controls, footer actions), so it is
 *   split rather than pinned.
 * * `capability-outside-home`: `infrastructure/server/middleware/low-data-opt-out.ts`
 *   registers `GET /__sovrium/eco/low-data-opt-out`, a route in the infrastructure
 *   layer.
 *
 * NOT staged as commented-out enforcement. A rule enforced by a comment somebody
 * has to uncomment is a rule nobody enforces, and a table checkable against a
 * number is not.
 */
export const SRC_DEFERRED: readonly string[] = [
  'singleton-dir',
  'slug-alias',
  'file-over-ceiling',
  'capability-outside-home',
]

/** A report-only rule with the condition that turns it on. */
export interface PendingFlip {
  /** The condition, read after "report-only until". */
  readonly until: string
  /** What draining means, so the flip is checkable rather than a date. */
  readonly exit: string
}

/**
 * The REPORT-ONLY rules, and what turns each one on.
 *
 * Every one of them reports work to do rather than a regression, which is why
 * none can fail. The change that drains a rule also
 * adds `src` to its {@link ENFORCED_RULES} set and deletes its row
 * below — so a row that outlives its flip is visible as a duplicate, and
 * `layout.test.ts` fails a rule that is both pending and enforced.
 *
 * `--explain` and the gate's report both print `report-only until <condition>`, so a
 * reader meeting a finding learns what turns it on without opening this file.
 */
export const PENDING_FLIPS: ReadonlyMap<string, PendingFlip> = new Map([
  [
    'pure-logic-in-application',
    {
      until: 'its count reaches zero',
      exit:
        'ADVISORY — the rule flips only once the count reaches zero, by moving import-graph leaves ' +
        'to the domain in batches, never by baselining',
    },
  ],
])

/**
 * How a rule is enforced, per tree — `ENFORCING for scripts/` rather than a
 * bare `ENFORCING`, because a rule can fail on one tree and report on the
 * other, and a label that cannot say which one misleads either way round.
 */
export const enforcementLabel = (rule: string): string => {
  const roots = ENFORCED_RULES.get(rule)
  const pending = PENDING_FLIPS.get(rule)
  if (roots === undefined || roots.size === 0) {
    return pending === undefined ? 'report-only' : `report-only until ${pending.until}`
  }
  return `ENFORCING for ${[...roots].sort().join(', ')}/`
}

/** Maximum path depth, counted in segments below the repository root. */
export const MAX_DEPTH = 7

/** A directory needs this many non-test files (or a subdirectory) to earn its name. */
export const MIN_FILES_PER_DIR = 3

// ─── Reading the tables ───────────────────────────────────────────────────────

/**
 * Glob → RegExp for the small dialect these tables use (`*`, `**`, `{a,b}`).
 *
 * It lives here with the other table readers, the generated-file predicate and
 * {@link ceilingForPath}, rather than in `scripts/drift/check-layout.ts`, which
 * walks the tree.
 *
 * Written as a single left-to-right scan rather than as chained `.replace()`
 * calls, because the chained form needs a SENTINEL to hold the `**` form while
 * `*` is rewritten around it. A scan needs no sentinel at all.
 */
export const globToRegExp = (glob: string): RegExp => {
  let source = ''
  let at = 0
  while (at < glob.length) {
    const rest = glob.slice(at)
    if (rest.startsWith('**/')) {
      source += '(?:.*/)?'
      at += 3
      continue
    }
    if (rest.startsWith('*')) {
      source += '[^/]*'
      at += 1
      continue
    }
    if (rest.startsWith('{')) {
      const close = glob.indexOf('}', at)
      if (close !== -1) {
        source += `(?:${glob
          .slice(at + 1, close)
          .split(',')
          .join('|')})`
        at = close + 1
        continue
      }
    }
    source += glob[at]?.replace(/[.+^$()|[\]\\]/, '\\$&') ?? ''
    at += 1
  }
  return new RegExp(`^${source}$`)
}

/**
 * Whether a repo-relative path names a generated file.
 *
 * {@link GENERATED_GLOBS} is the DATA and this is its only reader, so nothing
 * anywhere hardcodes the pattern.
 *
 * The matchers are built ONCE at module load: the gate runs this over ~4,300
 * paths per invocation, and compiling a matcher per path per glob would make the
 * walk quadratic in the size of a list that will grow. They use
 * {@link globToRegExp} rather than Bun's `Glob` so this module keeps its one
 * defining property — no imports, so an ESLint config can read it — and so the
 * repository has ONE glob dialect rather than two that agree by luck.
 */
const GENERATED_MATCHERS: readonly RegExp[] = GENERATED_GLOBS.map(globToRegExp)

/** Whether a repo-relative path names a generated file. */
export const isGeneratedPath = (path: string): boolean =>
  GENERATED_MATCHERS.some((matcher) => matcher.test(path))

/**
 * A file PLANNED and named before it exists.
 *
 * Not a pin: a pinned path is an EXCEPTION to the law (no ceiling, no naming
 * rule), and a planned file is the law applied ahead of time. Registering it
 * proves two things before the first byte lands: the path is legal where it
 * will go (`check-layout.test.ts` runs it through the real audit), and it does
 * not exist yet (`layout.test.ts`). The second half is the ratchet: the
 * change-set that creates the file flips its row to `'current'`, and a later
 * one deletes the row once nothing reads it.
 */
export interface PlannedFile {
  readonly path: string
  readonly reason: string
  readonly status: PolicyStatus
  /** What ends the row. */
  readonly exit: string
}

/**
 * The sidebar split of the shadcn parity migration (ADR-045): today's `sidebar-default-classes.ts` recipe is over its ceiling
 * and is split along shadcn's anatomy rather than raised. Three recipes in the
 * neutral recipe leaf, three wrappers in the island parts tier.
 */
export const PLANNED_FILES: readonly PlannedFile[] = [
  // The public config types, split by what an author types: the app and its
  // keys, an automation's steps, and a `code` action's sandbox context.
  // `src/index.ts` re-exports all three, so `build-types.ts` keeps one entry
  // and `sovrium.d.ts` stays byte-equal under `Generated Assets Drift`.
  ...(
    [
      ['app-config', '`AppConfig` and the element type of each list-valued key'],
      ['automation-config', '`AutomationConfig`, `ActionTemplate` and the authored step union'],
      ['code-context', '`CodeContext` and the derived sandbox action surface of a `code` action'],
    ] as const
  ).map(([stem, holds]): PlannedFile => ({
    path: `src/domain/models/config-types/${stem}.ts`,
    reason: `${holds}, moved out of \`src/index.ts\``,
    status: 'current',
    exit: 'the row goes once nothing reads it; `src/index.ts` re-exports the file',
  })),
  // The two trusted markup components `sovrium/require-sanitized-html`
  // recognises behind its `recognizeMarkupComponents` option. In `design/`
  // because BOTH render and islands mount them.
  ...(
    [
      ['static-markup', '`<StaticMarkup html={renderToStaticMarkup(x)}>`'],
      ['inline-script', '`<InlineScript source={CONSTANT}>`'],
    ] as const
  ).map(([stem, shape]): PlannedFile => ({
    path: `src/presentation/design/${stem}.tsx`,
    reason: `${shape}, the one place its \`__html\` is placed (eslint/rules/require-sanitized-html.ts)`,
    status: 'current',
    exit: 'the row goes once nothing reads it; recognizeMarkupComponents is on',
  })),
  // `sidebar-menu-default-classes.ts` is the menu item + badge leaf; its row is
  // deleted once nothing reads it.
  ...(['sidebar-shell', 'sidebar-menu', 'sidebar-rail'] as const).map((part): PlannedFile => ({
    path: `src/presentation/design/${part}-default-classes.ts`,
    reason: `the ${part.replace('sidebar-', '')} recipe of the sidebar split (shadcn anatomy)`,
    status: part === 'sidebar-menu' ? 'current' : 'target',
    exit: 'the change that splits the sidebar recipe creates it and flips this row',
  })),
  ...['sidebar-provider', 'sidebar-menu', 'sidebar-rail'].map((part): PlannedFile => ({
    path: `src/presentation/islands/parts/${part}.tsx`,
    reason: `the ${part.replace('sidebar-', '')} wrapper of the sidebar split (shadcn anatomy)`,
    status: 'target',
    exit: 'the change that splits the sidebar recipe creates it and flips this row',
  })),
  // The Live of the `EmbeddedManual` port (ADR-035 A6): the manual's section
  // registry and fragment bodies for an agent's `manual.search` / `manual.read`.
  // `eslint/boundaries.config.ts` grants this ONE path the `docs-manifest` edge.
  {
    path: 'src/infrastructure/assets/embedded-manual-live.ts',
    reason: 'the EmbeddedManual Live, the one infrastructure file that may name src/docs',
    status: 'current',
    exit: 'the row goes once nothing reads it',
  },
  // The `computer` infrastructure area (ADR-115 D8), measured since the
  // channel, the router, the macOS adapter and the recorder seam exist (`current`);
  // a Linux or a Windows adapter only comes with its measurement.
  ...(
    [
      [
        'computer-desktop-channel',
        'the D4 framing, key and timeouts on the engine stdio',
        'current',
      ],
      [
        'computer-host-live',
        'routes each host op to the desktop channel or the OS adapter',
        'current',
      ],
      ['computer-host-macos', 'caffeinate, lp and the status reads on macOS', 'current'],
      ['computer-host-linux', 'the Linux host adapter, one op per measurement', 'target'],
      ['computer-host-windows', 'the Windows host adapter, one op per measurement', 'target'],
      [
        'computer-host-recorder',
        'the loopback-only E2E recorder seam (SOVRIUM_TEST_COMPUTER_HOST)',
        'current',
      ],
    ] as const
  ).map(([stem, holds, status]): PlannedFile => ({
    path: `src/infrastructure/computer/${stem}.ts`,
    reason: `${holds} (ADR-115 D8)`,
    status,
    exit: 'the commit that creates it flips this row',
  })),
]

/** Every pinned path, for the rules that read a filename as a role. */
const PINNED_PATH_SET: ReadonlySet<string> = new Set(PINNED.map((pin) => pin.path))

/** Whether a path carries a written exception in {@link PINNED}. */
export const isPinnedPath = (path: string): boolean => PINNED_PATH_SET.has(path)

/** A file whose NAME an outside format decides, with the authority that decides it. */
export interface ExternallyNamedFile {
  readonly pattern: RegExp
  readonly authority: string
  /** The tree the pattern is anchored in; the test holds the pattern inside it. */
  readonly tree: string
}

/**
 * File names this law does not choose, by PATTERN rather than by path.
 *
 * A pin is the mechanism for a file some outside authority named and placed —
 * `src/cli/index.ts`, `src/admin/preview.ts` — and it names ONE path. That does
 * not fit a format that names a file in every directory of a keyed set: five
 * skills today, one `SKILL.md` each, a sixth whenever `LAYER_CHILDREN.skills`
 * grows. Five pins would be five copies of one reason, and a pin lifts the
 * file's size ceiling as well, which is wrong here — the format's own guidance
 * caps an entry file at ~500 lines, and `ceilingForPath` holds it there.
 *
 * So this list lifts `non-kebab` for the FILE NAME only, and nothing else:
 * directory segments are still kebab-checked (`X_Y/SKILL.md` still reports),
 * the pattern is anchored to the one tree the format governs (`src/docs/SKILL.md`
 * still reports), and it is case-exact (`Skill.md` still reports — no host
 * would discover it). Every pattern must match a real file; `layout.test.ts`
 * holds that, so an entry cannot outlive the files it was written for.
 */
export const EXTERNALLY_NAMED_FILES: readonly ExternallyNamedFile[] = [
  {
    pattern: /^src\/skills\/[a-z0-9]+(?:-[a-z0-9]+)*\/SKILL\.md$/,
    authority: 'Agent Skills format: every host discovers <name>/SKILL.md by exact name',
    tree: 'src/skills',
  },
  {
    // Suite-wide (`evals/mocks/`) or case-level (`evals/<case>/mocks/`). The
    // server directory is still kebab-checked; only the file name, which is
    // the MCP tool's own name or the format's `_server.md`, is lifted.
    pattern:
      /^src\/skills\/[a-z0-9]+(?:-[a-z0-9]+)*\/evals\/(?:[^/]+\/)*mocks\/[^/]+\/[A-Za-z0-9_]+\.md$/,
    authority:
      '`claude plugin eval`: a mock is <server>/<tool>.md named by the raw MCP tool name, or _server.md',
    tree: 'src/skills',
  },
  // A template's design records, one pair per slug at the slug root, written by
  // `sovrium design-system --format design-md` and carried to each published
  // `<slug>-template` repository. Only the slug root: a `DESIGN.md` inside
  // `config/` or `content/` is nobody's record and still reports.
  {
    pattern: /^src\/templates\/[a-z0-9]+(?:-[a-z0-9]+)*\/DESIGN\.md$/,
    authority:
      'DESIGN.md format: design agents (Impeccable, Claude Design) discover <project>/DESIGN.md by exact name',
    tree: 'src/templates',
  },
  {
    pattern: /^src\/templates\/[a-z0-9]+(?:-[a-z0-9]+)*\/PRODUCT\.md$/,
    authority:
      'PRODUCT.md format: design agents (Impeccable) discover <project>/PRODUCT.md by exact name',
    tree: 'src/templates',
  },
  // A template agent's skills: an app agent's `skills: [skills/<name>]` entry is
  // read as `<name>/SKILL.md` by the engine. Only `skills/<name>/` at the slug
  // root; a `SKILL.md` anywhere else in a template still reports.
  {
    pattern:
      /^src\/templates\/[a-z0-9]+(?:-[a-z0-9]+)*\/skills\/[a-z0-9]+(?:-[a-z0-9]+)*\/SKILL\.md$/,
    authority:
      "Agent Skills format: an app agent's `skills` entry names <name>/SKILL.md by exact name",
    tree: 'src/templates',
  },
]

/**
 * Subtrees whose DIRECTORY SHAPE an outside format decides, by pattern — exempt
 * from the {@link MIN_FILES_PER_DIR} floor, and from nothing else.
 *
 * The floor asks whether a directory has earned its name. Under a `claude
 * plugin eval` suite the answer is the format's, not an author's: a case's
 * rubrics live in `<case>/graders/` whether there is one grader or five, and a
 * mock lives in `mocks/<server>/` whether that server has one tool or ten.
 * Flattening either to satisfy the floor would make the suite unloadable.
 *
 * Naming, depth, suffix and ceiling rules still apply inside these subtrees.
 */
export const EXTERNALLY_SHAPED_DIRS: readonly ExternallyNamedFile[] = [
  {
    pattern: /^src\/skills\/[a-z0-9]+(?:-[a-z0-9]+)*\/evals(?:\/|$)/,
    authority: '`claude plugin eval`: <case>/graders/ and mocks/<server>/ are the suite layout',
    tree: 'src/skills',
  },
  // No template holds a `content/` route tree, and an entry matching no directory
  // is an exemption over the empty set (`layout.test.ts` fails it), so there is no
  // row for one. A template that brings a content route tree brings the row too.
]

/** Whether a directory sits in a format-shaped subtree — see {@link EXTERNALLY_SHAPED_DIRS}. */
export const isExternallyShapedDir = (dir: string): boolean =>
  EXTERNALLY_SHAPED_DIRS.some((entry) => entry.pattern.test(dir))

/** Whether a path's file name is decided by an outside format — see {@link EXTERNALLY_NAMED_FILES}. */
export const isExternallyNamed = (path: string): boolean =>
  EXTERNALLY_NAMED_FILES.some((entry) => entry.pattern.test(path))

/**
 * The ceiling in force for one path — most specific wins; generated exempt.
 *
 * Hand-ordered rather than derived from {@link CEILINGS} by iteration, and the
 * difference is worth stating: the table's globs are what
 * `eslint/size-limits.config.ts` emits to `max-lines`, while these branches are
 * what the gate applies per path. They must agree, and `eslint/layout.test.ts`
 * asserts they do — a generated file exempt, a barrel at the barrel number, an
 * island entry at the island number, the schema mirror at the schema number.
 */
export const ceilingForPath = (
  path: string,
  flags: { readonly isGenerated: boolean; readonly isTest: boolean }
): number | undefined => {
  if (flags.isGenerated || flags.isTest || isPinnedPath(path)) return undefined
  if (/(?:^|\/)index\.tsx?$/.test(path)) return 60
  if (/^src\/presentation\/islands\/.*-island\.tsx$/.test(path)) return 250
  // ADR-035, in the same order as the table: the fragment branch BEFORE the
  // schema mirror, which would otherwise hand a `.docs.md` in that tree the
  // 800-line data ceiling, and before the `src/` default, which would hand
  // every other fragment the 400-line code ceiling.
  if (/\.docs\.md$/.test(path)) return 200
  // ADR-035 A2, same order as the table. A generated catalogue reference is
  // normally caught by `flags.isGenerated` (GENERATED_GLOBS); this branch keeps
  // the answer right for a caller that did not classify it.
  if (/^src\/skills\/[^/]+\/references\/[^/]+\.generated\.md$/.test(path)) return undefined
  if (/^src\/skills\/[^/]+\/SKILL\.md$/.test(path)) return 500
  if (/^src\/skills\/[^/]+\/references\/[^/]+\.md$/.test(path)) return 400
  if (/^src\/domain\/models\/(?:app|api)\//.test(path)) return 800
  if (path.startsWith('src/admin/config/')) return 800
  // ADR-035 A4, same order as the table: before the `src/` default.
  if (path.startsWith('src/templates/')) return 800
  // Same order as the table: a use case, before the `src/` default.
  if (/^src\/docs\/use-cases\/[^/]+\.md$/.test(path)) return 100
  // Same order as the table: the upgrade-guide ledger, before the `src/` default.
  if (/^src\/docs\/guides\/upgrade-[^/]+\.md$/.test(path)) return 800
  if (path.startsWith('scripts/')) return 820
  if (path.startsWith('src/')) return 400
  return undefined
}
