/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { commentRateLimitKey, resolveRateLimitPolicy } from './comment-spam-guards'
import type { App } from '@/domain/models/app'

/** The shape every form name must have, so a form can never spell a comment key. */
const FORM_NAME = /^[a-z][a-z0-9-]*$/

describe('commentRateLimitKey', () => {
  test('keys the comments of a table by the table name', () => {
    expect(commentRateLimitKey('tickets')).toBe('comments:tickets')
  })

  test('is never a name a form could take, so no form shares its count', () => {
    for (const table of ['tickets', 'leads', 'support-requests']) {
      expect(FORM_NAME.test(commentRateLimitKey(table))).toBe(false)
    }
    // `comments-tickets` is a name a form may take; the key above is not.
    expect(FORM_NAME.test('comments-tickets')).toBe(true)
  })
})

/** A table carrying only the comments block the guard reads. */
const table = (comments: Record<string, unknown> | undefined) =>
  ({ id: 1, name: 'posts', fields: [], comments }) as unknown as NonNullable<App['tables']>[number]

describe('resolveRateLimitPolicy', () => {
  test('limits a guest thread to five comments per address per minute', () => {
    const policy = resolveRateLimitPolicy(table({ guestComments: true }))
    expect(policy?.perIp).toBe(5)
    expect(policy?.windowSeconds).toBe(60)
  })

  test('sets no per-address limit on a thread without guest comments', () => {
    expect(resolveRateLimitPolicy(table({ enabled: true }))).toBeUndefined()
    expect(resolveRateLimitPolicy(table(undefined))).toBeUndefined()
  })
})
