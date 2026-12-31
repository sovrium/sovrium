/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import MarkdownIt from 'markdown-it'
import { parseReleaseNotes } from '@/domain/kernel/markdown/release-notes'
import { formatText } from '../lib/format'
import {
  type GitAdapter,
  type ParsedCommit,
  PublicChangelogExclusionError,
  RELEASE_TAG_GLOB,
  RELEASE_TAG_PATTERN,
  ReleaseBaselineError,
  analyze,
  analyzeCommits,
  assertBaselineMatchesPackage,
  createRealGitAdapter,
  bumpVersion,
  determineBump,
  extractIssueReferences,
  filterProductCommits,
  generateChangelog,
  generatePublicChangelog,
  isProductCommit,
  isPubliclyExcluded,
  parseChangedFiles,
  parseCommit,
  publicChangelogProseLeaks,
  publicProsePreflightLeaks,
  resolveBaseline,
  resolveOutputPath,
  escapeChangelogDescription,
  validatePublicChangelogExclusions,
} from './analyze-commits'
import {
  PUBLIC_CHANGELOG_EXCLUSIONS,
  type PublicChangelogExclusion,
} from './public-changelog-exclusions'

/**
 * The tests on a real repository build its history commit by commit, up to 57 processes.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(120_000)

// ─── Helpers ──────────────────────────────────────────────────────

/** Build a raw commit string matching git log format */
function rawCommit(hash: string, subject: string, body = ''): string {
  return body ? `${hash} ${subject}\n${body}` : `${hash} ${subject}`
}

/** Build a minimal GitAdapter for testing */
function createTestGit(
  overrides: Partial<GitAdapter> & {
    version?: string
    log?: string
    /** hash → changed paths, for product/internal classification */
    changed?: Record<string, readonly string[]>
    /** Release tags present in the repo, regardless of reachability from HEAD */
    releaseTags?: readonly string[]
  }
): GitAdapter {
  return {
    getLatestTag: overrides.getLatestTag ?? (async () => 'v0.0.2'),
    // Defaults are kept CONSISTENT with getCurrentVersion below: the newest release
    // tag and package.json must agree, or analyze() refuses to run.
    listReleaseTags:
      overrides.listReleaseTags ?? (async () => overrides.releaseTags ?? ['v0.0.1', 'v0.0.2']),
    getLog: overrides.getLog ?? (async () => overrides.log ?? ''),
    getCurrentVersion: overrides.getCurrentVersion ?? (async () => overrides.version ?? '0.0.2'),
    getUnrelatedRoot: overrides.getUnrelatedRoot ?? (async () => null),
    // Default: no path data, so nothing classifies as product. Tests that assert on
    // the changelog's entries must declare `changed` (or override getChangedFiles).
    getChangedFiles:
      overrides.getChangedFiles ?? (async () => new Map(Object.entries(overrides.changed ?? {}))),
  }
}

// ─── parseCommit ──────────────────────────────────────────────────

describe('parseCommit', () => {
  test('parses feat commit', () => {
    const result = parseCommit('abc1234 feat(auth): add OAuth2 support')
    expect(result).toEqual({
      hash: 'abc1234',
      type: 'feat',
      scope: 'auth',
      description: 'add OAuth2 support',
      breaking: false,
      body: '',
    })
  })

  test('parses fix commit without scope', () => {
    const result = parseCommit('def5678 fix: handle empty response')
    expect(result).toEqual({
      hash: 'def5678',
      type: 'fix',
      scope: null,
      description: 'handle empty response',
      breaking: false,
      body: '',
    })
  })

  test('parses breaking change with ! marker', () => {
    const result = parseCommit('aaa1111 feat(api)!: remove legacy endpoint')
    expect(result).toMatchObject({ breaking: true, type: 'feat' })
  })

  test('parses breaking change from body', () => {
    const raw = rawCommit(
      'bbb2222',
      'feat: new auth system',
      'BREAKING CHANGE: token format changed'
    )
    const result = parseCommit(raw)
    expect(result).toMatchObject({ breaking: true })
  })

  test('parses BREAKING-CHANGE with hyphen in body', () => {
    const raw = rawCommit('ccc3333', 'refactor: update API', 'BREAKING-CHANGE: new response format')
    const result = parseCommit(raw)
    expect(result).toMatchObject({ breaking: true })
  })

  test('filters merge commits', () => {
    expect(parseCommit('abc1234 Merge branch "feature" into main')).toBeNull()
    expect(parseCommit('abc1234 Merge pull request #123 from user/branch')).toBeNull()
  })

  test('filters [skip ci] commits', () => {
    expect(parseCommit('abc1234 chore: update deps [skip ci]')).toBeNull()
    expect(parseCommit('abc1234 fix: something [Skip CI]')).toBeNull()
  })

  test('filters release: commits', () => {
    expect(parseCommit('abc1234 release: 0.0.3')).toBeNull()
  })

  test('filters [TDD] commits', () => {
    expect(parseCommit('abc1234 [TDD] Implement spec-001')).toBeNull()
  })

  test('filters chore(release): commits', () => {
    expect(parseCommit('abc1234 chore(release): 0.0.3 [skip ci]')).toBeNull()
  })

  test('filters dependabot bump commits', () => {
    expect(parseCommit('abc1234 Bump typescript from 5.8.0 to 5.9.0')).toBeNull()
  })

  test('returns null for non-conventional commits', () => {
    expect(parseCommit('abc1234 just a random message')).toBeNull()
  })

  test('returns null for empty input', () => {
    expect(parseCommit('')).toBeNull()
  })

  test('handles perf type', () => {
    const result = parseCommit('abc1234 perf(db): optimize query plan')
    expect(result).toMatchObject({ type: 'perf', scope: 'db' })
  })

  test('handles chore type', () => {
    const result = parseCommit('abc1234 chore: update lockfile')
    expect(result).toMatchObject({ type: 'chore', scope: null })
  })
})

// ─── determineBump ────────────────────────────────────────────────

describe('determineBump', () => {
  test('returns null for empty commits', () => {
    expect(determineBump([])).toBeNull()
  })

  test('returns null for non-releasable commits only', () => {
    const commits: ParsedCommit[] = [
      { hash: 'a', type: 'chore', scope: null, description: 'update', breaking: false, body: '' },
      { hash: 'b', type: 'docs', scope: null, description: 'readme', breaking: false, body: '' },
      { hash: 'c', type: 'ci', scope: null, description: 'fix yaml', breaking: false, body: '' },
    ]
    expect(determineBump(commits)).toBeNull()
  })

  test('returns patch for fix only', () => {
    const commits: ParsedCommit[] = [
      { hash: 'a', type: 'fix', scope: null, description: 'bug', breaking: false, body: '' },
    ]
    expect(determineBump(commits)).toBe('patch')
  })

  test('returns minor for feat', () => {
    const commits: ParsedCommit[] = [
      { hash: 'a', type: 'feat', scope: null, description: 'new', breaking: false, body: '' },
    ]
    expect(determineBump(commits)).toBe('minor')
  })

  test('returns major for breaking change', () => {
    const commits: ParsedCommit[] = [
      { hash: 'a', type: 'fix', scope: null, description: 'fix', breaking: true, body: '' },
    ]
    expect(determineBump(commits)).toBe('major')
  })

  test('highest bump wins: feat > fix → minor', () => {
    const commits: ParsedCommit[] = [
      { hash: 'a', type: 'fix', scope: null, description: 'fix', breaking: false, body: '' },
      { hash: 'b', type: 'feat', scope: null, description: 'new', breaking: false, body: '' },
    ]
    expect(determineBump(commits)).toBe('minor')
  })

  test('breaking always wins: breaking fix > feat → major', () => {
    const commits: ParsedCommit[] = [
      { hash: 'a', type: 'feat', scope: null, description: 'new', breaking: false, body: '' },
      { hash: 'b', type: 'fix', scope: null, description: 'fix', breaking: true, body: '' },
    ]
    expect(determineBump(commits)).toBe('major')
  })

  test('perf triggers patch', () => {
    const commits: ParsedCommit[] = [
      { hash: 'a', type: 'perf', scope: null, description: 'fast', breaking: false, body: '' },
    ]
    expect(determineBump(commits)).toBe('patch')
  })
})

// ─── bumpVersion ──────────────────────────────────────────────────

describe('bumpVersion', () => {
  test('bumps patch', () => {
    expect(bumpVersion('0.0.2', 'patch')).toBe('0.0.3')
  })

  test('bumps minor (resets patch)', () => {
    expect(bumpVersion('0.0.2', 'minor')).toBe('0.1.0')
  })

  // SemVer §4: while major is 0 the API is already advertised as unstable, so a
  // breaking change advances the minor. Reaching 1.0.0 is a deliberate product
  // statement, never a side effect of one `refactor!:` commit.
  test('bumps minor for a breaking change while major is 0', () => {
    expect(bumpVersion('0.0.2', 'major')).toBe('0.1.0')
    expect(bumpVersion('0.15.2', 'major')).toBe('0.16.0')
  })

  test('bumps major for a breaking change once major is >= 1', () => {
    expect(bumpVersion('1.0.0', 'major')).toBe('2.0.0')
    expect(bumpVersion('2.7.3', 'major')).toBe('3.0.0')
  })

  test('handles higher versions', () => {
    expect(bumpVersion('1.5.9', 'patch')).toBe('1.5.10')
    expect(bumpVersion('1.5.9', 'minor')).toBe('1.6.0')
    expect(bumpVersion('1.5.9', 'major')).toBe('2.0.0')
  })
})

// ─── generateChangelog ────────────────────────────────────────────

describe('generateChangelog', () => {
  test('generates changelog with features and fixes', () => {
    const commits: ParsedCommit[] = [
      {
        hash: 'abc1234',
        type: 'feat',
        scope: 'auth',
        description: 'add OAuth2',
        breaking: false,
        body: '',
      },
      {
        hash: 'def5678',
        type: 'fix',
        scope: 'api',
        description: 'handle empty response',
        breaking: false,
        body: '',
      },
    ]

    const result = generateChangelog(commits, '0.1.0', 'v0.0.2', '2026-03-03')

    expect(result).toContain('## [0.1.0]')
    expect(result).toContain('https://github.com/sovrium/sovrium/compare/v0.0.2...v0.1.0')
    expect(result).toContain('### Features')
    expect(result).toContain('**auth**: add OAuth2')
    expect(result).toContain('### Bug Fixes')
    expect(result).toContain('**api**: handle empty response')
    // Per-commit SHAs/links are intentionally stripped: the changelog is read by people who have no checkout
    expect(result).not.toContain('abc1234')
    expect(result).not.toContain('([')
  })

  test('includes breaking changes section', () => {
    const commits: ParsedCommit[] = [
      {
        hash: 'aaa1111',
        type: 'feat',
        scope: 'api',
        description: 'remove legacy endpoint',
        breaking: true,
        body: '',
      },
    ]

    const result = generateChangelog(commits, '1.0.0', 'v0.1.0', '2026-03-03')
    expect(result).toContain('### BREAKING CHANGES')
    expect(result).toContain('remove legacy endpoint')
    expect(result).not.toContain('aaa1111')
  })

  test('leaves out a type that announces nothing to a user', () => {
    const chore: ParsedCommit = {
      hash: 'def5678',
      type: 'refactor',
      scope: 'core',
      description: 'simplify logic',
      breaking: false,
      body: '',
    }

    expect(generateChangelog([chore], '0.1.0', 'v0.0.2', '2026-03-03')).not.toContain('simplify')
  })

  test('formats commit without scope', () => {
    const commits: ParsedCommit[] = [
      {
        hash: 'abc1234',
        type: 'fix',
        scope: null,
        description: 'fix crash',
        breaking: false,
        body: '',
      },
    ]

    const result = generateChangelog(commits, '0.0.3', 'v0.0.2', '2026-03-03')
    expect(result).toContain('- fix crash')
    // No scope ⇒ no bold-scope prefix; no per-commit link ⇒ no `([sha](...))` signature
    expect(result).not.toContain('**')
    expect(result).not.toContain('([')
  })
})

// ─── analyzeCommits ───────────────────────────────────────────────

describe('analyzeCommits', () => {
  test('parses multiple commits separated by null byte', () => {
    const raw = [
      rawCommit('abc1234', 'feat(auth): add OAuth2'),
      rawCommit('def5678', 'fix(api): handle empty response'),
    ].join('\0')

    const result = analyzeCommits(raw)
    expect(result).toHaveLength(2)
    expect(result[0]!.type).toBe('feat')
    expect(result[1]!.type).toBe('fix')
  })

  test('filters out non-conventional and skip-pattern commits', () => {
    const raw = [
      rawCommit('abc1234', 'feat: real feature'),
      rawCommit('bbb2222', 'Merge branch "main"'),
      rawCommit('ccc3333', 'chore: update [skip ci]'),
      rawCommit('ddd4444', 'just some message'),
    ].join('\0')

    const result = analyzeCommits(raw)
    expect(result).toHaveLength(1)
    expect(result[0]!.description).toBe('real feature')
  })

  test('returns empty for empty input', () => {
    expect(analyzeCommits('')).toHaveLength(0)
    expect(analyzeCommits('  ')).toHaveLength(0)
  })
})

// ─── extractIssueReferences ──────────────────────────────────────

describe('extractIssueReferences', () => {
  test('extracts Closes #N from body', () => {
    const commits: ParsedCommit[] = [
      {
        hash: 'a',
        type: 'fix',
        scope: null,
        description: 'fix bug',
        breaking: false,
        body: 'Closes #7',
      },
    ]
    expect(extractIssueReferences(commits)).toEqual([7])
  })

  test('extracts Fixes and Resolves (case-insensitive)', () => {
    const commits: ParsedCommit[] = [
      {
        hash: 'a',
        type: 'fix',
        scope: null,
        description: 'fix (fixes #3)',
        breaking: false,
        body: 'RESOLVES #12',
      },
    ]
    expect(extractIssueReferences(commits)).toEqual([3, 12])
  })

  test('extracts from description line', () => {
    const commits: ParsedCommit[] = [
      {
        hash: 'a',
        type: 'fix',
        scope: null,
        description: 'fix crash (Closes #5)',
        breaking: false,
        body: '',
      },
    ]
    expect(extractIssueReferences(commits)).toEqual([5])
  })

  test('deduplicates issue numbers', () => {
    const commits: ParsedCommit[] = [
      {
        hash: 'a',
        type: 'fix',
        scope: null,
        description: 'fix (Closes #7)',
        breaking: false,
        body: 'Closes #7',
      },
    ]
    expect(extractIssueReferences(commits)).toEqual([7])
  })

  test('collects from multiple commits, sorted', () => {
    const commits: ParsedCommit[] = [
      {
        hash: 'a',
        type: 'fix',
        scope: null,
        description: 'fix',
        breaking: false,
        body: 'Closes #12',
      },
      {
        hash: 'b',
        type: 'fix',
        scope: null,
        description: 'fix',
        breaking: false,
        body: 'Fixes #3',
      },
    ]
    expect(extractIssueReferences(commits)).toEqual([3, 12])
  })

  test('returns empty for no references', () => {
    const commits: ParsedCommit[] = [
      { hash: 'a', type: 'fix', scope: null, description: 'fix bug', breaking: false, body: '' },
    ]
    expect(extractIssueReferences(commits)).toEqual([])
  })

  // Regression: the unguarded `#(\d+)` matched a HEX COLOUR sitting in prose and
  // produced issue 1133, which CI would have tried to close on the public repo.
  // The real commit body this is taken from also has to keep working, so this
  // asserts both halves at once — the colour ignored, a genuine mid-line ref kept.
  test('ignores a hex colour in prose but still reads a real reference', () => {
    const commits: ParsedCommit[] = [
      {
        hash: 'a',
        type: 'fix',
        scope: null,
        description: 'correct the surface token',
        breaking: false,
        body: 'the value it PAINTS: --sv-bg resolves #001133, the surface. Closes #7',
      },
    ]
    expect(extractIssueReferences(commits)).toEqual([7])
  })

  // A commit that DOCUMENTS the convention must not become an instruction. The
  // example is quoted as code; the real trailer beneath it is not, and only that
  // one counts.
  test('ignores a reference quoted as a code example but keeps a real trailer', () => {
    const commits: ParsedCommit[] = [
      {
        hash: 'a',
        type: 'fix',
        scope: null,
        description: 'document the closing-keyword convention',
        breaking: false,
        body: 'GitHub reads a keyword mid-message, so `fix: correct it (closes #3)`\nis a form used here.\n\nCloses #42',
      },
    ]
    expect(extractIssueReferences(commits)).toEqual([42])
  })

  test('extracts multiple references from single commit body', () => {
    const commits: ParsedCommit[] = [
      {
        hash: 'a',
        type: 'fix',
        scope: null,
        description: 'fix several issues',
        breaking: false,
        body: 'Closes #7\nCloses #8\nFixes #9',
      },
    ]
    expect(extractIssueReferences(commits)).toEqual([7, 8, 9])
  })
})

// ─── analyze (integration with GitAdapter) ────────────────────────

describe('analyze', () => {
  test('returns null bump when no releasable commits', async () => {
    const git = createTestGit({
      log: [rawCommit('abc1234', 'chore: update deps'), rawCommit('def5678', 'docs: readme')].join(
        '\0'
      ),
    })

    const result = await analyze(git)
    expect(result.bump).toBeNull()
    expect(result.newVersion).toBeNull()
    expect(result.changelog).toBe('')
    expect(result.commitCount).toBe(2)
    expect(result.closesIssues).toEqual([])
  })

  test('returns patch bump for fix commits', async () => {
    const git = createTestGit({
      log: rawCommit('abc1234', 'fix(api): handle timeout'),
      changed: { abc1234: ['src/index.ts'] },
    })

    const result = await analyze(git)
    expect(result.bump).toBe('patch')
    expect(result.currentVersion).toBe('0.0.2')
    expect(result.newVersion).toBe('0.0.3')
    expect(result.changelog).toContain('### Bug Fixes')
  })

  test('returns minor bump for feat commits', async () => {
    const git = createTestGit({
      log: rawCommit('abc1234', 'feat: new feature'),
    })

    const result = await analyze(git)
    expect(result.bump).toBe('minor')
    expect(result.newVersion).toBe('0.1.0')
  })

  // The bump LEVEL stays 'major' so the changelog still renders its BREAKING
  // CHANGES section; only the computed version respects the pre-1.0 rule.
  test('returns major bump for breaking changes, versioned per SemVer 0.y.z', async () => {
    const git = createTestGit({
      log: rawCommit('abc1234', 'feat!: remove old API'),
    })

    const result = await analyze(git)
    expect(result.bump).toBe('major')
    expect(result.newVersion).toBe('0.1.0')
  })

  test('uses custom fromTag when provided', async () => {
    const captured: { from: string | null } = { from: null }
    const git = createTestGit({
      getLog: async (from) => {
        captured.from = from
        return rawCommit('abc1234', 'fix: bug')
      },
    })

    await analyze(git, 'v0.0.1')
    expect(captured.from).toBe('v0.0.1')
  })

  // A genuine first release: no release tag reachable AND none exists anywhere.
  // Contrast with the "tags exist but none reachable" case below, which throws.
  test('handles no tags (null from getLatestTag)', async () => {
    const captured: { from: string | null } = { from: 'initial' }
    const git = createTestGit({
      getLatestTag: async () => null,
      releaseTags: [],
      getLog: async (from) => {
        captured.from = from
        return rawCommit('abc1234', 'feat: first feature')
      },
    })

    const result = await analyze(git)
    expect(captured.from).toBeNull()
    expect(result.bump).toBe('minor')
    expect(result.baselineRef).toBeNull()
  })

  test('handles empty git log', async () => {
    const git = createTestGit({ log: '' })
    const result = await analyze(git)
    expect(result.bump).toBeNull()
    expect(result.commitCount).toBe(0)
  })

  test('extracts closesIssues from commit bodies', async () => {
    const git = createTestGit({
      log: [
        rawCommit('abc1234', 'fix: prevent CSS hang', 'Closes #7'),
        rawCommit('def5678', 'fix: resolve XSS issue', 'Fixes #12'),
      ].join('\0'),
    })

    const result = await analyze(git)
    expect(result.bump).toBe('patch')
    expect(result.closesIssues).toEqual([7, 12])
  })

  test('mixed types: highest bump wins', async () => {
    const git = createTestGit({
      log: [
        rawCommit('aaa1111', 'fix: bug fix'),
        rawCommit('bbb2222', 'feat: new feature'),
        rawCommit('ccc3333', 'chore: cleanup'),
      ].join('\0'),
    })

    const result = await analyze(git)
    expect(result.bump).toBe('minor')
    expect(result.commitCount).toBe(3)
  })
})

// ─── Release baseline resolution ──────────────────────────────────
//
// The baseline is the nearest RELEASE tag: `git describe --tags --abbrev=0`
// without a --match filter would return the nearest tag of any shape, so a
// backup tag sitting nearer to HEAD than the last release would become the
// baseline and truncate the commit range.
//
// The changelog HEADER comes from package.json and the BODY from the tag, so a
// wrong baseline would advertise a compare link over a body that does not cover
// that range, and compute the version bump from the truncated set too. Both
// halves are pinned below.

describe('release baseline resolution', () => {
  test('RELEASE_TAG_GLOB excludes the tag shapes that caused the defect', () => {
    // The glob is fnmatch, evaluated by git; assert the intent it encodes.
    expect(RELEASE_TAG_GLOB).toBe('v[0-9]*')
    for (const stray of ['dec080-backup', 'w4a-backup', 'backup-v0.3.0', 'vNEXT']) {
      expect(RELEASE_TAG_PATTERN.test(stray)).toBe(false)
    }
    expect(RELEASE_TAG_PATTERN.test('v0.22.2')).toBe(true)
  })

  // THE core regression: a stray non-release tag nearer to HEAD must not become
  // the baseline. A correctly-filtered `git describe` skips it, so the adapter
  // still reports the release tag — and the analyzed range is unchanged.
  test('a stray non-v tag near HEAD does not change the resolved baseline', async () => {
    const captured: { from: string | null } = { from: 'unset' }
    const git = createTestGit({
      // What `git describe --tags --abbrev=0 --match 'v[0-9]*'` returns when
      // `dec080-backup` sits between HEAD and v0.0.2: the backup tag is skipped.
      getLatestTag: async () => 'v0.0.2',
      listReleaseTags: async () => ['v0.0.1', 'v0.0.2'],
      getLog: async (from) => {
        captured.from = from
        return rawCommit('abc1234', 'fix(tables): enforce field permissions')
      },
    })

    const result = await analyze(git)

    expect(captured.from).toBe('v0.0.2')
    expect(result.baselineRef).toBe('v0.0.2')
    // The header must span the SAME range the body was taken from.
    expect(result.changelog).toContain('/compare/v0.0.2...v0.0.3')
  })

  test('rejects a baseline that passes the glob but is not a release version', async () => {
    const git = createTestGit({ getLatestTag: async () => 'v0.1.0-rc1' })
    await expect(analyze(git)).rejects.toThrow(ReleaseBaselineError)
    await expect(analyze(git)).rejects.toThrow(/not a release version/)
  })

  // The dangerous silent state: release tags exist, but none is visible from HEAD
  // (shallow clone / tags not fetched). Analyzing all of history would produce a
  // plausible-looking changelog spanning the whole project.
  test('refuses to treat an unreachable-tag repo as a first release', async () => {
    const git = createTestGit({
      getLatestTag: async () => null,
      releaseTags: ['v0.0.1', 'v0.0.2'],
    })
    await expect(analyze(git)).rejects.toThrow(ReleaseBaselineError)
    await expect(analyze(git)).rejects.toThrow(/No release tag is reachable from HEAD/)
  })

  test('refuses when the newest release tag disagrees with package.json', async () => {
    const git = createTestGit({
      getLatestTag: async () => 'v0.0.1',
      releaseTags: ['v0.0.1'],
      version: '0.22.2',
    })
    await expect(analyze(git)).rejects.toThrow(ReleaseBaselineError)
    await expect(analyze(git)).rejects.toThrow(/Release baseline mismatch/)
  })

  test('explicit --from bypasses both checks and drives the header', async () => {
    const git = createTestGit({
      getLatestTag: async () => 'v0.0.2',
      version: '0.0.2',
      log: rawCommit('abc1234', 'fix: bug'),
    })

    const result = await analyze(git, 'v0.0.1')

    expect(result.baselineRef).toBe('v0.0.1')
    // Header follows the override — header and body never disagree.
    expect(result.changelog).toContain('/compare/v0.0.1...v0.0.3')
  })

  test('resolveBaseline marks an explicit ref as explicit', async () => {
    const git = createTestGit({ getLatestTag: async () => 'v0.0.2' })
    expect(await resolveBaseline(git, 'abc1234')).toEqual({ ref: 'abc1234', explicit: true })
    expect(await resolveBaseline(git)).toEqual({ ref: 'v0.0.2', explicit: false })
  })

  test('assertBaselineMatchesPackage is a no-op for explicit and first-release baselines', () => {
    expect(() =>
      assertBaselineMatchesPackage({ ref: 'v0.0.1', explicit: true }, '0.22.2')
    ).not.toThrow()
    expect(() =>
      assertBaselineMatchesPackage({ ref: null, explicit: false }, '0.22.2')
    ).not.toThrow()
  })
})

// ─── Release baseline resolution against a REAL git repository ────
//
// The tests above run on a fake adapter, so they can prove the pure logic but NOT
// the `--match` flag. These build a throwaway repo in a temp dir (never this
// repository) and exercise the real, git-backed adapter, so real fnmatch
// semantics are what gets asserted.

// ─── --output / ANALYZE_OUTPUT_FILE ───────────────────────────────
//
// Linux caps ONE environment string at MAX_ARG_STRLEN = 128 KiB independently
// of ARG_MAX, so a long changelog handed to the next step through `env:` would
// fail with E2BIG. Routing the document through a FILE removes the ceiling.
// These tests pin the decision of WHERE it goes, and the fact that a caller
// passing nothing gets the document on stdout.

describe('resolveOutputPath', () => {
  test('--output <path> selects the file', () => {
    expect(resolveOutputPath(['--output', '/tmp/a.json'], {})).toBe('/tmp/a.json')
  })

  test('ANALYZE_OUTPUT_FILE selects the file when no flag is given', () => {
    expect(resolveOutputPath([], { ANALYZE_OUTPUT_FILE: '/tmp/b.json' })).toBe('/tmp/b.json')
  })

  test('--output wins over ANALYZE_OUTPUT_FILE', () => {
    expect(
      resolveOutputPath(['--output', '/tmp/a.json'], { ANALYZE_OUTPUT_FILE: '/tmp/b.json' })
    ).toBe('/tmp/a.json')
  })

  test('no flag and no env means stdout — the unchanged contract', () => {
    expect(resolveOutputPath(['--dry-run'], {})).toBeUndefined()
  })

  // An unset CI variable interpolates to '', and writing to a path of '' throws.
  // Doing nothing is the correct reading of "no destination configured".
  test('an empty env value is not a path', () => {
    expect(resolveOutputPath([], { ANALYZE_OUTPUT_FILE: '' })).toBeUndefined()
  })

  // `--output --dry-run` means the operator forgot the path. Creating a file
  // literally named `--dry-run` would be worse than ignoring the flag.
  test('--output followed by another flag is not a path', () => {
    expect(resolveOutputPath(['--output', '--dry-run'], {})).toBeUndefined()
  })

  test('--output at the end of argv is not a path', () => {
    expect(resolveOutputPath(['--from', 'v0.1.0', '--output'], {})).toBeUndefined()
  })

  test('the env value is still used when --output carries no path', () => {
    expect(resolveOutputPath(['--output'], { ANALYZE_OUTPUT_FILE: '/tmp/b.json' })).toBe(
      '/tmp/b.json'
    )
  })
})

describe('--output writes the analysis document (real CLI)', () => {
  let repo: string

  const sh = (cmd: string): string => execSync(cmd, { cwd: repo, encoding: 'utf-8' }).trim()

  const run = (args: readonly string[]): { exitCode: number | null; stdout: string } => {
    const proc = Bun.spawnSync(['bun', join(import.meta.dir, 'analyze-commits.ts'), ...args], {
      cwd: repo,
    })
    return { exitCode: proc.exitCode, stdout: proc.stdout.toString() }
  }

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'sovrium-output-'))
    sh('git init --quiet -b main')
    sh('git config user.email test@example.com')
    sh('git config user.name Test')
    sh('git config commit.gpgsign false')
    sh('git config tag.gpgsign false')
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ version: '0.1.0' }))
    mkdirSync(join(repo, 'src'))
    writeFileSync(join(repo, 'src', 'index.ts'), 'x\n')
    sh('git add -A')
    sh('git commit --quiet -m "feat: initial"')
    sh('git tag v0.1.0')
    writeFileSync(join(repo, 'src', 'index.ts'), 'y\n')
    sh('git add -A')
    sh('git commit --quiet -m "fix(tables): reject a stale filter"')
  })

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true })
  })

  test('the file holds the document and stdout stays empty', () => {
    const target = join(repo, 'analysis.json')
    const { exitCode, stdout } = run(['--output', target])

    expect(exitCode).toBe(0)
    // Empty, because duplicating the document into the job log serves no reader —
    // and because a consumer reading the file must not also have to drain stdout.
    expect(stdout).toBe('')

    const parsed = JSON.parse(readFileSync(target, 'utf-8')) as {
      newVersion: string
      changelog: string
    }
    expect(parsed.newVersion).toBe('0.1.1')
    expect(parsed.changelog).toContain('reject a stale filter')
  })

  test('ANALYZE_OUTPUT_FILE does the same job', () => {
    const target = join(repo, 'from-env.json')
    const proc = Bun.spawnSync(['bun', join(import.meta.dir, 'analyze-commits.ts')], {
      cwd: repo,
      env: { ...process.env, ANALYZE_OUTPUT_FILE: target },
    })

    expect(proc.exitCode).toBe(0)
    expect(proc.stdout.toString()).toBe('')
    expect(JSON.parse(readFileSync(target, 'utf-8'))).toMatchObject({ newVersion: '0.1.1' })
  })

  // The whole point of keeping the flag opt-in: a caller that does not pass it is
  // not affected at all, and the two transports carry identical bytes.
  test('with no destination the JSON still goes to stdout, identical to the file', () => {
    const target = join(repo, 'analysis.json')
    expect(run(['--output', target]).exitCode).toBe(0)
    const fromStdout = run([])

    expect(fromStdout.exitCode).toBe(0)
    expect(fromStdout.stdout).toBe(readFileSync(target, 'utf-8'))
  })
})

describe('release baseline resolution (real git)', () => {
  let repo: string

  const sh = (cmd: string): string => execSync(cmd, { cwd: repo, encoding: 'utf-8' }).trim()

  const commit = (message: string): void => {
    writeFileSync(join(repo, 'file.txt'), `${message}\n`)
    sh('git add file.txt')
    sh(`git commit --quiet -m ${JSON.stringify(message)}`)
  }

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'sovrium-baseline-'))
    sh('git init --quiet -b main')
    sh('git config user.email test@example.com')
    sh('git config user.name Test')
    sh('git config commit.gpgsign false')
    sh('git config tag.gpgsign false')
  })

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true })
  })

  // THE topology that matters: a real release tag, then later commits, then
  // backup tags sitting nearer to HEAD. An unfiltered `git describe --tags
  // --abbrev=0` returns `dec080-backup` here; the adapter must return `v0.1.0`.
  test('a stray non-v tag near HEAD does not change the resolved baseline', async () => {
    commit('feat: initial')
    sh('git tag v0.1.0')

    commit('fix(tables): enforce field permissions')
    sh('git tag dec080-backup')
    commit('fix(auth): reject stale sessions')
    sh('git tag w4a-backup')

    // Sanity: the UNFILTERED command really does pick the stray tag, so this test
    // would fail without --match rather than passing vacuously.
    expect(sh('git describe --tags --abbrev=0')).toBe('w4a-backup')

    const git = createRealGitAdapter(repo)

    expect(await git.getLatestTag()).toBe('v0.1.0')
    expect(await git.listReleaseTags()).toEqual(['v0.1.0'])
    expect(await resolveBaseline(git)).toEqual({ ref: 'v0.1.0', explicit: false })

    // And the analyzed range covers BOTH commits after the release tag — the two
    // that the truncated baseline silently dropped.
    const log = await git.getLog('v0.1.0')
    expect(log).toContain('enforce field permissions')
    expect(log).toContain('reject stale sessions')
  })

  // `backup-v0.3.0` is excluded by the glob, by shape, not by anyone
  // remembering to clean it up.
  test('excludes a tag that merely contains a version, and pre-existing backup tags', async () => {
    commit('feat: initial')
    sh('git tag v0.1.0')
    commit('chore: later work')
    sh('git tag backup-v0.3.0')
    sh('git tag release-candidate')

    const git = createRealGitAdapter(repo)
    expect(await git.getLatestTag()).toBe('v0.1.0')
    expect(await git.listReleaseTags()).toEqual(['v0.1.0'])
  })

  test('reports no baseline when the repository has never released', async () => {
    commit('feat: initial')
    sh('git tag scratch-tag')

    const git = createRealGitAdapter(repo)
    expect(await git.getLatestTag()).toBeNull()
    expect(await git.listReleaseTags()).toEqual([])
    // No release tags anywhere ⇒ genuine first release, not an error.
    expect(await resolveBaseline(git)).toEqual({ ref: null, explicit: false })
  })

  // Release tags exist but HEAD cannot see them — the shallow-clone / unfetched-tags
  // shape. Must fail loudly rather than analyze the whole history.
  test('throws when release tags exist but none is reachable from HEAD', async () => {
    commit('feat: initial')
    sh('git tag v0.1.0')
    sh('git checkout --quiet --orphan detached')
    commit('feat: unrelated history')

    const git = createRealGitAdapter(repo)
    expect(await git.getLatestTag()).toBeNull()
    expect(await git.listReleaseTags()).toEqual(['v0.1.0'])
    await expect(resolveBaseline(git)).rejects.toThrow(ReleaseBaselineError)
    await expect(resolveBaseline(git)).rejects.toThrow(/No release tag is reachable from HEAD/)
  })

  const at = (version: string): GitAdapter => ({
    ...createRealGitAdapter(repo),
    getCurrentVersion: async () => version,
  })
  const productCommit = (message: string): void => {
    mkdirSync(join(repo, 'src'), { recursive: true })
    writeFileSync(join(repo, 'src', 'index.ts'), `${message}\n`)
    sh('git add src/index.ts')
    sh(`git commit --quiet -m ${JSON.stringify(message)}`)
  }

  // The public repository: the older releases' tags sit on a history of their own,
  // and `main` begins again at one root commit carrying the tree of the last one.
  describe('a history pushed afresh beside the older tags', () => {
    beforeEach(() => {
      productCommit('feat(cli): shipped long ago')
      sh('git tag v0.50.0')
      productCommit('fix(cli): shipped in the last release')
      sh('git tag v0.51.1')
      sh('git checkout --quiet --orphan fresh')
      productCommit('feat: publish the engine')
    })

    test('the range starts at the root and the version comes from package.json', async () => {
      const root = sh('git rev-parse HEAD')
      productCommit('feat(forms): save a draft')
      productCommit('fix(tables): keep the sort order')

      const result = await analyze(at('0.51.1'))

      expect(result.baselineRef).toBe(root)
      expect(result.newVersion).toBe('0.52.0')
      expect(result.commitCount).toBe(2)
      expect(result.changelog).toContain('save a draft')
      expect(result.changelog).toContain('keep the sort order')
      expect(result.changelog).not.toContain('publish the engine')
      expect(result.changelog).not.toContain('shipped')
      // The link a reader follows, and the section the binary parses into its notes.
      expect(result.changelog).toContain(`/compare/${root}...v0.52.0`)
      expect(parseReleaseNotes(result.changelog)._tag).toBe('Parsed')
    })

    test('nothing after the root is nothing to release, except in a rehearsal', async () => {
      expect((await analyze(at('0.51.1'))).bump).toBeNull()

      const rehearsal = await analyze(at('0.51.1'), undefined, { rehearse: true })
      expect(rehearsal.newVersion).toBe('0.51.2')
      expect(rehearsal.changelog).toContain('_No user-facing changes in this release._')
    })

    test('the first release cut on it is the next baseline', async () => {
      productCommit('feat(forms): save a draft')
      sh('git tag v0.52.0')
      productCommit('fix(tables): keep the sort order')

      const result = await analyze(at('0.52.0'))
      expect(result.baselineRef).toBe('v0.52.0')
      expect(result.newVersion).toBe('0.52.1')
      expect(result.commitCount).toBe(1)
    })

    test('a rehearsal tag is never read as a release', async () => {
      const root = sh('git rev-parse HEAD')
      sh('git tag v-rehearsal-123-1')
      expect(await resolveBaseline(at('0.51.1'))).toEqual({
        ref: root,
        explicit: false,
        freshRoot: true,
      })
    })

    test('refuses when package.json names a version that has no tag here', async () => {
      await expect(resolveBaseline(at('0.51.2'))).rejects.toThrow(ReleaseBaselineError)
    })

    test('refuses a history that shares its root with the last release', async () => {
      sh('git checkout --quiet -b behind v0.50.0')
      sh('git tag -d v0.50.0')
      await expect(resolveBaseline(at('0.51.1'))).rejects.toThrow(ReleaseBaselineError)
    })

    test('refuses a history with two roots', async () => {
      sh('git checkout --quiet --orphan other')
      productCommit('chore: a third history')
      sh('git merge --quiet --allow-unrelated-histories -s ours -m merge fresh')
      await expect(resolveBaseline(at('0.51.1'))).rejects.toThrow(ReleaseBaselineError)
    })

    test('refuses a shallow clone, whose root is only where it was cut', async () => {
      productCommit('feat(forms): save a draft')
      const shallow = mkdtempSync(join(tmpdir(), 'sovrium-shallow-'))
      try {
        execSync(`git clone --quiet --depth 1 --branch fresh "file://${repo}" "${shallow}"`)
        execSync('git fetch --quiet --depth 1 origin tag v0.51.1', { cwd: shallow })
        const git = {
          ...createRealGitAdapter(shallow),
          getCurrentVersion: async () => '0.51.1',
        }
        await expect(resolveBaseline(git)).rejects.toThrow(ReleaseBaselineError)
      } finally {
        rmSync(shallow, { recursive: true, force: true })
      }
    })
  })

  test('picks the newest reachable release tag, not merely the newest tag', async () => {
    commit('feat: initial')
    sh('git tag v0.1.0')
    commit('feat: more')
    sh('git tag v0.2.0')
    commit('fix: latest')
    sh('git tag zzz-backup')

    const git = createRealGitAdapter(repo)
    expect(await git.getLatestTag()).toBe('v0.2.0')
    expect(await git.listReleaseTags()).toEqual(['v0.1.0', 'v0.2.0'])
  })

  // A log read through a fixed buffer overflows, and a swallowed ENOBUFS then
  // reads as an empty list: zero commits analysed, bump `none`, release skipped.
  // The adapter goes through `CommandService`, which reads full streams, and this
  // pins it: a log this large must come back whole.
  //
  // This has to run against a real repository — a fake adapter cannot overflow a
  // subprocess pipe.
  test('reads a log larger than 1 MiB', async () => {
    commit('feat: initial')
    sh('git tag v0.1.0')

    // 24 commits x 64 KiB of body ~= 1.5 MiB, comfortably past 1 MiB.
    const padding = 'x'.repeat(64 * 1024)
    for (let index = 0; index < 24; index += 1) {
      writeFileSync(join(repo, 'file.txt'), `change ${index}\n`)
      writeFileSync(join(repo, 'msg.txt'), `fix: padded commit ${index}\n\n${padding}\n`)
      sh('git add file.txt')
      sh('git commit --quiet -F msg.txt')
    }

    const git = createRealGitAdapter(repo)
    const log = await git.getLog('v0.1.0')

    // Sanity: the log really does exceed 1 MiB, so this cannot pass
    // vacuously if the padding is ever trimmed.
    expect(log.length).toBeGreaterThan(1024 * 1024)
    expect(analyzeCommits(log)).toHaveLength(24)
  })

  // The buffer size only decided WHEN the failure happened; the swallow decided
  // that it happened invisibly. Pin the fail-loud contract directly, so a
  // ceiling-less read (CommandService) can never be mistaken for a complete fix
  // on its own — an unreadable range must still reject.
  test('an unreadable range throws instead of reporting an empty history', async () => {
    commit('feat: initial')
    const git = createRealGitAdapter(repo)

    await expect(git.getLog('v9.9.9-does-not-exist')).rejects.toThrow()
    await expect(git.getChangedFiles('v9.9.9-does-not-exist')).rejects.toThrow()
  })

  // The release gate's checkout is a partial clone (`--filter=blob:none`) and the
  // scripts never fetch lazily (`lib/git-env.ts`). Rename detection compares file
  // CONTENTS, so a renamed-and-edited file anywhere in the window stopped the
  // release there, while a full local clone read the same window without a word.
  test('reads the changed files of a clone without blobs across an edited rename', async () => {
    const lines = Array.from({ length: 40 }, (_, index) => `line ${index}`)
    mkdirSync(join(repo, 'src'))
    writeFileSync(join(repo, 'src/old.ts'), lines.join('\n'))
    sh('git add src/old.ts')
    sh('git commit --quiet -m "feat: initial"')
    sh('git tag v0.1.0')
    mkdirSync(join(repo, 'docs'))
    sh('git mv src/old.ts docs/new.ts')
    writeFileSync(join(repo, 'docs/new.ts'), [...lines, 'one more line'].join('\n'))
    sh('git add docs/new.ts')
    sh('git commit --quiet -m "refactor: move and edit"')

    const clone = join(repo, 'blobless')
    const uploadPack = 'git -c uploadpack.allowFilter=true upload-pack'
    sh(
      `git clone --quiet --no-checkout --filter=blob:none --upload-pack '${uploadPack}' 'file://${repo}' '${clone}'`
    )
    // Sanity: the clone holds no blob, or this test would pass without the flag.
    const missing = execSync('git rev-list --objects --all --missing=print', { cwd: clone })
    expect(missing.toString().match(/^\?/gm)).toHaveLength(2)

    // Both sides of the move: the commit took a file out of a product path.
    const changed = await createRealGitAdapter(clone).getChangedFiles('v0.1.0')
    expect([...changed.values()]).toEqual([['docs/new.ts', 'src/old.ts']])
  })
})

// ─── Public changelog filtering ───────────────────────────────────
//
// The public changelog is derived from FILES TOUCHED, never from the commit scope:
// `fix(partner): …` is sometimes a real engine fix (touches src/) and sometimes pure
// app config (touches none). Only the paths tell them apart.

describe('isProductCommit', () => {
  test('accepts each product path prefix', () => {
    expect(isProductCommit(['src/index.ts'])).toBe(true)
    expect(isProductCommit(['drizzle/20260602205447_icy_northstar/migration.sql'])).toBe(true)
    expect(isProductCommit(['scripts/build/build.ts'])).toBe(true)
    expect(isProductCommit(['src/admin/config/pages/home.ts'])).toBe(true)
    expect(isProductCommit(['desktop/src/main.ts'])).toBe(true)
    expect(isProductCommit(['desktop/src-tauri/src/lib.rs'])).toBe(true)
  })

  test('desktop/ is product — it IS the downloadable app', () => {
    // The shell is not an app built with Sovrium; it is the application
    // Sovrium ships, and it has its own release assets. A fix to it changes
    // what a user's installed copy does, more visibly than most `src/` fixes,
    // since the shell is the only part a desktop user ever sees.
    expect(isProductCommit(['desktop/src-tauri/tauri.conf.json'])).toBe(true)
    // The prefix is a directory, not a string: a sibling with the same first
    // seven characters is not the shell.
    expect(isProductCommit(['desktop-notes/plan.md'])).toBe(false)
  })

  test('figma-plugin/ is product — it is the plugin a designer installs', () => {
    expect(isProductCommit(['figma-plugin/src/build-board.ts'])).toBe(true)
    expect(isProductCommit(['figma-plugin/manifest.json'])).toBe(true)
    expect(isProductCommit(['figma-plugin/README.md'])).toBe(true)
    // A directory prefix, not a string prefix.
    expect(isProductCommit(['figma-plugin-notes.md'])).toBe(false)
  })

  test('NO apps/* path is product — the console is not one of them', () => {
    // The console ships in the binary every self-hoster runs, so a fix to one of
    // its pages changes what a user's instance renders — and it is covered by
    // the `src/` prefix. An app of its own under `apps/` is run by whoever wrote
    // it, and by nobody else.
    expect(isProductCommit(['src/admin/app.ts'])).toBe(true)
    expect(isProductCommit(['src/admin/NOTES.md'])).toBe(true)
    expect(isProductCommit(['apps/crm/app.ts'])).toBe(false)
    expect(isProductCommit(['apps/crm/config/design.ts'])).toBe(false)
  })

  test('a prefix match is on the directory, not the string — `src/administration` is not it', () => {
    expect(isProductCommit(['src-notes/plan.md'])).toBe(false)
  })

  test('a template under src/templates/ is product — no carve-out (ADR-035 A4.6)', () => {
    expect(isProductCommit(['src/templates/x/app.yaml'])).toBe(true)
    expect(isProductCommit(['src/templates/catalog.json'])).toBe(true)
  })

  test('accepts exact product files', () => {
    expect(isProductCommit(['Dockerfile'])).toBe(true)
    expect(isProductCommit(['install.sh'])).toBe(true)
    expect(isProductCommit(['install.ps1'])).toBe(true)
  })

  test('rejects internal paths', () => {
    expect(isProductCommit(['apps/crm/app.ts'])).toBe(false)
    // The PRE-move spelling: history before ADR-035 A4 stays internal.
    expect(isProductCommit(['templates/crm/app.yaml'])).toBe(false)
    expect(isProductCommit(['docs/vision/VISION.md'])).toBe(false)
    expect(isProductCommit(['specs/apps/partner/x.spec.ts'])).toBe(false)
    expect(isProductCommit(['.github/workflows/ci.yml'])).toBe(false)
    expect(isProductCommit(['.claude/agents/x.md'])).toBe(false)
    expect(isProductCommit(['scripts/quality/check-quality.ts'])).toBe(false)
  })

  test('a mixed commit counts as product — it carries a real engine change', () => {
    expect(isProductCommit(['apps/crm/app.ts', 'src/domain/x.ts'])).toBe(true)
  })

  test('fails closed on an empty file list', () => {
    expect(isProductCommit([])).toBe(false)
  })
})

describe('parseChangedFiles', () => {
  test('parses NUL-delimited hash + path records', () => {
    const raw = '\0abc1234\nsrc/index.ts\nsrc/cli/index.ts\0def5678\napps/crm/app.ts'
    const result = parseChangedFiles(raw)
    expect(result.get('abc1234')).toEqual(['src/index.ts', 'src/cli/index.ts'])
    expect(result.get('def5678')).toEqual(['apps/crm/app.ts'])
  })

  test('records a path-less commit as known-but-empty', () => {
    expect(parseChangedFiles('\0abc1234').get('abc1234')).toEqual([])
  })
})

/** Minimal ParsedCommit for classification tests. */
function commit(hash: string, type: string, breaking = false): ParsedCommit {
  return { hash, type, scope: null, description: `${type} thing`, breaking, body: '' }
}

describe('filterProductCommits', () => {
  test('keeps product commits of user-facing types only', () => {
    const commits = [
      commit('a', 'feat'),
      commit('b', 'fix'),
      commit('c', 'perf'),
      commit('d', 'chore'),
      commit('e', 'docs'),
      commit('f', 'refactor'),
    ]
    const changed = new Map(commits.map((c) => [c.hash, ['src/index.ts']]))

    expect(filterProductCommits(commits, changed).map((c) => c.hash)).toEqual(['a', 'b', 'c'])
  })

  test('drops a feat that touched no product path', () => {
    const commits = [commit('a', 'feat')]
    const changed = new Map([['a', ['apps/crm/app.ts']]])
    expect(filterProductCommits(commits, changed)).toHaveLength(0)
  })

  test('keeps a breaking change of any type', () => {
    const commits = [commit('a', 'refactor', true)]
    const changed = new Map([['a', ['src/index.ts']]])
    expect(filterProductCommits(commits, changed)).toHaveLength(1)
  })

  test('drops a commit with no resolvable path data (fail closed)', () => {
    expect(filterProductCommits([commit('a', 'feat')], new Map())).toHaveLength(0)
  })
})

/** A full 40-char SHA that `hash` is a prefix of (padded with zeros). */
function fullSha(hash: string): string {
  return hash.padEnd(40, '0')
}

/** A one-entry exclusion table naming the commit abbreviated to `hash`. */
function excluded(
  hash: string,
  reason = 'introduced and removed in the same window'
): readonly PublicChangelogExclusion[] {
  return [{ sha: fullSha(hash), reason }]
}

/** A table excluding breaking `abc1234`, superseded by `successor`. */
function superseding(successor = 'def5678'): readonly PublicChangelogExclusion[] {
  return [{ sha: fullSha('abc1234'), reason: 'restated later', supersededBy: fullSha(successor) }]
}

/** Path data placing every one of `hashes` on a product path. */
function onProductPaths(hashes: readonly string[]): ReadonlyMap<string, readonly string[]> {
  return new Map(hashes.map((h) => [h, ['src/index.ts']]))
}

describe('public changelog exclusions', () => {
  test('the shipped table is well-formed', () => {
    expect(() => validatePublicChangelogExclusions(PUBLIC_CHANGELOG_EXCLUSIONS)).not.toThrow()
  })

  test('refuses an abbreviated or malformed SHA', () => {
    // The failure this guards is silent: a key that matches nothing republishes
    // the line it was meant to suppress, and reports no problem doing so.
    expect(() => validatePublicChangelogExclusions([{ sha: 'abcdef0123', reason: 'why' }])).toThrow(
      PublicChangelogExclusionError
    )
    expect(() =>
      validatePublicChangelogExclusions([{ sha: fullSha('ABCDEF1').toUpperCase(), reason: 'why' }])
    ).toThrow(PublicChangelogExclusionError)
  })

  test('refuses a blank reason', () => {
    expect(() =>
      validatePublicChangelogExclusions([{ sha: fullSha('abc1234'), reason: '   ' }])
    ).toThrow(PublicChangelogExclusionError)
  })

  test('refuses the same SHA twice', () => {
    expect(() =>
      validatePublicChangelogExclusions([
        { sha: fullSha('abc1234'), reason: 'first' },
        { sha: fullSha('abc1234'), reason: 'second' },
      ])
    ).toThrow(PublicChangelogExclusionError)
  })

  test('matches an abbreviated hash as a prefix of the recorded full SHA', () => {
    expect(isPubliclyExcluded('abc1234', excluded('abc1234'))).toBe(true)
    // A LONGER abbreviation still matches — git lengthens `%h` as the repo grows,
    // and the recorded full SHA must keep resolving when it does. (The fixture
    // pads with zeros, so `abc12340` is the 8-character abbreviation here.)
    expect(isPubliclyExcluded('abc12340', excluded('abc1234'))).toBe(true)
    expect(isPubliclyExcluded('def5678', excluded('abc1234'))).toBe(false)
  })

  test('never matches a hash too short to have come from %h', () => {
    // git's abbreviation floor is 7. Without this guard a 1-character fixture
    // hash prefix-matches any exclusion SHA starting with that character.
    expect(isPubliclyExcluded('a', excluded('abc1234'))).toBe(false)
    expect(isPubliclyExcluded('abc123', excluded('abc1234'))).toBe(false)
  })

  test('an excluded commit is absent from the public set but still in the full list', () => {
    const commits = [commit('abc1234', 'feat'), commit('def5678', 'fix')]
    const changed = new Map(commits.map((c) => [c.hash, ['src/index.ts']]))

    const publicSet = filterProductCommits(commits, changed, excluded('abc1234'))

    expect(publicSet.map((c) => c.hash)).toEqual(['def5678'])
    // The internal changelog is rendered from `commits`, which the filter never
    // touches — nothing is hidden from the history.
    expect(generateChangelog(commits, '0.2.0', 'v0.1.0', '2026-09-10')).toContain('feat thing')
  })

  test('refuses to exclude a breaking change', () => {
    const commits = [commit('abc1234', 'feat', true)]
    const changed = new Map([['abc1234', ['src/index.ts']]])

    expect(() => filterProductCommits(commits, changed, excluded('abc1234'))).toThrow(
      PublicChangelogExclusionError
    )
  })

  describe('a breaking commit superseded inside its window', () => {
    test('drops the earlier line when the named successor is breaking and publishes', () => {
      const commits = [commit('def5678', 'fix', true), commit('abc1234', 'fix', true)]
      const kept = filterProductCommits(
        commits,
        onProductPaths(['abc1234', 'def5678']),
        superseding()
      )
      expect(kept.map((c) => c.hash)).toEqual(['def5678'])
    })

    test('still refuses when the successor is absent from the window', () => {
      const commits = [commit('abc1234', 'fix', true)]
      expect(() =>
        filterProductCommits(commits, onProductPaths(['abc1234']), superseding())
      ).toThrow(PublicChangelogExclusionError)
    })

    test('still refuses when the successor is not breaking', () => {
      const commits = [commit('def5678', 'fix'), commit('abc1234', 'fix', true)]
      expect(() =>
        filterProductCommits(commits, onProductPaths(['abc1234', 'def5678']), superseding())
      ).toThrow(PublicChangelogExclusionError)
    })

    test('still refuses when the successor touched no product path', () => {
      const commits = [commit('def5678', 'fix', true), commit('abc1234', 'fix', true)]
      const changed = new Map([
        ['abc1234', ['src/index.ts']],
        ['def5678', ['docs/notes.md']],
      ])
      expect(() => filterProductCommits(commits, changed, superseding())).toThrow(
        PublicChangelogExclusionError
      )
    })

    test('still refuses when the successor is itself excluded', () => {
      const commits = [commit('def5678', 'fix', true), commit('abc1234', 'fix', true)]
      const table = [...superseding(), { sha: fullSha('def5678'), reason: 'also dropped' }]
      expect(() =>
        filterProductCommits(commits, onProductPaths(['abc1234', 'def5678']), table)
      ).toThrow(PublicChangelogExclusionError)
    })

    test('refuses a malformed or self-naming successor', () => {
      expect(() =>
        validatePublicChangelogExclusions([
          { sha: fullSha('abc1234'), reason: 'why', supersededBy: 'def5678' },
        ])
      ).toThrow(PublicChangelogExclusionError)
      expect(() =>
        validatePublicChangelogExclusions([
          { sha: fullSha('abc1234'), reason: 'why', supersededBy: fullSha('abc1234') },
        ])
      ).toThrow(PublicChangelogExclusionError)
    })
  })

  test('stays inert on a commit that was never going to publish anyway', () => {
    // Eligibility is decided BEFORE the exclusion, so an entry aimed at a
    // non-product or non-user-facing commit drops nothing and raises nothing —
    // including when that commit is breaking.
    const commits = [commit('abc1234', 'feat', true)]
    const changed = new Map([['abc1234', ['apps/crm/app.ts']]])

    expect(filterProductCommits(commits, changed, excluded('abc1234'))).toHaveLength(0)
  })

  test('an excluded commit leaves the changelog and still counts for the bump', async () => {
    const git = createTestGit({
      version: '0.1.0',
      getLatestTag: async () => 'v0.1.0',
      releaseTags: ['v0.1.0'],
      log: [
        rawCommit('abc1234', 'feat(design): a capability removed later in this window'),
        rawCommit('def5678', 'fix(tables): a real engine fix'),
      ].join('\0'),
      getChangedFiles: async () =>
        new Map([
          ['abc1234', ['src/domain/design.ts']],
          ['def5678', ['src/domain/tables.ts']],
        ]),
    })

    // `analyze` uses the shipped table, so exercise the seam the shipped table
    // feeds rather than re-listing a fixture: with no exclusion matching these
    // fixtures, both publish.
    const result = await analyze(git)
    expect(result.publicCommitCount).toBe(2)

    // …and the same input with an exclusion drops exactly one line, while the
    // bump, computed before the exclusions, is unchanged.
    const filtered = filterProductCommits(
      analyzeCommits(await git.getLog('v0.1.0')),
      await git.getChangedFiles('v0.1.0'),
      excluded('abc1234')
    )
    expect(filtered.map((c) => c.hash)).toEqual(['def5678'])
    expect(result.bump).toBe('minor')
    expect(result.changelog).toContain('a capability removed later in this window')
  })
})

describe('generatePublicChangelog', () => {
  test('emits an explicit note when no product commits shipped', () => {
    const result = generatePublicChangelog([], '0.2.0', 'v0.1.0', '2026-07-20')
    expect(result).toContain('## [0.2.0]')
    expect(result).toContain('_No user-facing changes in this release._')
  })

  test('strips internal ids from a new section before it is prepended', () => {
    const commits = analyzeCommits(
      [
        rawCommit('aaa1111', 'fix(tables): admit anonymous read of read:all tables (DEC-059)'),
        rawCommit('bbb2222', 'feat(forms): drain APP-FORMS-109 — availability.closedPage schema'),
      ].join('\0')
    )
    const result = generatePublicChangelog(commits, '0.2.0', 'v0.1.0', '2026-07-20')
    expect(result).toContain('- **tables**: admit anonymous read of read:all tables\n')
    expect(result).toContain('- **forms**: availability.closedPage schema\n')
    expect(publicChangelogProseLeaks(result)).toEqual([])
  })
})

describe('analyze — the changelog names product commits only', () => {
  test('bump comes from ALL commits; the changelog only from product ones', async () => {
    const git = createTestGit({
      version: '0.1.0',
      getLatestTag: async () => 'v0.1.0',
      releaseTags: ['v0.1.0'],
      log: [
        rawCommit('aaa1111', 'feat(partner): app-only feature'),
        rawCommit('bbb2222', 'fix(tables): engine fix'),
      ].join('\0'),
      getChangedFiles: async () =>
        new Map([
          ['aaa1111', ['apps/crm/app.ts']],
          ['bbb2222', ['src/domain/tables.ts']],
        ]),
    })

    const result = await analyze(git)

    // The apps/-only feat still drives the minor bump — filtering is presentation-only.
    expect(result.bump).toBe('minor')
    expect(result.newVersion).toBe('0.2.0')
    expect(result.commitCount).toBe(2)
    expect(result.publicCommitCount).toBe(1)

    expect(result.changelog).not.toContain('app-only feature')
    expect(result.changelog).toContain('engine fix')
  })

  test('a release with no product commit still yields a valid section', async () => {
    const git = createTestGit({
      version: '0.1.0',
      getLatestTag: async () => 'v0.1.0',
      releaseTags: ['v0.1.0'],
      log: rawCommit('aaa1111', 'feat(partner): app-only feature'),
      getChangedFiles: async () => new Map([['aaa1111', ['apps/crm/app.ts']]]),
    })

    const result = await analyze(git)
    expect(result.publicCommitCount).toBe(0)
    expect(result.changelog).toContain('_No user-facing changes in this release._')
  })
})

// ─── Markdown escaping in changelog descriptions ──────────────────

describe('escapeChangelogDescription', () => {
  const md = new MarkdownIt('commonmark')
  /** Render the description the way a changelog reader's renderer would. */
  const render = (description: string): string =>
    md.renderInline(escapeChangelogDescription(description))
  /** The visible text a reader ends up with, tags stripped. */
  const readerSees = (description: string): string => render(description).replace(/<[^>]+>/g, '')

  describe('the defects this exists to prevent', () => {
    test('v0.24.0: __proto__ survives instead of rendering as bold "proto"', () => {
      const subject = 'refuse a config carrying a __proto__ key instead of dropping it'

      // The bug: unescaped, a renderer eats the underscores entirely.
      expect(md.renderInline(subject)).toContain('<strong>proto</strong>')
      expect(md.renderInline(subject)).not.toContain('__proto__')

      // The fix: the identifier the entry is ABOUT reaches the reader.
      expect(readerSees(subject)).toContain('__proto__')
      expect(render(subject)).not.toContain('<strong>')
    })

    test('v0.11.0: a glob survives instead of being rewritten', () => {
      const subject = 'exclude apps/** from src-layer lint and apps/*/public from prettier'
      expect(readerSees(subject)).toContain('apps/**')
      expect(readerSees(subject)).toContain('apps/*/public')
      expect(render(subject)).not.toContain('<em>')
    })

    test('internal table prefixes keep their underscores', () => {
      // Rendered as emphasis, <em>sovrium</em> would silently lose the prefix.
      expect(readerSees('use correct _sovrium_ prefix for internal table names')).toContain(
        '_sovrium_'
      )
      expect(
        readerSees('prefix auth tables with _sovrium_auth_ for namespace isolation')
      ).toContain('_sovrium_auth_')
      expect(readerSees('remove _V0_/ exclusions after directory deletion')).toContain('_V0_/')
    })
  })

  describe('formatting authors wrote deliberately is left alone', () => {
    test('backtick code spans pass through byte-identical', () => {
      // A plain span, and spans whose CONTENTS would otherwise be escaped.
      for (const subject of [
        'add `sovrium types` for authoring a TypeScript config with no npm',
        'use `return yield*` for never-succeeding effects',
        'honour `ECO_*` and `__proto__` inside a code span',
      ]) {
        expect(escapeChangelogDescription(subject)).toBe(subject)
      }
      expect(render('add `sovrium types` for authoring a TypeScript config')).toContain(
        '<code>sovrium types</code>'
      )
    })

    test('intraword underscores pass through byte-identical', () => {
      // CommonMark cannot emphasise these, so escaping them would be pure churn.
      for (const subject of [
        'honour ECO_PAGE_CACHE_MAX_MB in the page cache',
        'add the oauth_client_resource table',
        'wire SMTP_TEST_SECRET into the e2e job',
      ]) {
        expect(escapeChangelogDescription(subject)).toBe(subject)
      }
    })

    test('deliberate bold stays bold', () => {
      const subject = 'make the **Zones** line a validated pointer, delete the prose map'
      expect(escapeChangelogDescription(subject)).toBe(subject)
      expect(render(subject)).toContain('<strong>Zones</strong>')
    })

    test('the asterisk/underscore asymmetry, in one line', () => {
      // The whole design: `*` is what an author reaches for to emphasise, `_` is an
      // identifier character. Same shape, opposite treatment.
      expect(escapeChangelogDescription('**bold** and __dunder__')).toBe(
        '**bold** and \\_\\_dunder\\_\\_'
      )
      const html = render('**bold** and __dunder__')
      expect(html).toContain('<strong>bold</strong>')
      expect(html).toContain('__dunder__')
    })

    test('whitespace-flanked asterisks are left alone', () => {
      // These can neither open nor close emphasis, so escaping them would be churn.
      for (const subject of ['2 * 3 = 6', 'use ECO_* and STORAGE_* prefixes']) {
        expect(render(subject)).not.toContain('<em>')
      }
      expect(escapeChangelogDescription('2 * 3 = 6')).toBe('2 * 3 = 6')
    })

    test('a description with no emphasis characters is returned unchanged', () => {
      const subject = 'refuse a config that declares two tables with the same name'
      expect(escapeChangelogDescription(subject)).toBe(subject)
    })
  })

  describe('over-escaping guard: the whole shipped corpus', () => {
    test('leaves every backticked and intraword-underscore subject untouched', () => {
      // Sampled from real commit subjects; none of these may change.
      const mustNotChange = [
        'add `sovrium types` for authoring a TypeScript config with no npm',
        'stop `--update-stories` eating the paragraph after an AC table',
        'map ECO_PAGE_CACHE_MAX_MB to its enforcement site',
        'rename oauth_client_resource to oauth_client_resources',
        'make the **Zones** line a validated pointer, delete the prose map',
      ]
      for (const s of mustNotChange) expect(escapeChangelogDescription(s)).toBe(s)
    })
  })
})

/** Render one commit through the real changelog generator and return its entry line. */
function entryFor(scope: string | null, description: string): string {
  const commits: ParsedCommit[] = [
    { hash: 'abc1234', type: 'fix', scope, description, breaking: false, body: '' },
  ]
  return generateChangelog(commits, '0.25.0', 'v0.24.0', '2026-09-01')
    .split('\n')
    .find((l) => l.startsWith('- '))!
}

describe('formatCommitLine escaping (via generateChangelog)', () => {
  test('escapes the description but NEVER the scope prefix', () => {
    const line = entryFor('config', 'refuse a config carrying a __proto__ key')

    // `changelogScopes` and the release-notes parser both read this exact shape.
    expect(line).toMatch(/^- \*\*[a-z0-9-]+\*\*: /)
    expect(line.startsWith('- **config**: ')).toBe(true)
    expect(line).toContain('\\_\\_proto\\_\\_')
  })

  test('a scope containing underscores is still not escaped', () => {
    const line = entryFor('records_api', 'tidy up')
    expect(line).toBe('- **records_api**: tidy up')
  })

  test('scopeless entries are escaped too', () => {
    expect(entryFor(null, 'drop the __proto__ key')).toBe('- drop the \\_\\_proto\\_\\_ key')
  })

  test('emitted changelog is a Prettier fixed point', () => {
    const commits: ParsedCommit[] = [
      {
        hash: 'a',
        type: 'fix',
        scope: 'config',
        description: 'refuse a __proto__ key',
        breaking: false,
        body: '',
      },
      {
        hash: 'b',
        type: 'fix',
        scope: null,
        description: 'exclude apps/** from src-layer lint and apps/*/public from prettier',
        breaking: false,
        body: '',
      },
      {
        hash: 'c',
        type: 'perf',
        scope: null,
        description: 'make the **Zones** line a validated pointer',
        breaking: false,
        body: '',
      },
      {
        hash: 'd',
        type: 'feat',
        scope: 'cli',
        description: 'add `sovrium types` and honour ECO_PAGE_CACHE_MAX_MB',
        breaking: false,
        body: '',
      },
    ]
    const changelog = generateChangelog(commits, '0.25.0', 'v0.24.0', '2026-09-01')

    // The formatter must not want to change ANYTHING — its rewrite is persisted to
    // the committed file, which is how `__proto__` became `**proto**` in the first
    // place. Formatted AS the file it lands in, with the repository's own config.
    expect(formatText(changelog, 'CHANGELOG.md')).toBe(changelog)
  })
})

describe('publicChangelogProseLeaks', () => {
  const head =
    '## [1.0.0](https://github.com/sovrium/sovrium/compare/v0.9.0...v1.0.0) (2026-01-01)\n\n'

  test('a clean section has no leak', () => {
    expect(publicChangelogProseLeaks(`${head}### Features\n\n- **cli**: add a verb\n`)).toEqual([])
  })

  test('an internal reference is reported with its line', () => {
    const leaks = publicChangelogProseLeaks(
      `${head}### Bug Fixes\n\n- **tables**: honour the rule (DEC-063)\n`
    )
    expect(leaks.map((leak) => [leak.line, leak.reason])).toEqual([[5, 'internal-reference']])
  })

  test('a batch label is an internal reference too', () => {
    const leaks = publicChangelogProseLeaks(`${head}### Features\n\n- **pages**: PG-02 threading\n`)
    expect(leaks.map((leak) => leak.reason)).toEqual(['internal-reference'])
  })

  test('a provider name is not a leak: an integration is named after its service', () => {
    const line = '- **connections**: read a Stripe token field as the base URL\n'
    expect(publicChangelogProseLeaks(`${head}### Features\n\n${line}`)).toEqual([])
  })
})

describe('publicProsePreflightLeaks — the whole file, not only the new section', () => {
  const section =
    '## [1.1.0](https://github.com/sovrium/sovrium/compare/v1.0.0...v1.1.0) (2026-02-01)\n\n' +
    '### Features\n\n- **cli**: add a verb\n'
  const history =
    '## [1.0.0](https://github.com/sovrium/sovrium/compare/v0.9.0...v1.0.0) (2026-01-01)\n\n' +
    '### Bug Fixes\n\n- **tables**: honour the rule\n'

  test('a clean section over a clean history passes', () => {
    expect(publicProsePreflightLeaks(section, history)).toEqual([])
  })

  test('an id in the COMMITTED history fails even when the new section is clean', () => {
    const dirty = history.replace('honour the rule', 'honour the rule (DEC-063)')
    const leaks = publicProsePreflightLeaks(section, dirty)
    expect(leaks.map((leak) => [leak.where, leak.reason])).toEqual([
      ['CHANGELOG.md:5', 'internal-reference'],
    ])
  })

  test('a leak in the new section is labelled as such', () => {
    const dirty = section.replace('add a verb', 'add a verb for CLI-LOG-ERROR-003')
    const leaks = publicProsePreflightLeaks(dirty, history)
    expect(leaks.map((leak) => leak.where)).toEqual(['new section line 5'])
  })

  test('the committed CHANGELOG.md is clean', () => {
    const committed = readFileSync(join(import.meta.dir, '..', '..', 'CHANGELOG.md'), 'utf-8')
    expect(publicProsePreflightLeaks('', committed)).toEqual([])
  })
})
