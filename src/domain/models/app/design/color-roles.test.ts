/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ColorRolesSchema } from './color-roles'

const decode = Schema.decodeUnknownSync(ColorRolesSchema)

describe('ColorRolesSchema', () => {
  test('round-trips usage and pairing for several tokens', () => {
    const roles = {
      primary: { usage: 'Primary CTA fill only. Never body text.', pairsWith: 'primary-fg' },
      error: { usage: 'The only hue in the system. Reserved for failure states.' },
    }

    expect(decode(roles)).toEqual(roles)
  })

  test('accepts usage without pairsWith — most accents have no fixed companion', () => {
    const roles = { signature: { usage: 'One accent per viewport, in the eyebrow.' } }

    expect(decode(roles)).toEqual(roles)
  })

  test('accepts an empty role object — a token named but not yet documented', () => {
    expect(decode({ primary: {} })).toEqual({ primary: {} })
  })

  test('accepts kebab-case and numbered-scale token names', () => {
    const roles = { 'primary-hover': { usage: 'Hover fill.' }, 'gray-500': { usage: 'Borders.' } }

    expect(decode(roles)).toEqual(roles)
  })

  test('REFUSES a malformed key by name rather than silently dropping it', () => {
    // The key schema is deliberately open. Effect v4's `Schema.Record` DELETES
    // an entry whose key fails the key schema — no error, under any option —
    // so a `ColorNameSchema`-keyed record would swallow `Primary` and report
    // the config valid. The shape is checked on the whole record instead, where
    // the refused key survives to be named, with the palette's own message.
    expect(() => decode({ Primary: { usage: 'CTA fill.' } })).toThrow(
      /`design.colorRoles` declares 'Primary', which is not a usable key/
    )
    expect(() => decode({ 'ink;} p{color:#ff0000': { value: '#123d82' } })).toThrow(/kebab-case/)
  })

  test('rejects an empty usage line', () => {
    expect(() => decode({ primary: { usage: '' } })).toThrow()
  })

  test('accepts a pairsWith naming a PLATFORM role token the app never redeclared', () => {
    // `pairsWith` is deliberately open: the companion of an app accent is very
    // often a platform role token (`foreground`, `background`) that appears in
    // no author palette, so constraining it to the declared colours would
    // refuse correct configs.
    expect(decode({ signature: { pairsWith: 'foreground' } })).toEqual({
      signature: { pairsWith: 'foreground' },
    })
  })

  test('rejects an empty pairsWith', () => {
    expect(() => decode({ primary: { pairsWith: '' } })).toThrow()
  })
})
