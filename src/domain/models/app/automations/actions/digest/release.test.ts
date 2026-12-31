/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DigestReleaseActionSchema } from './release'

/** A minimal release whose items sort by `field`. */
const withSortField = (field: string) => ({
  name: 'release',
  type: 'digest',
  operator: 'release',
  props: { digestKey: 'tickets', sort: { field } },
})

describe('DigestReleaseActionSchema', () => {
  test('should accept minimal input (digestKey only)', () => {
    const input = {
      name: 'release',
      type: 'digest',
      operator: 'release',
      props: { digestKey: 'daily-summary' },
    }
    const result = Schema.decodeUnknownSync(DigestReleaseActionSchema)(input)
    expect(result.props.digestKey).toBe('daily-summary')
  })

  test('should accept with sort and limit', () => {
    const input = {
      name: 'release',
      type: 'digest',
      operator: 'release',
      props: {
        digestKey: 'events',
        sort: { field: 'timestamp', direction: 'desc' },
        limit: 10,
      },
    }
    const result = Schema.decodeUnknownSync(DigestReleaseActionSchema)(input)
    expect(result.props.sort?.field).toBe('timestamp')
    expect(result.props.sort?.direction).toBe('desc')
    expect(result.props.limit).toBe(10)
  })

  test('should refuse a sort key written as a JSON path, and accept a key of the items', () => {
    const decode = Schema.decodeUnknownSync(DigestReleaseActionSchema)
    expect(() => decode(withSortField('$.priority'))).toThrow('"$.priority"')
    expect(() => decode(withSortField(''))).toThrow('must name a key of the collected items')
    for (const field of ['priority', "owner's team", '{{trigger.data.sortBy}}']) {
      expect(decode(withSortField(field)).props.sort?.field).toBe(field)
    }
  })

  test('should reject missing digestKey', () => {
    const input = {
      name: 'release',
      type: 'digest',
      operator: 'release',
      props: {},
    }
    expect(() => Schema.decodeUnknownSync(DigestReleaseActionSchema)(input)).toThrow()
  })
})
