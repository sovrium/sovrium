/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { codeRoleProjection } from './design-system-code-token-projection-service'

const design = {
  colors: { clay: '#8a2f12' },
  darkColors: { clay: '#f2a37f' },
  code: { tokens: { keyword: 'clay' } },
}

const row = (path: string, value: string) => ({
  path,
  value,
  inherited: false,
  overridden: true,
  locked: false,
})

describe('codeRoleProjection', () => {
  test('names the colour token, carries its colour and grades it on the code block', () => {
    const projection = codeRoleProjection(row('code.keyword', '{color.clay}'), design, () => ({
      hex: '#8A2F12',
      darkHex: '#F2A37F',
    }))
    expect(projection).toMatchObject({
      token: 'color.clay',
      hex: '#8A2F12',
      darkHex: '#F2A37F',
      contrastAgainst: 'muted',
      darkContrastAgainst: 'code-block',
    })
    expect(projection?.contrastLevel).toMatch(/^AAA?$/)
    expect(projection?.darkContrastLevel).toMatch(/^AAA?$/)
  })

  test('never carries the colour row’s page grade', () => {
    const projection = codeRoleProjection(
      row('code.keyword', '{color.clay}'),
      design,
      () => ({ hex: '#8A2F12', contrastAgainst: 'background' }) as never
    )
    expect(projection?.contrastAgainst).toBe('muted')
  })

  test('answers nothing for a row that is not a code role', () => {
    expect(codeRoleProjection(row('color.clay', '#8a2f12'), design, () => undefined)).toBe(
      undefined
    )
    expect(codeRoleProjection(row('code.keyword', '#8a2f12'), design, () => undefined)).toBe(
      undefined
    )
  })
})
