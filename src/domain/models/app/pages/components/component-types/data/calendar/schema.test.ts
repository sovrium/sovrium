/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CalendarViewSchema, CalendarEventConfigSchema, CalendarInteractionSchema } from './schema'
import { calendarFields, CalendarTypeLiteral } from '.'

const decode = <A, I>(schema: Schema.Codec<A, I>) => Schema.decodeUnknownSync(schema)

// ---------------------------------------------------------------------------
// CalendarViewSchema
// ---------------------------------------------------------------------------

describe('CalendarViewSchema', () => {
  test('should accept all valid view modes', () => {
    const views = ['month', 'week', 'day'] as const
    for (const view of views) {
      expect(decode(CalendarViewSchema)(view)).toBe(view)
    }
  })

  test('should reject invalid view mode', () => {
    expect(() => decode(CalendarViewSchema)('year')).toThrow()
  })

  test('should reject non-string value', () => {
    expect(() => decode(CalendarViewSchema)(123)).toThrow()
  })
})

// ---------------------------------------------------------------------------
// CalendarEventConfigSchema
// ---------------------------------------------------------------------------

describe('CalendarEventConfigSchema', () => {
  test('should accept empty config (all optional)', () => {
    const config = {}
    const result = decode(CalendarEventConfigSchema)(config)
    expect(result.onEventClick).toBeUndefined()
  })

  test('should accept config with onEventClick crud action and navigate', () => {
    const config = {
      onEventClick: {
        type: 'crud',
        operation: 'update',
        table: 'events',
        onSuccess: { navigate: '/events/$record.id' },
      },
    }
    const result = decode(CalendarEventConfigSchema)(config)
    expect(result.onEventClick).toBeDefined()
  })

  test('should accept config with onEventClick auth action', () => {
    const config = {
      onEventClick: {
        type: 'auth',
        method: 'login',
      },
    }
    const result = decode(CalendarEventConfigSchema)(config)
    expect(result.onEventClick).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// CalendarInteractionSchema
// ---------------------------------------------------------------------------

describe('CalendarInteractionSchema', () => {
  test('should accept empty interaction config (all optional)', () => {
    const config = {}
    const result = decode(CalendarInteractionSchema)(config)
    expect(result.onDateClick).toBeUndefined()
    expect(result.timeSlotInterval).toBeUndefined()
    expect(result.showCurrentTimeIndicator).toBeUndefined()
  })

  test('should accept onDateClick with create action', () => {
    const config = {
      onDateClick: {
        type: 'crud',
        operation: 'create',
        table: 'events',
      },
    }
    const result = decode(CalendarInteractionSchema)(config)
    expect(result.onDateClick).toBeDefined()
  })

  test('should accept valid timeSlotInterval values', () => {
    const intervals = [15, 30, 60, 120]
    for (const interval of intervals) {
      const result = decode(CalendarInteractionSchema)({ timeSlotInterval: interval })
      expect(result.timeSlotInterval).toBe(interval)
    }
  })

  test('should reject timeSlotInterval of 0', () => {
    expect(() => decode(CalendarInteractionSchema)({ timeSlotInterval: 0 })).toThrow()
  })

  test('should reject negative timeSlotInterval', () => {
    expect(() => decode(CalendarInteractionSchema)({ timeSlotInterval: -30 })).toThrow()
  })

  test('should reject non-integer timeSlotInterval', () => {
    expect(() => decode(CalendarInteractionSchema)({ timeSlotInterval: 30.5 })).toThrow()
  })

  test('should accept showCurrentTimeIndicator boolean', () => {
    const result = decode(CalendarInteractionSchema)({ showCurrentTimeIndicator: true })
    expect(result.showCurrentTimeIndicator).toBe(true)
  })

  test('should accept fully configured interaction', () => {
    const config = {
      onDateClick: {
        type: 'crud',
        operation: 'create',
        table: 'events',
      },
      timeSlotInterval: 30,
      showCurrentTimeIndicator: true,
    }
    const result = decode(CalendarInteractionSchema)(config)
    expect(result.onDateClick).toBeDefined()
    expect(result.timeSlotInterval).toBe(30)
    expect(result.showCurrentTimeIndicator).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// calendar dataSource.system (inherited via the shared dataBoundFields union)
// ---------------------------------------------------------------------------

describe('calendar dataSource.system (inherited via dataBoundFields)', () => {
  const decodeCalendar = Schema.decodeUnknownSync(
    Schema.Struct({ type: CalendarTypeLiteral, ...calendarFields })
  )

  test('a calendar accepts a system read-endpoint data source', () => {
    const result = decodeCalendar({
      type: 'event-calendar',
      dataSource: {
        system: { endpoint: '/api/admin/automations/runs', rowsKey: 'items', idKey: 'id' },
      },
      dateField: 'startedAt',
      labelField: 'automationName',
    })
    if (result.dataSource === undefined || !('system' in result.dataSource)) {
      throw new Error('expected a system data source on the calendar')
    }
    expect(result.dataSource.system.endpoint).toBe('/api/admin/automations/runs')
    expect(result.dataSource.system.rowsKey).toBe('items')
  })
})
