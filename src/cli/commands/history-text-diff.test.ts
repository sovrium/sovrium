/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isTypeScriptRoot, textLineCounts } from './history-text-diff'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

describe('textLineCounts', () => {
  test('the same three lines remove and add none', () => {
    expect(textLineCounts(bytes('a\nb\nc'), bytes('a\nb\nc'))).toEqual({
      removed: 0,
      added: 0,
      aligned: true,
    })
  })

  test('one line changed is one removed and one added', () => {
    expect(textLineCounts(bytes('a\nb\nc'), bytes('a\nB\nc'))).toEqual({
      removed: 1,
      added: 1,
      aligned: true,
    })
  })

  test('one line added at the end is one added', () => {
    expect(textLineCounts(bytes('a\nb\nc'), bytes('a\nb\nc\nd'))).toEqual({
      removed: 0,
      added: 1,
      aligned: true,
    })
  })

  test('two 30,000-line files differing in 10 lines are counted exactly, within (n + m) x (D + 1) steps', () => {
    const lines = Array.from({ length: 30_000 }, (_, index) => `line ${String(index)}`)
    const changed = lines.map((line, index) => (index % 3000 === 0 ? `${line} edited` : line))
    const counter = { steps: 0 }
    const counts = textLineCounts(bytes(lines.join('\n')), bytes(changed.join('\n')), counter)
    expect(counts).toEqual({ removed: 10, added: 10, aligned: true })
    expect(counter.steps).toBeLessThanOrEqual((30_000 + 30_000) * (20 + 1))
  })

  test('above 10,000 differing lines the lines are counted without aligning them', () => {
    const before = Array.from({ length: 10_001 }, (_, index) => `old ${String(index)}`)
    const after = Array.from({ length: 10_001 }, (_, index) => `new ${String(index)}`)
    expect(textLineCounts(bytes(before.join('\n')), bytes(after.join('\n')))).toEqual({
      removed: 10_001,
      added: 10_001,
      aligned: false,
    })
  })
})

describe('isTypeScriptRoot', () => {
  test('a .ts or .mts root is TypeScript, a YAML one is not', () => {
    expect(isTypeScriptRoot('app.ts')).toBe(true)
    expect(isTypeScriptRoot('app.mts')).toBe(true)
    expect(isTypeScriptRoot('app.yaml')).toBe(false)
    expect(isTypeScriptRoot(undefined)).toBe(false)
  })
})
