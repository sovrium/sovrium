/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { canvasDrawnWithOf } from './claude-design-canvas-drawn-with'

describe('canvasDrawnWithOf', () => {
  test('reads every recorded drawing input', () => {
    expect(
      canvasDrawnWithOf({
        drawnWith: {
          seed: 'seed',
          now: '2026-10-22T12:00:00.000Z',
          records: 3,
          as: 'bruno@harbour.example',
          prototype: 'app',
        },
      })
    ).toEqual({
      seed: 'seed',
      now: '2026-10-22T12:00:00.000Z',
      records: 3,
      as: 'bruno@harbour.example',
      prototype: 'app',
    })
  })

  test('a canvas recording nothing reads as undefined', () => {
    expect(canvasDrawnWithOf({ format: 'x', boards: {} })).toBeUndefined()
    expect(canvasDrawnWithOf(undefined)).toBeUndefined()
    expect(canvasDrawnWithOf({ drawnWith: {} })).toBeUndefined()
  })

  test('drops a malformed value rather than guessing it', () => {
    expect(
      canvasDrawnWithOf({ drawnWith: { seed: 'seed', records: -1, prototype: 'deck', as: 4 } })
    ).toEqual({ seed: 'seed' })
  })
})
