/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Client } from 'pg'
import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

/**
 * Harness self-test for `startPeerServer`.
 *
 * Source: specs/fixtures/peer-server.ts
 *
 * Not a product spec: it proves the fixture gives a spec what it promises, so
 * a product spec that builds on it fails for a product reason. Each clause
 * guards one way the fixture could pass while proving nothing:
 *
 * - a DIFFERENT PID on a different port, else "the peer saw it" is the first
 *   server seeing itself;
 * - the first boot's `env` reaches the peer (the statement-count header both
 *   servers must carry for a spec that measures them), and the peer's own
 *   `env` is laid over it;
 * - a session minted on the first server is honoured on the peer through
 *   `requestAs`, and the peer's bare `request` holds none, which only holds
 *   when both read one database with one auth secret;
 * - the record written through the first server is read through the peer and
 *   through `executeQuery`: one database, the test's own;
 * - `peer.stop()` returns once the peer has finished stopping, not before: with
 *   the run table locked for a second, the peer closes the run it owns only when
 *   the lock lifts, and the run reads closed on the line after the stop. A stop
 *   that kills a server still stopping reads it `running`;
 * - stopping the peer by its PID leaves the first server serving, and a second
 *   peer can be started afterwards;
 * - a peer asked for before any server is refused, through the same refusal
 *   that turns away a first server on SQLite or on no database
 *   (`peer-server-core.test.ts` holds every refusal case, SQLite included).
 *
 * One regression test and no `@spec`, like the other harness self-tests here:
 * a harness self-test is linked to no user story.
 */

const APP = {
  name: 'peer-server-self-test',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'hold-a-run',
      trigger: { type: 'webhook' as const, method: 'POST' as const, respondImmediately: true },
      actions: [
        {
          name: 'wait',
          type: 'delay' as const,
          operator: 'wait' as const,
          props: { duration: '45s' },
        },
      ],
    },
  ],
}

const QUERIES_HEADER = 'x-sovrium-db-queries'

/** Every automation run of the database: its status and its error. */
const runRows = async (executeQuery: ExecuteQueryFn) =>
  (await executeQuery('SELECT status, error FROM system.automation_runs')).rows

/** How long the run table stays locked: past a teardown's short grace, well inside the watchdog. */
const LOCK_HELD_MS = 1000

/**
 * Lock the run table against every write, resolving once the lock is HELD.
 * It lifts by itself after {@link LOCK_HELD_MS}; `released` settles then.
 */
const lockRunTable = async (
  databaseUrl: string
): Promise<{ readonly isHeld: () => boolean; readonly released: Promise<void> }> => {
  const client = new Client({ connectionString: databaseUrl })
  await client.connect()
  await client.query('BEGIN')
  await client.query('LOCK TABLE system.automation_runs IN EXCLUSIVE MODE')
  const state = { held: true }
  const released = client.query('SELECT pg_sleep($1)', [LOCK_HELD_MS / 1000]).then(async () => {
    state.held = false
    await client.query('COMMIT')
    await client.end()
  })
  return { isHeld: () => state.held, released }
}

test.describe('Harness self-test: a second server beside the first, on its PostgreSQL database', () => {
  test(
    'HARNESS-PEER-SERVER-REGRESSION: a peer server shares the first server’s database, sessions and boot env, and stops alone',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({ startServerWithSchema, startPeerServer, page, request, executeQuery }) => {
      await test.step('a peer asked for before any server is refused', async () => {
        await expect(startPeerServer()).rejects.toThrow(/startServerWithSchema/)
      })

      const first = await startServerWithSchema(APP, {
        mode: 'spawn',
        env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
      })

      const recordId = await test.step('the first server signs a user up and writes', async () => {
        const signUp = await request.post('/api/auth/sign-up/email', {
          data: { email: 'peer-self-test@example.com', password: 'SecurePass123!', name: 'Peer' },
        })
        expect(signUp.status()).toBe(200)
        const created = await request.post('/api/tables/1/records', {
          data: { fields: { title: 'written through the first' } },
        })
        expect(created.status()).toBe(201)
        return ((await created.json()) as { readonly id: number | string }).id
      })

      const peer = await startPeerServer()

      await test.step('the peer is another process on the same database', async () => {
        expect(peer.url).not.toBe(first.url)
        expect(peer.pid).toBeGreaterThan(0)
        expect(peer.running()).toBe(true)
        expect(peer.databaseUrl).toBe(first.databaseUrl)
        expect((await peer.request.get('/api/health')).status()).toBe(200)
      })

      await test.step('it honours the first server’s session and carries its boot env', async () => {
        // No cookie on the bare context: the table is not readable anonymously.
        const anonymous = await peer.request.get(`/api/tables/1/records/${recordId}`)
        expect(anonymous.status()).not.toBe(200)

        const signedIn = await peer.requestAs(page)
        const read = await signedIn.get(`/api/tables/1/records/${recordId}`)
        expect(read.status()).toBe(200)
        expect(
          ((await read.json()) as { readonly fields?: { readonly title?: string } }).fields?.title
        ).toBe('written through the first')
        // `SOVRIUM_DB_QUERY_HEADER=on` was the FIRST boot's env.
        expect(read.headers()[QUERIES_HEADER]).toMatch(/^\d+$/)

        const rows = await executeQuery('SELECT title FROM notes')
        expect(rows.rows).toEqual([{ title: 'written through the first' }])
      })

      await test.step('stopping the peer waits until it has closed the run it owns', async () => {
        const started = await peer.request.post('/api/automations/hold-a-run/webhook', { data: {} })
        expect(started.ok(), await started.text()).toBe(true)
        await expect
          .poll(async () => (await runRows(executeQuery)).map((run) => run.status))
          .toEqual(['running'])

        const lock = await lockRunTable(peer.databaseUrl)
        try {
          await peer.stop()
          // Read at once: what the stop left is the point, not what follows it.
          const heldAtStop = lock.isHeld()
          expect(await runRows(executeQuery)).toEqual([
            { status: 'failed', error: 'Interrupted: the server stopped during this run' },
          ])
          expect(heldAtStop).toBe(false)
          expect(peer.running()).toBe(false)
        } finally {
          await lock.released
        }
      })

      await test.step('the first server keeps serving once the peer has stopped', async () => {
        const response = await request.get(`/api/tables/1/records/${recordId}`)
        expect(response.status()).toBe(200)
      })

      await test.step('a later peer starts with its own env over the first boot’s', async () => {
        const second = await startPeerServer({ env: { SOVRIUM_DB_QUERY_HEADER: 'off' } })
        expect(second.pid).not.toBe(peer.pid)
        const signedIn = await second.requestAs(page)
        const read = await signedIn.get(`/api/tables/1/records/${recordId}`)
        expect(read.status()).toBe(200)
        expect(read.headers()[QUERIES_HEADER]).toBeUndefined()
        // Left running on purpose: the fixture stops it before the first server.
      })
    }
  )
})
