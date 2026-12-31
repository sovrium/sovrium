/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { hexToRgb, markOrigin, type MarkGeometry } from './mark-placement-service'

const A4 = { width: 595.28, height: 841.89 }

const geometry = (overrides: Partial<MarkGeometry>): MarkGeometry => ({
  page: A4,
  box: { width: 100, height: 20 },
  below: 0,
  angle: 0,
  placement: { anchor: 'center', margin: 36 },
  ...overrides,
})

describe('markOrigin', () => {
  test('an upright box on the centre anchor is centred on the page', () => {
    const origin = markOrigin(geometry({}))
    expect(origin.x).toBeCloseTo((A4.width - 100) / 2)
    expect(origin.y).toBeCloseTo((A4.height - 20) / 2)
  })

  test('the bottom-right anchor keeps the margin from both edges', () => {
    const origin = markOrigin(geometry({ placement: { anchor: 'bottom-right', margin: 36 } }))
    expect(origin.x + 100).toBeCloseTo(A4.width - 36)
    expect(origin.y).toBeCloseTo(36)
  })

  test('the top-left anchor measures from the top edge', () => {
    const origin = markOrigin(geometry({ placement: { anchor: 'top-left', margin: 10 } }))
    expect(origin.x).toBeCloseTo(10)
    expect(origin.y + 20).toBeCloseTo(A4.height - 10)
  })

  test('at places the top-left corner from the page top-left', () => {
    const origin = markOrigin(geometry({ placement: { at: { x: 360, y: 100 } } }))
    expect(origin.x).toBeCloseTo(360)
    expect(origin.y + 20).toBeCloseTo(A4.height - 100)
  })

  test('a text box reaching below its baseline is lifted by its descent', () => {
    const origin = markOrigin(
      geometry({ below: 4, placement: { anchor: 'bottom-center', margin: 36 } })
    )
    expect(origin.y).toBeCloseTo(40)
  })

  test('a box turned 90 degrees keeps its centre on the anchor', () => {
    const origin = markOrigin(geometry({ angle: 90 }))
    // Turned counter-clockwise, the box runs up from the origin, to its left.
    expect(origin.x - 10).toBeCloseTo(A4.width / 2)
    expect(origin.y + 50).toBeCloseTo(A4.height / 2)
  })
})

describe('hexToRgb', () => {
  test('reads each channel from 0 to 1', () => {
    expect(hexToRgb('#ff0080')).toEqual({ r: 1, g: 0, b: 128 / 255 })
  })
})
