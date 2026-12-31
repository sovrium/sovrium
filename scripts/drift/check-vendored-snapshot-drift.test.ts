/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** Every assertion the check makes has an input here that turns it red. */

import { describe, expect, test } from 'bun:test'
import { NOTICE_RULE, noticeHash } from '../lib/upstream-notice'
import {
  evaluateVendoredSnapshots,
  resolveInstalledVersions,
  type SnapshotInput,
} from './check-vendored-snapshot-drift'
import type { Snapshot } from '../lib/vendored-snapshots'

const snapshot = (name: string, over: Partial<Snapshot> = {}): Snapshot => ({
  name,
  repository: `https://github.com/x/${name}.git`,
  pin: name,
  tag: 'v{version}',
  version: '1.0.0',
  commit: 'a'.repeat(40),
  packages: [name],
  ...over,
})

const NAMES = ['a', 'b', 'c', 'd', 'e']

const FILE = 'licenses/a.txt'
const NOTICE = {
  upstream: 'LICENSE',
  file: FILE,
  commit: 'a'.repeat(40),
  sha256: noticeHash('MIT'),
}
const framed = (body: string): string => `Ours.\n${NOTICE_RULE}\n${body}\n\n${NOTICE_RULE}\n`

const aligned = (over: Partial<SnapshotInput> = {}): SnapshotInput => ({
  snapshots: NAMES.map((name) => snapshot(name, name === 'a' ? { notice: NOTICE } : {})),
  packageJson: JSON.stringify({
    dependencies: Object.fromEntries(NAMES.map((name) => [name, '1.0.0'])),
  }),
  installed: Object.fromEntries(NAMES.map((name) => [name, '1.0.0'])),
  tracked: ['package.json'],
  notices: { [FILE]: framed('MIT') },
  ...over,
})

const pins = (a: string): string =>
  JSON.stringify({
    dependencies: { ...Object.fromEntries(NAMES.map((name) => [name, '1.0.0'])), a },
  })

describe('evaluateVendoredSnapshots', () => {
  test('aligned passes and names every tag', () => {
    const outcome = evaluateVendoredSnapshots(aligned())
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain('v1.0.0')
  })

  test.each([
    [
      'a bump that left the record behind',
      { packageJson: pins('1.0.1') },
      'package.json pins 1.0.1',
    ],
    ['a range, which names no one tag', { packageJson: pins('^1.0.0') }, '[not exact]'],
    ['a pin that is gone', { packageJson: JSON.stringify({ dependencies: {} }) }, '[not pinned] a'],
    [
      'a lockfile that resolved another version',
      { installed: { ...aligned().installed, b: '1.0.2' } },
      'bun.lock resolves `b` to 1.0.2',
    ],
    [
      'a package the lockfile does not hold',
      { installed: { ...aligned().installed, c: null } },
      '[not installed] c',
    ],
    [
      'a committed reading copy',
      { tracked: ['package.json', 'vendor/hono/a.ts', 'vendor/hono/b.ts'] },
      '2 file(s) are tracked under vendor/, first vendor/hono/a.ts',
    ],
    ['a notice reworded by hand', { notices: { [FILE]: framed('ISC') } }, 'word for word'],
    ['a notice whose file is gone', { notices: {} }, `${FILE} is missing`],
    [
      'a notice the bump left behind',
      {
        snapshots: NAMES.map((name) =>
          snapshot(name, name === 'a' ? { notice: NOTICE, commit: 'b'.repeat(40) } : {})
        ),
      },
      'vendor:fetch --update-pins && bun run build:licenses',
    ],
  ] as const)('%s fails', (_name, over, said) => {
    const outcome = evaluateVendoredSnapshots(aligned(over))
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(said)
  })

  test('a second package of the same row is held too', () => {
    const outcome = evaluateVendoredSnapshots(
      aligned({
        snapshots: [
          snapshot('a', { packages: ['a', 'a-kit'], notice: NOTICE }),
          ...NAMES.slice(1).map((name) => snapshot(name)),
        ],
        installed: { ...aligned().installed, 'a-kit': '0.9.0' },
      })
    )
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('`a-kit` to 0.9.0')
  })

  test('a record that lost a row or its notice, or a git that did not answer, throws rather than passes', () => {
    expect(() => evaluateVendoredSnapshots(aligned({ snapshots: [snapshot('a')] }))).toThrow(
      'snapshot(s) recorded'
    )
    expect(() => evaluateVendoredSnapshots(aligned({ tracked: [] }))).toThrow('git ls-files')
    expect(() =>
      evaluateVendoredSnapshots(aligned({ snapshots: NAMES.map((name) => snapshot(name)) }))
    ).toThrow('notice(s) recorded')
  })
})

describe('resolveInstalledVersions', () => {
  // Trailing commas and all, as Bun writes it.
  const lock = `{
  "lockfileVersion": 1,
  "packages": {
    "@better-auth/cimd": ["@better-auth/cimd@1.7.31", "", { "peerDependencies": { "hono": "^4.0.0" } }, "sha512-x=="],
    "hono": ["hono@5.0.3", "", {}, "sha512-y=="],
  },
}`

  test('reads top-level entries, scoped names included, never a peer range', () => {
    expect(resolveInstalledVersions(lock, ['hono', '@better-auth/cimd', 'effect'])).toEqual({
      hono: '5.0.3',
      '@better-auth/cimd': '1.7.31',
      effect: null,
    })
  })

  test('a lockfile with no packages map throws', () => {
    expect(() => resolveInstalledVersions('{ "lockfileVersion": 1 }', ['hono'])).toThrow('packages')
  })
})
