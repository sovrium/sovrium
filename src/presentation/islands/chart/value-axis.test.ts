/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildValueAxis, linearTicks, niceDomain, plotValue } from './value-axis'

describe('niceDomain', () => {
  test('rounds the top out to a whole step', () => {
    expect(niceDomain(0, 7300)).toEqual([0, 8000])
    expect(niceDomain(0, 0.07)).toEqual([0, 0.08])
    expect(niceDomain(0, 233)).toEqual([0, 240])
  })
})

describe('linearTicks', () => {
  test('splits a span into round steps', () => {
    expect(linearTicks(0, 7000, 5)).toEqual([0, 1000, 2000, 3000, 4000, 5000, 6000, 7000])
    expect(linearTicks(0, 1, 5)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1])
  })
})

describe('buildValueAxis', () => {
  test('a linear axis starts at zero and labels round values', () => {
    const axis = buildValueAxis({ maxValue: 48_000, minPositiveValue: 1200, scale: undefined })
    expect(axis).toEqual({
      domain: [0, 50_000],
      ticks: [0, 10_000, 20_000, 30_000, 40_000, 50_000],
      scale: 'linear',
    })
  })

  test('an all-zero series still has a span', () => {
    expect(
      buildValueAxis({ maxValue: 0, minPositiveValue: Infinity, scale: undefined }).domain
    ).toEqual([0, 1])
  })

  test('a whole-number axis never labels a fraction', () => {
    const one = buildValueAxis({
      maxValue: 1,
      minPositiveValue: 1,
      scale: undefined,
      integral: true,
    })
    expect(one).toEqual({ domain: [0, 1], ticks: [0, 1], scale: 'linear' })
    const three = buildValueAxis({
      maxValue: 3,
      minPositiveValue: 1,
      scale: undefined,
      integral: true,
    })
    expect(three.ticks).toEqual([0, 1, 2, 3])
  })

  test('a logarithmic axis starts one decade below the smallest value and labels the decades', () => {
    const axis = buildValueAxis({ maxValue: 5000, minPositiveValue: 40, scale: 'logarithmic' })
    expect(axis).toEqual({ domain: [1, 5000], ticks: [1, 10, 100, 1000], scale: 'log' })
  })

  test('a logarithmic axis with nothing positive falls back to linear', () => {
    expect(
      buildValueAxis({ maxValue: 0, minPositiveValue: Infinity, scale: 'logarithmic' }).scale
    ).toBe('linear')
  })
})

describe('plotValue', () => {
  test('a log axis draws a value it cannot place at its floor', () => {
    const axis = buildValueAxis({ maxValue: 500, minPositiveValue: 20, scale: 'logarithmic' })
    expect(plotValue(axis, 0)).toBe(1)
    expect(plotValue(axis, 300)).toBe(300)
  })

  test('a linear axis draws every value as it is', () => {
    const axis = buildValueAxis({ maxValue: 500, minPositiveValue: 20, scale: 'linear' })
    expect(plotValue(axis, 0)).toBe(0)
  })
})
