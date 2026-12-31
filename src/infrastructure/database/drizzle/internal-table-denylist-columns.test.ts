/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test, expect } from 'bun:test'
import { getTableColumns } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import {
  AUTH_INTERNAL_TABLES,
  SYSTEM_INTERNAL_TABLES,
} from '@/domain/models/app/tables/internal-tables'

/**
 * The guard behind the MCP internal-table denylist.
 *
 * `stripDenylistedColumns` removes only the names that match a row's keys, so a
 * denylisted name that is not a real column strips nothing and fails silently.
 * This walks the PostgreSQL Drizzle tree (engine and Better Auth tables) and
 * holds every registry entry to a real table, and every denylisted name to a
 * real column of it.
 */

const moduleFiles = (dir: string, prefix = ''): readonly string[] =>
  readdirSync(dir)
    .filter((file) => file.startsWith(prefix) && file.endsWith('.ts') && !file.includes('.test.'))
    .map((file) => join(dir, file))

const importAll = async (paths: readonly string[]): Promise<readonly unknown[]> => {
  const modules = await Promise.all(
    paths.map(async (path) => (await import(path)) as Record<string, unknown>)
  )
  return modules.flatMap((mod) => Object.values(mod))
}

const tryConfig = (value: unknown): ReturnType<typeof getTableConfig> | undefined => {
  try {
    return getTableConfig(value as Parameters<typeof getTableConfig>[0])
  } catch {
    return undefined
  }
}

/** Every PostgreSQL table as `schema.name`, mapped to its column keys AND SQL names. */
async function postgresColumns(): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  const exported = await importAll([
    ...moduleFiles(join(import.meta.dir, 'schema')),
    ...moduleFiles(join(import.meta.dir, '../../auth/better-auth'), 'schema'),
  ])
  return new Map(
    exported.flatMap((value) => {
      const config = tryConfig(value)
      if (config?.name === undefined) return []
      const columns = Object.entries(
        getTableColumns(value as Parameters<typeof getTableColumns>[0]) as Record<
          string,
          { readonly name: string }
        >
      )
      const names = new Set(columns.flatMap(([key, column]) => [key, column.name]))
      return [[`${config.schema ?? 'public'}.${config.name}`, names] as const]
    })
  )
}

const REGISTRY = [...AUTH_INTERNAL_TABLES, ...SYSTEM_INTERNAL_TABLES]

describe('MCP internal-table denylist names real columns', () => {
  test('every registry entry resolves to a PostgreSQL table', async () => {
    const tables = await postgresColumns()
    // Positive control: a walk that matched nothing would pass the column test vacuously.
    expect(tables.has('system.file_storage_bytea')).toBe(true)
    expect(tables.has('auth.user')).toBe(true)
    const missing = REGISTRY.map((entry) => `${entry.schema}.${entry.name}`).filter(
      (key) => !tables.has(key)
    )
    expect(missing).toEqual([])
  })

  test('every denylisted name is a column key or SQL name of its table', async () => {
    const tables = await postgresColumns()
    const unknown = REGISTRY.flatMap((entry) => {
      const columns = tables.get(`${entry.schema}.${entry.name}`)
      return columns === undefined
        ? []
        : entry.denylistFields
            .filter((field) => !columns.has(field))
            .map((field) => `${entry.schema}.${entry.name}.${field}`)
    })
    expect(unknown).toEqual([])
  })

  test('the bytea table withholds its file bytes', () => {
    const bytea = SYSTEM_INTERNAL_TABLES.find((entry) => entry.name === 'file_storage_bytea')
    expect(bytea?.denylistFields).toContain('content')
  })
})
