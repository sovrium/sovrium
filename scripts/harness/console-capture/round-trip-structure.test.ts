/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { REPO_ROOT } from '../../lib/drift/walk'
import { BEHAVIOUR_ONLY_ISLANDS, roundTripSelectors } from './round-trip-structure'
import { parseSelectorConfig } from './template-mode'

const shared = parseSelectorConfig(
  JSON.parse(readFileSync(join(import.meta.dir, 'template-selectors.json'), 'utf8')) as unknown
)

/** The renderer file that writes each behaviour-only island host. */
const WRITERS: Readonly<Record<string, string>> = {}

describe('roundTripSelectors — behaviour-only island hosts are hooks, not components', () => {
  test('adds the islands under data-island and keeps the shared hooks', () => {
    const selectors = roundTripSelectors(shared)
    expect(selectors.unstamped?.hooks?.['data-island']).toEqual([...BEHAVIOUR_ONLY_ISLANDS])
    expect(selectors.unstamped?.hooks?.['data-component']).toEqual(
      shared.unstamped?.hooks?.['data-component']
    )
    expect(selectors.unstamped?.live).toBe(shared.unstamped?.live)
  })

  test('a placeholder that failed to stamp is still read as unstamped', () => {
    const hooked = roundTripSelectors(shared).unstamped?.hooks?.['data-island'] ?? []
    for (const island of ['filter-bar', 'record-field-system', 'kanban', 'admin-spa-nav'])
      expect(hooked).not.toContain(island)
  })

  test('without an unstamped block the config is returned unchanged', () => {
    const { unstamped: _unstamped, ...bare } = shared
    expect(roundTripSelectors(bare)).toEqual(bare)
  })

  test('each value is written by its renderer, hidden — no dead entry, no visible host', () => {
    expect(Object.keys(WRITERS).sort()).toEqual([...BEHAVIOUR_ONLY_ISLANDS].sort())
    for (const island of BEHAVIOUR_ONLY_ISLANDS) {
      const source = readFileSync(join(REPO_ROOT, WRITERS[island] ?? ''), 'utf8')
      expect(source).toMatch(new RegExp(`hidden=\\{true\\}\\s*data-island="${island}"`))
    }
  })
})
