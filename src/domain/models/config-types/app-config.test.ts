/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import type { AppConfig, AppConfigEntry, PageConfig, TableConfig } from './app-config'

/**
 * These types have no runtime: the assertions below are checked by the
 * typecheck (`bun check`), and each test body only proves the file compiles
 * into a value a config author would write.
 */
describe('AppConfig', () => {
  test('accepts a minimal app as it is written', () => {
    const app: AppConfig = { name: 'demo' }
    expect(app.name).toBe('demo')
  })

  test('derives each element type from its key by position', () => {
    const table: TableConfig = { id: 1, name: 'tasks', fields: [] }
    const sameTable: AppConfigEntry<'tables'> = table
    const app: AppConfig = { name: 'demo', tables: [sameTable] }
    expect(app.tables).toHaveLength(1)
  })

  test('types a page as an element of the pages key', () => {
    const pages: AppConfig['pages'] = []
    const first: PageConfig | undefined = pages?.[0]
    expect(first).toBeUndefined()
  })
})
