#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Snapshot Zero Bytes — no E2E baseline under `specs/**\/__snapshots__/` is an
 * empty file.
 *
 * ## Why this check exists
 *
 * Baselines are minted only by `.github/workflows/update-snapshots.yml` on the
 * Linux runner (`.claude/rules/e2e-snapshots.md`), which stages everything the
 * run wrote under `specs/**\/__snapshots__/` and commits it, a 0-byte file
 * left by a failed run included. Playwright does not treat an empty PNG or an
 * empty ARIA `.yml` as "missing": it reads it as the expected value, so the
 * gated assertion fails on every run (or, for an ARIA snapshot, compares
 * against nothing) until someone notices the file, not the test, is broken.
 * Nothing upstream refuses it: the regenerator commits whatever is on disk,
 * and `git` stores an empty blob like any other.
 *
 * ## The corpus
 *
 * Every file under a `__snapshots__/` directory beneath `specs/`, which is
 * where `playwright.config.ts`'s `snapshotPathTemplate`
 * (`{snapshotDir}/{testFileDir}/__snapshots__/{testFileName}-snapshots/…`)
 * puts BOTH screenshot (`.png`) and ARIA (`.aria.yml`) baselines. It is read
 * off the filesystem, not the git index (`scripts/lib/drift/walk.ts` says why
 * drift checks do not spawn `git`), so an untracked baseline a local
 * `--update-snapshots` run left behind is checked too — which is the moment
 * an empty one is cheapest to catch.
 *
 * ## Empty corpus: abstain, loudly
 *
 * The set can legitimately be EMPTY: a redesign can drop every baseline. That
 * is not a failure (a floor on a population that shrinks on success goes red
 * the day it reaches zero), so the check ABSTAINS and says so in its census
 * line. What it does floor is the walk it reads the population from: `specs/`
 * must still hold spec files, or a moved root would read as "no baselines,
 * nothing to check".
 *
 * ENFORCING, no baseline, no ignore list. Skip flag: `--skip-snapshot-zero-bytes`.
 */

import { statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import { toPosixPath } from '../lib/posix-path'
import type { DriftOutcome } from '../lib/drift-types'

/** One file on disk under `specs/`, repository-relative. */
export interface SpecTreeFile {
  readonly path: string
  readonly bytes: number
}

/** Whether a repository-relative path is an E2E baseline. Pure. */
export const isBaselinePath = (path: string): boolean =>
  path.startsWith('specs/') && path.includes('/__snapshots__/')

/** The check's whole predicate: a baseline with no bytes. Pure. */
export const isZeroByteBaseline = (file: SpecTreeFile): boolean =>
  isBaselinePath(file.path) && file.bytes === 0

export const SNAPSHOT_CANARIES: readonly Canary<SpecTreeFile>[] = [
  {
    name: 'empty screenshot baseline',
    input: {
      path: 'specs/pages/__snapshots__/hero.spec.ts-snapshots/hero-chromium-linux.png',
      bytes: 0,
    },
    expect: 'flag',
    why: 'An empty PNG under __snapshots__/ no longer reads as a finding.',
  },
  {
    name: 'empty ARIA baseline',
    input: {
      path: 'specs/admin/__snapshots__/nav.spec.ts-snapshots/sidebar-chromium-linux.aria.yml',
      bytes: 0,
    },
    expect: 'flag',
    why: 'ARIA baselines share the template; an empty .aria.yml is no longer caught.',
  },
  {
    name: 'non-empty baseline',
    input: {
      path: 'specs/pages/__snapshots__/hero.spec.ts-snapshots/hero-chromium-linux.png',
      bytes: 18_432,
    },
    expect: 'silent',
    why: 'Every baseline now reads as empty, so the check would fail a healthy set.',
  },
  {
    name: 'empty file outside __snapshots__',
    input: { path: 'specs/fixtures/empty-marker.txt', bytes: 0 },
    expect: 'silent',
    why: 'The predicate stopped scoping to baselines and would flag any empty spec-tree file.',
  },
]

export const evaluateSnapshotZeroBytes = (files: readonly SpecTreeFile[]): DriftOutcome => {
  const baselines = files.filter((f) => isBaselinePath(f.path))
  const empty = baselines.filter(isZeroByteBaseline)
  if (baselines.length === 0) {
    return {
      ok: true,
      report:
        'Snapshot Zero Bytes: ABSTAINING — no baseline under specs/**/__snapshots__/, so there ' +
        'is nothing to check (the set is empty, not verified).',
    }
  }
  if (empty.length === 0) {
    return {
      ok: true,
      report: `Snapshot Zero Bytes: ${baselines.length} baseline(s), none empty.`,
    }
  }
  return {
    ok: false,
    report: [
      `Snapshot Zero Bytes: ${empty.length} of ${baselines.length} baseline(s) are EMPTY files:`,
      '',
      ...empty.map((f) => `  ${f.path}`),
      '',
      '  An empty baseline is read as the expected value, not as "missing". Delete it',
      '  (git rm <path>) and regenerate on the Linux runner with update-snapshots.yml;',
      '  never mint a baseline on macOS (.claude/rules/e2e-snapshots.md).',
    ].join('\n'),
  }
}

export const runSnapshotZeroBytes = (): DriftOutcome => {
  runCanaries('check-snapshot-zero-bytes', SNAPSHOT_CANARIES, isZeroByteBaseline)
  const all = walkSync({ root: join(REPO_ROOT, 'specs') })
  const files: readonly SpecTreeFile[] = all.map((absolute) => ({
    path: toPosixPath(relative(REPO_ROOT, absolute)),
    bytes: statSync(absolute).size,
  }))
  assertFloor({
    check: 'check-snapshot-zero-bytes',
    name: '*.spec.ts file(s) under specs/',
    actual: files.filter((f) => f.path.endsWith('.spec.ts')).length,
    min: 100,
    why: 'The specs/ walk collapsed (the root moved), so "no baselines" would mean "read nothing".',
  })
  const outcome = evaluateSnapshotZeroBytes(files)
  const baselines = files.filter((f) => isBaselinePath(f.path)).length
  censusLine('Snapshot Zero Bytes', [
    `${files.length} file(s) under specs/ walked`,
    baselines === 0
      ? 'ABSTAINING: 0 baselines under __snapshots__/'
      : `${baselines} baseline(s) under __snapshots__/`,
    canaryCensus(SNAPSHOT_CANARIES),
    'not covered: an empty file the walk cannot see (a dot-directory)',
  ])
  return outcome
}

if (import.meta.main) {
  const outcome = runSnapshotZeroBytes()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
