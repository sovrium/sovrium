/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { linkStateChangeResponseSchema } from './state'

describe('linkStateChangeResponseSchema', () => {
  test('should report the state AFTER the change rather than echoing the request', () => {
    // GIVEN: a link enabled while still outside its activation window. The
    // resolver's answer is `scheduled`, not `active` — and echoing "enabled" back
    // is how a console ends up showing a state the resolver disagrees with.
    const parsed = decodeOrThrow(linkStateChangeResponseSchema)({
      slug: 'embargo',
      state: 'scheduled',
      changed: true,
    })
    expect(parsed.state).toBe('scheduled')
  })

  test('should mark an idempotent call as unchanged rather than failing it', () => {
    // GIVEN: disabling an already-disabled link. Treating that as an error would
    // make a double-click look like a failure; reporting `changed: false` lets
    // the console skip a redundant toast without inventing a failure.
    const parsed = decodeOrThrow(linkStateChangeResponseSchema)({
      slug: 'off',
      state: 'disabled',
      changed: false,
    })
    expect(parsed.changed).toBe(false)
  })

  test('should accept every state the resolver can report', () => {
    const states = ['active', 'disabled', 'scheduled', 'expired', 'exhausted', 'archived'] as const
    for (const state of states) {
      expect(
        decodeOrThrow(linkStateChangeResponseSchema)({ slug: 'a', state, changed: true }).state
      ).toBe(state)
    }
  })

  test('should reject a state the resolver cannot produce', () => {
    // GIVEN: the enum is shared with the catalog, so a value only one side knows
    // would show as a blank cell rather than an error
    expect(() =>
      decodeOrThrow(linkStateChangeResponseSchema)({ slug: 'a', state: 'paused', changed: true })
    ).toThrow()
  })

  test('should require the slug so a response is attributable', () => {
    expect(() =>
      decodeOrThrow(linkStateChangeResponseSchema)({ state: 'active', changed: true })
    ).toThrow()
  })
})
