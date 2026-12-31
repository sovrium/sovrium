/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import {
  announcementsInMarkdown,
  announcementsInTypeScript,
  baselineKey,
  compareVersions,
  isDue,
  parseVersion,
  resolveRelease,
  runRefusalVersionDrift,
  sentenceAnnouncements,
} from './check-refusal-version'
import type { GitAdapter } from '../release/analyze-commits'

const RELEASE_051 = parseVersion('0.51.0')

describe('versions', () => {
  test('a two-part version is the .0 patch', () => {
    expect(parseVersion('0.52')).toEqual([0, 52, 0])
    expect(parseVersion('v0.50.1')).toEqual([0, 50, 1])
  })

  test('compares numerically, not as text', () => {
    expect(compareVersions(parseVersion('0.9.0'), parseVersion('0.10.0'))).toBeLessThan(0)
    expect(compareVersions(parseVersion('0.51'), parseVersion('0.51.0'))).toBe(0)
  })
})

describe('the sentence grammar', () => {
  test.each([
    ['it is refused from 0.52.0.', '0.52.0'],
    ['This combination will be refused from 0.50.0.', '0.50.0'],
    ['It still starts; from 0.52.0 it is refused.', '0.52.0'],
    ['From 0.50.0 the app is refused', '0.50.0'],
    ['the old name is still read until 0.50.0.', '0.50.0'],
    ['Deprecated, refused from 0.52: remove it.', '0.52'],
    ['the value is never written. Version 0.52.0 refuses it.', '0.52.0'],
    ['`sovrium validate` warns; 0.52.0 refuses it.', '0.52.0'],
    ['Fix them now: 0.51 will refuse them.', '0.51'],
    ['It warns until 0.51, which refuses it.', '0.51'],
    ['the three it warns about before refusing them in 0.52.', '0.52'],
  ])('reads %p', (text, version) => {
    expect(sentenceAnnouncements(text).map((found) => found.version)).toEqual([version])
  })

  test.each([
    'has been refused since 0.46.',
    'refused in a later release',
    'valid until 2026-08-31',
    '0.51 refuses nine shapes',
    'The thirteen config shapes Sovrium 0.51 refuses, each with the fix.',
    '0.51 said 0.52.0 would refuse these seven.',
    'An engine older than 0.38 refuses a bundle that carries an asset.',
  ])('does not read %p', (text) => {
    expect(sentenceAnnouncements(text)).toEqual([])
  })
})

describe('TypeScript sources', () => {
  test('a version constant and a removedIn property are announcements', () => {
    const found = announcementsInTypeScript(
      'a.ts',
      "const REFUSED_FROM = '0.52.0'\nexport const T = [{ deprecatedIn: '0.51', removedIn: '0.52' }]\n"
    )
    expect(found.map((a) => a.phrase)).toEqual(["REFUSED_FROM = '0.52.0'", "removedIn = '0.52'"])
  })

  test('a comment is never read, a string always is', () => {
    const found = announcementsInTypeScript(
      'a.ts',
      "// refused from 0.41\n/** refused from 0.44 */\nconst m = 'it is refused from 0.50.0'\n"
    )
    expect(found).toHaveLength(1)
    expect(found[0]?.line).toBe(3)
  })

  test('a template literal is read around its placeholders', () => {
    const found = announcementsInTypeScript(
      'a.ts',
      'const m = `${sentence} This combination will be refused from 0.50.0.`\n'
    )
    expect(found.map((a) => a.version)).toEqual(['0.50.0'])
  })

  test('an until holding a template expression is not a version', () => {
    expect(
      announcementsInTypeScript('a.ts', "const p = { until: '{{at.instant}}' } // 0.1\n")
    ).toEqual([])
  })
})

describe('the upgrade guide', () => {
  const guide = [
    '# Upgrade',
    '- refused from 0.50 outside any section',
    '## Upgrading from 0.50 to 0.51',
    '- warns until 0.51, which refuses it',
    '```',
    '## Upgrading from 0.1 to 0.2 (inside a fence, not a heading)',
    '```',
    '- refused from 0.51 still in the newest section',
    '## Upgrading from 0.48 to 0.49',
    '- warns until 0.51, which refuses it',
    '## Related reading',
    '- refused from 0.40 after the sections',
  ].join('\n')

  test('a section of an older release is history; the newest section and other prose are judged', () => {
    const found = announcementsInMarkdown('g.md', guide, RELEASE_051)
    expect(found.map((a) => [a.line, a.history])).toEqual([
      [2, false],
      [4, false],
      [8, false],
      [10, true],
      [12, false],
    ])
    expect(found.filter((a) => isDue(a, RELEASE_051)).map((a) => a.line)).toEqual([2, 4, 8, 12])
  })

  test('the same section is judged while it is the release being cut', () => {
    const found = announcementsInMarkdown('g.md', guide, parseVersion('0.49.0'))
    expect(found.find((a) => a.line === 10)?.history).toBe(false)
  })
})

const fakeGit = (log: string, tag: string | null = 'v0.50.0'): GitAdapter => ({
  getLatestTag: async () => tag,
  listReleaseTags: async () => ['v0.50.0'],
  getUnrelatedRoot: async () => null,
  getLog: async () => log,
  getCurrentVersion: async () => '0.50.0',
  getChangedFiles: async () => new Map(),
})

describe('the release being cut', () => {
  test('no releasable commit: the current version', async () => {
    const release = await resolveRelease(fakeGit('abc1234 chore: tidy\n\0'), '0.50.0')
    expect(release.version).toEqual([0, 50, 0])
  })

  test('a fix only: the patch, which refuses nothing', async () => {
    const release = await resolveRelease(fakeGit('abc1234 fix(tables): keep sort\n\0'), '0.50.0')
    expect(release.version).toEqual([0, 50, 1])
  })

  test('a feature: the next minor, before package.json says so', async () => {
    const release = await resolveRelease(fakeGit('abc1234 feat(tables): sort\n\0'), '0.50.0')
    expect(release.version).toEqual([0, 51, 0])
  })

  test('no reachable history: package.json, and the report says so', async () => {
    const release = await resolveRelease(fakeGit('', null), '0.50.0')
    expect(release.version).toEqual([0, 50, 0])
    expect(release.basis).toContain('package.json 0.50.0 only')
  })
})

const run = (root: string, baseline: readonly string[] = []) =>
  runRefusalVersionDrift({
    root,
    release: { version: RELEASE_051, basis: 'test' },
    baseline,
    floors: false,
  })

describe('the run', () => {
  const roots: string[] = []
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  })

  const tree = (files: Record<string, string>): string => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-refusal-version-'))
    roots.push(root)
    writeFileSync(join(root, 'package.json'), '{ "version": "0.50.0" }\n')
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    return root
  }

  test('fails on a planted warning naming the release being cut, with file and line', async () => {
    const root = tree({
      'src/x/warn.ts': "export const m = 'kept as written; it is refused from 0.51.0.'\n",
      'src/x/ok.ts': "export const m = 'it is refused from 0.52.0.'\n",
      'src/x/warn.test.ts': "const m = 'refused from 0.40'\n",
      'src/x/payload.generated.ts': "export const m = 'refused from 0.40'\n",
    })
    const outcome = await run(root)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('src/x/warn.ts:1')
    expect(outcome.report).not.toContain('ok.ts')
    expect(outcome.report).not.toContain('warn.test.ts')
    expect(outcome.report).not.toContain('payload.generated.ts')
  })

  test('passes a tree whose promises are all later, and a baselined row', async () => {
    const root = tree({
      'src/x/ok.ts': "export const m = 'it is refused from 0.52.0.'\n",
      'src/x/rule.docs.md': 'This shape is refused from 0.46.\n',
    })
    expect((await run(root)).ok).toBe(false)
    const outcome = await run(root, ['src/x/rule.docs.md :: refused from 0.46'])
    expect(outcome.ok).toBe(true)
  })

  test('the baseline key carries no line number', () => {
    const [found] = announcementsInMarkdown('a.md', '\n\nrefused from 0.46', RELEASE_051)
    expect(found && baselineKey(found)).toBe('a.md :: refused from 0.46')
  })
})
