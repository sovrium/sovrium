#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * PreToolUse guard for `.claude/rules/e2e-scope.md`, on `Bash`. Wired in
 * `.claude/settings.json` with matcher `Bash`.
 *
 * WHY THIS EXISTS
 *   `scripts/dev/e2e-run.ts`, the wrapper behind every `test:e2e*` script,
 *   refuses a path-less run and a directory sweep outside `test:e2e:domain`.
 *   Two ways around it are forbidden by the rule alone: calling Playwright
 *   directly, and setting `SOVRIUM_FULL_REGRESSION=1`, which the rule gives to
 *   `release-manager` for its once-per-cut full suite. This hook makes both
 *   mechanical.
 *
 * WHAT IT DENIES (unless the hook payload's `agent_type` is `release-manager`)
 *   - A direct Playwright run: `playwright test` reached through `bunx`, `npx`,
 *     `bun x`, `bun --bun`, `node` or a path to the binary
 *     (`./node_modules/.bin/playwright test`), in any segment of the command,
 *     `sh -c '…'` bodies included.
 *   - Any command that SETS `SOVRIUM_FULL_REGRESSION`: a `NAME=value` prefix,
 *     `export NAME=…`, `env NAME=…`, `declare -x NAME=…`.
 *   The main conversation carries no `agent_type`, so it is denied too: the
 *   rule gives that variable to `release-manager` alone.
 *
 * WHAT IT ALLOWS
 *   `playwright test --list` / `--help` / `-h`, every other Playwright
 *   subcommand (`show-report`, `install`, `codegen`…), the Playwright MCP (not a
 *   `Bash` call), every `bun test:e2e*` script (the wrapper enforces those),
 *   reading the variable (`echo $SOVRIUM_FULL_REGRESSION`, `grep
 *   SOVRIUM_FULL_REGRESSION=`), and any command line it cannot read.
 *
 * FAIL-OPEN CONTRACT
 *   Unparseable stdin or an unreadable command line: allow. Always exits 0.
 *
 * ESCAPE HATCH
 *   `SOVRIUM_DISABLE_E2E_SCOPE_GUARD=1` in the environment Claude Code was
 *   started with, or delete this hook's entry from `.claude/settings.json`.
 */

import { commandName, flattenSegments, unwrapLaunchers } from '../lib/shell-command'
import { denyPayload, readObject, readString } from '../lib/worktree-facts'
import type { Word } from '../lib/shell-command'

/** Environment variable that turns this guard into a no-op. */
export const DISABLE_ENV_VAR = 'SOVRIUM_DISABLE_E2E_SCOPE_GUARD'

/** The agent the rule gives the full suite to. */
export const RELEASE_AGENT = 'release-manager'

export const FULL_REGRESSION_VAR = 'SOVRIUM_FULL_REGRESSION'

/** Words that may stand before `playwright` without being the program run. */
const LAUNCHERS: ReadonlySet<string> = new Set([
  'bunx',
  'npx',
  'pnpx',
  'bun',
  'node',
  'x',
  'exec',
  'dlx',
  'pnpm',
  'yarn',
])

/** Flags that turn `playwright test` into a listing, not a run. */
const NON_RUN_FLAGS: ReadonlySet<string> = new Set(['--list', '--help', '-h'])

/** True when `words` run `playwright test` for real. */
export const isDirectPlaywrightRun = (words: readonly Word[]): boolean => {
  const at = words.findIndex((w) => commandName(w) === 'playwright')
  if (at === -1) return false
  const before = words.slice(0, at)
  if (
    !before.every(
      (w) => !w.dynamic && (w.text.startsWith('-') || LAUNCHERS.has(commandName(w) ?? ''))
    )
  ) {
    return false
  }
  const rest = words.slice(at + 1)
  const sub = rest.find((w) => w.dynamic || !w.text.startsWith('-'))
  if (sub === undefined || sub.dynamic || sub.text !== 'test') return false
  return !rest.some((w) => !w.dynamic && NON_RUN_FLAGS.has(w.text))
}

/** The variable names a segment SETS (prefix, `env`, `export`, `declare -x`). */
export const assignedNames = (
  words: readonly Word[],
  prefixAndEnv: readonly string[]
): readonly string[] => {
  const head = commandName(words[0])
  const declared =
    head === 'export' || head === 'declare' || head === 'typeset' || head === 'readonly'
      ? words
          .slice(1)
          .filter((w) => !w.dynamic && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w.text))
          .map((w) => w.text.slice(0, w.text.indexOf('=')))
      : []
  return [...prefixAndEnv, ...declared]
}

export type ScopeDecision =
  | { readonly kind: 'allow'; readonly reason: string }
  | { readonly kind: 'deny'; readonly reason: string }

/** Fallback for a line the reader cannot tokenise: an assignment at a command position. */
const RAW_ASSIGNMENT = new RegExp(
  `(?:^|[\\s;&|(])(?:export\\s+|env\\s+(?:-\\S+\\s+)*)?${FULL_REGRESSION_VAR}=`
)

/** The whole decision, pure. */
export const decideScope = (command: string, agentType: string | undefined): ScopeDecision => {
  if (agentType === RELEASE_AGENT) return { kind: 'allow', reason: 'release-manager' }
  const who = agentType === undefined ? 'the main conversation' : `agent ${agentType}`
  const fullSuiteDenial: ScopeDecision = {
    kind: 'deny',
    reason:
      `Blocked by the E2E scope guard (.claude/rules/e2e-scope.md): ${FULL_REGRESSION_VAR} is set ` +
      `only by release-manager for the once-per-cut full suite, and ${who} is not it; run ` +
      `\`bun test:e2e -- <spec file> --grep <ID>\` or \`bun test:e2e:domain <dir> --wait\` ` +
      `instead (escape hatch: SOVRIUM_DISABLE_E2E_SCOPE_GUARD=1 in the session environment).`,
  }
  const segments = flattenSegments(command)
  if (segments === undefined) {
    return RAW_ASSIGNMENT.test(command)
      ? fullSuiteDenial
      : { kind: 'allow', reason: 'unreadable command' }
  }
  for (const segment of segments) {
    const { words, envAssignments } = unwrapLaunchers(segment)
    if (assignedNames(words, envAssignments).includes(FULL_REGRESSION_VAR)) return fullSuiteDenial
    if (isDirectPlaywrightRun(words)) {
      return {
        kind: 'deny',
        reason:
          'Blocked by the E2E scope guard (.claude/rules/e2e-scope.md): a direct Playwright run ' +
          'bypasses the path and sweep guards of scripts/dev/e2e-run.ts; run ' +
          '`bun test:e2e -- <spec file> --grep <ID>` while iterating, or ' +
          '`bun test:e2e:domain <dir> --wait` at the end of a change, instead (escape hatch: ' +
          'SOVRIUM_DISABLE_E2E_SCOPE_GUARD=1 in the session environment).',
      }
    }
  }
  return { kind: 'allow', reason: 'no direct Playwright run, no full-regression variable' }
}

/** Map a raw PreToolUse payload to a decision. */
export const decideFromPayload = (payload: unknown): ScopeDecision => {
  if (readString(payload, 'tool_name') !== 'Bash') return { kind: 'allow', reason: 'not Bash' }
  const command = readString(readObject(payload, 'tool_input'), 'command')
  if (command === undefined) return { kind: 'allow', reason: 'no command' }
  return decideScope(command, readString(payload, 'agent_type'))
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
