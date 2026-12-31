/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computerStatusOutput } from './computer-status-service'

describe('computerStatusOutput', () => {
  test('keeps what the system reported', () => {
    expect(
      computerStatusOutput({
        power: { source: 'battery', batteryPercent: 64 },
        network: { online: true },
      })
    ).toEqual({ power: { source: 'battery', batteryPercent: 64 }, network: { online: true } })
  })

  test('answers unknown and null for what it did not report', () => {
    expect(computerStatusOutput({ network: { online: true } })).toEqual({
      power: { source: 'unknown', batteryPercent: null },
      network: { online: true },
    })
    expect(computerStatusOutput(undefined)).toEqual({
      power: { source: 'unknown', batteryPercent: null },
      network: { online: null },
    })
  })

  test('never passes on a figure it cannot be', () => {
    expect(
      computerStatusOutput({
        power: { source: 'solar', batteryPercent: 140 },
        network: { online: 'yes' },
      })
    ).toEqual({ power: { source: 'unknown', batteryPercent: null }, network: { online: null } })
  })
})
