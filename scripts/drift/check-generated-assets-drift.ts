#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Generated-Assets Drift Check
 *
 * Enforces the invariant: the committed embedded-asset files in `src/` are
 * IN SYNC with their generators. These files are deliberately committed (the
 * compiled binary embeds them via `with { type: 'file' }`), so a stale commit
 * silently ships an out-of-date payload — e.g. the binary's CSS compiler missing
 * Tailwind classes that newer source code uses, so the binary renders pages
 * unstyled on a customer machine.
 *
 * For each GENERATOR (rows sharing one are checked together) this script:
 *   1. saves the committed bytes of EVERY registered file, not only its own,
 *   2. runs the generator once (it writes committed paths in place, often
 *      several — see `AssetGroup` for why that is the whole difficulty),
 *   3. compares each of its rows against that row's saved committed bytes,
 *   4. ALWAYS restores every saved file whose bytes moved (the release half of
 *      an `acquireRelease`) — even on a mismatch, an exception or an interrupt —
 *      so a check run NEVER leaves the tree dirty.
 *
 * If a restore fails, the script exits with a CRITICAL code (2) and names the
 * file + its saved snapshot path, because a failed restore is the one outcome
 * that genuinely corrupts the working tree.
 *
 * Asset coverage: read `ALWAYS_ON_ASSETS` below, plus `RUNTIME_ASSET`. Every
 * row runs unconditionally.
 *
 * The list is not copied here, because a prose copy rots unread. The rows
 * themselves are pinned by the sibling `.test.ts`, which is the thing a deleted
 * row would actually trip.
 *
 * Rows carrying `prerequisites`: `embedded-config-types.generated.ts`, whose
 * generator inlines a gitignored build product, and the rows whose input is a
 * generated template tree (the static-asset manifest and each template's
 * design records), which run `generate-templates.ts` first. See the field's
 * doc comment.
 *
 * ## The runtime manifest is never conditional
 *
 * The runtime manifest's generator needs a prebuilt `dist/` (client bundle +
 * island chunks), and this check builds them itself: running only when `dist/`
 * happens to exist would be a check that silently skips itself and still
 * reports success.
 *
 * A cold build is a fraction of a second, and `scripts/lib/runtime-assets.ts`
 * clears `island-chunks/`, `client-chunks/`, `client-scripts/` and
 * `client-bundle.js` before building, so two builds emit the same chunks and
 * the generator output is byte-identical.
 *
 * A build failure is a gate FAILURE (exit 1), never a skip — "we could not
 * check" must never render as "it is fine".
 *
 * ## The runtime manifest is built from source on every run
 *
 * The generator's mtime guard refuses a `dist/` older than
 * `src/presentation/islands/**` and the static client scripts, but the island
 * bundle reaches far beyond those two trees (shared design recipes,
 * `src/domain/` kernels and models), so a change there can leave a stale
 * `dist/` that the guard accepts. Comparing a manifest generated from a stale
 * `dist/` with one committed from the same stale `dist/` would read `current`.
 *
 * So the check builds into a scratch directory of its own on every run and
 * points the generator at it with `--dist-dir`. The verdict is
 * source-to-manifest, whatever `dist/` the checkout holds, and the checkout's
 * `dist/` is neither read nor rewritten. The generator's mtime guard protects
 * `build:binary`.
 *
 * The node_modules refusals in `scripts/lib/runtime-assets.ts` (symlinked,
 * missing, orphaned packages) apply, because the generator checks the checkout
 * root whatever directory it reads.
 *
 * NOT in scope: `embedded-ts-lib-types.generated.ts` has its own drift sentinel
 * (`scripts/drift/check-embedded-ts-version-drift.ts`).
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-generated-assets-drift.ts`
 *   - `bun run quality` (via scripts/quality/check-quality.ts → scripts/quality/check-drift.ts)
 *
 * Exit codes: 0 clean, 1 drift detected, 2 CRITICAL (failed to restore a file).
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as Effect from 'effect/Effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { templateDesignRecordAssets } from '../build/generate-template-design-records'
import { TEMPLATES_GENERATOR, templateGeneratedAssets } from '../build/generate-templates'
import { CommandServiceLive, getExtendedEnv, spawn } from '../lib/effect/command-service'
import {
  loadAwareBudget,
  readMachineLoad,
  type LoadAwareBudget,
  type MachineLoad,
} from '../lib/load-aware-budget'
import { DIST_DIR_FLAG } from '../lib/runtime-assets'
import { SKILL_REFERENCE_FILES } from '../lib/skill-references'
import { withoutThrowawayOptOut } from '../lib/throwaway-runtime-manifest'
import type { DriftOutcome } from '../lib/drift-types'
import type { CommandError } from '../lib/effect/command-service'

const ROOT = resolve(import.meta.dir, '..', '..')

/** A committed generated asset paired with the generator that produces it. */
export interface GeneratedAsset {
  /** Repo-relative path to the committed generated file. */
  readonly file: string
  /** Repo-relative path to the generator script (run via `bun run`). */
  readonly generator: string
  /** The package.json script (or command) the human runs to regenerate + commit. */
  readonly fixCommand: string
  /**
   * Scripts that must run, in order, BEFORE `generator` — for a generator whose
   * input is itself a build product rather than a committed source file.
   *
   * `embedded-config-types.generated.ts` is the first case: its generator
   * inlines `tmp/config-types.d.ts`, which `build-types.ts` extracts and which
   * is gitignored. On a clean checkout the generator would therefore hard-exit,
   * and the row would report a generator-error instead of a verdict. Running
   * the prerequisite is what turns "cannot check" into an actual check — the
   * same reasoning as building `dist/` on demand for the runtime manifest.
   *
   * The second case is an input that is itself GENERATED and committed: the
   * template trees `generate-templates.ts` composes. The static-asset manifest
   * and the design records read them, so the template generator runs first.
   *
   * A prerequisite FAILURE is a gate failure, never a skip: an asset that could
   * not be verified must never report as clean.
   */
  readonly prerequisites?: readonly string[]
  /** Arguments passed to `generator` after its path. Only the runtime row has any: `--dist-dir <scratch>`. */
  readonly generatorArgs?: readonly string[]
}

/**
 * Exported so the sibling `.test.ts` can pin the ROWS themselves.
 *
 * A deleted row is invisible: the check still runs, still prints a tidy list of
 * ✓ lines, and still exits 0 — it simply no longer covers the asset. That is
 * the failure mode this registry's test exists to catch, and it is why the
 * coverage lives here rather than being duplicated into a per-asset check.
 */
export const ALWAYS_ON_ASSETS: readonly GeneratedAsset[] = [
  // The five derivations of the default design system come FIRST: four of them
  // are scanned by the CSS candidate corpus, so a change here moves
  // `generated-css-assets.generated.ts` and the CSS row below must see the settled bytes.
  //
  // The fifth is the desktop shell's, and it is covered here rather than by
  // `Design Token Drift` for a mechanical reason: that gate IMPORTS each
  // derivation and compares the objects back to the source, and a `.css` file
  // has nothing to import. What can go wrong with it is staleness — the design
  // source moves and the shell keeps last month's palette — and staleness is
  // exactly what this gate measures, by regenerating and comparing bytes.
  {
    file: 'src/domain/models/app/design/default-design.generated.ts',
    generator: 'scripts/build/generate-default-design.ts',
    fixCommand: 'bun run build:default-design',
  },
  {
    file: 'src/infrastructure/css/theme/default-theme-layer.generated.ts',
    generator: 'scripts/build/generate-default-design.ts',
    fixCommand: 'bun run build:default-design',
  },
  {
    file: 'src/presentation/design/tokens.generated.ts',
    generator: 'scripts/build/generate-default-design.ts',
    fixCommand: 'bun run build:default-design',
  },
  {
    file: 'src/domain/models/app/design/inherited-tokens.generated.ts',
    generator: 'scripts/build/generate-default-design.ts',
    fixCommand: 'bun run build:default-design',
  },
  // The desktop shell's light + dark custom properties. It lives outside `src/`
  // because the shell is a separate program that may not import from the engine
  // tree, and it is generated rather than hand-written because the window
  // around an app must not be a different colour from the app inside it — a
  // drift nothing would report, since the two are only ever seen together by a
  // person.
  {
    file: 'desktop/src/tokens.generated.css',
    generator: 'scripts/build/generate-default-design.ts',
    fixCommand: 'bun run build:default-design',
  },
  // Its `@theme inline` map (ADR-092 A2): the engine's utility registrations,
  // which the shell's Tailwind entry needs to compile the engine recipes it
  // bundles from source into the same colours and rungs.
  {
    file: 'desktop/src/theme.generated.css',
    generator: 'scripts/build/generate-default-design.ts',
    fixCommand: 'bun run build:default-design',
  },
  // The admin console preset is in the same class and for the same reason: it
  // is a `src/` file frozen from `src/admin/app.ts`, the candidate scanner
  // walks it, so the CSS row below must see the settled preset bytes.
  // Reversed, the binary ships a console whose own chrome classes were never
  // compiled — unstyled, with no error anywhere.
  //
  // The scanner reaches both the frozen preset AND the authored config.
  {
    file: 'src/infrastructure/assets/embedded-admin-preset.generated.ts',
    generator: 'scripts/build/generate-admin-preset.ts',
    fixCommand: 'bun run build:admin-preset',
  },
  // The Agent Skills (ADR-035 A2), BEFORE the CSS row for the admin preset's
  // reason: the payload is a `src/` `.ts` file the candidate scanner walks.
  // It rots when a skill file is added, moved or deleted. The catalogue
  // references beside it are markdown (never scanned), one row per file,
  // because each rots on its own schema surface and the report should name it.
  {
    file: 'src/infrastructure/assets/embedded-skills.generated.ts',
    generator: 'scripts/build/generate-embedded-skills.ts',
    fixCommand: 'bun run build:skills',
  },
  ...SKILL_REFERENCE_FILES.map((file) => ({
    file,
    generator: 'scripts/build/generate-skill-references.ts',
    fixCommand: 'bun run build:skill-references',
  })),
  // The `sovrium client` runtime, as source text. Before the CSS row for the
  // admin preset's reason (a `src/` `.ts` file the candidate scanner walks). It
  // rots when `src/cli/commands/client/runtime.ts` is edited without
  // regenerating, and dev-mode `sovrium client` would then write last week's
  // runtime; the binary is safe, since `build-binary.ts` regenerates it.
  {
    file: 'src/infrastructure/assets/embedded-client-runtime.generated.ts',
    generator: 'scripts/build/generate-embedded-client-runtime.ts',
    fixCommand: 'bun run build:client-runtime',
  },
  {
    file: 'src/infrastructure/css/generated-css-assets.generated.ts',
    generator: 'scripts/build/generate-css-assets.ts',
    fixCommand: 'bun run build:css-assets',
  },
  // Embeds every template file, so the template generator runs first: a
  // template composed from `scripts/build/template-sources/` must be settled
  // before the manifest of its files is regenerated.
  {
    file: 'src/infrastructure/assets/embedded-static-assets.generated.ts',
    generator: 'scripts/build/generate-embedded-static-assets.ts',
    prerequisites: [TEMPLATES_GENERATOR],
    fixCommand: 'bun run scripts/build/generate-embedded-static-assets.ts',
  },
  // The in-binary manual (ADR-035). One generator, two rows, because they rot
  // on different triggers and a reader seeing only one of them would draw the
  // wrong conclusion about why it failed.
  //
  // The fragment manifest rots when a `*.docs.md` is added, moved or deleted —
  // ordinary codegen staleness, the same class as the row above.
  //
  // The BEHAVIOUR payload rots when an acceptance-criterion CELL is edited in
  // `docs/user-stories/`, and that one is the point: it is what makes a commit
  // changing what the product claims regenerate the manual in the SAME
  // change-set. Without it the binary keeps publishing a criterion the contract
  // has stopped stating, and nothing anywhere would say so — not the fragment
  // (unchanged) and not the story (changed, and compared against nothing).
  {
    file: 'src/infrastructure/assets/embedded-docs.generated.ts',
    generator: 'scripts/build/generate-embedded-docs.ts',
    fixCommand: 'bun run build:docs',
  },
  {
    file: 'src/infrastructure/assets/embedded-docs-behaviour.generated.ts',
    generator: 'scripts/build/generate-embedded-docs.ts',
    fixCommand: 'bun run build:docs',
  },
  // The release notes `sovrium changelog` prints, parsed from
  // `CHANGELOG.md`. It rots when that file changes without the payload
  // being regenerated — a release regenerates it before its commit, so a red row on
  // main means a hand edit of the changelog, or a release path that skipped the step. JSON, so no
  // ordering against the CSS row: the candidate scan reads `.ts`/`.tsx` only.
  {
    file: 'src/infrastructure/assets/embedded-changelog.generated.json',
    generator: 'scripts/build/generate-embedded-changelog.ts',
    fixCommand: 'bun run build:changelog',
  },
  // The third-party license texts `sovrium licenses` prints, read from
  // `licenses/` plus each covered npm package's INSTALLED version. It rots when
  // a text is added or edited without regenerating, and when a dependency bump
  // moves a covered package's version — the binary must name the version it
  // carries. JSON, so no ordering against the CSS row.
  {
    file: 'src/infrastructure/assets/embedded-licenses.generated.json',
    generator: 'scripts/build/generate-embedded-licenses.ts',
    fixCommand: 'bun run build:licenses',
  },
  // The repository-root `DESIGN.md` and its `.impeccable/design.json` sidecar,
  // the records design agents (Impeccable's `detect`, `critique`, `audit`) read
  // for the operator console. Both are rendered from `src/admin/app.ts` through
  // the export's own renderers, so a value typed by hand into either reads as
  // drift. The narrative blocks of DESIGN.md are carried from the committed
  // file, so a prose edit inside one is clean. One generator, two rows: both
  // files are snapshotted before it runs, so a stale sidecar cannot be laundered
  // by the DESIGN.md row. After the design derivations, so the default layer
  // they read is settled. Not `.ts`, so no ordering against the CSS row.
  {
    file: 'DESIGN.md',
    generator: 'scripts/build/generate-design-md.ts',
    fixCommand: 'bun run build:design-md',
  },
  {
    file: '.impeccable/design.json',
    generator: 'scripts/build/generate-design-md.ts',
    fixCommand: 'bun run build:design-md',
  },
  // The generated templates: every file `generate-templates.ts` composes from
  // `scripts/build/template-sources/` (an overlay's output minus its design
  // records), then `src/templates/catalog.json`. With no overlay, that is the
  // catalogue alone. Before the design records, which read those trees.
  ...templateGeneratedAssets(),
  // Each template's committed design records, one row per file, all from one
  // generator run; the rows and the reason they are committed live there. The
  // template generator is their prerequisite, for the reason just above.
  ...templateDesignRecordAssets().map((row) => ({
    ...row,
    prerequisites: [TEMPLATES_GENERATOR],
  })),
  // The `sovrium types` payload. It is the ONLY row whose generator input is a
  // build product (`tmp/config-types.d.ts`, gitignored) rather than a committed
  // file, hence the prerequisite.
  //
  // Why this row exists at all, given `Config Types Declaration Drift` already
  // reads the same module: that check asserts the declaration's SHAPE — that it
  // is types-only, opens `declare module 'sovrium'`, clears a size floor, and
  // names `AppConfig`/`CodeContext`. Every one of those predicates holds
  // perfectly on a payload extracted from an older `src/domain/models/app/`.
  // Shape is not freshness.
  //
  // It matters because the committed copy has a live consumer that never runs
  // the generator: dev-mode `sovrium types`. (`build-binary.ts` regenerates
  // before compiling, so the shipped binary never shows a stale committed copy.)
  //
  // It is the slowest row, and its round trip is DETERMINISTIC, from a deleted
  // `tmp/` included.
  {
    file: 'src/infrastructure/assets/embedded-config-types.generated.ts',
    generator: 'scripts/build/generate-embedded-config-types.ts',
    prerequisites: ['scripts/build/build-types.ts'],
    fixCommand:
      'bun run scripts/build/build-types.ts && bun run scripts/build/generate-embedded-config-types.ts',
  },
]

const RUNTIME_ASSET: GeneratedAsset = {
  file: 'src/infrastructure/assets/embedded-runtime-assets.generated.ts',
  generator: 'scripts/build/generate-embedded-runtime-assets.ts',
  fixCommand: 'bun run build:binary',
}

type Outcome =
  | { readonly kind: 'clean'; readonly file: string }
  | { readonly kind: 'drift'; readonly file: string; readonly fixCommand: string }
  | { readonly kind: 'restore-failed'; readonly file: string; readonly snapshotPath: string }
  | { readonly kind: 'generator-error'; readonly file: string; readonly detail: string }

/**
 * Three minutes on an idle machine, stretched by the load per core (capped at
 * 3x, `scripts/lib/load-aware-budget.ts`). The slowest generator here
 * (`generate-css-assets.ts`, an oxide scan of `src/` plus one Tailwind compile
 * per template design) can run past a fixed 180 s under another worktree's
 * load, which would report a busy machine as a broken generator. A run that
 * outlives the stretched budget is wedged, not busy.
 */
const GENERATOR_TIMEOUT_MS = 180_000

/** The generator budget for this run, read once per spawn. Exported for the unit test. */
export const generatorBudget = (load: MachineLoad = readMachineLoad()): LoadAwareBudget =>
  loadAwareBudget(GENERATOR_TIMEOUT_MS, load)

/** Five minutes: `build-runtime-assets` is a full client bundle from cold. */
const BUILD_TIMEOUT_MS = 300_000

/**
 * The env every child of this gate runs with: the caller's, minus
 * `SOVRIUM_THROWAWAY_RUNTIME_MANIFEST_ROOT`.
 *
 * This gate JUDGES the committed runtime manifest, so the throwaway opt-out
 * must never reach its generator. The opt-out's realpath binding cannot see
 * the dangerous case on its own: an `export` naming THIS checkout matches the
 * root the generator builds, and the symlinked-install refusal would quietly
 * stand down. Scrubbing it here makes the gate refuse a symlinked install
 * whatever the shell exported. Exported for the unit test.
 */
export const gateChildEnv = (
  base: Readonly<Record<string, string | undefined>> = getExtendedEnv()
): Record<string, string> => withoutThrowawayOptOut(base)

/**
 * Run one generator (or prerequisite) under {@link gateChildEnv}. Exported so
 * the unit test can prove, through the real spawn, that an exported opt-out
 * does not reach the child.
 */
export const runGenerator = (
  generator: string,
  args: readonly string[] = []
): Effect.Effect<{ readonly ok: boolean; readonly output: string }, never, never> =>
  spawn(['bun', 'run', generator, ...args], {
    cwd: ROOT,
    env: gateChildEnv(),
    timeout: generatorBudget().ms,
    throwOnError: false,
  }).pipe(
    Effect.map((result) => ({
      ok: result.exitCode === 0,
      output: `${result.stdout}${result.stderr}`.trim(),
    })),
    Effect.catch((error) =>
      Effect.succeed({ ok: false, output: `${generator}: ${describeCommandFailure(error)}` })
    ),
    Effect.provide(CommandServiceLive)
  )

/** A command failure as the operator's next action, not a stack. */
const describeCommandFailure = (error: CommandError): string =>
  error._tag === 'CommandTimeoutError'
    ? `exceeded its ${error.timeoutMs} ms deadline (load-aware: the ${GENERATOR_TIMEOUT_MS / 1000} s idle budget stretched by load per core) and was terminated; re-run alone before calling it a finding`
    : error._tag === 'CommandFailedError'
      ? `exited ${error.exitCode}: ${error.stderr.trim()}`
      : `could not be started: ${String(error.cause)}`

/**
 * How a generator is run. Injected so the unit test can drive the real
 * snapshot → regenerate → compare → restore cycle with a fake generator in a
 * temporary tree, rather than trusting it by inspection.
 */
type GeneratorRunner = (
  script: string,
  args?: readonly string[]
) => Effect.Effect<{ readonly ok: boolean; readonly output: string }, never, never>

/**
 * A row, or a run of rows, sharing ONE generator invocation.
 *
 * ## Why rows are grouped, and why every registered file is snapshotted
 *
 * A generator does not write one file. `generate-embedded-docs.ts` writes the
 * manifest AND the behaviour payload; `generate-default-design.ts` writes five
 * derivations; `generate-skill-references.ts` writes one file per skill. One
 * cycle PER ROW, snapshotting only that row's file, would regenerate every
 * sibling IN PLACE and restore only its own; the sibling row would then compare
 * already-fresh bytes against themselves and report `current`.
 *
 * The cycle is therefore hermetic at the level of the whole registry: before any
 * generator runs, EVERY registered file is snapshotted; the generator runs once
 * for its group; each row in the group is compared against its own snapshot;
 * and every registered file whose bytes moved is restored. Each generator thus
 * starts from the committed tree, whichever registered files it — or an earlier
 * one — happens to write.
 */
interface AssetGroup {
  readonly generator: string
  readonly generatorArgs: readonly string[]
  readonly prerequisites: readonly string[]
  readonly assets: readonly GeneratedAsset[]
}

/** Group rows by generator + prerequisites, in order of first appearance. */
export const groupByGenerator = (assets: readonly GeneratedAsset[]): readonly AssetGroup[] =>
  assets.reduce<readonly AssetGroup[]>((groups, asset) => {
    const prerequisites = asset.prerequisites ?? []
    const generatorArgs = asset.generatorArgs ?? []
    const key = (g: AssetGroup) =>
      g.generator === asset.generator &&
      g.generatorArgs.join('\0') === generatorArgs.join('\0') &&
      g.prerequisites.join('\0') === prerequisites.join('\0')
    return groups.some(key)
      ? groups.map((g) => (key(g) ? { ...g, assets: [...g.assets, asset] } : g))
      : [...groups, { generator: asset.generator, generatorArgs, prerequisites, assets: [asset] }]
  }, [])

/**
 * Restore every snapshotted file whose bytes moved. Unchanged files are NOT
 * rewritten, so a clean run leaves every mtime alone — the runtime generator's
 * staleness guard reads mtimes. Returns one `restore-failed` outcome per file
 * that could not be written back, after dumping a recoverable snapshot.
 */
const restoreSnapshots = (
  root: string,
  snapshots: ReadonlyMap<string, Buffer>
): readonly Outcome[] =>
  [...snapshots].flatMap(([file, committed]): Outcome[] => {
    const fullPath = resolve(root, file)
    try {
      if (existsSync(fullPath) && readFileSync(fullPath).equals(committed)) return []
      writeFileSync(fullPath, committed)
      return []
    } catch {
      const snapshotPath = resolve(root, `${file}.drift-restore-backup`)
      try {
        writeFileSync(snapshotPath, committed)
      } catch {
        /* best-effort: snapshot may also fail on a read-only fs */
      }
      return [{ kind: 'restore-failed', file, snapshotPath }]
    }
  })

/**
 * Check one generator group. Snapshots every registered file, runs the group's
 * prerequisites and generator once, compares each row in the group, and ALWAYS
 * restores — the restore is the release half of an `acquireRelease`, so it runs
 * on a return, a throw AND an interrupt (a `check-drift.ts` per-step deadline,
 * or an operator's `^C` mid-regeneration).
 */
const checkGroup = (
  group: AssetGroup,
  registered: readonly string[],
  root: string,
  run: GeneratorRunner
): Effect.Effect<readonly Outcome[], never, never> =>
  Effect.gen(function* () {
    const missing: Outcome[] = group.assets
      .filter((asset) => !existsSync(resolve(root, asset.file)))
      .map((asset) => ({
        kind: 'generator-error' as const,
        file: asset.file,
        detail: `Committed generated file not found at ${asset.file}.`,
      }))
    const present = group.assets.filter((asset) => existsSync(resolve(root, asset.file)))
    if (present.length === 0) return missing

    // Travels OUT of the scope by mutation: it is produced by the release,
    // which by definition runs after the scoped body has returned.
    let restoreFailures: readonly Outcome[] = []

    const compared: readonly Outcome[] = yield* Effect.scoped(
      Effect.gen(function* () {
        // Buffers, never strings: these files hold huge literals and are
        // byte-sensitive.
        const snapshots = yield* Effect.acquireRelease(
          Effect.sync(
            () =>
              new Map(
                registered
                  .filter((file) => existsSync(resolve(root, file)))
                  .map((file) => [file, readFileSync(resolve(root, file))] as const)
              )
          ),
          (taken) =>
            Effect.sync(() => {
              restoreFailures = restoreSnapshots(root, taken)
            })
        )

        // A failed prerequisite or generator leaves every row UNVERIFIED, and
        // unverified must never read as clean.
        const unverified = (detail: string): readonly Outcome[] =>
          present.map((asset) => ({ kind: 'generator-error' as const, file: asset.file, detail }))
        for (const prerequisite of group.prerequisites) {
          const pre = yield* run(prerequisite)
          if (!pre.ok) return unverified(`Prerequisite ${prerequisite} failed:\n${pre.output}`)
        }
        const gen = yield* run(group.generator, group.generatorArgs)
        if (!gen.ok) return unverified(`Generator ${group.generator} failed:\n${gen.output}`)

        return present.map((asset): Outcome => {
          const committed = snapshots.get(asset.file)
          const fullPath = resolve(root, asset.file)
          if (committed === undefined || !existsSync(fullPath)) {
            return {
              kind: 'generator-error',
              file: asset.file,
              detail: `Generator ${group.generator} did not leave ${asset.file} in place.`,
            }
          }
          return committed.equals(readFileSync(fullPath))
            ? { kind: 'clean', file: asset.file }
            : { kind: 'drift', file: asset.file, fixCommand: asset.fixCommand }
        })
      })
    )

    // A failed restore is reported first: it is the only outcome that leaves the
    // tree in a state the caller must act on immediately.
    return restoreFailures.length > 0 ? restoreFailures : [...missing, ...compared]
  })

/**
 * Check every asset. Exported with an injectable root and runner so the unit
 * test can prove, against a temporary tree, that a stale file whose generator
 * is shared with an earlier row FAILS — the blind spot this replaced.
 *
 * SEQUENTIAL, and it has to be: each group transiently rewrites committed files,
 * so two groups running at once would each restore over the other's
 * regeneration and both could report clean.
 */
export const checkAssets = (
  assets: readonly GeneratedAsset[],
  root: string,
  run: GeneratorRunner
): Effect.Effect<readonly Outcome[], never, never> =>
  Effect.gen(function* () {
    const registered = [...new Set(assets.map((asset) => asset.file))]
    const outcomes: Outcome[] = []
    for (const group of groupByGenerator(assets)) {
      outcomes.push(...(yield* checkGroup(group, registered, root, run)))
    }
    return outcomes
  })

/** Exit code + captured streams from a full generated-assets drift run. */
interface GeneratedAssetsResult {
  /** 0 clean, 1 drift / generator-error / build-failure, 2 CRITICAL restore-failed. */
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

/**
 * Run the full generated-assets drift check. Performs the save→regenerate→restore
 * cycle via `checkAssets` (which NEVER leaves the tree dirty), and returns the
 * exit code plus the captured stdout/stderr instead of printing directly — so
 * both the standalone CLI shim AND the `check-drift.ts` orchestrator can consume
 * it. The heavy generator subprocesses and the restore safety net are unchanged.
 */
const runGeneratedAssetsCheck = (): Effect.Effect<GeneratedAssetsResult, never, never> =>
  Effect.scoped(
    Effect.gen(function* () {
      const out: string[] = []
      const err: string[] = []

      // The runtime manifest is judged against a build from SOURCE, made here into
      // a scratch directory on every run and removed afterwards; the checkout's own
      // `dist/` is never read. See "The runtime manifest is built from source on
      // every run" in the header for why a present `dist/` cannot be trusted.
      const scratchDist = yield* Effect.acquireRelease(
        Effect.sync(() => mkdtempSync(join(tmpdir(), 'sovrium-generated-assets-dist-'))),
        (dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true }))
      )
      const build = yield* spawn(
        ['bun', 'run', 'scripts/build/build-runtime-assets.ts', DIST_DIR_FLAG, scratchDist],
        { cwd: ROOT, env: gateChildEnv(), timeout: BUILD_TIMEOUT_MS, throwOnError: false }
      ).pipe(
        Effect.catch((error) =>
          Effect.succeed({ exitCode: 1, stdout: '', stderr: describeCommandFailure(error) })
        ),
        Effect.provide(CommandServiceLive)
      )
      if (build.exitCode !== 0) {
        err.push('Failed to build the runtime assets — the runtime manifest is UNVERIFIED.')
        err.push('  This is a gate failure, not a skip: we could not check, so we cannot pass.')
        err.push(`${build.stdout}${build.stderr}`.trim())
        return { code: 1, stdout: out.join('\n'), stderr: err.join('\n') }
      }
      const runtimeReason = '(runtime manifest included: built from source into a scratch dir)'

      const assets: GeneratedAsset[] = [
        ...ALWAYS_ON_ASSETS,
        { ...RUNTIME_ASSET, generatorArgs: [DIST_DIR_FLAG, scratchDist] },
      ]
      const outcomes = yield* checkAssets(assets, ROOT, runGenerator)

      // ──────────────────────────────────────────────────────────────────────────
      // Report
      // ──────────────────────────────────────────────────────────────────────────
      out.push('Generated-Assets Drift Check')
      out.push(`Checked ${assets.length} asset(s) ${runtimeReason}`)
      out.push('')

      const restoreFailures = outcomes.filter((o) => o.kind === 'restore-failed')
      const generatorErrors = outcomes.filter((o) => o.kind === 'generator-error')
      const drifts = outcomes.filter((o) => o.kind === 'drift')

      for (const o of outcomes) {
        if (o.kind === 'clean') out.push(`  ${o.file} — current`)
        if (o.kind === 'drift') out.push(`  ${o.file} — stale`)
        if (o.kind === 'generator-error') out.push(`  ${o.file} — generator error`)
        if (o.kind === 'restore-failed') out.push(`  ${o.file} — RESTORE FAILED`)
      }
      out.push('')

      // CRITICAL: a failed restore corrupted the working tree — surface loudly.
      if (restoreFailures.length > 0) {
        err.push('CRITICAL: failed to restore committed bytes after regeneration.')
        err.push('  The working tree may be dirty. Recover from the saved snapshot(s):')
        for (const f of restoreFailures) {
          if (f.kind === 'restore-failed') {
            err.push(`    cp ${f.snapshotPath} ${f.file}`)
          }
        }
        return { code: 2, stdout: out.join('\n'), stderr: err.join('\n') }
      }

      if (generatorErrors.length > 0) {
        err.push('A generator failed to run — cannot verify drift:')
        for (const e of generatorErrors) {
          if (e.kind === 'generator-error') err.push(`  - ${e.detail}`)
        }
        return { code: 1, stdout: out.join('\n'), stderr: err.join('\n') }
      }

      if (drifts.length > 0) {
        err.push('Generated assets are STALE — committed bytes differ from the generator output.')
        err.push(
          '  Most of these files are embedded in the compiled binary, so a stale commit ships an'
        )
        err.push('  out-of-date payload. Regenerate and commit:')
        for (const d of drifts) {
          if (d.kind === 'drift') err.push(`    ${d.fixCommand}   → fixes ${d.file}`)
        }
        err.push('  Then `git add` the regenerated file(s) and commit.')
        return { code: 1, stdout: out.join('\n'), stderr: err.join('\n') }
      }

      out.push('No drift detected — all committed generated assets are in sync.')
      return { code: 0, stdout: out.join('\n'), stderr: '' }
    })
  )

/**
 * Orchestrator-facing wrapper: run the check and fold it into a `DriftOutcome`.
 * On failure the `report` carries the progress stdout AND the failure/remediation
 * stderr so the aggregated `check-drift.ts` report shows the exact fix command.
 * MUTATING: transiently rewrites committed `src/` files (always restored) — the
 * orchestrator runs it strictly serially, never concurrently with a read.
 */
export const runGeneratedAssetsDrift = async (): Promise<DriftOutcome> => {
  const result = await Effect.runPromise(runGeneratedAssetsCheck())
  const report = result.code === 0 ? result.stdout : `${result.stdout}\n${result.stderr}`.trim()
  return { ok: result.code === 0, report }
}

const main = async (): Promise<number> => {
  const result = await Effect.runPromise(runGeneratedAssetsCheck())
  if (result.stdout) console.log(result.stdout)
  if (result.stderr) printStderr(result.stderr)
  return result.code
}

// Only run when executed directly (not when imported by the check-drift.ts
// orchestrator).
if (import.meta.main) {
  process.exit(await main())
}
