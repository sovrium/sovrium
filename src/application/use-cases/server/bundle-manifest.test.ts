/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { bundleManifestSchema } from './bundle-manifest'

const CONFIG_SHA = 'a3f1c2d4e5b6978877665544332211009988776655443322110099aabbccddee'
const LOGO_SHA = '0f1e2d3c4b5a69788796a5b4c3d2e1f00112233445566778899aabbccddeeff0'

const validManifest = {
  format: 'sovrium-bundle',
  formatVersion: 1,
  engine: { minVersion: '0.32.0' },
  app: { name: '@atelier/crm', slug: 'atelier-crm' },
  configHash: CONFIG_SHA,
  createdAt: '2026-10-08T09:15:00.000Z',
  entries: [
    { path: 'project/app.json', sha256: CONFIG_SHA, size: 2048 },
    { path: 'public/logo.avif', sha256: LOGO_SHA, size: 5120 },
    { path: 'seed/clients.yaml', sha256: LOGO_SHA, size: 310 },
  ],
}

const decode = Schema.decodeUnknownSync(bundleManifestSchema)

const withPath = (path: string) => ({
  ...validManifest,
  entries: [...validManifest.entries, { path, sha256: LOGO_SHA, size: 1 }],
})

describe('bundleManifestSchema', () => {
  test('accepts a manifest with the config, a public file and a seed file', () => {
    expect(decode(validManifest).entries).toHaveLength(3)
  })

  test('accepts the optional containsDemoData flag and starter files, formatVersion still 1', () => {
    const decoded = decode({
      ...withPath('project/CLAUDE.md'),
      containsDemoData: true,
    })
    expect(decoded.containsDemoData).toBe(true)
    expect(decoded.formatVersion).toBe(1)
    expect(decode(validManifest).containsDemoData).toBeUndefined()
  })

  test('refuses a containsDemoData that is not a boolean', () => {
    expect(() => decode({ ...validManifest, containsDemoData: 'yes' })).toThrow()
  })

  test('accepts the reserved ed25519 signature', () => {
    const signed = {
      ...validManifest,
      signature: { keyId: 'cloud-2026', algorithm: 'ed25519', value: 'c2lnbmF0dXJl' },
    }
    expect(decode(signed).signature?.algorithm).toBe('ed25519')
  })

  test('reads the names of the variables the config requires, and still reads a manifest without them', () => {
    const declaring = { ...validManifest, requiredEnv: ['BREVO_API_KEY', 'HELLOASSO_CLIENT_ID'] }
    expect(decode(declaring).requiredEnv).toEqual(['BREVO_API_KEY', 'HELLOASSO_CLIENT_ID'])
    expect(decode(validManifest).requiredEnv).toBeUndefined()
  })

  test('refuses a required variable that is not a variable name', () => {
    expect(() => decode({ ...validManifest, requiredEnv: ['BREVO_API_KEY=xkeysib-1'] })).toThrow()
  })

  test('refuses another format or format version', () => {
    expect(() => decode({ ...validManifest, format: 'sovrium-backup' })).toThrow()
    expect(() => decode({ ...validManifest, formatVersion: 2 })).toThrow()
  })

  test('refuses an entry path that leaves the archive or sits outside the three trees', () => {
    expect(() => decode(withPath('public/../../etc/passwd'))).toThrow()
    expect(() => decode(withPath('/etc/passwd'))).toThrow()
    expect(() => decode(withPath('project/../app.json'))).toThrow()
    expect(() => decode(withPath('project/./templates/hello.html'))).toThrow()
    expect(() => decode(withPath('project/templates\\hello.html'))).toThrow()
    expect(() => decode(withPath('manifest.json'))).toThrow()
    expect(() => decode(withPath('assets/hello.html'))).toThrow()
    expect(() => decode(withPath('public//logo.avif'))).toThrow()
  })

  test('accepts a declared asset beside the config, under project/', () => {
    const decoded = decode(withPath('project/templates/hello.html'))
    expect(decoded.entries.map((entry) => entry.path)).toContain('project/templates/hello.html')
  })

  test('refuses an uppercase or short sha256 and a negative size', () => {
    expect(() => decode({ ...validManifest, configHash: CONFIG_SHA.toUpperCase() })).toThrow()
    expect(() => decode({ ...validManifest, configHash: 'abc123' })).toThrow()
    expect(() =>
      decode({
        ...validManifest,
        entries: [{ path: 'project/app.json', sha256: CONFIG_SHA, size: -1 }],
      })
    ).toThrow()
  })

  test('refuses a slug that is not URL-safe and an empty entry list', () => {
    expect(() => decode({ ...validManifest, app: { name: 'crm', slug: '@atelier/crm' } })).toThrow()
    expect(() => decode({ ...validManifest, entries: [] })).toThrow()
  })
})
