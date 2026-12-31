/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TransferRenameActionSchema } from './rename'

const rename = (props: Readonly<Record<string, unknown>>) =>
  Schema.decodeUnknownResult(TransferRenameActionSchema)({
    name: 'archive',
    type: 'transfer',
    operator: 'rename',
    props: { connection: 'carrier-sftp', ...props },
  })

describe('TransferRenameActionSchema', () => {
  test('takes from and to', () => {
    expect(rename({ from: 'reports/a.csv', to: 'archive/a.csv' })._tag).toBe('Success')
    expect(rename({ from: 'reports/a.csv' })._tag).toBe('Failure')
  })
})
