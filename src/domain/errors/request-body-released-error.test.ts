/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isReleasedBodyFailure, RequestBodyReleasedError } from './request-body-released-error'

describe('isReleasedBodyFailure', () => {
  test('recognises the released body itself, and through the causes that wrap it', () => {
    const released = new RequestBodyReleasedError()
    expect(released._tag).toBe('RequestBodyReleased')
    expect(released).toBeInstanceOf(Error)
    expect(isReleasedBodyFailure(released)).toBe(true)
    expect(isReleasedBodyFailure(new Error('read failed', { cause: released }))).toBe(true)
    expect(isReleasedBodyFailure({ _tag: 'IngestBodyReadError', cause: released })).toBe(true)
  })

  test('a failure of any other kind is not one', () => {
    expect(isReleasedBodyFailure(new Error('the disk is full'))).toBe(false)
    expect(isReleasedBodyFailure(undefined)).toBe(false)
    expect(isReleasedBodyFailure('released')).toBe(false)
  })

  test('a cycle of causes ends', () => {
    const looped: { cause?: unknown } = {}
    looped.cause = looped
    expect(isReleasedBodyFailure(looped)).toBe(false)
  })
})
