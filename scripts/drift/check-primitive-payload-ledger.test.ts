/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PRIMITIVE_PAYLOAD_CEILINGS } from '../lib/drift/primitive-payload-ceilings'
import {
  evaluateLedger,
  measureLibrary,
  runPrimitivePayloadLedger,
} from './check-primitive-payload-ledger'

const ROW = {
  library: 'sonner',
  markers: ['data-sonner-toaster'],
  eagerBytes: 0,
  lazyBytes: 40_000,
}
const chunk = (name: string, size: number, source: string) => ({ name, size, source })

describe('Primitive Payload Ledger', () => {
  test('the table is empty, and the gate loud-skips without building', async () => {
    expect(PRIMITIVE_PAYLOAD_CEILINGS).toEqual([])
    const outcome = await runPrimitivePayloadLedger()
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain('SKIPPED')
  })

  test('a library is measured eager vs lazy by the closure', () => {
    const chunks = [
      chunk('island-entry.js', 100, 'entry'),
      chunk('toast-a.js', 30_000, 'x data-sonner-toaster y'),
      chunk('shared-b.js', 500, 'data-sonner-toaster'),
    ]
    const m = measureLibrary(ROW, chunks, new Set(['island-entry.js', 'shared-b.js']))
    expect(m).toEqual({ library: 'sonner', chunks: 2, eagerBytes: 500, lazyBytes: 30_000 })
  })

  test('(a) dead markers, (b) eager over, (c) lazy over each fail', () => {
    const dead = evaluateLedger(
      [ROW],
      [{ library: 'sonner', chunks: 0, eagerBytes: 0, lazyBytes: 0 }]
    )
    expect(dead.report).toContain('(a) LIVE')
    const over = evaluateLedger(
      [ROW],
      [{ library: 'sonner', chunks: 1, eagerBytes: 1, lazyBytes: 50_000 }]
    )
    expect(over.report).toContain('(b) EAGER')
    expect(over.report).toContain('(c) LAZY')
    expect(
      evaluateLedger([ROW], [{ library: 'sonner', chunks: 1, eagerBytes: 0, lazyBytes: 9 }]).ok
    ).toBe(true)
  })
})
