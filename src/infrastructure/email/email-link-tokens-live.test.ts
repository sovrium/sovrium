/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import {
  UNSUBSCRIBE_TOKEN_LIFETIME_MS,
  makeApprovalDecisionTokens,
  makeEmailLinkTokens,
  parseAccessRequestDecisionClaims,
  parseApprovalDecisionClaims,
  parseUnsubscribeClaims,
} from './email-link-tokens-live'

const unsubscribeKey = randomBytes(32)
const openKey = randomBytes(32)
const claims = { address: 'lea@club.example', category: 'newsletter', ref: 'msg-1' }

describe('email link tokens', () => {
  test('an unsubscribe token opens to its claims and never shows the address', () => {
    const tokens = makeEmailLinkTokens(unsubscribeKey, openKey)
    const token = tokens.sealUnsubscribe(claims)
    expect(token).not.toContain('lea')
    expect(tokens.openUnsubscribe(token)).toEqual(claims)
  })

  test('an altered, forged or foreign token opens to nothing', () => {
    const tokens = makeEmailLinkTokens(unsubscribeKey, openKey)
    const token = tokens.sealUnsubscribe(claims)
    const altered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`
    expect(tokens.openUnsubscribe(altered)).toBeUndefined()
    expect(tokens.openUnsubscribe('eyJhIjoiYiJ9.forged')).toBeUndefined()
    expect(makeEmailLinkTokens(randomBytes(32), openKey).openUnsubscribe(token)).toBeUndefined()
    // An open token is not an unsubscribe token.
    expect(tokens.openUnsubscribe(tokens.sealOpen('msg-1'))).toBeUndefined()
  })

  test('every character of a token counts, the last one included', () => {
    const tokens = makeEmailLinkTokens(unsubscribeKey, openKey)
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
    for (const length of [0, 1, 2, 3, 4, 5]) {
      const token = tokens.sealUnsubscribe({ ...claims, ref: 'm'.repeat(length) })
      const last = token.at(-1) ?? ''
      const others = [...alphabet].filter((char) => char !== last)
      for (const char of others) {
        expect(tokens.openUnsubscribe(`${token.slice(0, -1)}${char}`)).toBeUndefined()
      }
    }
  })

  test('an unsubscribe token expires after 90 days', () => {
    const issued = makeEmailLinkTokens(unsubscribeKey, openKey, () => 0)
    const token = issued.sealUnsubscribe(claims)
    const later = makeEmailLinkTokens(
      unsubscribeKey,
      openKey,
      () => UNSUBSCRIBE_TOKEN_LIFETIME_MS + 1
    )
    expect(later.openUnsubscribe(token)).toBeUndefined()
  })

  test('an open token names its message only', () => {
    const tokens = makeEmailLinkTokens(unsubscribeKey, openKey)
    expect(tokens.openOpen(tokens.sealOpen('msg-7'))).toBe('msg-7')
    expect(tokens.openOpen('not-a-real-token')).toBeUndefined()
  })
})

describe('approval decision tokens', () => {
  const key = randomBytes(32)
  const claims = {
    request: 'req-1',
    recipient: 'user-1',
    decision: 'approve' as const,
    expiresAt: 1_900_000_000_000,
  }

  test('open to the claims they were sealed with, an expired one included', () => {
    const tokens = makeApprovalDecisionTokens(key)
    expect(tokens.openApprovalDecision(tokens.sealApprovalDecision(claims))).toEqual(claims)
    const expired = { ...claims, expiresAt: 1 }
    expect(tokens.openApprovalDecision(tokens.sealApprovalDecision(expired))).toEqual(expired)
  })

  test('refuse an altered, a spliced, a foreign-key and a non-token string', () => {
    const tokens = makeApprovalDecisionTokens(key)
    const approve = tokens.sealApprovalDecision(claims)
    const reject = tokens.sealApprovalDecision({ ...claims, decision: 'reject' })
    const altered = `${approve.slice(0, -1)}${approve.endsWith('A') ? 'B' : 'A'}`
    const half = Math.floor(reject.length / 2)
    const spliced = `${approve.slice(0, half)}${reject.slice(half)}`
    for (const forged of [altered, spliced, 'not-a-token', '']) {
      expect(tokens.openApprovalDecision(forged), forged).toBeUndefined()
    }
    expect(
      makeApprovalDecisionTokens(randomBytes(32)).openApprovalDecision(approve)
    ).toBeUndefined()
  })

  test('never open a token sealed for another purpose with the same key', () => {
    const shared = makeEmailLinkTokens(key, randomBytes(32), Date.now, key)
    const unsubscribe = shared.sealUnsubscribe({ address: 'a@b.c', category: 'news', ref: 'm' })
    expect(shared.openApprovalDecision(unsubscribe)).toBeUndefined()
    expect(parseApprovalDecisionClaims('{"k":"approval-decision","r":1}')).toBeUndefined()
  })

  test('never read claims from text that is not a JSON object', () => {
    for (const text of ['{oops', 'null', '[]', '"approve"', '']) {
      expect(parseApprovalDecisionClaims(text), text).toBeUndefined()
      expect(parseAccessRequestDecisionClaims(text), text).toBeUndefined()
      expect(parseUnsubscribeClaims(text, 0), text).toBeUndefined()
    }
  })
})
