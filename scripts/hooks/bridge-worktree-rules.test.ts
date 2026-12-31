#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Tests for the PostToolUse worktree rule bridge.
 *
 * Two layers: the pure pieces (frontmatter, glob matching, worktree mapping,
 * Bash parsing), then the script spawned against a REAL throwaway repository
 * with a REAL sibling worktree, fed a recorded hook payload on stdin exactly as
 * the harness feeds it.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  DISABLE_ENV_VAR,
  buildContext,
  claimOnce,
  contextFromPayload,
  isNativeFastPath,
  matchesAny,
  owningWorktree,
  parseRulePaths,
  parseWorktreeList,
  planBridge,
  selectRules,
  singleFileFromBash,
  stateDirFor,
} from './bridge-worktree-rules'

/**
 * The set-up runs `git`, and the end-to-end tests start `git` and the hook itself.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(30_000)

describe('parseRulePaths', () => {
  test('reads a flow-sequence paths list', () => {
    expect(parseRulePaths('---\npaths: ["src/**", "scripts/**"]\n---\n# Rule\n')).toEqual([
      'src/**',
      'scripts/**',
    ])
  })

  test('reads a block-sequence paths list spread over lines', () => {
    expect(parseRulePaths('---\npaths:\n  - "src/admin/**"\n  - specs/**\n---\nbody')).toEqual([
      'src/admin/**',
      'specs/**',
    ])
  })

  test('a single string is one pattern', () => {
    expect(parseRulePaths('---\npaths: src/**\n---\n')).toEqual(['src/**'])
  })

  test('no frontmatter, no paths, or broken YAML: nothing to bridge (the rule is always loaded)', () => {
    expect(parseRulePaths('# Rule\n\nbody')).toBeUndefined()
    expect(parseRulePaths('---\ntitle: x\n---\n')).toBeUndefined()
    expect(parseRulePaths('---\npaths: [unclosed\n---\n')).toBeUndefined()
    expect(parseRulePaths('---\npaths: []\n---\n')).toBeUndefined()
  })
})

describe('glob matching', () => {
  test('double star crosses directories, dot directories included', () => {
    expect(matchesAny('src/a/b/c.ts', ['src/**'])).toBe(true)
    expect(matchesAny('.github/labels.yml', ['.github/**'])).toBe(true)
    expect(matchesAny('src/.hidden/x.ts', ['src/**'])).toBe(true)
  })

  test('braces and exact files', () => {
    expect(matchesAny('src/a.tsx', ['src/**/*.{ts,tsx}'])).toBe(true)
    expect(matchesAny('scripts/dev/file-issue.ts', ['scripts/dev/file-issue.ts'])).toBe(true)
  })

  test('a shared prefix is not a match', () => {
    expect(matchesAny('srcx/a.ts', ['src/**'])).toBe(false)
    expect(matchesAny('docs/a.md', ['src/**', 'scripts/**'])).toBe(false)
  })

  test('selectRules keeps every matching rule, in order', () => {
    const rules = [
      { file: '.claude/rules/issues.md', patterns: ['.github/labels.yml'] },
      { file: '.claude/rules/layout.md', patterns: ['src/**'] },
      { file: '.claude/rules/quality-gates.md', patterns: ['.github/**'] },
    ]
    expect(selectRules(rules, '.github/labels.yml')).toEqual([
      '.claude/rules/issues.md',
      '.claude/rules/quality-gates.md',
    ])
  })
})

describe('worktree mapping', () => {
  const PRIMARY = '/Users/dev/sovrium'
  const SIBLING = '/Users/dev/sovrium-slug'
  const HARNESS = '/Users/dev/sovrium/.claude/worktrees/agent-abc'
  const ALL = [PRIMARY, SIBLING, HARNESS]

  test('parses the porcelain listing', () => {
    const porcelain = `worktree ${PRIMARY}\nHEAD abc\nbranch refs/heads/main\n\nworktree ${SIBLING}\nHEAD def\nbranch refs/heads/chore/x\n`
    expect(parseWorktreeList(porcelain)).toEqual([PRIMARY, SIBLING])
  })

  test('the deepest worktree wins', () => {
    expect(owningWorktree(`${HARNESS}/src/a.ts`, ALL)).toBe(HARNESS)
    expect(owningWorktree(`${PRIMARY}/src/a.ts`, ALL)).toBe(PRIMARY)
    expect(owningWorktree('/elsewhere/a.ts', ALL)).toBeUndefined()
  })

  test('a sibling worktree file is bridged with its repository-relative path', () => {
    expect(
      planBridge({ target: `${SIBLING}/src/a/b.ts`, nativeRoot: PRIMARY, worktrees: ALL })
    ).toEqual({ worktree: SIBLING, relPath: 'src/a/b.ts' })
  })

  test('a harness worktree file is bridged although it sits inside the primary checkout', () => {
    expect(
      planBridge({ target: `${HARNESS}/scripts/x.ts`, nativeRoot: PRIMARY, worktrees: ALL })
    ).toEqual({ worktree: HARNESS, relPath: 'scripts/x.ts' })
  })

  test('a file of the project directory itself is left to the harness', () => {
    expect(
      planBridge({ target: `${PRIMARY}/src/a.ts`, nativeRoot: PRIMARY, worktrees: ALL })
    ).toBeUndefined()
    expect(
      planBridge({ target: `${SIBLING}/src/a.ts`, nativeRoot: SIBLING, worktrees: ALL })
    ).toBeUndefined()
  })

  test('the fast path skips own files but not harness worktrees', () => {
    expect(isNativeFastPath(`${PRIMARY}/src/a.ts`, PRIMARY)).toBe(true)
    expect(isNativeFastPath(`${HARNESS}/src/a.ts`, PRIMARY)).toBe(false)
    expect(isNativeFastPath(`${SIBLING}/src/a.ts`, PRIMARY)).toBe(false)
  })

  test('the reminder names rule files in the target worktree and inlines nothing', () => {
    const text = buildContext({ worktree: SIBLING, relPath: 'src/a.ts' }, [
      '.claude/rules/layout.md',
    ])
    expect(text).toContain(`${SIBLING}/.claude/rules/layout.md`)
    expect(text).toContain('src/a.ts')
    expect(text.length).toBeLessThan(1000)
  })
})

describe('singleFileFromBash', () => {
  test('accepts one plain single-file read', () => {
    expect(singleFileFromBash('cat /w/src/a.ts')).toBe('/w/src/a.ts')
    expect(singleFileFromBash('head -n 40 /w/src/a.ts')).toBe('/w/src/a.ts')
    expect(singleFileFromBash('tail -20 "/w/src/a b.ts"')).toBe('/w/src/a b.ts')
    expect(singleFileFromBash("sed -n '1,80p' /w/src/a.ts")).toBe('/w/src/a.ts')
  })

  test('refuses anything that could read another file or several', () => {
    expect(singleFileFromBash('cat /w/a.ts /w/b.ts')).toBeUndefined()
    expect(singleFileFromBash('cat /w/a.ts | head')).toBeUndefined()
    expect(singleFileFromBash('cd /w && cat a.ts')).toBeUndefined()
    expect(singleFileFromBash('cat $HOME/a.ts')).toBeUndefined()
    expect(singleFileFromBash('cat /w/*.ts')).toBeUndefined()
    expect(singleFileFromBash('cat ~/a.ts')).toBeUndefined()
    expect(singleFileFromBash("sed -i 's/a/b/' /w/a.ts")).toBeUndefined()
    expect(singleFileFromBash('grep x /w/a.ts')).toBeUndefined()
    expect(singleFileFromBash('head -n')).toBeUndefined()
    expect(singleFileFromBash('cat "/w/unterminated')).toBeUndefined()
  })
})

describe('claimOnce', () => {
  test('the first claim wins, the second loses, another key is fresh', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-rule-bridge-claim-'))
    try {
      const dir = stateDirFor('session/../1', root)
      expect(dir.startsWith(root)).toBe(true)
      expect(claimOnce(dir, 'main|layout')).toBe(true)
      expect(claimOnce(dir, 'main|layout')).toBe(false)
      expect(claimOnce(dir, 'agent-1|layout')).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

const git = (args: readonly string[], cwd: string) => {
  const proc = Bun.spawnSync(['git', ...args], { cwd, stdout: 'ignore', stderr: 'pipe' })
  if (proc.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${proc.stderr.toString()}`)
}

describe('end to end (real repository, real sibling worktree)', () => {
  // A unique parent per run so the sibling path cannot collide with a peer's.
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'sovrium-rule-bridge-e2e-')))
  const primary = join(parent, 'repo')
  const sibling = join(parent, 'repo-lane')
  const stateRoot = join(parent, 'state')
  const SCRIPT = join(import.meta.dir, 'bridge-worktree-rules.ts')

  beforeAll(() => {
    mkdirSync(join(primary, '.claude', 'rules'), { recursive: true })
    mkdirSync(join(primary, 'src'), { recursive: true })
    writeFileSync(join(primary, '.claude/rules/layout.md'), '---\npaths: ["src/**"]\n---\n# L\n')
    writeFileSync(join(primary, '.claude/rules/always.md'), '# Always loaded\n')
    writeFileSync(join(primary, 'src/a.ts'), 'export {}\n')
    writeFileSync(join(primary, 'README.md'), '# r\n')
    git(['init', '-q', '-b', 'main'], primary)
    git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '.'], primary)
    git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], primary)
    git(['worktree', 'add', '-q', sibling, '-b', 'lane'], primary)
    // The lane's branch changed its rule: the bridge must read THIS copy.
    writeFileSync(
      join(sibling, '.claude/rules/layout.md'),
      '---\npaths: ["src/**", "README.md"]\n---\n# L\n'
    )
  })

  afterAll(() => rmSync(parent, { recursive: true, force: true }))

  const payload = (overrides: Record<string, unknown>) => ({
    session_id: 'e2e-session',
    cwd: primary,
    hook_event_name: 'PostToolUse',
    tool_name: 'Read',
    tool_input: { file_path: join(sibling, 'src/a.ts') },
    tool_response: {},
    ...overrides,
  })

  const run = (stdin: string, env: Record<string, string> = {}) => {
    const proc = Bun.spawnSync(['bun', SCRIPT], {
      stdin: new TextEncoder().encode(stdin),
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, CLAUDE_PROJECT_DIR: primary, TMPDIR: stateRoot, ...env },
    })
    return { exitCode: proc.exitCode, stdout: proc.stdout.toString() }
  }

  test('a sibling-worktree read names the matching rule, once per session and agent', () => {
    const opts = { stateRoot, projectDir: primary }
    const first = contextFromPayload(payload({ session_id: 's-once' }), opts)
    expect(first).toContain(join(sibling, '.claude/rules/layout.md'))
    expect(first).not.toContain('always.md')
    expect(contextFromPayload(payload({ session_id: 's-once' }), opts)).toBeUndefined()
    // A subagent of the same session is reminded on its own.
    expect(
      contextFromPayload(
        payload({ session_id: 's-once', agent_id: 'a1', agent_type: 'Explore' }),
        opts
      )
    ).toContain('layout.md')
  })

  test("the lane's own copy of the rule decides the match", () => {
    const opts = { stateRoot, projectDir: primary }
    const text = contextFromPayload(
      payload({ session_id: 's-copy', tool_input: { file_path: join(sibling, 'README.md') } }),
      opts
    )
    expect(text).toContain('layout.md')
  })

  test('a single-file Bash read is bridged; a compound one is not', () => {
    const opts = { stateRoot, projectDir: primary }
    const bash = (command: string, session: string) =>
      contextFromPayload(
        payload({ session_id: session, tool_name: 'Bash', tool_input: { command } }),
        opts
      )
    expect(bash(`head -n 5 ${join(sibling, 'src/a.ts')}`, 's-bash-1')).toContain('layout.md')
    expect(bash(`cat ${join(sibling, 'src/a.ts')} | wc -l`, 's-bash-2')).toBeUndefined()
  })

  test('a file of the primary checkout itself stays silent (the harness loads it natively)', () => {
    expect(
      contextFromPayload(
        payload({ session_id: 's-native', tool_input: { file_path: join(primary, 'src/a.ts') } }),
        { stateRoot, projectDir: primary }
      )
    ).toBeUndefined()
  })

  test('the CLI emits PostToolUse additionalContext JSON for a match', () => {
    const { exitCode, stdout } = run(JSON.stringify(payload({ session_id: 'cli-match' })))
    expect(exitCode).toBe(0)
    const parsed = JSON.parse(stdout) as {
      hookSpecificOutput: { hookEventName: string; additionalContext: string }
    }
    expect(parsed.hookSpecificOutput.hookEventName).toBe('PostToolUse')
    expect(parsed.hookSpecificOutput.additionalContext).toContain('layout.md')
  })

  test('the CLI is silent for a non-match', () => {
    const { exitCode, stdout } = run(
      JSON.stringify(
        payload({ session_id: 'cli-miss', tool_input: { file_path: join(sibling, 'docs.md') } })
      )
    )
    expect(exitCode).toBe(0)
    expect(stdout).toBe('')
  })

  test('the CLI fails open: garbage stdin, a missing session id, the disable switch', () => {
    expect(run('not json')).toEqual({ exitCode: 0, stdout: '' })
    expect(run(JSON.stringify(payload({ session_id: undefined })))).toEqual({
      exitCode: 0,
      stdout: '',
    })
    expect(
      run(JSON.stringify(payload({ session_id: 'cli-off' })), { [DISABLE_ENV_VAR]: '1' })
    ).toEqual({ exitCode: 0, stdout: '' })
  })

  test('the CLI fails open when git cannot answer', () => {
    const { exitCode, stdout } = run(JSON.stringify(payload({ session_id: 'cli-nogit' })), {
      CLAUDE_PROJECT_DIR: join(parent, 'not-a-repo'),
    })
    expect(exitCode).toBe(0)
    expect(stdout).toBe('')
  })
})
