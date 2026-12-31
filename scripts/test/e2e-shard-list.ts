/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The CI E2E shards' file lists: every spec file, dealt out in turn.
 *
 * WHY THIS EXISTS
 * ---------------
 * Playwright's `--shard=n/m` cuts the suite into CONTIGUOUS ranges of the
 * sorted file list. With two shards that put every directory from `access…`
 * to the start of `pages/` in shard 1 (`admin`, `ai`, `automations`, `cli`,
 * `infrastructure`, `migrations`: the specs that spawn servers, render PDFs
 * and boot Postgres) and left shard 2 with `pages`, `tables` and `templates`.
 * Same test count, not the same machine: on cut 0.48.0 shard 1
 * filled its runner service's 28 GB memory cap and swapped for 53 minutes
 * while shard 2 never passed 14 GB.
 *
 * Dealing the sorted files out one at a time (file `i` goes to shard
 * `i mod m`) splits EVERY directory between the shards, so each carries about
 * half of every kind of spec. The workflow hands the list to
 * `playwright test --test-list <file>` instead of `--shard`.
 *
 * The partition is total and disjoint by construction, and the unit test
 * asserts both: a file in no list would silently never run, because
 * `--test-list` drops what it does not name.
 *
 * Usage (from the repository root):
 *   bun run scripts/test/e2e-shard-list.ts --shard 1/2 --out <file>
 * Writes the shard's file paths, relative to `specs/` (Playwright's testDir,
 * which is what `--test-list` resolves against), one per line, and prints a
 * per-directory census of the shard to stdout. Exit 2 on a bad argument, 1 on
 * an empty list.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Playwright's testDir, relative to the repository root. */
export const SPECS_DIR = 'specs'

/**
 * Every spec file Playwright's `chromium` project collects, relative to
 * `specs/`, sorted by code point: `testMatch: '**\/*.spec.ts'` minus the
 * project's `testIgnore` (`specs/perf/`).
 */
export const listSpecFiles = (root: string): readonly string[] =>
  Array.from(new Bun.Glob('**/*.spec.ts').scanSync({ cwd: join(root, SPECS_DIR) }))
    .map((file) => file.split('\\').join('/'))
    .filter((file) => !file.startsWith('perf/') && !file.includes('/node_modules/'))
    .toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))

/** The files of shard `index` (1-based) of `total`: every `total`-th file, from `index - 1`. */
export const shardFiles = (
  files: readonly string[],
  index: number,
  total: number
): readonly string[] => files.filter((_, i) => i % total === index - 1)

/** `n/m` → `{ index, total }`, or `undefined` when it is not a valid shard. */
export const parseShard = (
  value: string | undefined
): { readonly index: number; readonly total: number } | undefined => {
  const match = /^(\d+)\/(\d+)$/.exec(value ?? '')
  if (match === null) return undefined
  const index = Number(match[1])
  const total = Number(match[2])
  return index >= 1 && index <= total ? { index, total } : undefined
}

/** `{ top-level directory → file count }` of a list, for the census line. */
export const censusByDirectory = (files: readonly string[]): ReadonlyMap<string, number> =>
  files.reduce((counts, file) => {
    const dir = file.includes('/') ? file.slice(0, file.indexOf('/')) : '.'
    return new Map(counts).set(dir, (counts.get(dir) ?? 0) + 1)
  }, new Map<string, number>())

const valueOf = (argv: readonly string[], flag: string): string | undefined => {
  const at = argv.indexOf(flag)
  return at >= 0 ? argv[at + 1] : undefined
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const shard = parseShard(valueOf(argv, '--shard'))
  const out = valueOf(argv, '--out')
  if (shard === undefined || out === undefined) {
    process.stderr.write('usage: bun run scripts/test/e2e-shard-list.ts --shard n/m --out <file>\n')
    process.exit(2)
  }
  const all = listSpecFiles(process.cwd())
  const mine = shardFiles(all, shard.index, shard.total)
  if (mine.length === 0) {
    process.stderr.write(
      `shard ${shard.index}/${shard.total}: no spec file (of ${all.length}), refusing an empty list\n`
    )
    process.exit(1)
  }
  writeFileSync(out, `${mine.join('\n')}\n`)
  const census = Array.from(censusByDirectory(mine))
    .map(([dir, n]) => `${dir} ${n}`)
    .join(', ')
  console.log(
    `shard ${shard.index}/${shard.total}: ${mine.length} of ${all.length} spec files in ${out} (${census})`
  )
}
