/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { actionFields } from './action'

describe('modules/action', () => {
  test('decodes action and refuses an invalid action', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(actionFields))
    expect(decode({ action: { type: 'navigate', path: '/pricing' } })).toEqual({
      action: { type: 'navigate', path: '/pricing' },
    })
    expect(() => decode({ action: { type: 'teleport' } })).toThrow('at ["action"]')
  })

  test('actionFields contains action key', () => {
    expect('action' in actionFields).toBe(true)
  })
})
