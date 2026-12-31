#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * PreToolUse guard for the wait-loop ban of `.claude/rules/parallel-gates.md`,
 * on `Bash`. Wired in `.claude/settings.json` with matcher `Bash`.
 *
 * WHY THIS EXISTS
 *   `until grep -q "^EXIT" <log>; do sleep 15; done` never ends
 *   when the watched run ends another way and the line never comes: the shell
 *   runs for days, and the harness shows a finished agent as "waiting on a
 *   shell". This hook bans the loop, whatever it checks.
 *
 * THE RULE
 *   Deny a command line in which a `while` or `until` loop opens and a `sleep`
 *   runs at or after it. The condition does not matter (`grep`, `rg`, `test`,
 *   `[`, `curl`, `true`): an unbounded loop that sleeps is a wait loop.
 *   A `for` loop is bounded by its list, so `for i in $(seq 1 N); do …; sleep
 *   1; done` is ALLOWED: that is the shape of a short retry typed inline.
 *   Read in place: `sh|bash|zsh -c '…'` bodies, `eval` with static arguments,
 *   and a here-document fed to `sh|bash|zsh` (`bash <<'EOF' … EOF`).
 *
 * WHAT IT ALLOWS
 *   A script being RUN (`bun run scripts/…`, `bash scripts/x.sh`): its loops
 *   are not on the command line. `--wait` flags, a plain `sleep`, a
 *   `while read -r` loop with no `sleep`, and any line it cannot read.
 *
 * WHAT IT CANNOT CATCH
 *   An `eval` or `sh -c` of a dynamic string (`eval "$CMD"`), a loop inside a
 *   script file written first and then run, a loop in another language
 *   (`python -c`, `bun -e` with `setTimeout`), `watch`, and the Monitor tool
 *   (not a `Bash` call). A `while`/`until` loop followed later on the same line
 *   by an unrelated `sleep` is denied (a false positive, accepted: rare).
 *
 * FAIL-OPEN CONTRACT
 *   Unparseable stdin or an unreadable command line: allow. Always exits 0.
 *
 * ESCAPE HATCH
 *   `SOVRIUM_DISABLE_WAIT_LOOP_GUARD=1` in the environment Claude Code was
 *   started with, or delete this hook's entry from `.claude/settings.json`.
 */

import { commandName, flattenSegments, unwrapLaunchers } from '../lib/shell-command'
import { denyPayload, readObject, readString } from '../lib/worktree-facts'
import type { Segment } from '../lib/shell-command'

/** Environment variable that turns this guard into a no-op. */
export const DISABLE_ENV_VAR = 'SOVRIUM_DISABLE_WAIT_LOOP_GUARD'

const SHELLS: ReadonlySet<string> = new Set(['sh', 'bash', 'zsh'])

/** How deep `eval` and here-document bodies are read. */
const MAX_DEPTH = 3

export type WaitLoopDecision =
  | { readonly kind: 'allow'; readonly reason: string }
  | { readonly kind: 'deny'; readonly reason: string }

export const DENY_REASON =
  'Blocked by the wait-loop guard (.claude/rules/parallel-gates.md): never write a loop that ' +
  'sleeps and checks (`until … sleep`, `while … sleep`), on a process, a log file, an output ' +
  'file or a port: when the line it waits for never comes it runs for days and makes finished ' +
  'work look unfinished. Wait one of three ways: the tool’s own `--wait` flag; the command run ' +
  'in the foreground; or the command run as a background task (`run_in_background`), whose ' +
  'completion re-invokes you. A short retry is a bounded `for i in $(seq 1 N); do …; sleep 1; ' +
  'done`. (Escape hatch: SOVRIUM_DISABLE_WAIT_LOOP_GUARD=1 in the session environment.)'

/**
 * Every segment of `command`, with `sh -c` bodies (via `flattenSegments`),
 * static `eval` arguments and shell-fed here-documents parsed in place.
 * `undefined` when any level cannot be read.
 */
export const expandSegments = (command: string, depth = 0): readonly Segment[] | undefined => {
  const segments = flattenSegments(command)
  if (segments === undefined) return undefined
  if (depth >= MAX_DEPTH) return segments
  const out: Segment[] = []
  for (const segment of segments) {
    const { words } = unwrapLaunchers(segment)
    const head = commandName(words[0])
    const evalBody =
      head === 'eval' && words.length > 1 && words.slice(1).every((w) => !w.dynamic)
        ? words
            .slice(1)
            .map((w) => w.text)
            .join(' ')
        : undefined
    const heredocBody =
      head !== undefined && SHELLS.has(head)
        ? segment.redirects.find((r) => r.heredoc !== undefined)?.heredoc
        : undefined
    const inner = evalBody ?? heredocBody
    if (inner === undefined) {
      out.push(segment)
      continue
    }
    const nested = expandSegments(inner, depth + 1)
    if (nested === undefined) return undefined
    out.push(segment, ...nested)
  }
  return out
}

/** True when a `while`/`until` loop opens and a `sleep` runs at or after it. */
export const hasWaitLoop = (segments: readonly Segment[]): boolean => {
  const opens = segments.findIndex((s) => s.keywords.some((k) => k === 'while' || k === 'until'))
  if (opens === -1) return false
  return segments.slice(opens).some((s) => commandName(unwrapLaunchers(s).words[0]) === 'sleep')
}

/** The whole decision, pure. */
export const decideWaitLoop = (command: string): WaitLoopDecision => {
  const segments = expandSegments(command)
  if (segments === undefined) return { kind: 'allow', reason: 'unreadable command' }
  return hasWaitLoop(segments)
    ? { kind: 'deny', reason: DENY_REASON }
    : { kind: 'allow', reason: 'no while/until loop that sleeps' }
}

/** Map a raw PreToolUse payload to a decision. */
export const decideFromPayload = (payload: unknown): WaitLoopDecision => {
  if (readString(payload, 'tool_name') !== 'Bash') return { kind: 'allow', reason: 'not Bash' }
  const command = readString(readObject(payload, 'tool_input'), 'command')
  if (command === undefined) return { kind: 'allow', reason: 'no command' }
  return decideWaitLoop(command)
}

const main = async (): Promise<void> => {
  if (process.env[DISABLE_ENV_VAR] === '1') return
  const payload: unknown = JSON.parse(await Bun.stdin.text())
  const decision = decideFromPayload(payload)
  if (decision.kind === 'deny') process.stdout.write(denyPayload(decision.reason))
}

if (import.meta.main) {
  await main().catch(() => undefined)
  process.exit(0)
}
