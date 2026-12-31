/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { unknownChangelogScopes, type GitAdapter } from '../release/analyze-commits'
import {
  CANARIES,
  MIN_ALLOWLIST_NAMES,
  runPublicChangelogScopeDrift,
} from './check-public-changelog-scopes'

const NUL = '\x00'

/** One pending commit on a product path, scoped `scope`, since v1.2.3. */
const gitWith = (scope: string, overrides: Partial<GitAdapter> = {}): GitAdapter => ({
  getLatestTag: async () => 'v1.2.3',
  listReleaseTags: async () => ['v1.2.3'],
  getUnrelatedRoot: async () => null,
  getCurrentVersion: async () => '1.2.3',
  getLog: async () => `abc1234 feat(${scope}): add a thing\n${NUL}`,
  getChangedFiles: async () => new Map([['abc1234', ['src/index.ts']]]),
  ...overrides,
})

/** An allowlist of `names`, padded past the floor. */
const allowing = (names: readonly string[]): readonly string[] => [
  ...names,
  ...Array.from({ length: MIN_ALLOWLIST_NAMES }, (_, i) => `pad${i}`),
]

describe('Public Changelog Scope Drift', () => {
  test.each(CANARIES.map((c) => [c.name, c.input, c.expect] as const))(
    'canary: %s',
    (_name, input, expected) => {
      expect(unknownChangelogScopes(input.changelog, input.allowlist).length > 0).toBe(
        expected === 'flag'
      )
    }
  )

  test('an admitted scope passes', async () => {
    const outcome = await runPublicChangelogScopeDrift(gitWith('tables'), allowing(['tables']))
    expect(outcome.ok).toBe(true)
  })

  test('an invented scope fails and names itself', async () => {
    const outcome = await runPublicChangelogScopeDrift(gitWith('console'), allowing(['tables']))
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('  console')
  })

  test('a non-product commit never reaches the public changelog', async () => {
    const git = gitWith('unit', {
      getChangedFiles: async () => new Map([['abc1234', ['scripts/x.ts']]]),
    })
    expect((await runPublicChangelogScopeDrift(git, allowing(['tables']))).ok).toBe(true)
  })

  test('no reachable release tag abstains instead of analysing all history', async () => {
    const git = gitWith('console', { getLatestTag: async () => null })
    const outcome = await runPublicChangelogScopeDrift(git, allowing(['tables']))
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain('abstained')
  })

  test('an allowlist below the floor throws rather than passing', async () => {
    await expect(runPublicChangelogScopeDrift(gitWith('tables'), ['tables'])).rejects.toThrow()
  })

  test('the real allowlist clears the floor', async () => {
    const outcome = await runPublicChangelogScopeDrift(gitWith('tables'))
    expect(outcome.ok).toBe(true)
  })
})
