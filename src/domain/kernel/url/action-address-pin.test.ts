/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CONFIG_OWNED_ABSOLUTE,
  REFUSED_ACTION_URL,
  goesWhereWritten,
  staysOnThisSite,
} from './action-address-pin'

describe('goesWhereWritten', () => {
  test.each([
    '/api/tables/docs/records/5',
    '/api/tables/docs/records/$record.id',
    '?format=csv',
    'export.csv',
    '$app.origin/api/hooks/sync',
    'https://hooks.example.com/x?id=$record.id',
    'https://hooks.example.com',
    'http://localhost:4100/mock/$record.id',
  ])('a request may be sent to %p', (address) => {
    expect(goesWhereWritten(address)).toBe(true)
  })

  test.each([
    'https://$record.host/x',
    'https://api.$record.env.example.com/x',
    '//$record.host/x',
    '//hooks.example.com/x',
    '/\\hooks.example.com/x',
    '\\\\hooks.example.com/x',
    ' //hooks.example.com/x',
    '/\t/hooks.example.com/x',
    'https:hooks.example.com',
    'javascript:void(0)',
    'data:text/plain,x',
    REFUSED_ACTION_URL,
  ])('no request is sent to %p', (address) => {
    expect(goesWhereWritten(address)).toBe(false)
  })
})

describe('staysOnThisSite', () => {
  test('holds for a path, a query and a page-relative address', () => {
    expect(['/a/b', '?x=1', '#top', 'projects/1', ''].every(staysOnThisSite)).toBe(true)
  })

  test('fails for any scheme and any authority, however it is spelled', () => {
    expect(
      [
        'https://elsewhere.example',
        'javascript:void(0)',
        'java\tscript:void(0)',
        ' vbscript:x',
        '\u0001javascript:void(0)',
        'java\u0000script:void(0)',
        '\u001f//elsewhere.example',
        '/\u0009/elsewhere.example',
        'data:text/html,x',
        '//elsewhere.example',
        '/\\elsewhere.example',
      ].some(staysOnThisSite)
    ).toBe(false)
  })
})

describe('CONFIG_OWNED_ABSOLUTE', () => {
  test('holds only when the config writes the scheme and the whole host', () => {
    expect(CONFIG_OWNED_ABSOLUTE.test('https://hooks.example.com/x/$record.id')).toBe(true)
    expect(CONFIG_OWNED_ABSOLUTE.test('https://hooks.example.com$record.tail')).toBe(false)
    expect(CONFIG_OWNED_ABSOLUTE.test('$record.website')).toBe(false)
  })
})

describe('REFUSED_ACTION_URL', () => {
  test('is an address no request can be sent to', () => {
    const parsed = new URL(REFUSED_ACTION_URL, 'https://app.example/page')
    expect(parsed.protocol).toBe('refused:')
    expect(parsed.origin).toBe('null')
  })
})
