/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_MAX_ACTIVE_REQUESTS,
  DEFAULT_MAX_QUEUED_REQUESTS,
  parseRequestAdmissionBounds,
  resolveRequestAdmissionBounds,
} from './request-admission'

describe('request admission bounds', () => {
  test('unset, empty or blank values take the defaults', () => {
    const expected = {
      maxActive: DEFAULT_MAX_ACTIVE_REQUESTS,
      maxQueued: DEFAULT_MAX_QUEUED_REQUESTS,
    }
    expect(parseRequestAdmissionBounds({})).toEqual(expected)
    expect(
      parseRequestAdmissionBounds({
        SOVRIUM_MAX_ACTIVE_REQUESTS: '',
        SOVRIUM_MAX_QUEUED_REQUESTS: '  ',
      })
    ).toEqual(expected)
  })

  test('whole numbers are read, and 0 queued lets none wait', () => {
    expect(
      parseRequestAdmissionBounds({
        SOVRIUM_MAX_ACTIVE_REQUESTS: '1',
        SOVRIUM_MAX_QUEUED_REQUESTS: '0',
      })
    ).toEqual({ maxActive: 1, maxQueued: 0 })
  })

  test('a malformed value refuses the boot, naming the variable and the value', () => {
    expect(() => parseRequestAdmissionBounds({ SOVRIUM_MAX_ACTIVE_REQUESTS: '0' })).toThrow(
      'SOVRIUM_MAX_ACTIVE_REQUESTS must be a whole number between 1 and 100000; "0" is not one.'
    )
    expect(() => parseRequestAdmissionBounds({ SOVRIUM_MAX_QUEUED_REQUESTS: '-1' })).toThrow(
      'SOVRIUM_MAX_QUEUED_REQUESTS'
    )
    expect(() => parseRequestAdmissionBounds({ SOVRIUM_MAX_QUEUED_REQUESTS: '2.5' })).toThrow(
      '"2.5"'
    )
  })

  test('resolving never throws: a refused value reads as the default', () => {
    expect(resolveRequestAdmissionBounds({ SOVRIUM_MAX_ACTIVE_REQUESTS: 'many' })).toEqual({
      maxActive: DEFAULT_MAX_ACTIVE_REQUESTS,
      maxQueued: DEFAULT_MAX_QUEUED_REQUESTS,
    })
  })
})
