/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { PAGE_SIDECARS_FORMAT, pageSidecarsManifestSchema } from './page-sidecars-manifest'

const manifest = {
  format: PAGE_SIDECARS_FORMAT,
  version: 1,
  pages: [
    {
      page: 'dashboard',
      module: 'config/pages/dashboard.ts',
      sidecar: 'config/pages/dashboard.page.json',
      exists: false,
    },
    { page: 'home', sidecar: 'home.page.json', exists: true },
  ],
}

describe('pageSidecarsManifestSchema', () => {
  test('decodes a page owned by a module and a page declared inline', () => {
    expect(decodeSafe(pageSidecarsManifestSchema)(manifest).success).toBe(true)
  })

  test('refuses a sidecar path that climbs out of the config folder or is absolute', () => {
    for (const sidecar of ['../dashboard.page.json', '/etc/dashboard.page.json']) {
      const climbing = { ...manifest, pages: [{ ...manifest.pages[1], sidecar }] }
      expect(decodeSafe(pageSidecarsManifestSchema)(climbing).success).toBe(false)
    }
  })

  test('refuses a sidecar that is not a .page.json file', () => {
    const typescript = { ...manifest, pages: [{ ...manifest.pages[1], sidecar: 'home.ts' }] }
    expect(decodeSafe(pageSidecarsManifestSchema)(typescript).success).toBe(false)
  })
})
