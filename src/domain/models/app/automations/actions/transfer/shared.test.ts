/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { MAX_TRANSFER_PATH_LENGTH, TransferConnectionPropSchema, transferPathProp } from './shared'

describe('transfer shared props', () => {
  test('a connection name is kebab-case', () => {
    expect(Schema.decodeResult(TransferConnectionPropSchema)('carrier-sftp')._tag).toBe('Success')
    expect(Schema.decodeResult(TransferConnectionPropSchema)('Carrier SFTP')._tag).toBe('Failure')
  })

  test('a path is non-empty and at most 1024 characters', () => {
    const path = transferPathProp('The file.')
    expect(Schema.decodeResult(path)('reports/today.csv')._tag).toBe('Success')
    expect(Schema.decodeResult(path)('')._tag).toBe('Failure')
    expect(Schema.decodeResult(path)('a'.repeat(MAX_TRANSFER_PATH_LENGTH + 1))._tag).toBe('Failure')
  })
})
