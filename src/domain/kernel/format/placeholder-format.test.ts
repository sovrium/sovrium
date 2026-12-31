/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fillPlaceholders } from './placeholder-format'

describe('fillPlaceholders', () => {
  test('substitutes each named placeholder', () => {
    expect(fillPlaceholders('Page {page} of {count}', { page: 1, count: 3 })).toBe('Page 1 of 3')
  })

  test('follows the word order of the template, not of the values', () => {
    expect(fillPlaceholders('Le champ {label} est obligatoire', { label: 'Société' })).toBe(
      'Le champ Société est obligatoire'
    )
  })

  test('substitutes a placeholder every time it appears', () => {
    expect(fillPlaceholders('{a}–{a}', { a: 'x' })).toBe('x–x')
  })

  test('leaves a placeholder with no value as written', () => {
    expect(fillPlaceholders('{from}–{to} of {total}', { from: 1, to: 2 })).toBe('1–2 of {total}')
  })

  test('returns a template without placeholders unchanged', () => {
    expect(fillPlaceholders('No results', {})).toBe('No results')
  })
})
