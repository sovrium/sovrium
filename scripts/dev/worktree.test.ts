/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  freeName,
  parsePorcelainZ,
  parseWorktreeArgs,
  predictClobber,
  worktreePathFor,
} from './worktree'

/**
 * The set-up builds a repository with `git`, and the tests against it start the
 * script up to seven times, each start running more `git`. Bun's default of 5 s
 * runs out on a busy machine.
 */
setDefaultTimeout(120_000)

describe('parseWorktreeArgs', () => {
  test('new takes one <type>/<slug>, base main unless --base', () => {
    expect(parseWorktreeArgs(['new', 'chore/x-y'])).toEqual({
      kind: 'new',
      type: 'chore',
      slug: 'x-y',
      base: 'main',
      install: true,
      dryRun: false,
    })
    expect(
      parseWorktreeArgs(['--', 'new', 'docs/a', '--base', 'chore/integrate-z', '--no-install'])
    ).toMatchObject({ base: 'chore/integrate-z', install: false })
  })

  test('refuses an unknown type, a non-kebab slug and a dangling --base', () => {
    expect(typeof parseWorktreeArgs(['new', 'wip/x'])).toBe('string')
    expect(typeof parseWorktreeArgs(['new', 'chore/Bad_Slug'])).toBe('string')
    expect(typeof parseWorktreeArgs(['new', 'chore/x', '--base'])).toBe('string')
    expect(typeof parseWorktreeArgs([])).toBe('string')
  })

  test('the value of --base or --into is not read as a positional', () => {
    expect(parseWorktreeArgs(['remove', '--into', 'chore/integrate-z', 'x'])).toEqual({
      kind: 'remove',
      target: 'x',
      into: 'chore/integrate-z',
      abandon: false,
      dryRun: false,
    })
    expect(parseWorktreeArgs(['adopt', 'a.md', 'b.md'])).toEqual({
      kind: 'adopt',
      files: ['a.md', 'b.md'],
      force: false,
    })
  })
})

describe('pure helpers', () => {
  test('a worktree is a sibling named after the primary checkout', () => {
    expect(worktreePathFor('/c/sovrium', 'x')).toBe('/c/sovrium-x')
  })

  test('porcelain -z skips a rename source', () => {
    expect(parsePorcelainZ('R  new.md\0old.md\0?? x.ts\0')).toEqual([
      { status: 'R ', path: 'new.md' },
      { status: '??', path: 'x.ts' },
    ])
  })

  test('a peer line is one the shared ancestor never had; an own deletion is one it had', () => {
    const report = predictClobber('a\nb\npeer\n', 'a\n', 'a\nb\n')
    expect(report.peerLines).toEqual(['peer'])
    expect(report.ownDeletions).toEqual(['b'])
  })

  test('a line main committed after the merge base is kept by the merge, never a peer line', () => {
    const report = predictClobber('a\nlanded\npeer\n', 'a\n', 'a\n', 'a\nlanded\n')
    expect(report.peerLines).toEqual(['peer'])
    expect(report.landedOnMain).toEqual(['landed'])
    expect(report.ownDeletions).toEqual([])
  })

  test('freeName suffixes a collision', () => {
    expect(freeName(new Set(['x', 'x-w']), 'x', 'w')).toBe('x-w-2')
    expect(freeName(new Set(), 'x', 'w')).toBe('x')
  })
})

const sh = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

describe('against a throwaway repository', () => {
  const SCRIPT = join(import.meta.dir, 'worktree.ts')
  let root: string
  let primary: string
  const tool = (cwd: string, ...args: string[]) => {
    const proc = Bun.spawnSync(['bun', SCRIPT, ...args], { cwd })
    return { code: proc.exitCode, out: `${proc.stdout.toString()}${proc.stderr.toString()}` }
  }

  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'sovrium-worktree-')))
    primary = join(root, 'repo')
    mkdirSync(primary)
    sh(primary, 'init', '--quiet', '-b', 'main')
    sh(primary, 'config', 'user.email', 'test@example.com')
    sh(primary, 'config', 'user.name', 'Test')
    sh(primary, 'config', 'commit.gpgsign', 'false')
    writeFileSync(join(primary, '.gitignore'), '.env.local\ncaptures/\n')
    writeFileSync(join(primary, 'notes.md'), 'one\ntwo\n')
    sh(primary, 'add', '.gitignore', 'notes.md')
    sh(primary, 'commit', '--quiet', '-m', 'chore: seed')
  })

  afterAll(() => rmSync(root, { recursive: true, force: true }))

  test('new: the worktree, its branch and a .env.local with free ports', () => {
    const result = tool(primary, 'new', 'chore/alpha', '--no-install')
    expect(result.code).toBe(0)
    const path = join(root, 'repo-alpha')
    expect(sh(path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('chore/alpha')
    expect(readFileSync(join(path, '.env.local'), 'utf8')).toContain('AI_TEST_PORT=4110')
    // A second worktree must not reuse the first one's block.
    expect(tool(primary, 'new', 'chore/beta', '--no-install').code).toBe(0)
    expect(readFileSync(join(root, 'repo-beta', '.env.local'), 'utf8')).toContain(
      'AI_TEST_PORT=4111'
    )
    expect(tool(primary, 'new', 'chore/alpha', '--no-install').code).toBe(1)
    // Each claim is released once its `.env.local` is written.
    expect(readdirSync(join(primary, '.git', 'sovrium-helper-ports'))).toEqual([])
  })

  test('list: branch, merged-or-not, dirty-or-not', () => {
    const { code, out } = tool(primary, 'list')
    expect(code).toBe(0)
    expect(out).toContain(`${primary}  main  [primary, clean, here]`)
    expect(out).toContain(`${join(root, 'repo-alpha')}  chore/alpha  [merged, clean]`)
  })

  test('adopt copies a file dirty in the primary checkout, and only that', () => {
    const alpha = join(root, 'repo-alpha')
    writeFileSync(join(primary, 'notes.md'), 'one\ntwo\npeer line\n')
    writeFileSync(join(primary, 'fresh.md'), 'untracked\n')
    const { code, out } = tool(alpha, 'adopt', 'notes.md', 'fresh.md', '.gitignore')
    expect(code).toBe(0)
    expect(out).toContain('  - notes.md')
    expect(out).toContain('  - fresh.md')
    expect(out).toContain('skip .gitignore: clean')
    expect(readFileSync(join(alpha, 'notes.md'), 'utf8')).toContain('peer line')
    expect(tool(alpha, 'adopt', 'notes.md').code).toBe(1)
    expect(tool(primary, 'adopt', 'notes.md').code).toBe(1)
  })

  test('predict-clobber names a peer line the branch would drop', () => {
    const beta = join(root, 'repo-beta')
    writeFileSync(join(beta, 'notes.md'), 'one\n')
    sh(beta, 'commit', '--quiet', '-am', 'docs: trim notes')
    const { code, out } = tool(beta, 'predict-clobber', '--base', 'main')
    expect(code).toBe(1)
    expect(out).toContain('< peer line')
    expect(out).toContain('1 line(s) your branch or its base replaced')
  })

  test('predict-clobber: once main COMMITS the line, the merge keeps it and nothing is flagged', () => {
    const beta = join(root, 'repo-beta')
    sh(primary, 'commit', '--quiet', '-m', 'docs: land the peer line', 'notes.md')
    const { code, out } = tool(beta, 'predict-clobber', '--base', 'main')
    expect(code).toBe(0)
    expect(out).not.toContain('< peer line')
    expect(out).toContain('1 line(s) main committed since your base')
  })

  test('remove: refuses dirty and unmerged work, moves captures, then removes', () => {
    const alpha = join(root, 'repo-alpha')
    const beta = join(root, 'repo-beta')
    expect(tool(primary, 'remove', 'alpha').out).toContain('uncommitted work')
    expect(tool(primary, 'remove', 'alpha', '--abandon').code).toBe(1)
    expect(tool(primary, 'remove', 'beta').out).toContain('not merged into main')
    mkdirSync(join(beta, 'captures'))
    writeFileSync(join(beta, 'captures', 'shot.png'), 'x')
    expect(tool(primary, 'remove', 'beta', '--abandon', '--dry-run').code).toBe(0)
    expect(existsSync(beta)).toBe(true)
    expect(tool(primary, 'remove', 'beta', '--abandon').code).toBe(0)
    expect(existsSync(beta)).toBe(false)
    expect(readFileSync(join(primary, 'captures', 'shot.png'), 'utf8')).toBe('x')
    expect(tool(primary, 'remove', 'nope').code).toBe(1)
    expect(tool(primary, 'remove', primary).code).toBe(1)
    expect(existsSync(alpha)).toBe(true)
  })
})
