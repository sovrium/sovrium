/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CommentsConfigSchema } from './comments'

describe('CommentsConfigSchema', () => {
  const decode = Schema.decodeUnknownSync(CommentsConfigSchema)

  test('decodes an empty config (all optional)', () => {
    const result = decode({})
    expect(result).toBeDefined()
  })

  test('decodes a config with guest comments enabled', () => {
    const result = decode({
      guestComments: true,
      guestEmailRequired: true,
    })
    expect(result.guestComments).toBe(true)
    expect(result.guestEmailRequired).toBe(true)
  })

  test('decodes a config with threading and moderation', () => {
    const result = decode({
      threading: true,
      moderation: 'manual',
      autoApprove: {
        authenticated: true,
        previouslyApproved: false,
      },
    })
    expect(result.threading).toBe(true)
    expect(result.moderation).toBe('manual')
    expect(result.autoApprove?.authenticated).toBe(true)
    expect(result.autoApprove?.previouslyApproved).toBe(false)
  })

  test('decodes a config with only autoApprove', () => {
    const result = decode({
      autoApprove: { authenticated: true },
    })
    expect(result.autoApprove?.authenticated).toBe(true)
  })

  test('decodes a config with opt-in read/unread tracking', () => {
    const result = decode({
      threading: true,
      readTracking: true,
    })
    expect(result.readTracking).toBe(true)
  })

  test('read tracking is absent by default (optional)', () => {
    const result = decode({})
    expect(result.readTracking).toBeUndefined()
  })
})
