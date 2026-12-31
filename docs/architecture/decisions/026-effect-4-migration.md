# ADR 026: Migrate to Effect 4 (`4.0.0-rc.108`) and Ship the RC

**Status**: Accepted
**Date**: 2026-08-14
**Decision Makers**: Founder + Architecture Review
**Related**: [Dependency Risk Assessment](../dependency-risk-assessment.md), [Testing Trophy (ADR-010)](./010-testing-trophy-strategy.md), [Layer-Based Architecture](../layer-based-architecture.md), [Functional Programming](../functional-programming.md)

---

## Context

Effect is Sovrium's deepest framework coupling: **1,346 files** import it, across all four architectural layers plus the quality-pipeline scripts themselves. (ADR-009 recorded "277+ files"; that figure was stale by roughly 5x and is corrected there.)

Effect 4.0 is published under the `rc` dist-tag; `latest` remained `3.22.1` at migration time. The Effect team frames the RC as "interfaces presumed final" and actively asks projects to migrate real applications, reserving narrowly scoped breaking changes before GA. v3 is in feature freeze; **v4 becomes the LTS**.

## Decision

**Migrate fully to `effect@4.0.0-rc.108` now, and ship it.** Not a spike, not a prepare-and-wait — the RC becomes the shipped version.

### Why an RC in a product self-hosters cannot easily roll back

- v3 is frozen. Staying means accumulating migration debt against a target that only grows.
- There is **no 3.x/4.x interop**: `effect/ModuleVersion`, v3's isolation mechanism, was removed. The migration is atomic across the whole dependency graph whenever it happens, so deferring does not make it smaller.
- v4 **absorbs three production dependencies into core** — `@effect/platform`, `@effect/experimental`, `@effect/opentelemetry` — so this migration DELETES dependencies rather than replacing them.
- Bundle size for an Effect+Schema program drops from ~70 kB to ~20 kB, which lands directly in the compiled binary self-hosters run.

### Pinning

```json
"effect": "4.0.0-rc.108"
```

**Exact, no caret.** `^4.0.0-rc.108` would let `bun install` silently pull `rc.109` and break the migration mid-flight. `bun.lock` is committed.

### RC-bump procedure until GA

Each `rc.NNN` bump gets:

1. its own branch;
2. its own `bun run quality --no-cache`;
3. its own config-type declaration diff (`tmp/config-types.d.ts`, since mirrored into the committed `src/infrastructure/assets/embedded-config-types.generated.ts`) and the published JSON Schema diff (`schemas/app.json`), both reviewed rather than regenerated reflexively.

**Do NOT re-pull `vendor/effect` per RC.** A 2,215-file / 32 MB `git subtree` merge for a read-only reference is unjustifiable churn. Re-pull once at GA. Batch RCs; do not chase them.

### `effect/unstable/*` is accepted, for two files

Telemetry and devtools wiring moved to `effect/unstable/observability/*`, `effect/unstable/http/FetchHttpClient` and `effect/unstable/devtools`:

- `src/infrastructure/telemetry/observability-runtime.ts`
- `src/infrastructure/devtools/devtools-layer.ts`

`effect/Metric` is **stable** top-level; only the OTLP exporter wiring is unstable. What "unstable" costs: these two files may break in a MINOR release, not only a major. Accepted because the alternative is keeping `@effect/opentelemetry` as a separate dependency that no longer exists, and because the blast radius is two files with no config-surface dependency.

## Consequences

### Toolchain: `@effect/language-service` removed, and the machinery it forced with it

The plugin was optional. What it dragged in was not:

- a `prepare` script running `effect-language-service patch`, which **mutates the local TypeScript install on every `bun install`** — and which shipped with the published source, to everyone who installed from it;
- `runEffectDiagnostics` + the `--include-effect` flag, which were off by default and **never ran in CI**, so they guarded nothing;
- a stdout scan for `): error TS####:` inside the TypeScript gate, because the plugin emitted `warning TS##` / `message TS##` during a plain `tsc --noEmit` and bumped the exit code to 1 or 2.

All of it is gone. The gate is back on **plain exit-code semantics**. Verified in Phase 0: `bun run typecheck` reports zero with TypeScript _unpatched_ on v3, so the patch was never load-bearing.

**`scripts/lib/typescript-check-outcome.ts` is deliberately KEPT.** Its `ranToCompletion` flag is not part of the plugin workaround: it separates "tsc ran and found nothing" from "tsc never produced output", which look identical (empty stdout) and mean opposite things. Conflating them once made **every cold-cache run report a green TypeScript gate unconditionally**. A bare `exitCode === 0` reinstates that hole the moment a timeout maps to exit 0.

### Lint: `functional/prefer-immutable-types` scoped off Effect's own types

The rule is type-aware, so under v4 it evaluates Effect's `Effect<A, E, R>` interface and reports every function returning one as `"Mutable"` — including `Effect.Effect<{ readonly total: number }>`, whose payload is already readonly. Measured: **496 reports, 481 of them an `Effect.Effect<…>` or `Layer.Layer<…>` annotation**, in files with no config-surface dependency at all. The migration's own edit sets lint CLEAN, so this is v4's interface shape meeting a rule written against v3's — not code debt.

Two obvious levers are wrong:

- **`error` -> `warn` does NOT soften the gate.** `bun run quality` runs ESLint with `--max-warnings 0`.
- **Accepting a baseline** leaves ~500 permanently-red positions, the state in which the next genuine violation is invisible.

Chosen: `ignoreTypePattern` over the namespace-qualified spellings of Effect-owned types, centralised in `eslint/effect-owned-types.ts`. `overrides` + `{ from: 'package', package: 'effect' }` would have been the precise lever and was tried first — it does not work for this rule, because at a return position the plugin resolves the override against the type of the FUNCTION (declared in our file), not the return type. The weaker lever's cost, stated: a LOCAL ALIAS of an Effect type (`type ObsRuntime = ManagedRuntime.ManagedRuntime<never, never>`) is still reported. That fails in the safe direction and is handled with two per-site disables rather than by adding our own names to a list that describes types we do not own.

**Guard**: `eslint/prefer-immutable-types-scope.test.ts` asserts a PAIR — a mutable non-Effect return is still reported AND a mutable Effect-typed one is not. Narrowing a rule is one character from disabling it, and a rule that reports nothing passes every gate.

### Domain purity: `Effect` is now permitted in five schema files

v3 spelled a schema default `Schema.optionalWith(S, { default: () => X })` — a thunk, no Effect. **Every** v4 replacement takes an `Effect`: `withDecodingDefaultKey`, `withDecodingDefault`, `withDecodingDefaultTypeKey` and `withDecodingDefaultType` all declare `defaultValue: Effect.Effect<…>`. There is no value-taking variant. A domain schema can therefore no longer express "this key defaults to X" without naming `Effect`, which the layer-purity `no-restricted-imports` rule bans.

Block A2 in `eslint/infrastructure.config.ts` allows the `Effect` named import in an **explicit five-path list**, keeps `Context`/`Layer` banned, and restates the deep-import ban. Every use is `Effect.succeed(<literal>)` — a pure value constructor describing a default, not a program performing I/O. The list is explicit rather than a subtree glob so that adding a sixth default is a conscious edit; that friction is the control.

### Published JSON Schema: draft-07 -> draft-2020-12, natively

v3's `JSONSchema.make` is gone. v4's producer is `Schema.toJsonSchemaDocument`, which returns a `{dialect, schema, definitions}` **document wrapper** in draft-2020-12. The decision (founder, during Phase 6) was to **publish v4's native output and delete the translation layer** rather than maintain a reshape against upstream indefinitely. The published artifact is the wrapper flattened — the same flattening Effect performs in `toStandardJSONSchemaV1` — so `$defs` and `#/$defs/<name>` survive and every existing consumer kept working.

Reviewed diff headlines:

|                | v3                    | v4                                        |
| -------------- | --------------------- | ----------------------------------------- |
| `$schema`      | draft-07              | draft-2020-12                             |
| root           | `$ref: "#/$defs/App"` | inlined, 22 properties                    |
| `$defs`        | 283                   | 596 (317 serializer-minted from AST tags) |
| resolved paths | 6924                  | 6707                                      |

4,596 paths GAINED `"null"` and 261 gained the `Infinity`/`-Infinity`/`NaN` string enum — both additive, v4 renders optional and number encodings more explicitly. **No path lost a `type`, `enum` or `format`.**

**Three open review items** were carried out of Phase 6. All three are now **CLOSED (2026-08-14)**, and in each case the item's own description turned out to be wrong about the mechanism while being right or wrong about the conclusion in different ways. They are recorded here with their original wording struck through, because the pattern — a confident diagnosis attached to a correct-sounding conclusion — is the reusable lesson.

**1. `.docs-property-demos-baseline` 540 -> 557 lines. ORIGINAL CLAIM: "a ratchet loosening of +17, caused by v4 re-keying (`ActionTemplates.*` -> `ActionTemplate.*`); substantively the same debt under new names." — FALSE, and the ratchet did not exist.**

Audited as sets rather than as a text diff. The file grew by **17 keys added / 4 removed = +13 net keys** (the "+17" is the line delta, which happens to equal the added-key count by coincidence: 13 net keys + 2 group headers + 2 blank separators). Re-keying predicts a balanced add/remove pairing; 17/4 falsifies it. Composition:

| n     | what                                                                                                                                                              | v4's doing? |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| **4** | genuine v4 re-key: `Form.layout`, `Form.steps`, `Form.steps[]`, `SubmitTo.storeSubmission` -> `App.forms[].*`                                                     | YES         |
| **6** | `DataValidateConfigAction.*` -> `SovriumValidateConfigAction.*`, a product rename whose removal side landed in the PREVIOUS commit                                | no          |
| **7** | debt no baseline ever recorded — `reusable-actions.md` documents a top-level `actions:` library that no template demonstrates, plus `ToolAnnotations.destructive` | no          |

The named cause is false in a checkable way: `ActionTemplates.*` **never appeared in this baseline**, and `ActionTemplate` is a `$defs` entry under the same spelling in both v3 and v4.

**Resolution: the 13 non-v4 keys were REMOVED from the baseline** and are back in the live report (`13 reported, 344 baselined` — the pre-migration key count). The 4 genuine re-keys stayed.

**The more serious finding is that the ratchet was never a ratchet.** The header says "the only correct direction is shorter"; nothing in `check-docs-property-demos.ts` read the file's size. Its `ok` was `stale.length === 0 && artifactFindings.length === 0` — growth could not fail it, and `--write-baseline` regenerates the file as every current finding while printing "This file may only ever get SHORTER." The single guard was a reviewer believing a commit message, and that guard failed here. Now mechanical: `BASELINE_MAX_KEYS = 344`, wired into **both** `runDocsPropertyDemoDrift` (the gate) and `main()` (the hand-run shim, whose exit path is separate — a divergence that would have shown developers a different verdict from CI). Asserted by a test that pins the constant to the committed file's real key count, because a high-water mark left above the true count is slack that silently re-permits the growth.

**2. The 217 removed paths. ORIGINAL CLAIM: "all `.*` open-record edges; `patternProperties` fell 919 -> 19; the one place the schema asserts less structure; reviewed as additive-safe, not proven." — CONCLUSION CORRECT, MECHANISM WRONG. Now proven safe.**

There is **no `.*` pattern anywhere in either document**, and `patternProperties` was **deduplicated into `$defs`, not deleted**: the same 12 distinct pattern keys exist in both versions, and resolved `patternProperties` occurrences went 15,887 -> 15,817. The component-props pattern that v3 inlined 268 times exists once in v4 at `#/$defs/Union_22` with exactly 268 `$ref`s to it. The original walker most likely rendered both `patternProperties` and `additionalProperties`-schema edges as `.*`, which is what produced the misleading description.

The real mechanism is `additionalProperties`, and it is vacuous by JSON Schema semantics: v3 rendered `Schema.Unknown` as `{"$id":"/schemas/unknown"}` (1,014 occurrences), and `$id` is an identifier keyword, **not an assertion** — a schema containing only `$id` accepts every instance. v4 stops emitting it. Of 233 lost paths (re-measured; the walker conventions differ from the original 217 but the magnitude agrees), **195 are that sentinel disappearing** from `additionalProperties` or `items`, and the remaining 38 are recursion-cut artifacts of the walker itself.

The load-bearing proof is about the one keyword that actually rejects anything. Indexing every `{properties, additionalProperties: false}` node by its sorted property-name tuple, independent of path: **v3 has 509 distinct closed shapes, v4 has 509, with zero missing and zero new.** 2350 -> 759 nodes is dedup. Excess-property rejection is preserved exactly. Confirmed empirically with Ajv, including positive controls proving the validator really does assert (`additionalProperties: false` rejects `{a:1}`; `items: {type:string}` rejects `[1]`).

**3. `check-island-props-forwarding` had no injected known-bad fixture. ORIGINAL CLAIM: "it is report-only by design, so a regression there is quiet by construction." — HALF FALSE, and the false half is the important one.**

Verified by injecting real violations into `extractDataTableProps` and running the gate:

| injection                              | check says                                      | gate                                    |
| -------------------------------------- | ----------------------------------------------- | --------------------------------------- |
| drop `views` (the Wave-4 ANCHOR field) | **THROWS** via `assertHarnessSeesTheIncident`   | **exit 1, `✗ Island Props Forwarding`** |
| drop `summary` (a non-anchor field)    | reports `data-table -> summary`, count 26 -> 27 | exit 0, `✓`                             |

Report-only covers the **findings list**. It does not cover the canary, and it does not cover the three `MIN_EXPECTED_*` harness floors — the check's own error message says so: _"Report-only does not extend to the canary."_ So an anchor regression, and any regression that blinds the harness, are hard build failures today.

Both injections were reverted (verified byte-identical) and replaced with durable fixtures. `runType` gained an optional `rendererOverride` used only by tests, so the suite can now run the real schema, the real sentinel builder and the real payload parse against a renderer with one key stripped. That closes a gap the previous tests could not: every earlier "fires" assertion targeted a field that was **already** dropped, which shows the check can LIST a standing finding, not that it can DETECT a new one. The fixture was itself negative-controlled — pointing the injection at a non-existent key makes the test fail, so it is not passing vacuously.

**A fourth item, found in Phase 7 and NOT part of the Phase 6 diff**: v3 HOISTED a check-attached `description`/`examples` to the schema's top level; v4 leaves it on an `allOf` branch. The published `app.json` went from **0 `allOf` to 704**, burying **955 annotation keys** where a consumer reading `node.description` finds `undefined`. Every string is still in the file, so a text census reads identical counts — which is why the semantic diff, which compared per-path constraints and counted annotations, did not surface it. Measured by the `probe-allof-annotations` probe of the migration tree, deleted with it in the S2 layout wave; the reading is the record. **Needs a decision**: accept, or add a hoisting post-processor (which reintroduces exactly the kind of translation layer this migration deleted).

**MEASURED 2026-08-14 — the practical impact is much narrower than the raw count suggests.** Rather than assume what an editor does with `allOf`, the two engines that actually serve config authors were exercised directly: `vscode-json-languageservice@5.7.2` (VS Code's JSON support) and `yaml-language-server@1.24.0` (the Red Hat YAML extension, which vendors its own fork).

| surface                                    | resolves through `allOf`? |
| ------------------------------------------ | ------------------------- |
| **Hover documentation**                    | **YES** — in both engines |
| **Property-name completion documentation** | **NO**                    |

Why, from the source: hover collects matching schemas by walking `allOf` branches recursively **against the same node object** (`parser/jsonParser.js:370-377` merges each branch's collector), and `services/jsonHover.js:65` selects entries by `s.node === node` — so a branch-buried `description` is found. Completion does not: `services/jsonCompletion.js:209-220` reads `propertySchema.description` off the flat property schema with no combinator traversal.

Verified at runtime against the real published JSON Schema, with controls. A property whose `description` exists **only** inside an `allOf` branch (`/properties/name`) returns its description on hover in both engines; a positive control with a direct `description` also shows; a negative control with no `description` anywhere correctly returns nothing. In completion the same run shows `label` (direct) but not `code` (branch-buried) — a controlled comparison inside a single call. Depth is not a limit: through two `$ref` hops, an `anyOf` union and an `allOf`, `tables[].fields[].currency` still resolves on hover.

**Scale of the actual loss.** Of 4,993 property schemas, 242 carry a direct description and **1,168 carry a buried one**. But only **531 are `allOf`-buried** (528 `allOf`-only + 3 both) and therefore attributable to this migration — the other **637 are `anyOf`-buried and predate v4** (worth confirming against the v3 file before quoting the aggregate). So a hoisting post-processor targeting `allOf` would recover under half the completion gap: it would not restore the pre-migration state, only part of it.

**Recommendation: ACCEPT, and do not build a hoisting post-processor.** The tooltip a config author reads on hover — the surface this risk was raised about — is intact. The residual loss is the blurb in the autocomplete dropdown. Against that, a post-processor is precisely the translation layer this migration deleted, must be maintained against upstream forever, and fixes less than half the affected properties. If the completion blurb later proves to matter, the correct place to fix it is upstream (Effect hoisting the annotation, or `jsonCompletion` traversing combinators), not a Sovrium-local reshape. **The decision is the founder's; this entry records the measurement, not a ratified choice.**

_Caveats on the measurement:_ the library versions were exercised, not the VS Code UI or the packaged Red Hat extension — VS Code bundles a pinned, possibly older copy, and a wrapper could post-process hover output. One cosmetic wrinkle: for `allOf`-buried nodes `yaml-language-server` picks a less-specific ancestor `title` for the hover heading while the JSON service picks the right one; the description body is correct in both.

### `$defs.App` is gone from the published schema — adopt the inlined root

v3's root was `$ref: "#/$defs/App"`. v4 inlines the root (22 properties) and **`$defs.App` no longer exists**. `$defs` itself survives with 596 entries, and every named deep-link still resolves — measured: **3,227 of 3,227 `#/$defs/<name>` refs resolvable (100%)**.

**Decision: adopt the inlined root; do not emit a `$defs.App` alias.** Reasons:

1. It is what the founder already decided for this contract — adopt draft 2020-12 natively and delete the translation layer. An alias **is** a translation layer, and re-adding one recreates exactly the dead compensation code this migration set out to remove.
2. The codebase has already adopted the inlined root: `src/domain/models/app/app-json-schema.ts` documents it, and `src/domain/models/app/app-json-schema.test.ts:50-53` asserts it. The one holdout is a single E2E spec — an inconsistency in the test suite, not in the product.
3. Only the ROOT alias changed. Consumers deep-linking a _named_ definition (`#/$defs/NavItem`, the only such link that appears in user-facing docs) are unaffected.
4. An alias would either duplicate the whole root subtree into `$defs`, or restore a root `$ref` — undoing the native draft-2020-12 adoption it is meant to preserve.

**Consumers affected beyond the spec: none established.** `#/$defs/App` appears in no published website article, no `docs/user-stories/`, and no README — it was an Effect-3 serialization artifact, never a documented API. `scripts/progress/check-progress.ts:4028` resolves a root `$ref` defensively and degrades correctly to the inlined root when none is present (verified: 22 root properties read, not zero — the silent-zero failure mode this migration hit once already). We cannot prove no third party anywhere deep-links it, but nothing in this repo or its published surface does.

**Follow-up owned elsewhere:** `specs/api/json-schema-generation.spec.ts:134` still reads `schema.$defs?.App` and throws on `undefined`. `specs/` belongs to `product-specs-architect`; the assertion needs re-pointing at the inlined root (`schema.type`, `schema.required`, `schema.properties.name`).

### Layer MemoMap: the flip is real, but on NESTING — risk DISCHARGED (see the resolution below)

> **Corrected 2026-08-14.** This section previously read "sharing changed, 106 sites audited" and asserted that the flip to `builds === 1` on v4 "is the evidence". **Both claims were false.** The correction is recorded rather than quietly swapped in, because an ADR is the durable record and a confident false claim in one is worse than an admitted gap.

**What was predicted.** v4 shares the MemoMap across `Effect.provide` calls, so a layer provided twice would build **once**. The failure mode would be shared state where isolation was assumed — `DatabaseLive`, `createAuthLayer(app.auth)`, the `*RepositoryLive` layers, and per-case test fixtures.

**What was actually measured on `effect@4.0.0-rc.108`:**

- The Phase 0 construction-counter probe (`src/infrastructure/layers/memoization-layer.test.ts`) **still asserts `builds === 2`** (line 75), and **all 4 of its tests PASS on v4**. The flip it was written to detect did not happen.
- Reproduced independently of that test, with an in-worktree module-resolution guard (a probe run from `/tmp` resolves Bun's global cache and silently describes v3 — see the measurement traps above): `builds = 2`, `result = [1, 2]`, identical to v3.
- **Zero opt-outs exist in production code.** `Layer.fresh` appears only inside the probe test itself; `{ local: true }` appears nowhere in the repo.
- **No per-site audit was ever performed.** There is no commit, no opt-out, and no audit artifact. The "106 sites audited" heading described work that did not happen.

**Site counts, re-measured across `src` + `specs` + `scripts`** — with the symbol named, because the previous figure named the wrong one. MemoMap sharing is a property of `Effect.provide`, not `Layer.provide`:

| symbol           | occurrences | files |
| ---------------- | ----------- | ----- |
| `Effect.provide` | 146         | 83    |
| `Layer.provide`  | 12          | 6     |

Neither reproduces the previously recorded "106 across 67".

**Open question — upstream documentation contradicts observed behaviour.** v4's own `Effect.provide` docstring (`node_modules/effect/dist/Effect.js:4158-4161`, mirrored in `Effect.d.ts`) states: _"Use `options.local` to build the layer every time; by default, layers are shared between provide calls."_ The probe shows two separate `Effect.provide` calls building **twice**. So either sharing is scoped more narrowly than that sentence implies (e.g. within a single scope or run root rather than across independent `runSync` roots), or the RC's behaviour does not yet match its documentation. **This is unresolved.**

Because it is unresolved, we do not know the conditions under which sharing occurs. **The risk is therefore unassessed, not discharged** — the absence of a flip is not proof of the absence of sharing; it is proof only that this particular shape does not share.

**Named follow-up (open, not scheduled by this ADR): establish v4's memoization boundary, then audit against it.** Vary scope, `runSync` vs `runFork`, and layers provided at different points within one graph, until the condition under which v4 shares is known; extend the existing probe to assert that boundary; then review the `Effect.provide` sites that assume isolation. The instrument already exists — what is missing is the property it should pin. Until that lands, treat any code depending on per-`provide` isolation as **unverified under v4**.

---

#### RESOLVED 2026-08-14 — the boundary is NESTING, and the risk is discharged

**The flip did happen.** The tripwire never moved because it watches the wrong axis: it pins REPETITION (two sibling provides), and v4 changed NESTING. Measured with one probe run against both versions — the `probe-memomap-boundary` probe of the migration tree (deleted with it in the S2 layout wave) on `4.0.0-rc.108` in this worktree, and the same cases against a dedicated `effect@3.22.1` install, each asserting its own resolved path first because a probe that measures the wrong version is worse than no probe:

| shape                                                 | v3    | v4    | changed |
| ----------------------------------------------------- | ----- | ----- | ------- |
| two SIBLING provides in one program (`runSync`)       | 2     | 2     | no      |
| same, under `runPromise`                              | 2     | 2     | no      |
| two separate `runSync` ROOTS                          | 2     | 2     | no      |
| nested siblings under an UNRELATED outer layer        | 2     | 2     | no      |
| **inner provide NESTED in an outer provide, same L**  | **2** | **1** | **YES** |
| **grandchild provide, same L as grandparent**         | **2** | **1** | **YES** |
| **concurrent inner provides under an outer, same L**  | **3** | **1** | **YES** |
| one dependency shared inside ONE built graph          | 1     | 1     | no      |
| two runs off ONE `ManagedRuntime`                     | 1     | 1     | no      |
| `Layer.fresh` / `{ local: true }` on a nested provide | 2     | 2     | no      |

**Mechanism, read from the vendored source** (`vendor/effect/packages/effect/src/Layer.ts`, `internal/layer.ts`) rather than inferred: `Effect.provide` -> `provideLayer` -> `buildWithScope` -> `CurrentMemoMap.forkOrCreate(fiber.context)`. Absent from the fiber context, that returns a fresh parentless `makeMemoMapUnsafe()`; present, it returns `forkMemoMapUnsafe(current)` — a CHILD whose `get` misses locally then delegates to `this.parent`. `buildWithMemoMap` puts its own map back into the context, which makes the inheritance dynamic rather than lexical. Upstream states the asymmetry outright on `forkMemoMapUnsafe`: _"child builds should see parent memoized layers **without writing newly built layers back to the parent**."_ Inheritance flows DOWN only — which is precisely why nesting shares and siblings do not.

So the docstring is not wrong, it is **under-qualified**: "shared between provide calls" holds for a provide nested inside another provide of the same layer, and for nothing else. Reading it as a general statement is what produced the wrong prediction, and the tripwire inherited that reading.

**Audit — closed by CONSTRUCTION, not by inspecting 148 sites.** Re-measured across `src` + `scripts`: **148 `Effect.provide` occurrences** (the ADR's earlier 146 is within re-measurement noise; `specs/` has none), **zero** `Layer.fresh` and **zero** `{ local: true }` in production code. Rather than review all 148, the exposed SHAPE was characterised and the population narrowed to it:

1. The harmful shape requires **the same layer at two nesting depths in one dynamic extent**. That needs an enclosing `Effect.provide` of a composite that CONTAINS a layer some inner call provides again.
2. Sovrium has exactly one such enclosing boundary: `src/index.ts:119`, `Effect.provide(createAppLayer(validatedApp.auth))` around `startServer` (and `:368`; `createStaticBuildLayer` at `:221`/`:312` excludes the relevant members). Route handlers are per-request and run **outside** that extent — the app-layer scope closes right after boot — so every provide inside a route is a ROOT provide, unchanged from v3.
3. Cross-referencing `createAppLayer`'s members against every executable `Effect.provide` leaves: `AuthRepositoryLive`, `CronSchedulerLive`, `DatabaseLive`, `LoggerLive` (tests only), `TypeScriptValidatorLive`. `ServerFactoryLive`, `PageRendererLive` and `createAuthLayer` appear only in DOCSTRINGS, not in executable code.
4. **Every one of those five is a `Layer.succeed`.** Its value is constructed once at module evaluation, so "built once" and "built twice" hand out the same object either way — memoization is **unobservable by construction**. (`CronSchedulerLive`'s `jobs` map is module-level too, so it was already shared under v3.) The two `Layer.effect` members of `createAppLayer` have no executable direct-provide site at all.

The one real nesting that exists — `startServer` -> `runBootstrapTokenFlow` -> `userTableIsEmpty()`, which self-provides `AuthRepositoryLive` inside the app-layer extent (`start-server.ts:112`) — is therefore a behaviour change on paper (v3 built it twice, v4 once) and a no-op in fact.

**Verdict: DISCHARGED.** Not "no flip was observed" but "the flip is located, its condition is known, and the population it can reach is empty because every layer in that population is a constant." The property that keeps it empty is now the load-bearing one: **a `Layer.effect` or `Layer.scoped` whose construction has side effects or captures per-build state must not be both merged into an outer composite and provided again at an inner site.** If that ever happens, opt out with `Layer.fresh(layer)` or `Effect.provide(layer, { local: true })`.

`src/infrastructure/layers/memoization-layer.test.ts` no longer pins one number: it pins the whole boundary — three not-shared shapes, three shared shapes, both opt-outs asserted **on the nested shape** (asserting them on siblings would pass whether or not they worked), and the `Layer.succeed`-is-unobservable property the audit rests on.

### A pre-existing contradiction the migration surfaced but deliberately did not fix

`scripts/lib/effect/command-service.ts` carried `retry: Schedule.once` under the comment `// No retry by default`. `Schedule.once` performs one retry, so the value and the comment had disagreed since the file was written. The migration translated it to v4 as `Schedule.recurs(1)` — behaviour-preserving, which was right for a migration branch — and left a `TODO(effect4-followup)` rather than changing semantics mid-flight.

**RESOLVED 2026-08-14 toward the DOCUMENTED intent: `Schedule.recurs(0)`, genuinely no retry.** Measured with a positive control before deciding: `recurs(0)` -> 1 attempt, `recurs(1)` -> 2, `recurs(3)` -> 4 (`recurs(N)` counts RETRIES, which is exactly why the off-by-one reads as correct at a glance).

Three reasons for the code rather than the comment:

1. **Everything routed through this service is part of a quality gate.** A command that fails once and passes on the retry is the signal worth seeing — a contended runner, a slow registry, a racing lock. Absorbing it converts a diagnosis into a slightly slower green.
2. **A retry is only safe for an IDEMPOTENT command and nothing here enforces that.** Today's sole caller (`bun audit --json`, from `dependency-audit.ts`) is read-only and passes `throwOnError: false`, so the retry could only ever fire on a spawn error or a timeout — but that is a property of today's caller, not of the API. A hidden default that silently re-runs whatever the next caller adds is a trap.
3. Two attempts against a 60s timeout is a 120s worst case, paid by every command, to no declared end.

No caller has ever passed a `retry` to override it, so nothing depended on the old behaviour. If a specific command later needs tolerance, it should pass `retry:` at that call site with the reason written down, where it is visible and bounded. Pinned by `scripts/lib/effect/command-service.test.ts`, which asserts the ATTEMPT COUNT rather than the spelling — the contradiction survived this long precisely because nothing ever counted.

### Two observed behavioural changes in the OUTPUT path, found only by running the E2E suite

Both were initially classified as "ParseError message wording — behaviour still correct". Both are real, user-facing, and were **absent from this ADR** until the close-out. Recorded with their mechanism so the next person bumping Effect knows what to re-check.

**1. `Data.TaggedError` payloads stopped being enumerable — every startup failure lost its diagnostic.**

v3's `Data.Error` did `Object.assign(this, args)`, making every payload field own-**enumerable**. v4 leaves `message` and `cause` as own **NON-ENUMERABLE** properties (standard `Error` semantics), while other payload keys stay enumerable. Probed on rc.108:

```
Object.keys(new BootError({ message, cause, port }))  →  ["port", "_tag"]
Object.getOwnPropertyNames(...)                       →  ["message","cause","port","_tag","stack", …]
Object.getOwnPropertyDescriptor(e,"message")          →  { enumerable: false, … }
```

`formatGenericTaggedError` (`src/infrastructure/logging/format-runtime-error.ts`) built its output from `Object.entries()`, so operators saw a bare `error: Sovrium failed to start: [SchemaInitializationError]` where v3 printed `duplicate key value violates unique constraint …` or `ECONNREFUSED`. This hit **every** `Data.TaggedError`-based failure across ~140 error sites, most of them unspec'd.

Fixed by reading `message` and `cause` explicitly — deliberately a two-item list, not `getOwnPropertyNames()`, which would leak `stack`/`sourceURL`/`originalLine` into every diagnostic.

**The near-miss worth remembering**: the pre-existing unit test constructed its error with `{ reason: 'oops' }` and **passes on both v3 and v4**, because `reason` does not collide with an `Error` property. Only a payload named `message` or `cause` reproduces it. `tsc` cannot see own-enumerability, so the new regression tests in `format-runtime-error.test.ts` are the only instrument that will catch a future bump re-breaking this.

**2. OTLP `severityText` changed `ERROR` → `Error`.**

v3's `@effect/opentelemetry` wrote `severityText: options.logLevel.label`, and `label` was UPPERCASE. v4 writes `severityText: options.logLevel` (`OtlpLogger.ts:222`) and v4's `LogLevel.Severity` union is title-case (`LogLevel.ts:87`). Any operator pipeline filtering `severityText == "ERROR"` stops matching **without raising anything** — and our GlitchTip collector is live production.

`severityNumber` is **unaffected** (still 17 for error), so a consumer filtering the numeric field never saw this.

Mapped back to uppercase at the serialization seam, because `OtlpLogger.layer` exposes no record-transform hook. Two reasons over accepting v4's casing: v3 parity, and **internal consistency** — `stdoutLogger` in the same file already calls `.toUpperCase()` for exactly this reason, so leaving OTLP title-case would make our own two log sinks disagree about the level of one event.

The generalisation these two share with the `Schema.UUID` and `Schema.Date` corrections below: **the type-checker and the drift gates are blind to output-shape changes.** A field that is still a `string`, still present, and still named the same can carry different content, and nothing in the toolchain notices. Only running the thing does.

### Two silent decode divergences, both found by unit tests and by nothing else

Recorded here because both are the kind of change a type-checker, a linter and a drift gate are all blind to:

1. **Union member selection.** v3 routed `{ public: true }` to the member declaring `public: Schema.Literal(true)` via a literal-discriminant search tree, so member ORDER did not matter. v4 takes the first member that decodes. `RoleBasedViewPermissionsSchema`'s only field is optional, so it decodes any object and strips what it does not know — a view configured `{ public: true }` decoded to `{}` and quietly stopped being public. `probe-union-shadowing.ts` walks all 1,627 unions in AppSchema; this was the only occurrence, and the fix is member order, which is now documented as load-bearing at the site.
2. **A required key whose type accepts `undefined`.** v3 excluded an `unknown`-typed property from a struct's required keys; the published `Condition` def says `required: ['field','operator']`. v4 requires the key, so a filter written exactly as the published schema still blesses it was **rejected by `sovrium validate`**. Nothing in the repo compares the decoder against the published contract. The same probe finds this was the only such property across 853 objects.

Two more of the same family, fixed during Phase 7:

- **`Schema.UUID` -> `isUUID()` was a semantic NARROWING**, not the rename the migration table calls it. v3's `Schema.UUID` is the loose hex-dashed shape, byte-identical to v4's `GUID_REGEXP`; v4's `isUUID()` additionally demands an RFC version nibble of 1-8. Corrected to `isGUID()` at 4 sites.
- **`Schema.Date` inverted.** `DateFromSelf` -> `Date` is a correct rename, but it leaves v3's own `Schema.Date` sites spelled identically and meaning the opposite (v3 decodes an ISO string; v4 requires a `Date`). Corrected to `Schema.DateFromString` at 5 sites. The Phase 0 characterization test in `src/domain/models/app/tables/record-comment.test.ts` is what caught it, and it was the only instrument that could.

A seventh correction to the upstream rename table, found by RUNNING the migrated
code rather than by reading: **`Effect.orElse` is REMOVED.** Only `orElseSucceed`
survives, and it takes a plain VALUE rather than an Effect; an Effect-returning
fallback goes through `Effect.catch`. It is not on the rename table at all. The
generalisation, after seven of these: the type-checker and the runtime are better
worklists than the table, and a table entry is a candidate, never an instruction.

One accepted, unfixable difference: **`optionalWith(S, { nullable: true })` has no exact v4 equivalent.** v3 erased an explicit `null` to an absent key; `optional(NullOr(S))` keeps the `null`. `optionalKey(NullOr(S))` and `optional(NullishOr(S))` were both probed and neither reproduces the erasure. Nothing regresses today (the four sites have no importers and are in neither published contract), but a future consumer needing the erasure must add an explicit decoding transformation.

### Honestly: the vendor-snapshot checklist was not being honoured

`docs/infrastructure/dependency-bump-checklist.md` requires re-pulling `vendor/effect` to the tag matching `bun.lock`, proven **by blob hash**. At the start of this migration the snapshot was still at **`effect@3.22.0`** while `package.json` declared `^3.22.1` — the blob-hash proof in the checklist would have failed on the day it was written. It is recorded here rather than quietly fixed, because a checklist nobody runs is worse than no checklist: it produces the confidence without the property.

## Abort criteria (decided before starting, not mid-flight)

1. **Burn-down stalls** — the `error TS` count fails to decrease across two consecutive full sessions. That means a structural assumption is wrong, not that more effort is needed.
2. **A published contract changes unacceptably** — if the `.d.ts` or JSON Schema diff breaks users' existing `app.yaml`, this stops being a library swap and becomes a breaking product change with its own user-facing story, back to the founder.
3. **A SchemaAST walker cannot be re-derived.** Shipping a permanently blind quality gate is not acceptable; abort, or descope that gate deliberately and loudly.
4. **Timebox: 3-6 focused working days.**

None fired. Criterion 2 came closest — the draft-2020-12 adoption IS a user-facing change, and it was escalated to the founder rather than decided inside the branch.

## Rollback

Trivial by construction: everything lived on one branch until it landed. Aborting it meant deleting the branch; `main` would never have seen it.

## What this ADR does NOT decide

- **The commit type of the user-facing announcement.** Every commit on the migration branch is deliberately non-publishing (`build:`, `refactor:`, `chore:`, `test:`, `docs:`, `ci:`), because public-changelog classification is derived from files touched and this branch touches `src/` in 900+ files. The draft-2020-12 adoption SHOULD reach users; Sovrium is pre-1.0 (0.22.2), so `feat:` implies a minor bump and `!` implies 1.0.0. That is a deliberate, separately-typed commit the founder writes at landing.
- **The four published-schema review items above.**
- ~~**Whether `@sovrium/types` gains a drift gate.**~~ **RESOLVED, differently than proposed.** The concern was that the emitted `.d.ts` was untracked and `build:types` ran only in release workflows, so a change to it would be discovered by users. That is no longer the shape of the problem: the declaration is now COMMITTED, as `src/infrastructure/assets/embedded-config-types.generated.ts`, and two gates read it in `quality` — `Config Types Declaration Drift` (shape, floors, types-only) and `Sovrium Specifier Surface Drift` (no consumer imports a name it lacks). Neither is the proposed regenerate-and-compare, and that gap is real: a stale committed declaration that still satisfies the shape passes both. The package itself is retired and deleted.

## Amendment 1 — Effect 4.0.0 GA (2026-10-05)

Effect 4 left release candidates on 2026-10-01: npm `latest` is `4.0.0`, tag `effect@4.0.0`
(`67ba4e46…`, lightweight). The RC window this ADR was written for is closed.

- **Pin**: `"effect": "4.0.0"`, still exact. `@effect/tsgo` moved with it to `0.48.0`
  (exact; it ships 118 rules, up from 95). The RC-bump procedure above is retired; a GA
  patch or minor follows the ordinary dependency bump checklist.
- **`vendor/effect` re-pulled once, at GA, as this ADR prescribed**: split `67ba4e46…`,
  2,575 files, blob-hash diff empty with both sides non-zero. The "do not re-pull per RC"
  exception is over; every future `effect` bump re-pulls in the same change-set like the
  other vendored trees.
- **`effect/unstable/*` no longer exists.** Effect 4.0.0 (#8354) moved the modules this
  ADR accepted to `effect/observability/*`, `effect/http/*` and `effect/devtools`, still
  marked unstable. The same two files (plus `observability-runtime.test.ts`) use them;
  `tsconfig.tsgo.json` allows exactly those three module paths for exactly those three
  files, so tsgo's `unstableApiUsage` rule stays armed everywhere else.
- **Three upstream changes to the published JSON Schema, all neutralised in `src/`**
  (`src/domain/models/app/app-json-schema.ts`, `src/domain/kernel/config-parsing/json-schema-document.ts`):
  1. rc.111 (#7360) stopped extracting anonymous shapes into `$defs`. Unpatched, GA made
     `schemas/app.json` **8.3x** larger (16,594,099 bytes). An explicit `referencePolicy`
     keeps identified schemas under their identifier and extracts a repeated anonymous
     shape under `<Tag>_` when rc.108's own sharing rules would have; `$defs` is back to
     878 (413 named, 465 anonymous, the same name set) and the file to **1,912,672 bytes,
     4.8 % under** the rc.108 snapshot (2,009,735).
  2. 4.0.0 (#8482) exports `isPattern` only for RegExps with the `u` flag — none of ours
     have one — and approximates string lengths. Unpatched, 394 of 411 patterns and all
     14 `patternProperties` vanished. A JSON-Schema producer combinator restores rc.108's
     exact fragments through public APIs only.
  3. 4.0.0 (#8147) stopped writing `additionalProperties: false`; the generator passes
     `onExcessProperty: 'error'`, the replacement the changelog prescribes, which matches
     the strict boot decode. Accepted residual differences: the 14 pattern-keyed records
     now say `additionalProperties: false` (stricter, matching the decoder); the JSON
     field's `schema: Schema.Struct({})` publishes as `not: {type: null}`; and `allOf`
     occurrences fell from 1,069 to 157 because 4.0.0 (#7336) merges non-colliding check
     constraints into the node — same meaning.
     The served OpenAPI document goes through the same producer and is byte-identical to the
     rc.108 one.
- **Behaviour notes pinned to `rc.108` across `src/` were re-measured on 4.0.0**; all hold
  except one: on a refined node (`Schema.Int`) a default and its marker now sit on the node
  instead of under `allOf` (`schema-defaults.ts`, its pinning test updated).
- **Drizzle (ADR-030) is unaffected**: `drizzle-orm@1.0.0-rc.4` declares `effect` as an
  optional peer `>=4.0.0-beta.83 || >=4.0.0`, satisfied, and Sovrium imports none of its
  Effect drivers, so the rc.4 `Schema.TaggedErrorClass` import crash recorded on
  2026-09-12 cannot occur.

## Amendment 2 — Effect 4.0.4 (2026-10-13)

- **Pin**: `"effect": "4.0.4"`, exact. Amendment 1's "Pin: 4.0.0" is the record of that
  date, not the current pin. `@effect/tsgo` stays at `0.48.0`: it declares no peer on
  `effect`, and its own `effect` range (`^4.0.0-rc.118`) admits 4.0.4.
- **`vendor/effect` re-pulled at tag `effect@4.0.4`** in the same change-set, per the
  ordinary bump checklist.

## Amendment 3 — Effect 4.0.6 and `@effect/tsgo` 0.56.0 (2026-10-23)

- **Pin**: `"effect": "4.0.6"`, exact, with `@effect/ai-openai-compat` `4.0.6` in the same
  commit (ADR-046 D7). `@effect/tsgo` moves to `0.56.0`, also exact. `bun.lock` still
  resolves exactly one `effect`.
- **`vendor/effect` re-pulled at tag `effect@4.0.6`** in its own squash-merge commit, with
  the manifest refreshed in that commit.
- **The JSON Schema emitter changed once more, on purpose.** 4.0.6 flattens redundant nested
  `anyOf` (Effect-TS/effect#9549). The public `schemas/app.json` changes bytes but not
  meaning: after flattening nested `anyOf` on both sides, the 4.0.4 and 4.0.6 documents are
  identical. The OpenAPI document did NOT survive unaided: `Schema.optional(S)` is
  `Union([S, Undefined])`, and a union-valued `S` now arrives inline, so
  `optionalField(Schema.NullOr(X))` rendered `anyOf: [X, null, null]` and the adapter,
  which collapsed only a two-member union, left the duplicate `null` (and, for any other
  union, a `null` the field rejects) in the published document. `stripOptionalUndefined`
  now drops the LAST member of a marked union of any length; the document is back to its
  4.0.4 meaning. One deliberate difference remains: the five `q` search query parameters
  (`searchTermSchema`, an `optionalField` over `UndefinedOr(String)`) publish
  `type: string` where 4.0.4 published `anyOf: [string, null]` — the old `null` was the
  inner `UndefinedOr` leaking, a claim the parameter never honoured.
- **Provider errors moved tag.** `@effect/ai-openai-compat` 4.0.6 reports an undecodable
  provider response as the new non-retryable `AiError.InvalidResponseError` (it was
  `InvalidOutputError`, which now means only model output that failed validation).
  `toPortError` maps both to the same malformed-reply 502.
- **Other 4.0.5/4.0.6 changes checked against the code, none reached**: `FileSystem.File.Info`
  64-bit fields are now `bigint` (Sovrium stats files through `node:fs`, not Effect
  `FileSystem`); `HttpClientRequest.basicAuth` UTF-8 encoding and
  `Effect.cachedInvalidateWithTTL` (no call sites); nested internal modules blocked from
  `exports` (no `effect/**/internal` import exists).
- **`@effect/tsgo` 0.56.0 ships 130 rules (118 at 0.48.0).** Of the twelve new ones, six are
  on by default; one fired, once (`errorPayloadShadowsName`, on a test-local error class,
  fixed by renaming its field). Effect Diagnostics is at zero, with no new suppression.
