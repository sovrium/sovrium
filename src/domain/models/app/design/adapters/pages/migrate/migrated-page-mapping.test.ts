/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  MIGRATED_GRID_MAX_COLUMNS,
  MIGRATION_PAGE_FACTS,
  MIGRATION_PAGE_SOURCES,
} from './migrated-page-mapping'

const ADAPTER_FACTS = join(
  import.meta.dir,
  '..',
  '..',
  '..',
  '..',
  '..',
  '..',
  '..',
  '..',
  'scripts',
  'baselines',
  'design-system-adapters'
)

describe('the page migration sources', () => {
  test('are Webflow, Retool classic and Notion, and Airtable Interfaces is not one', () => {
    expect(MIGRATION_PAGE_SOURCES).toEqual(['webflow', 'retool-classic', 'notion'])
    expect(MIGRATION_PAGE_SOURCES).not.toContain('airtable-interfaces' as never)
  })

  test('each names a pinned facts folder that exists', () => {
    for (const source of MIGRATION_PAGE_SOURCES) {
      const folder = MIGRATION_PAGE_FACTS[source]
      expect(existsSync(join(ADAPTER_FACTS, folder, 'facts.md')), folder).toBe(true)
    }
  })

  test('a migrated grid declares at most twelve equal columns, the Retool canvas width', () => {
    expect(MIGRATED_GRID_MAX_COLUMNS).toBe(12)
  })
})
