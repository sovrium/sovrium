/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { listStartOnly } from './list-start'

describe('listStartOnly', () => {
  test('keeps a whole-number start', () => {
    expect(listStartOnly('ol', { start: '3' })).toEqual({ tagName: 'ol', attribs: { start: '3' } })
  })

  test('drops a start that is not a whole number of at most nine digits', () => {
    expect(listStartOnly('ol', { start: '3;x' }).attribs).toEqual({})
    expect(listStartOnly('ol', { start: '-1' }).attribs).toEqual({})
    expect(listStartOnly('ol', { start: '1234567890' }).attribs).toEqual({})
  })

  test('leaves the other attributes for the allowlist to judge', () => {
    expect(listStartOnly('ol', { class: 'x' }).attribs).toEqual({ class: 'x' })
  })
})
