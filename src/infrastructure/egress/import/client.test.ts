/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveImportBase } from './client'

const AIRTABLE = { tool: 'airtable', realBaseUrl: 'https://api.airtable.com' }

describe('resolveImportBase', () => {
  test('reaches the vendor without an override', () => {
    expect(resolveImportBase(AIRTABLE, undefined)).toEqual({
      ok: true,
      base: 'https://api.airtable.com',
    })
  })

  test('honours a loopback override under the tool segment', () => {
    expect(resolveImportBase(AIRTABLE, 'http://127.0.0.1:4567')).toEqual({
      ok: true,
      base: 'http://127.0.0.1:4567/airtable',
    })
    expect(resolveImportBase(AIRTABLE, 'http://localhost:9/')).toMatchObject({ ok: true })
  })

  test('refuses an override that is not loopback, since it would receive the token', () => {
    expect(resolveImportBase(AIRTABLE, 'https://evil.example')).toMatchObject({ ok: false })
    expect(resolveImportBase(AIRTABLE, 'https://127.0.0.1:443')).toMatchObject({ ok: false })
    expect(resolveImportBase(AIRTABLE, 'not a url')).toMatchObject({ ok: false })
  })
})
