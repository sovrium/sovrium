/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { action, call, CODE_TODO, targetWords } from './step-targets'

describe('registry targets', () => {
  test('an action target is its type and operator', () => {
    expect(action('record', 'create')).toEqual({
      kind: 'action',
      action: { type: 'record', operator: 'create' },
    })
  })

  test('a connection target names the library slug and operation', () => {
    expect(call('slack', 'post-message')).toEqual({
      kind: 'connection',
      connection: 'slack',
      operation: 'post-message',
    })
  })

  test('the code TODO says the code is never translated', () => {
    expect(CODE_TODO).toContain('never translated')
  })
})

describe('targetWords', () => {
  test('names an action or a connection operation, and nothing for no row', () => {
    expect(targetWords({ source: 'x', target: action('record', 'list') })).toBe('record/list')
    expect(targetWords({ source: 'x', target: call('slack', 'post-message') })).toBe(
      "the slack connection's post-message"
    )
    expect(targetWords(undefined)).toBeUndefined()
  })
})
