#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * PreToolUse guard for rule R2, on `Bash`. The sibling of
 * `enforce-worktree-isolation.ts` (which gates `Write`/`Edit`), wired in
 * `.claude/settings.json` with matcher `Bash`.
 *
 * WHY THIS EXISTS
 *   `Bash`'s cwd resets to the primary checkout between calls, so a relative
 *   path, a redirection or a `git -C <primary>` in a command an agent believes
 *   it runs in its worktree lands in the tree every other agent is using. The
 *   `Write`/`Edit` guard cannot see any of it.
 *
 * WHAT IT DENIES
 *   From an agent that works in a linked worktree, a command that provably
 *   writes in the primary checkout's own tree:
 *     - a redirection (`>`, `>>`, `2>`, `&>`, `>|`) to a path there;
 *     - `tee`, `cp`/`install`/`ln` destinations, `mv` sources and destination,
 *       `rm`/`rmdir`/`mkdir`/`touch`/`truncate`/`unlink` operands, `sed -i`
 *       files, there;
 *     - `git` with a mutating subcommand (`add`, `commit`, `merge`, `reset`,
 *       `checkout`, `restore`, `stash`…) whose repository is the primary
 *       checkout, by `-C` or by a preceding `cd`.
 *   Relative paths are resolved against the directory each command runs in,
 *   following `cd`/`pushd` through `&&`, `;` and subshells, and `sh -c '…'`
 *   bodies are read too.
 *
 *   "Works in a linked worktree" means either the hook's cwd is one, or (for a
 *   subagent, whose cwd is the primary checkout when it was merely BRIEFED with
 *   a worktree path) the agent has a worktree anchor: see
 *   `scripts/lib/worktree-facts.ts`. A command whose first step is
 *   `cd <linked worktree>` or that runs `git -C <linked worktree>` records it.
 *
 * WHAT IT ALLOWS
 *   Everything it cannot prove: read-only commands, a write whose path holds a
 *   variable, a glob or a substitution, a relative path after a `cd` it could
 *   not follow, programs whose writes it does not model (`bun`, `prettier
 *   --write`, `python`, `perl -i`, `rsync`, `tar`, `curl -o`, `find -delete`,
 *   `xargs`, `eval`), `git worktree …` (worktree creation happens from the
 *   primary checkout), and every command of the main conversation (no
 *   `agent_id`, cwd = primary checkout), which is the router.
 *
 * FAIL-OPEN CONTRACT
 *   Unparseable stdin, a command line the reader in `scripts/lib/shell-command.ts`
 *   cannot tokenise, git not answering: all allow. The process always exits 0;
 *   a denial is the JSON payload on stdout.
 *
 * ESCAPE HATCH
 *   `SOVRIUM_DISABLE_BASH_WORKTREE_GUARD=1` in the environment Claude Code was
 *   started with (a prefix on the command itself does not reach the hook), or
 *   delete this hook's entry from `.claude/settings.json`.
 */

import { isAbsolute, resolve } from 'node:path'
import {
  commandName,
  flattenSegments,
  gitInvocation,
  locateSegments,
  unwrapLaunchers,
} from '../lib/shell-command'
import {
  denyPayload,
  isPrimaryTree,
  linkedWorktreeOf,
  readAnchor,
  readObject,
  readRepoFacts,
  readString,
  realpathOr,
  recordAnchor,
} from '../lib/worktree-facts'
import type { LocatedSegment, Word } from '../lib/shell-command'
import type { RepoFacts } from '../lib/worktree-facts'

/** Environment variable that turns this guard into a no-op. */
export const DISABLE_ENV_VAR = 'SOVRIUM_DISABLE_BASH_WORKTREE_GUARD'

/** `git` subcommands that change a checkout's working tree, index or HEAD. */
const MUTATING_GIT: ReadonlySet<string> = new Set([
  'add',
  'am',
  'apply',
  'checkout',
  'cherry-pick',
  'clean',
  'commit',
  'merge',
  'mv',
  'pull',
  'rebase',
  'reset',
  'restore',
  'revert',
  'rm',
  'stash',
  'switch',
])

/** `git stash` subcommands that only read. */
const READ_ONLY_STASH: ReadonlySet<string> = new Set(['list', 'show'])

/** Commands every operand of which is written (created, changed or removed). */
const ALL_OPERANDS: ReadonlySet<string> = new Set([
  'rm',
  'rmdir',
  'mkdir',
  'touch',
  'truncate',
  'unlink',
  'tee',
  'mv',
])

/** Commands whose LAST operand (or `-t DIR`) is the destination. */
const DESTINATION_LAST: ReadonlySet<string> = new Set(['cp', 'install', 'ln'])

/** Options of the modelled commands that consume the next word. */
const VALUE_OPTIONS: Readonly<Record<string, ReadonlySet<string>>> = {
  truncate: new Set(['-s', '--size', '-r', '--reference']),
  install: new Set(['-m', '--mode', '-o', '--owner', '-g', '--group', '-S', '--suffix']),
  mkdir: new Set(['-m', '--mode']),
  touch: new Set(['-t', '-d', '-r', '--date', '--reference']),
  cp: new Set(['-S', '--suffix']),
  mv: new Set(['-S', '--suffix']),
  ln: new Set(['-S', '--suffix']),
}

export interface WriteTarget {
  /** Absolute path the command writes. */
  readonly path: string
  /** What writes it, for the denial message. */
  readonly via: string
}

/** Positional operands and the `-t DIR` value, options removed. */
const operands = (
  name: string,
  args: readonly Word[]
): { readonly positional: readonly Word[]; readonly targetDir: Word | undefined } => {
  const positional: Word[] = []
  let targetDir: Word | undefined
  let endOfOptions = false
  const consumes = VALUE_OPTIONS[name] ?? new Set<string>()
  for (let k = 0; k < args.length; k += 1) {
    const w = args[k]!
    if (!endOfOptions && !w.dynamic && w.text === '--') {
      endOfOptions = true
      continue
    }
    if (!endOfOptions && !w.dynamic && w.text.startsWith('-') && w.text !== '-') {
      if (w.text === '-t' || w.text === '--target-directory') {
        targetDir = args[k + 1]
        k += 1
      } else if (w.text.startsWith('--target-directory=')) {
        targetDir = { text: w.text.slice('--target-directory='.length), dynamic: false }
      } else if (consumes.has(w.text)) {
        k += 1
      }
      continue
    }
    positional.push(w)
  }
  return { positional, targetDir }
}

/** The files `sed -i` edits: the operands after the script. */
const sedInPlaceFiles = (args: readonly Word[]): readonly Word[] | undefined => {
  const inPlace = args.some(
    (w) => !w.dynamic && (/^-[a-zA-Z]*i/.test(w.text) || w.text.startsWith('--in-place'))
  )
  if (!inPlace) return undefined
  let scriptGiven = false
  const files: Word[] = []
  for (let k = 0; k < args.length; k += 1) {
    const w = args[k]!
    if (
      !w.dynamic &&
      (w.text === '-e' || w.text === '-f' || w.text === '--expression' || w.text === '--file')
    ) {
      scriptGiven = true
      k += 1
      continue
    }
    if (!w.dynamic && w.text === '-i') {
      // BSD sed (macOS) reads the next word as the backup suffix: `-i ''`, `-i .bak`.
      const suffix = args[k + 1]
      if (
        suffix !== undefined &&
        !suffix.dynamic &&
        (suffix.text === '' || suffix.text.startsWith('.'))
      )
        k += 1
      continue
    }
    if (!w.dynamic && w.text.startsWith('-') && w.text !== '-') continue
    if (!scriptGiven) {
      scriptGiven = true
      continue
    }
    files.push(w)
  }
  return files
}

/** Every path one located segment provably writes. */
export const writeTargets = (located: LocatedSegment): readonly WriteTarget[] => {
  const { segment, cwd } = located
  const toPath = (w: Word | undefined): string | undefined => {
    if (w === undefined || w.dynamic || w.text === '' || w.text === '-') return undefined
    if (isAbsolute(w.text)) return resolve(w.text)
    return cwd === undefined ? undefined : resolve(cwd, w.text)
  }
  const out: WriteTarget[] = []
  const push = (w: Word | undefined, via: string): void => {
    const path = toPath(w)
    if (path !== undefined && !path.startsWith('/dev/')) out.push({ path, via })
  }

  for (const redirect of segment.redirects) {
    if (/^(\d*|&)(>|>>|>\|)$/.test(redirect.op)) push(redirect.target, `redirection ${redirect.op}`)
  }

  const { words } = unwrapLaunchers(segment)
  const name = commandName(words[0])
  if (name === undefined) return out
  const args = words.slice(1)

  if (ALL_OPERANDS.has(name)) {
    const { positional, targetDir } = operands(name, args)
    for (const w of positional) push(w, name)
    push(targetDir, name)
    return out
  }
  if (DESTINATION_LAST.has(name)) {
    const { positional, targetDir } = operands(name, args)
    if (targetDir !== undefined) push(targetDir, name)
    else if (positional.length >= 2) push(positional[positional.length - 1], name)
    return out
  }
  if (name === 'sed') {
    for (const w of sedInPlaceFiles(args) ?? []) push(w, 'sed -i')
    return out
  }
  if (name === 'git') {
    const invocation = gitInvocation(args, cwd)
    if (invocation?.repo === undefined || invocation.sub === undefined) return out
    if (!MUTATING_GIT.has(invocation.sub)) return out
    const stashSub = invocation.rest[0]
    if (
      invocation.sub === 'stash' &&
      stashSub !== undefined &&
      READ_ONLY_STASH.has(stashSub.text)
    ) {
      return out
    }
    out.push({ path: invocation.repo, via: `git ${invocation.sub}` })
  }
  return out
}

/**
 * The linked worktree a command shows the agent working in: its first step is
 * `cd <linked worktree>`, or it runs `git -C <linked worktree>`.
 */
export const worktreeEvidence = (
  located: readonly LocatedSegment[],
  facts: RepoFacts
): string | undefined => {
  const inLinked = (path: string | undefined): string | undefined =>
    path === undefined ? undefined : linkedWorktreeOf(realpathOr(path), facts.linkedWorktrees)
  const second = located[1]
  if (second !== undefined) {
    const first = unwrapLaunchers(located[0]!.segment).words
    const cdName = commandName(first[0])
    if ((cdName === 'cd' || cdName === 'pushd') && second.cwd !== undefined) {
      const found = inLinked(second.cwd)
      if (found !== undefined) return found
    }
  }
  for (const { segment, cwd } of located) {
    const { words } = unwrapLaunchers(segment)
    if (commandName(words[0]) !== 'git') continue
    if (!words.some((w) => !w.dynamic && w.text === '-C')) continue
    const found = inLinked(gitInvocation(words.slice(1), cwd)?.repo)
    if (found !== undefined) return found
  }
  return undefined
}

export type BashDecision =
  | { readonly kind: 'allow'; readonly reason: string; readonly record?: string }
  | { readonly kind: 'deny'; readonly reason: string; readonly record?: string }

/**
 * The whole decision, pure: the git facts and the recorded anchor are
 * injected. `record` names a worktree to store as the agent's anchor.
 */
export const decideBash = (input: {
  readonly command: string
  readonly cwd: string
  readonly facts: RepoFacts
  /** True when the payload carries `agent_id` (a subagent). */
  readonly isSubagent: boolean
  /** The subagent's recorded anchor, if any. */
  readonly anchor: string | undefined
}): BashDecision => {
  const segments = flattenSegments(input.command)
  if (segments === undefined)
    return { kind: 'allow', reason: 'command could not be read with certainty' }
  const located = locateSegments(segments, input.cwd, (base, path) => resolve(base, path))

  const cwdMode = input.facts.sessionRoot !== input.facts.primary
  const evidence = !cwdMode && input.isSubagent ? worktreeEvidence(located, input.facts) : undefined
  const record = evidence !== undefined && evidence !== input.anchor ? evidence : undefined
  const anchor = cwdMode ? input.facts.sessionRoot : (evidence ?? input.anchor)
  const recorded = record === undefined ? {} : { record }
  if (anchor === undefined) return { kind: 'allow', reason: 'no worktree anchor', ...recorded }

  for (const segment of located) {
    for (const target of writeTargets(segment)) {
      const path = realpathOr(target.path)
      if (!isPrimaryTree(path, input.facts)) continue
      return {
        kind: 'deny',
        reason:
          `Blocked by the Bash worktree guard (CLAUDE.md rule R2): ${target.via} writes ${path}, ` +
          `in the primary checkout, while this agent works in ${anchor}; run it against the same ` +
          `path under ${anchor} instead (escape hatch: ${DISABLE_ENV_VAR}=1 in the environment ` +
          `Claude Code was started with).`,
        ...recorded,
      }
    }
  }
  return { kind: 'allow', reason: 'no write into the primary checkout', ...recorded }
}

/** Map a raw PreToolUse payload to a decision, resolving git facts from disk. */
export const decideFromPayload = (
  payload: unknown,
  options: { readonly stateRoot?: string } = {}
): BashDecision => {
  if (readString(payload, 'tool_name') !== 'Bash') return { kind: 'allow', reason: 'not Bash' }
  const command = readString(readObject(payload, 'tool_input'), 'command')
  if (command === undefined) return { kind: 'allow', reason: 'no command' }
  const cwd = readString(payload, 'cwd') ?? process.cwd()
  const facts = readRepoFacts(cwd)
  if (facts === undefined) return { kind: 'allow', reason: 'git context unavailable' }

  const sessionId = readString(payload, 'session_id')
  const agentId = readString(payload, 'agent_id')
  const canAnchor = sessionId !== undefined && agentId !== undefined
  const decision = decideBash({
    command,
    cwd,
    facts,
    isSubagent: canAnchor,
    anchor: canAnchor
      ? readAnchor(sessionId, agentId, facts.linkedWorktrees, options.stateRoot)
      : undefined,
  })
  if (canAnchor && decision.record !== undefined) {
    recordAnchor(sessionId, agentId, decision.record, options.stateRoot)
  }
  return decision
}

const main = async (): Promise<void> => {
  if (process.env[DISABLE_ENV_VAR] === '1') return
  const payload: unknown = JSON.parse(await Bun.stdin.text())
  const decision = decideFromPayload(payload)
  if (decision.kind === 'deny') process.stdout.write(denyPayload(decision.reason))
}

if (import.meta.main) {
  // Silence is the allow signal, and exit 0 is unconditional: a guard that
  // errors must never be the reason a session cannot run a command.
  await main().catch(() => undefined)
  process.exit(0)
}
