/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { deriveAppSlug } from './name-service'

describe('deriveAppSlug', () => {
  test('drops a scope and joins its parts with a hyphen', () => {
    expect(deriveAppSlug('@atelier/crm')).toBe('atelier-crm')
  })

  test('keeps a plain name as it is', () => {
    expect(deriveAppSlug('lagrangesonore')).toBe('lagrangesonore')
  })

  test('lowercases and collapses every run of other characters into one hyphen', () => {
    expect(deriveAppSlug('My App__v2.0')).toBe('my-app-v2-0')
  })

  test('trims hyphens at either end', () => {
    expect(deriveAppSlug('-crm-')).toBe('crm')
  })

  test('is empty for a name made only of characters an address drops', () => {
    expect(deriveAppSlug('---')).toBe('')
  })

  test('never shortens a long name', () => {
    expect(deriveAppSlug('@atelier-ceramique/lyon-croix-rousse')).toBe(
      'atelier-ceramique-lyon-croix-rousse'
    )
  })
})
