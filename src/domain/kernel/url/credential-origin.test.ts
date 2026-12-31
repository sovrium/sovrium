/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { hasConfigFixedHost, httpOriginOf, isSameHttpOrigin } from './credential-origin'

describe('httpOriginOf', () => {
  test('reads the origin of an http(s) URL', () => {
    expect(httpOriginOf('https://api.example.com/v2/items?a=1')).toBe('https://api.example.com')
    expect(httpOriginOf('http://127.0.0.1:4100/x')).toBe('http://127.0.0.1:4100')
  })
  test('is undefined for anything else', () => {
    expect(httpOriginOf('not a url')).toBeUndefined()
    expect(httpOriginOf('ftp://files.example.com/a')).toBeUndefined()
    expect(httpOriginOf('data:text/plain,hi')).toBeUndefined()
  })
})

describe('isSameHttpOrigin', () => {
  test.each([
    ['https://api.example.com/v2/items', 'https://api.example.com/v2'],
    ['https://API.example.com/x', 'https://api.example.com'],
    ['https://api.example.com:443/x', 'https://api.example.com'],
  ])('%s goes to the origin of %s', (request, base) => {
    expect(isSameHttpOrigin(request, base)).toBe(true)
  })
  test.each([
    ['https://attacker.example/stolen', 'https://api.example.com'],
    ['http://api.example.com/x', 'https://api.example.com'],
    ['https://api.example.com:8443/x', 'https://api.example.com'],
    ['https://api.example.com.attacker.example/x', 'https://api.example.com'],
    ['https://api.example.com@attacker.example/x', 'https://api.example.com'],
    ['not a url', 'https://api.example.com'],
    ['https://api.example.com/x', ''],
  ])('%s does not go to the origin of %s', (request, base) => {
    expect(isSameHttpOrigin(request, base)).toBe(false)
  })
})

describe('hasConfigFixedHost', () => {
  test.each([
    'https://api.example.com/items',
    'https://api.example.com/items/{{trigger.body.id}}',
    'https://api.example.com/search?q={{trigger.query.q}}',
    'https://api.example.com#{{x}}',
    '$env.API_URL/items/{{trigger.body.id}}',
    '{{ $env.API_URL }}/items',
    'https://{{$env.API_HOST}}/items',
    '$env.API_URL',
    '$env.API_URL{{todo.path}}',
  ])('%s fixes its site in the configuration', (url) => {
    expect(hasConfigFixedHost(url)).toBe(true)
  })
  test.each([
    '{{trigger.query.u}}',
    '{{ trigger.body.callback }}',
    'https://{{trigger.body.tenant}}.example.com/items',
    'https://api.example.com{{trigger.body.suffix}}',
    'https://api.example.com:{{trigger.body.port}}/items',
    'https://{{trigger.body.user}}@api.example.com/items',
    '{{trigger.body.scheme}}://api.example.com/items',
    '/relative/{{x}}',
  ])('%s lets run data choose its site', (url) => {
    expect(hasConfigFixedHost(url)).toBe(false)
  })
})
