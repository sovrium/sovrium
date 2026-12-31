/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AlertDialogTypeLiteral, alertDialogFields } from './alert-dialog'

describe('AlertDialogTypeLiteral', () => {
  test('decodes the literal value "alert-dialog"', () => {
    const result = Schema.decodeSync(AlertDialogTypeLiteral)('alert-dialog')
    expect(result).toBe('alert-dialog')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(AlertDialogTypeLiteral)('other')).toThrow()
  })
})

describe('alertDialogFields', () => {
  test('decodes confirmLabel, cancelLabel, content and refuses an invalid confirmLabel', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(alertDialogFields))
    expect(
      decode({ confirmLabel: 'Delete', cancelLabel: 'Keep', content: 'Delete this record?' })
    ).toEqual({ confirmLabel: 'Delete', cancelLabel: 'Keep', content: 'Delete this record?' })
    expect(() => decode({ confirmLabel: false })).toThrow('at ["confirmLabel"]')
  })
})

describe('alert-dialog typed confirmation', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(alertDialogFields))

  test('decodes a confirmation text naming the reader’s own address', () => {
    expect(decode({ confirmText: '$session.email' }).confirmText).toBe('$session.email')
  })

  test('refuses an empty confirmation text', () => {
    expect(() => decode({ confirmText: '' })).toThrow('at ["confirmText"]')
  })
})
