/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { Pool } from 'pg'
import { test, expect, eachDialect } from '@/specs/fixtures'
import { captureCliCommand, createTempConfigFile } from '@/specs/fixtures/cli'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for Command Palette Search Hardening (GET /api/command-search)
 *
 * User Story: US-PAGES-COMMAND-SEARCH-HARDENING
 * Source: src/application/use-cases/search/command-search.ts (SearchCommandPalette),
 *         src/presentation/api/search/routes.ts (query validation, headers)
 *
 * WHY THIS FILE EXISTS
 *
 * `/api/command-search` queries every declared table for each keystroke a
 * reader types, so its work has to be bounded. The four levers below are independent of each other:
 *
 *   007  make the record scan index-servable (FTS candidate ∩ escaped LIKE)
 *   008  stop running the scan at all for a query too short to be selective
 *   009  bound the request rate per client
 *   010  let the browser skip the round trip entirely for ~10s
 *   011 answer a query that yields no search token
 *   013 a visitor finds no page that sits behind `access`
 *   014  a signed-in reader finds the gated pages their role may open, no others
 *   017 a record a reader's row rule hides never answers her
 *   018  an assignment role still opens the records its assignment admits
 *   019  an admin-equivalent reader is not narrowed by a row rule
 *   020  a table opened to a reader only through her group answers her
 *
 * The sibling `index.spec.ts` (001..006) owns WHAT the palette finds. This file
 * owns HOW MUCH WORK it is allowed to do to find it.
 *
 */

/**
 * An intranet for 013/014: a public About page and docs, a staff directory and
 * handbook any signed-in reader may open, and board minutes and a leadership
 * handbook restricted to admins. The palette matches declared pages by title
 * and content-directory articles by title AND body, so each query below hits
 * exactly one audience's page.
 */
const INTRANET_PALETTE_APP = {
  name: 'northwind-intranet',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: 'about',
      name: 'about',
      path: '/about',
      meta: { title: 'About Northwind' },
      components: [{ type: 'text', element: 'h1', content: 'About Northwind' }],
    },
    {
      id: 'docs',
      name: 'docs',
      path: '/docs/:slug',
      components: [],
      contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
      markdown: { layout: 'docs' },
    },
    {
      id: 'handbook',
      name: 'handbook',
      path: '/handbook/:slug',
      access: 'authenticated',
      components: [],
      contentDir: { directory: 'specs/fixtures/content/handbook-internal', slugFrom: 'filename' },
      markdown: { layout: 'docs' },
    },
    {
      id: 'leadership',
      name: 'leadership',
      path: '/leadership/:slug',
      access: ['admin'],
      components: [],
      contentDir: { directory: 'specs/fixtures/content/handbook-leadership', slugFrom: 'filename' },
      markdown: { layout: 'docs' },
    },
    {
      id: 'staff-directory',
      name: 'staff-directory',
      path: '/staff-directory',
      access: 'authenticated',
      meta: { title: 'Staff Directory' },
      components: [{ type: 'text', element: 'h1', content: 'Staff Directory' }],
    },
    {
      id: 'board-minutes',
      name: 'board-minutes',
      path: '/board-minutes',
      access: ['admin'],
      meta: { title: 'Board Minutes' },
      components: [{ type: 'text', element: 'h1', content: 'Board Minutes' }],
    },
  ],
} as const

const PALETTE_MEMBER = {
  email: 'lea.martin@northwind.example',
  password: 'MemberPass123!',
  name: 'Lea Martin',
}
const PALETTE_ADMIN = {
  email: 'omar.haddad@northwind.example',
  password: 'AdminPass123!',
  name: 'Omar Haddad',
}

/** The raw palette answer for the caller whose session `page` carries. */
const paletteAs = async (page: Page, query: string): Promise<string> => {
  const response = await page.request.get(`/api/command-search?q=${encodeURIComponent(query)}`)
  expect(response.status()).toBe(200)
  return response.text()
}

/**
 * A support desk for 017..020: each customer account is assigned to its client
 * through `user_access`, and two tables narrow their rows to the reader's
 * assigned clients with the same row-level read rule.
 *
 *   - `tickets` is readable by any signed-in reader; the rule alone decides
 *     which rows she sees.
 *   - `escalations` is readable only by the `customer-admin` role, which no
 *     account holds as its account role — only an assignment grants it. That is
 *     the shape the records API admits (assignment roles count on a table with
 *     row-level rules), so the palette must admit it too.
 *   - `runbooks` carries no row rule and is readable only through the `dispatch`
 *     group: no account role names it, so only a `group:dispatch` membership
 *     opens it, exactly as the records API resolves it.
 */
const SUPPORT_DESK_APP = {
  name: 'support-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'customer-admin' }, { name: 'customer-member' }],
    scopeTables: ['clients'],
    groups: [{ name: 'dispatch' }],
  },
  tables: [
    { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' as const }] },
    {
      name: 'tickets',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'client_id', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
      rowLevelPermissions: {
        read: {
          when: {
            field: 'client_id',
            operator: 'in' as const,
            value: '$currentUser.assignments.clients',
          },
        },
      },
    },
    {
      name: 'escalations',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'client_id', type: 'single-line-text' as const },
      ],
      permissions: { read: ['customer-admin'] as readonly string[] },
      rowLevelPermissions: {
        read: {
          when: {
            field: 'client_id',
            operator: 'in' as const,
            value: '$currentUser.assignments.clients',
          },
        },
      },
    },
    {
      name: 'runbooks',
      fields: [{ name: 'title', type: 'single-line-text' as const }],
      permissions: { read: ['admin', 'group:dispatch'] as readonly string[] },
    },
  ],
}

/**
 * Thirty South tickets inserted BEFORE the one North ticket, so a palette that
 * filtered rows after taking its first 25 matches would lose the North ticket to
 * rows the reader may not see. The rule must narrow the scan, not its output.
 */
const SUPPORT_DESK_ROWS = [
  "INSERT INTO clients (id, name) VALUES ('c1', 'North Freight'), ('c2', 'South Logistics')",
  `INSERT INTO tickets (id, title, client_id) VALUES ${Array.from(
    { length: 30 },
    (_, index) => `(${index + 1}, 'South ticket ${index + 1}', 'c2')`
  ).join(', ')}`,
  "INSERT INTO tickets (id, title, client_id) VALUES (31, 'North ticket', 'c1')",
  "INSERT INTO escalations (id, title, client_id) VALUES (1, 'North escalation', 'c1'), (2, 'South escalation', 'c2')",
  "INSERT INTO runbooks (id, title) VALUES (1, 'Cold-chain runbook'), (2, 'Customs hold runbook')",
]

/**
 * Put `userId` in the `dispatch` group, as an operator would. Groups are teams of
 * the app's one organization, and changing them is an administrator's act. The
 * caller must be signed in as an administrator.
 */
const joinDispatch = async (page: Page, userId: string): Promise<void> => {
  const teams = await page.request.get('/api/auth/organization/list-teams')
  expect(teams.status()).toBe(200)
  const teamId = (
    (await teams.json()) as { teams: readonly { name: string; id: string }[] }
  ).teams.find((team) => team.name === 'dispatch')?.id
  expect(teamId).toBeTruthy()
  const added = await page.request.post('/api/auth/organization/add-team-member', {
    data: { teamId, userId },
  })
  expect(added.status()).toBe(200)
}

/** Grant `userId` a role on the given clients, as an operator's assignment would. */
const assignClients = (userId: string, clientIds: readonly string[], role: string): string =>
  `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${userId}', 'clients', ARRAY[${clientIds
    .map((id) => `'${id}'`)
    .join(', ')}], '${role}')`

/** The RECORD results of a palette search, as `{ tableName, entityId, label }`. */
const paletteRecordsAs = async (
  page: Page,
  query: string
): Promise<readonly { tableName: string; entityId: string; label: string }[]> => {
  const results = JSON.parse(await paletteAs(page, query)) as ReadonlyArray<{
    entityType: string
    tableName?: string
    entityId: string
    label: string
  }>
  return results
    .filter((result) => result.entityType === 'record')
    .map(({ tableName, entityId, label }) => ({ tableName: tableName ?? '', entityId, label }))
}

/** The labels of the record results the palette returns from one table. */
const labelsIn = (
  records: readonly { tableName: string; label: string }[],
  tableName: string
): readonly string[] =>
  records.filter((record) => record.tableName === tableName).map((record) => record.label)

/** The palette's support desk: one searchable table of tickets. */
const supportDesk = {
  name: 'support-desk',
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [{ id: 1, name: 'subject', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'all' as const },
    },
  ],
}

/** The support desk with its requesters too, listed after the tickets. */
const supportDeskWithRequesters = {
  ...supportDesk,
  tables: [
    ...supportDesk.tables,
    {
      id: 2,
      name: 'requesters',
      fields: [{ id: 1, name: 'full_name', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'all' as const },
    },
  ],
}

/** Booted as production boots: its own process, on PostgreSQL. */
const POSTGRES_SPAWN = { mode: 'spawn', databaseEngine: 'postgres' } as const

/** The palette index of the tickets, with whether PostgreSQL may use it yet. */
const ticketPaletteIndexes = async (executeQuery: ExecuteQueryFn) =>
  (
    await executeQuery(
      `SELECT c.relname AS name, i.indisvalid AS valid
         FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
        WHERE i.indrelid = 'tickets'::regclass AND c.relname LIKE 'cs\\_fts\\_%' ESCAPE '\\'`
    )
  ).rows as ReadonlyArray<{ name: string; valid: boolean }>

/**
 * The tables of the public schema carrying a USABLE palette index, in name
 * order. On PostgreSQL a server builds them once it answers, so a spec reads
 * this with `expect.poll` until the set is complete.
 */
const tablesWithUsablePaletteIndex = async (executeQuery: ExecuteQueryFn) =>
  (
    await executeQuery(
      `SELECT t.relname AS tablename
         FROM pg_index i
         JOIN pg_class c ON c.oid = i.indexrelid
         JOIN pg_class t ON t.oid = i.indrelid
         JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'public' AND i.indisvalid
          AND c.relname LIKE 'cs\\_fts\\_%' ESCAPE '\\'
        ORDER BY t.relname`
    )
  ).rows.map((row: { tablename: string }) => row.tablename)

/** The palette indexes of `table`, each with its catalogue identity and whether it is usable. */
const paletteIndexesOf = async (executeQuery: ExecuteQueryFn, table: string) =>
  (
    await executeQuery(
      `SELECT c.oid::int AS oid, c.relname AS name, i.indisvalid AS valid
         FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
        WHERE i.indrelid = $1::regclass AND c.relname LIKE 'cs\\_fts\\_%' ESCAPE '\\'`,
      [table]
    )
  ).rows as ReadonlyArray<{ oid: number; name: string; valid: boolean }>

/** Statements building or dropping a palette index that a session is running now. */
const paletteIndexStatementsRunning = async (executeQuery: ExecuteQueryFn) =>
  Number(
    (
      await executeQuery(
        `SELECT count(*)::int AS running FROM pg_stat_activity
          WHERE pid <> pg_backend_pid() AND state <> 'idle'
            AND query ~* '^(CREATE|DROP) INDEX' AND query LIKE '%cs\\_fts\\_%'`
      )
    ).rows[0]?.running ?? 0
  )

/** The labels of the records the palette answers for `query`. */
const paletteRecordLabels = async (request: APIRequestContext, query: string) => {
  const response = await request.get(`/api/command-search?q=${encodeURIComponent(query)}`)
  expect(response.status()).toBe(200)
  const results = (await response.json()) as ReadonlyArray<{ entityType: string; label: string }>
  return results.filter((r) => r.entityType === 'record').map((r) => r.label)
}

/** How many lines of a server's log match `line`. */
const linesOf = (output: string, line: RegExp): number =>
  output.split('\n').filter((each) => line.exec(each) !== null).length

test.describe('US-PAGES-COMMAND-SEARCH-HARDENING: command palette search hardening', () => {
  // ==========================================================================
  // 007 — The record scan is FTS-accelerated, and the index is engine-synced
  //
  // `searchTable` emits `lower(col) LIKE lower('%q%') ESCAPE '\'` per text
  // column (`repositories/command-search-repository-live.ts`). A LEADING wildcard makes that
  // predicate unservable by any b-tree index on either engine, so on its own it would be a full
  // scan of every searchable table on every palette keystroke.
  //
  // The scan is HYBRID: an FTS candidate match (word-prefix tokenization — PG `to_tsvector`/`:*`
  // prefix query, SQLite FTS5 `col: term*`) ANDed with the escaped-LIKE verification. FTS narrows
  // the row set through an index; LIKE stays the semantic authority, so 005's literal-metacharacter
  // contract in `index.spec.ts` holds.
  //
  // WHAT GIVES THIS TEST ITS POWER. Under a strict AND, the hybrid result set is a SUBSET of a
  // LIKE-only set: it can only ever return FEWER rows. So NO positive "this query finds that row"
  // assertion tells the two apart — every row the hybrid finds, a substring scan finds too. The
  // only assertion with any power is the NEGATIVE one, and it is the deliberate narrowing itself:
  //
  //   q = `uarterl`  — a mid-word substring that is nobody's word prefix.
  //     substring scan: 1 row (`Quarterly review`), because `%uarterl%` is a substring.
  //     hybrid: 0 rows, because no FTS token starts with `uarterl`, so the record never
  //             becomes a candidate and the AND drops it.
  //
  // That arm is also the honest cost of the design: mid-word recall for RECORDS is consciously
  // traded for an index-servable scan. Page and contentDir matching is not concerned (it is
  // in-memory `String.includes`, not a database scan), so a reader searching documentation gets
  // substring behaviour.
  //
  // The two positive arms are controls, not coverage. Without them a search that simply stopped
  // returning records would satisfy the narrowing assertion perfectly.
  //
  // FRESHNESS is the second guard, and it is aimed at one design: a materialized index — a separate
  // table populated by APPLICATION code on write. It would be wrong here: a row inserted by any
  // path that does not go through that writer (a raw SQL insert, an automation, a restored dump)
  // would be invisible to the palette until something re-indexed it. Every arm below therefore
  // searches IMMEDIATELY after a raw `executeQuery` INSERT, with no application step in between.
  // Passing that requires the index to be engine-synced: a PG expression index over the row's own
  // columns (computed at query time, so freshness is structural) or SQLite FTS5 with
  // INSERT/UPDATE/DELETE triggers (which a raw INSERT fires). Cross-dialect for exactly that reason
  // — the two engines reach freshness by different mechanisms.
  // ==========================================================================

  /**
   * Two text columns, matching the fixture discipline established in
   * `index.spec.ts`: `body` is written as empty text so `COALESCE` cannot fall
   * through to it and change what `label` reports, while keeping this fixture
   * off the single-column arity path that spec 006 owns.
   */
  const FTS_APP = {
    name: 'command-search-fts',
    tables: [
      {
        id: 1,
        name: 'notes',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'body', type: 'long-text' as const },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
      },
    ],
  }

  eachDialect('The record scan is FTS-accelerated and index-fresh', (dialect) => {
    test(
      'APP-PAGES-COMMAND-SEARCH-007: a record is matched by word prefix immediately after insert, and mid-word substrings no longer match',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, executeQuery, request }) => {
        // GIVEN: a searchable table, and rows written through RAW SQL — no
        // application write path, so nothing but the engine itself can have
        // updated a search index between the INSERT and the query below.
        await startServerWithSchema(FTS_APP, { databaseEngine: dialect })
        await executeQuery(
          `INSERT INTO notes (title, body) VALUES
             ('Quarterly review', ''),
             ('Annual budget', '')`
        )

        /** The record labels the palette returns for `query`, in a stable order. */
        const labelsFor = async (query: string): Promise<readonly string[]> => {
          const response = await request.get(`/api/command-search?q=${encodeURIComponent(query)}`)
          expect(response.status()).toBe(200)
          const results = (await response.json()) as ReadonlyArray<{
            entityType: string
            label: string
          }>
          return results
            .filter((r) => r.entityType === 'record')
            .map((r) => r.label)
            .sort()
        }

        // WHEN/THEN: a whole word matches. Positive control #1, and the
        // freshness assertion: this runs with no re-index step after the raw
        // INSERT above, so an implementation that indexes on the application
        // write path returns nothing here.
        expect(await labelsFor('quarterly')).toEqual(['Quarterly review'])

        // WHEN/THEN: a WORD PREFIX matches. Positive control #2 — the contract
        // the FTS tokenizer must be configured for (`quart*`), and the reason
        // the palette stays usable while a reader is still typing.
        expect(await labelsFor('quart')).toEqual(['Quarterly review'])

        // WHEN/THEN: a MID-WORD substring does not match. `%uarterl%` is a substring of `Quarterly
        // review`, so a LIKE-only scan would return the row. The FTS candidate set gates the scan:
        // `uarterl` is no token's prefix, the row never becomes a candidate, and the AND drops it.
        //
        // Narrowed on purpose, and only for RECORDS. It is what buys an
        // index-servable predicate; page and contentDir titles keep substring
        // matching because they are matched in memory, not by the database.
        expect(await labelsFor('uarterl')).toEqual([])

        // WHEN/THEN: an unrelated word still matches nothing — the ordinary
        // empty case, so the narrowing above cannot be confused with the search
        // having simply gone blind in one direction.
        expect(await labelsFor('zzzznope')).toEqual([])
      }
    )

    test(
      'APP-PAGES-COMMAND-SEARCH-015: a record stays findable by what it says now through an edit, a delete and a restore, and its neighbours stay findable as they were',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, executeQuery, request }) => {
        // GIVEN: three notes written by raw SQL, two of them sharing a word, so
        // an edit to one can be told apart from damage to its neighbours
        await startServerWithSchema(FTS_APP, { databaseEngine: dialect })
        await executeQuery(
          `INSERT INTO notes (title, body) VALUES
             ('Quarterly review', ''),
             ('Budget draft', ''),
             ('Hiring plan', '')`
        )

        /** The record labels the palette returns for `query`, in a stable order. */
        const labelsFor = async (query: string): Promise<readonly string[]> => {
          const response = await request.get(`/api/command-search?q=${encodeURIComponent(query)}`)
          expect(response.status()).toBe(200)
          const results = (await response.json()) as ReadonlyArray<{
            entityType: string
            label: string
          }>
          return results
            .filter((r) => r.entityType === 'record')
            .map((r) => r.label)
            .sort()
        }

        // Control: every note is findable before anything changes.
        expect(await labelsFor('quarterly')).toEqual(['Quarterly review'])
        expect(await labelsFor('budget')).toEqual(['Budget draft'])

        // WHEN: the first note is renamed, by raw SQL, into the second's word
        await executeQuery(`UPDATE notes SET title = 'Annual budget' WHERE id = 1`)

        // THEN: the old words find nothing, the new ones find the note exactly
        // once, and the neighbour sharing the word is still there — no stale
        // entry, no duplicate, no neighbour lost
        expect(await labelsFor('quarterly')).toEqual([])
        expect(await labelsFor('annual')).toEqual(['Annual budget'])
        expect(await labelsFor('budget')).toEqual(['Annual budget', 'Budget draft'])
        expect(await labelsFor('hiring')).toEqual(['Hiring plan'])

        // WHEN: the renamed note is moved to the trash
        await executeQuery(`UPDATE notes SET deleted_at = CURRENT_TIMESTAMP WHERE id = 1`)

        // THEN: the palette no longer offers it, and its neighbour stays
        expect(await labelsFor('annual')).toEqual([])
        expect(await labelsFor('budget')).toEqual(['Budget draft'])

        // WHEN: it is restored
        await executeQuery(`UPDATE notes SET deleted_at = NULL WHERE id = 1`)

        // THEN: it is findable again, once, by what it says now
        expect(await labelsFor('budget')).toEqual(['Annual budget', 'Budget draft'])

        // WHEN: the neighbour is deleted for good
        await executeQuery(`DELETE FROM notes WHERE id = 2`)

        // THEN: only the neighbour is gone
        expect(await labelsFor('budget')).toEqual(['Annual budget'])
        expect(await labelsFor('draft')).toEqual([])
        expect(await labelsFor('hiring')).toEqual(['Hiring plan'])
      }
    )
  })

  // ==========================================================================
  // 016 — Keeping the SQLite mirror fresh costs the same on a large table
  //
  // The SQLite FTS5 mirror is kept by triggers. A trigger that found the row's entry by an
  // UNINDEXED column (`DELETE … WHERE record_id = …`) would make every write to one row read the
  // WHOLE mirror, because FTS5 cannot serve that predicate; an entry addressed by its rowid costs
  // the same at every size.
  //
  // The contract is O(1) in table size, asserted without a clock: every
  // statement a trigger on the table runs for one row must reach its target by
  // key. SQLite's query planner says so for each statement — `SEARCH …`, or a
  // virtual-table scan WITH a constraint (`INDEX 0:=`), is keyed; a bare
  // `SCAN <table>` or `VIRTUAL TABLE INDEX n:` with nothing after the colon
  // reads every row. The planner's answer does not depend on the machine, so
  // the spec cannot flake the way a timing budget would.
  // ==========================================================================

  test(
    'APP-PAGES-COMMAND-SEARCH-016: on SQLite, a write to one record reaches only that record in the search index, whatever the size of the table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a searchable table on SQLite, holding rows
      await startServerWithSchema(FTS_APP, { databaseEngine: 'sqlite' })
      await executeQuery(
        `INSERT INTO notes (title, body) VALUES ('Quarterly review', ''), ('Budget draft', '')`
      )

      /** The planner's lines for `statement` that read a whole table. */
      const fullScans = async (statement: string): Promise<readonly string[]> => {
        const plan = await executeQuery(`EXPLAIN QUERY PLAN ${statement}`)
        return (plan.rows as ReadonlyArray<{ readonly detail: string }>)
          .map((row) => row.detail)
          .filter(
            (detail) =>
              detail.startsWith('SCAN ') &&
              !detail.includes('CONSTANT ROW') &&
              !/VIRTUAL TABLE INDEX \d+:\S/.test(detail)
          )
      }

      // Control: the detector reads this SQLite's plans — a lookup of the
      // mirror by its unindexed key column is a full scan, and one by rowid is not.
      expect(await fullScans(`DELETE FROM "fts__notes" WHERE record_id = '1'`)).toHaveLength(1)
      expect(await fullScans(`DELETE FROM "fts__notes" WHERE rowid = 1`)).toEqual([])

      // WHEN: every statement the triggers on the table run for one row is
      // planned, the row's old and new values standing in as constants
      const triggers = await executeQuery(
        `SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'notes'`
      )
      const bodies = (
        triggers.rows as ReadonlyArray<{ readonly name: string; readonly sql: string }>
      )
        .filter((trigger) => trigger.sql.includes('fts__notes'))
        .flatMap((trigger) =>
          trigger.sql
            .slice(
              trigger.sql.search(/\bBEGIN\b/i) + 'BEGIN'.length,
              trigger.sql.search(/\bEND\s*$/i)
            )
            .split(';')
            .map((statement) =>
              statement.replace(/\b(?:new|old)\s*\.\s*(?:"[^"]+"|\w+)/gi, '1').trim()
            )
            .filter((statement) => statement.length > 0)
            .map((statement) => ({ trigger: trigger.name, statement }))
        )
      // Control: the search index is kept by triggers on this table, so there
      // is something to plan (a mirror kept some other way would need its own spec).
      expect(bodies.length).toBeGreaterThan(0)

      const unkeyed: { trigger: string; statement: string; scans: readonly string[] }[] = []
      for (const { trigger, statement } of bodies) {
        const scans = await fullScans(statement)
        if (scans.length > 0) unkeyed.push({ trigger, statement, scans })
      }

      // THEN: none of them reads the whole mirror or the whole table
      expect(unkeyed).toEqual([])
    }
  )

  // ==========================================================================
  // 008 — A query too short to be selective is not run at all
  //
  // A single character is the worst possible input for the per-table fan-out: `%a%` matches a large
  // fraction of every text column on every table, the database would materialize all of it, and the
  // use case would then throw away everything past the first 25 rows. A palette fires this on the
  // FIRST keystroke of every search a reader ever performs.
  //
  // The floor is 2 characters and the answer is `200 []`, NOT `400`. A palette
  // types into this endpoint character by character; a 400 mid-typing is an
  // error state rendered for a user who has done nothing wrong, and the client
  // would have to special-case it to avoid flashing a failure. An empty result
  // is the honest answer to "I do not have enough to go on yet".
  //
  // 2 and not 3: a floor of 3 would silently make two-letter searches unreachable for little
  // benefit, and `%ab%` is far more selective than `%a%`.
  //
  // The 2-character positive control below is load-bearing: without it, an endpoint that returned
  // `[]` for every query would satisfy the 1-character assertion and leave the palette permanently
  // empty.
  // ==========================================================================

  test(
    'APP-PAGES-COMMAND-SEARCH-008: a single-character query returns an empty result without scanning, while a two-character query still searches',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a table holding a record that a one-character query WOULD match under a substring
      // scan — `Alpha note` contains `a`.
      await startServerWithSchema({
        name: 'command-search-min-length',
        tables: [
          {
            id: 1,
            name: 'notes',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'body', type: 'long-text' as const },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery(`INSERT INTO notes (title, body) VALUES ('Alpha note', '')`)

      // WHEN: the reader has typed a single character
      const oneChar = await request.get('/api/command-search?q=a')

      // THEN: the endpoint answers 200 with nothing — it is a valid request that
      // is simply below the selectivity floor, not a client error.
      expect(oneChar.status()).toBe(200)
      expect(await oneChar.json()).toEqual([])

      // WHEN: whitespace padding is stripped before the length is measured, a
      // padded single character is still one character.
      const paddedOneChar = await request.get(
        `/api/command-search?q=${encodeURIComponent('  a  ')}`
      )

      // THEN: same answer — the floor is measured on the trimmed query, matching
      // the trim the route already performs before the empty-query check.
      expect(paddedOneChar.status()).toBe(200)
      expect(await paddedOneChar.json()).toEqual([])

      // WHEN: the reader types a second character
      const twoChars = await request.get('/api/command-search?q=al')

      // THEN: the search runs and finds the record. The floor is exactly 2, and
      // the endpoint has not simply been silenced — one that returned `[]` unconditionally would
      // pass every assertion above and fail this one.
      expect(twoChars.status()).toBe(200)
      const results = (await twoChars.json()) as ReadonlyArray<{
        entityType: string
        label: string
      }>
      expect(results.filter((r) => r.entityType === 'record').map((r) => r.label)).toEqual([
        'Alpha note',
      ])
    }
  )

  // ==========================================================================
  // 009 — The endpoint has a request ceiling
  //
  // `/api/command-search` answers WITHOUT a session (it works anonymously and simply reports
  // `favorited: false`), and like every scanning surface — `/api/tables/*` records and activity,
  // `/api/ai/chat`, `/api/shared-views/*` — it is limited per client.
  //
  // Keyed by CLIENT IP rather than by user id, which is the one real departure
  // from the shared-views limiter it otherwise copies: that limiter runs after
  // `requireAuth()` and can rely on `session.userId`, while an anonymous caller
  // here has no id to key on. Anything else (a global counter) would let one
  // abusive client lock out every reader.
  //
  // Same envelope as `shared-view-rate-limit.ts` — 429 with `{ success: false, message, code:
  // 'RATE_LIMITED' }` and a `Retry-After` header in whole seconds. A second spelling of "you are
  // rate limited" is a client-side branch nobody asked for.
  //
  // Defaults 30 req / 60 s, tunable via `COMMAND_SEARCH_RATE_LIMIT_MAX` and
  // `COMMAND_SEARCH_RATE_LIMIT_WINDOW_MS`, read fresh per request so a test can
  // set them per server boot. 30 is half the shared-views ceiling because each
  // request here is far more expensive, and it still clears a fast typist:
  // debounced palette input produces a handful of requests per search.
  //
  // The under-ceiling assertions run first as a positive control. A middleware
  // that answered 429 unconditionally would satisfy the burst assertion alone.
  // ==========================================================================

  test(
    'APP-PAGES-COMMAND-SEARCH-009: requests past the per-client ceiling are rejected with 429 and Retry-After',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an app whose palette ceiling is lowered to 3 requests per minute
      await startServerWithSchema(
        {
          name: 'command-search-rate-limit',
          pages: [
            {
              id: '1',
              name: 'pricing',
              path: '/pricing',
              meta: { title: 'Pricing Plans' },
              components: [{ type: 'text', element: 'h1', content: 'Pricing' }],
            },
          ],
        },
        {
          env: {
            COMMAND_SEARCH_RATE_LIMIT_MAX: '3',
            COMMAND_SEARCH_RATE_LIMIT_WINDOW_MS: '60000',
          },
        }
      )

      // WHEN: the first three requests are made, filling the window exactly
      const underCeiling = [
        await request.get('/api/command-search?q=pricing'),
        await request.get('/api/command-search?q=pricing'),
        await request.get('/api/command-search?q=pricing'),
      ]

      // THEN: every one of them is served normally. Positive control — this is
      // what proves the 429 below is a CEILING rather than a blanket rejection.
      expect(underCeiling.map((r) => r.status())).toEqual([200, 200, 200])

      // WHEN: a fourth request arrives inside the same window
      const overCeiling = await request.get('/api/command-search?q=pricing')

      // THEN: it is rejected with 429
      expect(overCeiling.status()).toBe(429)

      // AND: `Retry-After` carries whole seconds until the window frees a slot
      const retryAfter = overCeiling.headers()['retry-after']
      expect(retryAfter).toBeDefined()
      expect(Number.isInteger(Number(retryAfter))).toBe(true)
      expect(Number(retryAfter)).toBeGreaterThan(0)

      // AND: the body is the canonical envelope the rest of the API already
      // uses, so a client needs exactly one handler for "rate limited".
      const body = (await overCeiling.json()) as {
        success?: boolean
        message?: string
        code?: string
      }
      expect(body.success).toBe(false)
      expect(body.code).toBe('RATE_LIMITED')
      expect(typeof body.message).toBe('string')
    }
  )

  // ==========================================================================
  // 010 — A successful search is cacheable for a short window
  //
  // A palette re-issues the same `q` constantly — backspace-and-retype, reopening the palette, an
  // arrow-key navigation that re-mounts the list — and without a cache directive each one would be
  // another full fan-out.
  //
  // `private, max-age=10` is the whole contract, and each half is chosen:
  //
  //   `private`  — results are session-dependent (the `favorited` boost reads
  //                the caller's favorites), so a shared cache MUST NOT store
  //                them. Omitting `private` would let a proxy serve one
  //                reader's favorite ordering to another.
  //   `max-age=10` — long enough to absorb the re-issues above, short enough
  //                that a record created seconds ago is discoverable. Ten
  //                seconds is the staleness a reader will not notice; a minute
  //                is the staleness that gets filed as "search is broken".
  //
  // Asserted as an exact value rather than a substring match, because a header
  // of `public, max-age=10` would satisfy a loose `max-age=10` check while
  // making per-caller results shared-cacheable — the one failure mode here with
  // a privacy consequence rather than a performance one.
  // ==========================================================================

  test(
    'APP-PAGES-COMMAND-SEARCH-010: a successful search response is privately cacheable for ten seconds',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an app with a page the palette can match
      await startServerWithSchema({
        name: 'command-search-cache-header',
        pages: [
          {
            id: '1',
            name: 'pricing',
            path: '/pricing',
            meta: { title: 'Pricing Plans' },
            components: [{ type: 'text', element: 'h1', content: 'Pricing' }],
          },
        ],
      })

      // WHEN: the palette runs a search that matches
      const hit = await request.get('/api/command-search?q=pricing')

      // THEN: the response succeeds and actually carries a result — a 200 with
      // an empty body would satisfy the header assertion while proving nothing
      // about the response the reader is served.
      expect(hit.status()).toBe(200)
      const results = (await hit.json()) as ReadonlyArray<{ label: string }>
      expect(results.some((r) => r.label === 'Pricing Plans')).toBe(true)

      // AND: it is cacheable by the reader's own browser for ten seconds, and
      // by nothing else. `private` is not decoration: the `favorited` boost
      // makes every response caller-specific.
      expect(hit.headers()['cache-control']).toBe('private, max-age=10')

      // WHEN: the search matches nothing
      const miss = await request.get('/api/command-search?q=zzzznope')

      // THEN: the empty answer is cacheable on the same terms. An empty result
      // is the response a fast typist generates most often — caching only the
      // hits would miss the traffic that actually costs a scan.
      expect(miss.status()).toBe(200)
      expect(await miss.json()).toEqual([])
      expect(miss.headers()['cache-control']).toBe('private, max-age=10')
    }
  )

  // ==========================================================================
  // 011 — A query that tokenizes to nothing falls back to plain LIKE
  //
  // This one is a GUARD. `containsInsensitive` escapes `%`, `_` and `\` and declares `ESCAPE '\'`
  // (spec 005), so a search for `%%%` returns only the rows literally containing `%%%`.
  //
  // It sits beside 007 because the FTS gate is what could break it. An FTS tokenizer handed `%%%`
  // produces ZERO terms, and a zero-term query has two natural and opposite wrong answers —
  // `to_tsquery('')` matching nothing (every punctuation search silently returns empty), or a
  // degenerate match-all candidate set (the AND then does all the work and the acceleration is a
  // no-op). Neither is visible from the 007 fixture, whose queries all tokenize cleanly.
  //
  // The contract: when the query yields no FTS terms, skip the candidate gate
  // entirely and run the escaped LIKE alone. A punctuation-only query is rare
  // and inherently unselective, so paying a scan for it is the right trade —
  // and the min-length floor from 008 means it is at least 2 characters of deliberate input.
  //
  // The decoy row is what makes this test able to fail against the second wrong
  // answer: `Discount applied` contains neither `%%%` nor `###`, so a
  // match-everything fallback returns two rows where one is correct.
  // ==========================================================================

  test(
    'APP-PAGES-COMMAND-SEARCH-011: a punctuation-only query falls back to literal matching rather than tokenizing to nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: one row whose text literally contains `%%%`, and one decoy that
      // is otherwise identical prose without it
      await startServerWithSchema({
        name: 'command-search-zero-token',
        tables: [
          {
            id: 1,
            name: 'notes',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'body', type: 'long-text' as const },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery(
        `INSERT INTO notes (title, body) VALUES
           ('Discount %%% applied', ''),
           ('Discount applied', '')`
      )

      /** The record labels the palette returns for `query`, in a stable order. */
      const labelsFor = async (query: string): Promise<readonly string[]> => {
        const response = await request.get(`/api/command-search?q=${encodeURIComponent(query)}`)
        expect(response.status()).toBe(200)
        const results = (await response.json()) as ReadonlyArray<{
          entityType: string
          label: string
        }>
        return results
          .filter((r) => r.entityType === 'record')
          .map((r) => r.label)
          .sort()
      }

      // WHEN/THEN: an ordinary word search finds both rows. Positive control —
      // it fixes what "the search is working" means before the punctuation arms
      // narrow anything.
      expect(await labelsFor('discount')).toEqual(['Discount %%% applied', 'Discount applied'])

      // WHEN/THEN: a punctuation-only query yields no FTS terms, so the
      // candidate gate is skipped and the escaped LIKE answers alone —
      // returning the row that literally contains `%%%` and NOT the decoy.
      // A tokenizer that produced an empty query and matched nothing fails the
      // first half; one that degenerated to match-all fails the second.
      expect(await labelsFor('%%%')).toEqual(['Discount %%% applied'])

      // WHEN/THEN: punctuation that appears in no row still matches nothing.
      // Without this, "returns exactly the literal row" could be satisfied by an
      // implementation that had simply hard-coded its way past the tokenizer.
      expect(await labelsFor('###')).toEqual([])
    }
  )

  // ==========================================================================
  // 012 — A view-backed table gets its index on the BASE table, and one failed
  //       target cannot take the others down with it (Postgres)
  //
  // A table carrying a `lookup` field is served as a VIEW over `<t>_base`, and
  // Postgres refuses an index on a view. Every target is reconciled inside ONE transaction, so an
  // error on one would abort it and leave each later table without its index. The index lands on
  // the base table, and each target runs under its own savepoint.
  //
  // The fixture puts the view-backed table BETWEEN two plain ones on purpose:
  // the table after it is what proves the transaction survived, and the table
  // before it is what proves a later failure did not roll an earlier success
  // back. The SQLite branch indexes the physical table, which is why this criterion is
  // Postgres-only.
  // ==========================================================================

  test(
    'APP-PAGES-COMMAND-SEARCH-012: on Postgres, a view-backed table is indexed on its base table, boot logs no reconcile warning, and the palette still matches its rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, request, serverOutput }) => {
      // GIVEN: three searchable tables, the middle one view-backed because it
      // carries a lookup
      await startServerWithSchema(
        {
          name: 'command-search-view-backed',
          tables: [
            {
              id: 1,
              name: 'programmes',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            {
              id: 2,
              name: 'enrolments',
              fields: [
                { id: 1, name: 'student', type: 'single-line-text' as const, required: true },
                {
                  id: 2,
                  name: 'programme',
                  type: 'relationship' as const,
                  relatedTable: 'programmes',
                  relationType: 'many-to-one' as const,
                },
                {
                  id: 3,
                  name: 'programme_title',
                  type: 'lookup' as const,
                  relationshipField: 'programme',
                  relatedField: 'title',
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            {
              id: 3,
              name: 'notes',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        { databaseEngine: 'postgres' }
      )

      // THEN: every target ends with a usable palette index — the view-backed
      // one on its BASE table (a view cannot hold an index), and the plain
      // tables on either side of it. The server builds them once it answers,
      // so the set is read until it is complete.
      await expect
        .poll(() => tablesWithUsablePaletteIndex(executeQuery), { timeout: 30_000 })
        .toEqual(['enrolments_base', 'notes', 'programmes'])

      // AND: that reconciliation printed no reconcile warning. Read only now,
      // once every build has ended, so an absence means something. The app
      // banner is the positive control that the captured stream is the live one.
      const output = serverOutput()
      expect(output).toContain('[CLI] App: command-search-view-backed')
      expect(output).not.toContain('could not reconcile the search index')
      expect(output).not.toContain('current transaction is aborted')

      // WHEN: rows are written to the view-backed table and a reader searches
      await executeQuery(`INSERT INTO programmes (title) VALUES ('Executive MBA')`)
      await executeQuery(`INSERT INTO enrolments (student, programme) VALUES ('Adaeze Okafor', 1)`)
      const response = await request.get('/api/command-search?q=okafor')
      expect(response.status()).toBe(200)
      const results = (await response.json()) as ReadonlyArray<{
        entityType: string
        label: string
      }>

      // THEN: the palette matches the row by its text column — indexing the
      // base table must not cost the view its search
      expect(results.filter((r) => r.entityType === 'record').map((r) => r.label)).toEqual([
        'Adaeze Okafor',
      ])
    }
  )

  // ==========================================================================
  // 022 / 023 — on PostgreSQL the server answers before its palette index is
  // built
  //
  // The palette index is reconciled on every start, migrated or not, since a
  // binary upgrade can introduce it on a config that never changes. A build that ran before the
  // port binds would keep the server deaf while it waits (a large table, a transaction holding the
  // table): a health check would restart it, and the build would start over. A transaction holding
  // an uncommitted write on the table is the deterministic stand-in for "a build that takes long":
  // any index build on it must wait for that transaction.
  // ==========================================================================

  test(
    'APP-PAGES-COMMAND-SEARCH-022: on PostgreSQL, a server whose palette index must be built answers its health check and the palette before the build ends, and the build completes once the table is free',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a support desk on PostgreSQL holding one ticket
      const first = await startServerWithSchema(supportDesk, POSTGRES_SPAWN)
      await executeQuery(`INSERT INTO tickets (subject) VALUES ('Printer jam on floor 3')`)
      // AND: its palette index is gone, as after an upgrade that introduces it
      const [built] = await ticketPaletteIndexes(executeQuery)
      expect(built?.valid).toBe(true)
      await executeQuery(`DROP INDEX "${built?.name}"`)
      // AND: an agent's transaction holds an uncommitted edit of a ticket, so
      // any index build on the tickets must wait for it
      const agent = new Pool({ connectionString: first.databaseUrl, max: 1 })
      const edit = await agent.connect()
      try {
        await edit.query('BEGIN')
        await edit.query(
          `UPDATE tickets SET subject = subject WHERE subject = 'Printer jam on floor 3'`
        )

        // WHEN: the app restarts on the same database and configuration
        await startServerWithSchema(supportDesk, POSTGRES_SPAWN)

        // THEN: it answers its health check while the agent's edit is open
        expect((await request.get('/api/health')).status()).toBe(200)
        // AND: the palette finds the ticket, unindexed, meanwhile
        expect(await paletteRecordLabels(request, 'printer')).toEqual(['Printer jam on floor 3'])
        // AND: the index is not usable yet: its build waits on the agent's edit
        expect((await ticketPaletteIndexes(executeQuery)).filter((i) => i.valid)).toEqual([])

        // WHEN: the agent's edit ends
        await edit.query('ROLLBACK')
      } finally {
        edit.release()
        await agent.end()
      }

      // THEN: without a restart, the tickets carry one usable palette index
      await expect
        .poll(async () => (await ticketPaletteIndexes(executeQuery)).map((i) => i.valid), {
          timeout: 30_000,
        })
        .toEqual([true])
      // AND: the palette still finds the ticket
      expect(await paletteRecordLabels(request, 'printer')).toEqual(['Printer jam on floor 3'])
    }
  )

  test(
    'APP-PAGES-COMMAND-SEARCH-023: on PostgreSQL, a server stopped while its palette index waits to be built starts again, answers, and ends with exactly one usable palette index and no unusable leftover',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the support desk on PostgreSQL, its palette index gone, and an
      // agent's uncommitted edit holding the tickets
      const first = await startServerWithSchema(supportDesk, POSTGRES_SPAWN)
      await executeQuery(`INSERT INTO tickets (subject) VALUES ('Badge reader offline in lobby')`)
      const [built] = await ticketPaletteIndexes(executeQuery)
      expect(built?.valid).toBe(true)
      await executeQuery(`DROP INDEX "${built?.name}"`)
      const agent = new Pool({ connectionString: first.databaseUrl, max: 1 })
      const edit = await agent.connect()
      try {
        await edit.query('BEGIN')
        await edit.query(
          `UPDATE tickets SET subject = subject WHERE subject = 'Badge reader offline in lobby'`
        )
        // AND: the app restarted, its index build waiting on the agent's edit
        await startServerWithSchema(supportDesk, POSTGRES_SPAWN)
        expect((await request.get('/api/health')).status()).toBe(200)

        // WHEN: the server is stopped mid-build and started again, the edit still open
        await startServerWithSchema(supportDesk, POSTGRES_SPAWN)

        // THEN: it answers at once again
        expect((await request.get('/api/health')).status()).toBe(200)
        expect(await paletteRecordLabels(request, 'badge')).toEqual([
          'Badge reader offline in lobby',
        ])

        // WHEN: the agent's edit ends
        await edit.query('ROLLBACK')
      } finally {
        edit.release()
        await agent.end()
      }

      // THEN: the tickets end with exactly one palette index, usable, and no
      // half-built leftover beside it
      await expect
        .poll(async () => (await ticketPaletteIndexes(executeQuery)).map((i) => i.valid), {
          timeout: 30_000,
        })
        .toEqual([true])
      expect(await paletteRecordLabels(request, 'badge')).toEqual(['Badge reader offline in lobby'])
    }
  )

  // ==========================================================================
  // 024 — two servers of one deployment starting together on PostgreSQL
  //
  // A second server reading the catalogue while the first builds a palette
  // index sees that index as not usable yet. Taken for a cut-off build, it
  // would be dropped (a drop that waits for the first build, then removes the
  // finished index) and built again: two builds, a moment with no index, and
  // the second server's work held for the whole of the first build. A server
  // leaves a palette index another server is building to that server, and goes
  // on with its other tables. Tickets come before requesters in the config, so
  // the requesters index is built while the tickets build waits only if the
  // second server did not wait on the tickets.
  // ==========================================================================

  test(
    'APP-PAGES-COMMAND-SEARCH-024: on PostgreSQL, a second server starting while the first builds a palette index leaves that index to the first, builds the indexes of its other tables meanwhile, and the tickets end with the one index the first server built',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, startPeerServer, executeQuery, request }) => {
      // GIVEN: a support desk on PostgreSQL with its tickets and its requesters,
      // both indexed for the palette
      const first = await startServerWithSchema(supportDeskWithRequesters, POSTGRES_SPAWN)
      await executeQuery(`INSERT INTO tickets (subject) VALUES ('Projector flickers in room 4')`)
      await executeQuery(`INSERT INTO requesters (full_name) VALUES ('Ines Duarte')`)
      await expect
        .poll(() => tablesWithUsablePaletteIndex(executeQuery), { timeout: 30_000 })
        .toEqual(['requesters', 'tickets'])
      // AND: both palette indexes are gone, as after an upgrade that introduces them
      for (const table of ['tickets', 'requesters']) {
        const [index] = await paletteIndexesOf(executeQuery, table)
        await executeQuery(`DROP INDEX "${index?.name}"`)
      }
      // AND: an agent's transaction holds an uncommitted edit of a ticket, so a
      // build on the tickets waits for it, while a build on the requesters does not
      const agent = new Pool({ connectionString: first.databaseUrl, max: 1 })
      const edit = await agent.connect()
      let buildingOid: number | undefined
      try {
        await edit.query('BEGIN')
        await edit.query(
          `UPDATE tickets SET subject = subject WHERE subject = 'Projector flickers in room 4'`
        )
        // AND: the app restarted, its build of the tickets index begun and waiting
        await startServerWithSchema(supportDeskWithRequesters, POSTGRES_SPAWN)
        await expect
          .poll(async () => (await paletteIndexesOf(executeQuery, 'tickets')).map((i) => i.valid), {
            timeout: 15_000,
          })
          .toEqual([false])
        buildingOid = (await paletteIndexesOf(executeQuery, 'tickets'))[0]?.oid

        // WHEN: a second server of the same deployment starts on the same database
        const second = await startPeerServer()

        // THEN: it answers its health check and the palette at once
        expect((await second.request.get('/api/health')).status()).toBe(200)
        expect(await paletteRecordLabels(second.request, 'duarte')).toEqual(['Ines Duarte'])
        // AND: while the tickets build still waits, the requesters end with a
        // usable palette index: the second server did not wait on the tickets
        await expect
          .poll(
            async () => (await paletteIndexesOf(executeQuery, 'requesters')).map((i) => i.valid),
            { timeout: 30_000 }
          )
          .toEqual([true])
        // AND: the tickets index the first server is building is still there,
        // the same one, neither dropped nor replaced
        expect(
          (await paletteIndexesOf(executeQuery, 'tickets')).map(({ oid, valid }) => ({
            oid,
            valid,
          }))
        ).toEqual([{ oid: buildingOid, valid: false }])

        // WHEN: the agent's edit ends
        await edit.query('ROLLBACK')
      } finally {
        edit.release()
        await agent.end()
      }

      // THEN: once no palette index is being built or dropped any more, the
      // tickets carry exactly one usable palette index: the one the first
      // server built, never dropped and built a second time
      await expect
        .poll(
          async () => ({
            tickets: (await paletteIndexesOf(executeQuery, 'tickets')).map(({ oid, valid }) => ({
              oid,
              valid,
            })),
            running: await paletteIndexStatementsRunning(executeQuery),
          }),
          { timeout: 30_000 }
        )
        .toEqual({ tickets: [{ oid: buildingOid, valid: true }], running: 0 })
      // AND: the palette finds the ticket
      expect(await paletteRecordLabels(request, 'projector')).toEqual([
        'Projector flickers in room 4',
      ])
    }
  )

  // ==========================================================================
  // 025 — `sovrium migrate` after a cut-off palette index build
  //
  // A build stopped half-way leaves its index in the catalogue, under the name
  // the app wants, marked unusable. A server's start drops it and builds it again, and so does the
  // migrate command: kept, it would leave the palette searching unindexed until the next start,
  // after a migrate that said nothing.
  // ==========================================================================

  test(
    'APP-PAGES-COMMAND-SEARCH-025: on PostgreSQL, sovrium migrate run after a palette index build was cut off ends with that index usable, and no unusable leftover',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a support desk on PostgreSQL holding one ticket, its palette index built
      const first = await startServerWithSchema(supportDesk, POSTGRES_SPAWN)
      const databaseUrl = first.databaseUrl ?? ''
      await executeQuery(
        `INSERT INTO tickets (subject) VALUES ('Coffee machine leaking on floor 2')`
      )
      await expect
        .poll(async () => (await ticketPaletteIndexes(executeQuery)).map((i) => i.valid), {
          timeout: 30_000,
        })
        .toEqual([true])
      const [built] = await ticketPaletteIndexes(executeQuery)
      const definition = String(
        (await executeQuery(`SELECT indexdef FROM pg_indexes WHERE indexname = $1`, [built?.name]))
          .rows[0]?.indexdef
      )

      // AND: a build of that same index was cut off half-way: begun while an
      // agent's edit held the tickets, then stopped by its time limit
      await executeQuery(`DROP INDEX "${built?.name}"`)
      const sessions = new Pool({ connectionString: databaseUrl, max: 2 })
      const edit = await sessions.connect()
      const builder = await sessions.connect()
      try {
        await edit.query('BEGIN')
        await edit.query(
          `UPDATE tickets SET subject = subject WHERE subject = 'Coffee machine leaking on floor 2'`
        )
        await builder.query(`SET statement_timeout = '1s'`)
        await expect(
          builder.query(definition.replace(/^CREATE INDEX /, 'CREATE INDEX CONCURRENTLY '))
        ).rejects.toThrow(/statement timeout/)
        await edit.query('ROLLBACK')
      } finally {
        edit.release()
        builder.release()
        await sessions.end()
      }
      expect(await ticketPaletteIndexes(executeQuery)).toEqual([
        { name: built?.name, valid: false },
      ])

      // WHEN: the operator runs the migrate command on that database
      const configPath = await createTempConfigFile(JSON.stringify(supportDesk), 'json')
      try {
        const migrated = await captureCliCommand('migrate', [configPath], {
          env: {
            DATABASE_URL: databaseUrl,
            AUTH_SECRET: 'spec-auth-secret-spec-auth-secret-000000',
            BASE_URL: 'http://localhost:3000',
          },
          timeout: 60_000,
        })

        // THEN: it succeeds
        expect(migrated.exitCode, `${migrated.stdout}\n${migrated.stderr}`).toBe(0)
      } finally {
        await rm(dirname(configPath), { recursive: true, force: true })
      }
      // AND: the tickets carry exactly one palette index, usable, and no leftover
      expect((await ticketPaletteIndexes(executeQuery)).map((i) => i.valid)).toEqual([true])
      // AND: the palette finds the ticket
      expect(await paletteRecordLabels(request, 'coffee')).toEqual([
        'Coffee machine leaking on floor 2',
      ])
    }
  )

  // ==========================================================================
  // 026 — what an operator reads while a server waits on another's build
  //
  // A server that finds another session building a palette index leaves the
  // table, reconciles its other tables, then waits for that build to end and
  // comes back to it. The wait lasts as long as the other build, which can be
  // long (a large table, a transaction holding the table), so the server says
  // once which table it waits on and says again when it has come back to it:
  // never silent, never a line per moment of the wait.
  // ==========================================================================

  test(
    'APP-PAGES-COMMAND-SEARCH-026: on PostgreSQL, a server that leaves a palette index to another session’s build says once in its log which table it waits on, and says again once that build has ended and it has come back to the table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, startPeerServer, executeQuery }) => {
      // GIVEN: the support desk on PostgreSQL, its palette index gone, an
      // agent's uncommitted edit holding the tickets, and the app restarted, its
      // build of the tickets index begun and waiting
      const first = await startServerWithSchema(supportDesk, POSTGRES_SPAWN)
      await executeQuery(`INSERT INTO tickets (subject) VALUES ('Scanner jams on floor 5')`)
      await expect
        .poll(async () => (await ticketPaletteIndexes(executeQuery)).map((i) => i.valid), {
          timeout: 30_000,
        })
        .toEqual([true])
      const [built] = await ticketPaletteIndexes(executeQuery)
      await executeQuery(`DROP INDEX "${built?.name}"`)
      const agent = new Pool({ connectionString: first.databaseUrl, max: 1 })
      const edit = await agent.connect()
      // The two lines the server prints, by their wording (DEC-1811 amendment A2)
      const waitingLine =
        /\[command-search\].*waits for the index build of another session on "tickets"/
      const backLine = /\[command-search\].*the index build of another session on "tickets" ended/
      let second: Awaited<ReturnType<typeof startPeerServer>> | undefined
      try {
        await edit.query('BEGIN')
        await edit.query(
          `UPDATE tickets SET subject = subject WHERE subject = 'Scanner jams on floor 5'`
        )
        await startServerWithSchema(supportDesk, POSTGRES_SPAWN)
        await expect
          .poll(async () => (await ticketPaletteIndexes(executeQuery)).map((i) => i.valid), {
            timeout: 15_000,
          })
          .toEqual([false])

        // WHEN: a second server of the same deployment starts on the same database
        second = await startPeerServer()
        const peer = second

        // THEN: its log names the table it leaves to the other build, once
        await expect
          .poll(
            () =>
              peer
                .output()
                .split('\n')
                .filter((line) => waitingLine.exec(line) !== null).length,
            {
              timeout: 30_000,
            }
          )
          .toBe(1)
        // AND: it has not claimed to be back while the build still waits
        expect(
          peer
            .output()
            .split('\n')
            .some((line) => backLine.exec(line) !== null)
        ).toBe(false)

        // WHEN: the agent's edit ends, so the other build ends
        await edit.query('ROLLBACK')
      } finally {
        edit.release()
        await agent.end()
      }

      // THEN: the second server says it came back to the tickets, once, and the
      // waiting line was never repeated
      const peer = second
      await expect
        .poll(
          () =>
            peer
              ?.output()
              .split('\n')
              .filter((line) => backLine.exec(line) !== null).length,
          {
            timeout: 30_000,
          }
        )
        .toBe(1)
      expect(
        peer
          ?.output()
          .split('\n')
          .filter((line) => waitingLine.exec(line) !== null).length
      ).toBe(1)
      // AND: the tickets end with one usable palette index
      await expect
        .poll(async () => (await ticketPaletteIndexes(executeQuery)).map((i) => i.valid), {
          timeout: 30_000,
        })
        .toEqual([true])
    }
  )

  // ==========================================================================
  // 013 / 014 — page results follow the page's `access` (US-PAGES-PUBLIC-SEARCH-010)
  //
  // Every page candidate, declared page or content-directory article, passes the router's
  // page-access check for THIS caller.
  // ==========================================================================

  test(
    'APP-PAGES-COMMAND-SEARCH-013: a visitor who is not signed in finds public pages but nothing that sits behind access',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the intranet, and a visitor with no session
      await startServerWithSchema(INTRANET_PALETTE_APP)

      // WHEN / THEN: public pages still answer — the palette is a public docs
      // search too, and the access check leaves them findable
      expect(await paletteAs(page, 'about')).toContain('About Northwind')
      expect(await paletteAs(page, 'setup')).toContain('/docs/setup')

      // WHEN: the visitor searches a word from inside a gated article's body
      const byBody = await paletteAs(page, 'EUR')

      // THEN: neither the members' article nor the admins' one answers — no
      // title, no path, no excerpt of the body
      for (const leaked of [
        'Travel Expense Limits',
        '/handbook/',
        'Hotel nights',
        'Salary Bands 2026',
        '/leadership/',
        '58,000',
      ]) {
        expect(byBody).not.toContain(leaked)
      }

      // WHEN / THEN: gated declared pages are not found by their titles either
      expect(await paletteAs(page, 'directory')).not.toContain('Staff Directory')
      expect(await paletteAs(page, 'minutes')).not.toContain('Board Minutes')
    }
  )

  test(
    'APP-PAGES-COMMAND-SEARCH-014: a signed-in reader finds the gated pages their role may open and none restricted to another role',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      page,
    }) => {
      // GIVEN: the intranet, and a member signed in
      await startServerWithSchema(INTRANET_PALETTE_APP)
      await createAuthenticatedMember(PALETTE_MEMBER)

      // WHEN: the member searches a word both handbooks carry in their bodies
      const memberByBody = await paletteAs(page, 'EUR')

      // THEN: the members' article answers with its path, the admins' does not
      expect(memberByBody).toContain('Travel Expense Limits')
      expect(memberByBody).toContain('/handbook/travel-expenses')
      expect(memberByBody).not.toContain('Salary Bands 2026')
      expect(memberByBody).not.toContain('58,000')

      // AND: the gated page for signed-in readers answers, the admin-only one does not
      expect(await paletteAs(page, 'directory')).toContain('Staff Directory')
      expect(await paletteAs(page, 'minutes')).not.toContain('Board Minutes')

      // WHEN: an admin signs in and runs the same searches
      await createAuthenticatedAdmin(PALETTE_ADMIN)

      // THEN: the admin-only article and page answer — the filter follows the role
      expect(await paletteAs(page, 'EUR')).toContain('Salary Bands 2026')
      expect(await paletteAs(page, 'minutes')).toContain('Board Minutes')
    }
  )

  // ==========================================================================
  // 017 / 018 / 019 — record results follow the table's row-level read rule
  //
  // The palette asks the records API's own question: the reader's effective roles on the table
  // (assignment roles included where the table has row-level rules), then the rule's predicate on
  // the rows.
  //
  // 017 is the row a rule hides. 018 is its control: a reader the table admits only through an
  // assignment role finds the rows that assignment opens. 019 is the other control: an
  // admin-equivalent reader is not narrowed at all. 020 pins the table-level half of the same
  // question: a table no account role opens, opened to her through her group, answers her in the
  // palette as the records API answers her.
  // ==========================================================================

  test(
    'APP-PAGES-COMMAND-SEARCH-017: a member whose row rule hides a record finds neither its label nor its id in the palette',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedUser, executeQuery, page }) => {
      // GIVEN: the support desk, and a member assigned to the North client only
      await startServerWithSchema(SUPPORT_DESK_APP as never)
      const { user } = await createAuthenticatedUser({
        email: 'lea.martin@north-freight.example',
        password: 'MemberPass123!',
        name: 'Lea Martin',
      })
      await executeQuery([...SUPPORT_DESK_ROWS, assignClients(user.id, ['c1'], 'customer-member')])

      // AND: the records API hides a South ticket from her
      const direct = await page.request.get('/api/tables/tickets/records/2')
      expect(direct.status()).toBe(404)

      // WHEN: she searches the word only South tickets carry
      const bySouth = await paletteRecordsAs(page, 'South')

      // THEN: no ticket answers — neither its label nor its id
      expect(labelsIn(bySouth, 'tickets')).toEqual([])
      expect(bySouth.filter((record) => record.tableName === 'tickets')).toEqual([])

      // WHEN: she searches a word every ticket carries
      const byTicket = await paletteRecordsAs(page, 'ticket')

      // THEN: exactly the ticket her rule admits answers, although thirty hidden
      // tickets match the same word and were stored first
      expect(byTicket.filter((record) => record.tableName === 'tickets')).toEqual([
        { tableName: 'tickets', entityId: '31', label: 'North ticket' },
      ])
    }
  )

  test(
    'APP-PAGES-COMMAND-SEARCH-018: a reader whose assignment role opens a table finds the records that assignment admits, and only those',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedUser, executeQuery, page }) => {
      // GIVEN: the support desk, and a member who holds `customer-admin` on the
      // South client through an assignment — not as her account role
      await startServerWithSchema(SUPPORT_DESK_APP as never)
      const { user } = await createAuthenticatedUser({
        email: 'sami.benali@south-logistics.example',
        password: 'MemberPass123!',
        name: 'Sami Benali',
      })
      await executeQuery([...SUPPORT_DESK_ROWS, assignClients(user.id, ['c2'], 'customer-admin')])

      // AND: the records API lists her the South escalation alone
      const listed = await page.request.get('/api/tables/escalations/records')
      expect(listed.status()).toBe(200)
      const listedTitles = (
        (await listed.json()) as { records: { fields: { title: string } }[] }
      ).records.map((record) => record.fields.title)
      expect(listedTitles).toEqual(['South escalation'])

      // WHEN: she searches a word both escalations carry
      const byEscalation = await paletteRecordsAs(page, 'escalation')

      // THEN: the palette answers what the records API answers — the escalation
      // her assignment admits, and not the one it does not
      expect(labelsIn(byEscalation, 'escalations')).toEqual(['South escalation'])
    }
  )

  test(
    'APP-PAGES-COMMAND-SEARCH-019: an admin finds every record a row rule would narrow for others',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, executeQuery, page }) => {
      // GIVEN: the support desk, and an admin with no assignment at all
      await startServerWithSchema(SUPPORT_DESK_APP as never)
      await createAuthenticatedAdmin({
        email: 'omar.haddad@support-desk.example',
        password: 'AdminPass123!',
        name: 'Omar Haddad',
      })
      await executeQuery(SUPPORT_DESK_ROWS)

      // WHEN: she searches each client's records
      const byNorth = await paletteRecordsAs(page, 'North')

      // THEN: both clients' tickets and escalations answer her
      expect(labelsIn(byNorth, 'tickets')).toEqual(['North ticket'])
      expect(labelsIn(byNorth, 'escalations')).toEqual(['North escalation'])
      // AND: thirty South tickets match, so the admin fills the record cap with
      // them — the scan has no ORDER BY, so assert the count, not one title
      const southTickets = labelsIn(await paletteRecordsAs(page, 'South ticket'), 'tickets')
      expect(southTickets).toHaveLength(25)
      expect(southTickets.every((label) => label.startsWith('South ticket '))).toBe(true)
      expect(labelsIn(await paletteRecordsAs(page, 'escalation'), 'escalations')).toEqual([
        'North escalation',
        'South escalation',
      ])
    }
  )

  test(
    'APP-PAGES-COMMAND-SEARCH-020: a reader whose group opens a table finds its records in the palette, as the records API lists them',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
      page,
    }) => {
      // GIVEN: the support desk, an admin (the first account, so the org owner),
      // and a member outside every group
      await startServerWithSchema(SUPPORT_DESK_APP as never)
      await executeQuery(SUPPORT_DESK_ROWS)
      await createAuthenticatedAdmin({
        email: 'omar.haddad@support-desk.example',
        password: 'AdminPass123!',
        name: 'Omar Haddad',
      })
      await createAuthenticatedUser({
        email: 'paul.roche@support-desk.example',
        password: 'MemberPass123!',
        name: 'Paul Roche',
      })

      // AND: no runbook answers him — the group gate is live, not open to all
      expect(labelsIn(await paletteRecordsAs(page, 'runbook'), 'runbooks')).toEqual([])

      // AND: a second member, whom the admin puts in the dispatch group
      const { user } = await createAuthenticatedUser({
        email: 'nadia.kone@support-desk.example',
        password: 'MemberPass123!',
        name: 'Nadia Kone',
      })
      await signIn({ email: 'omar.haddad@support-desk.example', password: 'AdminPass123!' })
      await joinDispatch(page, user.id)
      await signIn({ email: 'nadia.kone@support-desk.example', password: 'MemberPass123!' })

      // AND: the records API lists her both runbooks
      const listed = await page.request.get('/api/tables/runbooks/records')
      expect(listed.status()).toBe(200)
      const listedTitles = (
        (await listed.json()) as { records: { fields: { title: string } }[] }
      ).records
        .map((record) => record.fields.title)
        .toSorted()
      expect(listedTitles).toEqual(['Cold-chain runbook', 'Customs hold runbook'])

      // WHEN: she searches a word both runbooks carry
      const byRunbook = await paletteRecordsAs(page, 'runbook')

      // THEN: the palette answers what the records API answers
      expect(labelsIn(byRunbook, 'runbooks').toSorted()).toEqual(listedTitles)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  //
  // The Postgres view-backed arm rolls up in `-HARDENING-REGRESSION-2` below.

  test(
    'APP-PAGES-COMMAND-SEARCH-HARDENING-REGRESSION: a reader searches the palette without the endpoint doing unbounded work',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      serverOutput,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      page,
      createAuthenticatedUser,
      signIn,
      startPeerServer,
    }) => {
      // GIVEN: one app carrying a matchable page and a searchable table, with
      // the palette ceiling lowered so the burst step stays cheap. The whole
      // hardening contract is observable from this single boot except the
      // cross-dialect freshness arm, which the `eachDialect` @spec above owns —
      // this pass keeps the workflow rolled up, not re-proves parity.
      await startServerWithSchema(
        {
          name: 'command-search-hardening-regression',
          pages: [
            {
              id: '1',
              name: 'pricing',
              path: '/pricing',
              meta: { title: 'Pricing Plans' },
              components: [{ type: 'text', element: 'h1', content: 'Pricing' }],
            },
          ],
          tables: [
            {
              id: 1,
              name: 'notes',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
                { id: 2, name: 'body', type: 'long-text' as const },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        {
          env: {
            COMMAND_SEARCH_RATE_LIMIT_MAX: '12',
            COMMAND_SEARCH_RATE_LIMIT_WINDOW_MS: '60000',
          },
        }
      )
      await executeQuery(
        `INSERT INTO notes (title, body) VALUES
           ('Quarterly review', ''),
           ('Alpha note', ''),
           ('Discount %%% applied', ''),
           ('Discount applied', '')`
      )

      /** The record labels the palette returns for `query`, in a stable order. */
      const labelsFor = async (query: string): Promise<readonly string[]> => {
        const response = await request.get(`/api/command-search?q=${encodeURIComponent(query)}`)
        expect(response.status()).toBe(200)
        const results = (await response.json()) as ReadonlyArray<{
          entityType: string
          label: string
        }>
        return results
          .filter((r) => r.entityType === 'record')
          .map((r) => r.label)
          .sort()
      }

      await test.step('APP-PAGES-COMMAND-SEARCH-007: word-prefix matching is fresh, mid-word substrings are not matched', async () => {
        // Fresh: the rows above were written by raw SQL, with no application
        // indexing step between the INSERT and this query.
        expect(await labelsFor('quarterly')).toEqual(['Quarterly review'])
        expect(await labelsFor('quart')).toEqual(['Quarterly review'])
        expect(await labelsFor('uarterl')).toEqual([])
      })

      await test.step('APP-PAGES-COMMAND-SEARCH-008: a one-character query is not scanned, a two-character query is', async () => {
        const oneChar = await request.get('/api/command-search?q=a')
        expect(oneChar.status()).toBe(200)
        expect(await oneChar.json()).toEqual([])
        expect(await labelsFor('al')).toEqual(['Alpha note'])
      })

      await test.step('APP-PAGES-COMMAND-SEARCH-010: a search response is privately cacheable for ten seconds', async () => {
        const response = await request.get('/api/command-search?q=pricing')
        expect(response.status()).toBe(200)
        const results = (await response.json()) as ReadonlyArray<{ label: string }>
        expect(results.some((r) => r.label === 'Pricing Plans')).toBe(true)
        expect(response.headers()['cache-control']).toBe('private, max-age=10')
      })

      await test.step('APP-PAGES-COMMAND-SEARCH-011: a punctuation-only query falls back to literal matching', async () => {
        expect(await labelsFor('%%%')).toEqual(['Discount %%% applied'])
        expect(await labelsFor('###')).toEqual([])
      })

      await test.step('APP-PAGES-COMMAND-SEARCH-009: the per-client ceiling rejects a burst with 429 and Retry-After', async () => {
        // Runs LAST on purpose: it deliberately exhausts the window, so any
        // step after it would see 429s for reasons of its own making. The
        // ceiling is 12 and the steps above have already spent several slots,
        // so this burst is sized to overflow whatever remains.
        const statuses: number[] = []
        for (let i = 0; i < 20; i++) {
          const response = await request.get('/api/command-search?q=pricing')
          statuses.push(response.status())
          if (response.status() === 429) {
            const retryAfter = response.headers()['retry-after']
            expect(retryAfter).toBeDefined()
            expect(Number(retryAfter)).toBeGreaterThan(0)
            const body = (await response.json()) as { success?: boolean; code?: string }
            expect(body.success).toBe(false)
            expect(body.code).toBe('RATE_LIMITED')
            break
          }
        }
        // At least one request was served before the ceiling bit, and at least
        // one was rejected by it — a limiter that answered 429 to everything
        // fails the first of these.
        expect(statuses.filter((s) => s === 200).length).toBeGreaterThanOrEqual(1)
        expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(1)
      })

      {
        // The server log spans every boot of this test: this story reads only
        // what its own boot printed.
        let logStart = 0

        await test.step('APP-PAGES-COMMAND-SEARCH-HARDENING-REGRESSION-2: a Postgres app with a view-backed table boots with every palette index in place', async () => {
          logStart = serverOutput().length
          await startServerWithSchema(
            {
              name: 'command-search-view-backed-regression',
              tables: [
                {
                  id: 1,
                  name: 'programmes',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                {
                  id: 2,
                  name: 'enrolments',
                  fields: [
                    { id: 1, name: 'student', type: 'single-line-text' as const, required: true },
                    {
                      id: 2,
                      name: 'programme',
                      type: 'relationship' as const,
                      relatedTable: 'programmes',
                      relationType: 'many-to-one' as const,
                    },
                    {
                      id: 3,
                      name: 'programme_title',
                      type: 'lookup' as const,
                      relationshipField: 'programme',
                      relatedField: 'title',
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                {
                  id: 3,
                  name: 'notes',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
            },
            { freshDatabase: true, databaseEngine: 'postgres' }
          )
        })

        await test.step('APP-PAGES-COMMAND-SEARCH-012: the base table is indexed, no reconcile warning, and the palette matches the row', async () => {
          await expect
            .poll(() => tablesWithUsablePaletteIndex(executeQuery), { timeout: 30_000 })
            .toEqual(['enrolments_base', 'notes', 'programmes'])

          const output = serverOutput().slice(logStart)
          expect(output).toContain('[CLI] App: command-search-view-backed-regression')
          expect(output).not.toContain('could not reconcile the search index')

          await executeQuery(`INSERT INTO programmes (title) VALUES ('Executive MBA')`)
          await executeQuery(
            `INSERT INTO enrolments (student, programme) VALUES ('Adaeze Okafor', 1)`
          )
          const response = await request.get('/api/command-search?q=okafor')
          expect(response.status()).toBe(200)
          const results = (await response.json()) as ReadonlyArray<{
            entityType: string
            label: string
          }>
          expect(results.filter((r) => r.entityType === 'record').map((r) => r.label)).toEqual([
            'Adaeze Okafor',
          ])
        })
      }

      {
        await test.step('APP-PAGES-COMMAND-SEARCH-HARDENING-REGRESSION-3: a visitor, a member and an admin each search the palette and find exactly the pages they may open', async () => {
          // GIVEN: the intranet, booted once for every audience
          await startServerWithSchema(INTRANET_PALETTE_APP, { freshDatabase: true })
        })

        await test.step('APP-PAGES-COMMAND-SEARCH-013: a visitor finds public pages and nothing behind access', async () => {
          expect(await paletteAs(page, 'setup')).toContain('/docs/setup')
          const byBody = await paletteAs(page, 'EUR')
          expect(byBody).not.toContain('Travel Expense Limits')
          expect(byBody).not.toContain('Salary Bands 2026')
          expect(await paletteAs(page, 'minutes')).not.toContain('Board Minutes')
        })

        await test.step('APP-PAGES-COMMAND-SEARCH-014: a member finds the members pages, an admin finds the admin pages', async () => {
          await createAuthenticatedMember(PALETTE_MEMBER)
          const memberByBody = await paletteAs(page, 'EUR')
          expect(memberByBody).toContain('Travel Expense Limits')
          expect(memberByBody).not.toContain('Salary Bands 2026')
          expect(await paletteAs(page, 'directory')).toContain('Staff Directory')
          await createAuthenticatedAdmin(PALETTE_ADMIN)
          expect(await paletteAs(page, 'minutes')).toContain('Board Minutes')
        })
      }

      {
        const labelsFor = async (query: string): Promise<readonly string[]> => {
          const response = await request.get(`/api/command-search?q=${encodeURIComponent(query)}`)
          expect(response.status()).toBe(200)
          const results = (await response.json()) as ReadonlyArray<{
            entityType: string
            label: string
          }>
          return results
            .filter((r) => r.entityType === 'record')
            .map((r) => r.label)
            .sort()
        }

        await test.step('APP-PAGES-COMMAND-SEARCH-HARDENING-REGRESSION-4: an editor renames, trashes, restores and deletes notes, and the palette follows every change on SQLite', async () => {
          await startServerWithSchema(FTS_APP, { freshDatabase: true, databaseEngine: 'sqlite' })
          await executeQuery(
            `INSERT INTO notes (title, body) VALUES
               ('Quarterly review', ''),
               ('Budget draft', ''),
               ('Hiring plan', '')`
          )
        })

        await test.step('APP-PAGES-COMMAND-SEARCH-015: an edit, a delete and a restore each reach the palette, and only the changed note moves', async () => {
          await executeQuery(`UPDATE notes SET title = 'Annual budget' WHERE id = 1`)
          expect(await labelsFor('quarterly')).toEqual([])
          expect(await labelsFor('budget')).toEqual(['Annual budget', 'Budget draft'])
          await executeQuery(`UPDATE notes SET deleted_at = CURRENT_TIMESTAMP WHERE id = 1`)
          expect(await labelsFor('budget')).toEqual(['Budget draft'])
          await executeQuery(`UPDATE notes SET deleted_at = NULL WHERE id = 1`)
          expect(await labelsFor('budget')).toEqual(['Annual budget', 'Budget draft'])
          await executeQuery(`DELETE FROM notes WHERE id = 2`)
          expect(await labelsFor('budget')).toEqual(['Annual budget'])
          expect(await labelsFor('hiring')).toEqual(['Hiring plan'])
        })
      }

      {
        await test.step('APP-PAGES-COMMAND-SEARCH-HARDENING-REGRESSION-5: a large notes table on SQLite keeps its search index by key, so one edit costs the same at any size', async () => {
          await startServerWithSchema(FTS_APP, { freshDatabase: true, databaseEngine: 'sqlite' })
        })

        await test.step('APP-PAGES-COMMAND-SEARCH-016: every statement the index triggers run for one row is planned by key', async () => {
          const triggers = await executeQuery(
            `SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'notes'`
          )
          const statements = (
            triggers.rows as ReadonlyArray<{ readonly name: string; readonly sql: string }>
          )
            .filter((trigger) => trigger.sql.includes('fts__notes'))
            .flatMap((trigger) =>
              trigger.sql
                .slice(
                  trigger.sql.search(/\bBEGIN\b/i) + 'BEGIN'.length,
                  trigger.sql.search(/\bEND\s*$/i)
                )
                .split(';')
                .map((statement) =>
                  statement.replace(/\b(?:new|old)\s*\.\s*(?:"[^"]+"|\w+)/gi, '1').trim()
                )
                .filter((statement) => statement.length > 0)
            )
          expect(statements.length).toBeGreaterThan(0)
          const unkeyed: string[] = []
          for (const statement of statements) {
            const plan = await executeQuery(`EXPLAIN QUERY PLAN ${statement}`)
            const scans = (plan.rows as ReadonlyArray<{ readonly detail: string }>)
              .map((row) => row.detail)
              .filter(
                (detail) =>
                  detail.startsWith('SCAN ') &&
                  !detail.includes('CONSTANT ROW') &&
                  !/VIRTUAL TABLE INDEX \d+:\S/.test(detail)
              )
            if (scans.length > 0) unkeyed.push(statement)
          }
          expect(unkeyed).toEqual([])
        })
      }

      {
        await test.step('APP-PAGES-COMMAND-SEARCH-HARDENING-REGRESSION-6: a scoped member, an assigned reader, an admin and a group member each search the palette and find exactly the records the records API shows them', async () => {
          // GIVEN: the support desk, booted once for every reader
          await startServerWithSchema(SUPPORT_DESK_APP as never, { freshDatabase: true })
          await executeQuery(SUPPORT_DESK_ROWS)
        })

        await test.step('APP-PAGES-COMMAND-SEARCH-017: a member finds no record her row rule hides', async () => {
          const { user } = await createAuthenticatedUser({
            email: 'lea.martin@north-freight.example',
            password: 'MemberPass123!',
            name: 'Lea Martin',
          })
          await executeQuery(assignClients(user.id, ['c1'], 'customer-member'))
          expect(labelsIn(await paletteRecordsAs(page, 'South'), 'tickets')).toEqual([])
          const byTicket = await paletteRecordsAs(page, 'ticket')
          expect(byTicket.filter((record) => record.tableName === 'tickets')).toEqual([
            { tableName: 'tickets', entityId: '31', label: 'North ticket' },
          ])
        })

        await test.step('APP-PAGES-COMMAND-SEARCH-018: an assignment role opens the table and its rule still narrows it', async () => {
          const { user } = await createAuthenticatedUser({
            email: 'sami.benali@south-logistics.example',
            password: 'MemberPass123!',
            name: 'Sami Benali',
          })
          await executeQuery(assignClients(user.id, ['c2'], 'customer-admin'))
          expect(labelsIn(await paletteRecordsAs(page, 'escalation'), 'escalations')).toEqual([
            'South escalation',
          ])
        })

        await test.step('APP-PAGES-COMMAND-SEARCH-019: an admin finds the records a rule narrows for others', async () => {
          await createAuthenticatedAdmin({
            email: 'omar.haddad@support-desk.example',
            password: 'AdminPass123!',
            name: 'Omar Haddad',
          })
          expect(labelsIn(await paletteRecordsAs(page, 'escalation'), 'escalations')).toEqual([
            'North escalation',
            'South escalation',
          ])
          expect(labelsIn(await paletteRecordsAs(page, 'North'), 'tickets')).toEqual([
            'North ticket',
          ])
        })

        await test.step('APP-PAGES-COMMAND-SEARCH-020: a group opens a table no role opens, and its records answer', async () => {
          const { user } = await createAuthenticatedUser({
            email: 'nadia.kone@support-desk.example',
            password: 'MemberPass123!',
            name: 'Nadia Kone',
          })
          expect(labelsIn(await paletteRecordsAs(page, 'runbook'), 'runbooks')).toEqual([])
          // Omar, the administrator, manages the groups
          await signIn({ email: 'omar.haddad@support-desk.example', password: 'AdminPass123!' })
          await joinDispatch(page, user.id)
          await signIn({ email: 'nadia.kone@support-desk.example', password: 'MemberPass123!' })
          expect(labelsIn(await paletteRecordsAs(page, 'runbook'), 'runbooks').toSorted()).toEqual([
            'Cold-chain runbook',
            'Customs hold runbook',
          ])
        })
      }

      {
        // The support desk's database, kept across the restarts of both steps.
        let databaseUrl = ''

        await test.step('APP-PAGES-COMMAND-SEARCH-022: on PostgreSQL, a server whose palette index must be built answers and searches before the build ends, and the build completes once the table is free', async () => {
          const first = await startServerWithSchema(supportDesk, {
            ...POSTGRES_SPAWN,
            freshDatabase: true,
          })
          databaseUrl = first.databaseUrl ?? ''
          await executeQuery(`INSERT INTO tickets (subject) VALUES ('Printer jam on floor 3')`)
          const [built] = await ticketPaletteIndexes(executeQuery)
          expect(built?.valid).toBe(true)
          await executeQuery(`DROP INDEX "${built?.name}"`)
          const agent = new Pool({ connectionString: databaseUrl, max: 1 })
          const edit = await agent.connect()
          try {
            await edit.query('BEGIN')
            await edit.query(
              `UPDATE tickets SET subject = subject WHERE subject = 'Printer jam on floor 3'`
            )
            await startServerWithSchema(supportDesk, POSTGRES_SPAWN)
            expect((await request.get('/api/health')).status()).toBe(200)
            expect(await paletteRecordLabels(request, 'printer')).toEqual([
              'Printer jam on floor 3',
            ])
            expect((await ticketPaletteIndexes(executeQuery)).filter((i) => i.valid)).toEqual([])
            await edit.query('ROLLBACK')
          } finally {
            edit.release()
            await agent.end()
          }
          await expect
            .poll(async () => (await ticketPaletteIndexes(executeQuery)).map((i) => i.valid), {
              timeout: 30_000,
            })
            .toEqual([true])
          expect(await paletteRecordLabels(request, 'printer')).toEqual(['Printer jam on floor 3'])
        })

        await test.step('APP-PAGES-COMMAND-SEARCH-023: on PostgreSQL, a server stopped while its palette index waits to be built starts again, answers, and ends with exactly one usable palette index', async () => {
          await executeQuery(
            `INSERT INTO tickets (subject) VALUES ('Badge reader offline in lobby')`
          )
          const [built] = await ticketPaletteIndexes(executeQuery)
          expect(built?.valid).toBe(true)
          await executeQuery(`DROP INDEX "${built?.name}"`)
          const agent = new Pool({ connectionString: databaseUrl, max: 1 })
          const edit = await agent.connect()
          try {
            await edit.query('BEGIN')
            await edit.query(
              `UPDATE tickets SET subject = subject WHERE subject = 'Badge reader offline in lobby'`
            )
            await startServerWithSchema(supportDesk, POSTGRES_SPAWN)
            expect((await request.get('/api/health')).status()).toBe(200)
            await startServerWithSchema(supportDesk, POSTGRES_SPAWN)
            expect((await request.get('/api/health')).status()).toBe(200)
            expect(await paletteRecordLabels(request, 'badge')).toEqual([
              'Badge reader offline in lobby',
            ])
            await edit.query('ROLLBACK')
          } finally {
            edit.release()
            await agent.end()
          }
          await expect
            .poll(async () => (await ticketPaletteIndexes(executeQuery)).map((i) => i.valid), {
              timeout: 30_000,
            })
            .toEqual([true])
          expect(await paletteRecordLabels(request, 'badge')).toEqual([
            'Badge reader offline in lobby',
          ])
        })

        await test.step('APP-PAGES-COMMAND-SEARCH-025: on PostgreSQL, sovrium migrate run after a palette index build was cut off ends with that index usable, and no unusable leftover', async () => {
          await executeQuery(
            `INSERT INTO tickets (subject) VALUES ('Coffee machine leaking on floor 2')`
          )
          const [built] = await ticketPaletteIndexes(executeQuery)
          expect(built?.valid).toBe(true)
          const definition = String(
            (
              await executeQuery(`SELECT indexdef FROM pg_indexes WHERE indexname = $1`, [
                built?.name,
              ])
            ).rows[0]?.indexdef
          )
          await executeQuery(`DROP INDEX "${built?.name}"`)
          const sessions = new Pool({ connectionString: databaseUrl, max: 2 })
          const edit = await sessions.connect()
          const builder = await sessions.connect()
          try {
            await edit.query('BEGIN')
            await edit.query(
              `UPDATE tickets SET subject = subject WHERE subject = 'Coffee machine leaking on floor 2'`
            )
            await builder.query(`SET statement_timeout = '1s'`)
            await expect(
              builder.query(definition.replace(/^CREATE INDEX /, 'CREATE INDEX CONCURRENTLY '))
            ).rejects.toThrow(/statement timeout/)
            await edit.query('ROLLBACK')
          } finally {
            edit.release()
            builder.release()
            await sessions.end()
          }
          expect(await ticketPaletteIndexes(executeQuery)).toEqual([
            { name: built?.name, valid: false },
          ])
          const configPath = await createTempConfigFile(JSON.stringify(supportDesk), 'json')
          try {
            const migrated = await captureCliCommand('migrate', [configPath], {
              env: {
                DATABASE_URL: databaseUrl,
                AUTH_SECRET: 'spec-auth-secret-spec-auth-secret-000000',
                BASE_URL: 'http://localhost:3000',
              },
              timeout: 60_000,
            })
            expect(migrated.exitCode, `${migrated.stdout}\n${migrated.stderr}`).toBe(0)
          } finally {
            await rm(dirname(configPath), { recursive: true, force: true })
          }
          expect((await ticketPaletteIndexes(executeQuery)).map((i) => i.valid)).toEqual([true])
          expect(await paletteRecordLabels(request, 'coffee')).toEqual([
            'Coffee machine leaking on floor 2',
          ])
        })
      }

      await test.step('APP-PAGES-COMMAND-SEARCH-024: on PostgreSQL, a second server starting while the first builds a palette index leaves that index to the first, builds the indexes of its other tables meanwhile, and the tickets end with the one index the first server built', async () => {
        const first = await startServerWithSchema(supportDeskWithRequesters, {
          ...POSTGRES_SPAWN,
          freshDatabase: true,
        })
        await executeQuery(`INSERT INTO tickets (subject) VALUES ('Projector flickers in room 4')`)
        await executeQuery(`INSERT INTO requesters (full_name) VALUES ('Ines Duarte')`)
        await expect
          .poll(() => tablesWithUsablePaletteIndex(executeQuery), { timeout: 30_000 })
          .toEqual(['requesters', 'tickets'])
        for (const table of ['tickets', 'requesters']) {
          const [index] = await paletteIndexesOf(executeQuery, table)
          await executeQuery(`DROP INDEX "${index?.name}"`)
        }
        const agent = new Pool({ connectionString: first.databaseUrl, max: 1 })
        const edit = await agent.connect()
        let buildingOid: number | undefined
        try {
          await edit.query('BEGIN')
          await edit.query(
            `UPDATE tickets SET subject = subject WHERE subject = 'Projector flickers in room 4'`
          )
          await startServerWithSchema(supportDeskWithRequesters, POSTGRES_SPAWN)
          await expect
            .poll(
              async () => (await paletteIndexesOf(executeQuery, 'tickets')).map((i) => i.valid),
              { timeout: 15_000 }
            )
            .toEqual([false])
          buildingOid = (await paletteIndexesOf(executeQuery, 'tickets'))[0]?.oid
          const second = await startPeerServer()
          expect((await second.request.get('/api/health')).status()).toBe(200)
          expect(await paletteRecordLabels(second.request, 'duarte')).toEqual(['Ines Duarte'])
          await expect
            .poll(
              async () => (await paletteIndexesOf(executeQuery, 'requesters')).map((i) => i.valid),
              { timeout: 30_000 }
            )
            .toEqual([true])
          expect(
            (await paletteIndexesOf(executeQuery, 'tickets')).map(({ oid, valid }) => ({
              oid,
              valid,
            }))
          ).toEqual([{ oid: buildingOid, valid: false }])
          await edit.query('ROLLBACK')
        } finally {
          edit.release()
          await agent.end()
        }
        await expect
          .poll(
            async () => ({
              tickets: (await paletteIndexesOf(executeQuery, 'tickets')).map(({ oid, valid }) => ({
                oid,
                valid,
              })),
              running: await paletteIndexStatementsRunning(executeQuery),
            }),
            { timeout: 30_000 }
          )
          .toEqual({ tickets: [{ oid: buildingOid, valid: true }], running: 0 })
        expect(await paletteRecordLabels(request, 'projector')).toEqual([
          'Projector flickers in room 4',
        ])
      })

      await test.step('APP-PAGES-COMMAND-SEARCH-026: on PostgreSQL, a server that leaves a palette index to another session’s build says once in its log which table it waits on, and says again once that build has ended and it has come back to the table', async () => {
        const first = await startServerWithSchema(supportDesk, {
          ...POSTGRES_SPAWN,
          freshDatabase: true,
        })
        await executeQuery(`INSERT INTO tickets (subject) VALUES ('Scanner jams on floor 5')`)
        await expect
          .poll(async () => (await ticketPaletteIndexes(executeQuery)).map((i) => i.valid), {
            timeout: 30_000,
          })
          .toEqual([true])
        const [built] = await ticketPaletteIndexes(executeQuery)
        await executeQuery(`DROP INDEX "${built?.name}"`)
        const agent = new Pool({ connectionString: first.databaseUrl, max: 1 })
        const edit = await agent.connect()
        const waitingLine =
          /\[command-search\].*waits for the index build of another session on "tickets"/
        const backLine = /\[command-search\].*the index build of another session on "tickets" ended/
        let second: Awaited<ReturnType<typeof startPeerServer>> | undefined
        try {
          await edit.query('BEGIN')
          await edit.query(
            `UPDATE tickets SET subject = subject WHERE subject = 'Scanner jams on floor 5'`
          )
          await startServerWithSchema(supportDesk, POSTGRES_SPAWN)
          await expect
            .poll(async () => (await ticketPaletteIndexes(executeQuery)).map((i) => i.valid), {
              timeout: 15_000,
            })
            .toEqual([false])
          second = await startPeerServer()
          const peer = second
          await expect.poll(() => linesOf(peer.output(), waitingLine), { timeout: 30_000 }).toBe(1)
          expect(linesOf(peer.output(), backLine)).toBe(0)
          await edit.query('ROLLBACK')
        } finally {
          edit.release()
          await agent.end()
        }
        const peer = second
        await expect
          .poll(() => linesOf(peer?.output() ?? '', backLine), { timeout: 30_000 })
          .toBe(1)
        expect(linesOf(peer?.output() ?? '', waitingLine)).toBe(1)
        await expect
          .poll(async () => (await ticketPaletteIndexes(executeQuery)).map((i) => i.valid), {
            timeout: 30_000,
          })
          .toEqual([true])
      })
    }
  )
})
