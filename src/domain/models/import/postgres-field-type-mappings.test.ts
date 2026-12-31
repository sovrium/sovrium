/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { RETOOL_DATABASE, SUPABASE } from './postgres-field-type-mappings'

describe('the PostgreSQL field-type tables', () => {
  test('Supabase holds every Retool Database row, unchanged', () => {
    for (const row of RETOOL_DATABASE) expect(SUPABASE).toContainEqual(row)
  })

  test('Supabase adds exactly the enum and the auth.users key', () => {
    const added = SUPABASE.filter((row) => !RETOOL_DATABASE.includes(row))
    expect(added).toEqual([
      { source: 'enum', sovrium: 'single-select' },
      { source: 'auth.users', sovrium: 'user' },
    ])
  })

  test('no generic user-defined type is mapped, so a geometry stays text', () => {
    expect(SUPABASE.some((row) => row.source === 'USER-DEFINED')).toBe(false)
  })
})
