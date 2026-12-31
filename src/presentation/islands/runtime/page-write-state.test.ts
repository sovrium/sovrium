/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { derivedReads, isOwnMutation, ownWrites, rememberOwnMutation } from './page-write-state'
import { sendMutationId } from './write-sent'

const figure = (reads: readonly string[] | undefined) => ({
  reads,
  refresh: async () => undefined,
})

describe('the page own mutation ids', () => {
  test('an id is the page own once remembered; anything else is not', () => {
    rememberOwnMutation('0123456789abcdef0123456789abcdef')
    expect(isOwnMutation('0123456789abcdef0123456789abcdef')).toBe(true)
    expect(isOwnMutation('fedcba9876543210fedcba9876543210')).toBe(false)
    expect(isOwnMutation(42)).toBe(false)
  })

  test('a write about to be sent is the page own at once, with when it was sent', () => {
    const before = Date.now()
    const mutationId = sendMutationId()
    expect(mutationId).toMatch(/^[0-9-]{7,64}$/)
    expect(isOwnMutation(mutationId)).toBe(true)
    expect(ownWrites.get(mutationId)).toBeGreaterThanOrEqual(before)
  })

  test('an id remembered after its send keeps what its send recorded', () => {
    const mutationId = sendMutationId()
    const sentAt = ownWrites.get(mutationId)
    rememberOwnMutation(mutationId)
    expect(ownWrites.get(mutationId)).toBe(sentAt)
  })

  test('the registry is the one the page global holds, so every bundle of the page shares it', () => {
    expect(
      (globalThis as unknown as Record<symbol, unknown>)[Symbol.for('sovrium-own-writes')]
    ).toBe(ownWrites)
  })
})

describe('the figures read outside the query cache', () => {
  test('a figure is listed from its mount to its unmount, and only it', () => {
    const badge = figure(['deals'])
    const other = figure(undefined)
    derivedReads.add(badge).add(other)
    expect([...derivedReads]).toEqual([badge, other])
    derivedReads.delete(badge)
    expect([...derivedReads]).toEqual([other])
    derivedReads.delete(other)
    expect([...derivedReads]).toEqual([])
  })
})
