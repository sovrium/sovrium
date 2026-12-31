/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TransferDownloadActionSchema } from './download'

const download = (props: Readonly<Record<string, unknown>>) =>
  Schema.decodeUnknownResult(TransferDownloadActionSchema)({
    name: 'fetchReport',
    type: 'transfer',
    operator: 'download',
    props: { connection: 'carrier-sftp', ...props },
  })

describe('TransferDownloadActionSchema', () => {
  test('takes a path, and optionally where the file is stored', () => {
    expect(download({ path: 'reports/today.csv' })._tag).toBe('Success')
    expect(download({ path: 'reports/today.csv', output: { filename: 'today.csv' } })._tag).toBe(
      'Success'
    )
  })

  test('refuses a step without a path', () => {
    expect(download({})._tag).toBe('Failure')
  })
})
