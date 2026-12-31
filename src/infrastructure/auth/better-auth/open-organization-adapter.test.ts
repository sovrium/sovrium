/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { beforeEach, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { OWNED_ENGINE_TABLES } from '@/infrastructure/database/organizations/organization-erasure-coverage'
import { markErasing } from '@/infrastructure/database/organizations/organization-hold'
import { buildAuthDatabaseAdapter } from './auth-drizzle-adapter'
import { ORGANIZATION_ACCESS_MODELS } from './open-organization-adapter'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

let sqlite: SqliteDatabase
let adapter: ReturnType<ReturnType<typeof buildAuthDatabaseAdapter>>

const consents = () =>
  sqlite
    .query('SELECT client_id, reference_id FROM auth_oauth_consent ORDER BY client_id')
    .all() as readonly { readonly client_id: string; readonly reference_id: string | null }[]

beforeEach(async () => {
  sqlite = new SqliteDatabase(':memory:')
  migrate(drizzle({ client: sqlite }), {
    migrationsFolder: join(import.meta.dir, '../../../../drizzle/sqlite'),
  })
  sqlite.run(
    `INSERT INTO auth_organization (id, name, slug, created_at) VALUES ('leaving', 'Leaving', 'leaving', 0), ('staying', 'Staying', 'staying', 0)`
  )
  sqlite.run(
    `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at) VALUES ('ada', 'Ada', 'ada@example.com', 1, 0, 0)`
  )
  const client = makeSerializedSqliteClient(sqlite, {
    logQuery: () => undefined,
  }) as unknown as PortableDb
  const database = { client, dialect: dialectOf('sqlite') }
  await markErasing(database, 'leaving', new Date())
  adapter = buildAuthDatabaseAdapter(database)({
    plugins: [
      {
        id: 'consents',
        schema: {
          oauthConsent: {
            fields: {
              userId: { type: 'string', required: true },
              clientId: { type: 'string', required: true },
              referenceId: { type: 'string', required: false },
              scopes: { type: 'string', required: true },
            },
          },
        },
      },
    ],
  })
})

const consent = (clientId: string, referenceId?: string) =>
  adapter.create({
    model: 'oauthConsent',
    data: {
      ...{ userId: 'ada', clientId, scopes: 'openid' },
      ...(referenceId === undefined ? {} : { referenceId }),
    },
  })

describe('what gives access to a customer organisation', () => {
  test('is stored while the organisation is open, or when it names none', async () => {
    await consent('desk', 'staying')
    await consent('shop')
    expect(consents()).toEqual([
      { client_id: 'desk', reference_id: 'staying' },
      { client_id: 'shop', reference_id: null },
    ])
  })

  test('is refused as not found once its erasure has begun, made or moved into it', async () => {
    await expect(consent('desk', 'leaving')).rejects.toMatchObject({ status: 'NOT_FOUND' })
    await consent('shop')
    await expect(
      adapter.update({
        model: 'oauthConsent',
        where: [{ field: 'clientId', value: 'shop' }],
        update: { referenceId: 'leaving' },
      })
    ).rejects.toMatchObject({ status: 'NOT_FOUND' })
    expect(consents()).toEqual([{ client_id: 'shop', reference_id: null }])
  })

  test('covers every table the auth library gives access with', () => {
    const tables = OWNED_ENGINE_TABLES.filter(
      ({ namespace, step }) => namespace === 'auth' && step === 'access'
    )
    const models = Object.entries(ORGANIZATION_ACCESS_MODELS).map(([model, field]) =>
      [model, field].map((name) =>
        name === 'apikey' ? 'api_key' : name.replaceAll(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)
      )
    )
    expect(models.toSorted()).toEqual(tables.map(({ table, column }) => [table, column]).toSorted())
  })
})
