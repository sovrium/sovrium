/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  smsBodyRefusal,
  smsGatewayRequest,
  smsMessageIdOf,
  smsRecipientsOf,
} from './sms-message-service'

describe('smsRecipientsOf', () => {
  test('reads one number, a list, a JSON list and comma-separated text', () => {
    expect(smsRecipientsOf('+33639985678')).toEqual({ ok: true, numbers: ['+33639985678'] })
    expect(smsRecipientsOf(['+33639985678', ' +447700900123 '])).toEqual({
      ok: true,
      numbers: ['+33639985678', '+447700900123'],
    })
    expect(smsRecipientsOf('["+33639985678","+447700900123"]')).toMatchObject({ ok: true })
    expect(smsRecipientsOf('+33639985678, +447700900123')).toMatchObject({ ok: true })
  })

  test('names a bad recipient by its position, never its value', () => {
    const read = smsRecipientsOf(['+33639985678', '0639985678'])
    expect(read).toEqual({
      ok: false,
      reason: 'recipient 2 is not a phone number in international form (+ and 8 to 15 digits)',
    })
    expect(JSON.stringify(read)).not.toContain('0639985678')
  })

  test('refuses more than 10 recipients, an empty list and a non-text entry', () => {
    const eleven = Array.from({ length: 11 }, (_, i) => `+336399800${String(i).padStart(2, '0')}`)
    expect(smsRecipientsOf(eleven)).toMatchObject({
      ok: false,
      reason: expect.stringContaining('10'),
    })
    expect(smsRecipientsOf('')).toMatchObject({ ok: false })
    expect(smsRecipientsOf([33_639_985_678])).toMatchObject({ ok: false })
    expect(smsRecipientsOf('+1234567')).toMatchObject({ ok: false })
    expect(smsRecipientsOf('+1234567890123456')).toMatchObject({ ok: false })
  })
})

describe('smsBodyRefusal', () => {
  test('accepts 1 to 1600 characters with line feeds', () => {
    expect(smsBodyRefusal('Shipped.\nThanks')).toBeUndefined()
    expect(smsBodyRefusal('é'.repeat(1600))).toBeUndefined()
  })

  test('refuses an empty, an over-long text and a control character, naming the bound', () => {
    expect(smsBodyRefusal('')).toContain('1 to 1600')
    expect(smsBodyRefusal('x'.repeat(1601))).toContain('1600')
    expect(smsBodyRefusal('Gate\u0007 4412')).toContain('U+0007')
    expect(smsBodyRefusal('Gate\u0007 4412')).not.toContain('Gate')
    expect(smsBodyRefusal('a\rb')).toContain('U+000D')
    expect(smsBodyRefusal('a\u0085b')).toContain('U+0085')
  })
})

describe('smsGatewayRequest', () => {
  test('a json gateway gets to, from and body with a bearer token', () => {
    const sent = smsGatewayRequest(
      { url: 'https://sms.example.net/v1', format: 'json', token: 't0k', from: 'Atelier' },
      '+33639985678',
      'Hi'
    )
    expect(sent.headers['Authorization']).toBe('Bearer t0k')
    expect(JSON.parse(sent.body)).toEqual({ to: '+33639985678', from: 'Atelier', body: 'Hi' })
  })

  test('a json gateway without a token sends no Authorization header', () => {
    const sent = smsGatewayRequest(
      { url: 'https://sms.example.net', format: 'json' },
      '+33639985678',
      'Hi'
    )
    expect(sent.headers['Authorization']).toBeUndefined()
  })

  test('a twilio gateway gets a form with HTTP Basic', () => {
    const sent = smsGatewayRequest(
      {
        url: 'https://api.example.net',
        format: 'twilio',
        user: 'AC1',
        token: 'tok',
        from: '+12025550106',
      },
      '+447700900123',
      'Hi'
    )
    expect(sent.headers['Authorization']).toBe(`Basic ${btoa('AC1:tok')}`)
    const form = new URLSearchParams(sent.body)
    expect([form.get('To'), form.get('From'), form.get('Body')]).toEqual([
      '+447700900123',
      '+12025550106',
      'Hi',
    ])
  })
})

describe('smsMessageIdOf', () => {
  test('answers id or sid when it is safe to keep', () => {
    expect(smsMessageIdOf('{"id":"SM0001"}')).toBe('SM0001')
    expect(smsMessageIdOf('{"sid":"SM9f"}')).toBe('SM9f')
    expect(smsMessageIdOf('{"id":4242}')).toBe('4242')
    expect(smsMessageIdOf('{"id":"<script>"}')).toBeUndefined()
    expect(smsMessageIdOf('not json')).toBeUndefined()
    expect(smsMessageIdOf('[1]')).toBeUndefined()
  })
})
