/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { KbdTypeLiteral, kbdFields } from './kbd'

const decode = Schema.decodeUnknownSync(Schema.Struct(kbdFields))

describe('KbdTypeLiteral', () => {
  test('decodes "kbd"', () => {
    // `decodeSync`, not `decodeUnknownSync`: the literal is already assignable
    // to the Encoded type, so the unknown door would discard the compile-time
    // check for nothing.
    expect(Schema.decodeSync(KbdTypeLiteral)('kbd')).toBe('kbd')
  })

  test('refuses the type it is deliberately not', () => {
    // `code` says "this is source"; a keycap says "press this". The two are
    // different claims, and the whole reason this type exists.
    expect(() => Schema.decodeUnknownSync(KbdTypeLiteral)('code')).toThrow()
  })
})

describe('kbdFields: keys', () => {
  test('needs only a single key', () => {
    expect(decode({ keys: ['Esc'] }).keys[0]).toBe('Esc')
  })

  test('decodes a chord as one cap per element', () => {
    const decoded = decode({ keys: ['⌘', 'K'] })
    expect(decoded.keys.length).toBe(2)
    expect(decoded.keys[0]).toBe('⌘')
  })

  test('refuses a missing keys', () => {
    expect(() => decode({ separator: '+' })).toThrow()
  })

  test('refuses an empty keys', () => {
    // A keycap with no key on it is not a smaller keycap — it is a config that
    // forgot the shortcut.
    expect(() => decode({ keys: [] })).toThrow()
  })

  test('refuses an empty string INSIDE keys', () => {
    // The minimum is on the array AND on each member: an array of one blank cap
    // passes the array check and would still draw an empty box.
    expect(() => decode({ keys: [''] })).toThrow()
    expect(() => decode({ keys: ['⌘', ''] })).toThrow()
  })

  test('refuses a non-string key', () => {
    expect(() => decode({ keys: [1] })).toThrow()
  })
})

describe('kbdFields: separator', () => {
  test('carries text printed between the caps', () => {
    expect(decode({ keys: ['Ctrl', 'C'], separator: '+' }).separator).toBe('+')
  })

  test('refuses an empty separator', () => {
    // Omitting it already means "adjacent caps", so an empty string is a second
    // spelling of the default rather than a statement of its own.
    expect(() => decode({ keys: ['Ctrl', 'C'], separator: '' })).toThrow()
  })
})

describe('kbdFields: the full round trip', () => {
  test('carries every key at once', () => {
    const decoded = decode({
      keys: ['Ctrl', 'Shift', 'P'],
      separator: 'then',
      visibility: { roles: ['admin'] },
    })
    expect(decoded.keys.length).toBe(3)
    expect(decoded.keys[2]).toBe('P')
    expect(decoded.separator).toBe('then')
  })
})
