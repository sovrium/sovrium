/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { consentStep, readsAsYes } from './confirm-prompt'

describe('consentStep', () => {
  test('--yes goes on, with or without a terminal', () => {
    expect(consentStep({ yes: true, interactive: true })).toBe('proceed')
    expect(consentStep({ yes: true, interactive: false })).toBe('proceed')
  })

  test('a terminal is asked', () => {
    expect(consentStep({ yes: false, interactive: true })).toBe('ask')
  })

  test('a script without --yes is refused', () => {
    expect(consentStep({ yes: false, interactive: false })).toBe('refuse')
  })
})

describe('readsAsYes', () => {
  test('Enter, y and yes are yes, in any case and with blanks around', () => {
    for (const answer of ['', 'y', 'Y', 'yes', 'YES', '  y  ']) {
      expect(readsAsYes(answer)).toBe(true)
    }
  })

  test('anything else is no', () => {
    for (const answer of ['n', 'no', 'N', 'yep', 'sure', 'y es']) {
      expect(readsAsYes(answer)).toBe(false)
    }
  })
})

describe('readsAsYes with Enter meaning no ([y/N])', () => {
  test('only y and yes are yes; Enter is no', () => {
    for (const answer of ['y', 'YES', ' yes ']) expect(readsAsYes(answer, false)).toBe(true)
    for (const answer of ['', '  ', 'n', 'no']) expect(readsAsYes(answer, false)).toBe(false)
  })
})
