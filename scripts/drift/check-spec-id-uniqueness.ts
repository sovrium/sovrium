#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Spec Id Uniqueness — no spec id titles two tests under `specs/`.
 *
 * ## Why this check exists
 *
 * Parallel branches each allocate "the next spec id" off their own base, so
 * two of them can title a new test with the same id. The merge raises no
 * conflict (the two tests are in different places, often different files), and
 * from then on the id no longer names one behaviour. `bun run progress`
 * already reports a duplicate (DUPLICATE_SPEC_ID), but progress is not part of
 * the gates `bun run integrate:lanes` runs after each merge (the whole
 * `check-drift.ts`). As a drift check it fails on the merge that introduced
 * it, naming both places. The allocation step that prevents it is
 * `bun run scripts/dev/next-ids.ts`.
 *
 * ## What counts
 *
 * The id a `test(` / `test.fixme(` / `test.skip(` / `test.only(` / `test.fail(`
 * title OPENS with, as a string literal: `<FAMILY>-<NNN>` or
 * `<FAMILY>-REGRESSION[-N]` (the grammar `check-progress.ts` reads). A
 * `test.step` title that repeats an id is a reference, not a test, and is not
 * read.
 *
 * Not covered: a title built from a template substitution (`${ID}: …`), which
 * names no id the source spells out.
 *
 * ENFORCING, no baseline, no ignore list. Skip flag: `--skip-spec-id-uniqueness`.
 */

import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import { toPosixPath } from '../lib/posix-path'
import type { DriftOutcome } from '../lib/drift-types'

/** A test title opening with a spec id; the id is group 1. */
const TEST_TITLE =
  /\btest(?:\.(?:fixme|skip|only|fail))?\(\s*['"`]([A-Z]+-[A-Z0-9-]+-(?:\d{3}|REGRESSION(?:-\d+)?))\b/g

/** Titled tests and spec files, well under the real counts. */
export const MIN_TITLED_TESTS = 10_000

export interface SpecSource {
  readonly path: string
  readonly source: string
}

export interface SpecIdLocation {
  readonly path: string
  readonly line: number
}

export interface SpecIdScan {
  readonly count: number
  readonly duplicates: readonly {
    readonly id: string
    readonly locations: readonly SpecIdLocation[]
  }[]
}

/** Read every titled test id and group the ones that repeat. Pure. */
export const scanSpecIds = (files: readonly SpecSource[]): SpecIdScan => {
  const byId = new Map<string, SpecIdLocation[]>()
  let count = 0
  for (const file of files) {
    for (const match of file.source.matchAll(TEST_TITLE)) {
      const id = match[1] ?? ''
      const line = file.source.slice(0, match.index).split('\n').length
      count += 1
      byId.set(id, [...(byId.get(id) ?? []), { path: file.path, line }])
    }
  }
  const duplicates = [...byId]
    .filter(([, locations]) => locations.length > 1)
    .map(([id, locations]) => ({ id, locations }))
    .toSorted((a, b) => a.id.localeCompare(b.id))
  return { count, duplicates }
}

export const CANARIES: readonly Canary<readonly SpecSource[]>[] = [
  {
    name: 'two files title a test with one id',
    input: [
      { path: 'specs/a.spec.ts', source: "test('APP-X-001: a', async () => {})" },
      { path: 'specs/b.spec.ts', source: "test.fixme(\n  'APP-X-001: b',\n  async () => {})" },
    ],
    expect: 'flag',
    why: 'the cross-branch collision this check exists for is no longer seen',
  },
  {
    name: 'two regression tests share an id',
    input: [
      {
        path: 'specs/a.spec.ts',
        source: "test('APP-X-REGRESSION: a')\ntest('APP-X-REGRESSION: b')",
      },
    ],
    expect: 'flag',
    why: 'the REGRESSION form of the grammar is no longer read',
  },
  {
    name: 'a step repeats its test id',
    input: [
      {
        path: 'specs/a.spec.ts',
        source:
          "test('APP-X-REGRESSION: all', async () => { await test.step('APP-X-001: one', f) })\ntest('APP-X-001: one')",
      },
    ],
    expect: 'silent',
    why: 'test.step titles are read as tests, so every regression test collides with its specs',
  },
  {
    name: 'distinct ids',
    input: [{ path: 'specs/a.spec.ts', source: "test('APP-X-001: a')\ntest('APP-X-0010: b')" }],
    expect: 'silent',
    why: 'distinct ids are flagged: a prefix match, or a classifier that flags everything',
  },
]

export const evaluateSpecIdUniqueness = (scan: SpecIdScan): DriftOutcome =>
  scan.duplicates.length === 0
    ? { ok: true, report: `Spec Id Uniqueness: ${scan.count} titled test(s), every id unique.` }
    : {
        ok: false,
        report: [
          `Spec Id Uniqueness: ${scan.duplicates.length} spec id(s) title more than one test:`,
          '',
          ...scan.duplicates.flatMap(({ id, locations }) => [
            `  ${id}`,
            ...locations.map((l) => `      ${l.path}:${l.line}`),
          ]),
          '',
          '  Two branches allocated the same id. Renumber the LATER test to the id',
          '  `bun run scripts/dev/next-ids.ts <FAMILY>` prints, with its user-story',
          '  references in the same change; never delete either test.',
        ].join('\n'),
      }

export const runSpecIdUniqueness = (): DriftOutcome => {
  runCanaries(
    'check-spec-id-uniqueness',
    CANARIES,
    (input) => scanSpecIds(input).duplicates.length > 0
  )
  const files: readonly SpecSource[] = walkSync({ root: join(REPO_ROOT, 'specs') })
    .filter((absolute) => absolute.endsWith('.spec.ts'))
    .map((absolute) => ({
      path: toPosixPath(relative(REPO_ROOT, absolute)),
      source: readFileSync(absolute, 'utf8'),
    }))
  const scan = scanSpecIds(files)
  assertFloor({
    check: 'check-spec-id-uniqueness',
    name: 'titled test(s) under specs/',
    actual: scan.count,
    min: MIN_TITLED_TESTS,
    why: 'The title pattern stopped matching, so "no duplicates" would mean "read nothing".',
  })
  censusLine('Spec Id Uniqueness', [
    `${files.length} spec file(s), ${scan.count} titled test(s)`,
    `${scan.duplicates.length} id(s) titling more than one`,
    canaryCensus(CANARIES),
    'not covered: a title built from a template substitution',
  ])
  return evaluateSpecIdUniqueness(scan)
}

if (import.meta.main) {
  const outcome = runSpecIdUniqueness()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
