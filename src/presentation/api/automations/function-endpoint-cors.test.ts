/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  allowedOriginFor,
  corsHeadersFor,
  preflightHeadersFor,
  withFunctionHeaders,
} from './function-endpoint-cors'
import type { Trigger } from './webhook-methods'

type WebhookTrigger = Extract<Trigger, { type: 'webhook' }>

const trigger = (auth: string, origins?: readonly string[]): WebhookTrigger =>
  ({
    type: 'webhook',
    method: 'POST',
    path: 'quotes/price',
    auth: { type: auth },
    ...(origins === undefined ? {} : { cors: { origins } }),
  }) as WebhookTrigger

describe('allowedOriginFor', () => {
  test('admits nothing when no origin is declared', () => {
    expect(allowedOriginFor(trigger('public'), 'https://shop.example.com')).toBeUndefined()
  })

  test('names a declared origin back and refuses any other', () => {
    const shop = trigger('session', ['https://shop.example.com'])
    expect(allowedOriginFor(shop, 'https://shop.example.com')).toBe('https://shop.example.com')
    expect(allowedOriginFor(shop, 'https://evil.example.net')).toBeUndefined()
  })

  test('honours the wildcard only on a public endpoint', () => {
    expect(allowedOriginFor(trigger('public', ['*']), 'https://any.example')).toBe('*')
    expect(allowedOriginFor(trigger('session', ['*']), 'https://any.example')).toBeUndefined()
  })
})

describe('corsHeadersFor', () => {
  test('sends no header at all on an endpoint that declares no cors', () => {
    expect(corsHeadersFor(trigger('session'), 'https://shop.example.com')).toEqual({})
  })

  test('never allows credentials with a wildcard or on a public endpoint', () => {
    expect(corsHeadersFor(trigger('public', ['*']), 'https://a.example')).toEqual({
      'Access-Control-Allow-Origin': '*',
      Vary: 'Origin',
    })
    expect(
      corsHeadersFor(trigger('public', ['https://a.example']), 'https://a.example')[
        'Access-Control-Allow-Credentials'
      ]
    ).toBeUndefined()
    expect(
      corsHeadersFor(trigger('session', ['https://a.example']), 'https://a.example')[
        'Access-Control-Allow-Credentials'
      ]
    ).toBe('true')
  })
})

describe('preflightHeadersFor', () => {
  test('answers a declared origin with the methods and the asked headers', () => {
    const headers = preflightHeadersFor(
      trigger('public', ['https://shop.example.com']),
      'https://shop.example.com',
      'content-type, x-api-key'
    )
    expect(headers?.['Access-Control-Allow-Methods']).toBe('POST')
    expect(headers?.['Access-Control-Allow-Headers']).toBe('content-type, x-api-key')
  })

  test('answers nothing to another origin, and drops a malformed header list', () => {
    const shop = trigger('public', ['https://shop.example.com'])
    expect(preflightHeadersFor(shop, 'https://evil.example.net', 'content-type')).toBeUndefined()
    expect(
      preflightHeadersFor(shop, 'https://shop.example.com', 'x\r\nSet-Cookie: a')?.[
        'Access-Control-Allow-Headers'
      ]
    ).toBeUndefined()
  })
})

describe('withFunctionHeaders', () => {
  test('takes out the headers the engine owns and sets the CORS ones', () => {
    const answer = new Response('{}', {
      status: 201,
      headers: {
        'Set-Cookie': 'a=1',
        'Access-Control-Allow-Origin': '*',
        'X-Frame-Options': 'ALLOWALL',
        'Cache-Control': 'no-store',
      },
    })
    const sent = withFunctionHeaders(answer, { 'Access-Control-Allow-Origin': 'https://a.example' })
    expect(sent.status).toBe(201)
    expect(sent.headers.get('set-cookie')).toBeNull()
    expect(sent.headers.get('x-frame-options')).toBeNull()
    expect(sent.headers.get('access-control-allow-origin')).toBe('https://a.example')
    expect(sent.headers.get('cache-control')).toBe('no-store')
  })
})
