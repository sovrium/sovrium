/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Knip configuration — unused-code detection for Sovrium.
 *
 * ## Forward-Prep Orphan Policy
 *
 * Sovrium is in Phase 0 with many in-flight feature surfaces (admin APIs,
 * AI/MCP, automations, schema-management) where domain schemas, API
 * contracts, and helper utilities are authored ahead of their consumers.
 * Knip's default behaviour treats every wildcard-matched file as an entry,
 * which silently hides genuinely-unused exports. We surface them with
 * `includeEntryExports: true`, and then lean on a tag-based opt-out so
 * authors can declare an export as intentional forward-prep.
 *
 * ### How to silence a forward-prep orphan
 *
 * Add a `@public` JSDoc tag immediately above the export.
 *
 * Example (replace SLASH-STAR-STAR with the JSDoc block opener):
 *
 *   SLASH-STAR-STAR @public Awaiting consumer in routes/foo.ts. STAR-SLASH
 *   export const fooHelper = () => { ... }
 *
 * ### The mechanism — and what it does NOT give us
 *
 * `@public` is one of Knip's **built-in always-ignored tags** (alongside
 * `@beta` and `@alias`). The exclusion is unconditional and needs no config:
 * `analyze.js` calls `isAlwaysIgnored(jsDocTags)` and `continue`s on the very
 * first line of its per-export loop, before any user `tags` setting is
 * consulted. This file therefore carries NO `tags` entry — a `tags:
 * ['-public']` line was removed because it did nothing (verified: deleting it
 * left the report byte-identical, and a freshly `@public`-tagged orphan stays
 * silenced with no `tags` config at all).
 *
 * The consequence that matters: because that `continue` fires before Knip's
 * tag-hint code path, **Knip can never emit a hint about a `@public` tag** —
 * not a "tag is now redundant" hint, not any hint. Nothing in this repo
 * detects a stale `@public` tag on an export that has since gained a real
 * consumer. Such tags accumulate silently and only a manual audit finds them.
 * See `docs/infrastructure/quality/knip-forward-prep.md` for the audit
 * procedure.
 *
 * Knip is NOT blind to dead exports in general — only to `@public`-tagged
 * ones. An untagged unreferenced export is still reported and still fails the
 * gate.
 *
 * ### When to use `@public` vs delete
 *
 * | Scenario                                    | Action                       |
 * | ------------------------------------------- | ---------------------------- |
 * | Schema authored ahead of route wiring       | `@public` + reason in JSDoc  |
 * | Helper that has clearly no future consumer  | Delete the export            |
 * | Branded type awaiting adoption at callsites | `@public` + adoption note    |
 * | Unsure / needs review                       | `@public` + `TODO(audit):`   |
 *
 * See `docs/infrastructure/quality/knip-forward-prep.md` for the full policy
 * (when to tag, when to delete, periodic-audit cadence).
 *
 * @see https://knip.dev/reference/jsdoc-tsdoc-tags
 * @see https://knip.dev/reference/configuration#includeentryexports
 */

import type { KnipConfig } from 'knip'

const config: Readonly<KnipConfig> = {
  workspaces: {
    '.': {
      // Entry points, narrowest set that still resolves the whole live graph.
      //
      // A previous `src/**/*.{ts,tsx}` wildcard made EVERY file its own entry,
      // so no file could ever be reported unused — the dead-file half of this
      // gate was vacuous. The list below is the real reachability root set:
      //
      //   1. the five bundler/runtime entries (below),
      //   2. co-located unit tests, which are their own roots.
      //
      // Islands need NO enumeration: `island-registry.ts` registers them with
      // literal `lazy(() => import('./…'))` specifiers, which Knip resolves
      // statically.
      //
      // ## Barrels are NOT entries (fixed 2026-09-03)
      //
      // `src/**/index.{ts,tsx}` used to sit in this list, on the stated reason
      // "layer-internal barrels, which callers import by directory". That
      // reason was false in almost every case AND it opened the exact hole
      // that let three dead AI SDKs survive the 2026-05-11 audit:
      //
      //   1. a barrel matched by an ENTRY glob is a reachability ROOT, so it
      //      is never reported as an unused file no matter who imports it;
      //   2. everything it re-exports is therefore reachable too, so those
      //      leaf files are never reported either;
      //   3. and their `import`s count as real package usage, so the packages
      //      they pull look USED to the dependency axis.
      //
      // `src/infrastructure/ai/providers/` was that shape: an orphan barrel
      // re-exporting two SDK-constructor wrappers, each `@public`-tagged (a
      // Knip built-in always-ignored tag, so the export axis was blind too).
      // Three axes silent at once, for four months, over ~27 MB of npm.
      //
      // The barrels move to `ignore` below instead. `ignore` removes a file
      // from the report WITHOUT making it a root, which is what was wanted all
      // along — measured: with the glob as an entry, `bun run clean` is green;
      // moved to `ignore`, it immediately reports the orphan cluster and the
      // unused dependencies underneath it.
      entry: [
        // The Figma plugin (`figma-plugin/`): its two bundle entries, which Figma
        // loads by the manifest rather than anything importing them, and its
        // build script, run by `bun run build:figma-plugin`. Listing them makes
        // the plugin's imports of the CLI's contract code count as real usage.
        'figma-plugin/src/code.ts',
        'figma-plugin/src/ui.ts',
        'figma-plugin/build.ts',
        'figma-plugin/src/*.test.ts',
        // Library entry (development).
        //
        // `src/cli/index.ts` is still NOT listed, and the reason changed:
        // it used to be redundant with the barrel entry glob, and is now
        // redundant because `src/index.ts` reaches it. Knip reports it as a
        // redundant entry pattern if added back — verified 2026-09-03.
        'src/index.ts',
        // Client bundles: the island hydration runtime and the page-search
        // worker entry, both loaded by the browser rather than imported.
        // W5a moved the entry to `islands/client.ts`. Both spellings stood here
        // across the `git mv`, because an entry pointing at a path that does not
        // exist is what knip reports as a redundant entry pattern.
        'src/presentation/islands/client.ts',
        'src/presentation/islands/island-client.tsx',
        'src/presentation/islands/search/page-search-runtime-entry.ts',
        // The operator console's live-preview config, booted BY NAME rather
        // than imported: `bun run app:admin` runs it, and the CI "Validate
        // shipped app configs" step validates it. It exists at all because the
        // console needs an `auth:` block to be signed into while the embedded
        // preset must not carry one, so it is `app.ts` plus that block.
        //
        // `src/admin/app.ts` is deliberately NOT listed beside it. It is
        // reached through `resolveAdminPresetApp()`
        // (`src/infrastructure/assets/admin-preset.ts`), which already makes
        // the whole console page graph reachable from `src/index.ts`; adding it
        // would be a redundant entry pattern, which Knip reports as a hint. The
        // preview is the one file in that tree nothing imports.
        'src/admin/preview.ts',
        // Co-located unit tests (see the repo test-naming convention).
        'src/**/*.test.{ts,tsx}',
        'eslint/**/*.ts',
        'specs/**/*.ts',
        // Playwright's globalSetup/globalTeardown default exports are consumed by
        // playwright.config.ts; with includeEntryExports this glob would report them.
        '!specs/global-{setup,teardown}.ts',

        // ── `scripts/` entries: the SEVEN registries, not the tree ─────────
        //
        // `scripts/**/*.ts` made every tooling file its own entry root, which
        // has the same fatal property the barrel wildcard had on `src/`: a file
        // nothing imports is still an entry, so it can never be reported
        // unused. The dead-FILE half of the gate was vacuous over the whole
        // tooling tree, and it hid real corpses — `lib/effect/ValidationService.ts`
        // with zero importers, `analyze-criterion-drift.ts`, and
        // `build/rename-template-repos.ts`, all deleted in the layout waves once
        // this list made them visible.
        //
        // A script is reachable when a REGISTRY invokes it, and there are six
        // of those (`SCRIPTS_REGISTRIES` in `eslint/layout.ts` is the same list,
        // and `.claude/rules/layout.md` states the rule). Four of the six are
        // not TypeScript at all, so knip cannot follow them: `package.json`
        // scripts, the GitHub workflows, `bunfig.toml`'s preload and the
        // `.claude/settings.json` hook. Those are enumerated below by the file
        // they invoke; the two orchestrators reach their own gates by import.
        'scripts/quality/check-drift.ts',

        // NOT listed: everything `package.json` invokes directly. Knip reads the
        // `scripts` block itself, so naming those here is a redundant entry
        // pattern and knip says so. The registry is still one of the six —
        // it is simply the one knip can follow without help.

        // Invoked from `.github/workflows/*.yml`.
        'scripts/quality/check-env-secrets.ts',
        'scripts/quality/check-dependency-audit.ts',
        'scripts/quality/check-test-file-presence.ts',
        'scripts/quality/check-e2e-ran.ts',
        'scripts/quality/check-code-scanning-alerts.ts',
        'scripts/harness/measure-load.ts',
        'scripts/release/release-metadata.ts',
        'scripts/release/cut-release.ts',
        'scripts/release/e2e-gate.ts',
        // The `Report E2E failures` step of the `e2e` job. It lives in
        // `harness/` rather than `quality/` for the reason that directory
        // exists: it gates nothing and always exits 0, so it is a measurement
        // tool rather than a step `check-quality.ts` could ever run.
        'scripts/harness/report-e2e-failures.ts',

        // Invoked from `.claude/settings.json` (hook). `bunfig.toml`'s preload is
        // the other registry in this class, and knip reads that one itself —
        // naming `scripts/test/unit-test-preload.ts` here is a redundant entry.
        'scripts/hooks/enforce-worktree-isolation.ts',
        'scripts/hooks/bridge-worktree-rules.ts',

        // Invoked from `.github/workflows/release.yml`.
        'scripts/build/generate-checksums.ts',

        // Spawned by STRING LITERAL, which knip cannot follow:
        // `scripts/release/release-files.ts` runs it through an argv array.
        //
        // It is emphatically not dead: without it a release bumps the root
        // package.json and ships a desktop installer still declaring the
        // previous version, which the shell then reports at launch on every
        // user's machine. `Desktop Version Drift` is the gate that catches that.
        //
        // Exit condition: delete this entry if a TypeScript caller ever imports
        // the module directly rather than spawning the script.
        'scripts/release/sync-desktop-version.ts',

        // Run by GitHub Actions — `.github/workflows/desktop-build.yml` and the
        // `build-desktop` job of `.github/workflows/release.yml` — through a
        // `bun run <path>` line inside a `run: |` block.
        //
        // Knip reports this entry as REDUNDANT today, and the neighbouring
        // `generate-checksums.ts` entry carries the same hint for the same
        // reason: knip treats a co-located `*.test.ts` as an entry point, so a
        // script with unit tests is reachable through them. That makes the
        // entry a guard rather than a necessity — delete the test file and the
        // script becomes unreferenced, while CI goes on running it every
        // release. Listing it keeps that day from being a knip failure nobody
        // can explain.
        //
        // It is the ONLY check that runs a built desktop bundle: `desktop:check`
        // compiles the crate and `cargo test` exercises its pure logic, while
        // the two defects that cost the most — a sidecar the bundler did not
        // place where `current_exe()`-relative resolution looks, and a sidecar
        // the kernel kills for want of entitlements — exist only in the
        // artefact. Both present as "the app opens and does nothing".
        //
        // Exit condition: delete this entry if a TypeScript caller ever imports
        // the module rather than spawning the script.
        'scripts/build/smoke-desktop-app.ts',

        // The start check of the compiled command-line binary, spawned by the
        // same two GitHub workflows (release.yml, desktop-build.yml).
        'scripts/build/smoke-binary-start.ts',

        // Documented dev harnesses whose registry is a HUMAN. Neither is
        // imported and neither is wired to a gate, on purpose — running them is
        // a decision someone makes, and the command is in the doc that owns
        // them (`docs/infrastructure/quality/css-parity.md` and
        // `docs/infrastructure/quality/knip-forward-prep.md`). Exit condition: delete the
        // entry when the doc stops naming the tool.
        'scripts/harness/check-css-parity.ts',
        'scripts/dev/knip-tag-forward-prep.ts',
        // Same class: the E2E selection replay (`docs/architecture/patterns/smart-e2e-detection-strategy.md`).
        'scripts/harness/replay-e2e-selection.ts',

        // R14: spawned by STRING LITERAL from another script, which knip cannot
        // follow either. `check-generated-assets-drift.ts` runs each generator
        // it guards through `spawnSync('bun', ['run', generator])`, so the
        // generators below have no importer anywhere.
        'scripts/build/build-runtime-assets.ts',
        'scripts/build/generate-embedded-static-assets.ts',
        'scripts/build/generate-embedded-config-types.ts',
        'scripts/build/generate-embedded-runtime-assets.ts',
        'scripts/build/generate-embedded-ts-lib-types.ts',

        // Co-located tooling tests: a test is run by the runner, never imported.
        'scripts/**/*.test.{ts,tsx}',
      ],
      project: [
        'figma-plugin/**/*.ts',
        'src/**/*.ts',
        'src/**/*.tsx',
        'eslint/**/*.ts',
        'scripts/**/*.ts',
        'specs/**/*.ts',
      ],
      // Files with no importer that are deliberately kept. A `@public` JSDoc
      // tag cannot express this: the tag silences an unused *export*, never an
      // unused *file*, so a file whose every export is tagged still reports.
      // Path-level `ignore` is the only mechanism available.
      //
      // Each entry needs a reason and an exit condition. Anything that loses
      // its reason should be deleted, not left ignored.
      ignore: [
        // Layer-internal barrels. These are `ignore`d rather than listed as
        // entries — see the long note on the `entry` list above for why that
        // distinction is the whole point of this file. A barrel with a real
        // importer stays reachable through that importer; one without becomes
        // invisible instead of becoming a root, so the files under it are
        // judged on their own importers.
        //
        // Exit condition: none. Barrels are a structural convention here, not
        // forward-prep.
        'src/**/index.{ts,tsx}',

        // NOTE: `src/domain/models/app/tables/record-comment.ts` does NOT belong here, even
        // though nothing imports it. Its co-located `record-comment.test.ts` is
        // matched by the `src/**/*.test.{ts,tsx}` entry pattern above, so the
        // test makes the model reachable and it is not an unused FILE. Ignoring
        // it would COST coverage: verified by probe, an unreferenced export
        // added to that file is reported today and would be hidden by an ignore.

        // ESLint known-bad/known-good fixture pair pinning the Effect 4
        // scoping of `functional/prefer-immutable-types`. Its sibling
        // `.test.ts` lints this file by PATH through the plugin, so the
        // exports are read as source text and never imported — Knip has no
        // way to see that reference, and reports both exports as unused.
        //
        // Path-level ignore rather than `@public`: `@public` means
        // "forward-prep, awaiting a consumer", and this file will never
        // gain an importer by design. Dropping `export` is not an option
        // either — `noUnusedLocals` would then fail typecheck.
        //
        // Exit condition: delete this entry if the fixture is deleted, i.e.
        // when `eslint/functional.config.ts` no longer scopes
        // `prefer-immutable-types` off Effect's own types.
        'eslint/__fixtures__/prefer-immutable-types.fixture.ts',

        // A config FIXTURE the `sovrium` CLI reads by PATH
        // (`specs/cli/design-system.spec.ts`, CLI-DESIGN-SYSTEM-004), standing
        // in for an operator's own `app.ts`. Its `export default` is how the CLI
        // loads it, so nothing imports it and knip reports the export unused.
        //
        // Exit condition: delete this entry with the fixture.
        'specs/cli/fixtures/design-system-app/app.ts',
      ],
      // Critical: surface unused exports inside wildcard-matched entry
      // files. Without this, every `*.ts` file is treated as its own
      // module entry and exports are never reported.
      includeEntryExports: true,
      // Knip's Tailwind plugin is enabled by the `tailwindcss` dependency and
      // contributes exactly two things: a `tailwind.config.*` entry and a `.css`
      // compiler that follows a stylesheet's `@import`/`@plugin`. Neither has a
      // subject here — Tailwind v4 is CSS-first with no config file, and the
      // stylesheet is a TypeScript string compiled programmatically
      // (`src/infrastructure/css/`), so no first-party `.css` file exists for the
      // compiler to read. Left on, it only raised the "compiled extension
      // excluded by project" hint. Exit: the first committed `.css` source file
      // under a `project` glob — then drop this line and add the glob instead.
      tailwind: false,
      // Knip's Drizzle plugin derives its entry from `drizzle.config.ts`'s
      // `schema`, but that config is a TERNARY on `DATABASE_URL`: Knip loads it
      // with whatever env it runs in, so it saw only ONE dialect's barrel (the
      // SQLite one, with `DATABASE_URL` unset) and never `schema.ts`, the
      // PostgreSQL barrel that `drizzle-kit generate` reads by path. Nothing
      // imports that barrel's full surface at runtime. Unit tests go
      // through `drizzle/mock-database-barrel.ts`, whose `Object.freeze({ ...schema })`
      // Knip does not follow, and 98 pg tables and row types read as unused.
      //
      // Both barrels are listed explicitly so the result no longer depends on
      // the env Knip runs in, and so the consumer counted is drizzle-kit, not a
      // test. The cost is the one the test spread already imposed: an export
      // re-exported through either barrel is never reported unused. A
      // non-schema file under `drizzle/` still is (canary-checked 2026-10-30).
      //
      // Exit condition: `drizzle.config.ts` stops branching on the dialect, or
      // Knip learns to evaluate both branches — then drop this block.
      drizzle: {
        entry: [
          'src/infrastructure/database/drizzle/schema.ts',
          'src/infrastructure/database/drizzle/schema-sqlite.ts',
        ],
      },
    },
    // NOTE: the `packages/types` workspace is gone, and with it the coverage gap
    // this NOTE used to document. Knip never analyzed it — its package.json
    // `main`/`exports` pointed at an uncommitted generated `dist/`, so no entry file
    // resolved and the workspace contributed nothing to the graph; an unreferenced
    // export added to it was never reported.
    //
    // The config-type surface now lives in `src/index.ts`, which IS an entry above,
    // so it is inside the graph. Note what that does and does not buy: as an entry
    // its exports are not reported unused (`includeEntryExports` is set only on the
    // scripts workspace), so Knip still will not tell you a config type is dead. What
    // guards that surface is `scripts/drift/check-sovrium-specifier-surface.ts`, which
    // checks it from the consumer side instead.
  },
  // No `tags` entry on purpose. `@public` is a Knip built-in always-ignored
  // tag, so the forward-prep opt-out needs no configuration — see the
  // "mechanism" section in the header comment above. A `tags: ['-public']`
  // line lived here and was inert; it is gone rather than kept-with-a-caveat
  // because reading it as the mechanism is precisely what put a false claim
  // into two source-of-truth files.
  ignoreDependencies: [
    'tw-animate-css',
    // The registry snapshot's version pin (ADR-045 D1). Read by PATH, never
    // imported: `pull:shadcn-registry` checks the installed version and copies
    // `dist/tailwind.css` into the snapshot, and the stylesheet generator embeds
    // it the way it embeds `tw-animate-css` above. Never shipped.
    'shadcn',
    // The Geist faces' build inputs (shadcn parity P2, Geist Mono in P3): added
    // ahead of the default-design swap, which inlines the faces from them in
    // `scripts/build/generate-css-assets.ts`. One OFL text covers both
    // (`licenses/OFL-1.1-geist.txt`: same project, same authors). Exit: that
    // import lands, and each entry leaves in the same commit.
    '@fontsource-variable/geist',
    '@fontsource-variable/geist-mono',
    // The SAML identity-provider test double (`specs/fixtures/sso-saml-idp.ts`)
    // loads samlify through a variable specifier so the spec suite typechecks
    // without it, which Knip cannot follow. Exit: a static import there.
    'samlify',
    // Never imported, never shipped: they only shape the install. The seal code
    // pins the `@peculiar/asn1-*` 3.x line at the root while
    // `@simplewebauthn/server` (passkeys) needs 2.x. Left alone, the installer
    // hoists the 2.x packages the root does not name and gives each its OWN copy
    // of `@peculiar/asn1-schema` 2.x, whose type registry is module state: an
    // ES256 passkey then registers and never signs in. Naming another major of
    // these four at the root sends their 2.x versions under
    // `@simplewebauthn/server`, where they share one copy. Held by
    // `scripts/lib/third-party-licenses.test.ts`. They move with the asn1-* pins.
    // Exit: `@simplewebauthn/server` takes the 3.x line.
    '@peculiar/asn1-android',
    '@peculiar/asn1-csr',
    '@peculiar/asn1-ecc',
    '@peculiar/x509',
    // The sign-in protocol package of ADR-066 taken in the intake commits
    // ahead of the adapter that imports it: `ldapts` for the LDAP directory
    // adapter (SSOX-1). Exit: the adapter's first import, and its entry leaves
    // in that commit.
    'ldapts',
    // Design-review tooling — invoked as subprocess CLIs by
    // `scripts/harness/design-review.ts` (`impeccable detect <url>`), never
    // imported, so Knip cannot see the usage. Impeccable 4 ships its URL
    // scanner as a native binary (`@impeccable/cli-<platform>`), so the
    // `puppeteer` entry that 3.x needed is gone. The `design:review` script is
    // deliberately not part of `bun run quality`.
    'impeccable',
    // Effect Diagnostics toolchain — both are consumed as binaries/compilers,
    // never imported, so Knip cannot resolve the usage.
    //   @effect/tsgo       → spawned by check-quality.ts as `effect-tsgo diagnostics`
    //   @typescript/native → an npm ALIAS of typescript@7, present ONLY so
    //     @effect/tsgo can discover a native (Go) compiler. Its discovery
    //     accepts exactly two package names, `typescript` and
    //     `@typescript/native`, and requires major >= 7. The repo's real
    //     `typescript` stays at 6 because TS 7 deletes the JS compiler API that
    //     `action-handlers/code.ts` and typescript-eslint both need — so the
    //     alias is what lets the diagnostics gate exist without a TS 7
    //     migration. Never import from it.
    '@effect/tsgo',
    '@typescript/native',
    // NOTE: `playwright` (the exact pin beside `@playwright/test`, which
    // playwright.config.ts explains) was ignored here while it was consumed
    // only as the `node_modules/.bin/playwright` binary `scripts/dev/e2e-run.ts`
    // resolves at runtime. It no longer needs to be:
    // `src/infrastructure/export/document-renderer-live.test.ts` imports
    // `chromium` from it directly, so Knip resolves the usage on its own.
    // NOTE: `@effect/language-service` was ignored here and no longer needs to
    // be — but NOT because the retired ADR-026 package went away. That package
    // was already gone when this entry was added; the entry existed because
    // `@effect/language-service` is also the `plugins` NAME @effect/tsgo
    // registers under, and Knip reads a tsconfig `plugins` entry and looks for
    // a dependency spelled the same way.
    //
    // What actually killed it is a MOVE: the `plugins` entry now lives in
    // `tsconfig.tsgo.json`, and Knip reads only the default `tsconfig.json`.
    // The plugin name is therefore no longer visible to Knip and the ignore
    // went inert.
    //
    // Exit condition, stated because it is a live tripwire: if a `plugins`
    // entry naming `@effect/language-service` is ever put back into
    // `tsconfig.json`, Knip will again report
    // `Unlisted dependencies (1): @effect/language-service` and this entry must
    // come back. Installing a package by that name would be wrong either way.
  ],
  ignoreBinaries: [
    // System process/OS binaries spawned via Bun.spawn / execSync by test +
    // cleanup scripts (never npm packages, so Knip cannot resolve them as deps).
    // Surfaced when knip 6.15 → 6.17 tightened its built-in binary allowlist.
    //  specs/fixtures/docker.ts → where (still spawns which, systemctl, open too)
    //
    // `ps`, `readlink`, `taskkill`, `which`, `pgrep`, `lsof`, `systemctl` and
    // `open` are deliberately ABSENT even though the kill scripts, the docker
    // fixture and the teardown still spawn them. Their usage did not go away —
    // knip 6.39 carries all eight in its own built-in binary allowlist
    // (`knip/dist/constants.js`), so ignoring them here is a no-op that Knip
    // reports as a redundant hint. `where` is still not built in.
    //
    // Consequence worth knowing: this list now tracks knip's built-in set, so a
    // knip upgrade that ADDS a name makes an entry here redundant (a configuration
    // hint: printed, but knip exits 0 on hints, so the gate stays green and only a
    // reader of the output notices), and one that DROPS a name makes a missing
    // entry a real unlisted-binary finding, which does fail it. Re-derive against `constants.js` on upgrade
    // rather than guessing.
    'where',
    // scripts/build/stage-desktop-sidecar.ts → rustc, to read the host target
    // triple off `rustc -vV`'s own `host:` line. It is the Rust toolchain, never
    // an npm package, so Knip cannot resolve it as a dependency.
    //
    // Exit condition: delete this entry when that script stops asking the
    // compiler for the triple — which would mean assembling the name in a shell
    // instead, and that is the thing it exists not to do.
    'rustc',
    // (`check`, for `bun check`, was listed here until knip 6.42 taught its bun
    // plugin that subcommand, and `fmt`, for `bun fmt`, until knip 6.43 did the
    // same; each was reported as a redundant hint and removed.)
  ],
  ignoreExportsUsedInFile: true,
  ignoreIssues: {
    // `server-runtime.ts` is the lazy Better Auth facade: callers
    // `await import()` it and hand the namespace on as an `AuthRuntime`
    // parameter (`hono-auth-context.ts` → `auth-intercept-routes.ts`). Knip
    // cannot follow a namespace through a typed parameter, so the two
    // `oauthProvider*Metadata` re-exports, read only that way, report as
    // unused. Until knip 6.44.1 they were masked: the
    // `import(...).then((runtime) => runtime.rekeyUnreadableJwks(...))` in
    // `startup-database.ts` counted as a whole-namespace use, and 6.44.1
    // ("Track import().then() callback member usage") made it member-precise.
    // Every export in this file is consumed; a missing one is a type error at
    // the call site that passes the namespace, which is the real guard.
    //
    // Exit condition: delete this entry when knip traces a namespace through a
    // typed parameter (the two exports then stop reporting without it), or
    // when the facade stops being passed around as a namespace.
    'src/infrastructure/auth/better-auth/server-runtime.ts': ['exports'],
    // The Lint gate's narrow typed pass (ADR-159) hands this file to ESLint by
    // path (`eslint --config eslint/functional-typed.config.ts`, from
    // `scripts/lib/lint-passes.ts`), as ESLint reads `eslint.config.ts`; nothing
    // imports its default export. Exit condition: delete this entry when the
    // narrow pass goes (a `bun lint` that runs the three typed rules).
    'eslint/functional-typed.config.ts': ['exports'],
  },
}

export default config
