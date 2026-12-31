/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { Schema } from 'effect'
import { SignatureFieldSchema } from './signature'

describe('SignatureFieldSchema', () => {
  it('decodes a minimal signature field', () => {
    const result = Schema.decodeSync(SignatureFieldSchema)({
      kind: 'signature',
      name: 'sig',
    })
    expect(result.kind).toBe('signature')
    expect(result.name).toBe('sig')
  })

  it.each(['1sig', 'sig!', 'has space'])('rejects invalid name pattern: %s', (name) => {
    expect(() => Schema.decodeSync(SignatureFieldSchema)({ kind: 'signature', name })).toThrow()
  })

  it('rejects wrong kind discriminator', () => {
    expect(() =>
      Schema.decodeUnknownSync(SignatureFieldSchema)({ kind: 'standalone', name: 'sig' })
    ).toThrow()
  })

  it('passes through commonFieldProps such as label and required', () => {
    const result = Schema.decodeSync(SignatureFieldSchema)({
      kind: 'signature',
      name: 'sig',
      label: 'Sign here',
      required: true,
    })
    expect(result.label).toBe('Sign here')
    expect(result.required).toBe(true)
  })

  it('accepts a statement and a binding to a column or to a flow signer', () => {
    const decode = Schema.decodeUnknownSync(SignatureFieldSchema)
    expect(
      decode({ kind: 'signature', name: 'sig', statement: 'I accept.', bind: { column: 'sig' } })
        .bind
    ).toEqual({ column: 'sig' })
    expect(
      decode({ kind: 'signature', name: 'sig', bind: { flow: 'nda', signer: 'client' } }).bind
    ).toEqual({ flow: 'nda', signer: 'client' })
  })

  it('refuses an empty statement and a binding with neither column nor flow', () => {
    const decode = Schema.decodeUnknownSync(SignatureFieldSchema)
    expect(() => decode({ kind: 'signature', name: 'sig', statement: '' })).toThrow()
    expect(() => decode({ kind: 'signature', name: 'sig', bind: {} })).toThrow()
  })
})
