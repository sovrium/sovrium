/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the Retool Database fixture. The statement builder is pure;
 * the load itself runs only where a PostgreSQL container URL is set
 * (`TEST_DATABASE_CONTAINER_URL`), and is skipped, loudly by name, elsewhere.
 */

import { describe, expect, test } from 'bun:test'
import { Pool } from 'pg'
import { RETOOL_DB_URL_ENV, insertStatements, startRetoolDatabaseFixture } from './retool-database'

describe('insertStatements', () => {
  test('quotes identifiers, binds values, and sends a jsonb object as JSON text', () => {
    expect(
      insertStatements({ 'public.orders': [{ id: 'u1', meta: { a: 1 }, tags: ['x'], code: null }] })
    ).toEqual([
      {
        text: 'INSERT INTO "public"."orders" ("id", "meta", "tags", "code") VALUES ($1, $2, $3, $4)',
        values: ['u1', '{"a":1}', ['x'], null],
      },
    ])
  })

  test('refuses an identifier the pinned file could not legitimately hold', () => {
    expect(() => insertStatements({ 'orders; drop': [{ id: 1 }] })).toThrow('bad table key')
    expect(() => insertStatements({ 'public.orders': [{ 'id"': 1 }] })).toThrow('bad column')
  })
})

const containerUrl = process.env['TEST_DATABASE_CONTAINER_URL']

describe.skipIf(containerUrl === undefined || containerUrl === '')(
  'startRetoolDatabaseFixture (needs TEST_DATABASE_CONTAINER_URL)',
  () => {
    test('loads the pinned dump and rows, links the FK, and cleans up after itself', async () => {
      const fixture = await startRetoolDatabaseFixture()
      try {
        expect(process.env[RETOOL_DB_URL_ENV]).toBe(fixture.url)
        expect(fixture.rows).toEqual({ 'public.customers': 3, 'public.orders': 3 })
        const pool = new Pool({ connectionString: fixture.url, max: 1 })
        try {
          const linked = await pool.query(
            'SELECT count(*)::int AS n FROM public.orders o JOIN public.customers c ON c.id = o.customer_id'
          )
          expect(linked.rows[0]).toEqual({ n: 3 })
          // The serial sequence continues after the pinned ids.
          const next = await pool.query(
            "INSERT INTO public.customers (name) VALUES ('Next') RETURNING id"
          )
          expect(next.rows[0]).toEqual({ id: 4 })
          // The UNIQUE constraint is live (checked last: a failed insert still consumes a sequence value).
          await expect(
            pool.query(
              "INSERT INTO public.customers (name, email) VALUES ('Dup', 'ops@acme.example.com')"
            )
          ).rejects.toThrow('customers_email_key')
        } finally {
          await pool.end()
        }
      } finally {
        await fixture.close()
      }
      expect(process.env[RETOOL_DB_URL_ENV]).toBeUndefined()
      const admin = new Pool({ connectionString: containerUrl, max: 1 })
      try {
        const left = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [
          fixture.database,
        ])
        expect(left.rows).toHaveLength(0)
      } finally {
        await admin.end()
      }
    })
  }
)
