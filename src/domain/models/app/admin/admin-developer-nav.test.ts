/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEVELOPER_NAV_PAGES,
  DEVELOPER_NAV_SECTION_LABEL,
  type DeveloperNavPage,
} from './admin-developer-nav'

describe('admin-developer-nav taxonomy', () => {
  test('exposes the integration-docs pages before the config-introspection group', () => {
    // API is the broader integration surface (REST), MCP the AI-specific one.
    // The introspection surfaces follow — a developer arrives for the docs and
    // reaches for introspection once something misbehaves — ordered by
    // increasing distance from the config file: what you WROTE (the changelog's
    // configuration as booted), then what this box RESOLVED (env).
    expect(DEVELOPER_NAV_PAGES.map((page) => page.key)).toEqual(['api', 'mcp', 'changelog', 'env'])
  })

  test('the design-system console is NOT here — it moved to the Data nav System group', () => {
    // Asserted as an ABSENCE: a build that registers the row in BOTH navs
    // passes the presence assertion in `admin-data-nav.test.ts`, and only this
    // one fails.
    expect(DEVELOPER_NAV_PAGES.map((page) => page.key)).not.toContain('design-system')
  })

  test('every page links to its `/_admin/{key}` route and carries a non-empty English label', () => {
    DEVELOPER_NAV_PAGES.forEach((page: DeveloperNavPage) => {
      expect(page.href).toBe(`/_admin/${page.key}`)
      expect(page.label.length).toBeGreaterThan(0)
    })
  })

  test('keys are unique (no duplicate route segment / testid collision)', () => {
    const keys = DEVELOPER_NAV_PAGES.map((page) => page.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  test('the section heading is the English "Developers" label', () => {
    expect(DEVELOPER_NAV_SECTION_LABEL).toBe('Developers')
  })
})
