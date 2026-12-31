/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { defaultArchiveName, isRestorableEntry, parseBackupManifest } from './backup-manifest'

const manifest = {
  format: 'sovrium-backup',
  formatVersion: 1,
  engineVersion: '0.29.1',
  createdAt: '2026-10-06T08:30:00.000Z',
  app: { name: 'atelier-marceau', config: 'project/app.yaml' },
  database: { dialect: 'sqlite', path: 'database/database.db' },
  encryptionKey: { source: 'file', path: 'encryption-key' },
  storage: { provider: 'local', path: 'storage/' },
  excluded: [{ path: '.env', reason: 'secrets stay in your own secret store' }],
  files: [
    { path: 'database/database.db', size: 4096, sha256: 'a'.repeat(64) },
    { path: 'project/config/tables.yaml', size: 12, sha256: 'b'.repeat(64) },
  ],
}

const bytesOf = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value))

describe('isRestorableEntry', () => {
  test('accepts the fixed entries and paths under the two prefixes', () => {
    expect(isRestorableEntry('database/database.db')).toBe(true)
    expect(isRestorableEntry('database/dump.sql')).toBe(true)
    expect(isRestorableEntry('encryption-key')).toBe(true)
    expect(isRestorableEntry('project/config/tables.yaml')).toBe(true)
    expect(isRestorableEntry('storage/invoices/facture.txt')).toBe(true)
  })

  test('reads a file carried from a shared folder, named by its folder, and nothing climbing out', () => {
    expect(isRestorableEntry('shared/brand-kit/design.yaml')).toBe(true)
    expect(isRestorableEntry('shared/brand-kit/tokens/colors.yaml')).toBe(true)
    expect(isRestorableEntry('shared/design.yaml')).toBe(false)
    expect(isRestorableEntry('shared/brand-kit/../../etc/passwd')).toBe(false)
  })

  test('refuses a path that climbs out, starts at the root, or names nothing known', () => {
    expect(isRestorableEntry('project/../../etc/passwd')).toBe(false)
    expect(isRestorableEntry('/etc/passwd')).toBe(false)
    expect(isRestorableEntry('project/')).toBe(false)
    expect(isRestorableEntry('photos/plage.txt')).toBe(false)
    expect(isRestorableEntry('storage/a\\b')).toBe(false)
  })
})

describe('parseBackupManifest', () => {
  test('reads a manifest in the documented shape', () => {
    expect(parseBackupManifest(bytesOf(manifest))?.app.name).toBe('atelier-marceau')
  })

  test('reads an environment-supplied key and a listed-only storage', () => {
    const parsed = parseBackupManifest(
      bytesOf({
        ...manifest,
        encryptionKey: {
          source: 'environment',
          variable: 'SOVRIUM_ENCRYPTION_KEY',
          included: false,
        },
        storage: { provider: 's3', bucket: 'atelier-files', files: 12, included: false },
      })
    )
    expect(parsed?.storage).toEqual({
      provider: 's3',
      bucket: 'atelier-files',
      files: 12,
      included: false,
    })
  })

  test('refuses missing bytes, broken JSON, a foreign format and an unsafe entry', () => {
    expect(parseBackupManifest(undefined)).toBeUndefined()
    expect(parseBackupManifest(new TextEncoder().encode('{not json'))).toBeUndefined()
    expect(parseBackupManifest(bytesOf({ ...manifest, format: 'other-tool' }))).toBeUndefined()
    expect(
      parseBackupManifest(
        bytesOf({ ...manifest, files: [{ path: 'project/../x', size: 1, sha256: 'c' }] })
      )
    ).toBeUndefined()
  })
})

describe('defaultArchiveName', () => {
  test('dates the file on the local clock, zero-padded', () => {
    expect(defaultArchiveName('atelier-marceau', new Date(2026, 9, 6, 8, 5, 9))).toBe(
      'sovrium-backup-atelier-marceau-20261006-080509.tar.gz'
    )
  })

  test('reduces the app name to file-name characters', () => {
    expect(defaultArchiveName('Atelier / Marceau', new Date(2026, 0, 1, 0, 0, 0))).toBe(
      'sovrium-backup-Atelier-Marceau-20260101-000000.tar.gz'
    )
    expect(defaultArchiveName('///', new Date(2026, 0, 1, 0, 0, 0))).toBe(
      'sovrium-backup-app-20260101-000000.tar.gz'
    )
  })
})
