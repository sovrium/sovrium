#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * PreToolUse guard for rule R2 of the "Agent Routing & Worktree Isolation"
 * standing rule. Wired in `.claude/settings.json` with matcher `Write|Edit`.
 *
 * WHY THIS EXISTS
 *   Under `isolation: "worktree"` an agent's cwd is its worktree, but an
 *   Edit/Write carrying an absolute path into the primary checkout bypasses cwd
 *   entirely and lands in the PRIMARY checkout. For a config
 *   file — eslint.config.ts, tsconfig.json, CLAUDE.md — that silently
 *   reconfigures every other concurrently-running agent's quality gate. The
 *   standing rule's own mitigation ("verify with `git status`") only DETECTS
 *   the misroute after it has landed, and is one-way: a clean worktree proves
 *   the writes went to main, a dirty one proves nothing.
 *
 *   This gate turns that detection into prevention, for the one bug class that
 *   is mechanically decidable: a session whose cwd is a linked worktree writing
 *   to a path inside the primary checkout but outside that worktree.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 *   - It does not enforce R1 (routing/delegation). Whether a task belonged to
 *     another agent is a judgement call; a wrong guess would block legitimate
 *     work, so it is not attempted.
 *   - It does not force a worktree into existence. A session running in the
 *     primary checkout writes freely — merges, conflict resolution and
 *     operational cleanup all legitimately happen there.
 *   - It does not gate Read, Bash, Grep or anything else. `Bash(… > file)` can
 *     still write anywhere; this is a guard, not a sandbox.
 *   - It keys off the session's OWN cwd, not off the worktree an agent was
 *     ASSIGNED. Being handed `../sovrium-<slug>` in a prompt does not move the
 *     session's cwd, so a sub-agent delegated that way runs with the primary
 *     checkout as its cwd and takes the `worktreeRoot === primaryCheckout`
 *     allow below. Only `isolation: "worktree"` actually puts the cwd inside
 *     the worktree and arms the gate. Not fixable here: the payload carries
 *     cwd, tool name and file path, and nothing naming the assigned worktree.
 *
 * FAIL-OPEN CONTRACT
 *   Every ambiguity resolves to ALLOW: unparseable stdin, a missing file path,
 *   git not answering, an unrecognised repository layout, or any thrown error.
 *   Many sessions run concurrently against this repo, and a guard that blocks
 *   writes when it is confused is far more damaging than one that misses a
 *   violation. The process always exits 0; a denial is expressed in the JSON
 *   payload, never in the exit code.
 *
 * ESCAPE HATCH
 *   Set `SOVRIUM_DISABLE_WORKTREE_GUARD=1` in the environment to make this a
 *   no-op, or delete the `PreToolUse` block from `.claude/settings.json`.
 *   Either escape requires no debugging session.
 *
 * PLACEMENT NOTE
 *   Never under `.claude/hooks/`: `.claude/` sits outside `tsconfig.json`'s
 *   `include`, outside Knip's project set, and outside `bun test`'s discovery.
 *   An enforcement gate that no typechecker, linter or test runner covers is the
 *   hazard it was written to prevent, so it lives under `scripts/` where
 *   `bun run quality` sees it.
 */

import { isAbsolute, resolve } from 'node:path'
import {
  isInside,
  isPrimaryTree,
  linkedWorktreeOf,
  readAnchor,
  readObject,
  readRepoFacts,
  readString,
  realpathOr,
  recordAnchor,
} from '../lib/worktree-facts'
import type { RepoFacts } from '../lib/worktree-facts'

/** Environment variable that turns this guard into a no-op. */
export const DISABLE_ENV_VAR = 'SOVRIUM_DISABLE_WORKTREE_GUARD'

/** Tools this guard inspects. Everything else falls straight through.
 *
 * Checked by EXACT name rather than relying on the settings.json matcher:
 * hook matchers are regexes, and `Write|Edit` also matches `NotebookEdit` as a
 * substring. Gating here keeps the contract ("Write/Edit only") true no matter
 * how the matcher is written. */
const GATED_TOOLS: ReadonlySet<string> = new Set(['Write', 'Edit'])

export type GuardDecision =
  | { readonly kind: 'allow'; readonly reason: string }
  | { readonly kind: 'deny'; readonly reason: string }

export type GuardInput = {
  /** `tool_name` from the hook payload. */
  readonly toolName: string
  /** `tool_input.file_path`, if the tool carries one. */
  readonly filePath: string | undefined
  /** Session cwd, used to resolve a relative `filePath`. */
  readonly cwd: string
  /** `git rev-parse --show-toplevel` run in `cwd`; undefined when unavailable. */
  readonly worktreeRoot: string | undefined
  /** Root of the primary checkout; undefined when it cannot be derived. */
  readonly primaryCheckout: string | undefined
}

const allow = (reason: string): GuardDecision => ({ kind: 'allow', reason })

export { derivePrimaryCheckout, isInside } from '../lib/worktree-facts'

/**
 * The whole decision, as a pure function. Every git fact is injected so the
 * rule can be exercised without a filesystem or a repository.
 */
export const decide = (input: GuardInput): GuardDecision => {
  if (!GATED_TOOLS.has(input.toolName)) {
    return allow(`${input.toolName} is not a gated tool`)
  }

  if (input.filePath === undefined || input.filePath === '') {
    return allow('tool input carries no file path')
  }

  // No git context — the session may not even be in a repository. Fail open.
  if (input.worktreeRoot === undefined || input.primaryCheckout === undefined) {
    return allow('git context unavailable')
  }

  const worktreeRoot = resolve(input.worktreeRoot)
  const primaryCheckout = resolve(input.primaryCheckout)

  // The main session legitimately writes to the main checkout: merges,
  // conflict resolution, operational cleanup. Only a session INSIDE a linked
  // worktree can commit the misroute this guard exists to catch.
  if (worktreeRoot === primaryCheckout) {
    return allow('session runs in the primary checkout')
  }

  const target = isAbsolute(input.filePath)
    ? resolve(input.filePath)
    : resolve(input.cwd, input.filePath)

  if (isInside(worktreeRoot, target)) {
    return allow("target is inside the session's own worktree")
  }

  // Scratchpads, /tmp, other repositories — none of this guard's business.
  if (!isInside(primaryCheckout, target)) {
    return allow('target is outside the repository')
  }

  // Harness-spawned worktrees live INSIDE the primary checkout, so a naive
  // prefix test would reject them. Their own writes already passed the
  // worktree check above; what reaches here is one worktree writing into
  // ANOTHER worktree, which is allowed by decision rather than by accident —
  // an orchestrator seeding a child's tree is a legitimate pattern, and the
  // damage class actually observed is writes to the primary checkout's own
  // tracked files, not cross-worktree traffic.
  if (isInside(resolve(primaryCheckout, '.claude', 'worktrees'), target)) {
    return allow('target is another harness worktree')
  }

  return {
    kind: 'deny',
    reason:
      `Blocked by the worktree-isolation guard (CLAUDE.md rule R2). This session runs in the ` +
      `worktree ${worktreeRoot}, but ${target} is in the primary checkout — a write there ` +
      `changes the tree every other concurrent agent is working in. Re-target the path inside ` +
      `your worktree (${worktreeRoot}), and if you genuinely need the primary checkout, say so ` +
      `and let the maintainer apply it. Set ${DISABLE_ENV_VAR}=1 to disable this guard.`,
  }
}

/**
 * The anchored rule, for a SUBAGENT whose cwd is the primary checkout (the
 * delegation pattern: briefed with `../sovrium-<slug>`, cwd unchanged). Pure:
 * the facts and the recorded anchor are injected.
 *
 *   - A write into a linked worktree RECORDS that worktree as the agent's anchor
 *     (`record`), and is allowed.
 *   - Once anchored, a write into the primary checkout's own tree is denied, as
 *     it would be from a session whose cwd were that worktree. No folder of the
 *     primary checkout is exempt.
 */
export const decideAnchored = (input: {
  readonly target: string
  readonly facts: RepoFacts
  readonly anchor: string | undefined
}): GuardDecision & { readonly record?: string } => {
  const linked = linkedWorktreeOf(input.target, input.facts.linkedWorktrees)
  if (linked !== undefined)
    return { ...allow('target is inside a linked worktree'), record: linked }
  if (input.anchor === undefined) return allow('agent has no worktree anchor')
  if (!isPrimaryTree(input.target, input.facts))
    return allow('target is outside the primary checkout')
  return {
    kind: 'deny',
    reason:
      `Blocked by the worktree-isolation guard (CLAUDE.md rule R2). This agent works in the ` +
      `worktree ${input.anchor}, but ${input.target} is in the primary checkout. Write the same ` +
      `path under ${input.anchor} instead. Set ${DISABLE_ENV_VAR}=1 to disable this guard.`,
  }
}

/**
 * Map a raw PreToolUse payload to a decision, resolving git facts from disk.
 * Exported for the end-to-end test; the CLI below is a thin wrapper.
 */
export const decideFromPayload = (
  payload: unknown,
  options: { readonly stateRoot?: string } = {}
): GuardDecision => {
  const toolName = readString(payload, 'tool_name')
  if (toolName === undefined) return allow('payload carries no tool_name')

  const filePath = readString(readObject(payload, 'tool_input'), 'file_path')
  const cwd = readString(payload, 'cwd') ?? process.cwd()
  const facts = readRepoFacts(cwd)

  const sessionId = readString(payload, 'session_id')
  const agentId = readString(payload, 'agent_id')
  if (
    GATED_TOOLS.has(toolName) &&
    filePath !== undefined &&
    facts !== undefined &&
    sessionId !== undefined &&
    agentId !== undefined &&
    facts.sessionRoot === facts.primary
  ) {
    const target = realpathOr(isAbsolute(filePath) ? resolve(filePath) : resolve(cwd, filePath))
    const anchored = decideAnchored({
      target,
      facts,
      anchor: readAnchor(sessionId, agentId, facts.linkedWorktrees, options.stateRoot),
    })
    if (anchored.record !== undefined) {
      recordAnchor(sessionId, agentId, anchored.record, options.stateRoot)
    }
    return { kind: anchored.kind, reason: anchored.reason }
  }

  return decide({
    toolName,
    filePath,
    cwd,
    worktreeRoot: facts?.sessionRoot,
    primaryCheckout: facts?.primary,
  })
}

const main = async (): Promise<void> => {
  if (process.env[DISABLE_ENV_VAR] === '1') return

  const raw = await Bun.stdin.text()
  const payload: unknown = JSON.parse(raw)
  const decision = decideFromPayload(payload)
  if (decision.kind === 'allow') return

  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: decision.reason,
      },
    })
  )
}

if (import.meta.main) {
  // Silence is the allow signal, and exit 0 is unconditional: a guard that
  // errors must never be the reason a session cannot write a file.
  await main().catch(() => undefined)
  process.exit(0)
}
