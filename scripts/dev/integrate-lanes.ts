#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run integrate:lanes` — the router's recipe to merge lanes (the
 * `integrate-lanes` skill, `.claude/skills/integrate-lanes/`), as a tool.
 *
 *   bun run integrate:lanes new <slug> [--dry-run]
 *       Integration worktree `../sovrium-integrate-<slug>` on
 *       `chore/integrate-<slug>`, cut from local `main`, then a frozen install.
 *   bun run integrate:lanes merge <branch> [--apply [--wait]]
 *       DRY RUN unless `--apply`: prints the git commands, predicts the
 *       conflicts with `git merge-tree` and says how each would be resolved.
 *       With `--apply`: `git merge --no-ff`, then the per-merge cheap gates.
 *       With `--wait` too: queue for the machine lock instead of refusing.
 *   bun run integrate:lanes gates [--wait]
 *       The per-merge cheap gates for the LAST merge on this branch, under the
 *       lock: for a merge concluded by hand (`git merge --continue`), which a
 *       re-run of `merge` answers "already merged" and does not gate.
 *   bun run integrate:lanes reconcile [--dry-run]
 *       After the last merge: `progress --update-stories` AND the payloads that
 *       embed the stories, in one `chore(progress):` commit
 *       (`integrate-lanes-reconcile.ts`).
 *   bun run integrate:lanes status
 *       The branch, the lanes merged so far, a merge in progress, the lock.
 *
 * `--dry-run` on `new`, `reconcile` and `status` prints the commands and changes nothing.
 *
 * What `merge --apply` refuses, before touching anything: a branch that is not
 * `chore/integrate-*`, a merge already in progress, uncommitted tracked
 * changes, and a HELD machine lock (`scripts/lib/quality-lock.ts`).
 *
 * The lock. `holder.json` names a pid, a worktree and a command, and only a
 * gate in THIS worktree reads the tree a merge rewrites. A gate in another
 * worktree is a LOAD question: the per-merge drift step run beside it is cut
 * off and comes back UNKNOWN, and its typecheck doubles. So `--apply` TAKES the
 * lock for the merge and its per-merge gates (minutes), through the same
 * acquisition as the heavy gates: without `--wait` one attempt, refused when
 * the lock is held or `--wait` runs are queued; with `--wait` a ticket in the
 * oldest-first queue, so a merge and a `quality --wait` are served in arrival
 * order and neither starves the other. Holding the lock is also the re-check
 * that no heavy gate runs on this worktree when the merge starts; the
 * preflight is re-run then, because the tree may have moved while it waited.
 *
 * A conflict is resolved only in a GENERATED file (`generatedFixCommand`): it
 * takes the lane's side (`git checkout --theirs`, one file per argv, so no shell
 * word-splitting can merge two paths into one), concludes the merge, runs the
 * file's regeneration command and commits the result as one non-bumping
 * `chore(assets):` commit. A conflict in a DECLARED APPEND-ONLY LOG
 * (`integrate-lanes-logs.ts`: `docs/user-stories/decisions.md`) whose two sides
 * only add whole entries at the top is resolved as their union, newest id
 * first, before the merge is concluded; anything else there (an entry edited
 * on both sides, an id both sides took) stops, with the reason. A conflict in
 * a hand-written file with GENERATED COLUMNS (`integrate-lanes-tables.ts`:
 * `docs/user-stories/FEATURES.md`) resolves when its hand-written text merges
 * cleanly with the generated cells and the table padding set aside; the file's
 * regenerator then rewrites the numbers. A conflict in
 * a hand-written file stops the tool with
 * the merge left in progress and the file named: a whole-file side drops the
 * lines git had merged cleanly, and only a person can merge it hunk by hunk.
 * The stop says how to conclude (`git add <file> && git merge --continue`) and
 * how to gate the merge afterwards (`integrate:lanes gates`).
 *
 * The per-merge gates are the cheap set of `scripts/lib/lane-gates.ts`, profile
 * `merge`: Format and Lint on the files the merge brought (Lint planned out
 * when that list is empty), `bun run typecheck`, the whole `check-drift.ts`
 * (a check cut off under load is UNKNOWN and named, never read as green), Knip
 * over the whole tree and `analyze-commits --dry-run`. `bun run quality` and the domain sweeps stay the
 * router's, once, after the last merge (steps 4 and 5).
 *
 * Every git question fails CLOSED (`gitStrict`, `gitProbe` in
 * `scripts/lib/lane-gates.ts`), and so does the formatter's file listing: a
 * command that fails is a refusal naming the command and its stderr, never an
 * empty answer. An empty answer would plan Format and Lint out of the per-merge
 * gates and let a dry run predict zero conflicts. Only
 * `rev-parse --verify --quiet` (exit 1: no such ref), `merge-base --is-ancestor`
 * (exit 1: not an ancestor) and `merge-tree` (exit 1: conflicts) read a non-zero
 * exit as an answer, and only that exit.
 *
 * Exit 0 on success or a clean dry run, 1 on a red gate, a stop or a refusal,
 * 2 on a usage error.
 */

import { existsSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import * as Effect from 'effect/Effect'
import {
  formatDuration,
  printJournal,
  printJournalError,
  printLine,
  printStderr,
} from '@/infrastructure/logging/cli-output'
import { ALWAYS_ON_ASSETS } from '../drift/check-generated-assets-drift'
import { CommandServiceLive, getExtendedEnv, spawn } from '../lib/effect/command-service'
import {
  buildGatePlan,
  driftUnitTestsFor,
  driftVerdict,
  formattableFiles,
  gitExit,
  gitProbe,
  gitStrict,
  lintableFiles,
  redDriftChecks,
  runStep,
  unknownDriftChecks,
} from '../lib/lane-gates'
import {
  QUALITY_LOCK_HOLDER_FILE,
  acquireQualityLock,
  describeQualityLockHolder,
  liveQualityLockDeps,
  machineLockBrokeStale,
  machineLockRefusal,
  parseQualityLockHolder,
  readGitCommonDir,
  releaseQualityLock,
  resolveQualityLockDir,
  signalDescendants,
  staleReason,
} from '../lib/quality-lock'
import { appendOnlyLogOf, unionOfLog } from './integrate-lanes-logs'
import { reconcile } from './integrate-lanes-reconcile'
import { generatedColumnsOf, mergeGeneratedColumns } from './integrate-lanes-tables'
import type { GateStep, LaneFormatError, LaneGitError } from '../lib/lane-gates'
import type { MachineLockLabels, QualityLockDeps, QualityLockHolder } from '../lib/quality-lock'
import type { UnionOutcome } from './integrate-lanes-logs'
import type { TableOutcome } from './integrate-lanes-tables'

const TAG = 'integrate'
const INTEGRATION_BRANCH = /^chore\/integrate-[a-z0-9][a-z0-9-]*$/
const SLUG = /^[a-z0-9][a-z0-9-]*$/

// ─── Arguments ───────────────────────────────────────────────────────────────

export type IntegrateCommand =
  | { readonly kind: 'new'; readonly slug: string; readonly dryRun: boolean }
  | {
      readonly kind: 'merge'
      readonly branch: string
      readonly apply: boolean
      readonly wait: boolean
    }
  | { readonly kind: 'status'; readonly dryRun: boolean }
  | { readonly kind: 'gates'; readonly wait: boolean }
  | { readonly kind: 'reconcile'; readonly dryRun: boolean }

const USAGE = [
  'Usage:',
  '  bun run integrate:lanes new <slug> [--dry-run]',
  '  bun run integrate:lanes merge <branch> [--apply [--wait]]   (dry run unless --apply)',
  '  bun run integrate:lanes gates [--wait]   (the per-merge gates of the last merge)',
  '  bun run integrate:lanes reconcile [--dry-run]   (after the last merge, before quality)',
  '  bun run integrate:lanes status [--dry-run]',
].join('\n')

/** Parse the argv; a string is a usage error. */
export const parseIntegrateArgs = (argv: readonly string[]): IntegrateCommand | string => {
  const rest = argv[0] === '--' ? argv.slice(1) : argv
  const flags = new Set(rest.filter((arg) => arg.startsWith('--')))
  const words = rest.filter((arg) => !arg.startsWith('--'))
  const [verb, target, ...extra] = words
  const allowed =
    verb === 'merge'
      ? ['--apply', '--dry-run', '--wait']
      : verb === 'gates'
        ? ['--wait']
        : ['--dry-run']
  const bad = [...flags].filter((flag) => !allowed.includes(flag))
  if (bad.length > 0) return `unknown flag ${bad.join(' ')} for ${verb ?? 'no subcommand'}`
  if (extra.length > 0) return `unexpected argument ${extra.join(' ')}`
  if (verb === 'status' && target === undefined)
    return { kind: 'status', dryRun: flags.has('--dry-run') }
  if (verb === 'gates' && target === undefined) return { kind: 'gates', wait: flags.has('--wait') }
  if (verb === 'reconcile' && target === undefined)
    return { kind: 'reconcile', dryRun: flags.has('--dry-run') }
  if (verb === 'new' && target !== undefined) {
    return SLUG.test(target)
      ? { kind: 'new', slug: target, dryRun: flags.has('--dry-run') }
      : `not a kebab slug: ${target}`
  }
  if (verb === 'merge' && target !== undefined) {
    if (flags.has('--apply') && flags.has('--dry-run'))
      return '--apply and --dry-run exclude each other'
    if (flags.has('--wait') && !flags.has('--apply'))
      return '--wait needs --apply (a dry run never takes the lock)'
    return {
      kind: 'merge',
      branch: target,
      apply: flags.has('--apply'),
      wait: flags.has('--wait'),
    }
  }
  return 'expected new <slug>, merge <branch>, gates, reconcile or status'
}

// ─── Generated files ─────────────────────────────────────────────────────────

/**
 * `sovrium schema --output schemas/app.json` writes the full snapshot AND its
 * split companions (`schemas/app.index.json`, one `schemas/app/<key>.json` per
 * top-level key, `schemas/app/_defs.json`), so all of them regenerate with one
 * command. The same string as `FIX_COMMAND` in `scripts/drift/check-schema-drift.ts`
 * (the unit test holds them equal); not imported, because that module loads
 * `AppSchema` and this tool should start without it.
 */
const SCHEMA_FIX_COMMAND = 'bun run src/cli/index.ts schema --output schemas/app.json'
const SCHEMA_SNAPSHOT_FILE = /^schemas\/(?:app\.json|app\.index\.json|app\/[^/]+\.json)$/

/**
 * The command that regenerates a GENERATED file, or `undefined` for a
 * hand-written one. Read from the Generated Assets Drift registry first, so a
 * row added there is known here without an edit; then the payloads that gate
 * does not hold (`.claude/skills/integrate-lanes/references/recipe.md` §3).
 *
 * `README.md` is deliberately NOT generated here although `bun run progress`
 * rewrites a block of it: the rest is hand-written, so a whole-file side would
 * drop prose. A conflict there stops, like any hand-written file.
 */
export const generatedFixCommand = (file: string): string | undefined => {
  const row = ALWAYS_ON_ASSETS.find((asset) => asset.file === file)
  if (row !== undefined) return row.fixCommand
  if (SCHEMA_SNAPSHOT_FILE.test(file)) return SCHEMA_FIX_COMMAND
  if (file === 'SPEC-PROGRESS.md' || file === 'SPEC-WARNINGS.md') return 'bun run progress'
  if (file === 'src/templates/catalog.json') return 'bun run build:templates'
  if (/^src\/templates\/(?!hello-world\/)[a-z0-9-]+\//.test(file) && !file.endsWith('/README.md')) {
    return 'bun run build:templates'
  }
  if (file === 'src/infrastructure/assets/embedded-runtime-assets.generated.ts')
    return 'bun run build:binary'
  if (/\.generated\.[a-z]+$/.test(file)) return 'bun run scripts/quality/check-drift.ts'
  return undefined
}

/** How a set of conflicted files would be resolved. Pure. */
export const conflictPlan = (
  files: readonly string[]
): {
  readonly generated: readonly { readonly file: string; readonly fix: string }[]
  readonly tables: readonly string[]
  readonly appendOnly: readonly string[]
  readonly handWritten: readonly string[]
  readonly fixCommands: readonly string[]
} => {
  const generated = files.flatMap((file) => {
    const fix = generatedFixCommand(file)
    return fix === undefined ? [] : [{ file, fix }]
  })
  const rest = files.filter((file) => generatedFixCommand(file) === undefined)
  const tables = rest.flatMap((file) => generatedColumnsOf(file) ?? [])
  const others = rest.filter((file) => generatedColumnsOf(file) === undefined)
  return {
    generated,
    tables: tables.map((table) => table.file),
    appendOnly: others.filter((file) => appendOnlyLogOf(file) !== undefined),
    handWritten: others.filter((file) => appendOnlyLogOf(file) === undefined),
    fixCommands: [...new Set([...generated.map((g) => g.fix), ...tables.map((t) => t.regenerate)])],
  }
}

/** The conflicted paths `git merge-tree --write-tree --name-only` printed after the tree id. Pure. */
export const parseMergeTreeConflicts = (stdout: string): readonly string[] =>
  stdout
    .split('\n')
    .slice(1)
    .map((line) => line.trim())
    .filter((line) => line !== '')

// ─── git and the lock ────────────────────────────────────────────────────────

const run = (argv: readonly string[], cwd: string, timeout = 10 * 60_000) =>
  spawn(argv, { cwd, throwOnError: false, timeout, env: getExtendedEnv() }).pipe(
    Effect.catch((error) =>
      Effect.succeed({ exitCode: 1, stdout: '', stderr: String(error), duration: 0, signal: null })
    )
  )

/** Git's trimmed stdout; a failed command is a `LaneGitError`, never ''. */
const gitText = (args: readonly string[], cwd: string) =>
  gitStrict(args, cwd).pipe(Effect.map((stdout) => stdout.trim()))

/** Whether `ref` names an object: exit 1 is "no", any other failure is a `LaneGitError`. */
export const refExists = (ref: string, cwd: string) =>
  gitProbe(['rev-parse', '--verify', '--quiet', ref], cwd).pipe(
    Effect.map((answer) => answer !== undefined)
  )

/** A mutating git command whose failure stops the tool, naming the command. */
const gitDo = (args: readonly string[], cwd: string) =>
  gitStrict(args, cwd, 10 * 60_000).pipe(Effect.asVoid)

const list = (text: string): readonly string[] =>
  text.split('\n').filter((line) => line.trim() !== '')

/** The machine lock's holder when it is held and live, else `undefined`. Never takes it. */
const heldLock = (cwd: string): string | undefined => {
  const lockDir = resolveQualityLockDir(readGitCommonDir(cwd), cwd)
  if (lockDir === undefined || !existsSync(lockDir)) return undefined
  const deps = liveQualityLockDeps(cwd)
  if (staleReason(lockDir, deps) !== undefined) return undefined
  return describeQualityLockHolder(
    parseQualityLockHolder(deps.readFile(join(lockDir, QUALITY_LOCK_HOLDER_FILE)))
  )
}

/** What a merge says about itself in `holder.json` and in its lock lines. */
export const mergeLockLabels = (branch: string): MachineLockLabels => ({
  tag: TAG,
  command: `bun run integrate:lanes merge ${branch}`,
  heldBy: 'The machine lock is held, so this merge would run beside a heavy gate',
  waitingFor: 'the machine lock',
  staleLabel: 'machine lock',
  runNoun: 'a heavy gate or a merge',
})

/** The one line a waiting merge prints, and prints again only when the holder changes. */
export const mergeLockWaiting = (holder: QualityLockHolder | undefined, ahead: number): string =>
  holder === undefined
    ? `Waiting for the machine lock: free, but ${ahead} --wait run(s) queued first take it oldest-first.`
    : `Waiting for the machine lock, held by ${describeQualityLockHolder(holder)}; ` +
      'queued oldest-first, this merge holds it only for the merge and its per-merge gates.'

/** The machine lock as `merge --apply` takes it: the release, or the refusal. Injected for tests. */
export interface MergeLock {
  readonly take: (wait: boolean) => Promise<(() => void) | string>
}

/**
 * Take the lock for one merge, through the heavy gates' own acquisition
 * (`acquireQualityLock`): one attempt, or with `wait` a ticket in the
 * oldest-first queue. `print` hears the waiting line once per holder, not once
 * per poll. Returns the idempotent release, or the refusal sentence.
 */
export const takeMergeLock = async (
  lockDir: string,
  deps: QualityLockDeps,
  options: {
    readonly wait: boolean
    readonly labels: MachineLockLabels
    readonly sleep: (ms: number) => Promise<void>
    readonly print: (line: string) => void
    readonly onTicket?: (removeTicket: () => void) => void
  }
): Promise<(() => void) | string> => {
  const seen = { holder: '' }
  const attempt = await acquireQualityLock(lockDir, deps, {
    wait: options.wait,
    sleep: options.sleep,
    ...(options.onTicket === undefined ? {} : { onTicket: options.onTicket }),
    onWaiting: (holder, ahead) => {
      const key = holder === undefined ? 'queue' : `${holder.pid}@${holder.startedAt}`
      if (key === seen.holder) return
      seen.holder = key
      options.print(mergeLockWaiting(holder, ahead))
    },
  })
  if (attempt.kind === 'held')
    return machineLockRefusal(options.labels, attempt.holder, lockDir, attempt.queued)
  if (attempt.brokeStale !== undefined)
    options.print(machineLockBrokeStale(options.labels, attempt.brokeStale))
  return () => void releaseQualityLock(lockDir, deps)
}

/**
 * The real lock. Fails OPEN, like the heavy gates, when git cannot name the
 * common dir. A signal becomes an exit, so the `exit` hooks drop the ticket
 * and the lock; a merge killed past them leaves a dead pid, broken by the next taker.
 */
export const liveMergeLock = (cwd: string, branch: string): MergeLock => ({
  take: async (wait) => {
    const labels = mergeLockLabels(branch)
    const lockDir = resolveQualityLockDir(readGitCommonDir(cwd), cwd)
    if (lockDir === undefined) return () => undefined
    for (const [signal, code] of [
      ['SIGINT', 130],
      ['SIGTERM', 143],
    ] as const) {
      process.on(signal, () => {
        signalDescendants(signal)
        process.exit(code)
      })
    }
    const deps = liveQualityLockDeps(cwd, labels.command)
    const release = await takeMergeLock(lockDir, deps, {
      wait,
      labels,
      sleep: (ms) => Bun.sleep(ms),
      print: (line) => printJournal(TAG, line),
      onTicket: (removeTicket) => void process.on('exit', removeTicket),
    })
    if (typeof release !== 'string') process.on('exit', release)
    return release
  },
})

/** An argv as a shell would need it typed: a word with a space or a quote is single-quoted. */
export const shellWords = (argv: readonly string[]): string =>
  argv.map((arg) => (/[\s'"]/.test(arg) ? `'${arg.replace(/'/g, `'\\''`)}'` : arg)).join(' ')

const say = (dryRun: boolean, argv: readonly string[], cwd: string): void =>
  printLine(`  ${dryRun ? 'would run' : 'run'}: (cd ${cwd}) ${shellWords(argv)}`)

// ─── new ─────────────────────────────────────────────────────────────────────

const newWorktree = (slug: string, dryRun: boolean, cwd: string) =>
  Effect.gen(function* () {
    const commonDir = readGitCommonDir(cwd)
    if (commonDir === undefined) return yield* refuse('not inside a git repository')
    // `<primary>/.git`, relative from the primary checkout and absolute from a linked worktree.
    const primary = dirname(resolve(cwd, commonDir.trim()))
    const path = join(dirname(primary), `${basename(primary)}-integrate-${slug}`)
    const branch = `chore/integrate-${slug}`
    if (existsSync(path)) return yield* refuse(`${path} already exists`)
    if (yield* refExists(`refs/heads/${branch}`, primary)) {
      return yield* refuse(`branch ${branch} already exists`)
    }
    const steps: readonly (readonly [readonly string[], string])[] = [
      [['git', 'worktree', 'add', path, '-b', branch, 'main'], primary],
      [['bun', 'install', '--frozen-lockfile'], path],
    ]
    for (const [argv, where] of steps) {
      say(dryRun, argv, where)
      if (dryRun) continue
      const result = yield* run(argv, where)
      if (result.exitCode !== 0)
        return yield* refuse(`${argv.join(' ')} exited ${result.exitCode}\n${result.stderr}`)
    }
    if (!dryRun) printJournal(TAG, `Integration worktree ready: ${path} on ${branch}.`)
    return 0
  })

// ─── status ──────────────────────────────────────────────────────────────────

const status = (cwd: string, dryRun: boolean) =>
  Effect.gen(function* () {
    if (dryRun) {
      for (const argv of [
        ['git', 'rev-parse', '--abbrev-ref', 'HEAD'],
        ['git', 'log', '--first-parent', '--merges', '--format=%h %s', 'main..HEAD'],
        ['git', 'diff', '--name-only', '--diff-filter=U'],
        ['git', 'status', '--porcelain', '--untracked-files=no'],
      ]) {
        say(true, argv, cwd)
      }
      return 0
    }
    const branch = yield* gitText(['rev-parse', '--abbrev-ref', 'HEAD'], cwd)
    const merged = list(
      yield* gitText(['log', '--first-parent', '--merges', '--format=%h %s', 'main..HEAD'], cwd)
    )
    const merging = yield* refExists('MERGE_HEAD', cwd)
    const conflicted = list(yield* gitText(['diff', '--name-only', '--diff-filter=U'], cwd))
    const dirty = list(yield* gitText(['status', '--porcelain', '--untracked-files=no'], cwd))
    printLine(
      `Branch: ${branch}${INTEGRATION_BRANCH.test(branch) ? '' : ' (not an integration branch)'}`
    )
    printLine(`Lanes merged since main: ${merged.length}`)
    for (const line of merged) printLine(`  ${line}`)
    printLine(
      `Merge in progress: ${merging ? `yes, ${conflicted.length} conflicted file(s)` : 'no'}`
    )
    for (const file of conflicted) printLine(`  ${file}`)
    printLine(`Uncommitted tracked changes: ${dirty.length}`)
    printLine(`Machine lock: ${heldLock(cwd) ?? 'free'}`)
    return 0
  })

// ─── merge ───────────────────────────────────────────────────────────────────

const refuse = (message: string) =>
  Effect.sync(() => {
    printJournalError(TAG, message)
    return 1
  })

export const preflight = (branch: string, cwd: string, apply: boolean) =>
  Effect.gen(function* () {
    const current = yield* gitText(['rev-parse', '--abbrev-ref', 'HEAD'], cwd)
    if (!INTEGRATION_BRANCH.test(current))
      return `refusing: ${current} is not a chore/integrate-* branch`
    if (!(yield* refExists(`${branch}^{commit}`, cwd))) {
      return `refusing: no such branch ${branch}`
    }
    if (yield* refExists('MERGE_HEAD', cwd)) {
      return 'refusing: a merge is already in progress (finish it, or git merge --abort)'
    }
    if (list(yield* gitText(['status', '--porcelain', '--untracked-files=no'], cwd)).length > 0) {
      return 'refusing: uncommitted tracked changes (commit them first; never stash)'
    }
    // `--apply` takes the lock itself (`MergeLock`); a dry run only reads it.
    const holder = apply ? undefined : heldLock(cwd)
    if (holder !== undefined) {
      printJournalError(
        TAG,
        `the machine lock is held by ${holder}; --apply will refuse until it is released, --apply --wait will queue.`
      )
    }
    return undefined
  })

/**
 * The files a merge brought: present at HEAD and changed since `before`. A
 * failed diff is a `LaneGitError`: read as an empty list, it planned Format and
 * Lint out of the gates of the very merge they were meant to check.
 */
export const mergedFiles = (cwd: string, before: string) =>
  gitText(['diff', '--name-only', '--diff-filter=d', before, 'HEAD'], cwd).pipe(Effect.map(list))

/** The per-merge cheap gates for the files a merge brought (profile `merge`). */
export const planMergeGates = (cwd: string, before: string) =>
  Effect.gen(function* () {
    const changed = yield* mergedFiles(cwd, before)
    const plan: readonly GateStep[] = buildGatePlan({
      formattable: yield* formattableFiles(cwd, changed),
      lintable: lintableFiles(changed),
      effect: false,
      declarations: false,
      profile: 'merge',
      driftUnitTests: driftUnitTestsFor(cwd, changed),
    })
    return { changed, plan }
  })

const gatesAfterMerge = (cwd: string, before: string, branch: string) =>
  Effect.gen(function* () {
    const { plan } = yield* planMergeGates(cwd, before)
    const logDir = join(
      cwd,
      'tmp',
      'integrate-lanes',
      `${branch.replace(/\//g, '-')}-${Date.now()}`
    )
    const red: string[] = []
    for (const [index, step] of plan.entries()) {
      if (step.skipReason !== undefined) continue
      const result = yield* runStep(step, index, cwd, logDir)
      const verdict =
        step.id === 'drift'
          ? driftVerdict(result.exitCode, result.output)
          : result.exitCode === 0
            ? 'green'
            : 'red'
      if (verdict === 'green') {
        printJournal(TAG, `${step.title} passed in ${formatDuration(result.durationMs)}.`)
        continue
      }
      red.push(step.title)
      printJournalError(
        TAG,
        `${step.title} is ${verdict === 'unknown' ? 'UNKNOWN' : 'red'}. Log: ${result.logPath}`
      )
      const drifted = step.id === 'drift' ? redDriftChecks(result.output) : []
      if (drifted.length > 0) printStderr(`  red, a finding: ${drifted.join(', ')}`)
      const unknown = unknownDriftChecks(result.output)
      if (unknown.length > 0)
        printStderr(`  cut off under load, re-run alone: ${unknown.join(', ')}`)
    }
    if (red.length > 0)
      printStderr(`Route each red to the lane that owns ${branch}, as a fix-up commit there.`)
    return red.length === 0 ? 0 : 1
  })

export const resolveConflicts = (cwd: string, branch: string, conflicted: readonly string[]) =>
  Effect.gen(function* () {
    const { generated, tables, appendOnly, handWritten, fixCommands } = conflictPlan(conflicted)
    const unions: { readonly file: string; readonly outcome: UnionOutcome | TableOutcome }[] = []
    for (const file of appendOnly)
      unions.push({ file, outcome: yield* unionOfLog(cwd, file, [':1:', ':2:', ':3:']) })
    for (const file of tables)
      unions.push({ file, outcome: yield* mergeGeneratedColumns(cwd, file, [':1:', ':2:', ':3:']) })
    const stops = [
      ...handWritten.map((file) => ({ file, reason: '' })),
      ...unions.flatMap(({ file, outcome }) =>
        outcome.kind === 'refused'
          ? [
              {
                file,
                reason: ` (${tables.includes(file) ? 'a text clash' : 'not a pure union'}: ${outcome.reason})`,
              },
            ]
          : []
      ),
    ]
    if (stops.length > 0) {
      printJournalError(
        TAG,
        `${stops.length} hand-written conflict(s); the merge is left in progress:`
      )
      for (const { file, reason } of stops) printStderr(`  ${file}${reason}`)
      printStderr(
        'Resolve them hunk by hunk, then conclude with `git add <file> && git merge --continue`\n' +
          'and gate it with `bun run integrate:lanes gates --wait`; or back out with: git merge --abort'
      )
      return 1
    }
    for (const { file, outcome } of unions) {
      if (outcome.kind !== 'resolved') continue
      yield* Effect.sync(() => writeFileSync(join(cwd, file), outcome.text))
      yield* gitDo(['add', '--', file], cwd)
      printJournal(
        TAG,
        'added' in outcome
          ? `${file}: kept both sides' entries, newest first (${outcome.added.join(', ')}).`
          : `${file}: kept both sides' text; its generated columns are regenerated below.`
      )
    }
    for (const { file } of generated) {
      yield* gitDo(['checkout', '--theirs', '--', file], cwd)
      yield* gitDo(['add', '--', file], cwd)
    }
    const concluded = yield* run(['git', 'commit', '--no-edit'], cwd)
    if (concluded.exitCode !== 0)
      return yield* refuse(`git commit --no-edit failed:\n${concluded.stderr}`)
    for (const command of fixCommands) {
      printJournal(TAG, `Regenerating: ${command}`)
      const result = yield* run(['/bin/sh', '-c', command], cwd, 30 * 60_000)
      if (result.exitCode !== 0) return yield* refuse(`${command} exited ${result.exitCode}`)
    }
    // Names only: a porcelain line loses its leading space to the trim, and a slice then cuts the path.
    const touched = list(yield* gitText(['diff', '--name-only', 'HEAD'], cwd))
    const strays = touched.filter(
      (file) => generatedFixCommand(file) === undefined && !tables.includes(file)
    )
    if (strays.length > 0) {
      return yield* refuse(
        `regeneration changed hand-written files, left uncommitted: ${strays.join(', ')}`
      )
    }
    if (touched.length === 0) return 0
    for (const file of touched) yield* gitDo(['add', '--', file], cwd)
    const message = `chore(assets): regenerate ${touched.length} generated file(s) after merging ${branch}`
    const committed = yield* run(['git', 'commit', '-m', message], cwd)
    return committed.exitCode === 0 ? 0 : yield* refuse(`git commit failed:\n${committed.stderr}`)
  })

const merge = (branch: string, apply: boolean, cwd: string) =>
  Effect.gen(function* () {
    if (!apply) {
      const refusal = yield* preflight(branch, cwd, false)
      if (refusal !== undefined) return yield* refuse(refusal)
    }
    // Exit 1 is "not an ancestor"; any other failure is a refusal, never "go ahead".
    const ancestry = yield* gitExit(['merge-base', '--is-ancestor', branch, 'HEAD'], cwd, [0, 1])
    if (ancestry.exitCode === 0) {
      printJournal(
        TAG,
        `${branch} is already merged; nothing to do. Concluded by hand? Gate it: bun run integrate:lanes gates --wait`
      )
      return 0
    }
    // Exit 0 is a clean merge, 1 a conflicted one; anything else predicted nothing.
    const predicted = yield* gitExit(
      ['merge-tree', '--write-tree', '--name-only', '--no-messages', 'HEAD', branch],
      cwd,
      [0, 1],
      10 * 60_000
    )
    const conflicts = predicted.exitCode === 1 ? parseMergeTreeConflicts(predicted.stdout) : []
    const { generated, tables, appendOnly, handWritten, fixCommands } = conflictPlan(conflicts)
    const mergeArgv = ['git', 'merge', '--no-ff', '--no-edit', branch]
    if (!apply) {
      say(true, mergeArgv, cwd)
      for (const { file } of generated) say(true, ['git', 'checkout', '--theirs', '--', file], cwd)
      if (generated.length > 0) say(true, ['git', 'commit', '--no-edit'], cwd)
      for (const command of fixCommands) say(true, ['/bin/sh', '-c', command], cwd)
      if (fixCommands.length > 0)
        say(
          true,
          ['git', 'commit', '-m', `chore(assets): regenerate … after merging ${branch}`],
          cwd
        )
      for (const step of buildGatePlan({
        formattable: ['<files the merge brings>'],
        lintable: ['<files the merge brings>'],
        effect: false,
        declarations: false,
        profile: 'merge',
        driftUnitTests: ['<the scripts/drift/*.test.ts the merge reaches>'],
      })) {
        if (step.skipReason === undefined) say(true, step.argv, cwd)
      }
      const base = yield* gitText(['merge-base', 'HEAD', branch], cwd)
      const logStops: string[] = []
      for (const file of appendOnly) {
        const outcome = yield* unionOfLog(cwd, file, [`${base}:`, 'HEAD:', `${branch}:`])
        if (outcome.kind === 'resolved')
          printLine(`  append-only log, union of both sides: ${file}`)
        else logStops.push(`${file} (not a pure union: ${outcome.reason})`)
      }
      for (const file of tables) {
        const outcome = yield* mergeGeneratedColumns(cwd, file, [`${base}:`, 'HEAD:', `${branch}:`])
        if (outcome.kind === 'resolved')
          printLine(`  generated columns, both sides' text kept, then regenerated: ${file}`)
        else logStops.push(`${file} (a text clash: ${outcome.reason})`)
      }
      printLine(
        `Predicted conflicts: ${conflicts.length} (${generated.length} generated, ${tables.length} with generated columns, ${appendOnly.length} append-only log, ${handWritten.length} hand-written)`
      )
      for (const file of [...handWritten, ...logStops])
        printLine(`  hand-written, --apply would stop here: ${file}`)
      for (const { file, fix } of generated)
        printLine(`  generated, take the lane's side then: ${fix}   (${file})`)
      printLine('Dry run: nothing changed. Pass --apply to merge.')
      return handWritten.length + logStops.length > 0 ? 1 : 0
    }
    const before = yield* gitText(['rev-parse', 'HEAD'], cwd)
    const merged = yield* run(mergeArgv, cwd)
    if (merged.exitCode !== 0) {
      const conflicted = list(yield* gitText(['diff', '--name-only', '--diff-filter=U'], cwd))
      if (conflicted.length === 0)
        return yield* refuse(`git merge failed:\n${merged.stderr || merged.stdout}`)
      const resolved = yield* resolveConflicts(cwd, branch, conflicted)
      if (resolved !== 0) return resolved
    }
    printJournal(TAG, `Merged ${branch}. Running the per-merge cheap gates.`)
    return yield* gatesAfterMerge(cwd, before, branch)
  })

/**
 * `merge --apply`: the preflight, then the lock (queued with `wait`), then the
 * preflight AGAIN under the lock, since a wait can outlive the tree it checked,
 * then the merge and its gates. The lock is released on every path.
 */
const applyMerge = (branch: string, wait: boolean, cwd: string, lock: MergeLock) =>
  Effect.gen(function* () {
    const refusal = yield* preflight(branch, cwd, true)
    if (refusal !== undefined) return yield* refuse(refusal)
    const taken = yield* Effect.tryPromise({
      try: () => lock.take(wait),
      catch: (cause) => `the machine lock could not be taken: ${String(cause)}`,
    }).pipe(Effect.catch((message: string) => Effect.succeed(message)))
    if (typeof taken === 'string') return yield* refuse(`refusing: ${taken}`)
    return yield* Effect.gen(function* () {
      const again = yield* preflight(branch, cwd, true)
      if (again !== undefined) return yield* refuse(`${again} (re-checked under the lock)`)
      return yield* merge(branch, true, cwd)
    }).pipe(Effect.ensuring(Effect.sync(taken)))
  })

/**
 * `gates`: the per-merge cheap gates for the last merge of this branch since
 * `main` (first parent), from that merge's first parent to HEAD, so a
 * `chore(assets):` regeneration after it is gated too. Under the lock, as
 * `merge --apply` runs them; refused on a merge in progress or a dirty tree.
 */
const gateLastMerge = (wait: boolean, cwd: string, lock: MergeLock) =>
  Effect.gen(function* () {
    const current = yield* gitText(['rev-parse', '--abbrev-ref', 'HEAD'], cwd)
    if (!INTEGRATION_BRANCH.test(current))
      return yield* refuse(`refusing: ${current} is not a chore/integrate-* branch`)
    if (yield* refExists('MERGE_HEAD', cwd))
      return yield* refuse(
        'refusing: a merge is in progress; conclude it with git merge --continue'
      )
    if (list(yield* gitText(['status', '--porcelain', '--untracked-files=no'], cwd)).length > 0)
      return yield* refuse('refusing: uncommitted tracked changes (commit them first; never stash)')
    const last = yield* gitText(
      ['rev-list', '--first-parent', '--merges', '--max-count=1', 'main..HEAD'],
      cwd
    )
    if (last === '') return yield* refuse('refusing: no merge on this branch since main')
    const subject = yield* gitText(['log', '-1', '--format=%s', last], cwd)
    const taken = yield* Effect.tryPromise({
      try: () => lock.take(wait),
      catch: (cause) => `the machine lock could not be taken: ${String(cause)}`,
    }).pipe(Effect.catch((message: string) => Effect.succeed(message)))
    if (typeof taken === 'string') return yield* refuse(`refusing: ${taken}`)
    printJournal(TAG, `Gating the last merge: ${last.slice(0, 10)} ${subject}`)
    return yield* gatesAfterMerge(cwd, `${last}^1`, `gates-${last.slice(0, 10)}`).pipe(
      Effect.ensuring(Effect.sync(taken))
    )
  })

/**
 * One subcommand, run from `from` (any directory of the checkout). A git
 * question that fails anywhere becomes the tool's refusal: exit 1, the command
 * and its stderr printed, and nothing decided from the missing answer.
 */
export const runIntegrate = (
  command: IntegrateCommand,
  from: string,
  lockFor: (cwd: string, branch: string) => MergeLock = liveMergeLock
) =>
  Effect.gen(function* () {
    const cwd = yield* gitText(['rev-parse', '--show-toplevel'], from)
    if (command.kind === 'new') return yield* newWorktree(command.slug, command.dryRun, cwd)
    if (command.kind === 'status') return yield* status(cwd, command.dryRun)
    if (command.kind === 'reconcile') return yield* reconcile(cwd, command.dryRun)
    if (command.kind === 'gates')
      return yield* gateLastMerge(command.wait, cwd, lockFor(cwd, 'last merge'))
    if (!command.apply) return yield* merge(command.branch, false, cwd)
    return yield* applyMerge(command.branch, command.wait, cwd, lockFor(cwd, command.branch))
  }).pipe(
    // Both typed failures (`LaneGitError`, `LaneFormatError`) are questions that went unanswered.
    Effect.catch((error: LaneGitError | LaneFormatError) =>
      refuse(`${error.message}\nA question failed, so nothing was decided from it.`)
    )
  )

if (import.meta.main) {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    printLine(USAGE)
    process.exit(0)
  }
  const parsed = parseIntegrateArgs(process.argv.slice(2))
  if (typeof parsed === 'string') {
    printStderr(`integrate:lanes: ${parsed}\n${USAGE}`)
    process.exit(2)
  }
  const program = runIntegrate(parsed, process.cwd())
  process.exit(await Effect.runPromise(program.pipe(Effect.provide(CommandServiceLive))))
}
