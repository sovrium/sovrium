/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { projectCatalogue } from './design-system-catalogue-export-service'

describe('projectCatalogue', () => {
  const catalogue = projectCatalogue()

  test('lists every catalogued type once, with its category', () => {
    expect(catalogue.length).toBeGreaterThan(10)
    const types = catalogue.map((entry) => entry.type)
    expect(new Set(types).size).toBe(types.length)
    expect(catalogue.every((entry) => entry.category.length > 0)).toBe(true)
  })

  test('a variant axis is absent rather than empty, and so is a missing refusal', () => {
    expect(
      catalogue.some((entry) => entry.variants !== undefined && entry.variants.length === 0)
    ).toBe(false)
    expect(catalogue.some((entry) => entry.excludedReason === '')).toBe(false)
  })

  test('is the same for every call — the catalogue is the platform, not the app', () => {
    expect(projectCatalogue()).toEqual(catalogue)
  })
})
