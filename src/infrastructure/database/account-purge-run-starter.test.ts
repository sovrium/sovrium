/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { forgetFirstStarter } from './account-purge-run-starter'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'

describe('who first started a retried run, once her account is erased', () => {
  test('is removed from every retry naming her, which keeps everything else', async () => {
    const client = new SqliteDatabase(':memory:')
    const orm = drizzle({ client })
    migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
    const kept: Readonly<Record<string, string | null>> = {
      hers: '{"body":{"by":"nadia"},"firstStartedBy":"nadia"}',
      another: '{"body":{},"firstStartedBy":"omar"}',
      none: '{"body":{"by":"nadia"}}',
      cleared: null,
    }
    for (const [id, data] of Object.entries(kept)) {
      client.run(
        `INSERT INTO system_automation_runs (id, automation_id, status, trigger_data, created_at)
         VALUES (?, 'a1', 'failed', ?, 0)`,
        [id, data]
      )
    }

    const on = { tx: orm as unknown as PortableTx, dialect: dialectOf('sqlite') }
    expect(await forgetFirstStarter(on, 'nadia')).toBe(1)

    const left = client.query('SELECT id, trigger_data AS data FROM system_automation_runs').all()
    expect(
      Object.fromEntries((left as { id: string; data: string | null }[]).map((r) => [r.id, r.data]))
    ).toEqual({ ...kept, hers: '{"body":{"by":"nadia"}}' })
    expect(await forgetFirstStarter(on, 'nadia')).toBe(0)
  })
})
