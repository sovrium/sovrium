/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Tests for the Bash worktree guard: the pure decision over injected facts,
 * then the script against a real repository with a real linked worktree,
 * driven through stdin as the harness drives it.
 */

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { decideBash, decideFromPayload } from './enforce-bash-worktree-isolation'

/**
 * The set-up runs `git`, and a test against the real repository runs up to 12 commands.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(60_000)

const facts = {
  sessionRoot: '/p',
  primary: '/p',
  linkedWorktrees: ['/w', '/p/.claude/worktrees/agent-1'],
}
const worktreeFacts = { ...facts, sessionRoot: '/w' }

const anchored = (command: string) =>
  decideBash({ command, cwd: '/p', facts, isSubagent: true, anchor: '/w' }).kind
const fromWorktree = (command: string) =>
  decideBash({ command, cwd: '/w', facts: worktreeFacts, isSubagent: false, anchor: undefined })
    .kind
const router = (command: string) =>
  decideBash({ command, cwd: '/p', facts, isSubagent: false, anchor: undefined }).kind

describe('decideBash — denies a provable write into the primary checkout', () => {
  test.each([
    'echo x > /p/a.txt',
    'echo x >> /p/a.txt',
    'bun run x 2> /p/err.log',
    'cat /w/a | tee /p/b',
    'cp /w/a /p/b',
    'cp -t /p/dir /w/a',
    'mv /p/a /w/a',
    'rm -rf /p/src/old',
    'mkdir -p /p/new',
    'touch /p/x',
    "sed -i '' 's/a/b/' /p/f.ts",
    'sed -i s/a/b/ /p/f.ts',
    'git -C /p commit -m x',
    'git -C /p add src/a.ts',
    'git -C /p merge --ff-only chore/x',
    'cd /p && git reset --hard',
    'cd /p && echo x > a.txt',
    'bash -c "echo x > /p/z"',
  ])('from a worktree session: %s', (command) => {
    expect(fromWorktree(command)).toBe('deny')
  })

  test('from an anchored subagent whose cwd is the primary checkout, relative paths land there', () => {
    expect(anchored('echo x > notes.txt')).toBe('deny')
    expect(anchored('git add src/a.ts && git commit -m x')).toBe('deny')
  })
})

describe('decideBash — allows what it cannot prove or what is legitimate', () => {
  test.each([
    'git -C /p status',
    'git -C /p log --oneline -5',
    'git -C /p diff --cached',
    'git -C /p worktree add ../x -b chore/x',
    'git -C /p stash list',
    'cat /p/a.ts',
    'echo x > /w/a.txt',
    'echo x > /p/.claude/worktrees/agent-1/a.txt',
    'echo x > /dev/null 2>&1',
    'rm -rf $DIR',
    'cp /p/a /w/b',
    'echo x > /tmp/a',
    'cd $X && rm a',
    'echo "unterminated',
  ])('from a worktree session: %s', (command) => {
    expect(fromWorktree(command)).toBe('allow')
  })

  test('the router (no agent id, cwd primary) writes the primary checkout freely', () => {
    expect(router('echo x > /p/a.txt && git -C /p merge --ff-only x')).toBe('allow')
  })

  test('no folder of the primary checkout is exempt for an anchored agent, .claude/ included', () => {
    expect(anchored('echo x > /p/.claude/skills/a/SKILL.md')).toBe('deny')
  })

  test('a subagent with no anchor and no evidence is not blocked', () => {
    expect(
      decideBash({
        command: 'echo x > /p/a',
        cwd: '/p',
        facts,
        isSubagent: true,
        anchor: undefined,
      }).kind
    ).toBe('allow')
  })
})

describe('decideBash — anchor evidence', () => {
  test('a first `cd <linked worktree>` records it and arms the guard for the same command', () => {
    const decision = decideBash({
      command: 'cd /w && echo x > /p/a.txt',
      cwd: '/p',
      facts,
      isSubagent: true,
      anchor: undefined,
    })
    expect(decision).toMatchObject({ kind: 'deny', record: '/w' })
  })

  test('`git -C <linked worktree>` records it', () => {
    expect(
      decideBash({
        command: 'git -C /w status',
        cwd: '/p',
        facts,
        isSubagent: true,
        anchor: undefined,
      })
    ).toMatchObject({ kind: 'allow', record: '/w' })
  })

  test('the main conversation never records an anchor', () => {
    expect(
      decideBash({ command: 'cd /w && ls', cwd: '/p', facts, isSubagent: false, anchor: undefined })
        .record
    ).toBeUndefined()
  })

  test('the denial names the path, the anchor and the escape hatch', () => {
    const decision = decideBash({
      command: 'echo x > /p/a',
      cwd: '/p',
      facts,
      isSubagent: true,
      anchor: '/w',
    })
    expect(decision.reason).toContain('/p/a')
    expect(decision.reason).toContain('/w')
    expect(decision.reason).toContain('SOVRIUM_DISABLE_BASH_WORKTREE_GUARD')
  })
})

const git = (args: readonly string[], cwd: string): void => {
  const proc = Bun.spawnSync(['git', ...args], { cwd, stdout: 'ignore', stderr: 'pipe' })
  if (proc.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${proc.stderr.toString()}`)
}
const payload = (command: string, cwd: string, agent?: string) => ({
  session_id: 'sess',
  hook_event_name: 'PreToolUse',
  cwd,
  tool_name: 'Bash',
  tool_input: { command },
  ...(agent === undefined ? {} : { agent_id: agent, agent_type: 'repo-toolchain-architect' }),
})

describe('against a real repository', () => {
  let root = ''
  let primary = ''
  let linked = ''
  let state = ''
  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'sovrium-bash-guard-')))
    primary = join(root, 'primary')
    linked = join(root, 'primary-slug')
    state = join(root, 'state')
    git(['init', '-b', 'main', 'primary'], root)
    writeFileSync(join(primary, 'README.md'), '# fixture\n')
    git(['add', 'README.md'], primary)
    git(['-c', 'user.email=t@example.com', '-c', 'user.name=T', 'commit', '-m', 'init'], primary)
    git(['worktree', 'add', linked, '-b', 'chore/slug'], primary)
  })
  afterAll(() => {
    if (root !== '') rmSync(root, { recursive: true, force: true })
  })

  test('a worktree session redirecting into the primary checkout is denied', () => {
    expect(
      decideFromPayload(payload(`echo x > ${primary}/a.txt`, linked), { stateRoot: state }).kind
    ).toBe('deny')
  })

  test('a briefed subagent is armed by its first cd into the worktree, and stays armed', () => {
    expect(
      decideFromPayload(payload(`echo x > ${primary}/a.txt`, primary, 'ag'), { stateRoot: state })
        .kind
    ).toBe('allow')
    expect(
      decideFromPayload(payload(`cd ${linked} && ls`, primary, 'ag'), { stateRoot: state }).kind
    ).toBe('allow')
    expect(
      decideFromPayload(payload(`echo x > ${primary}/a.txt`, primary, 'ag'), { stateRoot: state })
        .kind
    ).toBe('deny')
    expect(
      decideFromPayload(payload(`echo x > ${primary}/a.txt`, primary, 'other'), {
        stateRoot: state,
      }).kind
    ).toBe('allow')
  })

  test('the script exits 0 and stays silent on garbage input', () => {
    const proc = Bun.spawnSync(
      ['bun', join(import.meta.dir, 'enforce-bash-worktree-isolation.ts')],
      {
        stdin: new TextEncoder().encode('not json'),
      }
    )
    expect(proc.exitCode).toBe(0)
    expect(proc.stdout.toString()).toBe('')
  })
})
