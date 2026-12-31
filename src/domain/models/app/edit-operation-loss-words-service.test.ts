/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { frenchOf, inBoth, lostInPart, wordsOfLoss } from './edit-operation-loss-words-service'

describe('inBoth()', () => {
  const PHONE = inBoth('Phone of 3 clients', 'Phone de 3 clients')

  test('keeps the French words out of what an answer prints', () => {
    expect(PHONE.what).toBe('Phone of 3 clients')
    expect(JSON.stringify({ ...PHONE, count: 3 })).toBe('{"what":"Phone of 3 clients","count":3}')
  })

  test('gives them back to who reads the loss in French, a copy of it too', () => {
    expect(frenchOf({ ...PHONE })).toBe('Phone de 3 clients')
    expect(frenchOf(wordsOfLoss({ ...PHONE }))).toBe('Phone de 3 clients')
  })

  test('says of a loss in part that it is one, in both languages', () => {
    expect(lostInPart(PHONE).what).toBe('Phone of 3 clients (in part)')
    expect(frenchOf(lostInPart(PHONE))).toBe('Phone de 3 clients (en partie)')
  })

  test('says a loss with no French words in its own', () => {
    expect(frenchOf({ what: 'clients' })).toBe('clients')
    expect(wordsOfLoss({ what: 'clients' })).toEqual({ what: 'clients' })
  })
})
