/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TransferListActionSchema } from './list'

const list = (props: Readonly<Record<string, unknown>>) =>
  Schema.decodeResult(TransferListActionSchema)({
    name: 'reports',
    type: 'transfer',
    operator: 'list',
    props: { connection: 'carrier-sftp', ...props },
  })

describe('TransferListActionSchema', () => {
  test('lists the base directory by default, or a path with a pattern', () => {
    expect(list({})._tag).toBe('Success')
    expect(list({ path: 'reports', pattern: '*.csv', maxEntries: 10_000 })._tag).toBe('Success')
  })

  test('refuses a pattern holding a slash and an out-of-range maxEntries', () => {
    expect(list({ pattern: 'reports/*.csv' })._tag).toBe('Failure')
    expect(list({ maxEntries: 0 })._tag).toBe('Failure')
    expect(list({ maxEntries: 10_001 })._tag).toBe('Failure')
  })
})
