/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { SQLITE_UUID_V4 } from './sqlite-uuid'

describe('SQLITE_UUID_V4', () => {
  test('draws distinct version 4 UUIDs in the 8-4-4-4-12 form', () => {
    const client = new Database(':memory:')
    try {
      const ids = Array.from({ length: 200 }, () =>
        String(client.query<{ id: string }, []>(`SELECT ${SQLITE_UUID_V4} AS id`).get()?.id)
      )
      for (const id of ids) {
        expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
      }
      expect(new Set(ids).size).toBe(ids.length)
    } finally {
      client.close()
    }
  })
})
