/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  VARIANT_MECHANISM_ENFORCING,
  evaluateMechanism,
  findSites,
  runVariantMechanism,
} from './check-variant-mechanism'

describe('Variant Mechanism', () => {
  test('enforcing since P10, and the live population is zero', () => {
    expect(VARIANT_MECHANISM_ENFORCING).toBe(true)
    const outcome = runVariantMechanism()
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toBe(
      'Variant mechanism (enforcing): 0 hand variant map(s), 0 variant switch(es) in recipes.'
    )
  })

  test('maps and variant switches are found; other records and switches are not', () => {
    const text = [
      'const A: Record<BadgeVariant, string> = {}',
      'const B: Record<AvatarSize, string> = {}',
      'const C: Record<string, string> = {}',
      'switch (props.variant) {}',
      'switch (kind) {}',
    ].join('\n')
    expect(findSites('r.ts', text)).toEqual([
      { where: 'r.ts:1', kind: 'map' },
      { where: 'r.ts:2', kind: 'map' },
      { where: 'r.ts:4', kind: 'switch' },
    ])
  })

  test('enforcing fails on any site; report-only never does', () => {
    const sites = [{ where: 'r.ts:1', kind: 'map' as const }]
    expect(evaluateMechanism(sites, false).ok).toBe(true)
    expect(evaluateMechanism(sites, true).ok).toBe(false)
    expect(evaluateMechanism([], true).ok).toBe(true)
  })
})
