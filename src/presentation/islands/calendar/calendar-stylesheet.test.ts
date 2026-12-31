/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { splitPaintedResets } from './calendar-stylesheet'

describe('splitPaintedResets', () => {
  test('makes a painted reset ordinary and keeps the rule’s layout as shipped', () => {
    const { kept, painted } = splitPaintedResets(
      '.fc-a { border-top: 0 !important; position: relative !important }'
    )
    expect(painted).toBe('.fc-a { border-top: 0 }')
    expect(kept).toContain('position: relative !important')
    expect(kept).not.toContain('border-top')
  })

  test('moves a ground and an ink as it moves a border', () => {
    const { painted } = splitPaintedResets(
      '.fc-b { background-color: transparent !important; color: inherit !important }'
    )
    expect(painted).toBe('.fc-b { background-color: transparent; color: inherit }')
  })

  test('leaves the table model’s border properties and ordinary declarations alone', () => {
    const css = '.fc-c { border-collapse: collapse !important; border-spacing: 0 !important }'
    const { kept, painted } = splitPaintedResets(`${css}\n.fc-d { border: 0 }`)
    expect(painted).toBe('')
    expect(kept).toContain('border-collapse: collapse !important')
    expect(kept).toContain('.fc-d { border: 0 }')
  })

  test('drops a rule whose every declaration moved', () => {
    const { kept, painted } = splitPaintedResets('.fc-e { border-bottom: 0 !important }')
    expect(painted).toBe('.fc-e { border-bottom: 0 }')
    expect(kept.trim()).toBe('')
  })

  test('keeps a reset inside an at-rule, its context and its weight', () => {
    const css = '@media not print { .fc-f { border: 0 !important } }'
    const { kept, painted } = splitPaintedResets(css)
    expect(painted).toBe('')
    expect(kept).toContain('border: 0 !important')
  })

  test('reads past comments', () => {
    const { painted } = splitPaintedResets('/* edges */ .fc-g { border-left: 0 !important }')
    expect(painted).toBe('.fc-g { border-left: 0 }')
  })
})
