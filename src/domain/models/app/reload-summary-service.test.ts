/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { RELOAD_SUMMARY_MAX_BYTES, summariseReload } from './reload-summary-service'

const leads = { id: 1, name: 'leads', labelPlural: 'Leads', fields: [] }
const home = { name: 'home', path: '/', title: 'Welcome' }

describe('summariseReload', () => {
  test('names an added kind of thing by its plural label, never a configuration path', () => {
    const summary = summariseReload({ pages: [home] }, { pages: [home], tables: [leads] })
    expect(summary).toBe('Added the kinds of things Leads.')
    expect(summary).not.toMatch(/tables/)
  })

  test('says what was removed and what changed, part by part', () => {
    const renamed = { ...home, title: 'Hello' }
    expect(summariseReload({ tables: [leads], pages: [home] }, { pages: [renamed] })).toBe(
      'Removed the kinds of things Leads. Changed the pages Hello.'
    )
  })

  test('says the settings changed when no named part did', () => {
    expect(summariseReload({ name: 'a' }, { name: 'b' })).toBe('Changed the app settings.')
  })

  test('cuts a long change within the byte budget on a word', () => {
    const many = Array.from({ length: 80 }, (_, index) => ({
      id: index,
      name: `kind_${String(index)}`,
      labelPlural: `Kinds number ${String(index)}`,
    }))
    const summary = summariseReload({}, { tables: many })
    expect(new TextEncoder().encode(summary).length).toBeLessThanOrEqual(RELOAD_SUMMARY_MAX_BYTES)
    expect(summary.endsWith(' …')).toBe(true)
  })
})
