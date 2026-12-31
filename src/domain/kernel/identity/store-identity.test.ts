/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  areDifferentStores,
  DATABASE_STORE_IDENTITY,
  isStoreMark,
  isUnknownLocationStore,
  localLocationOf,
  localPathStoreIdentity,
  markStoreIdentity,
  providerOfStore,
  s3StoreIdentity,
  unknownLocationStore,
} from './store-identity'

const MARK_A = 'local:4f3e2d1c-0b9a-4876-9a5b-4c3d2e1f0a9b'
const MARK_B = 'local:8e7d6c5b-4a39-4281-8f7e-6d5c4b3a2918'

describe('the identity a store mark gives', () => {
  test('a mark is a local store named by an id, never by a path', () => {
    expect(isStoreMark(MARK_A)).toBe(true)
    expect(isStoreMark('local:/srv/uploads')).toBe(false)
    expect(isStoreMark('local:unknown-location')).toBe(false)
    expect(isStoreMark('s3:minio.example.com/files')).toBe(false)
    expect(isStoreMark(null)).toBe(false)
  })

  test('two identities are two stores only when both are marks and they differ', () => {
    expect(areDifferentStores(MARK_A, MARK_B)).toBe(true)
    expect(areDifferentStores(MARK_A, MARK_A)).toBe(false)
    expect(areDifferentStores(MARK_A, 'local:/srv/uploads')).toBe(false)
    expect(areDifferentStores('s3:old.example.com/files', 's3:new.example.com/files')).toBe(false)
    expect(areDifferentStores(MARK_A, null)).toBe(false)
  })

  test('a mark is named from a store id only', () => {
    expect<string | undefined>(markStoreIdentity(MARK_A.slice('local:'.length))).toBe(MARK_A)
    expect(markStoreIdentity('not-an-id')).toBeUndefined()
    expect(markStoreIdentity(MARK_A.slice('local:'.length).toUpperCase())).toBeUndefined()
  })
})

describe('s3StoreIdentity', () => {
  test('an endpoint carrying a key and a secret names only its host and port', () => {
    expect<string | undefined>(s3StoreIdentity('https://key:secret@host:9000/x?y', 'b')).toBe(
      's3:host:9000/b'
    )
  })

  test('carries the host and the bucket, never a credential, a path or a query', () => {
    const identity = s3StoreIdentity(
      'https://AKIA:s3cr3t@Minio.Example.com:443/prefix?X-Amz-Signature=abc',
      'files'
    )
    expect<string | undefined>(identity).toBe('s3:minio.example.com/files')
    expect(identity).not.toContain('s3cr3t')
    expect(identity).not.toContain('AKIA')
    expect(identity).not.toContain('Signature')
  })

  test('a different host, port or bucket is a different store', () => {
    const base = s3StoreIdentity('https://minio.example.com', 'files')
    expect(s3StoreIdentity('https://minio.example.com:9000', 'files')).not.toBe(base)
    expect(s3StoreIdentity('https://other.example.com', 'files')).not.toBe(base)
    expect(s3StoreIdentity('https://minio.example.com', 'archive')).not.toBe(base)
  })

  test('an endpoint that is not a URL names no host', () => {
    expect<string | undefined>(s3StoreIdentity('not a url', 'files')).toBe(
      's3:unparsed-endpoint/files'
    )
  })
})

describe('a local store by its folder', () => {
  test('is named by its resolved directory, which its name gives back', () => {
    const identity = localPathStoreIdentity('/srv/uploads')
    expect<string | undefined>(identity).toBe('local:/srv/uploads')
    expect(localLocationOf(identity)).toBe('/srv/uploads')
  })

  test('only a local store carries a location', () => {
    expect(localLocationOf(MARK_A)).toBe(MARK_A.slice('local:'.length))
    expect(localLocationOf('s3:minio.example.com/files')).toBeUndefined()
    expect(localLocationOf(DATABASE_STORE_IDENTITY)).toBeUndefined()
  })
})

describe('a debt whose store could not be named', () => {
  test('carries its provider and an unknown location', () => {
    expect<string | undefined>(unknownLocationStore('local')).toBe('local:unknown-location')
    expect<string | undefined>(unknownLocationStore('s3')).toBe('s3:unknown-location')
  })

  test('is told apart from every store a server can be configured with', () => {
    expect(isUnknownLocationStore(unknownLocationStore('s3'))).toBe(true)
    expect(isUnknownLocationStore(MARK_A)).toBe(false)
    expect(isUnknownLocationStore('local:/srv/uploads')).toBe(false)
    expect(isUnknownLocationStore(DATABASE_STORE_IDENTITY)).toBe(false)
  })
})

describe('providerOfStore', () => {
  test('is the part of the name before its first colon', () => {
    expect(providerOfStore(MARK_A)).toBe('local')
    expect(providerOfStore('s3:minio.example.com:9000/files')).toBe('s3')
    expect(providerOfStore(DATABASE_STORE_IDENTITY)).toBe('bytea')
  })
})
