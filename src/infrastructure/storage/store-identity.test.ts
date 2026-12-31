/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { recordedStoreIdentity } from '@/domain/kernel/identity/store-identity'
import {
  canonicalStoreIdentity,
  configuredStore,
  localFolderIdentity,
  localStoreIdentity,
  owingStoreOf,
} from './store-identity'
import { markText } from './store-mark'

let tempDir = ''

beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-store-identity-'))
  mkdirSync(join(tempDir, 'uploads'))
  symlinkSync(join(tempDir, 'uploads'), join(tempDir, 'linked'))
})

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true })
})

describe('localStoreIdentity', () => {
  test('every spelling of one directory names one store', () => {
    const direct = localStoreIdentity(join(tempDir, 'uploads'))
    expect(localStoreIdentity(`${join(tempDir, 'uploads')}/`)).toBe(direct)
    expect(localStoreIdentity(relative(process.cwd(), join(tempDir, 'uploads')))).toBe(direct)
    expect(localStoreIdentity(join(tempDir, 'linked'))).toBe(direct)
  })

  test('another directory is another store', () => {
    expect(localStoreIdentity(join(tempDir, 'other'))).not.toBe(
      localStoreIdentity(join(tempDir, 'uploads'))
    )
  })

  test('a directory not created yet names the store it will be once created', () => {
    const pending = join(tempDir, 'linked', 'later', 'storage')
    const before = localStoreIdentity(pending)
    expect<string>(before).toBe(
      `local:${join(realpathSync(join(tempDir, 'uploads')), 'later', 'storage')}`
    )
    mkdirSync(pending, { recursive: true })
    expect(localStoreIdentity(pending)).toBe(before)
  })
})

describe('canonicalStoreIdentity', () => {
  test('another spelling of a local directory names the store the server names', () => {
    const configured = localStoreIdentity(join(tempDir, 'uploads'))
    expect(canonicalStoreIdentity(`local:${join(tempDir, 'linked')}`)).toBe(configured)
    expect(canonicalStoreIdentity(`local:${join(tempDir, 'uploads')}/`)).toBe(configured)
    expect(canonicalStoreIdentity(`local:${join(tempDir, 'uploads', '..', 'uploads')}`)).toBe(
      configured
    )
  })

  test('an object store and a debt with no location come back unchanged', () => {
    expect(canonicalStoreIdentity('s3:minio.example.com/files')).toBe('s3:minio.example.com/files')
    expect(canonicalStoreIdentity('local:unknown-location')).toBe('local:unknown-location')
  })
})

describe('owingStoreOf', () => {
  const configured = {
    provider: 's3',
    identity: recordedStoreIdentity('s3:minio.example.com/files'),
  }

  test('a row of the configured provider is owed on the configured store', () => {
    expect(owingStoreOf('s3', configured)).toBe(configured.identity)
    expect(owingStoreOf('claim:s3:token:sent', configured)).toBe(configured.identity)
  })

  test('a row that recorded its store is owed there, whatever is configured', () => {
    expect(owingStoreOf('local', configured, 'local:/srv/old-uploads')).toBe(
      'local:/srv/old-uploads'
    )
    expect(owingStoreOf('s3', configured, 's3:old.example.com/files')).toBe(
      's3:old.example.com/files'
    )
    expect(owingStoreOf('s3', configured, null)).toBe(configured.identity)
  })

  test('a row of another provider is owed on an unknown location no store matches', () => {
    expect(owingStoreOf('local', configured)).toBe('local:unknown-location')
    expect(owingStoreOf('s3', undefined)).toBe('s3:unknown-location')
  })
})

describe('a local store known by its mark', () => {
  const mark = recordedStoreIdentity('local:6a5b4c3d-2e1f-4a0b-9c8d-7e6f5a4b3c2d')

  test('a folder with a mark is that store, under every path it is reached at', () => {
    const dir = join(tempDir, 'marked')
    mkdirSync(dir)
    writeFileSync(join(dir, '.sovrium-store'), markText(mark))
    symlinkSync(dir, join(tempDir, 'marked-link'))
    expect(localFolderIdentity(dir)).toBe(mark)
    expect(canonicalStoreIdentity(`local:${join(tempDir, 'marked-link')}`)).toBe(mark)
    expect(canonicalStoreIdentity(`local:${dir}/`)).toBe(mark)
  })

  test('a mark typed as it is printed comes back unchanged, never read as a path', () => {
    expect(canonicalStoreIdentity(mark)).toBe(mark)
  })

  test('the configured folder is named by its mark, and a mark that cannot be trusted names no store', () => {
    const env = { DATABASE_URL: '', STORAGE_PROVIDER: 'local' }
    expect(
      configuredStore({ ...env, STORAGE_LOCAL_DIRECTORY: join(tempDir, 'marked') })?.identity
    ).toBe(mark)
    const damaged = join(tempDir, 'damaged')
    mkdirSync(damaged)
    writeFileSync(join(damaged, '.sovrium-store'), 'not a store id\n')
    expect(localFolderIdentity(damaged)).toBeUndefined()
    expect(configuredStore({ ...env, STORAGE_LOCAL_DIRECTORY: damaged })).toBeUndefined()
  })
})
