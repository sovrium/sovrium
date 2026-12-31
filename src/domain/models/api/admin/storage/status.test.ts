/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { storageStatusResponseSchema } from './status'

describe('storageStatusResponseSchema', () => {
  test('accepts an S3 response with all fields populated', () => {
    const input = {
      provider: 's3',
      region: 'eu-west-3',
      bucket: 'my-app-bucket',
      endpoint: 'https://s3.eu-west-3.amazonaws.com',
      forcePathStyle: false,
    }
    const result = decodeOrThrow(storageStatusResponseSchema)(input)
    expect(result.provider).toBe('s3')
    expect(result.region).toBe('eu-west-3')
    expect(result.bucket).toBe('my-app-bucket')
    expect(result.forcePathStyle).toBe(false)
  })

  test('accepts an S3 response with only provider (defaults applied at endpoint level)', () => {
    const input = { provider: 's3' }
    const result = decodeOrThrow(storageStatusResponseSchema)(input)
    expect(result.provider).toBe('s3')
    expect(result.region).toBeUndefined()
    expect(result.bucket).toBeUndefined()
  })

  test('accepts a local response with directory', () => {
    const input = { provider: 'local', directory: '/var/lib/sovrium/uploads' }
    const result = decodeOrThrow(storageStatusResponseSchema)(input)
    expect(result.provider).toBe('local')
    expect(result.directory).toBe('/var/lib/sovrium/uploads')
  })

  test('accepts a bytea response with only provider', () => {
    const input = { provider: 'bytea' }
    const result = decodeOrThrow(storageStatusResponseSchema)(input)
    expect(result.provider).toBe('bytea')
    expect(result.bucket).toBeUndefined()
    expect(result.directory).toBeUndefined()
  })

  test('rejects "disabled": file storage always resolves to a provider', () => {
    expect(() => decodeOrThrow(storageStatusResponseSchema)({ provider: 'disabled' })).toThrow()
  })

  test('rejects an unknown provider value', () => {
    expect(() => decodeOrThrow(storageStatusResponseSchema)({ provider: 'azure' })).toThrow()
  })

  test('rejects an empty object (provider is required)', () => {
    expect(() => decodeOrThrow(storageStatusResponseSchema)({})).toThrow()
  })
})
