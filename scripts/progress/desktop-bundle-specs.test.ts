/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'bun:test'
import { DESKTOP_BUNDLE_SPEC_FILES, sidecarTestsFor } from './desktop-bundle-specs'

const SHARED = 'specs/desktop/bundle/start-project.spec.ts'

const FILE = [
  "import { test } from './fixtures'",
  "test.describe('US-DESKTOP-START-PROJECT-001: from a tool', () => {",
  "  test.fixme('APP-DESKTOP-START-PROJECT-011: an export file', async () => {})",
  '})',
  "test.describe('US-DESKTOP-START-PROJECT-005: from a link', () => {",
  "  test.fixme('APP-DESKTOP-START-PROJECT-015: a link', async () => {})",
  '})',
  "test.describe('US-DESKTOP-START-PROJECT-005: a package link', () => {",
  "  test.fixme('APP-DESKTOP-START-PROJECT-019: a package', async () => {})",
  '})',
  "test.describe('US-DESKTOP-START-PROJECT: the doors', () => {",
  "  test.fixme('APP-DESKTOP-START-PROJECT-BUNDLE-REGRESSION: all', async () => {})",
  '})',
].join('\n')

const ids = (text: string): readonly string[] =>
  [...text.matchAll(/test(?:\.fixme)?\(\s*['"`]([A-Z0-9-]+):/g)].map((m) => m[1] ?? '')

describe('a bundle spec file shared by several stories', () => {
  test('each story is credited with the tests of its own describes only', () => {
    expect(ids(sidecarTestsFor('US-DESKTOP-START-PROJECT-001', SHARED, FILE))).toEqual([
      'APP-DESKTOP-START-PROJECT-011',
    ])
    expect(ids(sidecarTestsFor('US-DESKTOP-START-PROJECT-005', SHARED, FILE))).toEqual([
      'APP-DESKTOP-START-PROJECT-015',
      'APP-DESKTOP-START-PROJECT-019',
    ])
    // A story with no describe of its own is credited with none.
    expect(ids(sidecarTestsFor('US-DESKTOP-START-PROJECT-002', SHARED, FILE))).toEqual([])
  })

  test('a test before the first describe stays with every story, so a stray id is still seen', () => {
    const stray = "test('APP-DESKTOP-START-PROJECT-099: stray', async () => {})\n" + FILE
    expect(ids(sidecarTestsFor('US-DESKTOP-START-PROJECT-001', SHARED, stray))).toContain(
      'APP-DESKTOP-START-PROJECT-099'
    )
  })

  test('a file listed for one story only is read whole', () => {
    const own = 'specs/desktop/bundle/first-chat.spec.ts'
    expect(sidecarTestsFor('US-DESKTOP-JOURNEYS-FIRST-APP', own, FILE)).toBe(FILE)
  })

  test('the shared file on disk gives each of its stories at least one test of its own', () => {
    const content = readFileSync(SHARED, 'utf8')
    const sharing = DESKTOP_BUNDLE_SPEC_FILES.filter(([, files]) => files.includes(SHARED))
    expect(sharing.length).toBeGreaterThan(1)
    for (const [usId] of sharing) {
      expect(ids(sidecarTestsFor(usId, SHARED, content)).length, usId).toBeGreaterThan(0)
    }
  })
})
