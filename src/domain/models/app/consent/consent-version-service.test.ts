/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  analyticsConsentHold,
  consentConfigVersion,
  consentExpiryDays,
} from './consent-version-service'

const purpose = (id: string) => ({ id, label: id, description: id })
const consentOf = (ids: readonly string[], expiresAfterDays?: number) => ({
  purposes: ids.map(purpose),
  policyHref: '/privacy',
  ...(expiresAfterDays === undefined ? {} : { expiresAfterDays }),
})

describe('consentConfigVersion', () => {
  test('sorts the ids, so declaring them in another order asks nobody again', () => {
    expect(consentConfigVersion(consentOf(['support-chat', 'analytics']))).toBe(
      'purposes:analytics,support-chat'
    )
    expect(consentConfigVersion(consentOf(['analytics', 'support-chat']))).toBe(
      'purposes:analytics,support-chat'
    )
  })

  test('never equals the version the opt-out control writes', () => {
    expect(consentConfigVersion(consentOf(['analytics']))).not.toBe('analytics')
  })
})

describe('consentExpiryDays', () => {
  test('defaults to 180 and keeps a declared value', () => {
    expect(consentExpiryDays(consentOf(['analytics']))).toBe(180)
    expect(consentExpiryDays(consentOf(['analytics'], 30))).toBe(30)
  })
})

describe('analyticsConsentHold', () => {
  test('holds only with a purpose named analytics', () => {
    expect(analyticsConsentHold(undefined)).toBeUndefined()
    expect(analyticsConsentHold(consentOf(['support-chat']))).toBeUndefined()
    expect(analyticsConsentHold(consentOf(['analytics'], 30))).toEqual({
      configVersion: 'purposes:analytics',
      expiresAfterDays: 30,
    })
  })
})
