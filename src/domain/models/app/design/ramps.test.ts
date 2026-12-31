/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DesignRampsSchema, RAMP_STEPS } from './ramps'

const decode = (input: unknown): unknown =>
  Schema.decodeUnknownSync(DesignRampsSchema)(input, { onExcessProperty: 'error' })

describe('DesignRampsSchema', () => {
  test('round-trips a full ramp with EVERY key surviving the decode', () => {
    // The assertion that matters is not "it decoded" but "nothing was lost". A
    // decode could succeed while emptying the block, so a round-trip is
    // asserted key by key.
    const ramps = {
      neutral: Object.fromEntries(
        RAMP_STEPS.map((step, i) => [step, `oklch(0.${900 - i * 70} 0 0)`])
      ),
    }

    const decoded = decode(ramps) as Record<string, Record<string, string>>

    expect(Object.keys(decoded['neutral'] ?? {})).toEqual([...RAMP_STEPS])
    expect(decoded).toEqual(ramps)
  })

  test('accepts a ramp declaring only a SUBSET of the steps', () => {
    // The default palette's `error` ramp declares seven of the eleven. A schema
    // requiring the full ladder would refuse the palette it exists to hold.
    const ramps = { error: { '50': 'oklch(0.975 0.015 25)', '500': 'oklch(0.605 0.205 25)' } }

    expect(decode(ramps)).toEqual(ramps)
  })

  test('accepts a step that REFERENCES another ramp, which is how the default aliases', () => {
    // Every semantic ramp but `error` is an alias of the neutral ladder in the
    // shipped default. The `var()` chain is derived from this, never authored.
    const ramps = {
      neutral: { '50': 'oklch(0.985 0 0)', '500': 'oklch(0.56 0 0)' },
      info: { '50': 'neutral-50', '500': 'neutral-500' },
    }

    expect(decode(ramps)).toEqual(ramps)
  })

  test('NAMES a step outside the closed ladder rather than dropping it', () => {
    expect(() => decode({ neutral: { '250': 'oklch(0.9 0 0)' } })).toThrow(/250/)
  })

  test('NAMES a malformed ramp name rather than dropping it', () => {
    // The key is a plain string precisely so this survives to be reported: a
    // key schema would make Effect v4 delete the entry with no error.
    expect(() => decode({ Neutral: { '50': 'oklch(0.985 0 0)' } })).toThrow(/Neutral/)
  })

  test('refuses a ramp name that already ends in a step, which no reference could address', () => {
    expect(() => decode({ 'neutral-500': { '50': 'oklch(0.985 0 0)' } })).toThrow(/neutral-500/)
  })

  test('refuses a `var()` value — a reference the schema cannot resolve', () => {
    expect(() => decode({ neutral: { '50': 'var(--sv-neutral-50)' } })).toThrow()
  })
})
