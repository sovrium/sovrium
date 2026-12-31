/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  IMPORT_DOMAINS,
  IMPORT_FETCH_SOURCES,
  IMPORT_SOURCE_TOOLS,
  findFetchSource,
} from './import-source'

describe('IMPORT_FETCH_SOURCES', () => {
  test('every scheme is unique and names a known tool', () => {
    const schemes = IMPORT_FETCH_SOURCES.map((source) => source.scheme)
    expect(new Set(schemes).size).toBe(schemes.length)
    for (const source of IMPORT_FETCH_SOURCES) expect(IMPORT_SOURCE_TOOLS).toContain(source.tool)
  })

  test('a default token variable is an upper-case env name, never a value', () => {
    for (const source of IMPORT_FETCH_SOURCES) expect(source.tokenEnv).toMatch(/^[A-Z][A-Z0-9_]*$/)
  })

  test('the export-only tools have no fetch source', () => {
    const fetched = new Set(IMPORT_FETCH_SOURCES.map((source) => source.tool))
    for (const tool of [
      'csv',
      'xlsx',
      'zapier',
      'zapier-tables',
      'retool-workflows',
      'retool-classic',
      'microsoft-forms',
      'document',
    ])
      expect(fetched.has(tool as never)).toBe(false)
  })
})

describe('findFetchSource', () => {
  test('finds a source by the scheme of its URI', () => {
    expect(findFetchSource('airtable:appX9kQ2vLmN7')?.tool).toBe('airtable')
    expect(findFetchSource('retool-db:$env.RETOOL_DB_URL')?.tokenEnv).toBe('RETOOL_DB_URL')
    expect(findFetchSource('baserow:https://baserow.northwind.example#42')?.tool).toBe('baserow')
  })

  test('reads a Zite database with ZITE_TOKEN, for its tables and records only', () => {
    expect(findFetchSource('zite:db_8f2k1')).toMatchObject({
      tool: 'zite',
      tokenEnv: 'ZITE_TOKEN',
      domains: ['tables', 'data'],
    })
  })

  test('refuses a plain path, a URL and an unknown scheme', () => {
    expect(findFetchSource('./contacts.csv')).toBeUndefined()
    expect(findFetchSource('https://api.airtable.com/v0/appX9kQ2vLmN7')).toBeUndefined()
    expect(findFetchSource('pipedream:p_123')).toBeUndefined()
  })
})

describe('the Supabase source', () => {
  test('reads its database URL from SUPABASE_DB_URL and names it, never its value', () => {
    expect(findFetchSource('supabase:$env.SUPABASE_DB_URL')).toMatchObject({
      tool: 'supabase',
      tokenEnv: 'SUPABASE_DB_URL',
      uri: 'supabase:$env.SUPABASE_DB_URL',
      domains: ['tables', 'data', 'auth', 'buckets'],
    })
  })

  test('reads storage with the project URL and service-role key, by their Supabase names', () => {
    expect(findFetchSource('supabase:$env.SUPABASE_DB_URL')?.companionEnv).toEqual([
      'SUPABASE_URL',
      'SUPABASE_SERVICE_ROLE_KEY',
    ])
    for (const source of IMPORT_FETCH_SOURCES)
      for (const name of source.companionEnv ?? []) expect(name).toMatch(/^[A-Z][A-Z0-9_]*$/)
  })

  test('accounts and buckets are parts of an import; access rules ride with tables', () => {
    expect(IMPORT_DOMAINS).toContain('auth')
    expect(IMPORT_DOMAINS).toContain('buckets')
    expect(IMPORT_DOMAINS).not.toContain('permissions' as never)
  })
})
