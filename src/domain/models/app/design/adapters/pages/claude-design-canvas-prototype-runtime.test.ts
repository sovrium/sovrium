/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PROTOTYPE_RUNTIME } from './claude-design-canvas-prototype-runtime'

describe('PROTOTYPE_RUNTIME', () => {
  test('is one function expression a board script can hold', () => {
    const parsed: unknown = new Function(`return (${PROTOTYPE_RUNTIME})`)()
    expect(typeof parsed).toBe('function')
  })

  test('holds nothing that would end its script or open a canvas hole', () => {
    expect(PROTOTYPE_RUNTIME.includes('</script')).toBe(false)
    expect(PROTOTYPE_RUNTIME.includes('{{')).toBe(false)
  })

  test('reaches no network and no storage', () => {
    for (const reach of ['fetch(', 'XMLHttpRequest', 'localStorage', 'sendBeacon', 'WebSocket']) {
      expect(PROTOTYPE_RUNTIME.includes(reach), reach).toBe(false)
    }
  })

  test('moves the window only in go, and never to an address read off the drawing', () => {
    expect(PROTOTYPE_RUNTIME.split('window.location').length - 1).toBe(1)
    const read = [...PROTOTYPE_RUNTIME.matchAll(/var (\w+) = [^\n]*getAttribute\(/g)].map(
      (match) => match[1]!
    )
    expect(read).toContain('next')
    for (const name of read) {
      expect(PROTOTYPE_RUNTIME.includes(` go(${name})`), name).toBe(false)
    }
  })
})
