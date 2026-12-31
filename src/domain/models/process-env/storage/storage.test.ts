/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect, beforeEach, afterEach } from 'bun:test'
import { Schema } from 'effect'
import { defaultUploadsDir } from '../data-dir'
import {
  S3StorageEnvSchema,
  LocalStorageEnvSchema,
  ByteaStorageEnvSchema,
  StorageEnvSchema,
  parseStorageEnvConfig,
  validateStorageSizeLimits,
} from './storage'

describe('StorageEnvSchema', () => {
  describe('S3StorageEnvSchema', () => {
    test('should accept valid S3 configuration', () => {
      const config = {
        provider: 's3' as const,
        endpoint: 'https://s3.amazonaws.com',
        bucket: 'my-bucket',
        region: 'us-east-1',
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        secretAccessKey: 'wJalrXUtnFEMI/K7MDENG',
        forcePathStyle: false,
      }
      const result = Schema.decodeSync(S3StorageEnvSchema)(config)
      expect(result.provider).toBe('s3')
      expect(result.bucket).toBe('my-bucket')
    })

    test('should reject S3 config with missing bucket', () => {
      const config = {
        provider: 's3' as const,
        endpoint: 'https://s3.amazonaws.com',
        region: 'us-east-1',
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        secretAccessKey: 'wJalrXUtnFEMI/K7MDENG',
        forcePathStyle: false,
      }
      expect(() => Schema.decodeUnknownSync(S3StorageEnvSchema)(config)).toThrow()
    })

    test('should reject S3 config with invalid endpoint', () => {
      const config = {
        provider: 's3' as const,
        endpoint: 'not-a-url',
        bucket: 'my-bucket',
        region: 'us-east-1',
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        secretAccessKey: 'wJalrXUtnFEMI/K7MDENG',
        forcePathStyle: false,
      }
      expect(() => Schema.decodeSync(S3StorageEnvSchema)(config)).toThrow()
    })

    test('should accept MinIO-style config with forcePathStyle', () => {
      const config = {
        provider: 's3' as const,
        endpoint: 'http://localhost:9000',
        bucket: 'test-bucket',
        region: 'us-east-1',
        accessKeyId: 'minioadmin',
        secretAccessKey: 'minioadmin',
        forcePathStyle: true,
      }
      const result = Schema.decodeSync(S3StorageEnvSchema)(config)
      expect(result.forcePathStyle).toBe(true)
    })
  })

  describe('LocalStorageEnvSchema', () => {
    test('should accept valid local configuration', () => {
      const config = { provider: 'local' as const, directory: './uploads' }
      const result = Schema.decodeSync(LocalStorageEnvSchema)(config)
      expect(result.provider).toBe('local')
      expect(result.directory).toBe('./uploads')
    })

    test('should reject local config with empty directory', () => {
      const config = { provider: 'local' as const, directory: '' }
      expect(() => Schema.decodeSync(LocalStorageEnvSchema)(config)).toThrow()
    })
  })

  describe('ByteaStorageEnvSchema', () => {
    test('should accept valid bytea configuration', () => {
      const config = { provider: 'bytea' as const }
      const result = Schema.decodeSync(ByteaStorageEnvSchema)(config)
      expect(result.provider).toBe('bytea')
    })
  })

  describe('StorageEnvSchema (union)', () => {
    test('should accept S3 config via union', () => {
      const config = {
        provider: 's3' as const,
        endpoint: 'https://s3.amazonaws.com',
        bucket: 'my-bucket',
        region: 'us-east-1',
        accessKeyId: 'key',
        secretAccessKey: 'secret',
        forcePathStyle: false,
      }
      const result = Schema.decodeSync(StorageEnvSchema)(config)
      expect(result.provider).toBe('s3')
    })

    test('should accept local config via union', () => {
      const config = { provider: 'local' as const, directory: './uploads' }
      const result = Schema.decodeSync(StorageEnvSchema)(config)
      expect(result.provider).toBe('local')
    })

    test('should accept bytea config via union', () => {
      const config = { provider: 'bytea' as const }
      const result = Schema.decodeSync(StorageEnvSchema)(config)
      expect(result.provider).toBe('bytea')
    })

    test('should reject unknown provider', () => {
      const config = { provider: 'ftp' }
      expect(() => Schema.decodeUnknownSync(StorageEnvSchema)(config)).toThrow()
    })
  })

  describe('parseStorageEnvConfig — env name unification', () => {
    const S3_KEYS = [
      'STORAGE_S3_ENDPOINT',
      'STORAGE_S3_BUCKET',
      'STORAGE_S3_REGION',
      'STORAGE_S3_ACCESS_KEY_ID',
      'STORAGE_S3_SECRET_ACCESS_KEY',
      'STORAGE_S3_FORCE_PATH_STYLE',
      'S3_ENDPOINT',
      'S3_BUCKET',
      'S3_REGION',
      'S3_ACCESS_KEY_ID',
      'S3_SECRET_ACCESS_KEY',
      'S3_FORCE_PATH_STYLE',
      'STORAGE_PROVIDER',
    ] as const

    const saved: Record<string, string | undefined> = {}

    beforeEach(() => {
      for (const k of S3_KEYS) {
        saved[k] = process.env[k]
        delete process.env[k]
      }
    })

    afterEach(() => {
      for (const k of S3_KEYS) {
        if (saved[k] === undefined) delete process.env[k]
        else process.env[k] = saved[k]
      }
    })

    test('reads canonical STORAGE_S3_* names', () => {
      process.env.STORAGE_PROVIDER = 's3'
      process.env.STORAGE_S3_ENDPOINT = 'http://minio:9000'
      process.env.STORAGE_S3_BUCKET = 'mybucket'
      process.env.STORAGE_S3_ACCESS_KEY_ID = 'key'
      process.env.STORAGE_S3_SECRET_ACCESS_KEY = 'secret'
      process.env.STORAGE_S3_FORCE_PATH_STYLE = 'true'

      const config = parseStorageEnvConfig(process.env)
      expect(config?.provider).toBe('s3')
      if (config?.provider === 's3') {
        expect(config.bucket).toBe('mybucket')
        expect(config.endpoint).toBe('http://minio:9000')
        expect(config.region).toBe('us-east-1')
        expect(config.forcePathStyle).toBe(true)
      }
    })

    // The retired `S3_*` aliases are inert, not read as a fallback: a
    // deployment setting only those names does not silently get a
    // HALF-configured store, it fails to start. Asserting the throw rather
    // than "bucket is undefined" is the point — a silent partial config is the
    // failure mode this prevents.
    test('ignores the retired bare S3_* names entirely', () => {
      process.env.STORAGE_PROVIDER = 's3'
      process.env.S3_ENDPOINT = 'http://minio:9000'
      process.env.S3_BUCKET = 'legacybucket'
      process.env.S3_ACCESS_KEY_ID = 'key'
      process.env.S3_SECRET_ACCESS_KEY = 'secret'
      process.env.S3_FORCE_PATH_STYLE = 'true'

      expect(() => parseStorageEnvConfig(process.env)).toThrow()
    })

    // Control for the test above: the SAME deployment written with the
    // canonical names is accepted, so the throw is attributable to the name and
    // not to some other part of the fixture.
    test('accepts the same deployment written with canonical names', () => {
      process.env.STORAGE_PROVIDER = 's3'
      process.env.STORAGE_S3_ENDPOINT = 'http://minio:9000'
      process.env.STORAGE_S3_BUCKET = 'legacybucket'
      process.env.STORAGE_S3_ACCESS_KEY_ID = 'key'
      process.env.STORAGE_S3_SECRET_ACCESS_KEY = 'secret'
      process.env.STORAGE_S3_FORCE_PATH_STYLE = 'true'

      const config = parseStorageEnvConfig(process.env)
      if (config?.provider === 's3') expect(config.bucket).toBe('legacybucket')
    })
  })

  describe('parseStorageEnvConfig — dialect-aware default (no STORAGE_PROVIDER)', () => {
    // STORAGE_PROVIDER, DATABASE_URL, STORAGE_LOCAL_DIRECTORY and SOVRIUM_DATA_DIR
    // all influence the no-provider default; save/restore the full set per test.
    const KEYS = [
      'STORAGE_PROVIDER',
      'DATABASE_URL',
      'STORAGE_LOCAL_DIRECTORY',
      'SOVRIUM_DATA_DIR',
    ] as const
    const saved: Record<string, string | undefined> = {}

    beforeEach(() => {
      for (const k of KEYS) {
        saved[k] = process.env[k]
        delete process.env[k]
      }
    })

    afterEach(() => {
      for (const k of KEYS) {
        if (saved[k] === undefined) delete process.env[k]
        else process.env[k] = saved[k]
      }
    })

    test('PostgreSQL dialect (DATABASE_URL set) → bytea auto-fallback', () => {
      process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/sovrium'
      const config = parseStorageEnvConfig(process.env)
      expect(config?.provider).toBe('bytea')
    })

    test('SQLite dialect (no DATABASE_URL) → local filesystem under the data dir', () => {
      const config = parseStorageEnvConfig(process.env)
      expect(config?.provider).toBe('local')
      if (config?.provider === 'local') {
        expect(config.directory).toBe(defaultUploadsDir(process.env))
      }
    })

    test('SQLite dialect honors SOVRIUM_DATA_DIR for the storage default', () => {
      process.env.SOVRIUM_DATA_DIR = './mydata'
      const config = parseStorageEnvConfig(process.env)
      expect(config?.provider).toBe('local')
      if (config?.provider === 'local') {
        expect(config.directory).toBe(defaultUploadsDir(process.env))
        expect(config.directory.endsWith('/mydata/storage')).toBe(true)
      }
    })

    test('SQLite dialect honors STORAGE_LOCAL_DIRECTORY override', () => {
      process.env.STORAGE_LOCAL_DIRECTORY = '/var/data/sovrium-files'
      const config = parseStorageEnvConfig(process.env)
      expect(config?.provider).toBe('local')
      if (config?.provider === 'local') {
        expect(config.directory).toBe('/var/data/sovrium-files')
      }
    })

    test('SQLite dialect with a file: DATABASE_URL still defaults storage to local', () => {
      process.env.DATABASE_URL = 'file:./data/app.db'
      const config = parseStorageEnvConfig(process.env)
      expect(config?.provider).toBe('local')
    })

    test('explicit bytea on PostgreSQL keeps files in the database', () => {
      process.env.STORAGE_PROVIDER = 'bytea'
      process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/sovrium'
      expect(parseStorageEnvConfig(process.env)).toEqual({ provider: 'bytea' })
    })

    test('explicit bytea on SQLite is refused, naming the variable and PostgreSQL', () => {
      process.env.STORAGE_PROVIDER = 'bytea'
      expect(() => parseStorageEnvConfig(process.env)).toThrow(
        'STORAGE_PROVIDER=bytea keeps files in PostgreSQL; set DATABASE_URL to a PostgreSQL database, or use STORAGE_PROVIDER=local.'
      )
    })

    test('explicit bytea on a file: SQLite URL is refused too', () => {
      process.env.STORAGE_PROVIDER = 'bytea'
      process.env.DATABASE_URL = 'file:./data/app.db'
      expect(() => parseStorageEnvConfig(process.env)).toThrow(/STORAGE_PROVIDER=bytea/)
    })

    test.each(['s4', 'S3', 'database', 'filesystem', ' local'])(
      'an unknown value %p is refused, naming it and the accepted values',
      (value) => {
        process.env.STORAGE_PROVIDER = value
        process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/sovrium'
        expect(() => parseStorageEnvConfig(process.env)).toThrow(
          `STORAGE_PROVIDER=${value} is not a storage backend; use s3, local or bytea, or leave it unset.`
        )
      }
    )

    test('an empty value is unset: the default follows the dialect', () => {
      process.env.STORAGE_PROVIDER = ''
      process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/sovrium'
      expect(parseStorageEnvConfig(process.env)?.provider).toBe('bytea')
    })

    test('local without a directory is still refused', () => {
      process.env.STORAGE_PROVIDER = 'local'
      expect(() => parseStorageEnvConfig(process.env)).toThrow(/STORAGE_LOCAL_DIRECTORY/)
    })

    test('local with a directory is honoured', () => {
      process.env.STORAGE_PROVIDER = 'local'
      process.env.STORAGE_LOCAL_DIRECTORY = '/var/data/sovrium-files'
      expect(parseStorageEnvConfig(process.env)).toEqual({
        provider: 'local',
        directory: '/var/data/sovrium-files',
      })
    })
  })

  describe('validateStorageSizeLimits', () => {
    const SIZE_KEYS = ['STORAGE_MAX_FILE_SIZE', 'STORAGE_MAX_TOTAL_SIZE'] as const
    const savedSize: Record<string, string | undefined> = {}

    beforeEach(() => {
      for (const k of SIZE_KEYS) {
        savedSize[k] = process.env[k]
        delete process.env[k]
      }
    })

    afterEach(() => {
      for (const k of SIZE_KEYS) {
        if (savedSize[k] === undefined) delete process.env[k]
        else process.env[k] = savedSize[k]
      }
    })

    test('passes when both env vars are unset', () => {
      expect(() => validateStorageSizeLimits(process.env)).not.toThrow()
    })

    test('passes for positive integer values', () => {
      process.env.STORAGE_MAX_FILE_SIZE = '10485760'
      process.env.STORAGE_MAX_TOTAL_SIZE = '2097152'
      expect(() => validateStorageSizeLimits(process.env)).not.toThrow()
    })

    test('throws naming STORAGE_MAX_FILE_SIZE for a negative value', () => {
      process.env.STORAGE_MAX_FILE_SIZE = '-100'
      expect(() => validateStorageSizeLimits(process.env)).toThrow(/STORAGE_MAX_FILE_SIZE/)
    })

    test('throws naming STORAGE_MAX_TOTAL_SIZE for a non-numeric value', () => {
      process.env.STORAGE_MAX_TOTAL_SIZE = 'not-a-number'
      expect(() => validateStorageSizeLimits(process.env)).toThrow(/STORAGE_MAX_TOTAL_SIZE/)
    })

    test('throws for a zero value', () => {
      process.env.STORAGE_MAX_FILE_SIZE = '0'
      expect(() => validateStorageSizeLimits(process.env)).toThrow(/STORAGE_MAX_FILE_SIZE/)
    })

    test('throws for a non-integer (fractional) value', () => {
      process.env.STORAGE_MAX_TOTAL_SIZE = '10.5'
      expect(() => validateStorageSizeLimits(process.env)).toThrow(/STORAGE_MAX_TOTAL_SIZE/)
    })

    test('treats an empty string as unset (no throw)', () => {
      process.env.STORAGE_MAX_FILE_SIZE = ''
      expect(() => validateStorageSizeLimits(process.env)).not.toThrow()
    })
  })
})
