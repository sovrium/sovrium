/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import { CommandServiceLive } from '../lib/effect/command-service'
import {
  commitOfTag,
  countFiles,
  explainGitFailure,
  fetchFile,
  fetchSnapshot,
  gitEnv,
  parseVendorArgs,
  planFor,
  rewriteRecord,
} from './vendor-fetch'
import type { Snapshot } from '../lib/vendored-snapshots'

/**
 * The set-up builds an upstream with `git`, and each fetch runs up to six commands.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(60_000)

const HONO = 'https://github.com/honojs/hono.git'

describe('parseVendorArgs', () => {
  const names = ['hono', 'bun']

  test('nothing means everything', () => {
    expect(parseVendorArgs([], names)).toEqual({ kind: 'fetch', only: [], force: false })
  })

  test('--only repeats, in both spellings, beside --force', () => {
    expect(parseVendorArgs(['--only', 'hono', '--only=bun', '--force'], names)).toEqual({
      kind: 'fetch',
      only: ['hono', 'bun'],
      force: true,
    })
  })

  test('an unknown name, a missing one, an unknown flag and a mixed --update-pins are refused', () => {
    for (const argv of [
      ['--only', 'react'],
      ['--only'],
      ['--all'],
      ['--update-pins', '--force'],
      ['hono'],
    ])
      expect(parseVendorArgs(argv, names).kind).toBe('error')
  })
})

const never = (): boolean => {
  throw new Error('the files are counted only for a copy that reads current')
}

describe('planFor', () => {
  test('a copy that is there is only replaced when it is ours and wrong, or on --force', () => {
    expect(planFor({ state: 'absent' }, false, never)).toBe('fetch')
    expect(planFor({ state: 'stale' }, false, never)).toBe('replace')
    expect(planFor({ state: 'foreign' }, false, never)).toBe('refuse')
    expect(planFor({ state: 'foreign' }, true, never)).toBe('replace')
    expect(planFor({ state: 'current' }, false, () => true)).toBe('skip')
    expect(planFor({ state: 'current' }, false, () => false)).toBe('replace')
    expect(planFor({ state: 'current' }, true, never)).toBe('replace')
  })
})

describe('what the person reads when git fails', () => {
  test('no network is said as such, and that nothing needs the folder', () => {
    const said = explainGitFailure(
      HONO,
      'fatal: unable to access: Could not resolve host: github.com'
    )
    expect(said).toContain('github.com did not answer')
    expect(said).toContain('optional')
  })

  test("anything else is git's own last line", () => {
    expect(explainGitFailure(HONO, "warning: x\nfatal: couldn't find remote ref\n")).toContain(
      "fatal: couldn't find remote ref"
    )
  })
})

test('gitEnv drops the caller’s repository and never prompts', () => {
  expect(
    gitEnv({ PATH: '/bin', GIT_DIR: '/r/.git', GIT_INDEX_FILE: 'x', EMPTY: undefined })
  ).toEqual({ PATH: '/bin', GIT_TERMINAL_PROMPT: '0' })
})

test('commitOfTag peels an annotated tag and reads a lightweight one', () => {
  expect(commitOfTag('aaa\trefs/tags/v5.0.3\nbbb\trefs/tags/v5.0.3^{}')).toBe('bbb')
  expect(commitOfTag('ccc\trefs/tags/effect@4.2.1')).toBe('ccc')
  expect(commitOfTag('')).toBeUndefined()
})

const line = (name: string, commit: string): string =>
  `    { "name": "${name}", "version": "1.0.0", "commit": "${commit}" }`

test('rewriteRecord moves one row and leaves every other byte', () => {
  // Two rows at the same version: the first match in the file is the wrong one.
  const text = `{\n  "$comment": ["kept"],\n  "snapshots": [\n${line('a', 'x')},\n${line('b', 'y')}\n  ]\n}\n`
  expect(rewriteRecord(text, 'b', { version: '1.0.1', commit: 'z' })).toBe(
    text.replace(line('b', 'y'), line('b', 'z').replace('1.0.0', '1.0.1'))
  )
  expect(rewriteRecord(text, 'c', { version: '2.0.0', commit: 'z' })).toBe(text)
})

const noticeRecord = (version: string, commit: string, sha256: string): string =>
  JSON.stringify({
    snapshots: [{ name: 'a', version, commit, notice: { file: 'f', commit, sha256 } }],
  })
    .replaceAll(':"', ': "')
    .replace('"notice":', '"notice": ')

test('rewriteRecord moves a notice with its row, though both name one commit', () => {
  const notice = { upstream: 'LICENSE', file: 'f', commit: 'z', sha256: 'new' }
  expect(
    rewriteRecord(noticeRecord('1.0.0', 'x', 'old'), 'a', { version: '1.0.1', commit: 'z', notice })
  ).toBe(noticeRecord('1.0.1', 'z', 'new'))
})

describe('fetchSnapshot, from a local upstream', () => {
  let base = ''
  let upstream = ''
  let commit = ''

  const git = (...args: readonly string[]): string => {
    const result = Bun.spawnSync(
      ['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args],
      {
        cwd: upstream,
        // No setting of the machine: a system-wide Git LFS would store `pointer.big` as a pointer.
        env: { ...gitEnv(process.env), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
      }
    )
    if (result.exitCode !== 0) throw new Error(result.stderr.toString())
    return result.stdout.toString().trim()
  }

  const snapshot = (over: Partial<Snapshot> = {}): Snapshot => ({
    name: 'demo',
    repository: `file://${upstream}`,
    pin: 'demo',
    tag: 'v{version}',
    version: '1.0.0',
    commit,
    packages: ['demo'],
    ...over,
  })

  const fetchInto = (scratch: string, over: Partial<Snapshot> = {}) =>
    Effect.runPromise(
      fetchSnapshot(snapshot(over), scratch).pipe(
        Effect.match({
          onFailure: (error) => ({ failed: error.message }),
          onSuccess: (copy) => ({ copy }),
        }),
        Effect.provide(CommandServiceLive)
      )
    )

  beforeAll(() => {
    base = mkdtempSync(join(tmpdir(), 'sovrium-vendor-fetch-'))
    upstream = join(base, 'upstream')
    mkdirSync(join(upstream, 'src'), { recursive: true })
    git('init', '--quiet')
    // As GitHub does; without it a filtered fetch brings everything, and proves nothing.
    git('config', 'uploadpack.allowFilter', 'true')
    git('config', 'uploadpack.allowAnySHA1InWant', 'true')
    // Attributes that would rewrite, filter or drop files if they were obeyed.
    writeFileSync(
      join(upstream, '.gitattributes'),
      '*.txt text eol=crlf\n*.id ident\nleft-out.md export-ignore\n*.big filter=lfs\n'
    )
    writeFileSync(join(upstream, 'lines.txt'), 'one\ntwo\n')
    writeFileSync(join(upstream, 'keyword.id'), '$Id$\n')
    writeFileSync(join(upstream, 'left-out.md'), 'kept\n')
    writeFileSync(join(upstream, 'pointer.big'), 'raw\n')
    writeFileSync(join(upstream, 'src', 'né.ts'), 'export {}\n')
    writeFileSync(join(upstream, 'run.sh'), '#!/bin/sh\n')
    chmodSync(join(upstream, 'run.sh'), 0o755)
    symlinkSync('run.sh', join(upstream, 'link'))
    symlinkSync('src', join(upstream, 'linked-dir'))
    git('add', '.')
    git('commit', '--quiet', '-m', 'one')
    git('tag', '-a', 'v1.0.0', '-m', 'annotated')
    commit = git('rev-parse', 'HEAD')
  })

  afterAll(() => rmSync(base, { recursive: true, force: true }))

  test('the upstream bytes, modes and links, and nothing of git', async () => {
    const scratch = join(base, 'whole')
    expect(await fetchInto(scratch)).toEqual({ copy: { tag: 'v1.0.0', commit, files: 9 } })
    const tree = join(scratch, 'tree')
    expect(countFiles(tree)).toBe(9)
    expect(readFileSync(join(tree, 'lines.txt'), 'utf8')).toBe('one\ntwo\n')
    expect(readFileSync(join(tree, 'keyword.id'), 'utf8')).toBe('$Id$\n')
    expect(readFileSync(join(tree, 'pointer.big'), 'utf8')).toBe('raw\n')
    expect(existsSync(join(tree, 'left-out.md'))).toBe(true)
    expect(lstatSync(join(tree, 'run.sh')).mode & 0o111).not.toBe(0)
    expect(readlinkSync(join(tree, 'link'))).toBe('run.sh')
    expect(existsSync(join(tree, '.git'))).toBe(false)
  })

  test('a tag that is not at the recorded commit is refused, and no tree is written', async () => {
    const scratch = join(base, 'moved')
    const result = await fetchInto(scratch, { commit: 'f'.repeat(40) })
    expect(result).toHaveProperty('failed')
    expect(JSON.stringify(result)).toContain(`points at ${commit}`)
    expect(existsSync(join(scratch, 'tree'))).toBe(false)
  })

  test('fetchFile reads one file at the recorded commit', async () => {
    const read = fetchFile(snapshot(), 'lines.txt', join(base, 'one-file'))
    expect(await Effect.runPromise(read.pipe(Effect.provide(CommandServiceLive)))).toBe('one\ntwo')
  })

  test('a tag the upstream does not have fails with what git said', async () => {
    const result = await fetchInto(join(base, 'missing'), { version: '9.9.9' })
    expect(JSON.stringify(result)).toContain('v9.9.9')
  })
})
