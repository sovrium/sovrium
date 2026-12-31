/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isLinkCapacityRefusal,
  linkCapacityAnswerMessage,
  linkCapacityLimitOf,
  linkCapacityRefusalMessage,
  namesLinkCapacityColumn,
} from './link-capacity-error'

describe('link-capacity refusal', () => {
  test('the message names the column in double quotes, then the limit', () => {
    expect(linkCapacityRefusalMessage('event', 3)).toBe(
      'maxPerTarget reached for "event" (limit 3)'
    )
    expect(linkCapacityRefusalMessage('event', { field: 'capacity' })).toBe(
      'maxPerTarget reached for "event" (limit set by "capacity")'
    )
  })

  test('recognises its own message and nothing else', () => {
    expect(isLinkCapacityRefusal(linkCapacityRefusalMessage('event', 3))).toBe(true)
    expect(isLinkCapacityRefusal('cannot insert into view "v"')).toBe(false)
    expect(isLinkCapacityRefusal(undefined)).toBe(false)
  })

  test('a column that prefixes another is never read as the other', () => {
    const source = `Failed query: … ${linkCapacityRefusalMessage('event_id', 3)}`
    expect(namesLinkCapacityColumn(source, 'event_id')).toBe(true)
    expect(namesLinkCapacityColumn(source, 'event')).toBe(false)
  })

  test('a column is still recognised in a message raised before the limit was part of it', () => {
    expect(namesLinkCapacityColumn('maxPerTarget reached for "event"', 'event')).toBe(true)
  })

  test('the limit is read back along the cause chain', () => {
    const driver = { message: linkCapacityRefusalMessage('event', 2) }
    expect(linkCapacityLimitOf({ message: 'wrapper', cause: { cause: driver } })).toBe(2)
    expect(
      linkCapacityLimitOf({
        cause: { message: linkCapacityRefusalMessage('event', { field: 'capacity' }) },
      })
    ).toEqual({ field: 'capacity' })
    expect(linkCapacityLimitOf({ message: 'maxPerTarget reached for "event"' })).toBeUndefined()
    expect(linkCapacityLimitOf(undefined)).toBeUndefined()
  })

  test('the answer names the field, then the fixed limit or the field that sets it', () => {
    expect(linkCapacityAnswerMessage('event', 3)).toBe(
      'event: the linked record has no room left; at most 3 records may link to it'
    )
    expect(linkCapacityAnswerMessage('event', { field: 'capacity' })).toBe(
      'event: the linked record has no room left; its capacity field sets how many records may link to it'
    )
  })
})
