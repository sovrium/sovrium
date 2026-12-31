/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { storagePublicAddressOf } from './storage-public-address'

const s3 = {
  STORAGE_PROVIDER: 's3',
  STORAGE_S3_ENDPOINT: 'https://s3.eu-west-3.amazonaws.com',
  STORAGE_S3_BUCKET: 'atelier-files',
}

describe('storagePublicAddressOf', () => {
  test('the bucket under the endpoint host, or the endpoint itself in path style', () => {
    expect(storagePublicAddressOf(s3)).toBe('https://atelier-files.s3.eu-west-3.amazonaws.com')
    expect(storagePublicAddressOf({ ...s3, STORAGE_S3_FORCE_PATH_STYLE: 'true' })).toBe(
      'https://s3.eu-west-3.amazonaws.com'
    )
    expect(
      storagePublicAddressOf({ ...s3, STORAGE_S3_ENDPOINT: 'https://minio.example.com:9000/' })
    ).toBe('https://atelier-files.minio.example.com:9000')
  })

  test('nothing for files the server keeps, or an endpoint that does not parse', () => {
    expect(storagePublicAddressOf({})).toBeUndefined()
    expect(storagePublicAddressOf({ STORAGE_PROVIDER: 'local' })).toBeUndefined()
    expect(storagePublicAddressOf({ ...s3, STORAGE_S3_ENDPOINT: 'not an address' })).toBeUndefined()
    expect(storagePublicAddressOf({ ...s3, STORAGE_S3_BUCKET: '' })).toBeUndefined()
  })
})
