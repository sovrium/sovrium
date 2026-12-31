/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isSidecarName } from './import-pages-apply'

describe('isSidecarName', () => {
  test.each(['home.page.json', 'pages/home.page.json'])('accepts %p', (name) =>
    expect(isSidecarName(name)).toBe(true)
  )

  test.each([
    'home.json',
    '../home.page.json',
    'pages/../../home.page.json',
    '/etc/home.page.json',
    'pages\\home.page.json',
    'C:/home.page.json',
    'c:home.page.json',
    'nul\u0000.page.json',
  ])('refuses %p, which would land outside the config folder', (name) =>
    expect(isSidecarName(name)).toBe(false)
  )
})
