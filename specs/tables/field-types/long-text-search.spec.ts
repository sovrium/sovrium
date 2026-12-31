/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request as playwrightRequest } from '@playwright/test'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { CliServerResult, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for searching a `long-text` field by word
 *
 * Source: docs/user-stories/as-developer/tables/field-types/long-text-search.md
 * User Story: US-TABLES-FIELD-TYPES-LONG-TEXT-SEARCH
 *
 * The table is a log store: 10,000 ordinary request lines, then eight lines a
 * search is meant to find. Every criterion runs on SQLite, then on PostgreSQL,
 * inside ONE test (the engine is switched by a fresh boot), so a behaviour that
 * holds on one engine only fails the criterion with the engine in its message.
 *
 * The discriminator between "searched by word from the index" and "matched as
 * a substring" is the mid-word fragment: `imeou` is inside `timeout` but starts
 * no word. A substring search finds the four timeout lines; the word search
 * finds none. Several criteria assert both sides of that line.
 */

type Dialect = 'sqlite' | 'postgres'

const DIALECTS: readonly Dialect[] = ['sqlite', 'postgres']

/** A log store whose `body` is, or is not, declared searchable by word. */
const logsApp = (searchable: boolean) =>
  ({
    name: 'monitoring',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'logs',
        fields: [
          { id: 1, name: 'level', type: 'single-line-text' },
          { id: 2, name: 'service', type: 'single-line-text' },
          searchable
            ? { id: 3, name: 'body', type: 'long-text', fullTextSearch: true }
            : { id: 3, name: 'body', type: 'long-text' },
        ],
        permissions: {
          read: 'authenticated',
          fields: [{ field: 'body', read: ['admin', 'member'], write: ['admin'] }],
        },
      },
    ],
  }) as const

/** The same store, with `body` hidden from members: only an admin reads it. */
const LOGS_WITH_HIDDEN_BODY = {
  name: 'monitoring',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'logs',
      fields: [
        { id: 1, name: 'level', type: 'single-line-text' },
        { id: 2, name: 'service', type: 'single-line-text' },
        { id: 3, name: 'body', type: 'long-text', fullTextSearch: true },
      ],
      permissions: {
        read: 'authenticated',
        fields: [{ field: 'body', read: ['admin'], write: ['admin'] }],
      },
    },
  ],
} as const

/** The lines a search is meant to find or to skip, inserted after the 10,000, in this order. */
const L1 = 'upstream timeout after 30000 ms calling billing'
const L2 = 'timeout waiting for invoice lock'
const L3 = 'Connection refused by 10.0.0.12 port 5432'
const L4 = 'retrying after the cache refused the connection'
const L5 = 'ECONNREFUSED while connecting to 10.0.0.12:6379'
const L6 = 'timeout then timeout then timeout'
const L7 = 'timeout waiting for payment lock'
const L8 = 'checkout worker started on port 8080'
/** `timeout` only inside a longer word: a substring search finds it, a word search must not. */
const L9 = 'connection keepalivetimeout reached'

const TIMEOUT_LINES = [L1, L2, L6, L7]

/** What a substring search for a fragment of `timeout` finds: the four, plus L9. */
const TIMEOUT_SUBSTRING_LINES = [...TIMEOUT_LINES, L9]

/**
 * 10,000 request lines, none holding a word a criterion searches for, then
 * L1..L9. One recursive statement, valid on both engines, so the seed costs
 * one round trip and runs through the same triggers a raw insert would.
 */
const seedLogs = async (executeQuery: ExecuteQueryFn): Promise<void> => {
  await executeQuery(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10000)
     INSERT INTO logs (level, service, body)
     SELECT 'info', 'orders', 'GET /api/tables/orders/records 200 in ' || (i % 97) || ' ms, request ' || i FROM n`
  )
  await executeQuery(
    `INSERT INTO logs (level, service, body) VALUES
       ('error', 'checkout', '${L1}'),
       ('warn', 'billing', '${L2}'),
       ('error', 'orders', '${L3}'),
       ('warn', 'orders', '${L4}'),
       ('error', 'sessions', '${L5}'),
       ('error', 'worker', '${L6}'),
       ('warn', 'payments', '${L7}'),
       ('info', 'checkout', '${L8}'),
       ('info', 'gateway', '${L9}')`
  )
}

interface SearchAnswer {
  readonly status: number
  readonly bodies: readonly string[]
  readonly total: number
}

/** `GET /api/tables/logs/records?q=<term>` (plus `extra`), projected to the bodies in order. */
const searchLogs = async (
  request: APIRequestContext,
  term: string,
  extra = ''
): Promise<SearchAnswer> => {
  const response = await request.get(
    `/api/tables/logs/records?q=${encodeURIComponent(term)}&limit=50${extra}`
  )
  if (response.status() !== 200) return { status: response.status(), bodies: [], total: 0 }
  const json = (await response.json()) as {
    readonly records: readonly { readonly fields: { readonly body?: string } }[]
    readonly pagination: { readonly total: number }
  }
  return {
    status: 200,
    bodies: json.records.map((record) => record.fields.body ?? ''),
    total: json.pagination.total,
  }
}

const sorted = (values: readonly string[]): readonly string[] => [...values].sort()

/** The fixtures every criterion helper needs. */
interface Fixtures {
  readonly request: APIRequestContext
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly executeQuery: ExecuteQueryFn
  readonly createAuthenticatedUser: () => Promise<unknown>
}

/** Boot the declared log store on `dialect`, from an empty database, seeded and signed in. */
const bootSeededLogs = async (fixtures: Fixtures, dialect: Dialect): Promise<void> => {
  await fixtures.startServerWithSchema(logsApp(true), {
    databaseEngine: dialect,
    freshDatabase: true,
  })
  await seedLogs(fixtures.executeQuery)
  await fixtures.createAuthenticatedUser()
}

// ─── Criterion bodies, shared by each @spec and the @regression ─────────────

/** 001 — found by word among 10,000 lines, counted. */
const expectWordFoundAmongTenThousandLines = async (fixtures: Fixtures, dialect: Dialect) => {
  // WHEN: The operator searches the word `timeout`
  const answer = await searchLogs(fixtures.request, 'timeout')

  // THEN: The four lines holding it as a word come back, and only they are
  // counted — not the line where it sits inside `keepalivetimeout`
  expect(answer.status, dialect).toBe(200)
  expect(sorted(answer.bodies), dialect).toEqual(sorted(TIMEOUT_LINES))
  expect(answer.total, dialect).toBe(4)
}

/** 002 — the start of a word, never its middle. */
const expectWordStartNeverMiddle = async (fixtures: Fixtures, dialect: Dialect) => {
  // WHEN: The operator types the first letters of a word
  const prefix = await searchLogs(fixtures.request, 'time')
  // THEN: Every line with a word starting with them is found
  expect(sorted(prefix.bodies), dialect).toEqual(sorted(TIMEOUT_LINES))

  // WHEN: The operator types letters from the middle of that word
  const middle = await searchLogs(fixtures.request, 'imeou')
  // THEN: Nothing is found — no word starts with them
  expect(middle.status, dialect).toBe(200)
  expect(middle.bodies, dialect).toEqual([])
  expect(middle.total, dialect).toBe(0)
}

/** 003 — every word, same field, any order. */
const expectEveryWordInAnyOrder = async (fixtures: Fixtures, dialect: Dialect) => {
  // WHEN: Two words are searched in the reverse of their order in the text
  const reversed = await searchLogs(fixtures.request, 'lock waiting')
  // THEN: The lines holding both are found
  expect(sorted(reversed.bodies), dialect).toEqual(sorted([L2, L7]))

  // WHEN: A second word narrows the first
  const narrowed = await searchLogs(fixtures.request, 'timeout invoice')
  // THEN: Only the line holding both remains
  expect(narrowed.bodies, dialect).toEqual([L2])

  // WHEN: The two words never share a line
  const disjoint = await searchLogs(fixtures.request, 'timeout refused')
  // THEN: Nothing is found
  expect(disjoint.bodies, dialect).toEqual([])
}

/** 004 — a quoted phrase: adjacent, in order, whole words. */
const expectQuotedPhrase = async (fixtures: Fixtures, dialect: Dialect) => {
  // WHEN: Two words are searched without quotes
  const loose = await searchLogs(fixtures.request, 'connection refused')
  // THEN: Both lines holding both words are found, in either order (positive control)
  expect(sorted(loose.bodies), dialect).toEqual(sorted([L3, L4]))

  // WHEN: The same words are searched as a phrase
  const phrase = await searchLogs(fixtures.request, '"connection refused"')
  // THEN: Only the line where they stand side by side, in that order, is found
  expect(phrase.bodies, dialect).toEqual([L3])

  // WHEN: The phrase is reversed
  const reversed = await searchLogs(fixtures.request, '"refused connection"')
  // THEN: Nothing is found
  expect(reversed.bodies, dialect).toEqual([])

  // WHEN: An address is searched as a phrase
  const address = await searchLogs(fixtures.request, '"10.0.0.12"')
  // THEN: Both lines naming it are found, whatever follows it
  expect(sorted(address.bodies), dialect).toEqual(sorted([L3, L5]))
}

/** 005 — case is ignored. */
const expectCaseIgnored = async (fixtures: Fixtures, dialect: Dialect) => {
  // WHEN: An upper-case word is searched in lower case
  const lower = await searchLogs(fixtures.request, 'econnrefused')
  // THEN: It is found
  expect(lower.bodies, dialect).toEqual([L5])

  // WHEN: A lower-case word is searched in upper case, and a phrase in mixed case
  const upper = await searchLogs(fixtures.request, 'TIMEOUT')
  const mixed = await searchLogs(fixtures.request, '"Connection REFUSED"')
  // THEN: Both find what their lower-case spelling finds
  expect(sorted(upper.bodies), dialect).toEqual(sorted(TIMEOUT_LINES))
  expect(mixed.bodies, dialect).toEqual([L3])
}

/** 006 — relevance without a sort, the sort with one. */
const expectRelevanceThenSort = async (fixtures: Fixtures, dialect: Dialect) => {
  // WHEN: `timeout` is searched with no sort
  const ranked = await searchLogs(fixtures.request, 'timeout')
  // THEN: The line saying it three times comes first, then the equally relevant
  // short lines newest first, then the longer line that says it once
  expect(ranked.bodies, dialect).toEqual([L6, L7, L2, L1])

  // WHEN: The same search asks for a sort by service
  const bySort = await searchLogs(fixtures.request, 'timeout', '&sort=service:asc')
  // THEN: The sort decides: billing, checkout, payments, worker
  expect(bySort.bodies, dialect).toEqual([L2, L1, L7, L6])
}

/** 008 — a declared table searches its declared field only. */
const expectDeclaredFieldOnly = async (fixtures: Fixtures, dialect: Dialect) => {
  // WHEN: A word is searched that one line's body holds and another line's
  // service holds
  const answer = await searchLogs(fixtures.request, 'checkout')
  // THEN: Only the body match is found; the service field is not searched
  expect(answer.bodies, dialect).toEqual([L8])

  // WHEN: A word only a service field holds is searched. "sessions" has no word
  // one edit away in any body, so the typo retry cannot answer it either ("payments"
  // would: a body says "payment", which the retry rightly finds)
  const serviceOnly = await searchLogs(fixtures.request, 'sessions')
  // THEN: Nothing is found
  expect(serviceOnly.bodies, dialect).toEqual([])
}

/** 010 — query punctuation is text and never an error. */
const expectPunctuationIsPlainText = async (fixtures: Fixtures, dialect: Dialect) => {
  // WHEN: Terms full of characters a full-text engine reads as syntax are searched
  const inputs = [
    '"unbalanced',
    'NEAR(timeout refused)',
    'body:timeout',
    '(timeout',
    'timeout OR refused',
    '***',
    '^timeout',
    "timeout' --",
  ]
  for (const input of inputs) {
    const answer = await searchLogs(fixtures.request, input)
    // THEN: Every one is answered normally
    expect(answer.status, `${dialect} ${input}`).toBe(200)
  }

  // AND: A star and a minus sign mean nothing — they search the bare word
  expect(sorted((await searchLogs(fixtures.request, 'timeout*')).bodies), dialect).toEqual(
    sorted(TIMEOUT_LINES)
  )
  expect(sorted((await searchLogs(fixtures.request, '-timeout')).bodies), dialect).toEqual(
    sorted(TIMEOUT_LINES)
  )

  // AND: `OR` is a word every line must hold, not an operator
  expect((await searchLogs(fixtures.request, 'timeout OR refused')).bodies, dialect).toEqual([])

  // AND: A term with no word in it matches nothing
  const wordless = await searchLogs(fixtures.request, '***')
  expect(wordless.bodies, dialect).toEqual([])
  expect(wordless.total, dialect).toBe(0)
}

// ─── Backup and restore (012) ────────────────────────────────────────────────

const RESTORE_ADMIN_EMAIL = 'ines.carvalho@monitoring.example'
const RESTORE_ADMIN_PASSWORD = 'Monitoring-Restore-2026'

const RESTORE_APP_YAML = [
  'name: monitoring',
  'auth:',
  '  strategies:',
  '    - type: emailAndPassword',
  'tables:',
  '  - id: 1',
  '    name: logs',
  '    fields:',
  '      - id: 1',
  '        name: service',
  '        type: single-line-text',
  '      - id: 2',
  '        name: body',
  '        type: long-text',
  '        fullTextSearch: true',
  '',
].join('\n')

/** The next version of the config: `logs` gains a `trace_id` field. */
const RESTORE_APP_YAML_NEXT_VERSION = `${RESTORE_APP_YAML}      - id: 3\n        name: trace_id\n        type: single-line-text\n`

const restoreEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  SOVRIUM_ENCRYPTION_KEY: '',
  DATABASE_URL: '',
  STORAGE_PROVIDER: '',
  STORAGE_LOCAL_DIRECTORY: '',
  AUTH_SECRET: 'monitoring-long-text-search-restore-secret-01',
})

const signedInAt = async (url: string): Promise<APIRequestContext> => {
  const api = await playwrightRequest.newContext({ baseURL: url })
  const response = await api.post('/api/auth/sign-in/email', {
    data: { email: RESTORE_ADMIN_EMAIL, password: RESTORE_ADMIN_PASSWORD },
  })
  expect(response.ok()).toBe(true)
  return api
}

/** 012 — a restored SQLite install searches by word after migrating. */
const expectRestoredInstallSearchesByWord = async () => {
  // GIVEN: A SQLite install whose `logs.body` is searchable by word, holding
  // one line written before the backup
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-long-text-search-'))
  const source = { dir: join(scratch, 'project'), data: join(scratch, 'data') }
  const target = { dir: join(scratch, 'restored-project'), data: join(scratch, 'restored-data') }
  for (const dir of [source.dir, source.data, target.dir, target.data]) {
    await mkdir(dir, { recursive: true })
  }
  await writeFile(join(source.dir, 'app.yaml'), RESTORE_APP_YAML)
  const archivePath = join(scratch, 'monitoring.tar.gz')
  let restored: CliServerResult | undefined
  try {
    const server = await startCliWithConfigFile(join(source.dir, 'app.yaml'), {
      port: 0,
      dataDir: source.data,
      env: {
        ...restoreEnv(source.data),
        AUTH_ADMIN_EMAIL: RESTORE_ADMIN_EMAIL,
        AUTH_ADMIN_PASSWORD: RESTORE_ADMIN_PASSWORD,
        AUTH_ADMIN_NAME: 'Ines Carvalho',
      },
    })
    try {
      const api = await signedInAt(server.url)
      try {
        const created = await api.post('/api/tables/logs/records', {
          data: { fields: { service: 'payments', body: 'payment gateway timeout after 30 s' } },
        })
        expect(created.status()).toBe(201)
      } finally {
        await api.dispose()
      }
      const backup = await captureCliCommand(
        'backup',
        [join(source.dir, 'app.yaml'), '--output', archivePath],
        { env: restoreEnv(source.data), timeout: 60_000 }
      )
      expect(backup.exitCode).toBe(0)
    } finally {
      await server.cleanup()
    }

    // AND: The archive restores into empty directories
    const restoreResult = await captureCliCommand(
      'restore',
      [archivePath, '--data-dir', target.data],
      { cwd: target.dir, env: restoreEnv(target.data), timeout: 60_000 }
    )
    expect(restoreResult.exitCode).toBe(0)

    // WHEN: The next version of the config is deployed on the restored install
    // and started, so its first boot migrates the restored database
    await writeFile(join(target.dir, 'app.yaml'), RESTORE_APP_YAML_NEXT_VERSION)
    restored = await startCliWithConfigFile(join(target.dir, 'app.yaml'), {
      port: 0,
      dataDir: target.data,
      env: restoreEnv(target.data),
    })

    // THEN: The restored line and a line written after the restore are both
    // found by word, ranked or not
    const api = await signedInAt(restored.url)
    try {
      const added = await api.post('/api/tables/logs/records', {
        data: {
          fields: {
            service: 'payments',
            body: 'second gateway timeout during retry',
            trace_id: '4bf92f3577b34da6',
          },
        },
      })
      expect(added.status()).toBe(201)
      const found = await searchLogs(api, 'gateway timeout')
      expect(sorted(found.bodies)).toEqual(
        sorted(['payment gateway timeout after 30 s', 'second gateway timeout during retry'])
      )

      // AND: It is the word search answering, not a substring scan
      expect((await searchLogs(api, 'atewa')).bodies).toEqual([])
    } finally {
      await api.dispose()
    }
  } finally {
    await restored?.cleanup()
    await rm(scratch, { recursive: true, force: true })
  }
}

test.describe('US-TABLES-FIELD-TYPES-LONG-TEXT-SEARCH: Search a long text field by word, from an index, on both databases', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-TABLES-FIELD-LONG-TEXT-SEARCH-001: among 10,000 log lines, ?q= finds the lines whose searchable field holds the word and counts them, on SQLite and PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(180_000)
      const fixtures = { request, startServerWithSchema, executeQuery, createAuthenticatedUser }
      for (const dialect of DIALECTS) {
        // GIVEN: A log store whose body is searchable by word, holding 10,000
        // request lines and four lines that mention a timeout
        await bootSeededLogs(fixtures, dialect)
        // WHEN: The criterion helper sends its searches
        // THEN: See the criterion helper
        await expectWordFoundAmongTenThousandLines(fixtures, dialect)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-LONG-TEXT-SEARCH-002: a searched word matches the start of a word in the field and never the middle of one',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(180_000)
      const fixtures = { request, startServerWithSchema, executeQuery, createAuthenticatedUser }
      for (const dialect of DIALECTS) {
        // GIVEN: The seeded log store, body searchable by word
        await bootSeededLogs(fixtures, dialect)
        // WHEN: The criterion helper sends its searches
        // THEN: A prefix finds, a mid-word fragment does not
        await expectWordStartNeverMiddle(fixtures, dialect)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-LONG-TEXT-SEARCH-003: several words must all appear in the same field, in any order',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(180_000)
      const fixtures = { request, startServerWithSchema, executeQuery, createAuthenticatedUser }
      for (const dialect of DIALECTS) {
        // GIVEN: The seeded log store, body searchable by word
        await bootSeededLogs(fixtures, dialect)
        // WHEN: The criterion helper sends its searches
        // THEN: Every word is required, order is free
        await expectEveryWordInAnyOrder(fixtures, dialect)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-LONG-TEXT-SEARCH-004: words in double quotes must appear next to each other in that order, which finds an address written with punctuation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(180_000)
      const fixtures = { request, startServerWithSchema, executeQuery, createAuthenticatedUser }
      for (const dialect of DIALECTS) {
        // GIVEN: The seeded log store, body searchable by word
        await bootSeededLogs(fixtures, dialect)
        // WHEN: The criterion helper sends its searches
        // THEN: A phrase is adjacent and ordered
        await expectQuotedPhrase(fixtures, dialect)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-LONG-TEXT-SEARCH-005: the search ignores case on both databases',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(180_000)
      const fixtures = { request, startServerWithSchema, executeQuery, createAuthenticatedUser }
      for (const dialect of DIALECTS) {
        // GIVEN: The seeded log store, body searchable by word
        await bootSeededLogs(fixtures, dialect)
        // WHEN: The criterion helper sends its searches
        // THEN: Upper, lower and mixed case find the same lines
        await expectCaseIgnored(fixtures, dialect)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-LONG-TEXT-SEARCH-006: without a sort the line where the words occur most comes first, with a sort the sort decides the order',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(180_000)
      const fixtures = { request, startServerWithSchema, executeQuery, createAuthenticatedUser }
      for (const dialect of DIALECTS) {
        // GIVEN: The seeded log store, body searchable by word
        await bootSeededLogs(fixtures, dialect)
        // WHEN: The criterion helper sends its searches
        // THEN: Relevance orders an unsorted search, a sort replaces it
        await expectRelevanceThenSort(fixtures, dialect)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-LONG-TEXT-SEARCH-007: a table with no searchable field keeps matching ?q= anywhere inside its text fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(180_000)
      for (const dialect of DIALECTS) {
        // GIVEN: The same log store, but body NOT declared searchable
        await startServerWithSchema(logsApp(false), {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        await seedLogs(executeQuery)
        await createAuthenticatedUser()

        // WHEN: Letters from the middle of a word are searched
        const middle = await searchLogs(request, 'imeou')

        // THEN: The substring search finds every line holding them— the one where they sit inside
        // `keepalivetimeout` included
        expect(sorted(middle.bodies), dialect).toEqual(sorted(TIMEOUT_SUBSTRING_LINES))

        // AND: The other text fields are searched too — a service name finds its line
        const service = await searchLogs(request, 'payments')
        expect(service.bodies, dialect).toEqual([L7])
      }
    }
  )

  test(
    'APP-TABLES-FIELD-LONG-TEXT-SEARCH-008: on a table with a searchable field, ?q= searches that field only and no longer the other text fields of the table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(180_000)
      const fixtures = { request, startServerWithSchema, executeQuery, createAuthenticatedUser }
      for (const dialect of DIALECTS) {
        // GIVEN: The seeded log store, body searchable by word, where `checkout`
        // is one line's service and another line's body
        await bootSeededLogs(fixtures, dialect)
        // WHEN: The criterion helper sends its searches
        // THEN: Only the body is searched
        await expectDeclaredFieldOnly(fixtures, dialect)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-LONG-TEXT-SEARCH-009: a role that may not read the searchable field finds nothing by its content',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      test.setTimeout(180_000)
      for (const dialect of DIALECTS) {
        // GIVEN: A log store whose body only an admin may read, seeded
        await startServerWithSchema(LOGS_WITH_HIDDEN_BODY, {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        await seedLogs(executeQuery)

        // AND: An admin finds the timeout lines by word (positive control)
        await createAuthenticatedAdmin({ email: `admin-${dialect}@monitoring.example` })
        const asAdmin = await searchLogs(request, 'timeout')
        expect(asAdmin.total, dialect).toBe(4)

        // WHEN: A member searches the same word
        await createAuthenticatedMember({ email: `member-${dialect}@monitoring.example` })
        const asMember = await searchLogs(request, 'timeout')

        // THEN: Nothing is found, so no row discloses what the hidden field holds
        expect(asMember.status, dialect).toBe(200)
        expect(asMember.total, dialect).toBe(0)
        expect(asMember.bodies, dialect).toEqual([])
      }
    }
  )

  test(
    'APP-TABLES-FIELD-LONG-TEXT-SEARCH-010: quotes, stars, minus signs, colons and parentheses in the query are plain text and the search answers 200',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(180_000)
      const fixtures = { request, startServerWithSchema, executeQuery, createAuthenticatedUser }
      for (const dialect of DIALECTS) {
        // GIVEN: The seeded log store, body searchable by word
        await bootSeededLogs(fixtures, dialect)
        // WHEN: The criterion helper sends its searches
        // THEN: No input is syntax, none fails
        await expectPunctuationIsPlainText(fixtures, dialect)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-LONG-TEXT-SEARCH-011: marking an existing field searchable makes the rows already stored findable by word after the restart, and unmarking it brings back the substring search',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(240_000)
      for (const dialect of DIALECTS) {
        // GIVEN: The log store running with body NOT searchable, already holding
        // its 10,000 + 8 lines, matched by substring
        await startServerWithSchema(logsApp(false), {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        await seedLogs(executeQuery)
        await createAuthenticatedUser()
        expect((await searchLogs(request, 'imeou')).total, dialect).toBe(5)

        // WHEN: The config marks body searchable and the app restarts on the same database
        await startServerWithSchema(logsApp(true), { databaseEngine: dialect })

        // THEN: The lines stored before are found by word, and no longer by fragment
        expect(sorted((await searchLogs(request, 'timeout')).bodies), dialect).toEqual(
          sorted(TIMEOUT_LINES)
        )
        expect((await searchLogs(request, 'imeou')).total, dialect).toBe(0)

        // AND: On PostgreSQL the field's own index exists
        if (dialect === 'postgres') {
          const indexes = await executeQuery(
            "SELECT indexname FROM pg_indexes WHERE tablename = 'logs' AND indexname = 'idx_logs_body_fulltext'"
          )
          expect(indexes.rows, dialect).toHaveLength(1)
        }

        // WHEN: The flag is removed again and the app restarts
        await startServerWithSchema(logsApp(false), { databaseEngine: dialect })

        // THEN: The substring search is back
        expect((await searchLogs(request, 'imeou')).total, dialect).toBe(5)

        // AND: On PostgreSQL the index is gone
        if (dialect === 'postgres') {
          const indexes = await executeQuery(
            "SELECT indexname FROM pg_indexes WHERE tablename = 'logs' AND indexname = 'idx_logs_body_fulltext'"
          )
          expect(indexes.rows, dialect).toHaveLength(0)
        }
      }
    }
  )

  test(
    'APP-TABLES-FIELD-LONG-TEXT-SEARCH-012: a SQLite install restored from a backup starts on the next version of its configuration and still finds its old and new lines by word',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: A SQLite install with a searchable long text field, backed up
      // WHEN: It is restored and started on the next config version
      // THEN: Its old and new lines are found by word (see the criterion helper)
      await expectRestoredInstallSearchesByWord()
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-TABLES-FIELD-LONG-TEXT-SEARCH-REGRESSION: a developer can search a long text field by word, phrase and prefix, ranked, on both databases',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      test.setTimeout(600_000)
      const fixtures = { request, startServerWithSchema, executeQuery, createAuthenticatedUser }

      for (const dialect of DIALECTS) {
        // GIVEN: The seeded log store on this engine, body searchable by word
        await bootSeededLogs(fixtures, dialect)

        await test.step('APP-TABLES-FIELD-LONG-TEXT-SEARCH-001: finds the word among 10,000 lines and counts it', async () => {
          await expectWordFoundAmongTenThousandLines(fixtures, dialect)
        })

        await test.step('APP-TABLES-FIELD-LONG-TEXT-SEARCH-002: matches word starts, never middles', async () => {
          await expectWordStartNeverMiddle(fixtures, dialect)
        })

        await test.step('APP-TABLES-FIELD-LONG-TEXT-SEARCH-003: requires every word, in any order', async () => {
          await expectEveryWordInAnyOrder(fixtures, dialect)
        })

        await test.step('APP-TABLES-FIELD-LONG-TEXT-SEARCH-004: reads a quoted span as a phrase', async () => {
          await expectQuotedPhrase(fixtures, dialect)
        })

        await test.step('APP-TABLES-FIELD-LONG-TEXT-SEARCH-005: ignores case', async () => {
          await expectCaseIgnored(fixtures, dialect)
        })

        await test.step('APP-TABLES-FIELD-LONG-TEXT-SEARCH-006: ranks without a sort, sorts with one', async () => {
          await expectRelevanceThenSort(fixtures, dialect)
        })

        await test.step('APP-TABLES-FIELD-LONG-TEXT-SEARCH-008: searches the declared field only', async () => {
          await expectDeclaredFieldOnly(fixtures, dialect)
        })

        await test.step('APP-TABLES-FIELD-LONG-TEXT-SEARCH-010: reads punctuation as text and never fails', async () => {
          await expectPunctuationIsPlainText(fixtures, dialect)
        })

        await test.step('APP-TABLES-FIELD-LONG-TEXT-SEARCH-011: unmarking the field brings the substring search back, marking it again restores the word search', async () => {
          await startServerWithSchema(logsApp(false), { databaseEngine: dialect })
          expect((await searchLogs(request, 'imeou')).total, dialect).toBe(5)
          await startServerWithSchema(logsApp(true), { databaseEngine: dialect })
          expect((await searchLogs(request, 'imeou')).total, dialect).toBe(0)
          expect((await searchLogs(request, 'timeout')).total, dialect).toBe(4)
        })

        await test.step('APP-TABLES-FIELD-LONG-TEXT-SEARCH-007: a table with no searchable field keeps the substring search', async () => {
          await startServerWithSchema(logsApp(false), {
            databaseEngine: dialect,
            freshDatabase: true,
          })
          await seedLogs(executeQuery)
          await createAuthenticatedUser()
          expect(sorted((await searchLogs(request, 'imeou')).bodies), dialect).toEqual(
            sorted(TIMEOUT_SUBSTRING_LINES)
          )
          expect((await searchLogs(request, 'payments')).bodies, dialect).toEqual([L7])
        })

        await test.step('APP-TABLES-FIELD-LONG-TEXT-SEARCH-009: a role that may not read the field finds nothing by it', async () => {
          await startServerWithSchema(LOGS_WITH_HIDDEN_BODY, {
            databaseEngine: dialect,
            freshDatabase: true,
          })
          await seedLogs(executeQuery)
          await createAuthenticatedAdmin({ email: `admin-${dialect}@monitoring.example` })
          expect((await searchLogs(request, 'timeout')).total, dialect).toBe(4)
          await createAuthenticatedMember({ email: `member-${dialect}@monitoring.example` })
          expect((await searchLogs(request, 'timeout')).total, dialect).toBe(0)
        })
      }

      await test.step('APP-TABLES-FIELD-LONG-TEXT-SEARCH-012: a restored SQLite install migrates and searches by word', async () => {
        await expectRestoredInstallSearchesByWord()
      })
    }
  )
})
