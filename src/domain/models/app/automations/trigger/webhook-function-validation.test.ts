/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  declaresFunctionEndpoint,
  functionEndpointOrigins,
  isEngineOwnedHeader,
  isValidHeaderName,
  validateFunctionEndpoints,
} from './webhook-function-validation'

const answer = (headers?: Readonly<Record<string, string>>) => ({
  name: 'answer',
  type: 'webhook',
  operator: 'response',
  props: { status: 200, body: { ok: true }, ...(headers === undefined ? {} : { headers }) },
})

const quote = (trigger: Readonly<Record<string, unknown>>, actions: readonly object[] = []) => ({
  name: 'quote-price',
  triggers: [{ type: 'webhook', method: 'POST', ...trigger }],
  actions,
})

const sessionQuote = quote({ path: 'quotes/price', auth: { type: 'session' } }, [answer()])

describe('validateFunctionEndpoints', () => {
  test('accepts a function endpoint that declares its auth', () => {
    expect(validateFunctionEndpoints({ automations: [sessionQuote] })).toBe(true)
    expect(
      validateFunctionEndpoints({
        automations: [quote({ path: 'quotes/price', auth: { type: 'public' } })],
      })
    ).toBe(true)
  })

  test('refuses a function endpoint without auth, naming the automation and the public type', () => {
    const verdict = validateFunctionEndpoints({ automations: [quote({ path: 'quotes/price' })] })
    expect(verdict).toContain("'quote-price'")
    expect(verdict).toContain('auth: { type: public }')
  })

  test('refuses public and cors on a webhook without a path', () => {
    expect(
      validateFunctionEndpoints({ automations: [quote({ auth: { type: 'public' } })] })
    ).toContain("'public' is accepted only beside a path")
    expect(
      validateFunctionEndpoints({
        automations: [
          quote({ auth: { type: 'bearer' }, cors: { origins: ['https://a.example'] } }),
        ],
      })
    ).toContain('cors applies only to a function endpoint')
  })

  test('refuses each companion a function cannot keep, naming it', () => {
    ;(['respondImmediately', 'protocol', 'verification'] as const).forEach((key) => {
      const verdict = validateFunctionEndpoints({
        automations: [quote({ path: 'quotes/price', auth: { type: 'session' }, [key]: true })],
      })
      expect(verdict).toContain(key)
    })
  })

  test('refuses the wildcard origin unless the endpoint is public', () => {
    const closed = quote({
      path: 'quotes/price',
      auth: { type: 'session' },
      cors: { origins: ['*'] },
    })
    expect(validateFunctionEndpoints({ automations: [closed] })).toContain("'*'")
    const open = quote({ path: 'quotes/price', auth: { type: 'public' }, cors: { origins: ['*'] } })
    expect(validateFunctionEndpoints({ automations: [open] })).toBe(true)
  })

  test('refuses an answer header the engine owns, in a step or the trigger response, naming it', () => {
    const inStep = quote({ path: 'quotes/price', auth: { type: 'session' } }, [
      answer({ 'Set-Cookie': 'a=1' }),
    ])
    expect(validateFunctionEndpoints({ automations: [inStep] })).toContain('Set-Cookie')
    const inResponse = quote({
      path: 'quotes/price',
      auth: { type: 'session' },
      response: { headers: { 'access-control-allow-origin': '*' } },
    })
    expect(validateFunctionEndpoints({ automations: [inResponse] })).toContain(
      'access-control-allow-origin'
    )
  })

  // A name a header line cannot carry is refused beside path, whatever it resembles.
  test('refuses an answer header whose name is not a valid header name, naming it', () => {
    const leadingSpace = quote({ path: 'quotes/price', auth: { type: 'session' } }, [
      answer({ ' Set-Cookie': 'session=stolen' }),
    ])
    expect(validateFunctionEndpoints({ automations: [leadingSpace] })).toContain("' Set-Cookie'")
    const withColon = quote({
      path: 'quotes/price',
      auth: { type: 'session' },
      response: { headers: { 'X-Quote:Ref': 'Q-2026-0412' } },
    })
    expect(validateFunctionEndpoints({ automations: [withColon] })).toContain("'X-Quote:Ref'")
  })

  test('reads a header name as one header line can carry it', () => {
    expect(isValidHeaderName('X-Order-Note')).toBe(true)
    expect(isValidHeaderName("x-a!#$%&'*+.^_`|~1")).toBe(true)
    expect(isValidHeaderName(' Set-Cookie')).toBe(false)
    expect(isValidHeaderName('X-Quote:Ref')).toBe(false)
    expect(isValidHeaderName('X-Note-€')).toBe(false)
    expect(isValidHeaderName('')).toBe(false)
  })

  test('leaves the answer headers of a webhook without a path alone', () => {
    const plain = quote({ auth: { type: 'bearer' } }, [answer({ 'Set-Cookie': 'a=1' })])
    expect(validateFunctionEndpoints({ automations: [plain] })).toBe(true)
  })

  test('refuses two automations declaring one path, naming the path', () => {
    const verdict = validateFunctionEndpoints({
      automations: [sessionQuote, { ...sessionQuote, name: 'quote-price-v2' }],
    })
    expect(verdict).toContain("'quotes/price'")
    expect(verdict).toContain("'quote-price-v2'")
  })

  test('refuses a page at /fn or under it beside a function endpoint, a localised path included', () => {
    expect(
      validateFunctionEndpoints({ automations: [sessionQuote], pages: [{ path: '/fn' }] })
    ).toContain("'/fn'")
    expect(
      validateFunctionEndpoints({
        automations: [sessionQuote],
        pages: [{ path: { en: '/about', fr: '/fn/a-propos' } }],
      })
    ).toContain("'/fn/a-propos'")
    expect(validateFunctionEndpoints({ automations: [], pages: [{ path: '/fn/tools' }] })).toBe(
      true
    )
  })
})

describe('isEngineOwnedHeader', () => {
  test('owns the security headers and every Access-Control header, whatever the case', () => {
    ;[
      'Set-Cookie',
      'access-control-allow-origin',
      'Access-Control-Expose-Headers',
      'Strict-Transport-Security',
      'Content-Security-Policy',
      'X-Frame-Options',
      'X-Content-Type-Options',
      'Cross-Origin-Resource-Policy',
      'cross-origin-opener-policy',
      'Cross-Origin-Embedder-Policy',
    ].forEach((name) => expect(isEngineOwnedHeader(name)).toBe(true))
    ;['Cache-Control', 'Content-Type', 'X-Request-Id'].forEach((name) =>
      expect(isEngineOwnedHeader(name)).toBe(false)
    )
  })
})

describe('function endpoint lookups', () => {
  test('declaresFunctionEndpoint is true only with a path', () => {
    expect(declaresFunctionEndpoint({ automations: [sessionQuote] })).toBe(true)
    expect(declaresFunctionEndpoint({ automations: [quote({ auth: { type: 'bearer' } })] })).toBe(
      false
    )
  })

  test('functionEndpointOrigins keys each endpoint by its request path', () => {
    const origins = functionEndpointOrigins({
      automations: [
        quote({
          path: 'quotes/price',
          auth: { type: 'public' },
          cors: { origins: ['https://shop.example.com'] },
        }),
        { ...quote({ auth: { type: 'bearer' } }), name: 'plain' },
      ],
    })
    expect([...origins.entries()]).toEqual([['/fn/quotes/price', ['https://shop.example.com']]])
  })
})
