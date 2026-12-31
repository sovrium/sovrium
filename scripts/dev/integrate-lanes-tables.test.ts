/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The generated-columns resolution of `integrate:lanes`, pure and against real
 * conflicted merges: the counter case, the re-padding case, and the refusal.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import { CommandServiceLive } from '../lib/effect/command-service'
import { formatText } from '../lib/format'
import {
  fillGenerated,
  generatedColumnsOf,
  mergeGeneratedColumns,
  normaliseGenerated,
  type GeneratedColumnsFile,
} from './integrate-lanes-tables'

/**
 * Most tests here run up to 20 `git` and formatter commands.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(60_000)

const FILE = 'docs/user-stories/FEATURES.md'
const spec = generatedColumnsOf(FILE) as GeneratedColumnsFile

const row = (feature: string, description: string, priority: string, progress: string): string =>
  `| ${feature} | ${description} | 0 | ${priority} | Covered (US-${feature.toUpperCase()}) | ${progress} |`

/** A FEATURES-shaped document, padded by the real formatter as `bun run progress` leaves it. */
const doc = (intro: string, rows: readonly string[]): string =>
  formatText(
    [
      '# Features',
      '',
      intro,
      '',
      '#### 1. Domain',
      '',
      '| Feature | Description | Phase | Priority | Status | Progress |',
      '| --- | --- | --- | --- | --- | --- |',
      ...rows,
      '',
    ].join('\n'),
    FILE
  )

describe('normaliseGenerated', () => {
  test('masks the generated cells and drops the padding, nothing else', () => {
    const padded = doc('Intro.', [row('alpha', 'Does a thing', '3', '5/7')])
    const normal = normaliseGenerated(padded, spec)
    expect(normal).not.toContain('5/7')
    expect(normal).toContain('| alpha | Does a thing | 0 |')
    expect(normal).toContain('| --- | --- |')
    expect(normal).toContain('Intro.')
    // A re-padded copy normalises to the same text.
    const wider = doc('Intro.', [
      row('alpha', 'Does a thing', '3', '5/7'),
      row('b', 'x'.repeat(90), '1', '1/1'),
    ])
    expect(normaliseGenerated(wider, spec).split('\n').slice(0, 9)).toEqual(
      normal.split('\n').slice(0, 9)
    )
  })

  test('keeps an escaped pipe inside its cell', () => {
    const line = row('alpha', 'a \\| b', '3', '5/7')
    expect(normaliseGenerated(line, spec)).toContain('| a \\| b |')
  })
})

describe('fillGenerated', () => {
  test('takes the side that moved, as git takes a one-sided change', () => {
    const base = row('alpha', 'A', '3', '5/7')
    const ours = row('alpha', 'A', '3', '6/7')
    const theirs = row('alpha', 'A', '4', '5/7')
    const merged = normaliseGenerated(base, spec)
    expect(fillGenerated(merged, [base, ours, theirs], spec)).toBe(
      '| alpha | A | 0 | 4 | Covered (US-ALPHA) | 6/7 |'
    )
  })

  test('a row only one side has keeps its values; no version at all takes the fallback', () => {
    const fresh = row('beta', 'B', '9', '0/2')
    const merged = normaliseGenerated(fresh, spec)
    expect(fillGenerated(merged, ['', '', fresh], spec)).toContain('| 9 |')
    expect(fillGenerated(merged, ['', '', ''], spec)).toBe(
      '| beta | B | 0 | - | Covered (US-BETA) | - |'
    )
  })
})

// ─── Real conflicted merges ──────────────────────────────────────────────────

const roots: string[] = []
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

// `exitCode` is `null` when a signal ended git (typed so since @types/bun 1.5.0).
const git = (args: readonly string[], cwd: string): { code: number | null; out: string } => {
  const result = Bun.spawnSync(
    ['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
    { cwd, stdout: 'pipe', stderr: 'pipe' }
  )
  return { code: result.exitCode, out: result.stdout.toString() }
}

const commit = (repo: string, text: string, message: string): void => {
  mkdirSync(dirname(join(repo, FILE)), { recursive: true })
  writeFileSync(join(repo, FILE), text)
  git(['add', '--', FILE], repo)
  git(['commit', '--quiet', '-m', message], repo)
}

/** A repository whose `git merge lane` CONFLICTS on FEATURES.md, left mid-merge. */
const conflicted = (base: string, ours: string, theirs: string): string => {
  const repo = mkdtempSync(join(tmpdir(), 'sovrium-integrate-tables-test-'))
  roots.push(repo)
  git(['init', '--quiet', '-b', 'main'], repo)
  commit(repo, base, 'base')
  git(['checkout', '--quiet', '-b', 'lane'], repo)
  commit(repo, theirs, 'theirs')
  git(['checkout', '--quiet', 'main'], repo)
  commit(repo, ours, 'ours')
  expect(git(['merge', '--no-edit', 'lane'], repo).code).not.toBe(0)
  expect(git(['diff', '--name-only', '--diff-filter=U'], repo).out.trim()).toBe(FILE)
  return repo
}

const resolve = (repo: string) =>
  Effect.runPromise(
    mergeGeneratedColumns(repo, FILE, [':1:', ':2:', ':3:']).pipe(
      Effect.provide(CommandServiceLive)
    )
  )

const ROWS = [
  row('alpha', 'Does a thing', '3', '5/7'),
  row('beta', 'Does another thing', '7', '2/2'),
  row('gamma', 'Does a third thing', '9', '1/4'),
]

describe('mergeGeneratedColumns on a real conflict', () => {
  test("the counter case: both sides moved one row's counter and wrote different prose", async () => {
    const base = doc('Intro.', ROWS)
    const ours = doc('Intro, ours.', [
      row('alpha', 'Does a thing', '3', '6/7'),
      ROWS[1] ?? '',
      ROWS[2] ?? '',
    ])
    const theirs = doc('Intro.', [
      row('alpha', 'Does a thing', '3', '5/8'),
      ROWS[1] ?? '',
      row('gamma', 'Does a third thing, better', '9', '1/4'),
    ])
    const outcome = await resolve(conflicted(base, ours, theirs))
    expect(outcome.kind).toBe('resolved')
    const text = outcome.kind === 'resolved' ? outcome.text : ''
    expect(text).toContain('Intro, ours.')
    expect(text).toContain('Does a third thing, better')
    // Provisional until the regenerator runs: one side's value, never a blend of markers.
    expect(text).not.toContain('<<<<<<<')
    expect(text).toMatch(
      /\| alpha +\| Does a thing +\| 0 +\| 3 +\| Covered \(US-ALPHA\) +\| (6\/7|5\/8) +\|/
    )
    // Formatted as the formatter wants it.
    expect(formatText(text, FILE)).toBe(text)
  })

  test('the renumbering case: a new wide row re-padded every row while the other side renumbered priorities', async () => {
    const base = doc('Intro.', ROWS)
    const ours = doc('Intro.', [
      row('alpha', 'Does a thing', '4', '5/7'),
      row('beta', 'Does another thing', '8', '2/2'),
      row('gamma', 'Does a third thing', '10', '1/4'),
    ])
    const wide = row(
      'delta',
      `A much longer description ${'that widens the column '.repeat(4)}`,
      '1',
      '0/3'
    )
    const theirs = doc('Intro.', [...ROWS, wide])
    const outcome = await resolve(conflicted(base, ours, theirs))
    expect(outcome.kind).toBe('resolved')
    const text = outcome.kind === 'resolved' ? outcome.text : ''
    expect(text).toContain('Covered (US-DELTA)')
    expect(text).toMatch(/\| gamma +\| Does a third thing +\| 0 +\| 10 +\|/)
  })

  test('the refusal: one description edited differently on both sides stops the merge', async () => {
    const base = doc('Intro.', ROWS)
    const ours = doc('Intro.', [
      row('alpha', 'Does a thing, says ours', '3', '5/7'),
      ROWS[1] ?? '',
      ROWS[2] ?? '',
    ])
    const theirs = doc('Intro.', [
      row('alpha', 'Does a thing, says theirs', '3', '6/7'),
      ROWS[1] ?? '',
      ROWS[2] ?? '',
    ])
    const outcome = await resolve(conflicted(base, ours, theirs))
    expect(outcome).toEqual({
      kind: 'refused',
      reason: '1 hand-written hunk(s) changed on both sides',
    })
  })
})
