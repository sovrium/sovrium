/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import {
  FETCHED_PATH,
  parseFetched,
  parseSnapshots,
  pinnedVersion,
  readCopies,
  SNAPSHOTS_PATH,
  stateOf,
  tagOf,
} from './vendored-snapshots'

const ROOT = join(import.meta.dir, '..', '..')
const A = 'a'.repeat(40)
const B = 'b'.repeat(40)

const row = {
  name: 'hono',
  repository: 'https://github.com/honojs/hono.git',
  pin: 'hono',
  tag: 'v{version}',
  version: '5.0.3',
  commit: A,
  packages: ['hono'],
}
const notice = {
  upstream: 'LICENSE.md',
  file: 'licenses/MIT-x.txt',
  commit: A,
  sha256: 'c'.repeat(64),
}
const text = (...rows: readonly object[]): string => JSON.stringify({ snapshots: rows })

describe('parseSnapshots', () => {
  test('a well-formed row', () => {
    expect(parseSnapshots(text(row))).toEqual([row])
    expect(parseSnapshots(text({ ...row, notice }))).toEqual([{ ...row, notice }])
  })

  test.each([
    ['a name that leaves vendor/', { name: '../src' }],
    ['a hidden name', { name: '.git' }],
    ['another transport', { repository: 'git@github.com:honojs/hono.git' }],
    ['credentials in the URL', { repository: 'https://me:secret@github.com/honojs/hono.git' }],
    ['another host', { repository: 'https://example.com/honojs/hono.git' }],
    ['an option for a tag', { tag: '--upload-pack=x {version}' }],
    ['a tag that names no version', { tag: 'v5.0.3' }],
    ['a range', { version: '^5.0.3' }],
    ['a short commit', { commit: 'abc123' }],
    ['no package', { packages: [] }],
    ['a notice outside licenses/', { notice: { ...notice, file: 'licenses/../LICENSE.md' } }],
    ['a notice above the upstream', { notice: { ...notice, upstream: '../LICENSE' } }],
    ['a notice with no hash', { notice: { ...notice, sha256: undefined } }],
  ])('%s is refused', (_name, over) => {
    expect(() => parseSnapshots(text({ ...row, ...over }))).toThrow(SNAPSHOTS_PATH)
  })

  test('one name twice, or no rows at all, is refused', () => {
    expect(() => parseSnapshots(text(row, row))).toThrow('twice')
    expect(() => parseSnapshots('{}')).toThrow('snapshots')
  })
})

test('tagOf follows each upstream naming in the real record', () => {
  const record = parseSnapshots(readFileSync(join(ROOT, SNAPSHOTS_PATH), 'utf8'))
  const tags = Object.fromEntries(record.map((snapshot) => [snapshot.name, tagOf(snapshot)]))
  expect(tags['effect']).toStartWith('effect@')
  expect(tags['bun']).toStartWith('bun-v')
  expect(tags['hono']).toMatch(/^v\d/)
})

describe('pinnedVersion', () => {
  const manifest = JSON.stringify({
    packageManager: 'bun@1.5.0+abc',
    dependencies: { hono: '5.0.3' },
    devDependencies: { 'drizzle-kit': '^1.0.0' },
  })

  test('reads the runtime, a dependency and a dev dependency, as written', () => {
    expect(pinnedVersion(manifest, 'packageManager')).toBe('1.5.0')
    expect(pinnedVersion(manifest, 'hono')).toBe('5.0.3')
    expect(pinnedVersion(manifest, 'drizzle-kit')).toBe('^1.0.0')
    expect(pinnedVersion(manifest, 'zod')).toBeUndefined()
  })
})

describe('the local copy', () => {
  const made: string[] = []
  afterEach(() => {
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  test('stateOf', () => {
    const copy = { tag: 'v1', commit: A, files: 1 }
    expect(stateOf({ commit: A }, copy, true)).toBe('current')
    expect(stateOf({ commit: B }, copy, true)).toBe('stale')
    expect(stateOf({ commit: A }, undefined, true)).toBe('foreign')
    // Recorded, then deleted by hand: the folder decides.
    expect(stateOf({ commit: A }, copy, false)).toBe('absent')
  })

  test('an unreadable or partly wrong record keeps only what it can trust', () => {
    const copy = { tag: 'v1', commit: A, files: 1 }
    expect(parseFetched(undefined)).toEqual({})
    expect(parseFetched('{ not json')).toEqual({})
    expect(parseFetched('[]')).toEqual({})
    expect(parseFetched(JSON.stringify({ hono: copy, bun: { commit: A } }))).toEqual({ hono: copy })
  })

  test('readCopies reads the folder and its record together', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-vendored-'))
    made.push(root)
    const put = (path: string, content: string): void => {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), content)
    }
    put(SNAPSHOTS_PATH, text(row, { ...row, name: 'effect' }, { ...row, name: 'bun' }))
    put(FETCHED_PATH, JSON.stringify({ hono: { tag: 'v5.0.2', commit: B, files: 1 } }))
    put('vendor/hono/a.ts', '')
    put('vendor/bun/a.ts', '')
    expect(readCopies(root).map(({ snapshot, state }) => [snapshot.name, state])).toEqual([
      ['hono', 'stale'],
      ['effect', 'absent'],
      ['bun', 'foreign'],
    ])
  })
})
