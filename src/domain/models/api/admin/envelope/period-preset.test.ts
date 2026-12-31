/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the shared period preset.
 *
 * Validates the two contracts the rest of the admin overview surface depends
 * on: (1) the schema's default-fill behavior so handlers never see `undefined`,
 * and (2) the preset → bucket interval mapping locked by ADR-012 D5.
 */

import { describe, expect, it } from 'bun:test'
import { Schema } from 'effect'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { periodPresetSchema, resolvePeriodWindow } from './period-preset'

describe('periodPresetSchema', () => {
  it('defaults missing input to "24h"', () => {
    // Operators landing on a dashboard tile expect today's snapshot without
    // having to pick a value. The default is enforced at the schema layer so the
    // handler never has to fall back manually.
    const parsed = decodeOrThrow(Schema.Struct({ period: periodPresetSchema }))({}).period
    expect(parsed).toBe('24h')
  })

  it('accepts the three locked preset values', () => {
    expect(decodeOrThrow(periodPresetSchema)('24h')).toBe('24h')
    expect(decodeOrThrow(periodPresetSchema)('7d')).toBe('7d')
    expect(decodeOrThrow(periodPresetSchema)('30d')).toBe('30d')
  })

  it('rejects unknown preset values', () => {
    expect(() => decodeOrThrow(periodPresetSchema)('1y')).toThrow()
    expect(() => decodeOrThrow(periodPresetSchema)('quarter')).toThrow()
    expect(() => decodeOrThrow(periodPresetSchema)('')).toThrow()
  })
})

describe('resolvePeriodWindow', () => {
  // Frozen reference instant for deterministic assertions.
  const NOW = new Date('2026-05-09T12:00:00.000Z')

  it('maps "24h" to a 1h-bucket window ending at now', () => {
    const window = resolvePeriodWindow('24h', NOW)

    // ADR-012 D5: 24h → 1h buckets (24 points).
    expect(window.interval).toBe('1h')
    expect(window.to).toBe('2026-05-09T12:00:00.000Z')
    expect(window.from).toBe('2026-05-08T12:00:00.000Z')
  })

  it('maps "7d" to a 1d-bucket window spanning the last seven days', () => {
    const window = resolvePeriodWindow('7d', NOW)

    expect(window.interval).toBe('1d')
    expect(window.to).toBe('2026-05-09T12:00:00.000Z')
    expect(window.from).toBe('2026-05-02T12:00:00.000Z')
  })

  it('maps "30d" to a 1d-bucket window spanning the last thirty days', () => {
    const window = resolvePeriodWindow('30d', NOW)

    expect(window.interval).toBe('1d')
    expect(window.to).toBe('2026-05-09T12:00:00.000Z')
    expect(window.from).toBe('2026-04-09T12:00:00.000Z')
  })

  it('treats "default" as "24h"', () => {
    // Internal call sites that bypass schema decoding can pass `'default'` to
    // request the canonical default. This guards against regressions where a
    // future caller forgets to parse first and ends up with `undefined`.
    const explicit = resolvePeriodWindow('24h', NOW)
    const fallback = resolvePeriodWindow('default', NOW)

    expect(fallback).toEqual(explicit)
  })

  it('produces ISO 8601 UTC strings for from and to', () => {
    const window = resolvePeriodWindow('24h', NOW)

    // The response schemas downstream validate ISO 8601 — assert the
    // shape here at the source so a regression surfaces in unit tests, not in
    // an E2E spec where the failure is harder to diagnose.
    expect(window.from).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect(window.to).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  })

  it('ends the window at the instant the caller supplies', () => {
    const now = new Date('2026-03-01T12:00:00.000Z')
    expect(resolvePeriodWindow('24h', now).to).toBe('2026-03-01T12:00:00.000Z')
  })
})
