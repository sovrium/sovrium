/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DRAWN_CONTENT_KEY, withDrawnContent, withDrawnFigure } from './drawn-island-content'
import type { Component } from '@/domain/models/app/pages/components'

const kpi = (): Component =>
  ({
    type: 'kpi',
    dataSource: { table: 'deals' },
    kpiAggregate: { function: 'count' },
  }) as unknown as Component

const drawnOf = (component: Component): Readonly<Record<string, unknown>> | undefined =>
  (component.props as Readonly<Record<string, unknown>> | undefined)?.[DRAWN_CONTENT_KEY] as
    Readonly<Record<string, unknown>> | undefined

const rows = [{ id: 1 }, { id: 2 }]

describe('withDrawnContent', () => {
  test('never draws a figure from rows: a figure comes from its planned aggregate alone', () => {
    expect(drawnOf(withDrawnContent(kpi(), rows))).toBeUndefined()
  })
})

describe('withDrawnFigure', () => {
  test('stamps a drawn figure read, so its island takes it as its first read', () => {
    const drawn = drawnOf(withDrawnFigure(kpi(), 2))
    expect(drawn?.['metric']).toBe(2)
    expect(typeof drawn?.['at']).toBe('number')
  })
})
