/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { omitUndefinedKeys } from '@/domain/kernel/config-parsing/undefined-keys'
import { ActionRefSchema } from './ref'

describe('ActionRefSchema', () => {
  test('should accept valid action ref', () => {
    const input = { name: 'notify', type: 'ref', $ref: 'send-slack-message' }
    const result = Schema.decodeUnknownSync(ActionRefSchema)(input)
    expect(result.type).toBe('ref')
    expect(result.$ref).toBe('send-slack-message')
  })

  test('should accept with $vars', () => {
    const input = {
      name: 'notify',
      type: 'ref',
      $ref: 'send-email',
      $vars: { recipient: 'admin@example.com', subject: 'Alert' },
    }
    const result = Schema.decodeUnknownSync(ActionRefSchema)(input)
    expect(result.$vars).toEqual({ recipient: 'admin@example.com', subject: 'Alert' })
  })

  test('should reject $ref starting with uppercase', () => {
    const input = { name: 'step', type: 'ref', $ref: 'SendEmail' }
    expect(() => Schema.decodeUnknownSync(ActionRefSchema)(input)).toThrow()
  })

  test('should reject $ref with spaces', () => {
    const input = { name: 'step', type: 'ref', $ref: 'send email' }
    expect(() => Schema.decodeUnknownSync(ActionRefSchema)(input)).toThrow()
  })

  test('should reject missing $ref', () => {
    const input = { name: 'step', type: 'ref' }
    expect(() => Schema.decodeUnknownSync(ActionRefSchema)(input)).toThrow()
  })
})

// A key holding `undefined` in a TypeScript config means "not written", so it
// gets the default. The config pipeline removes such keys before decoding
// (`omitUndefinedKeys`, called by `decodeAppConfigObject`); the schema alone
// refuses a present `undefined`, under Effect 4.1 and 4.2 alike. The last case
// pins that, so a change of either half is seen here first.
describe('ActionRefSchema — the type default', () => {
  const decode = Schema.decodeUnknownSync(ActionRefSchema)
  const base = { name: 'notify', $ref: 'send-email' }

  test('an omitted type decodes to ref', () => {
    expect(decode(base).type).toBe('ref')
  })

  test('an explicit type is kept', () => {
    expect(decode({ ...base, type: 'ref' }).type).toBe('ref')
  })

  test('a type set to undefined is read as omitted and decodes to ref', () => {
    expect(decode(omitUndefinedKeys({ ...base, type: undefined })).type).toBe('ref')
  })

  test('the bare schema refuses a present undefined, which the pipeline removes first', () => {
    expect(() => decode({ ...base, type: undefined })).toThrow()
  })
})
