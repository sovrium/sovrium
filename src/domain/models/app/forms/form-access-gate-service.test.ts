/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ASSIGNED_COUNTRY_CODES,
  admittedBeforeExpiry,
  countryAdmits,
  expiryInstant,
  formGateAdmits,
} from './form-access-gate-service'

describe('ASSIGNED_COUNTRY_CODES', () => {
  test('holds the 249 assigned codes and XK, and neither UK nor EU', () => {
    expect(ASSIGNED_COUNTRY_CODES.size).toBe(250)
    expect(ASSIGNED_COUNTRY_CODES.has('XK')).toBe(true)
    expect(ASSIGNED_COUNTRY_CODES.has('GB')).toBe(true)
    expect(ASSIGNED_COUNTRY_CODES.has('UK')).toBe(false)
    expect(ASSIGNED_COUNTRY_CODES.has('EU')).toBe(false)
  })
})

describe('countryAdmits', () => {
  test('a block list admits every other country and an address in no country', () => {
    expect(countryAdmits({ block: ['SE'] }, 'SE')).toBe(false)
    expect(countryAdmits({ block: ['SE'] }, 'GB')).toBe(true)
    expect(countryAdmits({ block: ['SE'] }, undefined)).toBe(true)
  })

  test('an allow list admits only its countries', () => {
    expect(countryAdmits({ allow: ['FR'] }, 'FR')).toBe(true)
    expect(countryAdmits({ allow: ['FR'] }, 'SE')).toBe(false)
    expect(countryAdmits({ allow: ['FR'] }, undefined)).toBe(false)
  })
})

describe('expiry', () => {
  test('a date takes effect at midnight UTC, an instant at its own moment', () => {
    expect(expiryInstant('2026-12-31')).toBe(Date.UTC(2026, 11, 31))
    expect(expiryInstant('2026-12-31T18:00:00+01:00')).toBe(Date.UTC(2026, 11, 31, 17))
    expect(Number.isNaN(expiryInstant('2026-13-45'))).toBe(true)
  })

  test('another unexpired role of require keeps the account in', () => {
    const expires = [{ role: 'contractor', on: '2020-01-01' }]
    const now = Date.UTC(2026, 0, 1)
    expect(admittedBeforeExpiry(['member', 'contractor'], expires, ['contractor'], now)).toBe(false)
    expect(
      admittedBeforeExpiry(['member', 'contractor'], expires, ['contractor', 'member'], now)
    ).toBe(true)
  })
})

const read = (country: string | undefined) => () => ({ kind: 'read' as const, country })

describe('formGateAdmits', () => {
  const now = Date.UTC(2026, 0, 1)

  test('a form without either rule admits without reading the country', () => {
    expect(
      formGateAdmits(
        { require: 'all' },
        {
          country: () => {
            throw new Error('read')
          },
          account: undefined,
          now,
        }
      )
    ).toBe(true)
  })

  test('no readable database closes a form with a country rule', () => {
    expect(
      formGateAdmits(
        { countries: { block: ['SE'] } },
        { country: () => ({ kind: 'unavailable' }), account: undefined, now }
      )
    ).toBe(false)
  })

  test('the country rule and the expiry are both judged', () => {
    const access = {
      require: ['member', 'contractor'],
      countries: { allow: ['FR'] },
      expires: [{ role: 'contractor', on: '2020-01-01' }],
    }
    expect(formGateAdmits(access, { country: read('FR'), account: ['member'], now })).toBe(true)
    expect(formGateAdmits(access, { country: read('SE'), account: ['member'], now })).toBe(false)
    expect(formGateAdmits(access, { country: read('FR'), account: ['contractor'], now })).toBe(
      false
    )
    // A visitor with no account is the role gate's to judge.
    expect(formGateAdmits(access, { country: read('FR'), account: undefined, now })).toBe(true)
  })
})

describe('expiryInstant', () => {
  test('names no moment for a date the calendar does not have', () => {
    expect(Number.isNaN(expiryInstant('2026-02-31'))).toBe(true)
    expect(Number.isNaN(expiryInstant('2026-02-31T10:00:00+02:00'))).toBe(true)
    expect(expiryInstant('2026-02-28')).toBe(Date.parse('2026-02-28T00:00:00Z'))
    expect(expiryInstant('2028-02-29')).toBe(Date.parse('2028-02-29T00:00:00Z'))
  })
})
