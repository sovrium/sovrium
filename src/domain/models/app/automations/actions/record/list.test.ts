/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { RecordListActionSchema } from './list'

const decode = Schema.decodeUnknownSync(RecordListActionSchema)

const listAction = (props: Record<string, unknown>) => ({
  name: 'listRows',
  type: 'record',
  operator: 'list',
  props: { table: 'tasks', ...props },
})

describe('RecordListActionSchema', () => {
  test('should accept a bare table read — every prop but table is optional', () => {
    const result = decode(listAction({}))
    expect(result.operator).toBe('list')
    expect(result.props.table).toBe('tasks')
    expect(result.props.filter).toBeUndefined()
    expect(result.props.sort).toBeUndefined()
    expect(result.props.limit).toBeUndefined()
  })

  test('should accept filter, sort, limit, offset and fields together', () => {
    const result = decode(
      listAction({
        filter: { conditions: [{ field: 'status', operator: 'notEquals', value: 'low' }] },
        sort: [
          { field: 'priority', direction: 'desc' },
          { field: 'title', direction: 'asc' },
        ],
        limit: 10,
        offset: 20,
        fields: ['title', 'priority'],
      })
    )
    expect(result.props.sort?.[0]?.field).toBe('priority')
    expect(result.props.sort?.[1]?.direction).toBe('asc')
    expect(result.props.limit).toBe(10)
    expect(result.props.offset).toBe(20)
    expect(result.props.fields).toEqual(['title', 'priority'])
  })

  test('should accept a sort key without an explicit direction', () => {
    const result = decode(listAction({ sort: [{ field: 'priority' }] }))
    expect(result.props.sort?.[0]?.direction).toBeUndefined()
  })

  test('should accept a templated sort field', () => {
    // Resolvability is adjudicated by the boot-time and runtime column
    // checks, not by decode — the name is only knowable once a request
    // arrives, so refusing it here would refuse every valid template too.
    const result = decode(listAction({ sort: [{ field: '{{trigger.data.column}}' }] }))
    expect(result.props.sort?.[0]?.field).toBe('{{trigger.data.column}}')
  })

  test('should reject an unknown sort direction', () => {
    expect(() =>
      decode(listAction({ sort: [{ field: 'priority', direction: 'descending' }] }))
    ).toThrow()
  })

  test('should reject an empty sort array', () => {
    // Would compile to "no ordering" while reading as intent.
    expect(() => decode(listAction({ sort: [] }))).toThrow()
  })

  test('should reject an empty fields array', () => {
    // Would compile to "every column" while reading as "no columns".
    expect(() => decode(listAction({ fields: [] }))).toThrow()
  })

  describe('limit bounds — 1..10000, matching batchDelete so one number means one thing', () => {
    test('should accept the lower and upper bounds', () => {
      expect(decode(listAction({ limit: 1 })).props.limit).toBe(1)
      expect(decode(listAction({ limit: 10_000 })).props.limit).toBe(10_000)
    })

    test('should reject 0 and a negative limit', () => {
      expect(() => decode(listAction({ limit: 0 }))).toThrow()
      expect(() => decode(listAction({ limit: -1 }))).toThrow()
    })

    test('should reject a limit above 10000', () => {
      expect(() => decode(listAction({ limit: 10_001 }))).toThrow()
    })

    test('should reject a non-integer limit', () => {
      expect(() => decode(listAction({ limit: 2.5 }))).toThrow()
    })
  })

  describe('offset bounds — zero is legal, negative and fractional are not', () => {
    test('should accept an offset of 0', () => {
      expect(decode(listAction({ offset: 0 })).props.offset).toBe(0)
    })

    test('should accept offset without sort (implicit id ASC makes it deterministic)', () => {
      const result = decode(listAction({ offset: 10 }))
      expect(result.props.offset).toBe(10)
      expect(result.props.sort).toBeUndefined()
    })

    test('should reject a negative offset', () => {
      expect(() => decode(listAction({ offset: -1 }))).toThrow()
    })

    test('should reject a non-integer offset', () => {
      expect(() => decode(listAction({ offset: 1.5 }))).toThrow()
    })
  })

  test('should reject a missing table', () => {
    expect(() =>
      decode({ name: 'listRows', type: 'record', operator: 'list', props: { limit: 5 } })
    ).toThrow()
  })

  test('should reject an empty table name', () => {
    expect(() => decode(listAction({ table: '' }))).toThrow()
  })
})
