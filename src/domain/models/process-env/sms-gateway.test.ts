/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_AUTH_SMS_PER_HOUR,
  DEFAULT_SMS_PER_HOUR,
  isAllowedSmsDestination,
  parseSmsAllowedCountryCodes,
  parseSmsGateway,
  parseSovriumAuthSmsPerHour,
  parseSovriumAutomationSmsPerHour,
} from './sms-gateway'

describe('parseSmsGateway', () => {
  test('answers no gateway when the URL is unset or blank', () => {
    expect(parseSmsGateway({})).toBeUndefined()
    expect(parseSmsGateway({ SMS_GATEWAY_URL: '  ' })).toBeUndefined()
  })

  test('reads a json gateway with its token and sender', () => {
    expect(
      parseSmsGateway({
        SMS_GATEWAY_URL: 'https://sms.example.net/send',
        SMS_GATEWAY_TOKEN: 'secret',
        SMS_FROM: 'Acme',
      })
    ).toEqual({
      url: 'https://sms.example.net/send',
      format: 'json',
      token: 'secret',
      from: 'Acme',
    })
  })

  test('reads a twilio gateway that names its user, token and sender', () => {
    const gateway = parseSmsGateway({
      SMS_GATEWAY_URL: 'https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json',
      SMS_GATEWAY_FORMAT: 'twilio',
      SMS_GATEWAY_USER: 'AC1',
      SMS_GATEWAY_TOKEN: 'secret',
      SMS_FROM: '+12025550106',
    })
    expect(gateway?.format).toBe('twilio')
    expect(gateway?.user).toBe('AC1')
  })

  test('refuses a URL that is not http or https, naming the variable', () => {
    expect(() => parseSmsGateway({ SMS_GATEWAY_URL: 'ftp://sms.example.net' })).toThrow(
      'SMS_GATEWAY_URL'
    )
    expect(() => parseSmsGateway({ SMS_GATEWAY_URL: 'not a url' })).toThrow('SMS_GATEWAY_URL')
  })

  test('refuses an unknown format, naming the variable and the value', () => {
    expect(() =>
      parseSmsGateway({ SMS_GATEWAY_URL: 'https://sms.example.net', SMS_GATEWAY_FORMAT: 'vonage' })
    ).toThrow('SMS_GATEWAY_FORMAT must be "json" or "twilio"; "vonage"')
  })

  test('refuses twilio without its user, naming the missing variable', () => {
    expect(() =>
      parseSmsGateway({
        SMS_GATEWAY_URL: 'https://api.twilio.com/x',
        SMS_GATEWAY_FORMAT: 'twilio',
        SMS_GATEWAY_TOKEN: 'secret',
        SMS_FROM: '+12025550106',
      })
    ).toThrow('SMS_GATEWAY_USER')
  })
})

describe('parseSovriumAutomationSmsPerHour', () => {
  test('defaults to 50 and reads a whole number from 0 to 100000', () => {
    expect(parseSovriumAutomationSmsPerHour({})).toBe(DEFAULT_SMS_PER_HOUR)
    expect(parseSovriumAutomationSmsPerHour({ SOVRIUM_AUTOMATION_SMS_PER_HOUR: '0' })).toBe(0)
    expect(parseSovriumAutomationSmsPerHour({ SOVRIUM_AUTOMATION_SMS_PER_HOUR: '100000' })).toBe(
      100_000
    )
  })

  test('refuses a value outside the range or not a whole number, naming it', () => {
    for (const raw of ['100001', '-1', '2.5', 'many']) {
      expect(() =>
        parseSovriumAutomationSmsPerHour({ SOVRIUM_AUTOMATION_SMS_PER_HOUR: raw })
      ).toThrow(
        `SOVRIUM_AUTOMATION_SMS_PER_HOUR must be a whole number between 0 and 100000; "${raw}"`
      )
    }
  })
})

describe('parseSovriumAuthSmsPerHour', () => {
  test('defaults to 200, reads a whole number from 1 to 100000, and unlimited removes the cap', () => {
    expect(parseSovriumAuthSmsPerHour({})).toBe(DEFAULT_AUTH_SMS_PER_HOUR)
    expect(DEFAULT_AUTH_SMS_PER_HOUR).toBe(200)
    expect(parseSovriumAuthSmsPerHour({ SOVRIUM_AUTH_SMS_PER_HOUR: '1' })).toBe(1)
    expect(parseSovriumAuthSmsPerHour({ SOVRIUM_AUTH_SMS_PER_HOUR: '100000' })).toBe(100_000)
    expect(parseSovriumAuthSmsPerHour({ SOVRIUM_AUTH_SMS_PER_HOUR: 'unlimited' })).toBeUndefined()
  })

  test('refuses any other value, naming the variable', () => {
    for (const raw of ['0', '100001', '-1', '2.5', 'Unlimited', 'none']) {
      expect(() => parseSovriumAuthSmsPerHour({ SOVRIUM_AUTH_SMS_PER_HOUR: raw })).toThrow(
        'SOVRIUM_AUTH_SMS_PER_HOUR'
      )
    }
  })
})

describe('parseSmsGateway over http', () => {
  test('refuses a token or a user over http off this host, naming the URL and no credential', () => {
    for (const credential of [{ SMS_GATEWAY_TOKEN: 'gw-secret' }, { SMS_GATEWAY_USER: 'AC1' }]) {
      expect(() =>
        parseSmsGateway({ SMS_GATEWAY_URL: 'http://sms.example.net/send', ...credential })
      ).toThrow(/SMS_GATEWAY_URL/)
    }
    try {
      parseSmsGateway({ SMS_GATEWAY_URL: 'http://sms.example.net/send', SMS_GATEWAY_TOKEN: 's3' })
    } catch (error) {
      expect(String(error)).not.toContain('s3')
    }
  })

  test('refuses a user and password written in an http URL off this host, never quoting them', () => {
    for (const url of [
      'http://gw-user:gw-pass@sms.example.net/send',
      'http://gw-user@sms.example.net/send',
    ]) {
      const refusal = (() => {
        try {
          parseSmsGateway({ SMS_GATEWAY_URL: url })
          return undefined
        } catch (error) {
          return String(error)
        }
      })()
      expect(refusal).toMatch(/SMS_GATEWAY_URL is an http URL off this host/)
      expect(refusal).not.toContain('gw-user')
      expect(refusal).not.toContain('gw-pass')
    }
    // On this host, or over https, the URL's own credential is accepted.
    const local = 'http://gw-user:gw-pass@127.0.0.1:9000/send'
    expect(parseSmsGateway({ SMS_GATEWAY_URL: local })?.url).toBe(local)
    const secure = 'https://gw-user:gw-pass@sms.example.net/send'
    expect(parseSmsGateway({ SMS_GATEWAY_URL: secure })?.url).toBe(secure)
  })

  test('accepts http without a credential, and on a loopback host with one', () => {
    expect(parseSmsGateway({ SMS_GATEWAY_URL: 'http://sms.example.net/send' })?.url).toBe(
      'http://sms.example.net/send'
    )
    for (const url of ['http://localhost:9000/send', 'http://127.0.0.9/send', 'http://[::1]:8/s']) {
      expect(parseSmsGateway({ SMS_GATEWAY_URL: url, SMS_GATEWAY_TOKEN: 't' })?.url).toBe(url)
    }
  })
})

describe('parseSmsAllowedCountryCodes', () => {
  test('answers none when unset or blank, every destination for *, else the list', () => {
    expect(parseSmsAllowedCountryCodes({})).toBeUndefined()
    expect(parseSmsAllowedCountryCodes({ SMS_ALLOWED_COUNTRY_CODES: ' ' })).toBeUndefined()
    expect(parseSmsAllowedCountryCodes({ SMS_ALLOWED_COUNTRY_CODES: '*' })).toBe('*')
    expect(parseSmsAllowedCountryCodes({ SMS_ALLOWED_COUNTRY_CODES: '33, 32,1,1242' })).toEqual([
      '33',
      '32',
      '1',
      '1242',
    ])
  })

  test('refuses anything but calling codes of one to four digits, naming the variable', () => {
    for (const value of ['France,+33', '+33', '33,', '12345', '33;32', '**']) {
      expect(() => parseSmsAllowedCountryCodes({ SMS_ALLOWED_COUNTRY_CODES: value })).toThrow(
        /SMS_ALLOWED_COUNTRY_CODES/
      )
    }
  })

  test('refuses a code beginning with 0, naming the variable and the entry', () => {
    for (const entry of ['0033', '01', '0']) {
      expect(() =>
        parseSmsAllowedCountryCodes({ SMS_ALLOWED_COUNTRY_CODES: `32,${entry}` })
      ).toThrow(new RegExp(`SMS_ALLOWED_COUNTRY_CODES lists "${entry}", which begins with 0`))
    }
    expect(() => parseSmsAllowedCountryCodes({ SMS_ALLOWED_COUNTRY_CODES: '33,France' })).toThrow(
      /"France" is not one/
    )
  })

  test('allows a number beginning with a listed code, and every number under *', () => {
    expect(isAllowedSmsDestination(['33', '44'], '+447700900456')).toBe(true)
    expect(isAllowedSmsDestination(['33', '44'], '+493023125012')).toBe(false)
    expect(isAllowedSmsDestination('*', '+493023125012')).toBe(true)
  })
})
