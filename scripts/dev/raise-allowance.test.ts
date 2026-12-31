/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { exactAllowances, formatAllowance, type TreeReading } from './raise-allowance'

const reading = (
  mount: Record<string, number[]>,
  lazy: Record<string, number[]> = {}
): TreeReading => ({ mount, 'lazy-chunk': lazy })

const ceilings = (mount: Record<string, number[]>, lazy: Record<string, number[]> = {}) => ({
  mount,
  'lazy-chunk': lazy,
})

describe('exactAllowances', () => {
  test('takes the previous headroom from the BASE size and the BASE ceiling', () => {
    // The base is an integration branch that re-set the row (30,030, size 29,774): the floor
    // the gate prints (30,356) and an estimate off main's older figures both differ from it.
    const [allowance] = exactAllowances(
      reading({}, { 'spa-nav-engine': [30_100] }),
      ceilings({}, { 'spa-nav-engine': [30_030] }),
      reading({}, { 'spa-nav-engine': [29_000] }),
      ceilings({}, { 'spa-nav-engine': [30_030] })
    )
    // 30,100 + max(30,030 - 29,000, 256), rounded up to 10 B.
    expect(allowance?.allowed).toBe(31_130)
    expect(allowance?.before).toEqual({ measured: 29_000, ceiling: 30_030 })
  })

  test('a mount-cost row rounds to the byte, and a headroom under 256 B gives the floor', () => {
    const [allowance] = exactAllowances(
      reading({ 'apply-write': [35_500] }),
      ceilings({ 'apply-write': [35_359] }),
      reading({ 'apply-write': [35_300] }),
      ceilings({ 'apply-write': [35_359] })
    )
    expect(allowance?.allowed).toBe(35_756)
  })

  test('reads the base ceiling, not the current one, when the branch moved it', () => {
    const [allowance] = exactAllowances(
      reading({ 'kpi-island': [53_000] }),
      ceilings({ 'kpi-island': [52_800] }),
      reading({ 'kpi-island': [52_000] }),
      ceilings({ 'kpi-island': [53_200] })
    )
    expect(allowance?.allowed).toBe(54_200)
  })

  test('pairs a group largest to largest, and names a chunk the base lacks as a first row', () => {
    const allowances = exactAllowances(
      reading({}, { client: [1500, 2600], fresh: [400] }),
      ceilings({}, { client: [1360, 2530], fresh: [300] }),
      reading({}, { client: [1101, 2266] }),
      ceilings({}, { client: [1360, 2530] })
    )
    expect(allowances.map((a) => [a.key, a.measured, a.allowed])).toEqual([
      ['client', 2600, 2870],
      ['client', 1500, 1760],
      ['fresh', 400, undefined],
    ])
    expect(formatAllowance(allowances[2]!)).toContain('NEW at the base')
  })

  test('is silent on a row within its ceiling, unless --all and it grew', () => {
    const now = reading({ 'kpi-island': [52_900] })
    const row = ceilings({ 'kpi-island': [53_000] })
    const base = reading({ 'kpi-island': [52_700] })
    expect(exactAllowances(now, row, base, row)).toEqual([])
    expect(exactAllowances(now, row, base, row, true).map((a) => a.allowed)).toEqual([53_200])
  })

  test('prints the figure to write first, with the arithmetic behind it', () => {
    const [allowance] = exactAllowances(
      reading({}, { 'spa-nav-engine': [30_100] }),
      ceilings({}, { 'spa-nav-engine': [30_030] }),
      reading({}, { 'spa-nav-engine': [29_000] }),
      ceilings({}, { 'spa-nav-engine': [30_030] })
    )
    expect(formatAllowance(allowance!)).toBe(
      'lazy chunk `spa-nav-engine`: write 31130 B — measured 30100 B against 30030 B; at the base ' +
        '29000 B against 30030 B, so the previous headroom is 1030 B and the raise is ' +
        '30100 + max(1030, 256), rounded up to 10 B'
    )
  })
})
