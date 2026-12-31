/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'bun:test'
import { sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { Effect, Layer } from 'effect'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import {
  resolveRelativeDatesIn,
  utcCalendarDay,
} from '@/domain/models/app/pages/components/relative-date-filter'
import * as realDbModule from '@/infrastructure/database/drizzle/db'
import { resetDbCache } from '@/infrastructure/database/drizzle/db'
import { Database, dialectOf, unownedDatabase } from '@/infrastructure/database/drizzle/layer'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { buildFilterCondition } from '@/infrastructure/database/table-queries/data-source-filter-condition'
import { generateSqlConditionFragment } from '@/infrastructure/database/table-queries/filter-operators'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import {
  DataSourceRepositoryLive,
  buildSelectQuery,
  buildWhereClause,
} from './data-source-repository-live'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'
import type { SQL } from 'drizzle-orm'
import type { Context } from 'effect'

/**
 * Behavioural pin for the data-source repository's SQL value handling: every
 * method binds its values.
 *
 * TWO KINDS OF ASSERTION. The behavioural blocks below run against a real
 * database and pin that the adversarial values round-trip EXACTLY, and that a
 * value never reaches the SQL text. The final block pins the same thing
 * STRUCTURALLY, by rendering the built fragment through `PgDialect.sqlToQuery`
 * and asserting the payload appears in the bound-parameter list and NOT in the
 * SQL text.
 *
 * The `1 = 0` empty-`in` case: that operator backs
 * `$currentUser.assignments.<table>`, so an empty list must match no row.
 *
 * DIALECT. Runs on a real `bun:sqlite` file in a temp dir, matching the shipped
 * zero-config default. Binding is dialect-independent; the cross-dialect
 * behaviour is covered by the row-level and collection-page E2E specs, which
 * run both engines.
 */

/** Adversarial values seeded verbatim; each must round-trip unchanged. */
const ADVERSARIAL_SLUGS = {
  /** Bare single quote. */
  quote: "o'brien",
  /**
   * Backslash-then-quote: a bound value is indifferent to the server's
   * `standard_conforming_strings`.
   */
  backslashQuote: "back\\'slash",
  /** Percent — must stay literal under `=`, never become a LIKE wildcard. */
  percent: '100%_off',
  /** Classic tautology payload, stored as ordinary data. */
  tautology: "x' OR '1'='1",
} as const

/** A payload that matches NO seeded row. */
const UNMATCHED_TAUTOLOGY = "no-such-slug' OR '1'='1"

/**
 * Render a fragment the way the driver will: SQL text, plus the bound
 * parameters carried separately.
 *
 * `PgDialect.sqlToQuery` is the only honest way to make this assertion. A
 * hand-rolled walk over `queryChunks` prints a bound `Param` and inlined text
 * identically, so such a test passes just as happily against the concatenating
 * form it is meant to reject.
 */
const render = (fragment: Readonly<SQL>) => {
  const query = new PgDialect().sqlToQuery(fragment as SQL)
  return { text: query.sql, params: query.params }
}

let priorDatabaseUrl: string | undefined
let tempDir = ''

/**
 * A lazy database handle rebuilt from `getDb()` on every property access, so
 * it always hits the memoized client built from the CURRENT `DATABASE_URL`
 * (which this file re-pins, then `resetDbCache()`s, before each test).
 */
const genuineDb = new Proxy({} as Record<string | symbol, unknown>, {
  get: (_target, prop) => Reflect.get(realDbModule.getDb() as object, prop),
}) as unknown as Parameters<typeof executeRawOn>[1]

/**
 * The `Database` the repository is built over: the client this file
 * pins at its own SQLite file, speaking SQLite.
 */
const SqliteDatabase = Layer.succeed(
  Database,
  Database.of({
    client: unownedDatabase().client,
    dialect: beyondOrganizations(dialectOf('sqlite')),
  })
)

/**
 * Re-pin `DATABASE_URL` at one of this file's SQLite files and drop the
 * memoized client so the next `getDb()` rebuilds against it.
 *
 * Called from BOTH `beforeAll` and `beforeEach`: `getDb()` memoizes in
 * module-level state shared by every importer in the single Bun test process,
 * so another file resolving a PostgreSQL client can otherwise leave that client
 * in the memo while the dialect resolver — reading the URL below — routes to
 * the SQLite branch.
 */
const pinDatabase = (fileName: string): void => {
  process.env.DATABASE_URL = `file:${join(tempDir, fileName)}`
  resetDbCache()
}

/** The main fixture database, holding both the probe and junction tables. */
const MAIN_DB = 'data-source.db'
/** A deliberately bare database: no `system_user_access` table, ever. */
const BARE_DB = 'no-junction.db'

/** The repository's service shape, as the live layer provides it. */
type DataSourceService = Context.Service.Shape<typeof DataSourceRepository>

/**
 * Run one repository method against the live layer.
 *
 * Failures are deliberately NOT swallowed: a `DataSourceDatabaseError` rejects
 * the promise and fails the test loudly, which is what should happen if a
 * conversion produces malformed SQL.
 */
const run = <A, E>(
  use: (repo: DataSourceService) => Effect.Effect<A, E, OrganizationBoundary>
): Promise<A> =>
  Effect.runPromise(
    Effect.flatMap(DataSourceRepository, use).pipe(
      Effect.provide(Layer.provide(DataSourceRepositoryLive, SqliteDatabase)),
      withinReach(NEUTRAL_REACH)
    )
  )

/** One rank-ordered page of probe rows, two per page. */
const rankPage = (n: number): Promise<readonly Record<string, unknown>[]> =>
  run((repo) =>
    repo.fetchRecords('probe_records', {
      fields: ['rank'],
      sort: [{ field: 'rank', direction: 'asc' }],
      pageSize: 2,
      page: n,
    })
  )

/**
 * The ids of the `list_probe` rows a `status` filter under `operator` keeps.
 * The value is cast through `unknown`: a missing member is what the engine may
 * resolve, never what a config writes, so `DataFilter` does not admit one.
 */
const idsUnder = async (
  operator: 'eq' | 'neq',
  value: readonly unknown[]
): Promise<readonly unknown[]> =>
  (
    await run((repo) =>
      repo.fetchRecords('list_probe', {
        filter: [{ field: 'status', operator, value } as unknown as DataFilter],
        sort: [{ field: 'id', direction: 'asc' }],
      })
    )
  ).map((row) => row['id'])

/** The ids of the `list_probe` rows, sorted by `status` in `direction`. */
const sortedIds = async (direction: 'asc' | 'desc'): Promise<readonly unknown[]> =>
  (
    await run((repo) => repo.fetchRecords('list_probe', { sort: [{ field: 'status', direction }] }))
  ).map((row) => row['id'])

const createProbeTable = async (): Promise<void> => {
  await executeRawOn(
    'sqlite',
    genuineDb,
    sql.raw(
      `CREATE TABLE IF NOT EXISTS probe_records (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         slug TEXT,
         label TEXT,
         rank INTEGER,
         deleted_at TEXT
       )`
    )
  )
}

const createJunctionTable = async (): Promise<void> => {
  await executeRawOn(
    'sqlite',
    genuineDb,
    sql.raw(
      `CREATE TABLE IF NOT EXISTS system_user_access (
         user_id TEXT,
         table_slug TEXT,
         record_ids TEXT,
         role TEXT
       )`
    )
  )
}

const insertProbe = async (slug: string, label: string, rank: number): Promise<void> => {
  await executeRawOn(
    'sqlite',
    genuineDb,
    sql`INSERT INTO ${sql.identifier('probe_records')} (slug, label, rank) VALUES (${slug}, ${label}, ${rank})`
  )
}

const insertGrant = async (
  userId: string,
  tableSlug: string,
  recordIds: readonly string[],
  role: string
): Promise<void> => {
  await executeRawOn(
    'sqlite',
    genuineDb,
    sql`INSERT INTO ${sql.identifier('system_user_access')} (user_id, table_slug, record_ids, role) VALUES (${userId}, ${tableSlug}, ${JSON.stringify(recordIds)}, ${role})`
  )
}

beforeAll(async () => {
  priorDatabaseUrl = process.env.DATABASE_URL
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-data-source-'))
  pinDatabase(MAIN_DB)

  await createProbeTable()
  await createJunctionTable()

  // Seed each adversarial value once, plus two ordinary rows for the
  // ordering / pagination / multi-condition cases.
  await insertProbe(ADVERSARIAL_SLUGS.quote, 'alpha', 2)
  await insertProbe(ADVERSARIAL_SLUGS.backslashQuote, 'alpha', 1)
  await insertProbe(ADVERSARIAL_SLUGS.percent, 'beta', 3)
  await insertProbe(ADVERSARIAL_SLUGS.tautology, 'beta', 4)
  await insertProbe('plain-one', 'alpha', 5)
  await insertProbe('plain-two', 'beta', 6)

  await insertGrant('user-1', 'clients', ['rec-a', 'rec-b'], 'customer-admin')
  await insertGrant('user-1', 'projects', ['rec-c'], 'viewer')
  await insertGrant("user-2' OR '1'='1", 'clients', ['rec-z'], 'admin')
})

beforeEach(() => {
  pinDatabase(MAIN_DB)
})

afterAll(() => {
  if (priorDatabaseUrl === undefined) {
    delete process.env.DATABASE_URL
  } else {
    process.env.DATABASE_URL = priorDatabaseUrl
  }
  rmSync(tempDir, { recursive: true, force: true })
  resetDbCache()
})

describe('fetchSingleRecord — bound param value', () => {
  test.each([
    ['single quote', ADVERSARIAL_SLUGS.quote],
    ['backslash before quote', ADVERSARIAL_SLUGS.backslashQuote],
    ['percent wildcard char', ADVERSARIAL_SLUGS.percent],
    ['tautology payload', ADVERSARIAL_SLUGS.tautology],
  ])('round-trips a value containing a %s', async (_name, slug) => {
    const row = await run((repo) => repo.fetchSingleRecord('probe_records', 'slug', slug))

    // The value comes back byte-identical — no escaping artifact was persisted
    // into the comparison, and exactly one row matched.
    expect(row?.['slug']).toBe(slug)
  })

  test('a tautology payload matching no row returns undefined, not every row', async () => {
    // The load-bearing assertion: the payload is compared as data, and no row
    // holds it.
    const row = await run((repo) =>
      repo.fetchSingleRecord('probe_records', 'slug', UNMATCHED_TAUTOLOGY)
    )

    expect(row).toBeUndefined()
  })

  test('projects only the requested fields', async () => {
    const row = await run((repo) =>
      repo.fetchSingleRecord('probe_records', 'slug', 'plain-one', { fields: ['slug', 'label'] })
    )

    expect(Object.keys(row ?? {}).sort()).toEqual(['label', 'slug'])
  })

  test('matches an integer id column given a string param value', async () => {
    // `trigger-record-event.ts` passes `String(value)` for `id`. Postgres sends
    // the bound param with no type OID and infers `integer` from `id = $1`;
    // SQLite applies the column's INTEGER affinity to the comparison. Pinned
    // because binding is where a naive conversion would break this.
    const seeded = await run((repo) => repo.fetchSingleRecord('probe_records', 'slug', 'plain-one'))
    const id = String(seeded?.['id'])

    const byId = await run((repo) => repo.fetchSingleRecord('probe_records', 'id', id))

    expect(byId?.['slug']).toBe('plain-one')
  })
})

describe('fetchRecords / countRecords — string-built filter semantics', () => {
  test('an empty `in` array returns zero rows, never all rows', async () => {
    // `1 = 0` semantics. This operator backs
    // `$currentUser.assignments.<table>`: a user with no assignments must see
    // NOTHING.
    const filter: readonly DataFilter[] = [{ field: 'slug', operator: 'in', value: [] }]

    const rows = await run((repo) => repo.fetchRecords('probe_records', { filter }))
    const count = await run((repo) => repo.countRecords('probe_records', filter))

    expect(rows).toEqual([])
    expect(count).toBe(0)
  })

  test('a populated `in` array returns exactly those rows, quotes and all', async () => {
    const filter: readonly DataFilter[] = [
      {
        field: 'slug',
        operator: 'in',
        value: [ADVERSARIAL_SLUGS.quote, ADVERSARIAL_SLUGS.tautology],
      },
    ]

    const rows = await run((repo) => repo.fetchRecords('probe_records', { filter }))

    expect(rows.map((r) => r['slug']).sort()).toEqual(
      [ADVERSARIAL_SLUGS.quote, ADVERSARIAL_SLUGS.tautology].sort()
    )
  })

  test('multiple conditions are ANDed, not ORed', async () => {
    const filter: readonly DataFilter[] = [
      { field: 'label', operator: 'eq', value: 'alpha' },
      { field: 'rank', operator: 'gte', value: 2 },
    ]

    const rows = await run((repo) => repo.fetchRecords('probe_records', { filter }))

    // OR would also admit rank 1 (label alpha) and the beta rows at rank >= 2.
    expect(rows.map((r) => r['slug']).sort()).toEqual([ADVERSARIAL_SLUGS.quote, 'plain-one'])
  })

  test('a `contains` filter treats a literal percent as data, not a wildcard', async () => {
    const filter: readonly DataFilter[] = [{ field: 'slug', operator: 'contains', value: '100%_' }]

    const rows = await run((repo) => repo.fetchRecords('probe_records', { filter }))

    // `%` and `_` inside the needle are escaped, so they match themselves.
    expect(rows.map((r) => r['slug'])).toEqual([ADVERSARIAL_SLUGS.percent])
  })

  test('a `contains` percent or underscore never acts as a wildcard', async () => {
    // As wildcards, `n%o` and `plain_one` would both match `plain-one`.
    const percent = await run((repo) =>
      repo.fetchRecords('probe_records', {
        filter: [{ field: 'slug', operator: 'contains', value: 'n%o' }],
      })
    )
    const underscore = await run((repo) =>
      repo.fetchRecords('probe_records', {
        filter: [{ field: 'slug', operator: 'contains', value: 'plain_one' }],
      })
    )

    expect(percent).toEqual([])
    expect(underscore).toEqual([])
  })

  test('multi-term ORDER BY applies terms left to right', async () => {
    const rows = await run((repo) =>
      repo.fetchRecords('probe_records', {
        fields: ['label', 'rank'],
        sort: [
          { field: 'label', direction: 'asc' },
          { field: 'rank', direction: 'desc' },
        ],
      })
    )

    expect(rows.map((r) => [r['label'], r['rank']])).toEqual([
      ['alpha', 5],
      ['alpha', 2],
      ['alpha', 1],
      ['beta', 6],
      ['beta', 4],
      ['beta', 3],
    ])
  })

  test('pageSize and page produce a LIMIT/OFFSET window', async () => {
    expect((await rankPage(1)).map((r) => r['rank'])).toEqual([1, 2])
    expect((await rankPage(2)).map((r) => r['rank'])).toEqual([3, 4])
    // Page 3 pins the OFFSET arithmetic `(page - 1) * pageSize`; an off-by-one
    // would still return two rows here, just the wrong two.
    expect((await rankPage(3)).map((r) => r['rank'])).toEqual([5, 6])
  })

  test('countRecords counts the filtered set, not the table', async () => {
    const filter: readonly DataFilter[] = [{ field: 'label', operator: 'eq', value: 'beta' }]

    expect(await run((repo) => repo.countRecords('probe_records', filter))).toBe(3)
    expect(await run((repo) => repo.countRecords('probe_records'))).toBe(6)
  })
})

describe('fetchSingleRecord — liveOnly', () => {
  test('a soft-deleted row reads as absent when asked, and is found otherwise', async () => {
    await insertProbe('soft-deleted-single', 'delta', 98)
    await executeRawOn(
      'sqlite',
      genuineDb,
      sql`UPDATE ${sql.identifier('probe_records')} SET deleted_at = '2026-01-01T00:00:00Z' WHERE slug = 'soft-deleted-single'`
    )
    const live = await run((repo) =>
      repo.fetchSingleRecord('probe_records', 'slug', 'soft-deleted-single', {
        liveOnly: true,
      })
    )
    const any = await run((repo) =>
      repo.fetchSingleRecord('probe_records', 'slug', 'soft-deleted-single')
    )
    expect(live).toBeUndefined()
    expect(any?.['slug']).toBe('soft-deleted-single')
  })
})

describe('fetchRecords — liveOnly', () => {
  test('keeps soft-deleted rows out, and returns them when not asked to', async () => {
    await insertProbe('soft-deleted-one', 'gamma', 99)
    await executeRawOn(
      'sqlite',
      genuineDb,
      sql`UPDATE ${sql.identifier('probe_records')} SET deleted_at = '2026-01-01T00:00:00Z' WHERE slug = 'soft-deleted-one'`
    )
    const filter: readonly DataFilter[] = [{ field: 'label', operator: 'eq', value: 'gamma' }]
    const live = await run((repo) => repo.fetchRecords('probe_records', { filter, liveOnly: true }))
    const all = await run((repo) => repo.fetchRecords('probe_records', { filter }))
    expect(live).toHaveLength(0)
    expect(all).toHaveLength(1)
  })
})

describe('countRecords — liveOnly', () => {
  test('leaves soft-deleted rows out of the count, and counts them when not asked to', async () => {
    await insertProbe('soft-deleted-counted', 'epsilon', 97)
    await executeRawOn(
      'sqlite',
      genuineDb,
      sql`UPDATE ${sql.identifier('probe_records')} SET deleted_at = '2026-01-01T00:00:00Z' WHERE slug = 'soft-deleted-counted'`
    )
    const filter: readonly DataFilter[] = [{ field: 'label', operator: 'eq', value: 'epsilon' }]
    const live = await run((repo) => repo.countRecords('probe_records', filter, { liveOnly: true }))
    const all = await run((repo) => repo.countRecords('probe_records', filter))
    expect(live).toBe(0)
    expect(all).toBe(1)
  })
})

describe('fetchRecords / countRecords — a row-level read rule', () => {
  // The rule a page is asked under is the records list's own clause
  // (`rowReadClauseOf`): an `or` a page filter cannot spell, paged and counted
  // in SQL over the rows it admits.
  const rowRule = {
    or: [
      { field: 'label', operator: 'equals', value: 'alpha' },
      { field: 'slug', operator: 'in', value: ['plain-two'] },
    ],
  } as const

  test('pages, sorts and counts the rows the rule admits, and only those', async () => {
    const sort = [{ field: 'rank', direction: 'asc' }] as const
    const page = await run((repo) =>
      repo.fetchRecords('probe_records', { fields: ['slug'], sort, pageSize: 2, page: 2, rowRule })
    )
    const counted = await run((repo) =>
      repo.countRecords('probe_records', undefined, { liveOnly: true, rowRule })
    )
    expect(page.map((row) => row['slug'])).toEqual(['plain-one', 'plain-two'])
    expect(counted).toBe(4)
  })

  test('a group holding an in over nothing matches through its other branch alone', async () => {
    const nothing = { and: [{ field: 'id', operator: 'in', value: [] }] } as const
    const rows = await run((repo) =>
      repo.fetchRecords('probe_records', { rowRule: nothing, liveOnly: true })
    )
    expect(rows).toHaveLength(0)
  })

  test('the rule binds its values and ANDs onto the page filter', () => {
    const { text, params } = render(
      buildSelectQuery(beyondOrganizations(dialectOf('postgres')), 'probe_records', {
        filter: [{ field: 'rank', operator: 'gt', value: 1 }],
        rowRule,
      })
    )
    expect(text).toBe(
      'SELECT * FROM "probe_records" WHERE "rank" > $1 AND ("label" = $2 OR "slug" IN ($3))'
    )
    expect(params).toEqual([1, 'alpha', 'plain-two'])
  })
})

describe('user_access reads — bound authorization queries', () => {
  test('fetchUserAssignments flattens record_ids for the matching slug only', async () => {
    const ids = await run((repo) => repo.fetchUserAssignments('user-1', 'clients'))

    // `projects` grant must not leak into the `clients` answer.
    expect([...ids].sort()).toEqual(['rec-a', 'rec-b'])
  })

  test('fetchUserAssignments returns empty for an unmatched tautology slug', async () => {
    // The slug is compared as data, and no grant holds it.
    const ids = await run((repo) => repo.fetchUserAssignments('user-1', "clients' OR '1'='1"))

    expect(ids).toEqual([])
  })

  test('fetchUserAssignments returns empty for an unmatched tautology user id', async () => {
    const ids = await run((repo) => repo.fetchUserAssignments("user-1' OR '1'='1", 'clients'))

    expect(ids).toEqual([])
  })

  test('fetchUserAccessRoles returns the distinct roles a user holds', async () => {
    const roles = await run((repo) => repo.fetchUserAccessRoles('user-1'))

    expect([...roles].sort()).toEqual(['customer-admin', 'viewer'])
  })

  test('fetchUserAccessRoles does not hand a tautology every role in the table', async () => {
    // The user id is compared as data, and no grant holds it.
    const roles = await run((repo) => repo.fetchUserAccessRoles("user-1' OR '1'='1"))

    expect(roles).toEqual([])
  })

  test('a user id that is itself a payload still matches only its own row', async () => {
    // The payload is seeded as a literal user_id, so binding must MATCH it
    // exactly — proving the value is compared as data in both directions.
    const roles = await run((repo) => repo.fetchUserAccessRoles("user-2' OR '1'='1"))

    expect(roles).toEqual(['admin'])
  })
})

describe('user_access reads — graceful degradation when the table is absent', () => {
  /**
   * Pins `isMissingUserAccessTable`.
   *
   * That guard matches the DRIVER'S ERROR TEXT, and the driver quotes the
   * missing relation back exactly as the statement spelled it. So the guard's
   * spelling and the one `sql.identifier` renders have to be
   * character-identical. If they ever diverge, the miss stops being swallowed
   * and every app that declares no `auth.scopeTables` starts failing its
   * row-level reads instead of degrading to "no assignments".
   */
  beforeEach(() => {
    pinDatabase(BARE_DB)
  })

  test('fetchUserAssignments degrades to an empty list', async () => {
    const ids = await run((repo) => repo.fetchUserAssignments('user-1', 'clients'))

    expect(ids).toEqual([])
  })

  test('fetchUserAccessRoles degrades to an empty list', async () => {
    const roles = await run((repo) => repo.fetchUserAccessRoles('user-1'))

    expect(roles).toEqual([])
  })
})

describe('fetchRecords — a list under eq / neq, as the records API reads in / notIn', () => {
  beforeAll(async () => {
    // The block above leaves the bare database pinned; this table goes into the main one.
    pinDatabase(MAIN_DB)
    await executeRawOn(
      'sqlite',
      genuineDb,
      sql.raw(
        `CREATE TABLE IF NOT EXISTS list_probe (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           status TEXT,
           deleted_at TEXT
         )`
      )
    )
    await executeRawOn(
      'sqlite',
      genuineDb,
      sql`INSERT INTO ${sql.identifier('list_probe')} (id, status) VALUES (1, ${'a'}), (2, ${'b'}), (3, ${''}), (4, NULL)`
    )
  })

  test('neq with a missing member keeps the rows holding another value or the empty text', async () => {
    expect(await idsUnder('neq', ['a', null])).toEqual([2, 3])
  })

  test('neq with an empty or all-missing list keeps every row holding a value', async () => {
    expect(await idsUnder('neq', [])).toEqual([1, 2, 3])
    expect(await idsUnder('neq', [null])).toEqual([1, 2, 3])
  })

  test('an empty value sorts last in both directions, as the records API sorts it', async () => {
    // SQLite alone would put the NULL row first ascending; the empty TEXT is a value.
    expect(await sortedIds('asc')).toEqual([3, 1, 2, 4])
    expect(await sortedIds('desc')).toEqual([2, 1, 3, 4])
  })

  test('eq with an all-missing list keeps no row, and a named empty text matches itself', async () => {
    expect(await idsUnder('eq', [null])).toEqual([])
    expect(await idsUnder('eq', ['', null])).toEqual([3])
  })
})

describe('query builders — structural parameterisation (S3)', () => {
  test('an equality value is bound, and its payload never reaches the SQL text', () => {
    const { text, params } = render(
      buildFilterCondition(beyondOrganizations(dialectOf('postgres')), {
        field: 'slug',
        operator: 'eq',
        value: ADVERSARIAL_SLUGS.tautology,
      })
    )

    expect(text).toBe('"slug" = $1')
    expect(params).toEqual([ADVERSARIAL_SLUGS.tautology])
    // The negative half is the load-bearing one: the payload is nowhere in the
    // SQL text.
    expect(text).not.toContain('OR')
  })

  test('a contains pattern binds the wildcards onto the parameter, with its ESCAPE clause', () => {
    const { text, params } = render(
      buildFilterCondition(beyondOrganizations(dialectOf('postgres')), {
        field: 'slug',
        operator: 'contains',
        value: ADVERSARIAL_SLUGS.quote,
      })
    )

    expect(text).toBe(`LOWER("slug") LIKE LOWER($1) ESCAPE '\\'`)
    expect(params).toEqual([`%${ADVERSARIAL_SLUGS.quote}%`])
  })

  test('isEmpty and isNotEmpty take no value and read NULL, empty text and an empty list alike', () => {
    expect(
      render(
        buildFilterCondition(beyondOrganizations(dialectOf('postgres')), {
          field: 'assignee',
          operator: 'isEmpty',
        })
      )
    ).toEqual({
      text: `("assignee" IS NULL OR CAST("assignee" AS TEXT) IN ('', '[]', '{}'))`,
      params: [],
    })
    expect(
      render(
        buildFilterCondition(beyondOrganizations(dialectOf('postgres')), {
          field: 'assignee',
          operator: 'isNotEmpty',
        })
      )
    ).toEqual({
      text: `("assignee" IS NOT NULL AND CAST("assignee" AS TEXT) NOT IN ('', '[]', '{}'))`,
      params: [],
    })
  })

  test('a list under eq reads as IN, under neq as NOT IN of a field holding a value', () => {
    const list = ['done', 'archived']
    expect(
      render(
        buildFilterCondition(beyondOrganizations(dialectOf('postgres')), {
          field: 'status',
          operator: 'eq',
          value: list,
        })
      )
    ).toEqual({ text: '"status" IN ($1, $2)', params: list })
    expect(
      render(
        buildFilterCondition(beyondOrganizations(dialectOf('postgres')), {
          field: 'status',
          operator: 'neq',
          value: list,
        })
      )
    ).toEqual({ text: '"status" IS NOT NULL AND "status" NOT IN ($1, $2)', params: list })
    expect(
      render(
        buildFilterCondition(beyondOrganizations(dialectOf('postgres')), {
          field: 'status',
          operator: 'eq',
          value: [],
        })
      )
    ).toEqual({ text: '1 = 0', params: [] })
    expect(
      render(
        buildFilterCondition(beyondOrganizations(dialectOf('postgres')), {
          field: 'status',
          operator: 'neq',
          value: [],
        })
      )
    ).toEqual({ text: '"status" IS NOT NULL', params: [] })
  })

  test('a missing member of a list is dropped, and every other member stays bound', () => {
    expect(
      render(
        buildFilterCondition(beyondOrganizations(dialectOf('postgres')), {
          field: 'status',
          operator: 'neq',
          value: [ADVERSARIAL_SLUGS.tautology, null],
        } as DataFilter)
      )
    ).toEqual({
      text: '"status" IS NOT NULL AND "status" NOT IN ($1)',
      params: [ADVERSARIAL_SLUGS.tautology],
    })
    expect(
      render(
        buildFilterCondition(beyondOrganizations(dialectOf('postgres')), {
          field: 'status',
          operator: 'neq',
          value: [null],
        } as unknown as DataFilter)
      )
    ).toEqual({ text: '"status" IS NOT NULL', params: [] })
    expect(
      render(
        buildFilterCondition(beyondOrganizations(dialectOf('postgres')), {
          field: 'status',
          operator: 'eq',
          value: [null],
        } as unknown as DataFilter)
      )
    ).toEqual({ text: '1 = 0', params: [] })
  })

  test('every element of an IN list gets its own placeholder', () => {
    const { text, params } = render(
      buildFilterCondition(beyondOrganizations(dialectOf('postgres')), {
        field: 'slug',
        operator: 'in',
        value: ['a', ADVERSARIAL_SLUGS.tautology],
      })
    )

    expect(text).toBe('"slug" IN ($1, $2)')
    expect(params).toEqual(['a', ADVERSARIAL_SLUGS.tautology])
  })

  test('an empty IN list renders the always-false predicate with no parameters', () => {
    const { text, params } = render(
      buildFilterCondition(beyondOrganizations(dialectOf('postgres')), {
        field: 'slug',
        operator: 'in',
        value: [],
      })
    )

    expect(text).toBe('1 = 0')
    expect(params).toEqual([])
  })

  test('an IN with no value — an empty or unreadable record list substituted — matches nothing', () => {
    for (const value of ['', null, undefined]) {
      const { text, params } = render(
        buildFilterCondition(beyondOrganizations(dialectOf('postgres')), {
          field: 'id',
          operator: 'in',
          value,
        } as DataFilter)
      )
      expect(text).toBe('1 = 0')
      expect(params).toEqual([])
    }
  })

  test('an operator with no case is refused — it matches no row — never compared as equality', () => {
    const { text, params } = render(
      buildFilterCondition(beyondOrganizations(dialectOf('postgres')), {
        field: 'slug',
        operator: '= 1 OR 1=1 --' as never,
        value: 'plain-one',
      })
    )

    expect(text).toBe('1 = 0')
    expect(params).toEqual([])
  })

  test('startsWith binds a case-folded prefix, its % and _ escaped, with its ESCAPE clause', () => {
    const { text, params } = render(
      buildFilterCondition(beyondOrganizations(dialectOf('postgres')), {
        field: 'code',
        operator: 'startsWith',
        value: 'A_10%',
      })
    )

    expect(text).toBe(`LOWER("code") LIKE LOWER($1) ESCAPE '\\'`)
    expect(params).toEqual(['A\\_10\\%%'])
  })

  test('between keeps both ends, each a bound value', () => {
    const { text, params } = render(
      buildFilterCondition(beyondOrganizations(dialectOf('postgres')), {
        field: 'restock',
        operator: 'between',
        value: ['2026-11-01', '2026-11-30'],
      })
    )

    expect(text).toBe('"restock" >= $1 AND "restock" <= $2')
    expect(params).toEqual(['2026-11-01', '2026-11-30'])
  })

  test('a between that is not a two-item list of values matches no row', () => {
    for (const value of [[10], [10, 20, 30], 15, '10,20', [null, 20], undefined]) {
      const { text, params } = render(
        buildFilterCondition(beyondOrganizations(dialectOf('postgres')), {
          field: 'price',
          operator: 'between',
          value,
        } as DataFilter)
      )
      expect(text).toBe('1 = 0')
      expect(params).toEqual([])
    }
  })

  test('parameters are numbered across a whole multi-condition WHERE clause', () => {
    const clause = buildWhereClause(beyondOrganizations(dialectOf('postgres')), [
      { field: 'label', operator: 'eq', value: 'alpha' },
      { field: 'slug', operator: 'contains', value: ADVERSARIAL_SLUGS.tautology },
    ])

    expect(clause).toBeDefined()
    const { text, params } = render(clause as SQL)

    expect(text).toBe(`WHERE "label" = $1 AND LOWER("slug") LIKE LOWER($2) ESCAPE '\\'`)
    expect(params).toEqual(['alpha', `%${ADVERSARIAL_SLUGS.tautology}%`])
  })

  test('a full SELECT quotes identifiers, binds values, and inlines only the paging integers', () => {
    const { text, params } = render(
      buildSelectQuery(beyondOrganizations(dialectOf('postgres')), 'probe_records', {
        fields: ['slug', 'rank'],
        filter: [{ field: 'label', operator: 'eq', value: 'beta' }],
        sort: [{ field: 'rank', direction: 'desc' }],
        pageSize: 2,
        page: 3,
      })
    )

    // LIMIT/OFFSET stay integer literals — see `buildLimitClause` for why — and
    // the OFFSET pins the `(page - 1) * pageSize` arithmetic.
    expect(text).toBe(
      'SELECT "slug", "rank" FROM "probe_records" WHERE "label" = $1 ORDER BY "rank" DESC NULLS LAST LIMIT 2 OFFSET 4'
    )
    expect(params).toEqual(['beta'])
  })

  test('the sitemap read is bounded to one child sitemap plus one row, live rows only', () => {
    // The record fan-out of `/sitemap.xml` reads through this builder with
    // `pageSize: 5001` and `liveOnly`, so the literal is pinned.
    const { text } = render(
      buildSelectQuery(beyondOrganizations(dialectOf('postgres')), 'probe_records', {
        fields: ['slug'],
        sort: [{ field: 'id', direction: 'asc' }],
        pageSize: 5001,
        page: 1,
        liveOnly: true,
      })
    )
    expect(text).toBe(
      'SELECT "slug" FROM "probe_records" WHERE "deleted_at" IS NULL ORDER BY "id" ASC NULLS LAST LIMIT 5001 OFFSET 0'
    )
  })

  test('a masked read selects from the relation it is handed, under the same clauses', () => {
    const masked = sql`(SELECT "id", NULL AS "quote_count" FROM "clients" AS "src") AS "clients"`
    const { text } = render(
      buildSelectQuery(
        beyondOrganizations(dialectOf('postgres')),
        'clients',
        { sort: [{ field: 'quote_count', direction: 'desc' }] },
        masked
      )
    )
    expect(text).toBe(
      'SELECT * FROM (SELECT "id", NULL AS "quote_count" FROM "clients" AS "src") AS "clients" ORDER BY "quote_count" DESC NULLS LAST'
    )
  })

  test('a hostile FIELD name is reduced by sanitizeTableName, not quoted into the statement', () => {
    const { text } = render(
      buildSelectQuery(beyondOrganizations(dialectOf('postgres')), 'probe_records', {
        filter: [{ field: 'slug" ; DROP TABLE probe_records --', operator: 'eq', value: 1 }],
      })
    )

    expect(text).not.toContain('DROP')
    expect(text).not.toContain(';')
  })
})

describe('relative date tokens never reach the SQL (DEC-190)', () => {
  // PostgreSQL reads a literal `'$today'` as its own `today` keyword, so an
  // UNRESOLVED token would "work" on one dialect and fail on the other. The
  // engine resolves every token to a calendar day before a query is built:
  // neither the SQL text nor its bound parameters may carry one, on either
  // dialect, through either the page builder or the records-API builder.
  const DIALECTS = [
    ['postgres', new PgDialect()],
    ['sqlite', new SQLiteDialect()],
  ] as const
  const today = utcCalendarDay(new Date(Date.UTC(2026, 8, 26, 23, 30)))
  const pageFilter: readonly DataFilter[] = [
    { field: 'due_on', operator: 'gte', value: '$today' },
    { field: 'due_on', operator: 'lt', value: '$today+14d' },
    { field: 'starts_on', operator: 'gte', value: '$startOfMonth' },
  ]

  for (const [name, dialect] of DIALECTS) {
    test(`page filter on ${name}: resolved days are bound, no token survives`, () => {
      const where = buildWhereClause(
        beyondOrganizations(dialectOf(name)),
        resolveRelativeDatesIn(pageFilter, today)
      )
      if (where === undefined) throw new Error('expected a WHERE clause')
      const query = dialect.sqlToQuery(where as SQL)
      expect(`${query.sql} ${JSON.stringify(query.params)}`).not.toContain('$today')
      expect(`${query.sql} ${JSON.stringify(query.params)}`).not.toContain('$startOf')
      expect(query.params).toEqual(['2026-09-26', '2026-10-10', '2026-09-01'])
    })

    test(`records API filter on ${name}: resolved days are bound, no token survives`, () => {
      const apiFilter = resolveRelativeDatesIn(
        { and: [{ field: 'due_on', operator: 'lessThan', value: '$today-1w' }] },
        today
      )
      const [condition] = apiFilter.and
      if (condition === undefined) throw new Error('expected a condition')
      const query = dialect.sqlToQuery(
        generateSqlConditionFragment(
          beyondOrganizations(dialectOf(name)),
          condition.field,
          condition.operator,
          condition.value
        ) as SQL
      )
      expect(`${query.sql} ${JSON.stringify(query.params)}`).not.toContain('$today')
      expect(query.params).toEqual(['2026-09-19'])
    })
  }
})
