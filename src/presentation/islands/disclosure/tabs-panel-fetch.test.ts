/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { panelStep, panelWaitMs, type PanelAnswer } from './tabs-panel-fetch'

const FAILED: PanelAnswer = { kind: 'failed' }
const BUSY: PanelAnswer = { kind: 'busy', seconds: 120 }

describe('panelStep', () => {
  test('a panel that arrives is drawn, for the open tab and for one the reader has left', () => {
    expect(panelStep({ kind: 'panel', html: '<p>Orders</p>' }, true)).toBe('draw')
    expect(panelStep({ kind: 'panel', html: '<p>Orders</p>' }, false)).toBe('draw')
  })

  test('the open tab answered busy is paused, never sent to its address', () => {
    expect(panelStep(BUSY, true)).toBe('pause')
  })

  test('the open tab whose load failed is sent to its address, the link it always was', () => {
    expect(panelStep(FAILED, true)).toBe('load')
  })

  test('a tab the reader left (A, then B) never navigates, whatever A was answered', () => {
    // A's load failing once the reader is on B must not take her off B.
    expect(panelStep(FAILED, false)).toBe('drop')
    expect(panelStep(BUSY, false)).toBe('drop')
  })

  test('a load given up in the browser does nothing, even for the open tab', () => {
    expect(panelStep({ kind: 'given-up' }, true)).toBe('drop')
  })
})

describe('panelWaitMs', () => {
  test('waits at least the Retry-After it was given, and at most a quarter more', () => {
    expect(panelWaitMs(120, 0)).toBe(120_000)
    expect(panelWaitMs(120, 1)).toBe(150_000)
    expect(panelWaitMs(120, 0.5)).toBe(135_000)
  })
})
