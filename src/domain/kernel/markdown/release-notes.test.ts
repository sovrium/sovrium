/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  NO_USER_FACING_CHANGES,
  isEmbeddedChangelogPayload,
  parseReleaseNotes,
  releaseSectionKind,
  renderRelease,
  renderReleaseNotes,
  toEmbeddedChangelogPayload,
} from './release-notes'
import type { ReleaseNotes } from './release-notes'

const URL_027 = 'https://github.com/sovrium/sovrium/compare/v0.26.0...v0.27.0'
const URL_026 = 'https://github.com/sovrium/sovrium/compare/v0.25.0...v0.26.0'

const SAMPLE = [
  `## [0.27.0](${URL_027}) (2026-09-23)`,
  '',
  '### BREAKING CHANGES',
  '',
  '- **tables**: honour every rung of a view read permission',
  '',
  '### Features',
  '',
  '- **cli**: add `sovrium docs --export` for documentation sites',
  '- serve the stylesheet under a content-hashed URL',
  '',
  '### Performance Improvements',
  '',
  '- **pages**: cache rendered pages',
  '',
  `## [0.26.0](${URL_026}) (2026-09-22)`,
  '',
  NO_USER_FACING_CHANGES,
  '',
].join('\n')

const parsed = (markdown: string): readonly ReleaseNotes[] => {
  const result = parseReleaseNotes(markdown)
  if (result._tag !== 'Parsed') {
    throw new Error(`expected a parse, got ${JSON.stringify(result.errors)}`)
  }
  return result.releases
}

const refusals = (markdown: string): readonly string[] => {
  const result = parseReleaseNotes(markdown)
  return result._tag === 'Unparseable' ? result.errors.map((error) => error.reason) : []
}

describe('parseReleaseNotes — the grammar', () => {
  test('reads releases newest first, with version, date and compare link', () => {
    const releases = parsed(SAMPLE)
    expect(releases.map((release) => [release.version, release.date])).toEqual([
      ['0.27.0', '2026-09-23'],
      ['0.26.0', '2026-09-22'],
    ])
    expect(releases[0]?.compareUrl).toBe(URL_027)
  })

  test('maps the four known headings to kinds, in file order', () => {
    const [release] = parsed(SAMPLE)
    expect(release?.sections.map((section) => [section.kind, section.heading])).toEqual([
      ['breaking', 'BREAKING CHANGES'],
      ['features', 'Features'],
      ['performance', 'Performance Improvements'],
    ])
    expect(releaseSectionKind('Bug Fixes')).toBe('fixes')
  })

  test('splits scoped bullets and keeps unscoped ones with a null scope', () => {
    const [release] = parsed(SAMPLE)
    expect(release?.sections[1]?.entries).toEqual([
      { scope: 'cli', text: 'add `sovrium docs --export` for documentation sites' },
      { scope: null, text: 'serve the stylesheet under a content-hashed URL' },
    ])
  })

  test('a release with the no-changes note has no sections', () => {
    expect(parsed(SAMPLE)[1]?.sections).toEqual([])
  })

  test('an unknown ### heading is kept verbatim as `other`', () => {
    const [release] = parsed(`## [1.0.0](${URL_027}) (2026-01-01)\n\n### Notes\n\n- a note\n`)
    expect(release?.sections).toEqual([
      { kind: 'other', heading: 'Notes', entries: [{ scope: null, text: 'a note' }] },
    ])
  })

  test('a scope outside the canary class is not a scope', () => {
    const [release] = parsed(
      `## [1.0.0](${URL_027}) (2026-01-01)\n\n### Features\n\n- **Big**: x\n`
    )
    expect(release?.sections[0]?.entries).toEqual([{ scope: null, text: '**Big**: x' }])
  })

  test('an empty document is zero releases, not an error', () => {
    expect(parsed('')).toEqual([])
  })

  test('CRLF input parses the same as LF', () => {
    expect(parsed(SAMPLE.replace(/\n/g, '\r\n'))).toEqual(parsed(SAMPLE))
  })
})

describe('parseReleaseNotes — fails closed', () => {
  const head = `## [1.0.0](${URL_027}) (2026-01-01)\n\n`

  test('a paragraph line refuses the whole parse, with its line number', () => {
    const result = parseReleaseNotes(`${head}Release 1.0.0\n`)
    expect(result._tag).toBe('Unparseable')
    const lines = result._tag === 'Unparseable' ? result.errors.map((error) => error.line) : []
    expect(lines).toContain(3)
  })

  test('a wrapped (indented) bullet continuation is refused', () => {
    expect(refusals(`${head}### Features\n\n- one\n  continued\n`)).toHaveLength(1)
  })

  test('a bullet before any section is refused', () => {
    expect(refusals(`${head}- orphan\n`).some((reason) => reason.includes('outside any'))).toBe(
      true
    )
  })

  test('a release with nothing in it is refused', () => {
    expect(refusals(head)[0]).toContain('neither a section nor')
  })

  test('a section with no bullet is refused', () => {
    expect(refusals(`${head}### Features\n`)[0]).toContain('has no bullet')
  })

  test('the note beside a section is refused', () => {
    expect(refusals(`${head}### Features\n\n- x\n\n${NO_USER_FACING_CHANGES}\n`)).toHaveLength(1)
  })

  test('a duplicated version is refused', () => {
    expect(
      refusals(`${head}${NO_USER_FACING_CHANGES}\n\n${head}${NO_USER_FACING_CHANGES}\n`)[0]
    ).toContain('appears twice')
  })

  test('a duplicated section heading in one release is refused', () => {
    expect(refusals(`${head}### Features\n\n- a\n\n### Features\n\n- b\n`)[0]).toContain('a second')
  })

  test('a heading whose version, link or date is malformed is refused', () => {
    expect(refusals('## [1.0](https://x) (2026-01-01)\n')).toHaveLength(1)
    expect(refusals('## [1.0.0](http://x) (2026-01-01)\n')).toHaveLength(1)
    expect(refusals('## [1.0.0](https://x) (26-1-1)\n')).toHaveLength(1)
  })
})

describe('renderReleaseNotes — the round trip', () => {
  test('re-renders the sample byte for byte', () => {
    expect(renderReleaseNotes(parsed(SAMPLE))).toBe(SAMPLE)
  })

  test('re-renders the real CHANGELOG.md byte for byte, deterministically', async () => {
    const file = Bun.file(new URL('../../../../CHANGELOG.md', import.meta.url))
    const text = await file.text()
    const releases = parsed(text)
    expect(releases.length).toBeGreaterThan(60)
    expect(renderReleaseNotes(releases)).toBe(text)
    expect(parsed(text)).toEqual(releases)
  })

  test('renderRelease writes one block ending in exactly one newline', () => {
    const [release] = parsed(SAMPLE)
    const block = release === undefined ? '' : renderRelease(release)
    expect(block.startsWith('## [0.27.0]')).toBe(true)
    expect(block.endsWith('- **pages**: cache rendered pages\n')).toBe(true)
  })
})

describe('the embedded payload', () => {
  test('a payload built from parsed releases passes its own guard', () => {
    const payload = toEmbeddedChangelogPayload(parsed(SAMPLE))
    expect(isEmbeddedChangelogPayload(JSON.parse(JSON.stringify(payload)))).toBe(true)
  })

  test('a truncated or foreign payload fails the guard', () => {
    expect(isEmbeddedChangelogPayload({})).toBe(false)
    expect(
      isEmbeddedChangelogPayload({ ...toEmbeddedChangelogPayload([]), schemaVersion: 2 })
    ).toBe(false)
    expect(
      isEmbeddedChangelogPayload({
        ...toEmbeddedChangelogPayload([]),
        releases: [{ version: '1.0.0', date: 'x', compareUrl: 'y', sections: [{ kind: 'nope' }] }],
      })
    ).toBe(false)
  })
})
