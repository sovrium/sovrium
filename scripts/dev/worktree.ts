#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run worktree` — the mechanics of standing rule R2 (`CLAUDE.md`), as a tool.
 * The judgement around it (when to adopt, what a clobber means, who removes) is
 * the `worktree` skill, `.claude/skills/worktree/`.
 *
 *   new <type>/<slug> [--base <branch>] [--no-install] [--dry-run]
 *       `git worktree add ../sovrium-<slug> -b <type>/<slug> <base>` (base `main`),
 *       `bun install --frozen-lockfile`, and a gitignored `.env.local` whose helper
 *       ports no other registered worktree's `.env.local` uses and no concurrent
 *       `new` has reserved (an exclusive file per block in the git common dir).
 *   adopt <file>... [--force]
 *       Copy files that are DIRTY or UNTRACKED in the primary checkout into this
 *       worktree (the baseline hazard: a worktree branches from a commit, not from
 *       the primary checkout's working tree), and print the list for the report.
 *   predict-clobber [--base <branch>]
 *       For every file this branch touched, the lines the primary checkout holds
 *       UNCOMMITTED that this worktree does not: a peer's line a merge would
 *       silently drop. Lines main committed since the base are counted, never
 *       flagged: the three-way merge keeps them.
 *       Lines the merge base also held are this branch's own deletions, shown apart.
 *   remove <slug|path> [--into <branch>] [--abandon] [--dry-run]
 *       Refuses uncommitted work, always, and an unmerged branch unless
 *       `--abandon`; moves gitignored `captures/` to the primary checkout; then
 *       `git worktree remove` and `git worktree prune`. Only the named worktree.
 *   list
 *       Every registered worktree: branch, merged into `main` or not, dirty or not.
 *
 * Exit 0 on success, 1 on a refusal or a predicted clobber, 2 on a usage error.
 * Reuses the worktree resolution of the two hooks (`derivePrimaryCheckout`,
 * `parseWorktreeList`, `owningWorktree`) and the lane's base resolution
 * (`readLaneChange`), rather than deriving either again.
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import * as Effect from 'effect/Effect'
import { printLine, printStderr } from '@/infrastructure/logging/cli-output'
import { owningWorktree, parseWorktreeList } from '../hooks/bridge-worktree-rules'
import { derivePrimaryCheckout, isInside } from '../hooks/enforce-worktree-isolation'
import { CommandServiceLive, getExtendedEnv, git, spawn } from '../lib/effect/command-service'
import { claimHelperPorts, envLocalText, HELPER_PORT_KEYS } from '../lib/helper-ports'
import { isLaneChangeRefusal, readLaneChange } from '../lib/lane-gates'

const USAGE = `Usage: bun run worktree <command>
  new <type>/<slug> [--base <branch>] [--no-install] [--dry-run]
  adopt <file>… [--force]
  predict-clobber [--base <branch>]
  remove <slug|path> [--into <branch>] [--abandon] [--dry-run]
  list`

/** Conventional-commit types, plus the one agent-specific type (`design/`). */
export const BRANCH_TYPES: readonly string[] = [
  'feat',
  'fix',
  'chore',
  'docs',
  'refactor',
  'test',
  'perf',
  'ci',
  'build',
  'design',
]
const SLUG = /^[a-z0-9][a-z0-9-]*$/

// ─── Arguments ───────────────────────────────────────────────────────────────

export type WorktreeCommand =
  | {
      readonly kind: 'new'
      readonly type: string
      readonly slug: string
      readonly base: string
      readonly install: boolean
      readonly dryRun: boolean
    }
  | { readonly kind: 'adopt'; readonly files: readonly string[]; readonly force: boolean }
  | { readonly kind: 'predict-clobber'; readonly base: string | undefined }
  | {
      readonly kind: 'remove'
      readonly target: string
      readonly into: string
      readonly abandon: boolean
      readonly dryRun: boolean
    }
  | { readonly kind: 'list' }

const valueOf = (argv: readonly string[], flag: string): string | undefined | null => {
  const index = argv.indexOf(flag)
  if (index === -1) return undefined
  const value = argv[index + 1]
  return value === undefined || value.startsWith('-') ? null : value
}

/** Parse argv; a string is a usage error. */
export const parseWorktreeArgs = (raw: readonly string[]): WorktreeCommand | string => {
  const argv = raw[0] === '--' ? raw.slice(1) : raw
  const [verb, ...rest] = argv
  const flagValues = new Set(
    ['--base', '--into'].flatMap((flag) => {
      const index = rest.indexOf(flag)
      return index === -1 ? [] : [index, index + 1]
    })
  )
  const positional = rest.filter((arg, index) => !arg.startsWith('-') && !flagValues.has(index))
  const base = valueOf(rest, '--base')
  const into = valueOf(rest, '--into')
  if (base === null) return '--base needs a branch name'
  if (into === null) return '--into needs a branch name'
  switch (verb) {
    case 'new': {
      const name = positional[0] ?? ''
      const [type, slug, extra] = name.split('/')
      if (
        positional.length !== 1 ||
        extra !== undefined ||
        type === undefined ||
        slug === undefined
      )
        return 'new takes exactly one <type>/<slug>'
      if (!BRANCH_TYPES.includes(type))
        return `unknown branch type "${type}" (one of ${BRANCH_TYPES.join(', ')})`
      if (!SLUG.test(slug)) return `slug "${slug}" is not kebab-case`
      return {
        kind: 'new',
        type,
        slug,
        base: base ?? 'main',
        install: !rest.includes('--no-install'),
        dryRun: rest.includes('--dry-run'),
      }
    }
    case 'adopt':
      return positional.length === 0
        ? 'adopt needs at least one file'
        : { kind: 'adopt', files: positional, force: rest.includes('--force') }
    case 'predict-clobber':
      return { kind: 'predict-clobber', base }
    case 'remove':
      return positional.length !== 1
        ? 'remove takes exactly one <slug|path>'
        : {
            kind: 'remove',
            target: positional[0] ?? '',
            into: into ?? 'main',
            abandon: rest.includes('--abandon'),
            dryRun: rest.includes('--dry-run'),
          }
    case 'list':
      return { kind: 'list' }
    default:
      return verb === undefined ? 'a command is required' : `unknown command "${verb}"`
  }
}

// ─── Pure helpers ────────────────────────────────────────────────────────────

/** `../sovrium-<slug>`: a sibling of the primary checkout, named after it. */
export const worktreePathFor = (primary: string, slug: string): string =>
  join(dirname(primary), `${basename(primary)}-${slug}`)

/** Paths from `git status --porcelain -z`, with their two-letter status. */
export const parsePorcelainZ = (
  out: string
): readonly { readonly status: string; readonly path: string }[] => {
  const entries = out.split('\0').filter((entry) => entry !== '')
  const parsed: { status: string; path: string }[] = []
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index] ?? ''
    const status = entry.slice(0, 2)
    parsed.push({ status, path: entry.slice(3) })
    // A rename or copy carries its source as the next NUL-separated field.
    if (status.includes('R') || status.includes('C')) index += 1
  }
  return parsed
}

export interface ClobberReport {
  /** Lines the primary checkout has UNCOMMITTED, this worktree lacks, and the merge base lacked: a peer's work. */
  readonly peerLines: readonly string[]
  /** Lines the primary checkout has that the merge base also had: this branch deleted them. */
  readonly ownDeletions: readonly string[]
  /** Lines `main` committed after the merge base: a three-way merge keeps them, nothing to re-apply. */
  readonly landedOnMain: readonly string[]
}

/**
 * The `diff <primary>/<file> <worktree>/<file> | grep '^<'` check, split by the
 * merge base and by what the primary checkout has COMMITTED (`primaryHead`, the
 * file at its HEAD). A line `main` committed after the merge base is not a peer
 * line: the merge that lands this branch is three-way, and a line only one side
 * added is kept (or conflicts, visibly). Reporting it would ask every lane to
 * copy `main`'s new lines into its branch by hand (merge-once rule,
 * `.claude/rules/parallel-gates.md`). What a merge can drop silently is a peer's
 * UNCOMMITTED line in the primary checkout, so that alone is a peer line. A
 * line-set comparison, so a moved line reads as present: it reports what would
 * be lost, not what moved.
 */
export const predictClobber = (
  primary: string,
  worktree: string,
  mergeBase: string | undefined,
  primaryHead?: string
): ClobberReport => {
  const mine = new Set(worktree.split('\n'))
  const before = new Set((mergeBase ?? '').split('\n'))
  const committed = new Set((primaryHead ?? '').split('\n'))
  const missing = [...new Set(primary.split('\n'))].filter(
    (line) => line.trim() !== '' && !mine.has(line)
  )
  const added = missing.filter((line) => !before.has(line))
  return {
    peerLines: added.filter((line) => !committed.has(line)),
    ownDeletions: missing.filter((line) => before.has(line)),
    landedOnMain: added.filter((line) => committed.has(line)),
  }
}

/** A name free of collisions in `dir`: `name`, else `name-<suffix>`, `name-<suffix>-2`… */
export const freeName = (taken: ReadonlySet<string>, name: string, suffix: string): string => {
  if (!taken.has(name)) return name
  for (let n = 1; ; n += 1) {
    const candidate = n === 1 ? `${name}-${suffix}` : `${name}-${suffix}-${n}`
    if (!taken.has(candidate)) return candidate
  }
}

// ─── git ─────────────────────────────────────────────────────────────────────

const run = (argv: readonly string[], cwd: string, timeout = 10 * 60_000) =>
  spawn(argv, { cwd, throwOnError: false, timeout, env: getExtendedEnv() }).pipe(
    Effect.catch((error) =>
      Effect.succeed({ exitCode: 1, stdout: '', stderr: String(error), duration: 0, signal: null })
    )
  )

const gitRaw = (args: readonly string[], cwd: string) =>
  git(args, { cwd, throwOnError: false, timeout: 60_000 }).pipe(
    Effect.map((r) => (r.exitCode === 0 ? r.stdout : undefined)),
    // effect-swallow: an unanswered git question reads as undefined, and every caller refuses on it (no repository, no branch, no merge base)
    Effect.orElseSucceed(() => undefined)
  )

const gitOk = (args: readonly string[], cwd: string) =>
  run(['git', ...args], cwd, 60_000).pipe(Effect.map((r) => r.exitCode === 0))

interface Layout {
  readonly primary: string
  readonly worktrees: readonly string[]
  /** The registered worktree holding the cwd. */
  readonly current: string | undefined
}

const readLayout = (cwd: string) =>
  Effect.gen(function* () {
    const common = yield* gitRaw(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd)
    const primary = derivePrimaryCheckout(common?.trim())
    if (primary === undefined) return undefined
    const worktrees = parseWorktreeList(
      (yield* gitRaw(['worktree', 'list', '--porcelain'], cwd)) ?? ''
    )
    const layout: Layout = { primary, worktrees, current: owningWorktree(resolve(cwd), worktrees) }
    return layout
  })

const refuse = (message: string) =>
  Effect.sync(() => {
    printStderr(`worktree: ${message}`)
    return 1
  })

const say = (dryRun: boolean, argv: readonly string[], cwd: string): void =>
  printLine(`  ${dryRun ? 'would run' : 'run'}: (cd ${cwd}) ${argv.join(' ')}`)

// ─── new ─────────────────────────────────────────────────────────────────────

const newWorktree = (command: Extract<WorktreeCommand, { kind: 'new' }>, layout: Layout) =>
  Effect.gen(function* () {
    const path = worktreePathFor(layout.primary, command.slug)
    const branch = `${command.type}/${command.slug}`
    if (existsSync(path)) return yield* refuse(`${path} already exists`)
    if (yield* gitOk(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], layout.primary))
      return yield* refuse(`branch ${branch} already exists`)
    const claim = claimHelperPorts(layout.worktrees, layout.primary, command.dryRun)
    if (claim === undefined)
      return yield* refuse(
        `the .env.local of ${layout.worktrees.length} worktrees hold every helper-port block; \`bun run worktree list\` shows which are merged`
      )
    const { ports, release } = claim
    const steps: (readonly [readonly string[], string])[] = [
      [['git', 'worktree', 'add', path, '-b', branch, command.base], layout.primary],
    ]
    if (command.install) steps.push([['bun', 'install', '--frozen-lockfile'], path])
    for (const [index, [argv, where]] of steps.entries()) {
      say(command.dryRun, argv, where)
      if (command.dryRun) continue
      const result = yield* run(argv, where)
      if (result.exitCode !== 0) {
        if (index === 0) release()
        return yield* refuse(`${argv.join(' ')} exited ${result.exitCode}\n${result.stderr}`)
      }
      // Written as soon as the worktree exists, before the minutes-long install,
      // so the next `new` reads this block from the census; then the claim goes.
      if (index === 0) {
        writeFileSync(join(path, '.env.local'), envLocalText(ports))
        release()
      }
    }
    printLine(
      `  ${command.dryRun ? 'would write' : 'wrote'}: ${join(path, '.env.local')} (${HELPER_PORT_KEYS.map((key, i) => `${key}=${ports[i]}`).join(', ')})`
    )
    printLine(
      `Worktree ${command.dryRun ? 'planned' : 'ready'}: ${path} on ${branch} (from ${command.base}).`
    )
    return 0
  })

// ─── adopt ───────────────────────────────────────────────────────────────────

const adopt = (command: Extract<WorktreeCommand, { kind: 'adopt' }>, layout: Layout, cwd: string) =>
  Effect.gen(function* () {
    const here = layout.current
    if (here === undefined || here === layout.primary)
      return yield* refuse('adopt runs inside a linked worktree, never the primary checkout')
    const rels = command.files.map((file) =>
      relative(here, isAbsolute(file) ? file : resolve(cwd, file))
    )
    const outside = rels.filter((rel) => rel.startsWith('..') || isAbsolute(rel))
    if (outside.length > 0) return yield* refuse(`not inside this worktree: ${outside.join(', ')}`)
    const status = parsePorcelainZ(
      (yield* gitRaw(
        ['status', '--porcelain', '-z', '--untracked-files=all', '--', ...rels],
        layout.primary
      )) ?? ''
    )
    const dirtyInPrimary = new Set(status.map((entry) => entry.path))
    const mineDirty = new Set(
      parsePorcelainZ(
        (yield* gitRaw(['status', '--porcelain', '-z', '--', ...rels], here)) ?? ''
      ).map((entry) => entry.path)
    )
    const adopted: string[] = []
    for (const rel of rels) {
      const source = join(layout.primary, rel)
      if (!dirtyInPrimary.has(rel)) {
        printLine(`  skip ${rel}: clean in the primary checkout, the branch already has it`)
        continue
      }
      if (!existsSync(source)) {
        printLine(`  skip ${rel}: deleted in the primary checkout (adopt copies, it never deletes)`)
        continue
      }
      if (mineDirty.has(rel) && !command.force)
        return yield* refuse(`${rel} already has uncommitted edits here; --force overwrites them`)
      mkdirSync(dirname(join(here, rel)), { recursive: true })
      copyFileSync(source, join(here, rel))
      adopted.push(rel)
    }
    if (adopted.length === 0) {
      printLine('Nothing adopted.')
      return 0
    }
    printLine(`Adopted from the primary checkout (${layout.primary}). Say so in the final report:`)
    for (const rel of adopted) printLine(`  - ${rel}`)
    printLine('Before committing, run `bun run worktree predict-clobber`: main may move again.')
    return 0
  })

// ─── predict-clobber ─────────────────────────────────────────────────────────

const showAt = (commit: string, rel: string, cwd: string) =>
  gitRaw(['show', `${commit}:${rel}`], cwd)

const clobber = (base: string | undefined, layout: Layout) =>
  Effect.gen(function* () {
    const here = layout.current
    if (here === undefined || here === layout.primary)
      return yield* refuse('predict-clobber runs inside a linked worktree')
    const change = yield* readLaneChange(here, base)
    if (isLaneChangeRefusal(change)) return yield* refuse(change.refusal)
    // The base a PEER line is measured from is where this branch and the primary
    // checkout's branch last agreed, not the lane's base: a line main still has that
    // this branch's base replaced is history, not a peer's work.
    const primaryHead = ((yield* gitRaw(['rev-parse', 'HEAD'], layout.primary)) ?? '').trim()
    const shared = ((yield* gitRaw(['merge-base', 'HEAD', primaryHead], here)) ?? '').trim()
    if (shared === '')
      return yield* refuse('this branch shares no history with the primary checkout')
    let peers = 0
    // Counted once, on the last line: on a worktree cut from an old base they run
    // to hundreds, which once buried the real peer lines.
    let landed = 0
    for (const rel of change.files) {
      const theirs = join(layout.primary, rel)
      const mine = join(here, rel)
      if (!existsSync(theirs) || !existsSync(mine)) continue
      const report = predictClobber(
        readFileSync(theirs, 'utf8'),
        readFileSync(mine, 'utf8'),
        yield* showAt(shared, rel, here),
        yield* showAt(primaryHead, rel, here)
      )
      landed += report.landedOnMain.length
      if (report.peerLines.length === 0) continue
      printLine(`${rel}:`)
      for (const line of report.peerLines)
        printLine(
          `  < ${line}    (PEER: in the primary checkout, not in your branch, not in the shared ancestor)`
        )
      if (report.ownDeletions.length > 0)
        printLine(
          `  (${report.ownDeletions.length} line(s) your branch or its base replaced (not a peer's))`
        )
      peers += report.peerLines.length
    }
    printLine(
      `Checked ${change.files.length} file(s) touched since ${change.base}, against the primary checkout (shared ancestor ${shared.slice(0, 10)}): ` +
        (peers === 0
          ? 'no peer line would be lost.'
          : `${peers} peer line(s) would be lost; re-apply them before committing.`) +
        (landed === 0
          ? ''
          : ` ${landed} line(s) main committed since your base are not listed: the merge keeps them, nothing to re-apply or merge in.`)
    )
    return peers === 0 ? 0 : 1
  })

// ─── remove ──────────────────────────────────────────────────────────────────

const moveCaptures = (from: string, primary: string, suffix: string): readonly string[] => {
  const source = join(from, 'captures')
  if (!existsSync(source)) return []
  const target = join(primary, 'captures')
  mkdirSync(target, { recursive: true })
  const taken = new Set(readdirSync(target))
  return readdirSync(source).map((entry) => {
    const name = freeName(taken, entry, suffix)
    taken.add(name)
    renameSync(join(source, entry), join(target, name))
    return join(target, name)
  })
}

const remove = (
  command: Extract<WorktreeCommand, { kind: 'remove' }>,
  layout: Layout,
  cwd: string
) =>
  Effect.gen(function* () {
    const named =
      isAbsolute(command.target) || command.target.includes('/')
        ? resolve(cwd, command.target)
        : worktreePathFor(layout.primary, command.target)
    const path = layout.worktrees.find((root) => root === named)
    if (path === undefined) return yield* refuse(`${named} is not a registered worktree`)
    if (path === layout.primary) return yield* refuse('that is the primary checkout')
    if (layout.current !== undefined && isInside(path, resolve(cwd)))
      return yield* refuse('run remove from outside the worktree being removed')
    const dirty = parsePorcelainZ((yield* gitRaw(['status', '--porcelain', '-z'], path)) ?? '')
    if (dirty.length > 0)
      return yield* refuse(
        `${path} holds uncommitted work (${dirty.length} path(s)); commit it or ask its owner. Never removed, --abandon or not.`
      )
    const branch = ((yield* gitRaw(['rev-parse', '--abbrev-ref', 'HEAD'], path)) ?? '').trim()
    const merged = yield* gitOk(['merge-base', '--is-ancestor', 'HEAD', command.into], path)
    if (!merged && !command.abandon)
      return yield* refuse(
        `${branch} is not merged into ${command.into}; pass --abandon only if the work is explicitly abandoned`
      )
    printLine(
      `  ${command.dryRun ? 'would move' : 'move'}: ${join(path, 'captures')}/* -> ${join(layout.primary, 'captures')}/`
    )
    say(command.dryRun, ['git', 'worktree', 'remove', path], layout.primary)
    say(command.dryRun, ['git', 'worktree', 'prune'], layout.primary)
    if (command.dryRun) return 0
    const moved = moveCaptures(path, layout.primary, basename(path))
    for (const entry of moved) printLine(`  moved ${entry}`)
    const removed = yield* run(['git', 'worktree', 'remove', path], layout.primary)
    if (removed.exitCode !== 0)
      return yield* refuse(`git worktree remove refused:\n${removed.stderr}`)
    yield* run(['git', 'worktree', 'prune'], layout.primary)
    printLine(
      `Removed ${path} (${branch}, ${merged ? `merged into ${command.into}` : 'abandoned'}).`
    )
    return 0
  })

// ─── list ────────────────────────────────────────────────────────────────────

const list = (layout: Layout) =>
  Effect.gen(function* () {
    for (const root of layout.worktrees) {
      const branch = ((yield* gitRaw(['rev-parse', '--abbrev-ref', 'HEAD'], root)) ?? '?').trim()
      const merged =
        root === layout.primary
          ? true
          : yield* gitOk(['merge-base', '--is-ancestor', 'HEAD', 'main'], root)
      const dirty = parsePorcelainZ(
        (yield* gitRaw(['status', '--porcelain', '-z'], root)) ?? ''
      ).length
      const tags = [
        root === layout.primary ? 'primary' : merged ? 'merged' : 'unmerged',
        dirty === 0 ? 'clean' : `${dirty} dirty`,
        ...(root === layout.current ? ['here'] : []),
      ]
      printLine(`${root}  ${branch}  [${tags.join(', ')}]`)
    }
    return 0
  })

if (import.meta.main) {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    printLine(USAGE)
    process.exit(0)
  }
  const parsed = parseWorktreeArgs(process.argv.slice(2))
  if (typeof parsed === 'string') {
    printStderr(`worktree: ${parsed}\n${USAGE}`)
    process.exit(2)
  }
  const command = parsed
  const cwd = process.cwd()
  const program = Effect.gen(function* () {
    const layout = yield* readLayout(cwd)
    if (layout === undefined)
      return yield* refuse('not inside a git repository with a .git directory')
    switch (command.kind) {
      case 'new':
        return yield* newWorktree(command, layout)
      case 'adopt':
        return yield* adopt(command, layout, cwd)
      case 'predict-clobber':
        return yield* clobber(command.base, layout)
      case 'remove':
        return yield* remove(command, layout, cwd)
      case 'list':
        return yield* list(layout)
    }
  })
  process.exit(await Effect.runPromise(program.pipe(Effect.provide(CommandServiceLive))))
}
