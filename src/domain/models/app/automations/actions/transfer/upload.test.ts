/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TransferUploadActionSchema } from './upload'

const upload = (props: Readonly<Record<string, unknown>>) =>
  Schema.decodeResult(TransferUploadActionSchema)({
    name: 'dropOrders',
    type: 'transfer',
    operator: 'upload',
    props: { connection: 'carrier-sftp', path: 'orders.csv', ...props },
  })

describe('TransferUploadActionSchema', () => {
  test('takes a file or a text, never both, never neither', () => {
    expect(upload({ input: { step: 'ordersCsv' } })._tag).toBe('Success')
    expect(upload({ content: 'id,name\n1,Ada' })._tag).toBe('Success')
    expect(upload({ input: { step: 'ordersCsv' }, content: 'x' })._tag).toBe('Failure')
    expect(upload({})._tag).toBe('Failure')
  })

  test('accepts fail and replace, and refuses another policy', () => {
    expect(upload({ content: 'x', ifExists: 'replace', createDirectories: true })._tag).toBe(
      'Success'
    )
    expect(upload({ content: 'x', ifExists: 'suffix' })._tag).toBe('Failure')
  })

  test('bounds the timeout', () => {
    expect(upload({ content: 'x', timeout: 600_000 })._tag).toBe('Success')
    expect(upload({ content: 'x', timeout: 600_001 })._tag).toBe('Failure')
    expect(upload({ content: 'x', timeout: 999 })._tag).toBe('Failure')
  })
})
