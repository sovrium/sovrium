/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isModerationEnabled,
  requiresAuthenticationForComment,
  resolveCommentModerationStatus,
  type CommentModerationConfig,
  type CommentModerationContext,
} from './comment-moderation-policy'

describe('isModerationEnabled', () => {
  test('returns false when `moderation` is unset', () => {
    expect(isModerationEnabled({})).toBe(false)
  })

  test('returns false for "auto"', () => {
    expect(isModerationEnabled({ moderation: 'auto' })).toBe(false)
  })

  test('returns false for "auth-required" (gates access, does not queue)', () => {
    expect(isModerationEnabled({ moderation: 'auth-required' })).toBe(false)
  })

  test('returns true for "manual"', () => {
    expect(isModerationEnabled({ moderation: 'manual' })).toBe(true)
  })
})

describe('requiresAuthenticationForComment', () => {
  test('returns true ONLY for "auth-required"', () => {
    expect(requiresAuthenticationForComment({ moderation: 'auth-required' })).toBe(true)
  })

  test.each([[undefined], ['auto'], ['manual']] as const)(
    'returns false for moderation=%p',
    (moderation) => {
      expect(
        requiresAuthenticationForComment({
          moderation: moderation as CommentModerationConfig['moderation'],
        })
      ).toBe(false)
    }
  )
})

describe('resolveCommentModerationStatus', () => {
  const guest: CommentModerationContext = { isAuthenticated: false }
  const authed: CommentModerationContext = { isAuthenticated: true }

  test('approves immediately when moderation is not enabled (auto/unset)', () => {
    expect(resolveCommentModerationStatus({ moderation: 'auto' }, guest)).toBe('approved')
    expect(resolveCommentModerationStatus({}, guest)).toBe('approved')
  })

  test('approves an authenticated commenter when autoApprove.authenticated is on', () => {
    const config: CommentModerationConfig = {
      moderation: 'manual',
      autoApprove: { authenticated: true },
    }
    expect(resolveCommentModerationStatus(config, authed)).toBe('approved')
  })

  test('queues an authenticated commenter when autoApprove.authenticated is off', () => {
    const config: CommentModerationConfig = { moderation: 'manual', autoApprove: {} }
    expect(resolveCommentModerationStatus(config, authed)).toBe('pending')
  })

  test('approves a returning guest when autoApprove.previouslyApproved + a prior approval exist', () => {
    const config: CommentModerationConfig = {
      moderation: 'manual',
      autoApprove: { previouslyApproved: true },
    }
    const context: CommentModerationContext = {
      isAuthenticated: false,
      priorApprovedCommentExists: true,
    }
    expect(resolveCommentModerationStatus(config, context)).toBe('approved')
  })

  test('queues a first-time guest under manual moderation with no auto-approve match', () => {
    const config: CommentModerationConfig = {
      moderation: 'manual',
      autoApprove: { previouslyApproved: true },
    }
    // previouslyApproved is on, but no prior approval exists for this guest.
    expect(resolveCommentModerationStatus(config, guest)).toBe('pending')
  })

  test('approves a returning guest via the previouslyApproved rung when BOTH auto-approve rules are enabled', () => {
    // Scenario: a strict "manual" table that turns on BOTH auto-approve rules.
    // The commenter is a GUEST (not authenticated) but DID have a prior comment
    // approved. Walk the locked precedence ladder:
    //   a. autoApprove.authenticated needs `isAuthenticated` — false for a guest,
    //      so this rung does NOT fire even though the flag is on.
    //   b. autoApprove.previouslyApproved + priorApprovedCommentExists are both
    //      true → this rung fires → 'approved'.
    //   c. (the 'pending' fallthrough is never reached here)
    const config: CommentModerationConfig = {
      moderation: 'manual',
      autoApprove: { authenticated: true, previouslyApproved: true },
    }
    const returningGuest: CommentModerationContext = {
      isAuthenticated: false,
      priorApprovedCommentExists: true,
    }
    expect(resolveCommentModerationStatus(config, returningGuest)).toBe('approved')
  })
})
