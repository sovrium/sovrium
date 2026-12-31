/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isGuestPlaceholderAddress } from './anonymous-sign-in-service'
import {
  CODE_LIFETIME_MINUTES,
  declaresPhoneRoad,
  hourStartOf,
  makesAddresslessAccounts,
  normalisePhoneNumber,
  NUMBER_CODE_WINDOW_MS,
  numberWindowRetryAfter,
  phoneClientKeyOf,
  phoneCodeLimitRefusal,
  phonePlaceholderAddress,
  phoneStrategyOf,
  secondsToNextHour,
  signInCodeText,
  SMS_SEGMENT_CHARACTERS,
  validatePhoneStrategy,
} from './phone-sign-in-service'

describe('normalisePhoneNumber', () => {
  const accepted: readonly (readonly [string, string])[] = [
    ['+33639985678', '+33639985678'],
    ['+33 6 39 98 56 78', '+33639985678'],
    ['+33-6-39-98-56-78', '+33639985678'],
    ['+33.6.39.98.56.78', '+33639985678'],
    ['0033639985678', '+33639985678'],
    ['  +14155550123 ', '+14155550123'],
    ['+12345678', '+12345678'],
    ['+123456789012345', '+123456789012345'],
  ]
  for (const [raw, number] of accepted) {
    test(`reads ${JSON.stringify(raw)} as ${number}`, () => {
      expect(normalisePhoneNumber(raw)).toEqual({ ok: true, number })
    })
  }

  const refused: readonly unknown[] = [
    '06 39 98 56 78',
    '639985678',
    '+1234567',
    '+1234567890123456',
    '+0639985678',
    '+33 6 39 98 56 7a',
    '+33 (0)6 39 98 56 78',
    '',
    undefined,
    42,
    `+${'1'.repeat(60)}`,
  ]
  for (const raw of refused) {
    test(`refuses ${JSON.stringify(raw)}`, () => {
      expect(normalisePhoneNumber(raw)).toEqual({ ok: false, code: 'PHONE_NUMBER_INVALID' })
    })
  }
})

describe('the code lifetime', () => {
  test('a code lives 5 minutes, and a removed codeMinutes left on the config is not read', () => {
    expect(CODE_LIFETIME_MINUTES).toBe(5)
    const app = { auth: { strategies: [{ type: 'phone', codeMinutes: 10 }] } }
    expect(phoneStrategyOf(app as never)).toEqual({ allowSignUp: false })
  })
})

describe('the phone strategy', () => {
  test('reads its sign-up from the strategy, then the app', () => {
    expect(phoneStrategyOf({ auth: { strategies: [{ type: 'phone' }] } })).toEqual({
      allowSignUp: false,
    })
    expect(
      phoneStrategyOf({ auth: { allowSignUp: true, strategies: [{ type: 'phone' }] } })
    ).toEqual({ allowSignUp: true })
    expect(
      phoneStrategyOf({
        auth: { allowSignUp: true, strategies: [{ type: 'phone', allowSignUp: false }] },
      })?.allowSignUp
    ).toBe(false)
    expect(
      phoneStrategyOf({ auth: { strategies: [{ type: 'emailAndPassword' }] } })
    ).toBeUndefined()
  })

  test('the texted factor alone is a phone road, and makes no addressless account', () => {
    const app = { auth: { twoFactor: { phone: true }, strategies: [] } }
    expect(declaresPhoneRoad(app)).toBe(true)
    expect(makesAddresslessAccounts(app)).toBe(false)
    expect(declaresPhoneRoad({ auth: { twoFactor: true } })).toBe(false)
  })

  test('an open phone sign-up beside allowedEmailDomains is refused naming both', () => {
    const refusal = validatePhoneStrategy({
      auth: {
        allowedEmailDomains: ['carnet.example'],
        strategies: [{ type: 'phone', allowSignUp: true }],
      },
    })
    expect(refusal).toContain('allowedEmailDomains')
    expect(refusal).toContain('phone')
    expect(
      validatePhoneStrategy({
        auth: {
          allowedEmailDomains: ['carnet.example'],
          strategies: [{ type: 'phone', allowSignUp: false }],
        },
      })
    ).toBeUndefined()
  })
})

describe('the placeholder of a phone account', () => {
  test('is of the one family every addressless account uses', () => {
    expect(isGuestPlaceholderAddress(phonePlaceholderAddress('5B9454C4'))).toBe(true)
    expect(phonePlaceholderAddress('5B9454C4')).toStartWith('phone-5b9454c4@')
  })
})

describe('the client key the limits count under', () => {
  test('an IPv4 address is its own key', () => {
    expect(phoneClientKeyOf('203.0.113.7')).toBe('203.0.113.7')
  })
  test('IPv6 addresses of one /64 share a key', () => {
    expect(phoneClientKeyOf('2001:db8:1:2::a')).toBe(phoneClientKeyOf('2001:db8:1:2::b'))
  })
  test('no address is one shared key', () => {
    expect(phoneClientKeyOf(undefined)).toBe('unknown')
    expect(phoneClientKeyOf(null)).toBe('unknown')
    expect(phoneClientKeyOf('')).toBe('unknown')
  })
})

describe('the limits', () => {
  const counts = { pendingWithinMinute: false, numberAndClientLastHour: 1, clientLastHour: 1 }
  test('a pending code under a minute old holds the minute', () => {
    expect(phoneCodeLimitRefusal({ ...counts, pendingWithinMinute: true })).toBe('limited')
  })
  test('three an hour per number and address, ten per address', () => {
    expect(phoneCodeLimitRefusal({ ...counts, numberAndClientLastHour: 3 })).toBeUndefined()
    expect(phoneCodeLimitRefusal({ ...counts, numberAndClientLastHour: 4 })).toBe('limited')
    expect(phoneCodeLimitRefusal({ ...counts, clientLastHour: 10 })).toBeUndefined()
    expect(phoneCodeLimitRefusal({ ...counts, clientLastHour: 11 })).toBe('limited')
  })
  test('three codes per number in ten minutes, the fourth told when the oldest leaves the window', () => {
    const now = 1_000_000_000
    const minute = 60_000
    expect(numberWindowRetryAfter([now - 3 * minute, now - minute, now], now)).toBeUndefined()
    expect(
      numberWindowRetryAfter([now - 4 * minute, now - 2 * minute, now - minute, now], now)
    ).toBe((NUMBER_CODE_WINDOW_MS - 4 * minute) / 1000)
  })
  test('the clock hour', () => {
    const now = Date.UTC(2026, 10, 11, 14, 59, 30)
    expect(hourStartOf(now)).toBe(Date.UTC(2026, 10, 11, 14))
    expect(secondsToNextHour(now)).toBe(30)
  })
})

describe('the sign-in text', () => {
  const template = '{code} is your sign-in code for {app}. It expires in {minutes} minutes.'
  test('fills each value once, never reading a value as a placeholder', () => {
    expect(signInCodeText(template, { code: '042917', app: 'Le {code} Carnet', minutes: 5 })).toBe(
      '042917 is your sign-in code for Le {code} Carnet. It expires in 5 minutes.'
    )
  })
  test('stays within one segment, the name shortened', () => {
    const text = signInCodeText(template, { code: '042917', app: 'A'.repeat(300), minutes: 5 })
    expect(text.length).toBeLessThanOrEqual(SMS_SEGMENT_CHARACTERS)
    expect(text).toStartWith('042917 is your sign-in code for A')
    expect(text).toEndWith('It expires in 5 minutes.')
  })
})
