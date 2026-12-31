/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { prependSection, RELEASE_PATHS } from './release-files'

const SECTION =
  '## [1.3.0](https://example.com/compare/v1.2.0...v1.3.0) (2026-01-02)\n\n### Features\n\n- a thing\n'
const CHANGELOG =
  '## [1.2.0](https://example.com/compare/v1.1.0...v1.2.0) (2026-01-01)\n\n- an older thing\n'

describe('prependSection', () => {
  test('puts the new section on top, one blank line apart', () => {
    expect(prependSection(CHANGELOG, SECTION, '1.3.0')).toEqual({
      text: `${SECTION}\n${CHANGELOG}`,
    })
  })

  test.each([
    ['an empty section', '', '1.3.0'],
    ['the text null', 'null', '1.3.0'],
    ['a section for another version', SECTION, '1.4.0'],
  ])('refuses %s', (_name, section, version) => {
    expect(prependSection(CHANGELOG, section, version)).toHaveProperty('refusal')
  })

  test('refuses a version the changelog already holds', () => {
    const twice = `${SECTION}\n${CHANGELOG}`
    expect(prependSection(twice, SECTION, '1.3.0')).toHaveProperty('refusal')
  })

  test('a version that only begins like a released one is not that one', () => {
    const later = SECTION.replaceAll('1.3.0', '1.2.01')
    expect(prependSection(CHANGELOG, later, '1.2.01')).toHaveProperty('text')
  })
})

test('every path the release commit stages exists', () => {
  const root = join(import.meta.dir, '..', '..')
  expect(RELEASE_PATHS.filter((path) => !existsSync(join(root, path)))).toEqual([])
})
