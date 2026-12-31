/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { test } from '@/specs/fixtures/process-group'
import { eventually } from '@/specs/fixtures/process-group-core'

/**
 * Harness self-test for `startProcessGroup` (ADR-065 D8).
 *
 * Source: specs/fixtures/process-group.ts
 *
 * Not a product spec: it proves the fixture gives a spec what it promises, so
 * a product spec that builds on it fails for a product reason. Each clause
 * guards one way the fixture could pass while proving nothing:
 *
 * - two DIFFERENT PIDs on two different ports, else "B saw it" is A seeing
 *   itself;
 * - a session minted by A is honoured by B, which only holds when both read
 *   one database with one auth secret;
 * - the record A created is read through B, and through `executeQuery`, which
 *   proves the test's database is the one both processes use;
 * - B keeps answering after A is crashed by its PID, which proves the two are
 *   independent processes and that the crash verb kills only its own;
 * - a process added afterwards (`addProcess`) reads the same record, which is
 *   the "next boot after a crash" a durable-run spec needs.
 */

const APP = {
  name: 'process-group-self-test',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
    },
  ],
} as const

test.describe('Harness self-test: two engine processes over one PostgreSQL database', () => {
  test(
    'HARNESS-PROCESS-GROUP-REGRESSION: a record written through process A is read through process B',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({ startProcessGroup, request, executeQuery }) => {
      const group = await startProcessGroup(APP)
      const [a, b] = group.processes
      if (a === undefined || b === undefined) throw new Error('the group booted fewer than two')

      await test.step('the two processes are distinct and both serving', async () => {
        expect(a.pid).not.toBe(b.pid)
        expect(a.port).not.toBe(b.port)
        expect((await request.get(`${a.url}/api/health`)).status()).toBe(200)
        expect((await request.get(`${b.url}/api/health`)).status()).toBe(200)
      })

      const recordId = await test.step('A signs a user up and creates a record', async () => {
        const signUp = await request.post(`${a.url}/api/auth/sign-up/email`, {
          data: { email: 'two-process@example.com', password: 'SecurePass123!', name: 'Two' },
        })
        expect(signUp.status()).toBe(200)
        const created = await request.post(`${a.url}/api/tables/1/records`, {
          data: { fields: { title: 'written by A' } },
        })
        expect(created.status()).toBe(201)
        return ((await created.json()) as { readonly id: number | string }).id
      })

      await test.step("B honours A's session and reads the record", async () => {
        const seen = await eventually(
          async () => {
            const response = await request.get(`${b.url}/api/tables/1/records/${recordId}`)
            return response.ok()
              ? ((await response.json()) as { readonly fields?: { readonly title?: string } })
              : undefined
          },
          { description: `process B answers record ${recordId}` }
        )
        expect(seen?.fields?.title).toBe('written by A')
        const rows = await executeQuery('SELECT title FROM notes')
        expect(rows.rows).toEqual([{ title: 'written by A' }])
      })

      await test.step('crashing A by its PID leaves B serving', async () => {
        await a.crash()
        expect(a.running()).toBe(false)
        expect(b.running()).toBe(true)
        const response = await request.get(`${b.url}/api/tables/1/records/${recordId}`)
        expect(response.status()).toBe(200)
      })

      await test.step('a process added after the crash joins the same database', async () => {
        const c = await group.addProcess()
        expect(c.name).toBe('C')
        expect(group.processes).toHaveLength(3)
        const response = await request.get(`${c.url}/api/tables/1/records/${recordId}`)
        expect(response.status()).toBe(200)
      })
    }
  )
})
