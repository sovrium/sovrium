/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ActionSchema } from '../action-union'
import { TransferActionSchema } from './transfer-action'

const step = (operator: string, props: Readonly<Record<string, unknown>>) =>
  Schema.decodeUnknownResult(TransferActionSchema)({
    name: 'move',
    type: 'transfer',
    operator,
    props: { connection: 'carrier-sftp', ...props },
  })

describe('TransferActionSchema', () => {
  test('decodes each of the five operators', () => {
    expect(step('upload', { input: { step: 'ordersCsv' }, path: 'orders.csv' })._tag).toBe(
      'Success'
    )
    expect(step('download', { path: 'reports/today.csv' })._tag).toBe('Success')
    expect(step('list', {})._tag).toBe('Success')
    expect(step('rename', { from: 'a.csv', to: 'archive/a.csv' })._tag).toBe('Success')
    expect(step('delete', { path: 'a.csv' })._tag).toBe('Success')
  })

  test('refuses an unknown operator', () => {
    expect(step('chmod', { path: 'a.csv' })._tag).toBe('Failure')
  })

  test('is a member of the action union', () => {
    expect(
      Schema.decodeResult(ActionSchema)({
        name: 'reports',
        type: 'transfer',
        operator: 'list',
        props: { connection: 'carrier-sftp', path: 'reports' },
      })._tag
    ).toBe('Success')
  })
})
