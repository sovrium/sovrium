/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import { getTemplateManager, generateTestDatabaseName } from '@/specs/fixtures/server'

/**
 * E2E Tests for the comment threads a seed folder carries
 *
 * Source: docs/user-stories/as-developer/cli/seeding-data/record-comments.md
 *
 * `seed/comments.yaml` names, per seeded record, its thread: each comment's
 * text, its author account (left out: the app), its relative date, and one
 * level of replies.
 *
 * A sub-story of US-CLI-SEEDING-DATA. The workspace helpers mirror the ones in
 * specs/cli/seeding-data/record-authors.spec.ts.
 *
 * Who wrote a comment is compared with the order's own `owner`, a `user` field
 * the same `@user:` email fills, so no assertion depends on how either engine
 * names its account table. The comment rows are `system.record_comments` on
 * PostgreSQL and `system_record_comments` on SQLite.
 *
 * No `serverMode`: like every file under specs/cli, this one drives the CLI as
 * a child process.
 */

// ─── Workspace ───────────────────────────────────────────────────────────────

type Dialect = 'sqlite' | 'postgres'

const DIALECTS: readonly Dialect[] = ['sqlite', 'postgres']

/** Query surface shared by both dialects. */
interface Queryable {
  readonly dialect: Dialect
  rows: (sql: string) => Promise<readonly Record<string, unknown>[]>
  close: () => Promise<void>
}

interface Workspace {
  readonly dir: string
  readonly configPath: string
  readonly env: Record<string, string>
  readonly q: Queryable
}

const sqliteQueryable = (dbPath: string): Queryable => {
  const manager = new SqliteTestManager(dbPath)
  return {
    dialect: 'sqlite',
    rows: async (sql) => (await manager.executeQuery(sql)).rows as Record<string, unknown>[],
    close: async () => undefined,
  }
}

const postgresQueryable = async (databaseUrl: string): Promise<Queryable> => {
  const pg = await import('pg')
  const client = new pg.default.Client({ connectionString: databaseUrl })
  await client.connect()
  return {
    dialect: 'postgres',
    rows: async (sql) => (await client.query(sql)).rows as Record<string, unknown>[],
    close: async () => {
      await client.end()
    },
  }
}

/** The secret a config with `auth` needs to seed accounts. */
const AUTH_SECRET = 'seed-comments-spec-auth-secret-at-least-16-chars'

/** A project directory with the shop config, `seedFiles` under `seed/`, on `dialect`. */
const makeWorkspace = async (
  seedFiles: Readonly<Record<string, string>>,
  dialect: Dialect,
  testInfo: { readonly workerIndex: number }
): Promise<Workspace> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-seed-comments-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, SHOP_CONFIG, 'utf-8')
  const seedDir = join(dir, 'seed')
  await mkdir(seedDir, { recursive: true })
  await Promise.all(
    Object.entries(seedFiles).map(([name, body]) => writeFile(join(seedDir, name), body, 'utf-8'))
  )

  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })

  if (dialect === 'postgres') {
    const templateManager = await getTemplateManager()
    const databaseUrl = await templateManager.duplicateTemplate(generateTestDatabaseName(testInfo))
    return {
      dir,
      configPath,
      env: { DATABASE_URL: databaseUrl, SOVRIUM_DATA_DIR: dataDir, AUTH_SECRET },
      q: await postgresQueryable(databaseUrl),
    }
  }

  const dbPath = join(dataDir, 'database.db')
  return {
    dir,
    configPath,
    env: { DATABASE_URL: `file:${dbPath}`, SOVRIUM_DATA_DIR: dataDir, AUTH_SECRET },
    q: sqliteQueryable(dbPath),
  }
}

const teardown = async (ws: Workspace): Promise<void> => {
  await ws.q.close()
  await rm(ws.dir, { recursive: true, force: true })
}

const seed = (ws: Workspace, args: readonly string[] = []) =>
  captureCliCommand('seed', [ws.configPath, ...args], { env: ws.env })

/** The comment table, by the name each engine gives it. */
const commentsTable = (ws: Workspace): string =>
  ws.q.dialect === 'postgres' ? 'system.record_comments' : 'system_record_comments'

/** Row count, a table that does not exist reading as zero rows (both dialects' wording). */
const count = async (ws: Workspace, table: string): Promise<number> => {
  try {
    const rows = await ws.q.rows(`SELECT COUNT(*) AS n FROM ${table}`)
    return Number(rows[0]?.['n'] ?? 0)
  } catch (error) {
    const message = String(error)
    if (message.includes('no such table') || message.includes('does not exist')) return 0
    throw error
  }
}

/** Every seeded comment, with its author, parent and stamp, in no particular order. */
const comments = async (ws: Workspace) =>
  ws.q.rows(
    `SELECT id, record_id, user_id, guest_name, content, parent_id, created_at, deleted_at FROM ${commentsTable(ws)}`
  )

/** A stored stamp as milliseconds, whichever form the engine returns it in. */
const millis = (value: unknown): number => {
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'number') return value < 1e12 ? value * 1000 : value
  const asNumber = Number(value)
  if (Number.isFinite(asNumber)) return asNumber < 1e12 ? asNumber * 1000 : asNumber
  return new Date(String(value)).getTime()
}

const byContent = (rows: readonly Record<string, unknown>[], content: string) =>
  rows.find((row) => row['content'] === content)

const DAY = 86_400_000

// ─── Fixtures: a corner shop whose orders carry their conversation ──────────

/** A shop's orders; `owner` is a `user` field, so an account's id is read off a row. */
const SHOP_CONFIG = `name: corner-shop
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: orders
    fields:
      - id: 1
        name: reference
        type: single-line-text
        required: true
        unique: true
      - id: 2
        name: owner
        type: user
`

/** Camille, who takes the orders, and Ines, who ships them. */
const SHOP_USERS = `users:
  - email: camille@shop.example
    name: Camille Laurent
    role: member
    password: 'Comptoir-Lumiere-2026!'
  - email: ines@shop.example
    name: Ines Carvalho
    role: member
    password: 'Quai-Des-Colis-2026!'
`

/** Two orders: 1043 owned by Camille, 1044 by Ines. */
const SHOP_ORDERS = `records:
  - key: ord-1043
    fields:
      reference: ORD-1043
      owner: '@user:camille@shop.example'
  - key: ord-1044
    fields:
      reference: ORD-1044
      owner: '@user:ines@shop.example'
`

/**
 * Order 1043's thread: Camille's question two days ago, Ines's answer under
 * it, and the app's own shipping note; order 1044 has no thread.
 */
const SHOP_COMMENTS = `comments:
  - record: '@orders.ord-1043'
    thread:
      - content: Can this ship before Friday?
        author: '@user:camille@shop.example'
        at: '{{today-2d}}'
        replies:
          - content: Yes, it leaves on Thursday.
            author: '@user:ines@shop.example'
      - content: Shipped with Colissimo, tracking sent.
`

const SHOP_SEED = {
  'users.yaml': SHOP_USERS,
  'orders.yaml': SHOP_ORDERS,
  'comments.yaml': SHOP_COMMENTS,
} as const

/** Each order's id and owner, by reference. */
const orders = async (ws: Workspace) => {
  const rows = await ws.q.rows(`SELECT id, reference, owner FROM orders ORDER BY reference`)
  return Object.fromEntries(rows.map((row) => [String(row['reference']), row]))
}

test.describe('US-CLI-SEEDING-DATA-RECORD-COMMENTS: a seed folder carries comment threads', () => {
  test(
    'CLI-SEED-COMMENTS-001: a thread in seed/comments.yaml is written on the record it names, each comment with its text and its date, and a reply under the comment it answers, on both engines',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(180_000)
      for (const dialect of DIALECTS) {
        // GIVEN: two orders, and order 1043's thread in comments.yaml
        const ws = await makeWorkspace(SHOP_SEED, dialect, testInfo)
        try {
          // WHEN: seed runs
          const { exitCode, stderr } = await seed(ws)

          // THEN: it succeeds, and the orders were written (positive control)
          expect(exitCode, `${dialect}: ${stderr}`).toBe(0)
          const { 'ORD-1043': ord1043 } = await orders(ws)
          expect(ord1043, dialect).toBeDefined()

          // AND: the three comments are on order 1043, none on order 1044
          const rows = await comments(ws)
          expect(rows.map((row) => row['content']).sort(), dialect).toEqual([
            'Can this ship before Friday?',
            'Shipped with Colissimo, tracking sent.',
            'Yes, it leaves on Thursday.',
          ])
          for (const row of rows) {
            expect(String(row['record_id']), dialect).toBe(String(ord1043?.['id']))
          }

          // AND: the answer is a reply to the question, the other two are not replies
          const question = byContent(rows, 'Can this ship before Friday?')
          const answer = byContent(rows, 'Yes, it leaves on Thursday.')
          const note = byContent(rows, 'Shipped with Colissimo, tracking sent.')
          expect(answer?.['parent_id'], dialect).toBe(question?.['id'])
          expect(question?.['parent_id'] ?? null, dialect).toBeNull()
          expect(note?.['parent_id'] ?? null, dialect).toBeNull()

          // AND: the question is dated two days before the note, which has no `at`
          const gap = millis(note?.['created_at']) - millis(question?.['created_at'])
          expect(gap, dialect).toBeGreaterThan(DAY)
          expect(gap, dialect).toBeLessThan(3 * DAY)
        } finally {
          await teardown(ws)
        }
      }
    }
  )

  test(
    "CLI-SEED-COMMENTS-002: a comment naming its author is written as that account's, and a comment naming none is the app's, with no account and no guest name",
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(120_000)
      // GIVEN: order 1043's thread, two comments authored, the note authorless
      const ws = await makeWorkspace(SHOP_SEED, 'sqlite', testInfo)
      try {
        // WHEN: seed runs
        const { exitCode, stderr } = await seed(ws)
        expect(exitCode, stderr).toBe(0)

        // THEN: Camille's question is hers and Ines's answer is hers, each the
        // account her own order names
        const { 'ORD-1043': camilles, 'ORD-1044': ines } = await orders(ws)
        const rows = await comments(ws)
        expect(byContent(rows, 'Can this ship before Friday?')?.['user_id']).toBe(
          camilles?.['owner']
        )
        expect(byContent(rows, 'Yes, it leaves on Thursday.')?.['user_id']).toBe(ines?.['owner'])
        expect(camilles?.['owner']).not.toBe(ines?.['owner'])

        // AND: the note names no account and no guest: it is the app's
        const note = byContent(rows, 'Shipped with Colissimo, tracking sent.')
        expect(note).toBeDefined()
        expect(note?.['user_id'] ?? null).toBeNull()
        expect(note?.['guest_name'] ?? null).toBeNull()
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-COMMENTS-003: a thread naming a record the seed does not hold exits 1, naming the file, the thread and the reference, and writes nothing, rows included',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(90_000)
      // GIVEN: a thread written on order 1045, which the seed does not hold
      const ws = await makeWorkspace(
        {
          ...SHOP_SEED,
          'comments.yaml': `comments:
  - record: '@orders.ord-1043'
    thread:
      - content: Can this ship before Friday?
  - record: '@orders.ord-1045'
    thread:
      - content: Customer called about the delay.
`,
        },
        'sqlite',
        testInfo
      )
      try {
        // WHEN: seed runs
        const { exitCode, stderr } = await seed(ws)

        // THEN: it refuses, naming the file, the thread and the reference
        expect(exitCode).toBe(1)
        expect(stderr).toContain('comments.yaml')
        expect(stderr).toContain('@orders.ord-1045')
        expect(stderr).toMatch(/thread|comments\[1\]|entry 2/i)

        // AND: nothing was written: no comment, and no order either
        expect(await count(ws, commentsTable(ws))).toBe(0)
        expect(await count(ws, 'orders')).toBe(0)
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-COMMENTS-004: a replay leaves a record that already holds a comment untouched, a deleted comment included, so no comment is written twice',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(120_000)
      // GIVEN: the shop seeded once, its thread written (positive control)
      const ws = await makeWorkspace(SHOP_SEED, 'sqlite', testInfo)
      try {
        const first = await seed(ws)
        expect(first.exitCode, first.stderr).toBe(0)
        expect(await count(ws, commentsTable(ws))).toBe(3)

        // WHEN: the seed is replayed
        const replay = await seed(ws, ['--mode', 'upsert'])

        // THEN: it succeeds and the thread still holds its three comments
        expect(replay.exitCode, replay.stderr).toBe(0)
        expect(await count(ws, commentsTable(ws))).toBe(3)

        // WHEN: Ines deletes the shipping note, and the seed is replayed again
        await ws.q.rows(
          `UPDATE ${commentsTable(ws)} SET deleted_at = 1765000000000 WHERE content = 'Shipped with Colissimo, tracking sent.'`
        )
        const again = await seed(ws, ['--mode', 'upsert'])

        // THEN: the deleted note is not written back
        expect(again.exitCode, again.stderr).toBe(0)
        const rows = await comments(ws)
        expect(rows).toHaveLength(3)
        expect(
          rows.filter((row) => row['content'] === 'Shipped with Colissimo, tracking sent.')
        ).toHaveLength(1)
        expect(
          byContent(rows, 'Shipped with Colissimo, tracking sent.')?.['deleted_at'] ?? null
        ).not.toBeNull()
      } finally {
        await teardown(ws)
      }
    }
  )

  test(
    'CLI-SEED-COMMENTS-005: a comment whose author names no account exits 1, naming the file, the thread and the email, and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(90_000)
      // GIVEN: an answer authored by a misspelling of Ines's email
      const ws = await makeWorkspace(
        {
          ...SHOP_SEED,
          'comments.yaml': `comments:
  - record: '@orders.ord-1043'
    thread:
      - content: Can this ship before Friday?
        author: '@user:camille@shop.example'
        replies:
          - content: Yes, it leaves on Thursday.
            author: '@user:iness@shop.example'
`,
        },
        'sqlite',
        testInfo
      )
      try {
        // WHEN: seed runs
        const { exitCode, stderr } = await seed(ws)

        // THEN: it refuses, naming the file, the thread and the email
        expect(exitCode).toBe(1)
        expect(stderr).toContain('comments.yaml')
        expect(stderr).toContain('@orders.ord-1043')
        expect(stderr).toContain('iness@shop.example')

        // AND: nothing was written
        expect(await count(ws, commentsTable(ws))).toBe(0)
        expect(await count(ws, 'orders')).toBe(0)
      } finally {
        await teardown(ws)
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression) One workspace per engine for the happy path
  // and its replay; the two refusals each need their own folder, so each is a
  // fresh workspace.
  // ============================================================================
  test(
    'CLI-SEED-COMMENTS-REGRESSION: a shop seeds its orders with their conversation, replays it unchanged, and refuses a thread it cannot place',
    { tag: ['@regression', '@domain:cli'] },
    async ({}, testInfo) => {
      test.setTimeout(300_000)
      for (const dialect of DIALECTS) {
        const ws = await makeWorkspace(SHOP_SEED, dialect, testInfo)
        try {
          await test.step(`CLI-SEED-COMMENTS-001: the thread is written on its record, reply under its parent (${dialect})`, async () => {
            const { exitCode, stderr } = await seed(ws)
            expect(exitCode, stderr).toBe(0)
            const rows = await comments(ws)
            expect(rows).toHaveLength(3)
            const question = byContent(rows, 'Can this ship before Friday?')
            expect(byContent(rows, 'Yes, it leaves on Thursday.')?.['parent_id']).toBe(
              question?.['id']
            )
            const gap =
              millis(byContent(rows, 'Shipped with Colissimo, tracking sent.')?.['created_at']) -
              millis(question?.['created_at'])
            expect(gap).toBeGreaterThan(DAY)
            expect(gap).toBeLessThan(3 * DAY)
          })

          await test.step(`CLI-SEED-COMMENTS-002: authored comments are their accounts', the note is the app's (${dialect})`, async () => {
            const { 'ORD-1043': camilles, 'ORD-1044': ines } = await orders(ws)
            const rows = await comments(ws)
            expect(byContent(rows, 'Can this ship before Friday?')?.['user_id']).toBe(
              camilles?.['owner']
            )
            expect(byContent(rows, 'Yes, it leaves on Thursday.')?.['user_id']).toBe(
              ines?.['owner']
            )
            const note = byContent(rows, 'Shipped with Colissimo, tracking sent.')
            expect(note?.['user_id'] ?? null).toBeNull()
            expect(note?.['guest_name'] ?? null).toBeNull()
          })

          await test.step(`CLI-SEED-COMMENTS-004: a replay writes no comment twice (${dialect})`, async () => {
            const replay = await seed(ws, ['--mode', 'upsert'])
            expect(replay.exitCode, replay.stderr).toBe(0)
            expect(await count(ws, commentsTable(ws))).toBe(3)
          })
        } finally {
          await teardown(ws)
        }
      }

      await test.step('CLI-SEED-COMMENTS-003: an unknown record refuses the folder and writes nothing', async () => {
        const ws = await makeWorkspace(
          {
            ...SHOP_SEED,
            'comments.yaml': `comments:
  - record: '@orders.ord-1045'
    thread:
      - content: Customer called about the delay.
`,
          },
          'sqlite',
          testInfo
        )
        try {
          const { exitCode, stderr } = await seed(ws)
          expect(exitCode).toBe(1)
          expect(stderr).toContain('comments.yaml')
          expect(stderr).toContain('@orders.ord-1045')
          expect(await count(ws, 'orders')).toBe(0)
        } finally {
          await teardown(ws)
        }
      })

      await test.step('CLI-SEED-COMMENTS-005: an unknown author refuses the folder and writes nothing', async () => {
        const ws = await makeWorkspace(
          {
            ...SHOP_SEED,
            'comments.yaml': `comments:
  - record: '@orders.ord-1043'
    thread:
      - content: Can this ship before Friday?
        author: '@user:iness@shop.example'
`,
          },
          'sqlite',
          testInfo
        )
        try {
          const { exitCode, stderr } = await seed(ws)
          expect(exitCode).toBe(1)
          expect(stderr).toContain('iness@shop.example')
          expect(await count(ws, 'orders')).toBe(0)
        } finally {
          await teardown(ws)
        }
      })
    }
  )
})
