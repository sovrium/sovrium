/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REPLACE_APP_OBJECTS_SQL, withAppObjectsReplaced } from './postgres-restore-target'

describe('REPLACE_APP_OBJECTS_SQL', () => {
  test('drops the three engine schemas whole', () => {
    expect(
      REPLACE_APP_OBJECTS_SQL.startsWith('DROP SCHEMA IF EXISTS auth, drizzle, system CASCADE;')
    ).toBe(true)
  })

  test('never drops the public schema or an extension', () => {
    expect(REPLACE_APP_OBJECTS_SQL).not.toMatch(/DROP\s+SCHEMA[^;]*\bpublic\b/i)
    expect(REPLACE_APP_OBJECTS_SQL).not.toMatch(/DROP\s+EXTENSION/i)
  })

  test('sweeps only public, skipping what an extension owns', () => {
    const sweeps = REPLACE_APP_OBJECTS_SQL.match(/nspname = 'public'/g) ?? []
    expect(sweeps).toHaveLength(3)
    expect(REPLACE_APP_OBJECTS_SQL.match(/deptype = 'e'|deptype IN \('e', 'i'\)/g)).toHaveLength(3)
  })

  test('drops relations, then routines, then types', () => {
    const relations = REPLACE_APP_OBJECTS_SQL.indexOf('FROM pg_class')
    const routines = REPLACE_APP_OBJECTS_SQL.indexOf('FROM pg_proc')
    const types = REPLACE_APP_OBJECTS_SQL.indexOf('FROM pg_type')
    expect(relations).toBeGreaterThan(0)
    expect(routines).toBeGreaterThan(relations)
    expect(types).toBeGreaterThan(routines)
  })

  test('ends its statement so a dump can follow', () => {
    expect(REPLACE_APP_OBJECTS_SQL.trimEnd().endsWith('$sovrium_replace$;')).toBe(true)
  })
})

describe('withAppObjectsReplaced', () => {
  test('puts the replace script before the dump, byte for byte', () => {
    const dump = new TextEncoder().encode('CREATE SCHEMA auth;\n')
    const script = new TextDecoder().decode(withAppObjectsReplaced(dump))
    expect(script).toBe(`${REPLACE_APP_OBJECTS_SQL}CREATE SCHEMA auth;\n`)
  })

  test('leaves the dump it was given untouched', () => {
    const dump = new Uint8Array([1, 2, 3])
    withAppObjectsReplaced(dump)
    expect([...dump]).toEqual([1, 2, 3])
  })
})
