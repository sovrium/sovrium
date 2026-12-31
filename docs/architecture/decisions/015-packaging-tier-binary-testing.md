# ADR 015: Packaging-Tier Binary Testing

**Status**: Accepted
**Date**: 2026-05-22
**Decision Makers**: Architecture Review
**Related**: [Testing Trophy Strategy (ADR-010)](./010-testing-trophy-strategy.md)

---

## Amendments

### A1 (2026-12-19) — the `@desktop-bundle` tier drives the built desktop app

**Context.** The `@packaging` tier runs the compiled engine. The desktop app needs an
equivalent: its panel specs mount the panel in a browser with the Tauri API mocked,
so neither the native layout (the panel and the app pane are two webviews the shell
places) nor the real engine and builder are in them.
`scripts/build/smoke-desktop-app.ts` boots a bundle but drives nothing.

**Decision.**

1. **A second artefact tier, `@desktop-bundle`, under `specs/desktop/bundle/`**, runs the
   BUILT desktop app: its real windows, its real child webviews, its bundled engine,
   the real builder; the AI is the fake local model (`specs/fixtures/fake-llm-server.ts`).
   It is run only by `bun run test:desktop:bundle` (`scripts/dev/desktop-bundle-run.ts`)
   with its own configuration (`playwright.desktop-bundle.config.ts`: no global setup,
   one worker, no retries). Everywhere else (`playwright.config.ts`, a domain sweep, the
   smart selection, CI) its specs skip with one line, as the snapshot gate's do.
2. **The driver is the shell's own `scripted-ui` mode, on all three OSes**
   (`desktop/src-tauri/src/scripted_ui.rs`). The harness writes one JSON step at a
   time into a private session folder; the shell runs it on the named window or
   webview (evaluate a script in the panel or in the pane, read the native geometry,
   list the windows, resize, close, read cookie attributes, quit) and writes the answer
   beside it. Every wait is an event with a deadline: a step's own timeout, a session
   deadline after which the app exits with code 3.
   - _Why not `tauri-driver` (WebDriver) on Linux and Windows:_ it attaches to the
     window's top webview only. The app pane is a CHILD webview the shell places beside
     the panel, which is the very surface the defects were in; and it does not exist on
     macOS. _Why not an accessibility driver on macOS:_ it needs the Accessibility
     permission and moves the real pointer and keyboard. The step folder needs neither.
   - _Not taking the screen._ The scripted app runs with no Dock icon or menu
     (`ActivationPolicy::Prohibited`), its menu-bar icon hidden; each window is ordered
     in without activation (`orderFrontRegardless`), fully transparent and click-through,
     and each webview has occlusion detection off, so a page keeps rendering on another
     Space or behind a full-screen window. `--show` keeps the windows visible for a
     person watching.
   - _Isolation._ Each launch gets a clean HOME and app-data folder (settings seeded with
     update checks off, so no network call), the English interface, and the fake model's
     address through `SOVRIUM_DESKTOP_SCRIPT_OLLAMA_URL` (the one seam it adds to the
     shell, `machine::ollama_default()`; loopback only, read only in a scripted build).
     No key is written, so no Keychain is touched. The scripted build carries its own
     identifier, `com.sovrium.desktop.scripted`, so its single-instance lock and data
     never meet an installed Sovrium.
3. **A shipped app can never be driven this way.** The driver is a remote-control
   surface, so it is fenced four times:
   - _Not compiled:_ the module and its one call site exist only under the Cargo
     feature `scripted-ui`; `default = []`. A build without it contains no code of the
     driver (measured: a featureless shell carries the marker string zero times, the
     scripted one once).
   - _Not buildable as a release:_ `desktop/tauri-cli.ts` refuses a `scripted-ui` build
     with a real signing identity or an updater signing key, and gives it the test
     identifier, product name "Sovrium Scripted", no URL scheme and no updater artefacts.
   - _Not armed by accident:_ the scripted build arms only when the bundle identifier is
     the test one, `SOVRIUM_DESKTOP_SCRIPT=1` is set, and the session folder exists, is
     owned by the current user and is private (mode `0700`); otherwise it logs and does
     nothing.
   - _Proved on the artefact:_ `scripts/build/smoke-desktop-app.ts`, which CI and the
     release run on every desktop bundle of the three OSes, fails a shell executable
     that carries the driver's marker (`SOVRIUM_DESKTOP_SCRIPT_DIR`), and
     `scripts/build/smoke-desktop-app.test.ts` fails if a workflow, a release script,
     `tauri.conf.json` or the crate's default features name the feature.
4. **Freshness.** `--build` stamps the bundle with a fingerprint of the desktop tree and
   the engine's build inputs; a run on a bundle whose stamp no longer matches is refused
   (`--allow-stale` overrides it, never in CI).
5. **CI.** The tier runs on macOS today, by hand. The Linux job (`xvfb-run`, the
   AppImage extracted as the smoke step does) is a documented follow-up in
   `docs/infrastructure/testing/desktop-bundle-tier.md`, not a workflow change, because
   no runner it would use has run it yet. The PKG-DESKTOP-PANE checks stay in this
   ADR's packaging tier (`specs/infrastructure/binary-packaging-tier/desktop-pane-containment.md`);
   the tier's driver can reach the parts of them that need a real pane.

**Consequences.** One more Rust module (feature-gated), one shell seam
(`machine::ollama_default`), two small hunks in `lib.rs`, a `[features]` block in
`Cargo.toml`. A desktop defect visible only in the built app gets a spec that runs it.
The tier needs a built bundle (a debug build, about half a minute warm on a laptop, plus
the engine binary) and runs one app at a time.

---

## Context

Sovrium ships as a **standalone binary** (`bun build --compile`) as its primary distribution channel. The compiled binary embeds the entire runtime — CLI command surface, migrations, client bundles, agent templates, example configs, the native-free CSS engine, and the pre-built island bundle — into a single executable that runs with no Bun or Node.js on the target host.

The Testing Trophy ([ADR-010](./010-testing-trophy-strategy.md)) defines two test tiers: `*.test.ts` unit tests (domain/scripts/infra pure functions) and `*.spec.ts` E2E specs (`@spec` exhaustive + `@regression` CI). Neither tier validates the **shipped artifact**. A spec that runs against the from-source runtime (`bun run src/cli/index.ts`) proves the feature works _in development_ but says nothing about whether the same feature works _from the compiled binary_, where:

- native `.node` CSS addons cannot load (GitHub issue #19 — every `sovrium start` from a binary crashed at the CSS phase until the native-free engine landed);
- embedded assets must be read from the executable's embedded payload, never from the repo's on-disk `dist/`, `src/`, or `specs/` trees (the "disk-read bug class", below).

### The disk-read bug class

The historical failure mode is that the compiled binary, in `isCompiled` mode, silently falls back to reading repo files that exist on the developer's machine but **will not exist on a customer machine**. A binary launched from the repo root cannot distinguish "served from embedded payload" from "served from `./dist`". This masks packaging defects until a customer downloads the binary onto a clean host and it fails.

### Pre-existing coverage and its gap

A CLI user story (`as-developer/cli/binary-compilation.md`, specs in `specs/cli/binary-compilation.spec.ts`) already covered binary compilation, cross-platform headers, command recognition, embedded `init`/`agents`, and themed CSS over HTTP — but every one of those specs ran from the **repo root**. They proved the binary _carries and recognizes_ its surface; they did not prove the embedded payload is reachable when nothing from the repo is on disk. There was no test tier whose job was to certify the artifact is self-contained.

---

## Decision

**Establish a `@packaging` E2E test tier as the single authority for validating the shipped binary, gated by a clean-temp-dir invariant, and consolidate all pre-existing binary-compilation specs into it.**

### 1. The `@packaging` tier is the authority for the shipped binary

All assertions about the compiled binary — command-surface integrity, themed CSS served over HTTP, embedded client/island bundles, process lifecycle, and embedded-vs-disk isolation — live under `specs/infrastructure/binary-packaging-tier/` tagged `{ tag: ['@spec' | '@regression', '@domain:packaging'] }` with `@packaging` in the describe title. No other tier owns binary-artifact guarantees.

### 2. Clean-temp-dir invariant (hard rule)

Any spec asserting **embedded-vs-disk isolation** MUST spawn the binary inside a fresh `mkdtemp` directory with `cwd` set to that temp dir, so the only assets reachable are the ones genuinely embedded in the executable. This is the rule that makes the disk-read bug class observable. The shared harness `spawnBinaryInTempDir(binaryPath, args, opts)` (in `specs/fixtures/cli.ts`) encapsulates the invariant: fresh `cwd`, isolated `SOVRIUM_LOCK_DIR`, `PORT=0`, deterministic `SOVRIUM_ENCRYPTION_KEY`, optional `files` written into the clean cwd, and `waitForServer` URL detection. It also supports `cwd`/`lockDir` reuse (with `cleanupDirs: false`) for the lock-collision scenario that must launch a second instance in the same directory.

Specs that assert only command recognition or themed-CSS-over-HTTP (where a disk fallback is not the risk under test) MAY run from the repo root with the existing `captureCliCommand` / `startServerProcess` harnesses; these are the GREEN migrated specs. Promoting them to the clean-cwd harness is a natural follow-up, not a precondition.

### 3. Inline-in-`e2e` gating

The `@packaging` tier runs **inline in the existing `e2e` job**, not as a separate workflow. The host binary is built once in the `e2e` job (`bun run build:binary`), and the regression grep is extended from `@regression` to `@regression|@packaging` so packaging regressions run alongside the normal regression suite. This keeps the artifact check on the critical path for every non-TDD change without adding a job that could drift out of sync.

### 4. Migrate-from-`@spec` consolidation

The pre-existing `specs/cli/binary-compilation.spec.ts` (and its CLI user story) is **deleted** and its tests migrated into the `@packaging` tier under the `CLI-PACKAGING-*` ID scheme. The migrated GREEN tests stayed GREEN (they were not downgraded to `.fixme()`); duplicate clean-cwd specs that merely re-asserted an already-covered scenario were dropped; the genuinely-new gaps (embedded-asset routes, clean-cwd runtime determinism) are implemented and GREEN against the centralized harness. This yields one coherent tier with no overlapping duplicate specs.

### 5. `CLI-PACKAGING-*` ID-prefix workaround

The content-quality validator (`scripts/progress/check-progress.ts`) allows spec-ID prefixes `APP-`, `API-`, `CLI-`, `MIGRATION-`, `ADMIN-`, `STATIC-` only. The packaging tier exercises the compiled **CLI binary**, so `CLI-` is the natural domain prefix; the grouped `PACKAGING-{CLI,CSS,ASSET,RUNTIME}` suffix preserves the partition-by-concern scheme without introducing a new top-level prefix the validator would reject. This is a deliberate workaround for the fixed prefix allowlist, not a new domain.

---

## Rationale

### 1. Refines the Testing Trophy rather than replacing it

[ADR-010](./010-testing-trophy-strategy.md) optimizes _which_ layers get isolated unit tests; it is silent on the _artifact_. The `@packaging` tier sits above the E2E spec layer of the trophy — it is the smallest possible set of tests whose unique value is "the thing we ship actually works on a clean machine." It does not duplicate `@spec`/`@regression` behavioral coverage; it validates packaging integrity that no from-source spec can reach.

### 2. The clean-temp-dir invariant is the only way to observe the bug class

There is no assertion you can write from the repo root that distinguishes an embedded read from a disk read — both succeed. Spawning in a fresh `cwd` with no repo tree present is the necessary and sufficient condition to make `isCompiled`-path correctness observable.

### 3. Inline gating keeps the artifact honest on every change

A separate, manually-triggered packaging workflow would let the artifact rot between releases. Building the host binary in the `e2e` job and widening the grep to `@regression|@packaging` means a packaging regression fails the same PR that introduced it.

### 4. Consolidation removes duplication and a stale spec location

Leaving binary coverage split between `specs/cli/` (repo-root) and `specs/infrastructure/binary-packaging-tier/` (clean-cwd) would create two homes for one concern and invite drift. Migrating GREEN-and-keeping-GREEN consolidates ownership without losing the passing coverage that already exists.

---

## Consequences

### Positive Consequences

- The shipped binary is certified self-contained on every non-TDD PR, not just at release time.
- One coherent home (`specs/infrastructure/binary-packaging-tier/`) for all binary-artifact guarantees; no duplicate specs across tiers.
- The disk-read bug class is structurally caught by the clean-temp-dir invariant rather than discovered by a customer.
- The native-free CSS pipeline (issue #19) keeps a permanent regression guard tied to the binary, not the dev runtime.

### Negative Consequences

- The `e2e` job must build the host binary (`bun run build:binary`, ~minutes) before the packaging specs can run.
  - **Mitigation**: The binary is built once per job and reused by every packaging spec; cross-compiled targets are not built in CI (specs skip on non-matching hosts).
- The `spawnBinaryInTempDir` harness lives in `specs/fixtures/cli.ts` alongside `captureCliCommand` and `requireExecutableBinary`.
  - **Resolved**: The harness is centralized in the shared fixture module; the clean-cwd specs import it directly, so there is no inline duplication to keep in sync.
- The `CLI-PACKAGING-*` prefix overloads the `CLI-` domain.
  - **Mitigation**: Documented here and in the user story; the grouped suffix keeps the partition explicit.

### Configuration Changes

- New spec directory: `specs/infrastructure/binary-packaging-tier/` (`cli-command-parity`, `themed-css-pipeline`, `embedded-asset-serving`, `runtime-integrity`).
- Deleted: `specs/cli/binary-compilation.spec.ts` and `docs/user-stories/as-developer/cli/binary-compilation.md`.
- CI (the `e2e` job, today in `.github/workflows/ci.yml`): builds the host binary (`bun run build:binary`) and extends the regression grep to `@regression|@packaging` so the packaging tier runs alongside the normal regression suite.

---

## Alternatives Considered

### Alternative A: Keep binary specs in `specs/cli/`, add only the new gaps

**Approach**: Leave `specs/cli/binary-compilation.spec.ts` in place and add a separate packaging directory only for the genuinely-new clean-cwd specs.

**Rejected Because**:

- Splits one concern (binary-artifact integrity) across two directories and two user stories, inviting drift.
- The repo-root specs still cannot observe the disk-read bug class, so the "authority for the shipped binary" would be ambiguous.

### Alternative B: A dedicated `packaging` CI workflow

**Approach**: Run the `@packaging` tier in its own scheduled or manually-dispatched workflow.

**Rejected Because**:

- Decouples the artifact check from the PR that breaks it; packaging regressions would surface late.
- A separate workflow adds coordination cost for no isolation benefit over inline gating.

### Alternative C: Downgrade migrated GREEN specs to `.fixme()` and re-author everything clean-cwd

**Approach**: Move all binary coverage to the clean-cwd harness as RED specs in one pass.

**Rejected Because**:

- Throws away passing coverage that already protects the binary today (issue #19 CSS guard, cross-platform headers, command recognition).
- Violates the "keep GREEN green" migration rule; turns a consolidation into a regression in coverage until re-implemented.

---

## Review Date

**2026-11-22** (6 months)

### Review Questions

1. Has the `e2e` job binary build + `@regression|@packaging` grep stayed wired, and is the full tier (including ASSET and RUNTIME-007..009) still GREEN?
2. Has the centralized `spawnBinaryInTempDir` harness in `specs/fixtures/cli.ts` remained the single home (no inline copies have crept back in)?
3. Have any packaging regressions been caught by the tier that the old repo-root specs would have missed?
4. Should the command-surface / themed-CSS specs be promoted to the clean-cwd harness?
5. Is the `CLI-PACKAGING-*` prefix workaround still the right call, or should the validator gain a `PACKAGING-` prefix?

---

## References

- [Testing Trophy Strategy (ADR-010)](./010-testing-trophy-strategy.md)
- [Packaging-Tier Binary Testing (testing strategy chapter 20)](../testing-strategy/20-packaging-tier-binary-testing.md)
- [Binary Packaging Tier user story](../../user-stories/as-developer/infrastructure/binary-packaging-tier.md)
- [Managing RED tests with .fixme()](../testing-strategy/04-managing-red-tests-with-fixme.md)
- [Test File Naming Convention](../testing-strategy/06-test-file-naming-convention.md)
- Source issue (native-free CSS regression context): GitHub `sovrium/sovrium#19`
