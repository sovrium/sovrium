#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * SubagentStart hook: tell a subagent where it is standing. Wired in
 * `.claude/settings.json` with an empty matcher (every agent type).
 *
 * WHY THIS EXISTS
 *   A subagent briefed with `../sovrium-<slug>` still starts with the primary
 *   checkout as its cwd, and nothing in its context says so; the first relative
 *   path or `git add` then lands in the tree every other agent uses. A second
 *   recurring cost is the machine lock: an agent that does not know a peer's
 *   quality run holds it starts a gate and waits without knowing why.
 *
 * WHAT IT INJECTS (`additionalContext`, under 400 characters, no file contents)
 *   One block: the subagent's cwd, whether that is the PRIMARY checkout or a
 *   linked worktree and on which branch, and the machine-lock holder if any
 *   (`scripts/lib/quality-lock.ts`), or that a contributor's clone takes none.
 *
 * FAIL-OPEN CONTRACT
 *   Unparseable stdin or git not answering: silence (no context, never a block;
 *   SubagentStart cannot block anyway). Always exits 0.
 *
 * ESCAPE HATCH
 *   `SOVRIUM_DISABLE_SUBAGENT_CONTEXT=1` in the environment Claude Code was
 *   started with, or delete the `SubagentStart` block from `.claude/settings.json`.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readCheckoutRole, usesMachineLock } from '../lib/checkout-role'
import {
  QUALITY_LOCK_HOLDER_FILE,
  parseQualityLockHolder,
  readGitCommonDir,
  resolveQualityLockDir,
} from '../lib/quality-lock'
import { gitOutput, readRepoFacts, readString } from '../lib/worktree-facts'
import type { QualityLockHolder } from '../lib/quality-lock'

/** Environment variable that turns this hook into a no-op. */
export const DISABLE_ENV_VAR = 'SOVRIUM_DISABLE_SUBAGENT_CONTEXT'

/** The injected block's ceiling. */
export const MAX_CONTEXT_CHARS = 400

/** The facts the block states. */
export interface StartFacts {
  readonly cwd: string
  readonly where: 'primary' | 'worktree' | 'outside'
  readonly branch: string | undefined
  /** `undefined`: no lock; `'unknown'`: no readable holder; `'unused'`: a contributor's clone takes none. */
  readonly lock: QualityLockHolder | 'unknown' | 'unused' | undefined
}

/** Render the block. Pure; never longer than MAX_CONTEXT_CHARS. */
export const renderContext = (facts: StartFacts): string => {
  const branch = facts.branch === undefined ? 'a detached HEAD' : `branch ${facts.branch}`
  const where =
    facts.where === 'primary'
      ? `the PRIMARY checkout, on ${branch}: write only inside the worktree you create or were handed (CLAUDE.md R2), by absolute path`
      : facts.where === 'worktree'
        ? `a linked worktree, on ${branch}`
        : 'outside any git checkout'
  const lock =
    facts.lock === undefined
      ? 'free'
      : facts.lock === 'unknown'
        ? 'held (holder not yet written)'
        : facts.lock === 'unused'
          ? 'maintainer-only, not taken here'
          : `held by pid ${facts.lock.pid}${facts.lock.command === undefined ? '' : ` (${facts.lock.command})`} since ${facts.lock.startedAt}; heavy gates queue with --wait`
  const text = `Start context (SubagentStart hook): your cwd ${facts.cwd} is ${where}. Machine lock: ${lock}.`
  return text.length <= MAX_CONTEXT_CHARS ? text : `${text.slice(0, MAX_CONTEXT_CHARS - 1)}…`
}

/** Read the facts for `cwd` from disk. */
export const readStartFacts = (cwd: string): StartFacts => {
  const repo = readRepoFacts(cwd)
  const where =
    repo === undefined ? 'outside' : repo.sessionRoot === repo.primary ? 'primary' : 'worktree'
  const branch =
    repo === undefined ? undefined : gitOutput(['symbolic-ref', '--short', '-q', 'HEAD'], cwd)
  const lockDir = repo === undefined ? undefined : resolveQualityLockDir(readGitCommonDir(cwd), cwd)
  const lock = ((): StartFacts['lock'] => {
    if (!usesMachineLock(readCheckoutRole(cwd))) return 'unused'
    if (lockDir === undefined || !existsSync(lockDir)) return undefined
    try {
      return (
        parseQualityLockHolder(readFileSync(join(lockDir, QUALITY_LOCK_HOLDER_FILE), 'utf8')) ??
        'unknown'
      )
    } catch {
      return 'unknown'
    }
  })()
  return { cwd, where, branch, lock }
}

const main = async (): Promise<void> => {
  if (process.env[DISABLE_ENV_VAR] === '1') return
  const payload: unknown = JSON.parse(await Bun.stdin.text())
  const cwd = readString(payload, 'cwd') ?? process.cwd()
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'SubagentStart',
        additionalContext: renderContext(readStartFacts(cwd)),
      },
    })
  )
}

if (import.meta.main) {
  await main().catch(() => undefined)
  process.exit(0)
}
