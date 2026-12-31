/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import {
  replicaReadsAllowed,
  trackRequestReads,
} from '@/infrastructure/database/drizzle/read-routing'
import { openReplicaSet } from '@/infrastructure/database/sql/replica-pool'
import { clientOptionsOf, openClient, retire } from './sql-source-client'
import type { SQL } from 'bun'

const connection = {
  name: 'ops-db',
  kind: 'postgres' as const,
  host: 'outside-db.test',
  port: 5432,
  database: 'operations',
  username: 'reader',
  password: 'secret',
  tls: 'verify-full' as const,
  ca: '-----BEGIN CERTIFICATE-----',
  poolMax: 5,
  idleTimeoutSeconds: 30,
  statementBoundMs: 10_000,
}

describe('the pool client', () => {
  test('dials the judged address and verifies the declared name', () => {
    const options = clientOptionsOf(connection, '203.0.113.7')
    expect(options.hostname).toBe('203.0.113.7')
    expect(options.tls).toEqual({
      servername: 'outside-db.test',
      rejectUnauthorized: true,
      ca: '-----BEGIN CERTIFICATE-----',
    })
  })

  test('recycles every connection after ten minutes, within the declared pool', () => {
    const options = clientOptionsOf(connection, '203.0.113.7')
    expect(options.maxLifetime).toBe(600)
    expect(options.max).toBe(5)
    expect(options.idleTimeout).toBe(30)
  })

  test('sends no TLS only when the connection disables it', () => {
    expect(clientOptionsOf({ ...connection, tls: 'disable' }, '127.0.0.1').tls).toBe(false)
  })
})

/**
 * The engine's read replicas concern its own database alone: the replica
 * router wraps the engine's primary client, and an outside table's client is
 * its own pool, never wrapped. So an outside statement is never sent to a
 * replica, never notes the request's write (the read-your-writes marker), and
 * never meets the access-deciding-read rule, which reads engine statements.
 */
describe("the engine's replica routing never sees an outside source", () => {
  const replicas = openReplicaSet(['postgresql://reader@127.0.0.1:1/catalog'], 1, 5)
  afterAll(() => replicas.close())
  const write = 'insert into "orders" ("id") values (1)'

  test('a write on the engine primary marks the request (the control)', async () => {
    const primary = { unsafe: () => Promise.resolve([]) } as unknown as SQL
    const routed = replicas.route(primary)
    const { result, wrote } = await trackRequestReads(true, async () => {
      await routed.unsafe(write)
      return replicaReadsAllowed()
    })
    expect(wrote).toBe(true)
    expect(result).toBe(false)
  })

  test('a write on an outside client leaves the request on its replica reads', async () => {
    const client = openClient({ ...connection, tls: 'disable', port: 1, poolMax: 1 }, '127.0.0.1')
    const { result, wrote } = await trackRequestReads(true, async () => {
      await client.unsafe(write).catch(() => undefined)
      return replicaReadsAllowed()
    })
    retire(client)
    expect(wrote).toBe(false)
    expect(result).toBe(true)
  })

  test("no outside-source module reaches the engine's database client or its routing", () => {
    const dir = import.meta.dir
    const sources = readdirSync(dir).filter(
      (file) => file.endsWith('.ts') && !file.endsWith('.test.ts')
    )
    const reaching = sources.filter((file) =>
      /from '@\/infrastructure\/database(?:'|\/)/.test(readFileSync(join(dir, file), 'utf8'))
    )
    expect(sources.length).toBeGreaterThan(5)
    expect(reaching).toEqual([])
  })
})
