/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CODE_TOKEN_ROLES } from './code'
import {
  CODE_TOKEN_ROLE_BY_LIGHT_HEX,
  DEFAULT_CODE_BLOCK_DARK_THEME,
  DEFAULT_CODE_BLOCK_THEME,
  hasCodeRoleClasses,
} from './code-block-service'

describe('code-block themes', () => {
  test("every app gets shadcn/ui's default light/dark pair", () => {
    expect([DEFAULT_CODE_BLOCK_THEME, DEFAULT_CODE_BLOCK_DARK_THEME]).toEqual([
      'github-light',
      'github-dark',
    ])
  })
})

describe('the role of a token, by its light colour', () => {
  test('maps exactly one light colour to each role', () => {
    expect(Object.values(CODE_TOKEN_ROLE_BY_LIGHT_HEX).toSorted()).toEqual(
      [...CODE_TOKEN_ROLES].toSorted()
    )
  })

  test('keys are the upper-case hex the highlighter writes into its class', () => {
    expect(
      Object.keys(CODE_TOKEN_ROLE_BY_LIGHT_HEX).every((hex) => /^[0-9A-F]{6}$/.test(hex))
    ).toBe(true)
    expect(CODE_TOKEN_ROLE_BY_LIGHT_HEX['6A737D']).toBe('comment')
    expect(CODE_TOKEN_ROLE_BY_LIGHT_HEX['22863A']).toBe('tag')
  })
})

describe('hasCodeRoleClasses', () => {
  test('is on exactly when the design declares `code`', () => {
    expect(hasCodeRoleClasses(undefined)).toBe(false)
    expect(hasCodeRoleClasses({})).toBe(false)
    expect(hasCodeRoleClasses({ code: {} })).toBe(true)
    expect(hasCodeRoleClasses({ code: { tokens: { comment: 'muted' } } })).toBe(true)
  })
})
