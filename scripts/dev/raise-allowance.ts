/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run raise:allowance [--base <ref>] [--all]` — the EXACT ceiling the headroom rule
 * allows each bundle row that grew: `measured + max(previous headroom, 256 B)`, the previous
 * headroom being the old ceiling minus the size ON THE TREE BEFORE THE GROWTH
 * (`docs/architecture/quality-gates.md`, "Raising an Island Payload Budget row").
 *
 * WHY. The over message of `Island Payload Budget` and of a lazy client chunk row of
 * `Performance Budget Drift` measures one tree, so it can print only the rule's floor
 * (`measured + 256`) and the formula. The exact figure needs the size and the ceiling on the base,
 * which main's scope line does not give when the branch's base is not `main`. This command
 * measures both trees with the same builder and reads both ceilings, so the figure it prints is
 * the one to write.
 *
 * HOW. The base is the merge base of HEAD and `--base` (default `main`), checked out detached in a
 * temporary worktree with a REAL install (`bun install --frozen-lockfile`: a borrowed
 * `node_modules` moves chunk bytes, see the performance budget's header), built by ITS OWN
 * `buildRuntimeAssets` run inside it (Bun orders modules by resolved path, so this tree's builder
 * over the base's sources, two roots apart, renames and resizes chunks on an identical source), and
 * measured exactly as the two gates measure: each lazy island's mount cost
 * (`measureIslandClosures`) and each lazy client chunk's own bytes (`measureLazyClientChunks`). The
 * base's ceilings are imported from the base worktree. The worktree is removed on every exit.
 *
 * Prints one line per row over its ceiling now (every row that grew with `--all`); a row the base
 * does not have is a NEW chunk, whose first row is the creating lane's, not a raise. Read-only on
 * this tree; exit 0 whatever it prints, 2 when the base cannot be built.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Data, Effect } from 'effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  collectEagerClosure,
  collectLazyRoots,
  islandCeilingKey,
  measureIslandClosures,
} from '../drift/check-island-payload-budget'
import { CLIENT_FEATURE_CEILINGS } from '../lib/drift/client-feature-ceilings'
import { headroomRaise, ISLAND_MOUNT_CEILINGS } from '../lib/drift/island-mount-ceilings'
import { readClientRuntime } from '../lib/drift/js-chunks'
import {
  LAZY_CLIENT_CHUNK_CEILINGS,
  measureLazyClientChunks,
} from '../lib/drift/lazy-client-chunk-ceilings'
import { REPO_ROOT } from '../lib/drift/walk'
import { CommandServiceLive, git, spawn } from '../lib/effect/command-service'
import {
  buildRuntimeAssets,
  CLIENT_CHUNKS_DIR,
  CLIENT_CORE_RUNTIME_CHUNK_PREFIX,
} from '../lib/runtime-assets'

/** A build, an import or a measurement of one tree failed. */
class RaiseAllowanceError extends Data.TaggedError('RaiseAllowanceError')<{
  readonly message: string
  readonly cause: unknown
}> {}

const failedWith = (cause: unknown): RaiseAllowanceError =>
  new RaiseAllowanceError({
    message: cause instanceof Error ? cause.message : String(cause),
    cause,
  })

type Ceilings = Readonly<Record<string, readonly number[]>>

/** The two row families the headroom rule covers, and the step each rounds to. */
const STEP = { mount: 1, 'lazy-chunk': 10 } as const
type RowKind = keyof typeof STEP

/** A build or an install of a whole tree outlasts the command service's default minute. */
const LONG = { timeout: 600_000 }

/** One tree's bytes per row key, each group sorted largest first. */
export interface TreeReading {
  readonly mount: Readonly<Record<string, readonly number[]>>
  readonly 'lazy-chunk': Readonly<Record<string, readonly number[]>>
}

/** What the rule allows one member of one row. */
export interface Allowance {
  readonly kind: RowKind
  readonly key: string
  readonly measured: number
  readonly ceiling: number
  /** `undefined` for a chunk the base does not have: a first row, not a raise. */
  readonly before?: { readonly measured: number; readonly ceiling: number }
  readonly allowed: number | undefined
}

const descending = (values: readonly number[] | undefined): readonly number[] =>
  [...(values ?? [])].sort((a, b) => b - a)

/**
 * The exact allowance of every row member over its ceiling (`all`: every member that grew since
 * the base), the members of a group paired largest to largest as the gates pair them.
 */
export const exactAllowances = (
  now: TreeReading,
  nowCeilings: Readonly<Record<RowKind, Ceilings>>,
  base: TreeReading,
  baseCeilings: Readonly<Record<RowKind, Ceilings>>,
  all = false
): readonly Allowance[] =>
  (Object.keys(STEP) as RowKind[]).flatMap((kind) =>
    Object.entries(now[kind])
      .toSorted(([a], [b]) => a.localeCompare(b))
      .flatMap(([key, values]) => {
        const sizes = descending(values)
        const ceilings = descending(nowCeilings[kind][key])
        const baseSizes = descending(base[kind][key])
        const baseRow = descending(baseCeilings[kind][key])
        return sizes.flatMap((measured, index): readonly Allowance[] => {
          const ceiling = ceilings[index] ?? 0
          const beforeSize = baseSizes[index]
          const beforeCeiling = baseRow[index]
          const grew = beforeSize === undefined || measured > beforeSize
          if (!(measured > ceiling || (all && grew))) return []
          if (beforeSize === undefined || beforeCeiling === undefined) {
            return [{ kind, key, measured, ceiling, allowed: undefined }]
          }
          return [
            {
              kind,
              key,
              measured,
              ceiling,
              before: { measured: beforeSize, ceiling: beforeCeiling },
              allowed: headroomRaise(measured, beforeCeiling - beforeSize, STEP[kind]),
            },
          ]
        })
      })
  )

/** One line per allowance, the figure to write first. */
export const formatAllowance = (a: Allowance): string => {
  const row = `${a.kind === 'mount' ? 'island' : 'lazy chunk'} \`${a.key}\``
  if (a.allowed === undefined || a.before === undefined) {
    return `${row}: ${a.measured} B, NEW at the base (a first row, the creating lane's, not a raise)`
  }
  const headroom = a.before.ceiling - a.before.measured
  return (
    `${row}: write ${a.allowed} B — measured ${a.measured} B against ${a.ceiling} B; ` +
    `at the base ${a.before.measured} B against ${a.before.ceiling} B, so the previous ` +
    `headroom is ${headroom} B and the raise is ${a.measured} + max(${headroom}, 256)` +
    `${STEP[a.kind] > 1 ? `, rounded up to ${STEP[a.kind]} B` : ''}`
  )
}

const grouped = (entries: readonly (readonly [string, number])[]): Record<string, number[]> => {
  const groups: Record<string, number[]> = {}
  for (const [key, bytes] of entries) groups[key] = [...(groups[key] ?? []), bytes]
  return groups
}

/** Read both row families off a runtime build in `outDir`, as the gates do. */
const readBuild = (outDir: string): TreeReading => {
  const entry = join(outDir, 'island-chunks', 'island-entry.js')
  const islands = measureIslandClosures(collectLazyRoots(entry), collectEagerClosure(entry))
  const runtime = readClientRuntime(outDir, CLIENT_CHUNKS_DIR, CLIENT_CORE_RUNTIME_CHUNK_PREFIX)
  const lazy = measureLazyClientChunks(
    runtime.lazy,
    CLIENT_FEATURE_CEILINGS.map((row) => row.chunkPrefix)
  )
  return {
    mount: grouped(islands.map((i) => [islandCeilingKey(i.name), i.mountBytes] as const)),
    'lazy-chunk': Object.fromEntries(lazy.map((m) => [m.key, m.bytes])),
  }
}

/** Build this tree with its own builder, into a temporary directory, and read it. */
const readThisTree = async (): Promise<TreeReading> => {
  const outDir = mkdtempSync(join(tmpdir(), 'sovrium-raise-allowance-build-'))
  try {
    await buildRuntimeAssets(outDir, join(REPO_ROOT, 'src'))
    return readBuild(outDir)
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
}

/** The one-file program that builds a tree with its own builder, written into that tree. */
const BUILD_PROGRAM = [
  "import { buildRuntimeAssets } from './scripts/lib/runtime-assets'",
  'await buildRuntimeAssets(process.argv[2] ?? "", `${import.meta.dir}/src`)',
].join('\n')

/** Build the base worktree at `root` with ITS builder, run inside it, and read the build. */
const readBaseTree = (root: string) =>
  Effect.gen(function* () {
    const outDir = mkdtempSync(join(tmpdir(), 'sovrium-raise-allowance-build-'))
    const program = join(root, 'raise-allowance-build.ts')
    writeFileSync(program, BUILD_PROGRAM)
    yield* spawn(['bun', 'run', program, outDir], { cwd: root, ...LONG }).pipe(
      Effect.ensuring(Effect.sync(() => rmSync(program, { force: true })))
    )
    return yield* Effect.sync(() => readBuild(outDir)).pipe(
      Effect.ensuring(Effect.sync(() => rmSync(outDir, { recursive: true, force: true })))
    )
  })

/** The two ceiling tables of a tree, imported from its own files. */
const ceilingsAt = async (root: string): Promise<Record<RowKind, Ceilings>> => {
  const mount = (await import(join(root, 'scripts/lib/drift/island-mount-ceilings.ts'))) as {
    readonly ISLAND_MOUNT_CEILINGS: Ceilings
  }
  const lazy = (await import(join(root, 'scripts/lib/drift/lazy-client-chunk-ceilings.ts'))) as {
    readonly LAZY_CLIENT_CHUNK_CEILINGS: Ceilings
  }
  return { mount: mount.ISLAND_MOUNT_CEILINGS, 'lazy-chunk': lazy.LAZY_CLIENT_CHUNK_CEILINGS }
}

/** Check out `ref` detached in a temporary worktree, install it, run `use`, remove it. */
const withBaseTree = <A, E, R>(ref: string, use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.gen(function* () {
      const root = mkdtempSync(join(tmpdir(), 'sovrium-raise-allowance-base-'))
      yield* git(['worktree', 'add', '--detach', root, ref], { cwd: REPO_ROOT, ...LONG })
      yield* spawn(['bun', 'install', '--frozen-lockfile'], { cwd: root, ...LONG })
      return root
    }),
    use,
    (root) =>
      git(['worktree', 'remove', '--force', root], { cwd: REPO_ROOT, throwOnError: false }).pipe(
        Effect.andThen(git(['worktree', 'prune'], { cwd: REPO_ROOT, throwOnError: false })),
        Effect.andThen(Effect.sync(() => rmSync(root, { recursive: true, force: true }))),
        // effect-swallow: removing a throwaway worktree is best effort; `git worktree prune` and the OS temp sweep reclaim what is left
        Effect.ignore
      )
  )

const main = async (argv: readonly string[]): Promise<number> => {
  const at = argv.indexOf('--base')
  const ref = at === -1 ? 'main' : argv[at + 1]
  if (ref === undefined || ref.startsWith('--')) {
    printStderr('raise:allowance: --base needs a ref')
    return 2
  }
  const all = argv.includes('--all')
  const program = Effect.gen(function* () {
    const merge = yield* git(['merge-base', 'HEAD', ref], { cwd: REPO_ROOT })
    const baseSha = merge.stdout.trim()
    console.log(`raise:allowance: measuring HEAD and the base ${baseSha.slice(0, 10)} (${ref})…`)
    const now = yield* Effect.tryPromise({ try: readThisTree, catch: failedWith })
    const base = yield* withBaseTree(baseSha, (root) =>
      Effect.gen(function* () {
        const reading = yield* readBaseTree(root)
        const ceilings = yield* Effect.tryPromise({
          try: () => ceilingsAt(root),
          catch: failedWith,
        })
        return { reading, ceilings }
      })
    )
    return exactAllowances(
      now,
      { mount: ISLAND_MOUNT_CEILINGS, 'lazy-chunk': LAZY_CLIENT_CHUNK_CEILINGS },
      base.reading,
      base.ceilings,
      all
    )
  }).pipe(Effect.provide(CommandServiceLive))
  const allowances = await Effect.runPromise(program)
  if (allowances.length === 0) {
    console.log(`raise:allowance: no row ${all ? 'grew' : 'is over its ceiling'}.`)
    return 0
  }
  for (const allowance of allowances) console.log(`  ${formatAllowance(allowance)}`)
  return 0
}

if (import.meta.main) {
  main(Bun.argv.slice(2)).then(
    (code) => process.exit(code),
    (error: unknown) => {
      printStderr(
        `raise:allowance failed: ${error instanceof Error ? error.message : String(error)}`
      )
      process.exit(2)
    }
  )
}
