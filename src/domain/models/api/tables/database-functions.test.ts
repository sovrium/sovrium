/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  databaseFunctionCallRequestSchema,
  databaseFunctionCallResponseSchema,
} from './database-functions'

const decode = (input: unknown) =>
  Schema.decodeUnknownResult(databaseFunctionCallResponseSchema)(input)

describe('database function call wire schemas', () => {
  test('the request is an object of arguments by name', () => {
    expect(Schema.decodeResult(databaseFunctionCallRequestSchema)({ customer: 1 })._tag).toBe(
      'Success'
    )
    expect(Schema.decodeUnknownResult(databaseFunctionCallRequestSchema)([1])._tag).toBe('Failure')
  })

  test('the answer is one value or rows', () => {
    expect(decode({ result: 200 })._tag).toBe('Success')
    expect(decode({ rows: [{ num: 1 }], truncated: false })._tag).toBe('Success')
    expect(decode({ rows: [{ num: 1 }] })._tag).toBe('Failure')
  })
})
