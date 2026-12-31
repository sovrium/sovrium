/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { timelineResizeFields } from './timeline-resize-fields'
import type { Component } from '@/domain/models/app/pages/components'

const timeline = (props: Record<string, unknown>, dataSource: Record<string, unknown>) =>
  ({ type: 'timeline', dataSource, props }) as unknown as Component

const dates = { startField: 'start_date', endField: 'end_date', resizable: true }

const stamp = (update: boolean, writes: readonly string[]) => ({
  _callerTable: {
    views: [],
    permissionMap: {
      table: { read: true, create: false, update, delete: false },
      fields: Object.fromEntries(writes.map((name) => [name, { read: true, write: true }])),
    },
  },
})

describe('timelineResizeFields', () => {
  test('offers both dates without a stamp (no auth)', () => {
    expect(timelineResizeFields(timeline(dates, { table: 'phases' }))).toEqual([
      'start_date',
      'end_date',
    ])
  })

  test('offers only the dates her write rule admits, when the table lets her update', () => {
    const props = { ...dates, ...stamp(true, ['end_date']) }
    expect(timelineResizeFields(timeline(props, { table: 'phases' }))).toEqual(['end_date'])
  })

  test('offers nothing to a reader the table refuses an update', () => {
    const props = { ...dates, ...stamp(false, ['start_date', 'end_date']) }
    expect(timelineResizeFields(timeline(props, { table: 'phases' }))).toBeUndefined()
  })

  test('offers nothing unless resizable, nor over a system source', () => {
    expect(
      timelineResizeFields(timeline({ ...dates, resizable: false }, { table: 'phases' }))
    ).toBeUndefined()
    expect(timelineResizeFields(timeline(dates, { system: { endpoint: 'x' } }))).toBeUndefined()
  })
})
