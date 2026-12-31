/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  DESIGN_SYSTEM_BUNDLE_FORMAT,
  designSystemBundleFileQuerySchema,
  designSystemBundleFileSchema,
  designSystemBundleManifestSchema,
} from './bundle-manifest'

const SHA = 'a'.repeat(64)

const tokensFile = {
  path: 'tokens/base.tokens.json',
  mediaType: 'application/json',
  bytes: 4812,
  sha256: SHA,
  role: 'tokens',
}

const manifest = {
  format: DESIGN_SYSTEM_BUNDLE_FORMAT,
  version: 1,
  app: { name: 'acme-crm' },
  modes: ['light', 'dark'],
  files: [
    { ...tokensFile },
    { ...tokensFile, path: 'tokens/dark.tokens.json' },
    { path: 'css/theme.css', mediaType: 'text/css', bytes: 2104, sha256: SHA, role: 'css' },
    {
      path: 'fonts/geist.woff2',
      mediaType: 'font/woff2',
      bytes: 31_000,
      sha256: SHA,
      role: 'font',
    },
  ],
  adapters: [],
}

describe('designSystemBundleFileSchema', () => {
  test('accepts a file measured from its bytes', () => {
    expect(decodeSafe(designSystemBundleFileSchema)(tokensFile).success).toBe(true)
  })

  test('refuses a path that climbs out of the bundle', () => {
    for (const path of ['../app.ts', 'tokens/../../app.ts', '/etc/passwd', 'tokens/..']) {
      expect(decodeSafe(designSystemBundleFileSchema)({ ...tokensFile, path }).success).toBe(false)
    }
  })

  test('refuses a Windows separator, so one string addresses the file everywhere', () => {
    expect(
      decodeSafe(designSystemBundleFileSchema)({ ...tokensFile, path: 'tokens\\base.json' }).success
    ).toBe(false)
  })

  test('refuses a digest that is not a lower-case SHA-256', () => {
    for (const sha256 of ['A'.repeat(64), 'a'.repeat(63), 'sha256-abc']) {
      expect(decodeSafe(designSystemBundleFileSchema)({ ...tokensFile, sha256 }).success).toBe(
        false
      )
    }
  })

  test('refuses a negative or fractional size', () => {
    for (const bytes of [-1, 12.5]) {
      expect(decodeSafe(designSystemBundleFileSchema)({ ...tokensFile, bytes }).success).toBe(false)
    }
  })

  test('refuses an unknown role', () => {
    expect(
      decodeSafe(designSystemBundleFileSchema)({ ...tokensFile, role: 'secrets' }).success
    ).toBe(false)
  })
})

describe('designSystemBundleManifestSchema', () => {
  test('accepts a bundle carrying both modes and no adapter', () => {
    expect(decodeSafe(designSystemBundleManifestSchema)(manifest).success).toBe(true)
  })

  test('refuses another format or layout version', () => {
    const schema = decodeSafe(designSystemBundleManifestSchema)
    expect(schema({ ...manifest, format: 'tokens-studio' }).success).toBe(false)
    expect(schema({ ...manifest, version: 2 }).success).toBe(false)
  })

  test('refuses a mode the app does not paint', () => {
    expect(
      decodeSafe(designSystemBundleManifestSchema)({ ...manifest, modes: ['light', 'sepia'] })
        .success
    ).toBe(false)
  })

  test('refuses an extra key, so nothing can ride along unannounced', () => {
    expect(
      decodeSafe(designSystemBundleManifestSchema)({ ...manifest, env: { STRIPE_KEY: 'x' } })
        .success
    ).toBe(false)
  })
})

describe('designSystemBundleFileQuerySchema', () => {
  test('accepts one path', () => {
    expect(decodeSafe(designSystemBundleFileQuerySchema)({ path: 'css/theme.css' }).success).toBe(
      true
    )
  })

  test('refuses a missing path', () => {
    expect(decodeSafe(designSystemBundleFileQuerySchema)({}).success).toBe(false)
  })
})

describe('the page role', () => {
  test('a page file of a bundle exported with its pages is listed with role page', () => {
    const pageFile = {
      path: 'pages/dashboard.tree.json',
      mediaType: 'application/json',
      bytes: 2048,
      sha256: SHA,
      role: 'page',
    }
    expect(decodeSafe(designSystemBundleFileSchema)(pageFile).success).toBe(true)
  })
})
