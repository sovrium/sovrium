/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { resolveEcoLevers } from './eco-levers'

/** The complete lever set, sorted — the claim the E2E spec also pins. */
const ALL_LEVERS = [
  'ECO_AI_PROVIDER_PRECEDENCE',
  'ECO_DESIGN_LAYER',
  'ECO_FORM_ANALYTICS',
  'ECO_INDEX_HEADER',
  'ECO_LOW_DATA_DEFAULT',
  'ECO_MODE',
  'ECO_PAGE_CACHE',
  'ECO_PAGE_CACHE_MAX_MB',
]

describe('resolveEcoLevers', () => {
  it('lists all eight levers, including the two with no parser in env/eco/', () => {
    const names = resolveEcoLevers({})
      .map((entry) => entry.name)
      .toSorted()
    expect(names).toEqual(ALL_LEVERS)
    expect(names).toHaveLength(8)
  })

  it('reports the platform default with `default` provenance when nothing is set', () => {
    const byName = new Map(resolveEcoLevers({}).map((entry) => [entry.name, entry]))
    expect(byName.get('ECO_MODE')).toEqual({
      name: 'ECO_MODE',
      effective: 'balanced',
      source: 'default',
    })
    expect(byName.get('ECO_PAGE_CACHE_MAX_MB')).toEqual({
      name: 'ECO_PAGE_CACHE_MAX_MB',
      effective: 64,
      source: 'default',
    })
    // The row invisible to BOTH cheap implementations: no parser directory
    // entry of its own, and no value set here either.
    expect(byName.get('ECO_FORM_ANALYTICS')).toEqual({
      name: 'ECO_FORM_ANALYTICS',
      effective: 'on',
      source: 'default',
    })
  })

  it('marks a recognised operator value `explicit`, including one equal to the default', () => {
    const byName = new Map(
      resolveEcoLevers({
        ECO_PAGE_CACHE: 'off',
        ECO_AI_PROVIDER_PRECEDENCE: 'cloud-first',
        // Equal to the platform default — the operator still CHOSE it, so
        // provenance must not be inferred from "differs from default".
        ECO_INDEX_HEADER: 'on',
      }).map((entry) => [entry.name, entry])
    )
    expect(byName.get('ECO_PAGE_CACHE')).toMatchObject({ effective: 'off', source: 'explicit' })
    expect(byName.get('ECO_AI_PROVIDER_PRECEDENCE')).toMatchObject({
      effective: 'cloud-first',
      source: 'explicit',
    })
    expect(byName.get('ECO_INDEX_HEADER')).toMatchObject({ effective: 'on', source: 'explicit' })
  })

  it('refuses an UNRECOGNISED value rather than reporting it as `default`', () => {
    // Reporting `ECO_MODE=aggressive` as `{ balanced, default }` would be
    // indistinguishable from never setting the variable — an operator who had
    // plainly expressed an intent would read a table confirming the opposite.
    // The parsers throw (the refuse-unknown-environment-values rule), and
    // `infrastructure/server/validate-eco-env.ts` runs every one of them at
    // boot, so a value this bad cannot reach a request. Swallowing it here would
    // reintroduce the silent fallback that rule exists to prevent.
    expect(() => resolveEcoLevers({ ECO_MODE: 'aggressive' })).toThrow(/ECO_MODE/)
    expect(() => resolveEcoLevers({ ECO_PAGE_CACHE_MAX_MB: 'lots' })).toThrow(
      /ECO_PAGE_CACHE_MAX_MB/
    )
  })

  it('carries the `eco-mode` provenance for the one lever ECO_MODE can decide', () => {
    const byName = new Map(resolveEcoLevers({ ECO_MODE: 'strict' }).map((e) => [e.name, e]))
    expect(byName.get('ECO_LOW_DATA_DEFAULT')).toEqual({
      name: 'ECO_LOW_DATA_DEFAULT',
      effective: 'on',
      source: 'eco-mode',
    })
    // An explicit value outranks the master posture even when they agree.
    const explicit = new Map(
      resolveEcoLevers({ ECO_MODE: 'strict', ECO_LOW_DATA_DEFAULT: 'on' }).map((e) => [e.name, e])
    )
    expect(explicit.get('ECO_LOW_DATA_DEFAULT')).toMatchObject({
      effective: 'on',
      source: 'explicit',
    })
  })

  it('populates every row — no lever reports an empty effective value', () => {
    const incomplete = resolveEcoLevers({ ECO_MODE: 'lenient' }).filter(
      (entry) =>
        entry.effective === undefined ||
        entry.effective === '' ||
        !['explicit', 'eco-mode', 'default'].includes(entry.source)
    )
    expect(incomplete).toEqual([])
  })

  it('tolerates surrounding whitespace and case exactly as each parser does', () => {
    const byName = new Map(
      resolveEcoLevers({ ECO_MODE: '  STRICT  ', ECO_PAGE_CACHE_MAX_MB: ' 128 ' }).map((e) => [
        e.name,
        e,
      ])
    )
    expect(byName.get('ECO_MODE')).toMatchObject({ effective: 'strict', source: 'explicit' })
    expect(byName.get('ECO_PAGE_CACHE_MAX_MB')).toMatchObject({
      effective: 128,
      source: 'explicit',
    })
  })
})
