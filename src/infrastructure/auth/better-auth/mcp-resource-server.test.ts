/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import {
  activeDialectKind,
  setActiveDialectKind,
} from '@/infrastructure/database/drizzle/active-dialect'
import { seedMcpResourceServerClient } from './mcp-resource-server'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * The boot step that links the MCP resource server's own client to the MCP
 * protected resource. `SOVRIUM_ENCRYPTION_KEY` is supplied so the client
 * secret's derivation never provisions a key file.
 */

const SAVED = {
  rootSecret: process.env['SOVRIUM_ENCRYPTION_KEY'],
  baseUrl: process.env['BASE_URL'],
  mountPath: process.env['MCP_MOUNT_PATH'],
  dialect: activeDialectKind(),
}

const restore = (key: string, value: string | undefined): void => {
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
}

beforeAll(() => {
  process.env['SOVRIUM_ENCRYPTION_KEY'] = 'mcp-resource-server-unit-test-root-secret-0123'
  process.env['BASE_URL'] = 'https://crm.example.com'
  delete process.env['MCP_MOUNT_PATH']
  setActiveDialectKind('sqlite')
})

afterAll(() => {
  restore('SOVRIUM_ENCRYPTION_KEY', SAVED.rootSecret)
  restore('BASE_URL', SAVED.baseUrl)
  restore('MCP_MOUNT_PATH', SAVED.mountPath)
  setActiveDialectKind(SAVED.dialect)
})

/** A migrated in-memory SQLite with foreign keys enforced, as a boot opens it. */
const sqlite = () => {
  const client = new SqliteDatabase(':memory:')
  client.run('PRAGMA foreign_keys = ON')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../drizzle/sqlite') })
  const rows = (sql: string): readonly Record<string, unknown>[] =>
    client.query(sql).all() as Record<string, unknown>[]
  return { client, db: orm as unknown as PortableDb, rows }
}

const seed = (db: PortableDb): Promise<void> =>
  seedMcpResourceServerClient({ hasAuth: true, mcpEnabled: true, client: db })

describe('seedMcpResourceServerClient', () => {
  test('links the client on a new database, before the OAuth provider has seeded the resource', async () => {
    const { db, rows } = sqlite()

    await seed(db)

    expect(rows('SELECT client_id, resource_id FROM auth_oauth_client_resource')).toEqual([
      { client_id: 'sovrium-mcp-resource-server', resource_id: 'https://crm.example.com/mcp' },
    ])
    expect(
      rows(
        'SELECT identifier, name, access_token_ttl, disabled, policy_version FROM auth_oauth_resource'
      )
    ).toEqual([
      {
        identifier: 'https://crm.example.com/mcp',
        name: 'Sovrium MCP server',
        access_token_ttl: 900,
        disabled: 0,
        policy_version: 1,
      },
    ])
  })

  test('leaves a resource row the OAuth provider already seeded as it found it', async () => {
    const { client, db, rows } = sqlite()
    client.run(
      "INSERT INTO auth_oauth_resource (id, identifier, name, access_token_ttl, created_at, updated_at) VALUES ('provider-row', 'https://crm.example.com/mcp', 'Seeded by the provider', 600, 1, 1)"
    )

    await seed(db)
    await seed(db)

    expect(rows('SELECT id, name, access_token_ttl FROM auth_oauth_resource')).toEqual([
      { id: 'provider-row', name: 'Seeded by the provider', access_token_ttl: 600 },
    ])
    expect(rows('SELECT resource_id FROM auth_oauth_client_resource')).toEqual([
      { resource_id: 'https://crm.example.com/mcp' },
    ])
  })
})
