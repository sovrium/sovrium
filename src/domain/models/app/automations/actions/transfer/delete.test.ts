/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TransferDeleteActionSchema } from './delete'

describe('TransferDeleteActionSchema', () => {
  test('takes one path', () => {
    const decode = Schema.decodeUnknownResult(TransferDeleteActionSchema)
    const step = (props: Readonly<Record<string, unknown>>) =>
      decode({ name: 'clean', type: 'transfer', operator: 'delete', props })
    expect(step({ connection: 'carrier-sftp', path: 'reports/a.csv' })._tag).toBe('Success')
    expect(step({ connection: 'carrier-sftp' })._tag).toBe('Failure')
  })
})
