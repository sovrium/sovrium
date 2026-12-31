/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Deterministic shards of the unit suite, for CI's `TypeCheck & Unit Tests` job.
 *
 *   bun run scripts/dev/unit-shards.ts --list                 # census + proof, exit 1 if broken
 *   bun run scripts/dev/unit-shards.ts --shard 1              # shard 1's files, one `./path` per line
 *   bun run scripts/dev/unit-shards.ts --list --out-dir DIR   # also writes DIR/shard-<k>.txt
 *
 * ## Why
 *
 * One `bun test:unit` process would run on the CI machine serially after
 * `bun check`, the declaration emit and the Effect diagnostics. Two shards run
 * beside the typecheck chain as separate `bun test` processes, so the job's wall
 * time is the longest of three groups instead of their sum.
 *
 * ## The file set is `bun test:unit`'s
 *
 * `bun test .test.ts .test.tsx` discovers `*.test.ts` / `*.test.tsx` under the
 * repository, skipping `node_modules` and dot directories, minus
 * `bunfig.toml`'s `pathIgnorePatterns` (`vendor/`, `*.spec.ts`).
 * {@link discoverUnitTestFiles} walks the same tree with the same exclusions.
 * To compare with Bun's own discovery, take the JUnit report of a run whose
 * name filter matches nothing: the two sets are identical.
 *
 * Each shard is passed to `bun test` as explicit `./path` arguments, which Bun
 * treats as exact files rather than substring filters, so a shard can neither
 * pick up a file twice nor match a neighbour by prefix.
 *
 * ## The partition
 *
 * - **Total and disjoint by construction, and re-proved on every `--list`**:
 *   every discovered file lands in exactly one shard, and `--list` exits 1 if the
 *   union differs from the discovered set or two shards share a file.
 * - **Stable**: a file's shard is a hash of its PATH, so adding or removing one
 *   file never moves another — a shard's history stays comparable run to run.
 * - **The PostgreSQL lane is pinned to shard 1**: every file that reads
 *   `RUN_PG_MIGRATION_TESTS` (Testcontainers against a real PostgreSQL) runs in
 *   shard 1, and the workflow sets that variable on shard 1 only. Detected by
 *   CONTENT, so a new PG-lane file follows without an edit here.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { REPO_ROOT, toRepoRelative, walkSync } from '../lib/drift/walk'

/** The variable that opts a unit file into the PostgreSQL lane. */
export const PG_LANE_MARKER = 'RUN_PG_MIGRATION_TESTS'

/** `bunfig.toml [test].pathIgnorePatterns`, as repo-relative predicates. */
const IGNORED = (rel: string): boolean =>
  rel.startsWith('vendor/') || rel.includes('/vendor/') || rel.endsWith('.spec.ts')

/** What `bun test .test.ts .test.tsx` runs, repo-relative POSIX, sorted. */
export const discoverUnitTestFiles = (root: string = REPO_ROOT): readonly string[] =>
  walkSync({
    root,
    extensions: ['.test.ts', '.test.tsx'],
    // `dist` and `coverage` are excluded by the walk kit but not by Bun; neither
    // ever holds a `*.test.ts`, and the equality proof in the header would fail
    // loudly if one did.
  })
    .map((path) => (root === REPO_ROOT ? toRepoRelative(path) : path.slice(root.length + 1)))
    .filter((rel) => !IGNORED(rel))
    .sort()

/** 32-bit FNV-1a: tiny, dependency-free, identical on every platform. */
export const fnv1a = (text: string): number => {
  let hash = 0x81_1c_9d_c5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01_00_01_93) >>> 0
  }
  return hash >>> 0
}

/** 0-based shard index for one file. */
export const shardOf = (rel: string, count: number, pgLane: boolean): number =>
  pgLane ? 0 : fnv1a(rel) % count

export interface Partition {
  readonly shards: readonly (readonly string[])[]
  readonly pgLane: readonly string[]
}

export const partition = (
  files: readonly string[],
  count: number,
  isPgLane: (rel: string) => boolean
): Partition => {
  if (!Number.isInteger(count) || count < 1)
    throw new Error(`shard count must be ≥ 1, got ${count}`)
  const shards: string[][] = Array.from({ length: count }, () => [])
  const pgLane: string[] = []
  for (const rel of files) {
    const pg = isPgLane(rel)
    if (pg) pgLane.push(rel)
    shards[shardOf(rel, count, pg)]?.push(rel)
  }
  return { shards, pgLane }
}

export interface Proof {
  readonly ok: boolean
  readonly problems: readonly string[]
}

/** The partition covers `files` exactly once each. */
export const prove = (files: readonly string[], shards: readonly (readonly string[])[]): Proof => {
  const problems: string[] = []
  const seen = new Map<string, number>()
  shards.forEach((shard, index) => {
    for (const rel of shard) {
      const previous = seen.get(rel)
      if (previous !== undefined) {
        problems.push(`${rel} is in shard ${previous + 1} AND shard ${index + 1}`)
      }
      seen.set(rel, index)
    }
  })
  const expected = new Set(files)
  for (const rel of files) if (!seen.has(rel)) problems.push(`${rel} is in no shard`)
  for (const rel of seen.keys()) if (!expected.has(rel)) problems.push(`${rel} is not a unit file`)
  if (files.length === 0) problems.push('no unit test file was discovered — the walk saw nothing')
  return { ok: problems.length === 0, problems }
}

const readsPgMarker =
  (root: string) =>
  (rel: string): boolean =>
    readFileSync(join(root, rel), 'utf8').includes(PG_LANE_MARKER)

const arg = (argv: readonly string[], flag: string): string | undefined => {
  const i = argv.indexOf(flag)
  return i >= 0 ? argv[i + 1] : undefined
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const count = Number(arg(argv, '--shards') ?? '2')
  const files = discoverUnitTestFiles()
  const { shards, pgLane } = partition(files, count, readsPgMarker(REPO_ROOT))
  const proof = prove(files, shards)
  const shardArg = arg(argv, '--shard')
  const outDir = arg(argv, '--out-dir')

  if (outDir !== undefined) {
    shards.forEach((shard, index) => {
      Bun.write(join(outDir, `shard-${index + 1}.txt`), shard.map((rel) => `./${rel}\n`).join(''))
    })
  }

  if (argv.includes('--list')) {
    console.log(`Unit shards: ${files.length} file(s) in ${count} shard(s)`)
    shards.forEach((shard, index) => {
      const pg = index === 0 ? ` (incl. ${pgLane.length} PostgreSQL-lane file(s))` : ''
      console.log(`  shard ${index + 1}: ${shard.length} file(s)${pg}`)
    })
    if (proof.ok) {
      console.log('  partition: total and disjoint')
    } else {
      process.stderr.write('  partition: BROKEN\n')
      for (const problem of proof.problems.slice(0, 20)) process.stderr.write(`    ${problem}\n`)
    }
  } else if (shardArg !== undefined) {
    const index = Number(shardArg) - 1
    const shard = shards[index]
    if (shard === undefined) {
      process.stderr.write(`--shard ${shardArg} is outside 1..${count}\n`)
      process.exit(2)
    }
    process.stdout.write(shard.map((rel) => `./${rel}\n`).join(''))
  } else if (outDir === undefined) {
    console.log('usage: unit-shards.ts --list | --shard K [--shards N] [--out-dir DIR]')
    process.exit(2)
  }

  if (!proof.ok) process.exit(1)
}
