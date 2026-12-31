/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DialogTypeLiteral, dialogFields } from './dialog'

describe('DialogTypeLiteral', () => {
  test('decodes the literal value "dialog"', () => {
    const result = Schema.decodeSync(DialogTypeLiteral)('dialog')
    expect(result).toBe('dialog')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(DialogTypeLiteral)('alert-dialog')).toThrow()
  })
})

describe('dialogFields', () => {
  test('decodes title and description, and refuses hydrate: every dialog mounts as an island', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(dialogFields))
    expect(decode({ title: 'Invite a member', description: 'They get an email.' })).toEqual({
      title: 'Invite a member',
      description: 'They get an email.',
    })
    expect(() => decode({ hydrate: false }, { onExcessProperty: 'error' })).toThrow()
  })
})
