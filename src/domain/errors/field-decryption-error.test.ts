/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fieldDecryptionError } from './field-decryption-error'

describe('fieldDecryptionError', () => {
  test('names the table, the field and the reason', () => {
    const error = fieldDecryptionError('app_env', 'secret_value', 'key')
    expect(error._tag).toBe('FieldDecryptionError')
    expect(error.message).toContain('app_env.secret_value')
    expect(error.message).toContain('another key')
    expect(error.reason).toBe('key')
  })

  test('gives each reason its own wording', () => {
    const messages = (['key', 'tag', 'plaintext'] as const).map(
      (reason) => fieldDecryptionError('t', 'f', reason).message
    )
    expect(new Set(messages).size).toBe(3)
  })
})
