/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  computeChangeDate,
  EXPECTED_REPLACEMENTS,
  METADATA_FILES,
  stampFileContent,
} from './release-metadata'

const REPO_ROOT = join(import.meta.dir, '..', '..')
const readCommitted = (file: string): string => readFileSync(join(REPO_ROOT, file), 'utf8')

describe('computeChangeDate', () => {
  test('rolls a release date forward four years', () => {
    const cd = computeChangeDate(new Date('2026-05-18T00:00:00Z'))
    expect(cd.iso).toBe('2030-05-18')
    expect(cd.prose).toBe('May 18, 2030')
  })

  test('handles a Feb-29 leap-year release date', () => {
    const cd = computeChangeDate(new Date('2028-02-29T00:00:00Z'))
    expect(cd.iso).toBe('2032-02-29')
  })
})

const CHANGE_DATE = { iso: '2030-05-18', prose: 'May 18, 2030' }
const OPTS = { version: '9.9.9', changeDate: CHANGE_DATE }

describe('stampFileContent', () => {
  test('stamps the three LICENSE.md fields', () => {
    const input = [
      "**Change Date**: 2029-01-01 (Four years from this version's release date)",
      '',
      "On **January 1, 2029** (four years after this version's release), Sovrium" +
        ' automatically converts to **Apache License 2.0**.',
      '',
      'You can fork Sovrium ... or must wait until the Change Date (2029-01-01).',
    ].join('\n')

    const { content, replacements } = stampFileContent('LICENSE.md', input, OPTS)

    expect(replacements).toBe(3)
    expect(content).toContain("**Change Date**: 2030-05-18 (Four years from this version's")
    expect(content).toContain("On **May 18, 2030** (four years after this version's release)")
    expect(content).toContain('wait until the Change Date (2030-05-18)')
  })

  test('stamps the two AGENTS.md fields', () => {
    const input = [
      '**Version**: 0.1.0 (explicit `release:` commit triggers CI)',
      '- **Change Date**: 2029-01-01 (automatically becomes Apache 2.0)',
    ].join('\n')

    const { content, replacements } = stampFileContent('AGENTS.md', input, OPTS)

    expect(replacements).toBe(2)
    expect(content).toContain('**Version**: 9.9.9 ')
    expect(content).toContain('**Change Date**: 2030-05-18 (automatically')
  })

  test('is idempotent — stamping twice yields the same text', () => {
    const input = '**Version**: 1.0.0\n- **Change Date**: 2029-01-01'
    const once = stampFileContent('AGENTS.md', input, OPTS).content
    const twice = stampFileContent('AGENTS.md', once, OPTS).content
    expect(twice).toBe(once)
  })

  test('throws when an anchored pattern is missing', () => {
    expect(() => stampFileContent('LICENSE.md', 'no anchors here', OPTS)).toThrow(
      /expected 3 replacement/
    )
  })
})

// The release job stamps the hand-maintained files and aborts on any count
// mismatch — after every test lane has gone green, before the tag. Running the
// same stamp against the files AS COMMITTED moves that failure to `bun test`,
// so a wording change to LICENSE.md or AGENTS.md fails here, not in a release.
describe('committed release-metadata anchors', () => {
  test.each(METADATA_FILES.map((file) => [file]))(
    '%s carries exactly the anchors the release stamp expects',
    (file) => {
      const { replacements } = stampFileContent(file, readCommitted(file), OPTS)
      expect(replacements).toBe(EXPECTED_REPLACEMENTS[file])
    }
  )

  test('stamping the committed files is idempotent', () => {
    for (const file of METADATA_FILES) {
      const once = stampFileContent(file, readCommitted(file), OPTS).content
      expect(stampFileContent(file, once, OPTS).content).toBe(once)
    }
  })

  // README.md is not stamped. A dated Change Date sentence added back to it
  // would never roll forward and would contradict LICENSE.md after one release.
  test('README.md names no Change Date the stamp would have to roll', () => {
    const readme = readCommitted('README.md')
    const datedSentences = [
      /Change Date/gi,
      /Apache[^\n]{0,40}\b(?:on|from|after)\s+(?:\*\*)?[A-Z][a-z]+ \d{1,2}, (?:\*\*)?\d{4}/g,
      /Apache[^\n]{0,40}\b\d{4}-\d{2}-\d{2}/g,
    ].flatMap((pattern) => [...readme.matchAll(pattern)].map((match) => match[0]))
    // A non-empty list means README.md gained a date: add a stamp for it in
    // release-metadata.ts (and an EXPECTED_REPLACEMENTS row) instead.
    expect(datedSentences).toEqual([])
  })
})
