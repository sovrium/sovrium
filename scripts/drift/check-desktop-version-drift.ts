#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Desktop Version Drift Check
 *
 * Binds every version the desktop shell DECLARES to the root `package.json`, so
 * an installer and the engine binary it supervises can never disagree about
 * what version they are.
 *
 * ## Why this check exists
 *
 * ADR-036 D1 ships Sovrium as a Tauri shell supervising the existing binary as
 * a sidecar, and D8's consequences name the cost in as many words: "Two runtimes
 * to keep in step. A shell and a sidecar can disagree about their own version,
 * so the shell checks parity at launch." That launch-time check is the last line
 * of defence and it fires on the USER's machine. This gate is the first line,
 * and it fires on the commit.
 *
 * Four declarations, and the release bump has to move all of them:
 *
 *   1. `package.json`                      the root version — the SOURCE.
 *   2. `desktop/package.json`              what the frontend build and, through
 *      the indirection below, the installer report.
 *   3. `desktop/src-tauri/Cargo.toml`      the Rust crate's own version.
 *   4. `desktop/src-tauri/Cargo.lock`      the same crate, pinned — a `cargo
 *      build --locked` FAILS when this disagrees with `Cargo.toml`, so a
 *      half-bump is a broken CI build rather than a wrong number.
 *
 * And one that is checked WITHOUT being compared:
 *
 *   5. `desktop/src-tauri/tauri.conf.json` must hold `"version": "../package.json"`
 *      exactly. Tauri 2 resolves that path and takes the version from it, which
 *      is why there is no fifth number to sync. Replacing it with a literal
 *      compiles, bundles, and then silently stops tracking the release — so the
 *      literal is what this gate refuses.
 *
 * ## The ABSENT branch, and why it is not a permanent hole
 *
 * The release plumbing lands BEFORE the scaffold (the two are separate commits
 * because `desktop/` is a product path and `scripts/` is not, and CLAUDE.md
 * forbids mixing them). So this check has to be able to run against a tree with
 * no `desktop/` in it.
 *
 * It does that ONCE and narrowly: when NONE of the four desktop manifests
 * exists, the check passes with a report naming the absence. The moment ANY of
 * them appears, every one of them must resolve — a partial scaffold is a hard
 * failure, which is exactly the middle state where a laxer check would go
 * quiet. There is no flag, no baseline and nothing to remember to turn on: the
 * trigger is the tree itself.
 *
 * Failure discipline, inherited from `check-bun-version-drift.ts`: a source that
 * yields NO version is a FAILURE, never a pass. Every extractor returns an
 * explicit `{ ok: false, reason }`, and an unresolved declaration is reported
 * first and alone — a check that could not read a file has no basis to claim the
 * others agree.
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-desktop-version-drift.ts` (standalone)
 *   - `bun run scripts/quality/check-drift.ts` (registry; also how CI runs it)
 *   - `bun run quality` (via the Global Drift Check gate)
 *
 * Skip flag: `--skip-desktop-version-drift`
 * Exit code: 0 when the scaffold is absent or every declaration agrees, 1 otherwise.
 */

import { resolve } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  DESKTOP_VERSION_FILES,
  desktopScaffoldPresence,
  isNumericDeclaration,
  readDesktopVersions,
  ROOT_PACKAGE_JSON,
  TAURI_VERSION_INDIRECTION,
  type Reading,
} from '../lib/desktop-version'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { censusLine } from '../lib/drift/floors'
import type { DriftOutcome } from '../lib/drift-types'

const ROOT = resolve(import.meta.dir, '..', '..')

export const FIX_HINT = [
  '  Every desktop declaration must name the ROOT package.json version. To resync:',
  '    bun run scripts/release/sync-desktop-version.ts',
  '',
  '  That script is what both release paths run — `scripts/release/release.ts` for a',
  '  manual release and `scripts/release/cut-release.ts` for a',
  '  CI one, through `release-files.ts` — so a drift here means the sync was skipped, not that the numbers need',
  '  hand-editing.',
  '',
  `  \`${TAURI_VERSION_INDIRECTION}\` in tauri.conf.json is NOT a number to bump: it is the`,
  '  indirection that makes the installer version follow desktop/package.json. Keep it.',
].join('\n')

/**
 * Canary inputs: a set of readings, and whether the evaluator must report them.
 *
 * These exercise {@link evaluateDesktopVersionDrift} itself, not a copy of it —
 * the probe calls the real function and asks only whether its verdict was
 * `ok: false`.
 */
export const CANARIES: readonly Canary<readonly Reading[]>[] = [
  {
    name: 'all agree',
    expect: 'silent',
    why: 'a tree where every declaration names one version must pass, or the gate reports drift that does not exist and stops being read.',
    input: [
      { source: 'package.json', extraction: { ok: true, version: '1.2.3' } },
      { source: 'desktop/package.json', extraction: { ok: true, version: '1.2.3' } },
      { source: 'desktop/src-tauri/Cargo.toml', extraction: { ok: true, version: '1.2.3' } },
      { source: 'desktop/src-tauri/Cargo.lock', extraction: { ok: true, version: '1.2.3' } },
      {
        source: 'desktop/src-tauri/tauri.conf.json',
        extraction: { ok: true, version: TAURI_VERSION_INDIRECTION },
      },
    ],
  },
  {
    name: 'Cargo.lock left behind',
    expect: 'flag',
    why: 'the lockfile is the declaration a bump forgets most easily, and `cargo build --locked` fails on it in CI rather than locally — if this stops being reported the gate has lost the case it exists for.',
    input: [
      { source: 'package.json', extraction: { ok: true, version: '1.2.3' } },
      { source: 'desktop/package.json', extraction: { ok: true, version: '1.2.3' } },
      { source: 'desktop/src-tauri/Cargo.toml', extraction: { ok: true, version: '1.2.3' } },
      { source: 'desktop/src-tauri/Cargo.lock', extraction: { ok: true, version: '1.2.2' } },
      {
        source: 'desktop/src-tauri/tauri.conf.json',
        extraction: { ok: true, version: TAURI_VERSION_INDIRECTION },
      },
    ],
  },
  {
    name: 'an unreadable declaration',
    expect: 'flag',
    why: 'a file that yields no version must fail rather than be dropped from the comparison — a check that silently shrinks its own corpus is the exact false green this repo has been bitten by.',
    input: [
      { source: 'package.json', extraction: { ok: true, version: '1.2.3' } },
      { source: 'desktop/package.json', extraction: { ok: true, version: '1.2.3' } },
      { source: 'desktop/src-tauri/Cargo.toml', extraction: { ok: true, version: '1.2.3' } },
      {
        source: 'desktop/src-tauri/Cargo.lock',
        extraction: { ok: false, reason: 'anchor moved' },
      },
      {
        source: 'desktop/src-tauri/tauri.conf.json',
        extraction: { ok: true, version: TAURI_VERSION_INDIRECTION },
      },
    ],
  },
  {
    name: 'ZERO readings',
    expect: 'flag',
    why: 'an empty reading set means the collector returned nothing; reporting that as a pass is a gate checking nothing while printing success.',
    input: [],
  },
]

/**
 * Compare a set of readings.
 *
 * Unresolved sources are reported FIRST and alone. Only then are the numeric
 * declarations compared; the tauri.conf indirection carries no number and has
 * already been validated by its extractor.
 */
export const evaluateDesktopVersionDrift = (readings: readonly Reading[]): DriftOutcome => {
  if (readings.length === 0) {
    return {
      ok: false,
      report:
        'Desktop version drift check ran with ZERO declarations — the check is doing nothing.',
    }
  }

  const unresolved = readings.filter((r) => !r.extraction.ok)
  if (unresolved.length > 0) {
    return {
      ok: false,
      report: [
        'Desktop version drift: a declaration could not be read.',
        '  A source that yields no version is a FAILURE, not a pass — the check',
        '  cannot vouch for versions it never saw.',
        '',
        ...unresolved.map(
          (r) => `  [unreadable] ${r.source}: ${(r.extraction as { reason: string }).reason}`
        ),
        '',
        FIX_HINT,
      ].join('\n'),
    }
  }

  const numeric = readings
    .filter((r) => isNumericDeclaration(r.source))
    .map((r) => ({ source: r.source, version: (r.extraction as { version: string }).version }))
  const distinct = [...new Set(numeric.map((r) => r.version))].sort()

  if (distinct.length === 1) {
    return {
      ok: true,
      report:
        `Desktop version drift check passed: ${numeric.length} declarations agree on ` +
        `${distinct[0]}, and tauri.conf.json keeps the "${TAURI_VERSION_INDIRECTION}" indirection`,
    }
  }

  return {
    ok: false,
    report: [
      `Desktop version drift: ${distinct.length} different versions declared (${distinct.join(', ')}).`,
      `  The root ${ROOT_PACKAGE_JSON} is the source; every other line must match it.`,
      '',
      ...numeric.map((r) => `  ${r.version.padEnd(12)} ${r.source}`),
      '',
      FIX_HINT,
    ].join('\n'),
  }
}

/**
 * Run the check against a real tree.
 *
 * The absent-scaffold branch is deliberately narrow — see the header. It fires
 * only when NOT ONE of the four manifests exists.
 */
export const runDesktopVersionDrift = (root: string = ROOT): DriftOutcome => {
  runCanaries('check-desktop-version-drift', CANARIES, (readings) => {
    const outcome = evaluateDesktopVersionDrift(readings)
    return !outcome.ok
  })

  const { present, missing } = desktopScaffoldPresence(root)

  censusLine('Desktop Version Drift', [
    `${DESKTOP_VERSION_FILES.length} desktop manifest(s) in scope, ${present.length} present`,
    canaryCensus(CANARIES),
    'not covered: the sidecar binary version (the shell checks that parity at launch, ADR-036 D8)',
  ])

  if (present.length === 0) {
    return {
      ok: true,
      report:
        'Desktop version drift: no desktop scaffold in this tree — none of ' +
        `${DESKTOP_VERSION_FILES.join(', ')} exists, so there is nothing to bind yet. ` +
        'This branch fires only when ALL FOUR are absent; one of them appearing makes ' +
        'every one of them required.',
    }
  }

  if (missing.length > 0) {
    return {
      ok: false,
      report: [
        `Desktop version drift: the scaffold is HALF-LANDED — ${present.length} of ` +
          `${DESKTOP_VERSION_FILES.length} manifests exist.`,
        '  A partial desktop tree is the state in which a version gate goes quiet, so it is',
        '  refused outright rather than checked partially.',
        '',
        ...missing.map((file) => `  [missing] ${file}`),
      ].join('\n'),
    }
  }

  return evaluateDesktopVersionDrift(readDesktopVersions(root))
}

const main = (): number => {
  const outcome = runDesktopVersionDrift()
  if (outcome.ok) {
    console.log(outcome.report)
    return 0
  }
  printStderr(outcome.report)
  return 1
}

if (import.meta.main) {
  process.exit(main())
}
