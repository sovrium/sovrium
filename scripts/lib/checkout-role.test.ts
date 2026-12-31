/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  CANONICAL_REPOSITORY,
  isUpstreamUrl,
  normaliseRemote,
  parseRole,
  readCheckoutRole,
  ROLE_FILE,
  usesMachineLock,
  writeCheckoutRole,
} from './checkout-role'

/**
 * The set-up and the tests on a real clone run a few `git` commands each.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(30_000)

const git = (args: readonly string[], cwd: string): void =>
  void execFileSync('git', [...args], { cwd, stdio: 'ignore' })

describe('parseRole', () => {
  test('a declared role is read', () => {
    expect(parseRole('{"role":"maintainer"}')).toEqual({ role: 'maintainer', source: 'declared' })
    expect(parseRole('{"role":"contributor"}')).toEqual({ role: 'contributor', source: 'declared' })
  })

  test('absent reads as contributor', () => {
    expect(parseRole(undefined)).toEqual({ role: 'contributor', source: 'absent' })
  })

  test.each([
    '',
    'maintainer',
    '{"role":"maintainer"',
    '{"role":"Maintainer"}',
    '{"role":["maintainer"]}',
    '{"role":null}',
    '"maintainer"',
    'null',
    '[]',
  ])('malformed fails closed to contributor: %s', (text) => {
    expect(parseRole(text)).toEqual({ role: 'contributor', source: 'malformed' })
  })
})

test('only a declared contributor skips the machine lock', () => {
  expect(usesMachineLock(parseRole('{"role":"contributor"}'))).toBe(false)
  expect(usesMachineLock(parseRole('{"role":"maintainer"}'))).toBe(true)
  expect(usesMachineLock(parseRole(undefined))).toBe(true)
  expect(usesMachineLock(parseRole('{ nope'))).toBe(true)
})

describe('upstream is recognised by its URL', () => {
  test('the constant is the repository package.json names', () => {
    const manifest = JSON.parse(
      readFileSync(join(import.meta.dir, '..', '..', 'package.json'), 'utf8')
    ) as { readonly repository: { readonly url: string } }
    expect(normaliseRemote(manifest.repository.url)).toBe(CANONICAL_REPOSITORY)
  })

  test.each([
    'https://github.com/sovrium/sovrium.git',
    'https://github.com/sovrium/sovrium',
    'https://github.com/Sovrium/Sovrium/',
    'https://x-access-token:abc@github.com/sovrium/sovrium.git',
    'git@github.com:sovrium/sovrium.git',
    'github.com:sovrium/sovrium',
    'ssh://git@github.com/sovrium/sovrium.git',
    'ssh://git@ssh.github.com:443/sovrium/sovrium.git',
    'git://github.com/sovrium/sovrium.git',
    // An SSH host alias, and a mirror on another host.
    'git@github-work:sovrium/sovrium.git',
    'https://git.example.com/sovrium/sovrium.git',
  ])('upstream: %s', (url) => {
    expect(isUpstreamUrl(url)).toBe(true)
  })

  test.each([
    'https://github.com/ada/sovrium.git',
    'git@github.com:ada/sovrium.git',
    'https://github.com/sovrium/homebrew-tap.git',
    'https://github.com/sovrium-fan/sovrium.git',
    '/srv/git/fork.git',
    '../fork.git',
    'file:///srv/git/fork.git',
    '',
  ])('not upstream: %s', (url) => {
    expect(isUpstreamUrl(url)).toBe(false)
  })
})

describe('the role file, in a real clone', () => {
  let root = ''
  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'sovrium-role-')))
    git(['init', '-q', '-b', 'main', 'clone'], root)
    const clone = join(root, 'clone')
    git(
      [
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@example.com',
        'commit',
        '--allow-empty',
        '-qm',
        'x',
      ],
      clone
    )
    git(['worktree', 'add', '-q', '../linked', '-b', 'chore/x'], clone)
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  test('absent, then declared once for the clone and every linked worktree', () => {
    const clone = join(root, 'clone')
    const absent = readCheckoutRole(clone)
    expect(absent).toEqual({
      role: 'contributor',
      source: 'absent',
      path: join(clone, '.git', ROLE_FILE),
    })
    writeCheckoutRole(absent.path!, 'maintainer')
    expect(readCheckoutRole(join(root, 'linked')).role).toBe('maintainer')
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: clone }).toString()).toBe('')
    writeFileSync(absent.path!, '{ nope')
    expect(readCheckoutRole(join(root, 'linked'))).toMatchObject({
      role: 'contributor',
      source: 'malformed',
    })
  })

  test('outside a repository: contributor', () => {
    expect(readCheckoutRole(root)).toEqual({
      role: 'contributor',
      source: 'absent',
      path: undefined,
    })
  })
})
