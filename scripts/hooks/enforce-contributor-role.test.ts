/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ROLE_FILE, writeCheckoutRole } from '../lib/checkout-role'
import { decideFromPayload } from './enforce-contributor-role'

/**
 * The set-up runs `git`, and a test here runs up to 35 commands.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(60_000)

/**
 * Real git throughout: a clone whose `up` remote is the canonical URL, `fork`
 * another owner's, and `sneaky` a fork URL whose push URL is the upstream.
 * Nothing is ever pushed; the guard only reads configuration.
 */
let root = ''
let clone = ''
let other = ''

const git = (args: readonly string[], cwd: string): string =>
  execFileSync('git', [...args], { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).toString()

const repository = (name: string): string => {
  git(['init', '-q', '-b', 'main', name], root)
  const path = join(root, name)
  git(['config', 'user.name', 't'], path)
  git(['config', 'user.email', 't@example.com'], path)
  git(['commit', '--allow-empty', '-qm', 'x'], path)
  return path
}

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'sovrium-role-hook-')))
  clone = repository('clone')
  other = repository('other')
  git(['remote', 'add', 'up', 'git@github.com:sovrium/sovrium.git'], clone)
  git(['remote', 'add', 'fork', 'https://github.com/ada/sovrium.git'], clone)
  git(['remote', 'add', 'sneaky', 'https://github.com/ada/sovrium.git'], clone)
  git(['remote', 'set-url', '--push', 'sneaky', 'https://github.com/sovrium/sovrium'], clone)
  git(['remote', 'add', 'alias', 'short:sov'], clone)
  git(['config', 'url.https://github.com/sovrium/sovrium.insteadOf', 'short:sov'], clone)
  git(['config', 'branch.main.remote', 'up'], clone)
  git(['branch', 'feat/x'], clone)
  git(['config', 'branch.feat/x.remote', 'up'], clone)
  git(['config', 'branch.feat/x.pushRemote', 'fork'], clone)
  git(['tag', 'nightly'], clone)
  git(['branch', '1.2-backport'], clone)
  git(['worktree', 'add', '-q', '../linked', 'feat/x'], clone)
  git(['remote', 'add', 'origin', 'https://github.com/ada/notes.git'], other)
  git(['remote', 'add', 'up', 'https://github.com/sovrium/sovrium.git'], other)
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const decide = (command: string, cwd = clone) =>
  decideFromPayload({ tool_name: 'Bash', tool_input: { command }, cwd }, clone)

const declare = (role: 'contributor' | 'maintainer'): void =>
  writeCheckoutRole(join(clone, '.git', ROLE_FILE), role)

describe('under contributor', () => {
  beforeAll(() => declare('contributor'))

  test.each([
    // Whatever the remote is called, by its push URL and by its rewritten URL.
    'git push up main',
    'git push -u up feat/x',
    'git push sneaky feat/x',
    'git push alias feat/x',
    'git push --repo=up',
    'git push https://github.com/sovrium/sovrium.git HEAD:main',
    'git push short:sov main',
    // The default remote of the current branch.
    'git push',
    'git status && git push --force-with-lease',
    "sh -c 'git push up main'",
    'env GIT_TRACE=1 git push up main',
  ])('denies an upstream push: %s', (command) => {
    const decision = decide(command)
    expect(decision.kind).toBe('deny')
    expect(decision.reason).toContain('upstream repository')
    expect(decision.reason).toContain('fork')
  })

  test.each([
    'git push fork feat/x',
    'git push -u fork HEAD',
    'git push fork "$(git branch --show-current)"',
    'git push -o ci.skip fork feat/x',
    'git push fork feat/x:feat/x',
    // A branch whose name starts like a version is a branch.
    'git push fork 1.2-backport',
    'git push https://github.com/ada/sovrium.git feat/x',
    'git push fork --delete feat/x',
  ])('allows a branch pushed to the fork: %s', (command) => {
    expect(decide(command)).toMatchObject({ kind: 'allow' })
  })

  test("a bare push follows the branch's pushRemote, from a linked worktree too", () => {
    expect(decide('git push', join(root, 'linked')).kind).toBe('allow')
    expect(decide(`git -C ${join(root, 'linked')} push`).kind).toBe('allow')
    expect(decide(`cd ${clone} && git push`, join(root, 'linked')).kind).toBe('deny')
  })

  test.each([
    'git push fork --tags',
    'git push --tag fork',
    'git push --follow-tags fork feat/x',
    'git push --mirror fork',
    'git push fork tag nightly',
    'git push fork nightly',
    'git push fork refs/tags/nightly',
    'git push fork HEAD:refs/tags/x',
    'git push fork :refs/tags/nightly',
    // Not created yet when the command is read.
    'git tag v1.2.3 && git push fork v1.2.3',
  ])('denies a tag, even to the fork: %s', (command) => {
    const decision = decide(command)
    expect(decision.kind).toBe('deny')
    expect(decision.reason).toContain('carries a tag')
  })

  test('denies a plain push whose configuration adds tags', () => {
    git(['config', 'push.followTags', 'true'], clone)
    try {
      expect(decide('git push fork feat/x').reason).toContain('push.followTags')
      expect(decide('git push --no-follow-tags fork feat/x').kind).toBe('allow')
    } finally {
      git(['config', '--unset', 'push.followTags'], clone)
    }
  })

  test.each([
    'git commit -m "release: publish"',
    'git commit -m "chore(release): 1.2.3"',
    'git commit --allow-empty -m "release: publish"',
    `git commit -m "$(cat <<'EOF'\nrelease: publish\nEOF\n)"`,
  ])('denies a release commit: %s', (command) => {
    const decision = decide(command)
    expect(decision.kind).toBe('deny')
    expect(decision.reason).toContain('release commit')
  })

  test.each([
    'git commit -m "fix(tables): keep the release date"',
    'git commit -m "docs: how a release: commit works"',
    'git fetch up',
    'git tag v1',
    'git log --grep push',
    'rg "git push" docs',
    'bun run setup',
    'bun run setup --role contributor',
  ])('leaves the rest alone: %s', (command) => {
    expect(decide(command).kind).toBe('allow')
  })

  test.each([
    'git push "$REMOTE" main',
    'git -C "$DIR" push fork feat/x',
    'cd "$DIR" && git push fork feat/x',
    'git --git-dir=/x/.git push fork feat/x',
    'git -c remote.fork.pushurl=https://github.com/sovrium/sovrium push fork feat/x',
    'git push up main "unterminated',
  ])('denies a push it cannot read: %s', (command) => {
    expect(decide(command).kind).toBe('deny')
  })

  test.each(['bun run setup --role maintainer', 'bun scripts/dev/setup.ts --role=maintainer'])(
    'an agent may not promote its own clone: %s',
    (command) => {
      expect(decide(command).kind).toBe('deny')
    }
  )

  test('in another repository only the upstream push is refused', () => {
    expect(decide('git push origin --tags', other).kind).toBe('allow')
    expect(decide('git commit -m "release: notes 2"', other).kind).toBe('allow')
    expect(decide('git push up main', other).kind).toBe('deny')
  })
})

describe('the role file', () => {
  test('maintainer: nothing is refused', () => {
    declare('maintainer')
    for (const command of [
      'git push up main',
      'git push up --tags',
      'git commit -m "release: publish"',
      'git push "$REMOTE"',
    ])
      expect(decide(command).kind).toBe('allow')
  })

  test('missing: fails closed to contributor, and says so', () => {
    rmSync(join(clone, '.git', ROLE_FILE), { force: true })
    const decision = decide('git push up main')
    expect(decision.kind).toBe('deny')
    expect(decision.reason).toContain('role is absent')
    expect(decide('git push fork feat/x').kind).toBe('allow')
  })

  test('malformed: fails closed to contributor, and says so', () => {
    writeFileSync(join(clone, '.git', ROLE_FILE), '{"role": "maintainer"')
    expect(decide('git push up main').reason).toContain('role is malformed')
    expect(decide('git commit -m "release: publish"').kind).toBe('deny')
  })
})

test('a payload that is not a Bash command is allowed', () => {
  expect(decideFromPayload({ tool_name: 'Read', tool_input: {} }, clone).kind).toBe('allow')
  expect(decideFromPayload(undefined, clone).kind).toBe('allow')
})
