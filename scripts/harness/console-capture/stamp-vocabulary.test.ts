/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The stamp vocabulary is a claim about TWO other trees — the schema's type
 * literals and the renderer's stamps — so each row is checked against both
 * rather than against itself. A row naming a surface the renderer no longer
 * stamps would pair nothing, silently, which is the failure a lookup table has.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  CATALOG_COMPONENT_CATEGORIES,
  catalogedTypesOf,
} from '@/domain/models/app/pages/components/component-types/catalog'
import { canonicalLiveType, STAMP_VOCABULARY } from './stamp-vocabulary'

const REPO = join(import.meta.dir, '..', '..', '..')

const CATALOGUE: ReadonlySet<string> = new Set(
  CATALOG_COMPONENT_CATEGORIES.flatMap((category) => catalogedTypesOf(category))
)

/**
 * Every `data-component-type="<literal>"` the presentation tree writes as a
 * fixed string — the surface stamps that are NOT a type literal (DEC-183's
 * `data-table` and `data-timeline`) live only here.
 */
const literalStamps = (): ReadonlySet<string> => {
  const stamps = new Set<string>()
  for (const file of new Bun.Glob('src/presentation/**/*.{ts,tsx}').scanSync({ cwd: REPO })) {
    if (file.includes('.test.')) continue
    for (const match of readFileSync(join(REPO, file), 'utf8').matchAll(
      /data-component-type="([a-z][a-z0-9-]*)"/g
    ))
      stamps.add(match[1] as string)
  }
  return stamps
}

describe('STAMP_VOCABULARY', () => {
  test('carries the two DEC-183 surfaces', () => {
    expect(STAMP_VOCABULARY['table']).toContain('data-table')
    expect(STAMP_VOCABULARY['timeline']).toContain('data-timeline')
  })

  test('every board type is a catalogued type literal', () => {
    for (const board of Object.keys(STAMP_VOCABULARY)) expect(CATALOGUE.has(board)).toBe(true)
  })

  test('every mapped live type exists — a catalogued type, or a stamp the renderer writes', () => {
    const stamps = literalStamps()
    // The scan must see the tree, or the assertion below is vacuous.
    expect(stamps.size).toBeGreaterThan(0)
    for (const live of Object.values(STAMP_VOCABULARY).flat())
      expect({ live, exists: CATALOGUE.has(live) || stamps.has(live) }).toEqual({
        live,
        exists: true,
      })
  })

  test('a live stamp belongs to ONE board type, so the inverse is a function', () => {
    const lives = Object.values(STAMP_VOCABULARY).flat()
    expect(new Set(lives).size).toBe(lives.length)
  })
})

describe('canonicalLiveType', () => {
  test('pairs the DEC-183 surfaces as their board type', () => {
    expect(canonicalLiveType('data-table')).toBe('table')
    expect(canonicalLiveType('data-timeline')).toBe('timeline')
    expect(canonicalLiveType('table')).toBe('table')
  })

  test('passes a stamp absent from the map through unchanged', () => {
    expect(canonicalLiveType('kanban')).toBe('kanban')
    expect(canonicalLiveType('record-drawer')).toBe('record-drawer')
  })
})
