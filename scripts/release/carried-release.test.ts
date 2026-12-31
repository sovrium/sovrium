/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { parseReleaseNotes } from '../../src/domain/kernel/markdown/release-notes'
import { analyze, createRealGitAdapter, ReleaseBaselineError } from './analyze-commits'
import {
  CARRIED_RELEASE_PATH,
  higherBump,
  readCarriedRelease,
  sectionsOf,
  withCarriedSections,
} from './carried-release'
import { carriedOf } from './carry-release'

/**
 * The tests on a real history run up to 29 `git` commands each.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(60_000)

const HEADER = '## [1.3.0](https://example.com/compare/v1.2.0...v1.3.0) (2026-01-02)'
const NOTES = `${HEADER}\n\n### Features\n\n- **forms**: save a draft\n- a thing\n\n### Bug Fixes\n\n- **tables**: keep the sort order\n`

describe('the sections of a changelog', () => {
  test('come back as they were from a changelog with nothing of its own', () => {
    const empty = `${HEADER}\n\n_No user-facing changes in this release._\n`
    expect(withCarriedSections(empty, sectionsOf(NOTES))).toBe(NOTES)
  })

  test('go after the entries already there, heading by heading', () => {
    const own = `${HEADER}\n\n### BREAKING CHANGES\n\n- gone\n\n### Bug Fixes\n\n- newer\n`
    expect(withCarriedSections(own, sectionsOf(NOTES))).toBe(
      `${HEADER}\n\n### BREAKING CHANGES\n\n- gone\n\n### Features\n\n- **forms**: save a draft\n- a thing\n\n### Bug Fixes\n\n- newer\n- **tables**: keep the sort order\n`
    )
  })

  test('refuse a line that is no entry, rather than lose it', () => {
    expect(() => sectionsOf(`${NOTES}\n### Notes\n\n- by hand\n`)).toThrow(/### Notes/)
  })
})

test('the higher bump wins, and none is none', () => {
  expect(higherBump('patch', 'major')).toBe('major')
  expect(higherBump(null, 'minor')).toBe('minor')
  expect(higherBump(null, null)).toBeNull()
})

describe('a release pending when the history begins again', () => {
  let repo: string

  const git = (...args: readonly string[]): string =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf-8' }).trim()
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(repo, path)), { recursive: true })
    writeFileSync(join(repo, path), text)
    git('add', path)
  }
  const commit = (message: string): void => {
    write('src/index.ts', `${message}\n`)
    git('commit', '--quiet', '-m', message)
  }
  const at = (version: string) => ({
    ...createRealGitAdapter(repo),
    getCurrentVersion: async () => version,
  })
  const carry = async (): Promise<void> => {
    const outcome = carriedOf(await analyze(at('1.2.0')))
    if ('refusal' in outcome) throw new Error(outcome.refusal)
    write(CARRIED_RELEASE_PATH, JSON.stringify(outcome.carried))
    git('commit', '--quiet', '-m', 'chore: carry the release')
  }
  const beginAgain = (): void => {
    git('checkout', '--quiet', '--orphan', 'fresh')
    git('commit', '--quiet', '-m', 'chore: the engine')
  }

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'sovrium-carried-'))
    git('init', '--quiet', '-b', 'main')
    for (const [key, value] of [
      ['user.email', 'test@example.com'],
      ['user.name', 'Test'],
      ['commit.gpgsign', 'false'],
    ] as const)
      git('config', key, value)
    commit('feat: initial')
    git('tag', 'v1.2.0')
    commit('feat(forms): save a draft\n\nCloses #7')
    commit('fix(tables): keep the sort order')
  })

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true })
  })

  test('gives the first commit of the new history the notes of the old one', async () => {
    const before = await analyze(at('1.2.0'))
    await carry()
    beginAgain()
    git('commit', '--quiet', '--allow-empty', '-m', 'release: publish')

    const after = await analyze(at('1.2.0'))
    expect(after.newVersion).toBe('1.3.0')
    expect(sectionsOf(after.changelog)).toEqual(sectionsOf(before.changelog))
    expect(after.closesIssues).toEqual([7])
    expect(after.publicCommitCount).toBe(2)
    expect(after.carriedFrom).toBe('v1.2.0')
  })

  // The two tags share no history: a compare link between them answers nothing.
  test('links its heading to the release page, in a form the binary reads', async () => {
    await carry()
    beginAgain()

    const { changelog } = await analyze(at('1.2.0'))
    expect(changelog).toStartWith(
      '## [1.3.0](https://github.com/sovrium/sovrium/releases/tag/v1.3.0) ('
    )
    expect(changelog).not.toContain('/compare/')
    expect(parseReleaseNotes(changelog)._tag).toBe('Parsed')
  })

  test('adds what was committed since the root', async () => {
    await carry()
    beginAgain()
    commit('fix(pages): open a page once')

    const { changelog } = await analyze(at('1.2.0'))
    expect(changelog).toContain(
      '- **pages**: open a page once\n- **tables**: keep the sort order\n'
    )
  })

  test('is read by no range that starts at a tag', async () => {
    await carry()
    expect((await analyze(at('1.2.0'))).carriedFrom).toBeNull()

    beginAgain()
    git('tag', 'v1.3.0')
    commit('fix(pages): open a page once')
    const next = await analyze(at('1.3.0'))
    expect(next.newVersion).toBe('1.3.1')
    expect(next.changelog).not.toContain('save a draft')
    expect(next.changelog).toContain('/compare/v1.3.0...v1.3.1)')
  })

  test('is refused when it follows another release', async () => {
    await carry()
    write(
      CARRIED_RELEASE_PATH,
      JSON.stringify({ ...(await readCarriedRelease(repo)), from: 'v1.1.0' })
    )
    beginAgain()
    await expect(analyze(at('1.2.0'))).rejects.toThrow(ReleaseBaselineError)
  })

  test('cannot be made on the new history, nor out of nothing', async () => {
    git('tag', 'v1.3.0')
    expect(carriedOf(await analyze(at('1.3.0')))).toHaveProperty('refusal')
    git('tag', '-d', 'v1.3.0')
    beginAgain()
    commit('feat: later')
    expect(carriedOf(await analyze(at('1.2.0')))).toHaveProperty('refusal')
  })

  test('a file that is not one is an error, never "none"', async () => {
    write(CARRIED_RELEASE_PATH, '{"from":"v1.2.0"}')
    await expect(readCarriedRelease(repo)).rejects.toThrow()
  })
})
