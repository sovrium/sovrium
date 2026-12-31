/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { addressPatternOf, maskAddress, maskBrowserAddresses } from './browser-address-mask-service'

describe('addressPatternOf', () => {
  test('matches the value as written, percent-encoded in either case, and form-encoded', () => {
    const pattern = addressPatternOf('a b@c')
    for (const spelling of ['a b@c', 'a%20b%40c', 'a+b%40c', 'a%20b@c', '%61+b%40%63']) {
      expect(spelling.replace(pattern, '*'), spelling).toBe('*')
    }
  })

  test('matches a character outside ASCII by its UTF-8 bytes, and nothing else', () => {
    expect('x%C3%A9y'.replace(addressPatternOf('é'), '*')).toBe('x*y')
    expect('a.b'.replace(addressPatternOf('a+b'), '*')).toBe('a.b')
  })
})

describe('maskAddress', () => {
  test('masks each spelling of each secret', () => {
    const secrets = ['alice.martin@example.test', 'two words']
    expect(maskAddress('https://s/x?q=alice.martin%40example.test&n=two+words', secrets)).toBe(
      'https://s/x?q=***&n=***'
    )
    expect(maskAddress('https://s/alice.martin@example.test/two%20words', secrets)).toBe(
      'https://s/***/***'
    )
  })

  test('masks a longer secret whole when a shorter one is part of it', () => {
    expect(maskAddress('https://s/?k=token-12345', ['token-12345', 'token'])).toBe(
      'https://s/?k=***'
    )
  })

  test('masks a spelling mixing the encodings a path and a query use', () => {
    // A path keeps `@` and `:` as written and encodes a space; a form encodes `@` and writes `+`.
    expect(maskAddress('https://s/u/a@b%20c?f=a%40b+c', ['a@b c'])).toBe('https://s/u/***?f=***')
    expect(maskAddress('https://s/?k=s%2fx%2Bz', ['s/x+z'])).toBe('https://s/?k=***')
  })

  test('leaves an address holding no secret, and ignores an empty one', () => {
    expect(maskAddress('https://s/a', ['', 'other'])).toBe('https://s/a')
  })
})

describe('maskBrowserAddresses', () => {
  test('masks the url and every trace url, and no other value', () => {
    const output = {
      url: 'https://s/search?q=secret%40x',
      extracted: { q: 'secret@x' },
      trace: [{ step: 1, url: 'https://s/search?q=secret@x' }, { step: 2 }, 'odd'],
    }
    expect(maskBrowserAddresses(output, ['secret@x'])).toEqual({
      url: 'https://s/search?q=***',
      extracted: { q: 'secret@x' },
      trace: [{ step: 1, url: 'https://s/search?q=***' }, { step: 2 }, 'odd'],
    })
  })

  test('masks the failure messages and held requests that name an address', () => {
    const output = {
      error: 'host_not_allowed: the page went to https://x/?q=secret%40x',
      held: ['POST https://s/?q=secret%40x'],
      trace: [
        {
          step: 1,
          status: 'failed',
          error: 'went to https://x/?q=secret+x',
          heldBack: ['POST https://s/?q=secret%40x'],
        },
      ],
    }
    expect(maskBrowserAddresses(output, ['secret@x', 'secret x'])).toEqual({
      error: 'host_not_allowed: the page went to https://x/?q=***',
      held: ['POST https://s/?q=***'],
      trace: [
        {
          step: 1,
          status: 'failed',
          error: 'went to https://x/?q=***',
          heldBack: ['POST https://s/?q=***'],
        },
      ],
    })
  })

  test('hands back anything else as it is', () => {
    expect(maskBrowserAddresses(undefined, ['x'])).toBeUndefined()
    const output = { url: 'https://s/x' }
    expect(maskBrowserAddresses(output, [])).toBe(output)
  })
})
