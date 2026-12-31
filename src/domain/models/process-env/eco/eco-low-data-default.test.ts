/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  parseEcoLowDataDefault,
  resolveEffectiveLowDataDefault,
  resolveLowDataMode,
  DEFAULT_ECO_LOW_DATA_DEFAULT,
} from './eco-low-data-default'

describe('parseEcoLowDataDefault', () => {
  test('defaults to off when unset (opt-in feature)', () => {
    expect(parseEcoLowDataDefault({})).toBe('off')
    expect(DEFAULT_ECO_LOW_DATA_DEFAULT).toBe('off')
  })

  test('parses on / off / respect-client', () => {
    expect(parseEcoLowDataDefault({ ECO_LOW_DATA_DEFAULT: 'on' })).toBe('on')
    expect(parseEcoLowDataDefault({ ECO_LOW_DATA_DEFAULT: 'off' })).toBe('off')
    expect(parseEcoLowDataDefault({ ECO_LOW_DATA_DEFAULT: 'respect-client' })).toBe(
      'respect-client'
    )
  })

  test('an unset or empty value keeps the default (off)', () => {
    expect(parseEcoLowDataDefault({})).toBe('off')
    expect(parseEcoLowDataDefault({ ECO_LOW_DATA_DEFAULT: '' })).toBe('off')
  })

  // `respect-client` is easy to mistype, and a misspelling must not resolve to
  // `off` — the one posture that IGNORES the client signals the operator is
  // explicitly asking the platform to honour.
  test('throws on a set-but-unrecognised value instead of falling back to off', () => {
    expect(() => parseEcoLowDataDefault({ ECO_LOW_DATA_DEFAULT: 'garbage' })).toThrow(
      /Invalid ECO_LOW_DATA_DEFAULT: expected "on", "off" or "respect-client", got "garbage"/
    )
    for (const misspelling of ['respect_client', 'respectClient', 'respect client']) {
      expect(() => parseEcoLowDataDefault({ ECO_LOW_DATA_DEFAULT: misspelling })).toThrow(
        /ECO_LOW_DATA_DEFAULT/
      )
    }
  })
})

describe('resolveEffectiveLowDataDefault', () => {
  test('rung 1 — a recognised explicit value wins over the master posture', () => {
    expect(
      resolveEffectiveLowDataDefault({ ECO_MODE: 'strict', ECO_LOW_DATA_DEFAULT: 'off' })
    ).toEqual({ effective: 'off', source: 'explicit' })
    expect(
      resolveEffectiveLowDataDefault({ ECO_MODE: 'lenient', ECO_LOW_DATA_DEFAULT: 'on' })
    ).toEqual({ effective: 'on', source: 'explicit' })
    // Explicit still wins when the two agree on the outcome — the SOURCE is
    // what distinguishes them, and the dashboard reports it verbatim.
    expect(
      resolveEffectiveLowDataDefault({ ECO_MODE: 'strict', ECO_LOW_DATA_DEFAULT: 'on' })
    ).toEqual({ effective: 'on', source: 'explicit' })
    expect(resolveEffectiveLowDataDefault({ ECO_LOW_DATA_DEFAULT: 'respect-client' })).toEqual({
      effective: 'respect-client',
      source: 'explicit',
    })
  })

  test('rung 2 — ECO_MODE=strict decides when no explicit value is set', () => {
    expect(resolveEffectiveLowDataDefault({ ECO_MODE: 'strict' })).toEqual({
      effective: 'on',
      source: 'eco-mode',
    })
    expect(resolveEffectiveLowDataDefault({ ECO_MODE: 'STRICT ' })).toEqual({
      effective: 'on',
      source: 'eco-mode',
    })
  })

  test('rung 3 — nothing decides it, the conservative default stands', () => {
    expect(resolveEffectiveLowDataDefault({})).toEqual({
      effective: DEFAULT_ECO_LOW_DATA_DEFAULT,
      source: 'default',
    })
    expect(resolveEffectiveLowDataDefault({ ECO_MODE: 'balanced' })).toEqual({
      effective: 'off',
      source: 'default',
    })
    expect(resolveEffectiveLowDataDefault({ ECO_MODE: 'lenient' })).toEqual({
      effective: 'off',
      source: 'default',
    })
  })

  // The edge most likely to regress: a typo is NOT an operator choice, so it
  // must not claim rung 1. Reading `aggressive` as an explicit `off` would
  // silently strand `ECO_MODE=strict` — the exact failure mode this resolver
  // exists to close.
  test('an unrecognised explicit value is not a choice — it falls through', () => {
    expect(
      resolveEffectiveLowDataDefault({ ECO_MODE: 'strict', ECO_LOW_DATA_DEFAULT: 'aggressive' })
    ).toEqual({ effective: 'on', source: 'eco-mode' })
    expect(
      resolveEffectiveLowDataDefault({ ECO_MODE: 'balanced', ECO_LOW_DATA_DEFAULT: 'aggressive' })
    ).toEqual({ effective: 'off', source: 'default' })
    // An empty string is likewise not a choice.
    expect(
      resolveEffectiveLowDataDefault({ ECO_MODE: 'strict', ECO_LOW_DATA_DEFAULT: '' })
    ).toEqual({ effective: 'on', source: 'eco-mode' })
  })
})

describe('resolveLowDataMode', () => {
  const noSignals = { saveData: undefined, clientHint: undefined, cookie: undefined } as const

  test('off env always returns false (when cookie absent)', () => {
    expect(resolveLowDataMode('off', noSignals)).toBe(false)
    expect(
      resolveLowDataMode('off', { saveData: 'on', clientHint: 'reduce', cookie: undefined })
    ).toBe(false)
  })

  test('on env returns true (when cookie absent)', () => {
    expect(resolveLowDataMode('on', noSignals)).toBe(true)
  })

  test('respect-client honors Save-Data or Sec-CH-Prefers-Reduced-Data', () => {
    expect(
      resolveLowDataMode('respect-client', {
        saveData: 'on',
        clientHint: undefined,
        cookie: undefined,
      })
    ).toBe(true)
    expect(
      resolveLowDataMode('respect-client', {
        saveData: undefined,
        clientHint: 'reduce',
        cookie: undefined,
      })
    ).toBe(true)
    expect(resolveLowDataMode('respect-client', noSignals)).toBe(false)
  })

  test('cookie override always wins (off cookie even with on env)', () => {
    expect(
      resolveLowDataMode('on', { saveData: undefined, clientHint: undefined, cookie: 'off' })
    ).toBe(false)
    expect(
      resolveLowDataMode('off', { saveData: undefined, clientHint: undefined, cookie: 'on' })
    ).toBe(true)
  })
})
