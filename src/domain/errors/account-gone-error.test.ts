/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ACCOUNT_GONE_MESSAGE, AccountGoneError, accountGoneIn } from './account-gone-error'
import { DatabaseError } from './database-error'

describe('AccountGoneError', () => {
  test('is an Error carrying its tag, its name and the one sentence', () => {
    const error = new AccountGoneError()

    expect(error).toBeInstanceOf(Error)
    expect(error._tag).toBe('AccountGoneError')
    expect(error.name).toBe('AccountGoneError')
    expect(error.message).toBe(ACCOUNT_GONE_MESSAGE)
    expect(error.cause).toBeUndefined()
  })
})

describe('accountGoneIn', () => {
  test('finds it on its own and under every wrapper a write road adds', () => {
    const gone = new AccountGoneError()

    expect(accountGoneIn(gone)).toBe(true)
    expect(accountGoneIn(new DatabaseError('Failed to create a record', gone))).toBe(true)
    expect(accountGoneIn({ cause: new DatabaseError('Failed to save', gone) })).toBe(true)
  })

  test('is false for any other failure', () => {
    expect(accountGoneIn(new DatabaseError('Failed to create a record', new Error('disk')))).toBe(
      false
    )
    expect(accountGoneIn(new Error(ACCOUNT_GONE_MESSAGE))).toBe(false)
    expect(accountGoneIn(undefined)).toBe(false)
  })
})
