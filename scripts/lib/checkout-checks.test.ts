/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  bunPin,
  checkBrowser,
  checkBun,
  checkClaudeCode,
  checkClone,
  checkDocker,
  checkEnvLocal,
  checkGit,
  checkHooks,
  checkMemory,
  checkRole,
  checkVendor,
  compareVersions,
  exitCodeOf,
  hookCommands,
  renderCheck,
} from './checkout-checks'
import type { CloneFacts } from './checkout-checks'
import type { CheckoutRole } from './checkout-role'
import type { CopyReading } from './vendored-snapshots'

const ROOT = join(import.meta.dir, '..', '..')
const contributor: CheckoutRole = { role: 'contributor', source: 'declared', path: '/c/.git/r' }
const maintainer: CheckoutRole = { ...contributor, role: 'maintainer' }

describe('versions', () => {
  test('compares by number, not by text', () => {
    expect(compareVersions('2.9.0', '2.31.0')).toBeLessThan(0)
    expect(compareVersions('1.5', '1.5.0')).toBe(0)
    expect(compareVersions('2.1.355 (Claude Code)', '2.1.257')).toBeGreaterThan(0)
  })

  test('the pin is read from the real package.json', () => {
    expect(bunPin(readFileSync(join(ROOT, 'package.json'), 'utf8'))).toMatch(/^\d+\.\d+\.\d+$/)
    expect(bunPin('{"packageManager":"bun@1.5.0+abc"}')).toBe('1.5.0')
    expect(bunPin('{}')).toBeUndefined()
  })

  test.each([
    ['1.5.0', 'ok'],
    ['1.5.3', 'warn'],
    ['1.4.9', 'fail'],
    ['1.6.0', 'fail'],
    ['2.5.1', 'fail'],
  ] as const)('Bun %s against the 1.5.0 pin: %s', (actual, status) => {
    expect(checkBun(actual, '1.5.0').status).toBe(status)
  })

  test('a mismatch prints the exact install command', () => {
    expect(checkBun('1.4.0', '1.5.0').fix).toBe(
      'curl -fsSL https://bun.sh/install | bash -s "bun-v1.5.0"'
    )
  })

  test('an older patch than the pin fails: the lockfile may need the pin', () => {
    expect(checkBun('1.5.1', '1.5.2').status).toBe('fail')
  })

  test('git: absent and too old fail', () => {
    expect(checkGit(undefined).status).toBe('fail')
    expect(checkGit('2.30.9').status).toBe('fail')
    expect(checkGit('2.31.0').status).toBe('ok')
  })
})

describe('checkClone', () => {
  const clone: CloneFacts = {
    role: contributor,
    primary: '/c',
    shallow: false,
    hasMain: true,
    hasMergeBase: true,
    remotes: [
      { name: 'upstream', pushUrls: ['https://github.com/sovrium/sovrium.git'] },
      { name: 'origin', pushUrls: ['git@github.com:ada/sovrium.git'] },
    ],
  }
  const statuses = (facts: Partial<CloneFacts>) =>
    checkClone({ ...clone, ...facts }).map((check) => check.status)

  test('a fork and an upstream, whatever they are called', () => {
    expect(checkClone(clone)).toEqual([
      { title: 'Clone', status: 'ok', detail: '/c, pushes go to "origin"' },
    ])
  })

  test('a contributor with no fork is warned; the maintainer is not', () => {
    const remotes = clone.remotes.slice(0, 1)
    expect(statuses({ remotes })).toEqual(['warn'])
    expect(statuses({ remotes, role: maintainer })).toEqual(['ok'])
  })

  test('a shallow clone fails once the merge base is out of reach', () => {
    expect(statuses({ shallow: true, hasMergeBase: false })).toEqual(['fail'])
    expect(statuses({ shallow: true })).toEqual(['warn'])
    expect(statuses({ shallow: true, role: maintainer })).toEqual(['ok'])
  })

  test('no plain .git, or no main, fails', () => {
    expect(statuses({ primary: undefined })).toEqual(['fail'])
    expect(statuses({ hasMain: false })).toEqual(['fail'])
  })
})

describe('the rest', () => {
  test('role: absent warns, malformed fails, both name the fix', () => {
    expect(checkRole(contributor).status).toBe('ok')
    expect(checkRole({ ...contributor, source: 'absent' })).toMatchObject({
      status: 'warn',
      fix: 'bun run setup',
    })
    expect(checkRole({ ...contributor, source: 'malformed' }).status).toBe('fail')
  })

  test('.env.local names what is missing', () => {
    expect(checkEnvLocal(undefined).detail).toContain('MOCK_SERVER_PORT')
    expect(checkEnvLocal('AI_TEST_PORT=1\nWEBHOOK_TEST_PORT=2\nMOCK_SERVER_PORT=3').status).toBe(
      'ok'
    )
  })

  test('memory warns and never fails, and always says which gate is whose', () => {
    const small = checkMemory(4 * 1024 ** 3, 1024 ** 3)
    expect(small.status).toBe('warn')
    // A 16 GB machine reports slightly less than 16 GiB.
    const enough = checkMemory(15.6 * 1024 ** 3, 1024 ** 3)
    expect(enough.status).toBe('ok')
    for (const check of [small, enough]) expect(check.detail).toContain('gates:lane')
  })

  test('browser: each state has its own fix', () => {
    expect(checkBrowser({ path: undefined, present: false, startError: undefined }).status).toBe(
      'fail'
    )
    expect(checkBrowser({ path: '/x', present: false, startError: undefined }).fix).toBe(
      'bun run setup'
    )
    expect(checkBrowser({ path: '/x', present: true, startError: 'libnss3.so' }).fix).toContain(
      'install-deps'
    )
    expect(checkBrowser({ path: '/x', present: true, startError: undefined }).status).toBe('ok')
  })

  test('Docker is optional: absent is fine, silent is a warning', () => {
    expect(checkDocker(false, () => false).status).toBe('ok')
    expect(checkDocker(true, () => false).status).toBe('warn')
    expect(checkDocker(true, () => true).status).toBe('ok')
  })

  test('Claude Code: absent is fine, too old matters to a contributor only', () => {
    expect(checkClaudeCode(undefined, contributor).status).toBe('ok')
    expect(checkClaudeCode('2.1.200', contributor).status).toBe('warn')
    expect(checkClaudeCode('2.1.200', maintainer).status).toBe('ok')
  })
})

const copy = (name: string, state: CopyReading['state']): CopyReading => ({
  snapshot: {
    name,
    repository: `https://github.com/x/${name}.git`,
    pin: name,
    tag: 'v{version}',
    version: '2.0.0',
    commit: 'a'.repeat(40),
    packages: [name],
  },
  state,
  copy: { tag: 'v1.0.0', commit: 'b'.repeat(40), files: 1 },
})

describe('checkVendor', () => {
  test('absent and partly fetched are both fine', () => {
    expect(checkVendor([copy('hono', 'absent')])).toMatchObject({ status: 'ok' })
    expect(checkVendor([copy('hono', 'current'), copy('bun', 'absent')]).detail).toContain('1 of 2')
  })

  test('a stale copy warns and its fix fetches that one alone, never what was left out', () => {
    const check = checkVendor([copy('hono', 'stale'), copy('bun', 'absent')])
    expect(check).toMatchObject({ status: 'warn', fix: 'bun run vendor:fetch --only hono' })
    expect(check.detail).toContain('hono is v1.0.0, the pin is v2.0.0')
  })

  test('a folder nobody fetched warns, and its fix never replaces it', () => {
    const check = checkVendor([copy('hono', 'foreign')])
    expect(check.status).toBe('warn')
    expect(check.fix).not.toContain('--force')
  })
})

describe('hooks', () => {
  test('every hook the real settings wire is a script this repository ships', () => {
    const commands = hookCommands(readFileSync(join(ROOT, '.claude', 'settings.json'), 'utf8'))
    expect(commands.length).toBeGreaterThan(5)
    for (const command of commands)
      expect(command).toMatch(/^bun "\$\{CLAUDE_PROJECT_DIR:-\.\}\/scripts\/hooks\/[\w-]+\.ts"/)
  })

  test('a hook that exits non-zero, or hides an error behind `|| true`, fails', () => {
    const run = { command: 'bun "x/scripts/hooks/a.ts" || true', exitCode: 0, stderr: '' }
    expect(checkHooks([run]).status).toBe('ok')
    expect(checkHooks([run, { ...run, exitCode: 1 }]).status).toBe('fail')
    const hidden = checkHooks([{ ...run, stderr: 'error: Cannot find module' }])
    expect(hidden.status).toBe('fail')
    expect(hidden.detail).toContain('scripts/hooks/a.ts')
  })
})

test('exit code: only a failure is non-zero', () => {
  const ok = { title: 'x', status: 'ok', detail: 'd' } as const
  expect(exitCodeOf([ok, { ...ok, status: 'warn' }])).toBe(0)
  expect(exitCodeOf([ok, { ...ok, status: 'fail' }])).toBe(1)
})

test('every problem prints its fix', () => {
  expect(renderCheck({ title: 'Bun', status: 'fail', detail: 'old', fix: 'do this' })).toBe(
    '  fail  Bun: old\n        fix: do this'
  )
})
