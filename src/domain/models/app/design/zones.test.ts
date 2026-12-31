/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DesignZonesSchema, ZoneVoiceOverrideSchema } from './zones'

const decodeZones = Schema.decodeUnknownSync(DesignZonesSchema)
const decodeOverride = Schema.decodeUnknownSync(ZoneVoiceOverrideSchema)

describe('DesignZonesSchema', () => {
  test('round-trips a two-zone map with a voice override', () => {
    const zones = [
      { pattern: '/admin/*', zone: 'product' },
      {
        pattern: 'everything else',
        zone: 'marketing',
        voice: {
          pronoun: 'vous',
          prefer: ['Lead with the outcome, not the mechanism.'],
          avoid: ['No jargon above the fold.'],
          tone: { error: 'State the constraint, then offer a way forward.' },
        },
      },
    ]

    expect(decodeZones(zones)).toEqual(zones)
  })

  test('accepts a zone that declares only a pattern and a name', () => {
    // The minimum useful entry: an app that has named its surfaces and has no
    // voice departure to declare.
    const zones = [{ pattern: '/docs/*', zone: 'documentation' }]

    expect(decodeZones(zones)).toEqual(zones)
  })

  test('accepts an empty zone map', () => {
    // Distinct from an ABSENT one, and both are legal here. Making the empty
    // array a decode error would push the "this app has no zones" case into a
    // shape the schema cannot express, and the coverage question — should this
    // app have declared zones? — belongs to the gate, which knows the routes.
    expect(decodeZones([])).toEqual([])
  })

  test('refuses an empty pattern rather than accepting a rule that matches nothing', () => {
    expect(() => decodeZones([{ pattern: '', zone: 'marketing' }])).toThrow(
      /A zone pattern must not be empty/
    )
  })

  test('refuses an empty zone name', () => {
    expect(() => decodeZones([{ pattern: '/docs/*', zone: '' }])).toThrow(
      /A zone name must not be empty/
    )
  })

  test('refuses an entry missing its zone name, rather than defaulting it', () => {
    expect(() => decodeZones([{ pattern: '/docs/*' }])).toThrow()
  })
})

describe('ZoneVoiceOverrideSchema', () => {
  test('accepts an override that names a single field', () => {
    // The per-FIELD semantics in one assertion: a zone whose only departure is
    // its pronoun declares one key, and the app's `prefer`/`avoid`/`tone`
    // continue to apply. Whole-object replacement would make this entry mean
    // "this zone has no refusals", which is where the destructive guidance
    // lives.
    const override = { pronoun: 'vous' }

    expect(decodeOverride(override)).toEqual(override)
  })

  test('does not accept `personality` — that is app identity, not zone register', () => {
    // Not merely undeclared: asserted, because the whole override surface is
    // four fields by decision, and `personality` is the one somebody will reach
    // for. A zone that is a different personality is a different app.
    expect(() =>
      Schema.decodeUnknownSync(ZoneVoiceOverrideSchema, { onExcessProperty: 'error' })({
        personality: ['playful'],
      })
    ).toThrow()
  })

  test('refuses an empty `avoid` line rather than exporting a blank refusal', () => {
    expect(() => decodeOverride({ avoid: [''] })).toThrow(/A zone `avoid` line must not be empty/)
  })
})
