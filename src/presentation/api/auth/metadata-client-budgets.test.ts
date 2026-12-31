/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  createMetadataClientBudgets,
  PER_ADDRESS_BUDGET,
  PER_ORIGIN_BUDGET,
  SERVER_BUDGET,
} from './metadata-client-budgets'

const WINDOW = 60_000
const NOW = 1_800_000_000_000

/** Admit `count` requests, each from its own address and origin unless given. */
const fill = (
  budgets: ReturnType<typeof createMetadataClientBudgets>,
  count: number,
  key: (i: number) => { readonly address: string; readonly origin: string }
): void => {
  Array.from({ length: count }, (_, i) => key(i)).forEach(({ address, origin }) => {
    expect(budgets.admit(address, origin, WINDOW, NOW).limited).toBe(false)
  })
}

describe('createMetadataClientBudgets', () => {
  test('refuses an address past its budget, and not another address', () => {
    const budgets = createMetadataClientBudgets()
    fill(budgets, PER_ADDRESS_BUDGET, (i) => ({ address: 'a', origin: `https://o${String(i)}` }))
    expect(budgets.admit('a', 'https://fresh', WINDOW, NOW)).toEqual({
      limited: true,
      retryAfter: 60,
    })
    expect(budgets.admit('b', 'https://fresh', WINDOW, NOW).limited).toBe(false)
  })

  test('refuses an origin past its budget, from any address', () => {
    const budgets = createMetadataClientBudgets()
    fill(budgets, PER_ORIGIN_BUDGET, (i) => ({ address: `a${String(i)}`, origin: 'https://o' }))
    expect(budgets.admit('another', 'https://o', WINDOW, NOW).limited).toBe(true)
    expect(budgets.admit('another', 'https://p', WINDOW, NOW).limited).toBe(false)
  })

  test('refuses the whole server past its budget', () => {
    const budgets = createMetadataClientBudgets()
    fill(budgets, SERVER_BUDGET, (i) => ({
      address: `a${String(i)}`,
      origin: `https://o${String(i)}`,
    }))
    expect(budgets.admit('new', 'https://new', WINDOW, NOW).limited).toBe(true)
  })

  test('a refused request counts in no window, and the window frees its places as it slides', () => {
    const budgets = createMetadataClientBudgets()
    fill(budgets, PER_ADDRESS_BUDGET, (i) => ({ address: 'a', origin: `https://o${String(i)}` }))
    expect(budgets.admit('a', 'https://x', WINDOW, NOW).limited).toBe(true)
    // The refused request did not count against its origin.
    fill(budgets, PER_ORIGIN_BUDGET, (i) => ({ address: `b${String(i)}`, origin: 'https://x' }))
    expect(budgets.admit('a', 'https://y', WINDOW, NOW + WINDOW).limited).toBe(false)
  })
})
