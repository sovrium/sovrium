/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isEngineStylesheetHref } from './spa-nav-partial'

describe('isEngineStylesheetHref', () => {
  test('matches the content-versioned stylesheet every rendered page links', () => {
    expect(isEngineStylesheetHref('/assets/output-67241528.css')).toBe(true)
    expect(isEngineStylesheetHref('/my-site/assets/output-67241528.css')).toBe(true)
  })

  test('matches the stable stylesheet name', () => {
    expect(isEngineStylesheetHref('/assets/output.css')).toBe(true)
    expect(isEngineStylesheetHref('/assets/output.css?v=1')).toBe(true)
  })

  test('rejects stylesheets that are not the engine one', () => {
    expect(isEngineStylesheetHref('/assets/outputs.css')).toBe(false)
    expect(isEngineStylesheetHref('/assets/output-xyz.css')).toBe(false)
    expect(isEngineStylesheetHref('https://fonts.googleapis.com/css2?family=Inter')).toBe(false)
    expect(isEngineStylesheetHref(null)).toBe(false)
    expect(isEngineStylesheetHref(undefined)).toBe(false)
  })
})
