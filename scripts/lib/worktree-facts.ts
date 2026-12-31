/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Git and worktree facts the harness hooks under `scripts/hooks/` share: where
 * the primary checkout is, which linked worktrees exist, whether a path sits in
 * one, and the per-agent WORKTREE ANCHOR.
 *
 * THE ANCHOR
 *   A subagent briefed with a worktree path (`../sovrium-<slug>`) runs with the
 *   PRIMARY checkout as its cwd, so a guard keyed off the cwd alone cannot tell
 *   it from the router, which writes the primary checkout legitimately. But the
 *   hook payload of a subagent carries `agent_id`, and its own tool calls show
 *   where it works: a `Write`/`Edit` into a linked worktree, or a `Bash` command
 *   that starts with `cd <linked worktree>` or `git -C <linked worktree>`. The
 *   first such call records the worktree as that agent's anchor, keyed by
 *   session and agent id in the system temp directory, and from then on the
 *   guards treat the agent as running in that worktree.
 *
 *   The main conversation carries no `agent_id` and never gets an anchor: it is
 *   the router, and merges, conflict resolution and cleanup happen in the
 *   primary checkout. An anchor whose worktree has since been removed is
 *   ignored.
 *
 *   Every read and write of the anchor fails open: a state directory that cannot
 *   be written means no anchor, which means the guards behave as they did
 *   before the anchor existed.
 */

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { withNoLazyFetch } from './git-env'

/**
 * True when `target` IS `base` or lives underneath it.
 *
 * A bare `startsWith` is wrong here: it would place `/repo-scratch` inside
 * `/repo`. The separator is what makes the boundary real.
 */
export const isInside = (base: string, target: string): boolean => {
  const normalized = base.endsWith(sep) ? base.slice(0, -sep.length) : base
  return target === normalized || target.startsWith(normalized + sep)
}

/**
 * Derive the primary checkout root from `git rev-parse --git-common-dir`.
 *
 * In a linked worktree `--git-dir` points at `.git/worktrees/<name>` while
 * `--git-common-dir` points at the primary checkout's `.git`. Anything that is
 * not a plain `.git` directory (a bare repo, a separate-git-dir layout) is
 * reported as underivable so the caller fails open.
 */
export const derivePrimaryCheckout = (gitCommonDir: string | undefined): string | undefined => {
  if (gitCommonDir === undefined || gitCommonDir === '') return undefined
  const absolute = resolve(gitCommonDir)
  if (basename(absolute) !== '.git') return undefined
  return dirname(absolute)
}

/** Worktree roots from `git worktree list --porcelain`. */
export const parseWorktreeList = (porcelain: string): readonly string[] =>
  porcelain
    .split('\n')
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length).trim())
    .filter((path) => path !== '')

/** Run a git command in `cwd`, returning trimmed stdout or undefined. */
export const gitOutput = (args: readonly string[], cwd: string): string | undefined => {
  try {
    const proc = Bun.spawnSync(['git', ...args], {
      cwd,
      env: withNoLazyFetch(process.env),
      stdout: 'pipe',
      stderr: 'ignore',
    })
    if (proc.exitCode !== 0) return undefined
    const out = proc.stdout.toString().trim()
    return out === '' ? undefined : out
  } catch {
    return undefined
  }
}

/** `realpath` when the path exists, the path itself otherwise (macOS `/tmp` → `/private/tmp`). */
export const realpathOr = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** The repository facts every guard needs, read once per hook run. */
export interface RepoFacts {
  /** `git rev-parse --show-toplevel` of the hook's cwd. */
  readonly sessionRoot: string
  /** The primary checkout. */
  readonly primary: string
  /** Every LINKED worktree (the primary checkout excluded), realpath'd. */
  readonly linkedWorktrees: readonly string[]
}

/** Read the repository facts from `cwd`; undefined when git cannot answer. */
export const readRepoFacts = (cwd: string): RepoFacts | undefined => {
  const top = gitOutput(['rev-parse', '--show-toplevel'], cwd)
  const primary = derivePrimaryCheckout(
    gitOutput(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd)
  )
  if (top === undefined || primary === undefined) return undefined
  const porcelain = gitOutput(['worktree', 'list', '--porcelain'], cwd) ?? ''
  const primaryReal = realpathOr(primary)
  return {
    sessionRoot: realpathOr(top),
    primary: primaryReal,
    linkedWorktrees: parseWorktreeList(porcelain)
      .map(realpathOr)
      .filter((root) => root !== primaryReal),
  }
}

/** The deepest LINKED worktree holding `target`, if any. */
export const linkedWorktreeOf = (
  target: string,
  linkedWorktrees: readonly string[]
): string | undefined =>
  linkedWorktrees
    .filter((root) => isInside(root, target))
    .reduce<string | undefined>(
      (best, root) => (best === undefined || root.length > best.length ? root : best),
      undefined
    )

/**
 * True when `target` is in the primary checkout's own tree: inside the primary
 * checkout and inside no linked worktree (harness worktrees under
 * `.claude/worktrees/` sit inside the primary checkout but are not its tree).
 */
export const isPrimaryTree = (target: string, facts: RepoFacts): boolean =>
  isInside(facts.primary, target) && linkedWorktreeOf(target, facts.linkedWorktrees) === undefined

/** Where the anchors live: one file per session and agent. */
export const anchorFileFor = (
  sessionId: string,
  agentId: string,
  root: string = tmpdir()
): string =>
  join(
    root,
    'sovrium-worktree-anchor',
    createHash('sha256').update(`${sessionId}\u0000${agentId}`).digest('hex').slice(0, 32)
  )

/** Record `worktree` as the agent's anchor. Silently does nothing on failure. */
export const recordAnchor = (
  sessionId: string,
  agentId: string,
  worktree: string,
  root: string = tmpdir()
): void => {
  try {
    const file = anchorFileFor(sessionId, agentId, root)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, worktree)
  } catch {
    // Fail open: no anchor means the guards behave as before.
  }
}

/** The agent's anchor, when it is still a registered linked worktree. */
export const readAnchor = (
  sessionId: string,
  agentId: string,
  linkedWorktrees: readonly string[],
  root: string = tmpdir()
): string | undefined => {
  try {
    const recorded = readFileSync(anchorFileFor(sessionId, agentId, root), 'utf8').trim()
    return linkedWorktrees.includes(recorded) ? recorded : undefined
  } catch {
    return undefined
  }
}

/** Extract a string field from an unknown parsed-JSON value. */
export const readString = (value: unknown, key: string): string | undefined => {
  if (typeof value !== 'object' || value === null) return undefined
  const candidate = (value as Record<string, unknown>)[key]
  return typeof candidate === 'string' && candidate !== '' ? candidate : undefined
}

/** Extract a nested object field from an unknown parsed-JSON value. */
export const readObject = (value: unknown, key: string): unknown => {
  if (typeof value !== 'object' || value === null) return undefined
  return (value as Record<string, unknown>)[key]
}

/** The PreToolUse deny payload, as Claude Code reads it from stdout. */
export const denyPayload = (reason: string): string =>
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  })
