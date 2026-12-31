/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { omitUndefinedKeys } from '@/domain/kernel/config-parsing/undefined-keys'
import { DataTimelineSchema, TimelineDependencySchema, TimelineSummarySchema } from './schema'

describe('timeline/schema', () => {
  describe('TimelineDependencySchema', () => {
    const decode = Schema.decodeUnknownSync(TimelineDependencySchema)

    test('decodes valid dependency', () => {
      const result = decode({ from: 'task-1', to: 'task-2' })
      expect(result.from).toBe('task-1')
      expect(result.to).toBe('task-2')
    })

    test('decodes dependency with type', () => {
      const result = decode({ from: 'a', to: 'b', type: 'FS' })
      expect(result.type).toBe('FS')
    })

    test('rejects invalid dependency type', () => {
      expect(() => decode({ from: 'a', to: 'b', type: 'XX' })).toThrow()
    })

    test('rejects missing required fields', () => {
      expect(() => decode({ from: 'a' })).toThrow()
      expect(() => decode({ to: 'b' })).toThrow()
    })
  })

  describe('DataTimelineSchema', () => {
    const decode = Schema.decodeUnknownSync(DataTimelineSchema)

    test('decodes minimal valid timeline', () => {
      const result = decode({ startField: 'startDate' })
      expect(result.startField).toBe('startDate')
    })

    test('decodes timeline with all optional fields', () => {
      const result = decode({
        startField: 'start',
        endField: 'end',
        labelField: 'name',
        groupBy: 'team',
        colorField: 'status',
        defaultZoom: 'month',
        showToday: false,
        draggable: true,
        resizable: true,
        showDependencies: true,
        dependencyField: 'deps',
      })
      expect(result.startField).toBe('start')
      expect(result.defaultZoom).toBe('month')
      expect(result.draggable).toBe(true)
    })

    test('rejects empty startField', () => {
      expect(() => decode({ startField: '' })).toThrow()
    })

    test('rejects invalid defaultZoom', () => {
      expect(() => decode({ startField: 'x', defaultZoom: 'century' })).toThrow()
    })

    test('applies defaults for boolean fields', () => {
      const result = decode({ startField: 'x' })
      expect(result.showToday).toBe(true)
      expect(result.draggable).toBe(false)
      expect(result.resizable).toBe(false)
      expect(result.showDependencies).toBe(false)
    })
  })

  describe('the Gantt keys: milestones, critical path and summary', () => {
    test('decodes milestones, a critical path and a utilization summary', () => {
      const result = Schema.decodeSync(DataTimelineSchema)({
        startField: 'starts_on',
        endField: 'ends_on',
        groupBy: 'owner',
        showDependencies: true,
        milestones: true,
        criticalPath: true,
        summary: { function: 'utilization', field: 'hours_per_day', capacityField: 'capacity' },
      })
      expect(result.milestones).toBe(true)
      expect(result.criticalPath).toBe(true)
      expect(result.summary?.function).toBe('utilization')
    })

    test('a summary names one of the known functions', () => {
      expect(Schema.decodeSync(TimelineSummarySchema)({ function: 'count' }).function).toBe('count')
      expect(Schema.decodeUnknownResult(TimelineSummarySchema)({ function: 'mode' })._tag).toBe(
        'Failure'
      )
    })
  })
})

// A key holding `undefined` in a TypeScript config means "not written", so it
// gets the default. The config pipeline removes such keys before decoding
// (`omitUndefinedKeys`, called by `decodeAppConfigObject`); the schema alone
// refuses a present `undefined`, under Effect 4.1 and 4.2 alike. The last case
// pins that, so a change of either half is seen here first.
describe('DataTimelineSchema — the boolean defaults', () => {
  const decode = Schema.decodeUnknownSync(DataTimelineSchema)
  const base = { startField: 'startDate' }
  const defaults = [
    ['showToday', true],
    ['draggable', false],
    ['resizable', false],
    ['showDependencies', false],
  ] as const

  test.each(defaults)('an omitted %s decodes to %p', (key, expected) => {
    expect(decode(base)[key]).toBe(expected)
  })

  test.each(defaults)('an explicit %s is kept', (key, expected) => {
    expect(decode({ ...base, [key]: !expected })[key]).toBe(!expected)
  })

  test.each(defaults)(
    '%s set to undefined is read as omitted and decodes to %p',
    (key, expected) => {
      expect(decode(omitUndefinedKeys({ ...base, [key]: undefined }))[key]).toBe(expected)
    }
  )

  test.each(defaults)('the bare schema refuses %s set to undefined', (key) => {
    expect(() => decode({ ...base, [key]: undefined })).toThrow()
  })
})
