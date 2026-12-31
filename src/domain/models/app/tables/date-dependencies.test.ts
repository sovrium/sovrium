/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { MAX_DATE_DEPENDENCY_GAP_DAYS, TableDateDependenciesSchema } from './date-dependencies'

const decode = (value: Readonly<Record<string, unknown>>) =>
  Schema.decodeResult(TableDateDependenciesSchema)({
    start: 'starts_on',
    end: 'ends_on',
    predecessors: 'blocked_by',
    ...value,
  })

describe('TableDateDependenciesSchema', () => {
  test('accepts the three fields alone, and with a mode and a gap', () => {
    expect(decode({})._tag).toBe('Success')
    expect(decode({ mode: 'push', gap: 2 })._tag).toBe('Success')
    expect(decode({ mode: 'keep-gap', gap: 0 })._tag).toBe('Success')
  })

  test('refuses an unknown mode', () => {
    expect(decode({ mode: 'fixed' })._tag).toBe('Failure')
  })

  test(`refuses a gap that is negative, fractional or over ${MAX_DATE_DEPENDENCY_GAP_DAYS} days`, () => {
    expect(decode({ gap: -1 })._tag).toBe('Failure')
    expect(decode({ gap: 1.5 })._tag).toBe('Failure')
    expect(decode({ gap: MAX_DATE_DEPENDENCY_GAP_DAYS })._tag).toBe('Success')
    expect(decode({ gap: MAX_DATE_DEPENDENCY_GAP_DAYS + 1 })._tag).toBe('Failure')
  })

  test('refuses a missing or empty field name', () => {
    expect(decode({ predecessors: '' })._tag).toBe('Failure')
    expect(
      Schema.decodeUnknownResult(TableDateDependenciesSchema)({ start: 'a', end: 'b' })._tag
    ).toBe('Failure')
  })
})
