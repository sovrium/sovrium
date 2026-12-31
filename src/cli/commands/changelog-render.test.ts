/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  renderChangelogRequest,
  renderReleaseForTerminal,
  summarizeRelease,
  type ChangelogOutcome,
  type ChangelogRequest,
} from './changelog-render'
import type { ReleaseNotes } from '@/domain/kernel/markdown/release-notes'

const release = (version: string, sections: ReleaseNotes['sections'] = []): ReleaseNotes => ({
  version,
  date: '2026-09-23',
  compareUrl: `https://github.com/sovrium/sovrium/compare/v0.0.0...v${version}`,
  sections,
})

const RELEASES: readonly ReleaseNotes[] = [
  release('0.3.0', [
    { kind: 'breaking', heading: 'BREAKING CHANGES', entries: [{ scope: 'cli', text: 'drop x' }] },
    { kind: 'features', heading: 'Features', entries: [{ scope: null, text: 'add y' }] },
  ]),
  release('0.2.0', [
    { kind: 'fixes', heading: 'Bug Fixes', entries: [{ scope: 'pages', text: 'fix z' }] },
  ]),
  release('0.1.0'),
]

const request = (overrides: Partial<ChangelogRequest> = {}): ChangelogRequest => ({
  args: [],
  list: false,
  sinceRequested: false,
  format: 'md',
  running: '0.3.0',
  ...overrides,
})

const contentOf = (outcome: ChangelogOutcome): string => {
  if (outcome.kind !== 'content') throw new Error(`refused: ${outcome.reason}`)
  return outcome.content
}

const reasonOf = (outcome: ChangelogOutcome): string => {
  if (outcome.kind !== 'refused') throw new Error('expected a refusal')
  return outcome.reason
}

describe('renderReleaseForTerminal', () => {
  test('prints the heading without its link, then the sections verbatim', () => {
    expect(renderReleaseForTerminal(RELEASES[0] as ReleaseNotes)).toBe(
      [
        '## 0.3.0 (2026-09-23)',
        '',
        '### BREAKING CHANGES',
        '',
        '- **cli**: drop x',
        '',
        '### Features',
        '',
        '- add y',
        '',
      ].join('\n')
    )
  })

  test('says a release with no sections has no user-facing changes', () => {
    expect(renderReleaseForTerminal(release('0.1.0'))).toBe(
      '## 0.1.0 (2026-09-23)\n\n_No user-facing changes in this release._\n'
    )
  })
})

describe('summarizeRelease', () => {
  test('counts each section with singular and plural words', () => {
    expect(summarizeRelease(RELEASES[0] as ReleaseNotes)).toBe('1 breaking, 1 feature')
    expect(summarizeRelease(release('0.1.0'))).toBe('no user-facing changes')
  })
})

describe('renderChangelogRequest — default view', () => {
  test('prints the running entry and a footer counting the others', () => {
    const out = contentOf(renderChangelogRequest(RELEASES, request()))
    expect(out.startsWith('## 0.3.0 (2026-09-23)\n')).toBe(true)
    expect(out.trimEnd().split('\n').at(-1)).toBe(
      '2 earlier releases — run `sovrium changelog --list` to see them.'
    )
  })

  test('a build with no published entry says so and prints the latest one', () => {
    const out = contentOf(renderChangelogRequest(RELEASES, request({ running: '0.4.0' })))
    expect(out.split('\n')[0]).toContain('This build (0.4.0) is not a published release')
    expect(out).toContain('## 0.3.0 (2026-09-23)')
    expect(out).not.toContain('## 0.2.0')
  })
})

describe('renderChangelogRequest — other views', () => {
  test('one release, with or without its v', () => {
    const bare = contentOf(renderChangelogRequest(RELEASES, request({ args: ['0.2.0'] })))
    const tagged = contentOf(renderChangelogRequest(RELEASES, request({ args: ['v0.2.0'] })))
    expect(bare).toBe(tagged)
    expect(bare).toContain('- **pages**: fix z')
  })

  test('--list marks the running version current', () => {
    const out = contentOf(renderChangelogRequest(RELEASES, request({ list: true })))
    const lines = out.split('\n').filter((line) => /2026-09-23/.test(line))
    expect(lines).toEqual([
      '0.3.0  2026-09-23  1 breaking, 1 feature  (current)',
      '0.2.0  2026-09-23  1 fix',
      '0.1.0  2026-09-23  no user-facing changes',
    ])
  })

  test('--since gathers breaking changes before the entries', () => {
    const out = contentOf(
      renderChangelogRequest(RELEASES, request({ sinceRequested: true, since: '0.1.0' }))
    )
    expect(out.indexOf('- 0.3.0 — **cli**: drop x')).toBeLessThan(out.indexOf('## 0.3.0 ('))
    expect(out).toContain('## 0.2.0 (')
    expect(out).not.toContain('## 0.1.0 (')
  })

  test('--since the running version or a newer one is up to date', () => {
    for (const since of ['0.3.0', '9.0.0']) {
      const out = contentOf(
        renderChangelogRequest(RELEASES, request({ sinceRequested: true, since }))
      )
      expect(out).toContain('Already up to date')
      expect(out).toContain('0.3.0')
    }
  })

  test('--format json carries the link, the current flag and the titles', () => {
    const out = contentOf(
      renderChangelogRequest(RELEASES, request({ args: ['0.2.0'], format: 'json' }))
    )
    expect(JSON.parse(out)).toEqual({
      format: 'sovrium-changelog',
      schemaVersion: 1,
      engine: '0.3.0',
      releases: [
        {
          version: '0.2.0',
          date: '2026-09-23',
          compareUrl: 'https://github.com/sovrium/sovrium/compare/v0.0.0...v0.2.0',
          current: false,
          sections: [
            { kind: 'fixes', title: 'Bug Fixes', entries: [{ scope: 'pages', text: 'fix z' }] },
          ],
        },
      ],
    })
  })
})

describe('renderChangelogRequest — refusals', () => {
  test('a version not carried names its neighbours and --list', () => {
    const reason = reasonOf(renderChangelogRequest(RELEASES, request({ args: ['0.1.5'] })))
    expect(reason).toContain('0.1.5')
    expect(reason).toContain('0.1.0 (older)')
    expect(reason).toContain('0.2.0 (newer)')
    expect(reason).toContain('sovrium changelog --list')
  })

  test('a word that is not a version is refused by name', () => {
    const reason = reasonOf(renderChangelogRequest(RELEASES, request({ args: ['latest'] })))
    expect(reason).toContain('"latest"')
  })

  test('two views at once are refused, naming both', () => {
    const reason = reasonOf(
      renderChangelogRequest(
        RELEASES,
        request({ args: ['0.2.0'], sinceRequested: true, since: '0.1.0' })
      )
    )
    expect(reason).toContain('0.2.0')
    expect(reason).toContain('--since 0.1.0')
    expect(
      reasonOf(renderChangelogRequest(RELEASES, request({ list: true, args: ['0.2.0'] })))
    ).toContain('--list')
  })

  test('a bare --since and a --since older than any carried release are refused', () => {
    expect(reasonOf(renderChangelogRequest(RELEASES, request({ sinceRequested: true })))).toContain(
      '--since needs a version'
    )
    expect(
      reasonOf(renderChangelogRequest(RELEASES, request({ sinceRequested: true, since: '0.0.5' })))
    ).toContain('no release 0.0.5')
  })
})
