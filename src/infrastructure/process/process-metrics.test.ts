/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { readProcessMetrics } from './process-metrics'

describe('readProcessMetrics', () => {
  test('reports finite, non-negative figures for all three signals', () => {
    const metrics = readProcessMetrics()

    expect(Number.isFinite(metrics.cpuSeconds)).toBe(true)
    expect(metrics.cpuSeconds).toBeGreaterThanOrEqual(0)
    expect(Number.isFinite(metrics.uptimeSeconds)).toBe(true)
    expect(metrics.uptimeSeconds).toBeGreaterThanOrEqual(0)
    expect(Number.isInteger(metrics.rssBytes)).toBe(true)
    expect(metrics.rssBytes).toBeGreaterThan(0)
  })

  test('reports CPU in SECONDS, not the microseconds process.cpuUsage returns', () => {
    // The unit conversion is the one thing that can be silently wrong here: a
    // missed divide ships a plausible-looking number three orders of magnitude
    // too large, and nothing downstream would reject it. Anchor the returned
    // value against the raw reading it must have been derived from.
    const raw = process.cpuUsage()
    const metrics = readProcessMetrics()
    const rawSeconds = (raw.user + raw.system) / 1_000_000

    // Read after `raw`, so it can only have grown — but never by a second.
    expect(metrics.cpuSeconds).toBeGreaterThanOrEqual(rawSeconds - 0.001)
    expect(metrics.cpuSeconds).toBeLessThan(rawSeconds + 1)
  })

  test('uptime advances between two reads', async () => {
    const first = readProcessMetrics()
    await new Promise((resolve) => setTimeout(resolve, 15))
    const second = readProcessMetrics()

    expect(second.uptimeSeconds).toBeGreaterThan(first.uptimeSeconds)
  })

  test('rounds the fractional figures to at most 3 decimals', () => {
    const metrics = readProcessMetrics()

    expect(metrics.cpuSeconds).toBe(Number(metrics.cpuSeconds.toFixed(3)))
    expect(metrics.uptimeSeconds).toBe(Number(metrics.uptimeSeconds.toFixed(3)))
  })
})
