/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Runner-local caches for ESLint and `tsc`, keyed by a CONFIG HASH.
 *
 *   bun run scripts/dev/ci-tool-cache.ts restore --tool eslint|tsc
 *   bun run scripts/dev/ci-tool-cache.ts save    --tool eslint|tsc
 *   bun run scripts/dev/ci-tool-cache.ts prune   [--days 14]
 *   bun run scripts/dev/ci-tool-cache.ts key
 *
 * ## Beside `actions/cache`
 *
 * `.github/workflows/ci.yml` moves the directory between machines with
 * `actions/cache`; this script decides what is in it and under which key:
 * `$XDG_CACHE_HOME/sovrium-ci/<tool>/<config-hash>/`. A miss is a cold run,
 * never a red one.
 *
 * ## The key is the CONFIG, never the run
 *
 * The directory name is a sha256 over every file that changes what a tool
 * concludes about an unchanged source file: `eslint.config.ts`, `eslint/**`,
 * `.prettierrc.json`, every root `tsconfig*.json`, `bun.lock`, the
 * `packageManager` field of `package.json`, and {@link CACHE_FORMAT}. Within a
 * key, each tool's own cache decides per FILE by content hash (ESLint runs
 * `--cache-strategy content`; `tsc` compares source versions), so
 * a key never needs a time window: it is pruned when unused for 14 days. A
 * second runner with the same layout computes the same keys, so nothing is tied
 * to one host or one run id.
 *
 * ## Who writes
 *
 * Only a `push` to `main` writes back ({@link policyFor}), and only after the
 * tool passed: the workflow calls `save` from a step guarded on success. The
 * only push to `main` that reaches the tools is a `release:` one (the
 * workflow's `release-gate` job). A dispatch, and any other event, READS:
 * `restore` copies the entry into the workspace and the tool works on that
 * copy, so a run on a branch with a broken rule can never poison what `main`
 * reads next. The write is atomic: the entry is assembled in a sibling
 * temporary directory and moved into place with `rename`, so a concurrent
 * reader sees the old entry, the new one, or none — never half of one — and
 * two writers racing simply leave one equally valid entry.
 *
 * ## The release push is the backstop
 *
 * ESLint's per-file cache cannot see a cross-file TYPE change: file A's typed
 * lint result depends on file B's types, and only A's own bytes are hashed. A
 * warm cache on CI is accepted on the condition that one run lints cold, which
 * every `release:` push does:
 * on a push to `main` neither ESLint nor `tsc` restores, so both start from
 * nothing, check every file, and the result is saved for the next manual run
 * to read warm. The release that ships is therefore always linted cold.
 *
 * ## Why not the formatter
 *
 * The Format gate is `bun fmt` (ADR-049), which keeps no cache at all and checks
 * the whole tree in about a second. `.prettierrc.json` stays in the key below
 * because it is still the formatter's config, and ESLint's cache must not
 * outlive a change to it.
 *
 * ## The workspace path is rewritten
 *
 * ESLint keys its cache by ABSOLUTE file path, and the host
 * executor gives every job a fresh random workspace directory. A cache restored
 * verbatim would therefore never hit. `save` replaces the workspace path with
 * {@link WORKSPACE_TOKEN} and `restore` puts the current one back.
 *
 * That covers the file KEYS, not a hash: ESLint also stores, per file, a hash
 * of that file's whole computed config (`hashOfConfig`), and any absolute path
 * inside the config changes it unrecoverably. `parserOptions.tsconfigRootDir`
 * is one, so it is not set (eslint/functional.config.ts says why). An absolute
 * path in the ESLint config makes most entries miss silently — the restore
 * still reports a HIT, and only the lint time shows it.
 *
 * ## Fail open
 *
 * A cache can only make a gate faster, never decide it. Every failure here is
 * printed and exits 0: a restore that fails leaves the tool running cold, a
 * save that fails costs the next run its warm start, nothing more.
 */

import { createHash, randomBytes } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { listDirSync, listSubdirsSync, walkSync } from '../lib/drift/walk'

/** Bumped when the entry layout or the rewrite rule changes: old entries stop matching. */
export const CACHE_FORMAT = '1'

/** Stands in for the workspace path inside a saved entry. */
export const WORKSPACE_TOKEN = '@@SOVRIUM_CI_WORKSPACE@@'

/** Name of the manifest written into every entry. */
export const MANIFEST = '.sovrium-ci-cache.json'

export type Tool = 'eslint' | 'tsc'

export const TOOLS: readonly Tool[] = ['eslint', 'tsc']

/**
 * What each tool caches, workspace-relative. Each path is what the tool's own
 * invocation already names: `--cache-location .eslintcache` in package.json,
 * and the `tsBuildInfoFile` of the three `tsconfig*.json` that set one.
 */
export const TARGETS: Readonly<Record<Tool, readonly string[]>> = {
  eslint: ['.eslintcache'],
  tsc: ['node_modules/.cache/tsc'],
}

export interface Policy {
  readonly restore: boolean
  readonly save: boolean
  readonly reason: string
}

/**
 * The write policy, as one pure function so the workflow never encodes it.
 * `||`-style comparisons on purpose: an unset variable reaches us as ''.
 */
export const policyFor = (tool: Tool, event: string, ref: string): Policy => {
  if (event === 'push' && ref === 'refs/heads/main') {
    return {
      restore: false,
      save: true,
      reason: `a release push to main runs ${tool} cold (the cross-file backstop) and writes back`,
    }
  }
  return {
    restore: true,
    save: false,
    reason: `${event || 'this event'} reads a copy and never writes back`,
  }
}

/**
 * The files whose bytes form the key, repo-relative and sorted. A missing
 * optional file is simply absent from the list, which changes the key — the
 * correct outcome when a config file appears or disappears.
 */
export const keyInputs = (root: string): readonly string[] => {
  const rootFiles = listDirSync({
    root,
    filter: (path) => /^tsconfig.*\.json$/.test(relative(root, path)),
  }).map((path) => relative(root, path))
  const named = ['eslint.config.ts', '.prettierrc.json', 'bun.lock'].filter((file) =>
    existsSync(join(root, file))
  )
  const eslintDir = join(root, 'eslint')
  const eslintFiles = existsSync(eslintDir)
    ? walkSync({ root: eslintDir }).map((path) => relative(root, path))
    : []
  return [...new Set([...rootFiles, ...named, ...eslintFiles])].sort()
}

/** `package.json`'s `packageManager`, or '' when unreadable. */
const packageManager = (root: string): string => {
  try {
    const parsed = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      readonly packageManager?: unknown
    }
    return typeof parsed.packageManager === 'string' ? parsed.packageManager : ''
  } catch {
    return ''
  }
}

/** The config hash: one key for both tools, so they invalidate together. */
export const configHash = (root: string): string => {
  const hash = createHash('sha256')
  hash.update(`format:${CACHE_FORMAT}\0packageManager:${packageManager(root)}\0`)
  for (const file of keyInputs(root)) {
    hash.update(`${file}\0`)
    hash.update(readFileSync(join(root, file)))
    hash.update('\0')
  }
  return hash.digest('hex').slice(0, 32)
}

/** `$XDG_CACHE_HOME/sovrium-ci` (`SOVRIUM_CI_CACHE_ROOT` overrides it). */
export const cacheRoot = (
  env: Readonly<Record<string, string | undefined>> = process.env
): string =>
  env.SOVRIUM_CI_CACHE_ROOT ||
  join(env.XDG_CACHE_HOME || join(env.HOME || '/nonexistent', '.cache'), 'sovrium-ci')

/** Every regular file under a target (the target itself when it is a file). */
const filesOf = (path: string): readonly string[] => {
  if (!existsSync(path)) return []
  return statSync(path).isDirectory() ? walkSync({ root: path }) : [path]
}

/** Copy one file, replacing every `from` with `to` in its text. */
const copyRewriting = (source: string, target: string, from: string, to: string): void => {
  mkdirSync(dirname(target), { recursive: true })
  const text = readFileSync(source, 'utf8')
  if (text.includes(from)) {
    writeFileSync(target, text.split(from).join(to))
  } else {
    copyFileSync(source, target)
  }
}

export interface CacheContext {
  /** The workspace (the checkout root). */
  readonly workspace: string
  /** The cache root, `<root>/<tool>/<hash>/` holds an entry. */
  readonly root: string
  readonly event: string
  readonly ref: string
  readonly log: (line: string) => void
  readonly now?: () => number
}

export const entryDir = (ctx: CacheContext, tool: Tool, hash: string): string =>
  join(ctx.root, tool, hash)

export type RestoreOutcome = 'skipped' | 'miss' | 'hit' | 'failed'

/**
 * Copy the entry for this config into the workspace, putting the workspace path
 * back. The tool then reads and writes the WORKSPACE copy, never the entry.
 */
export const restore = (ctx: CacheContext, tool: Tool): RestoreOutcome => {
  const policy = policyFor(tool, ctx.event, ctx.ref)
  if (!policy.restore) {
    ctx.log(`ci-tool-cache: ${tool} restore skipped — ${policy.reason}.`)
    return 'skipped'
  }
  const hash = configHash(ctx.workspace)
  const entry = entryDir(ctx, tool, hash)
  if (!existsSync(join(entry, MANIFEST))) {
    ctx.log(`ci-tool-cache: ${tool} MISS for config ${hash} — the tool runs cold.`)
    return 'miss'
  }
  const written: string[] = []
  try {
    // Per TARGET, not a walk of the entry: the walk kit never descends into a
    // `node_modules` or dot directory, and the tsc target lives in both.
    for (const file of TARGETS[tool].flatMap((target) => filesOf(join(entry, target)))) {
      const target = join(ctx.workspace, relative(entry, file))
      copyRewriting(file, target, WORKSPACE_TOKEN, ctx.workspace)
      written.push(target)
    }
    const now = (ctx.now?.() ?? Date.now()) / 1000
    utimesSync(entry, now, now)
    ctx.log(`ci-tool-cache: ${tool} HIT for config ${hash} — ${written.length} file(s) restored.`)
    return 'hit'
  } catch (error) {
    // A half-restored cache is worse than none: take back what was written.
    for (const target of written) rmSync(target, { force: true })
    ctx.log(`ci-tool-cache: ${tool} restore failed, running cold: ${String(error)}`)
    return 'failed'
  }
}

export type SaveOutcome = 'skipped' | 'empty' | 'saved' | 'failed'

/** Write the workspace's cache back under this config's key, atomically. */
export const save = (ctx: CacheContext, tool: Tool, sha = ''): SaveOutcome => {
  const policy = policyFor(tool, ctx.event, ctx.ref)
  if (!policy.save) {
    ctx.log(`ci-tool-cache: ${tool} save skipped — ${policy.reason}.`)
    return 'skipped'
  }
  const files = TARGETS[tool].flatMap((target) => filesOf(join(ctx.workspace, target)))
  if (files.length === 0) {
    ctx.log(`ci-tool-cache: ${tool} has nothing to save (no ${TARGETS[tool].join(', ')}).`)
    return 'empty'
  }
  const hash = configHash(ctx.workspace)
  const entry = entryDir(ctx, tool, hash)
  const suffix = `${process.pid}-${randomBytes(4).toString('hex')}`
  const staging = join(ctx.root, tool, `.${hash}.tmp-${suffix}`)
  const trash = join(ctx.root, tool, `.${hash}.trash-${suffix}`)
  try {
    for (const file of files) {
      copyRewriting(
        file,
        join(staging, relative(ctx.workspace, file)),
        ctx.workspace,
        WORKSPACE_TOKEN
      )
    }
    writeFileSync(
      join(staging, MANIFEST),
      `${JSON.stringify(
        {
          tool,
          configHash: hash,
          format: CACHE_FORMAT,
          files: files.length,
          sha,
          savedAt: new Date(ctx.now?.() ?? Date.now()).toISOString(),
          keyInputs: keyInputs(ctx.workspace),
        },
        undefined,
        2
      )}\n`
    )
    // Two renames, because a directory cannot be renamed over a non-empty one.
    // Between them a reader sees no entry and runs cold, which is correct.
    if (existsSync(entry)) renameSync(entry, trash)
    try {
      renameSync(staging, entry)
    } catch {
      // Another writer won the race between our two renames; its entry is
      // built from the same key and is as good as ours.
      rmSync(staging, { recursive: true, force: true })
    }
    rmSync(trash, { recursive: true, force: true })
    ctx.log(`ci-tool-cache: ${tool} saved ${files.length} file(s) under config ${hash}.`)
    return 'saved'
  } catch (error) {
    rmSync(staging, { recursive: true, force: true })
    ctx.log(`ci-tool-cache: ${tool} save failed (the next run starts cold): ${String(error)}`)
    return 'failed'
  }
}

/** Remove entries unused for `days` days, and stray staging/trash older than a day. */
export const prune = (ctx: CacheContext, days: number): readonly string[] => {
  const now = ctx.now?.() ?? Date.now()
  const removed: string[] = []
  for (const tool of TOOLS) {
    const toolDir = join(ctx.root, tool)
    if (!existsSync(toolDir)) continue
    for (const dir of listSubdirsSync(toolDir)) {
      const name = relative(toolDir, dir)
      const stray = name.startsWith('.')
      const ageDays = (now - statSync(dir).mtimeMs) / 86_400_000
      if (ageDays > (stray ? 1 : days)) {
        rmSync(dir, { recursive: true, force: true })
        removed.push(`${tool}/${name}`)
      }
    }
  }
  ctx.log(
    `ci-tool-cache: pruned ${removed.length} entr${removed.length === 1 ? 'y' : 'ies'} older than ${days} day(s)${
      removed.length > 0 ? `: ${removed.join(', ')}` : ''
    }.`
  )
  return removed
}

const arg = (argv: readonly string[], flag: string): string | undefined => {
  const i = argv.indexOf(flag)
  return i >= 0 ? argv[i + 1] : undefined
}

const toolArg = (argv: readonly string[]): Tool => {
  const value = arg(argv, '--tool')
  if (value === 'eslint' || value === 'tsc') return value
  throw new Error(`--tool must be one of ${TOOLS.join(', ')} (got ${value ?? 'nothing'})`)
}

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2)
  const ctx: CacheContext = {
    workspace: process.cwd(),
    root: arg(rest, '--root') || cacheRoot(),
    event: arg(rest, '--event') ?? process.env.GITHUB_EVENT_NAME ?? '',
    ref: arg(rest, '--ref') ?? process.env.GITHUB_REF ?? '',
    log: (line) => console.log(line),
  }
  try {
    switch (command) {
      case 'restore': {
        restore(ctx, toolArg(rest))
        break
      }
      case 'save': {
        save(ctx, toolArg(rest), process.env.GITHUB_SHA ?? '')
        break
      }
      case 'prune': {
        prune(ctx, Number(arg(rest, '--days') ?? '14'))
        break
      }
      case 'key': {
        console.log(configHash(ctx.workspace))
        break
      }
      default: {
        console.log('usage: ci-tool-cache.ts restore|save|prune|key [--tool T] — see the header')
        process.exit(2)
      }
    }
  } catch (error: unknown) {
    // Fail open: a cache decides nothing.
    console.log(`ci-tool-cache: ${command ?? '?'} failed, continuing without it: ${String(error)}`)
  }
}
