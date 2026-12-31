#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Tests for the PreToolUse worktree-isolation guard.
 *
 * Two layers, because they fail differently:
 *
 *   1. `decide()` — the pure rule, exercised with injected git facts. Fast,
 *      exhaustive, no filesystem.
 *   2. End-to-end — the script spawned against a REAL throwaway repository with
 *      a REAL linked worktree, driven through stdin exactly as the harness
 *      drives it. This is what proves the git resolution, the JSON contract,
 *      and the fail-open behaviour, none of which the pure function can show.
 */

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  DISABLE_ENV_VAR,
  decide,
  decideAnchored,
  derivePrimaryCheckout,
  isInside,
} from './enforce-worktree-isolation'

const PRIMARY = '/Users/dev/sovrium'
const WORKTREE = '/Users/dev/sovrium-slug'
const HARNESS_WORKTREE = '/Users/dev/sovrium/.claude/worktrees/agent-abc'

const inWorktree = (filePath: string, worktreeRoot = WORKTREE) => ({
  toolName: 'Write',
  filePath,
  cwd: worktreeRoot,
  worktreeRoot,
  primaryCheckout: PRIMARY,
})

describe('isInside', () => {
  test('matches the base itself and its descendants', () => {
    expect(isInside('/repo', '/repo')).toBe(true)
    expect(isInside('/repo', '/repo/src/index.ts')).toBe(true)
  })

  test('does not match a sibling that merely shares a prefix', () => {
    // The bug a bare startsWith() would introduce.
    expect(isInside('/repo', '/repo-scratch/file.ts')).toBe(false)
    expect(isInside('/repo', '/repository/file.ts')).toBe(false)
  })

  test('tolerates a trailing separator on the base', () => {
    expect(isInside('/repo/', '/repo/src/index.ts')).toBe(true)
  })
})

describe('derivePrimaryCheckout', () => {
  test('takes the parent of a plain .git directory', () => {
    expect(derivePrimaryCheckout('/Users/dev/sovrium/.git')).toBe('/Users/dev/sovrium')
  })

  test('reports underivable for anything that is not a .git directory', () => {
    expect(derivePrimaryCheckout('/Users/dev/bare-repo.git')).toBeUndefined()
    expect(derivePrimaryCheckout('')).toBeUndefined()
    expect(derivePrimaryCheckout(undefined)).toBeUndefined()
  })
})

describe('decide — the five required cases', () => {
  test('main session writing to the main checkout is ALLOWED', () => {
    const decision = decide({
      toolName: 'Write',
      filePath: `${PRIMARY}/eslint.config.ts`,
      cwd: PRIMARY,
      worktreeRoot: PRIMARY,
      primaryCheckout: PRIMARY,
    })
    expect(decision.kind).toBe('allow')
    expect(decision.reason).toContain('primary checkout')
  })

  test('worktree session writing inside its own worktree is ALLOWED', () => {
    expect(decide(inWorktree(`${WORKTREE}/eslint.config.ts`)).kind).toBe('allow')
  })

  test('worktree session writing to the main checkout is DENIED', () => {
    const decision = decide(inWorktree(`${PRIMARY}/eslint.config.ts`))
    expect(decision.kind).toBe('deny')
    expect(decision.reason).toContain(WORKTREE)
    expect(decision.reason).toContain(DISABLE_ENV_VAR)
  })

  test('a harness worktree under .claude/worktrees/ is ALLOWED', () => {
    // Its own writes (cwd === that worktree).
    expect(decide(inWorktree(`${HARNESS_WORKTREE}/src/x.ts`, HARNESS_WORKTREE)).kind).toBe('allow')
    // And another worktree writing into it — allowed by decision, see the
    // implementation comment.
    const crossWrite = decide(inWorktree(`${HARNESS_WORKTREE}/src/x.ts`))
    expect(crossWrite.kind).toBe('allow')
    expect(crossWrite.reason).toContain('harness worktree')
  })

  test('missing git context fails OPEN', () => {
    expect(
      decide({ ...inWorktree(`${PRIMARY}/eslint.config.ts`), worktreeRoot: undefined }).kind
    ).toBe('allow')
    expect(
      decide({ ...inWorktree(`${PRIMARY}/eslint.config.ts`), primaryCheckout: undefined }).kind
    ).toBe('allow')
  })
})

describe('decide — scope', () => {
  test('only Write and Edit are gated', () => {
    const violation = inWorktree(`${PRIMARY}/eslint.config.ts`)
    expect(decide({ ...violation, toolName: 'Edit' }).kind).toBe('deny')
    // NotebookEdit contains "Edit" and would match a `Write|Edit` regex
    // matcher; the exact-name check keeps it out.
    expect(decide({ ...violation, toolName: 'NotebookEdit' }).kind).toBe('allow')
    expect(decide({ ...violation, toolName: 'Bash' }).kind).toBe('allow')
    expect(decide({ ...violation, toolName: 'Read' }).kind).toBe('allow')
  })

  test('a tool input with no file path is ALLOWED', () => {
    expect(decide({ ...inWorktree(''), filePath: undefined }).kind).toBe('allow')
    expect(decide(inWorktree('')).kind).toBe('allow')
  })

  test('targets outside the repository are ALLOWED', () => {
    expect(decide(inWorktree('/tmp/scratch/notes.md')).kind).toBe('allow')
    expect(decide(inWorktree('/Users/dev/other-project/src/x.ts')).kind).toBe('allow')
  })

  test('a relative path resolves against cwd, so it stays in the worktree', () => {
    expect(decide(inWorktree('eslint.config.ts')).kind).toBe('allow')
  })

  test('a relative path may still escape into the primary checkout', () => {
    expect(decide(inWorktree('../sovrium/eslint.config.ts')).kind).toBe('deny')
  })
})

// There is no `.claude/` exemption and no fail-open on it: a session whose cwd
// is the primary checkout is the `worktreeRoot === primaryCheckout` allow, a
// different branch entirely. These lock the distinction down so a future reader
// does not "fix" it by adding a real exemption.
const harnessFile = (root: string) => `${root}/.claude/skills/some-skill/SKILL.md`

describe('decide — `.claude/` has no exemption', () => {
  test('a worktree session writing the PRIMARY `.claude/` is DENIED', () => {
    expect(decide(inWorktree(harnessFile(PRIMARY))).kind).toBe('deny')
  })

  test('a worktree session writing its OWN `.claude/` is ALLOWED', () => {
    expect(decide(inWorktree(harnessFile(WORKTREE))).kind).toBe('allow')
  })

  test('a primary-checkout session writing `.claude/` is ALLOWED', () => {
    const decision = decide({
      toolName: 'Write',
      filePath: harnessFile(PRIMARY),
      cwd: PRIMARY,
      worktreeRoot: PRIMARY,
      primaryCheckout: PRIMARY,
    })
    expect(decision.kind).toBe('allow')
    expect(decision.reason).toContain('primary checkout')
  })
})

// --- End-to-end: real repository, real linked worktree, real stdin ---------

const SCRIPT = join(import.meta.dir, 'enforce-worktree-isolation.ts')

/**
 * Budget for a test that spawns the hook: one cold `bun` start plus two `git`
 * calls. Bun's 5 s default is enough on an idle machine and not under a
 * parallel quality run beside an E2E sweep, where a cold start alone has taken
 * seconds. Bounded, so a hook that hangs still fails.
 */
const SPAWN_TEST_TIMEOUT_MS = 30_000

/** `test` with {@link SPAWN_TEST_TIMEOUT_MS}, for a body that spawns the hook. */
const spawnTest = (name: string, body: () => Promise<void>): void => {
  test(name, body, SPAWN_TEST_TIMEOUT_MS)
}

let fixtureRoot = ''
let repoRoot = ''
let linkedWorktree = ''

const git = (args: readonly string[], cwd: string): void => {
  const proc = Bun.spawnSync(['git', ...args], { cwd, stdout: 'ignore', stderr: 'pipe' })
  if (proc.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${proc.stderr.toString()}`)
}

type HookResult = { readonly stdout: string; readonly exitCode: number }

const runHook = async (
  payload: string,
  cwd: string,
  env: Record<string, string> = {}
): Promise<HookResult> => {
  const proc = Bun.spawn(['bun', SCRIPT], {
    cwd,
    stdin: new TextEncoder().encode(payload),
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, ...env },
  })
  const stdout = await new Response(proc.stdout).text()
  return { stdout, exitCode: await proc.exited }
}

const writePayload = (filePath: string, cwd: string, toolName = 'Write'): string =>
  JSON.stringify({
    session_id: 'test',
    hook_event_name: 'PreToolUse',
    cwd,
    tool_name: toolName,
    tool_input: { file_path: filePath, content: 'x' },
  })

beforeAll(() => {
  // realpath: on macOS the tmp dir is a symlink, and git reports the resolved
  // path — comparing an unresolved cwd against a resolved toplevel would make
  // every case look like a cross-tree write.
  fixtureRoot = realpathSync(mkdtempSync(join(tmpdir(), 'sovrium-guard-')))
  repoRoot = join(fixtureRoot, 'primary')
  linkedWorktree = join(fixtureRoot, 'primary-slug')

  git(['init', '-b', 'main', 'primary'], fixtureRoot)
  writeFileSync(join(repoRoot, 'README.md'), '# fixture\n')
  git(['add', 'README.md'], repoRoot)
  git(['-c', 'user.email=t@example.com', '-c', 'user.name=T', 'commit', '-m', 'init'], repoRoot)
  git(['worktree', 'add', linkedWorktree, '-b', 'chore/slug'], repoRoot)
}, SPAWN_TEST_TIMEOUT_MS)

afterAll(() => {
  if (fixtureRoot !== '') rmSync(fixtureRoot, { recursive: true, force: true })
})

describe('end-to-end against a real worktree', () => {
  spawnTest('a normal write from the primary checkout is allowed (silent, exit 0)', async () => {
    const result = await runHook(writePayload(join(repoRoot, 'README.md'), repoRoot), repoRoot)
    expect(result.stdout).toBe('')
    expect(result.exitCode).toBe(0)
  })

  spawnTest("a write inside the session's own worktree is allowed", async () => {
    const result = await runHook(
      writePayload(join(linkedWorktree, 'README.md'), linkedWorktree),
      linkedWorktree
    )
    expect(result.stdout).toBe('')
    expect(result.exitCode).toBe(0)
  })

  spawnTest('a write from the worktree into the primary checkout is denied', async () => {
    const result = await runHook(
      writePayload(join(repoRoot, 'README.md'), linkedWorktree),
      linkedWorktree
    )
    expect(result.exitCode).toBe(0)
    const parsed = JSON.parse(result.stdout) as {
      hookSpecificOutput: {
        hookEventName: string
        permissionDecision: string
        permissionDecisionReason: string
      }
    }
    expect(parsed.hookSpecificOutput.hookEventName).toBe('PreToolUse')
    expect(parsed.hookSpecificOutput.permissionDecision).toBe('deny')
    expect(parsed.hookSpecificOutput.permissionDecisionReason).toContain('rule R2')
  })

  spawnTest('a .claude/ target is denied, not failed open', async () => {
    // `.claude/` sits outside tsconfig's include, Knip's project set and
    // `bun test`'s discovery, which raised the question of whether such a path
    // could reach the "git context unavailable" fail-open. It cannot: git is
    // resolved from the session cwd, never from the target path, so the target
    // being invisible to the TypeScript toolchain is irrelevant here.
    const result = await runHook(
      writePayload(join(repoRoot, '.claude', 'skills', 'a', 'SKILL.md'), linkedWorktree),
      linkedWorktree
    )
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('"permissionDecision":"deny"')
  })

  spawnTest('the escape hatch disables the guard', async () => {
    const result = await runHook(
      writePayload(join(repoRoot, 'README.md'), linkedWorktree),
      linkedWorktree,
      { [DISABLE_ENV_VAR]: '1' }
    )
    expect(result.stdout).toBe('')
    expect(result.exitCode).toBe(0)
  })

  // One spawn per test. These were two loops of three and four sequential
  // cold `bun` starts inside a single test, which together overran the 5 s
  // default on a loaded machine although every assertion passed. Each payload
  // keeps its own assertions; the test name names the payload that failed.
  test.each(['', 'not json at all', '{"tool_name":'])(
    'unparseable stdin fails open: %p',
    async (payload) => {
      const result = await runHook(payload, linkedWorktree)
      expect(result.stdout).toBe('')
      expect(result.exitCode).toBe(0)
    },
    SPAWN_TEST_TIMEOUT_MS
  )

  test.each(['{}', '{"tool_name":"Write"}', '[1,2,3]', 'null'])(
    'a payload missing tool_name or tool_input fails open: %p',
    async (payload) => {
      const result = await runHook(payload, linkedWorktree)
      expect(result.stdout).toBe('')
      expect(result.exitCode).toBe(0)
    },
    SPAWN_TEST_TIMEOUT_MS
  )

  spawnTest('every fail-open payload, spawned concurrently, stays silent and exits 0', async () => {
    // The same seven payloads at once: the hook must not depend on running
    // alone (a shared temp file, a lock), and a concurrent burst is the
    // shape the harness produces when an agent issues several writes.
    const payloads = [
      '',
      'not json at all',
      '{"tool_name":',
      '{}',
      '{"tool_name":"Write"}',
      '[1,2,3]',
      'null',
    ]
    const results = await Promise.all(payloads.map((p) => runHook(p, linkedWorktree)))
    expect(results.map((r) => r.stdout)).toEqual(payloads.map(() => ''))
    expect(results.map((r) => r.exitCode)).toEqual(payloads.map(() => 0))
  })

  spawnTest('outside any repository the guard stays silent', async () => {
    const result = await runHook(
      writePayload(join(repoRoot, 'README.md'), fixtureRoot),
      fixtureRoot
    )
    expect(result.stdout).toBe('')
    expect(result.exitCode).toBe(0)
  })
})

describe('decideAnchored — a subagent briefed with a worktree, cwd = primary checkout', () => {
  const facts = {
    sessionRoot: PRIMARY,
    primary: PRIMARY,
    linkedWorktrees: [WORKTREE, HARNESS_WORKTREE],
  }

  test('a write into a linked worktree is allowed and records the anchor', () => {
    expect(decideAnchored({ target: `${WORKTREE}/a.ts`, facts, anchor: undefined })).toMatchObject({
      kind: 'allow',
      record: WORKTREE,
    })
  })

  test('without an anchor, a write into the primary checkout passes (the router case)', () => {
    expect(decideAnchored({ target: `${PRIMARY}/a.ts`, facts, anchor: undefined }).kind).toBe(
      'allow'
    )
  })

  test('once anchored, a write into the primary checkout is denied, naming the anchor', () => {
    const decision = decideAnchored({
      target: `${PRIMARY}/eslint.config.ts`,
      facts,
      anchor: WORKTREE,
    })
    expect(decision.kind).toBe('deny')
    expect(decision.reason).toContain(WORKTREE)
    expect(decision.reason).toContain(DISABLE_ENV_VAR)
  })

  test('once anchored, the primary `.claude/` is denied and paths outside the repository stay writable', () => {
    expect(decideAnchored({ target: harnessFile(PRIMARY), facts, anchor: WORKTREE }).kind).toBe(
      'deny'
    )
    expect(decideAnchored({ target: '/tmp/scratch.ts', facts, anchor: WORKTREE }).kind).toBe(
      'allow'
    )
  })
})
