/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { insertRow, memberRow, tableReference } from '@/specs/fixtures/organizations-core'
import { openStream } from '@/specs/helpers/two-organizations'
import { timeUntil } from './_perf-measure'
import {
  perfDialects,
  perfMode,
  perfRecorder,
  type PerfDialect,
  type PerfRecord,
} from './_perf-record'
import { measurePageLoad } from './_perf-scenarios'
import {
  COLLEAGUES,
  linking,
  LINKING_TABLE,
  listingPeople,
  organizationsApp,
  ORGANIZATIONS_PATH,
  ORGANIZATIONS_TABLE,
  organizationsSeed,
  PEOPLE_PATH,
  singleCustomerApp,
} from './shapes/organizations'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * Performance check, shape `organizations`: what `auth.organizations` costs, on
 * two organisations with one person in each, beside the same app without it
 * (every scenario ending in `:key-off`).
 *
 * | Scenario | Metric | What it counts |
 * |---|---|---|
 * | `first-read` | `sql-statements-list-read` | a member's first page of records once her identity must be read again |
 * | `repeat-read` | `sql-statements-list-read`, `sql-statements-record-read` | the same page, and one record, read again |
 * | `own-write` | `sql-statements-writer` | one record created, by a caller already known |
 * | `linked-write` | `sql-statements-writer` | one record created that names a record it links to |
 * | `load` | as every page load | the page drawing the table, for a member |
 * | `people-load` | as every page load | the page listing the people of an organisation, for the owner of 63: the 50 lines of a full first page, each with its menu |
 * | `live:judged` | `identity-reads-per-connection` | reads of the identity tables one open connection adds to a change, once an identity moved |
 * | `live:remembered` | `identity-reads-per-connection` | the same for the next change, when nothing moved |
 * | `live:judged:key-cost`, `live:remembered:key-cost` | `identity-reads-per-connection` | what the key adds to each: the figure above less its `:key-off` twin |
 *
 * It asserts what the KEY costs, never what an app costs: each figure is compared with the same app
 * without the key, measured just before in the same run. The key costs ONE statement on a caller's
 * first request and none after (ADR-185 D6), except that a write naming a record it links to asks
 * ONE more whether that record is of the caller's organisation (D5), and on an open connection at
 * most three reads per judgement and none when nothing moved, the contract D6 carries. The tests of
 * an engine run in order in one worker, so the second of a pair compares itself with the first.
 *
 * A connection also reads what every app that signs people in makes it read
 * (its session's own limits). That part is the same with and without the key,
 * so no assertion here judges it; the budget holds it, through the absolute
 * figures of both apps, so it cannot grow unseen.
 *
 * The live figures are PostgreSQL's alone. No counter of the engine attributes
 * a statement to a connection, so they come from the database's own scan
 * counters, which SQLite does not have.
 *
 * Driven by `bun run perf:check` (`docs/infrastructure/testing/performance-check.md`);
 * tagged `@perf`, outside `@regression` and outside the full suite.
 */

const SHAPE = 'organizations'
const RECORDS = `/api/tables/${ORGANIZATIONS_TABLE}/records`
const LINKING_RECORDS = `/api/tables/${LINKING_TABLE}/records`

const SERVER_ENV = {
  SOVRIUM_DB_QUERY_HEADER: 'on',
  // The periodic check of every open connection reads the same tables: kept
  // out of the measured windows, which last seconds.
  SOVRIUM_REALTIME_RECHECK_SECONDS: '300',
} as const

/** The most the key may add to what one connection reads each time it is judged (ADR-185 D6). */
const KEY_READS_PER_JUDGEMENT = 3

/** Connections held open, so a figure per connection is an average of several. */
const HOLDERS = 2

/**
 * A PostgreSQL backend reports its scan counters at once, or up to ten seconds
 * after it went idle: a reading taken sooner misses statements that ran.
 */
const COUNTERS_REPORTED_MS = 11_000

/** How long a change may take to reach an open connection. */
const DELIVERED_LIMIT_MS = 10_000

const statementsOf = (response: APIResponse): number => {
  const raw = response.headers()['x-sovrium-db-queries']
  if (raw === undefined) throw new Error(`${response.url()} carried no statement count`)
  return Number(raw)
}

/** Read `path` and give the statements it took. */
const readCount = async (request: APIRequestContext, path: string): Promise<number> => {
  const response = await request.get(path)
  expect(response.status(), await response.text()).toBe(200)
  return statementsOf(response)
}

/** Create a record of `path` and give the statements it took. */
const createCount = async (
  request: APIRequestContext,
  title: string,
  path = RECORDS,
  link: Readonly<Record<string, number>> = {}
): Promise<number> => {
  const response = await request.post(path, { data: { fields: { title, ...link } } })
  expect(response.status(), await response.text()).toBe(201)
  return statementsOf(response)
}

/**
 * Say that somebody's identity changed, as any change of an account, a
 * membership or a session does, without touching a table the live figures
 * count: what the server remembers of every caller must be read again.
 */
const moveIdentityStamp = async (
  executeQuery: ExecuteQueryFn,
  dialect: PerfDialect
): Promise<void> => {
  await executeQuery(
    `UPDATE ${tableReference(dialect, 'system.identity_stamp')} SET value = value + 1`
  )
}

interface RequestCounts {
  readonly firstRead: number
  readonly listRead: number
  readonly recordRead: number
  readonly write: number
}

/** The request scenarios, the same for both apps. */
const countRequests = async (
  { executeQuery, request }: { executeQuery: ExecuteQueryFn; request: APIRequestContext },
  dialect: PerfDialect
): Promise<RequestCounts> => {
  // Everything a process reads once (the table's columns, the plan of a write) is read here.
  await readCount(request, RECORDS)
  await readCount(request, `${RECORDS}/1`)
  await createCount(request, 'Warmed')

  await moveIdentityStamp(executeQuery, dialect)
  return {
    firstRead: await readCount(request, RECORDS),
    listRead: await readCount(request, RECORDS),
    recordRead: await readCount(request, `${RECORDS}/1`),
    write: await createCount(request, 'Measured'),
  }
}

const recordRequests = (record: PerfRecord, counts: RequestCounts, suffix = ''): void => {
  record(`first-read${suffix}`, 'sql-statements-list-read', counts.firstRead)
  record(`repeat-read${suffix}`, 'sql-statements-list-read', counts.listRead)
  record(`repeat-read${suffix}`, 'sql-statements-record-read', counts.recordRead)
  record(`own-write${suffix}`, 'sql-statements-writer', counts.write)
}

/** The statements of a record created that names row 1, one of her own organisation. */
const countLinkedWrite = async (request: APIRequestContext): Promise<number> => {
  const link = { project: 1 }
  await createCount(request, 'Warmed', LINKING_RECORDS, link)
  return createCount(request, 'Measured', LINKING_RECORDS, link)
}

/** The lines a page of the people draws at most. */
const DRAWN_PEOPLE = 50

/** Seat {@link COLLEAGUES} members beside the owner of organisation A, straight in the database. */
const seatColleagues = async (executeQuery: ExecuteQueryFn, scene: TenantScene): Promise<void> => {
  const { dialect, organizations } = scene
  for (let n = 1; n <= COLLEAGUES; n += 1) {
    const userId = crypto.randomUUID()
    const label = String(n).padStart(2, '0')
    const account = insertRow(dialect, 'auth.user', {
      id: userId,
      name: `Colleague ${label}`,
      email: `colleague.${label}@perf.example`,
      email_verified: true,
      created_at: new Date(),
      updated_at: new Date(),
    })
    const seat = memberRow(dialect, { organization: organizations.a, userId, role: 'member' })
    for (const { sql, params } of [account, seat]) await executeQuery(sql, [...params])
  }
}

/** Every scan of the tables that say who a person is and where she works. */
const IDENTITY_SCANS = `SELECT
  CAST(SUM(COALESCE(seq_scan, 0) + COALESCE(idx_scan, 0)) AS INTEGER) AS scans
  FROM pg_stat_user_tables
  WHERE schemaname = 'auth' AND relname IN ('user', 'session', 'member')`

/** {@link IDENTITY_SCANS}, once every backend has reported what it ran. */
const identityScans = async (executeQuery: ExecuteQueryFn): Promise<number> => {
  await new Promise((resolve) => setTimeout(resolve, COUNTERS_REPORTED_MS))
  return Number((await executeQuery(IDENTITY_SCANS)).rows[0]?.scans)
}

/** An app running, and the requests of one member of it. */
interface HeldApp {
  readonly server: TenantScene['server']
  readonly request: APIRequestContext
}

/** What one open connection adds to a change it carries, in reads of the identity tables. */
interface LiveCounts {
  /** Once an identity moved. */
  readonly judged: number
  /** The next change, when nothing moved. */
  readonly remembered: number
}

/** The live figures come from PostgreSQL's own scan counters, in a counts run. */
const measuresLive = (dialect: PerfDialect): boolean =>
  dialect === 'postgres' && perfMode() === 'counts'

/**
 * What one open connection adds to a change it carries. The writer's own
 * request reads the same tables, so each change is made twice, with no
 * connection open and with {@link HOLDERS}, and the difference is theirs.
 */
const countLive = async (
  { server, request }: HeldApp,
  executeQuery: ExecuteQueryFn
): Promise<LiveCounts> => {
  const streams: Awaited<ReturnType<typeof openStream>>[] = []

  const change = async (title: string): Promise<void> => {
    await createCount(request, title)
    const delivered = await timeUntil(
      async () => streams.every(({ carried }) => carried().includes(title)),
      DELIVERED_LIMIT_MS
    )
    expect(delivered, `every open connection carried ${title}`).not.toBeNull()
  }
  /** The scans of a change after an identity moved, then of the next one. */
  const scansOf = async (label: string) => {
    const start = await identityScans(executeQuery)
    await moveIdentityStamp(executeQuery, 'postgres')
    await change(`Judged${label}`)
    const judged = await identityScans(executeQuery)
    await change(`Remembered${label}`)
    return { judged: judged - start, remembered: (await identityScans(executeQuery)) - judged }
  }

  const alone = await scansOf('Alone')
  expect(alone.judged, 'the counters see the writer being read again').toBeGreaterThan(0)
  try {
    for (let opened = 0; opened < HOLDERS; opened++) {
      // The address of the server and her requests are all it reads of a scene and a
      // person, and all the app without the key has.
      const stream = await openStream(
        { server } as TenantScene,
        { request } as ScenePerson,
        `/api/tables/${ORGANIZATIONS_TABLE}/subscribe/sse`
      )
      streams.push(stream)
      expect(stream.status, 'the live connection opens').toBe(200)
    }
    const held = await scansOf('Held')
    return {
      judged: (held.judged - alone.judged) / HOLDERS,
      remembered: (held.remembered - alone.remembered) / HOLDERS,
    }
  } finally {
    for (const stream of streams) stream.close()
  }
}

const recordLive = (record: PerfRecord, counts: LiveCounts, suffix = ''): void => {
  record(`live:judged${suffix}`, 'identity-reads-per-connection', counts.judged)
  record(`live:remembered${suffix}`, 'identity-reads-per-connection', counts.remembered)
}

for (const dialect of perfDialects()) {
  test.describe(`PERF organizations [${dialect}]`, () => {
    test.describe.configure({ mode: 'serial' })
    /** What the app without the key cost, for the test after it. */
    const without: { counts?: RequestCounts; live?: LiveCounts; linkedWrite?: number } = {}

    test(
      `PERF-ORGANIZATIONS-KEY-OFF-${dialect.toUpperCase()}: a member's reads and write, and live updates, in an app serving no organisations`,
      { tag: ['@perf'] },
      async (
        { startServerWithSchema, createAuthenticatedUser, executeQuery, request },
        testInfo
      ) => {
        test.setTimeout(300_000)
        const record = perfRecorder(testInfo, SHAPE, dialect)
        const server = await startServerWithSchema(singleCustomerApp, {
          databaseEngine: dialect,
          env: SERVER_ENV,
        })
        for (const statement of organizationsSeed()) await executeQuery(statement)
        await createAuthenticatedUser()

        without.counts = await countRequests({ executeQuery, request }, dialect)
        recordRequests(record, without.counts, ':key-off')

        if (!measuresLive(dialect)) return
        without.live = await countLive({ server, request }, executeQuery)
        recordLive(record, without.live, ':key-off')
      }
    )

    test(
      `PERF-ORGANIZATIONS-${dialect.toUpperCase()}: the same reads and write, a page and live updates, in an app serving two`,
      { tag: ['@perf'] },
      async ({ startTenantApp, executeQuery, page }, testInfo) => {
        test.setTimeout(300_000)
        const record = perfRecorder(testInfo, SHAPE, dialect)
        const scene = await startTenantApp(organizationsApp, {
          databaseEngine: dialect,
          env: SERVER_ENV,
          people: ['memberA', 'memberB'],
        })
        const { a, b } = scene.organizations
        for (const statement of organizationsSeed([a.id, b.id])) await executeQuery(statement)

        const { request } = scene.people.memberA
        const counts = await countRequests({ executeQuery, request }, dialect)
        recordRequests(record, counts)

        await scene.showPageAs(scene.people.memberA)
        await measurePageLoad(page, ORGANIZATIONS_PATH, 'load', record)

        const live = measuresLive(dialect)
          ? await countLive({ server: scene.server, request }, executeQuery)
          : undefined
        if (live !== undefined) recordLive(record, live)

        if (live !== undefined && without.live !== undefined) {
          const cost: LiveCounts = {
            judged: live.judged - without.live.judged,
            remembered: live.remembered - without.live.remembered,
          }
          recordLive(record, cost, ':key-cost')
          expect(
            cost.judged,
            'reads the key adds per connection per judgement'
          ).toBeLessThanOrEqual(KEY_READS_PER_JUDGEMENT)
          expect(
            cost.remembered,
            'reads the key adds per connection when nothing moved'
          ).toBeLessThanOrEqual(0)
        }

        if (without.counts === undefined) return
        const { firstRead, listRead, recordRead, write } = without.counts
        expect(counts, 'one statement more on the first request, none after').toEqual({
          firstRead: firstRead + 1,
          listRead,
          recordRead,
          write,
        })
      }
    )

    test(
      `PERF-ORGANIZATIONS-LINK-KEY-OFF-${dialect.toUpperCase()}: a record naming another, in an app serving no organisations`,
      { tag: ['@perf'] },
      async (
        { startServerWithSchema, createAuthenticatedUser, executeQuery, request },
        testInfo
      ) => {
        test.setTimeout(300_000)
        await startServerWithSchema(linking(singleCustomerApp), {
          databaseEngine: dialect,
          env: SERVER_ENV,
        })
        for (const statement of organizationsSeed()) await executeQuery(statement)
        await createAuthenticatedUser()

        without.linkedWrite = await countLinkedWrite(request)
        perfRecorder(testInfo, SHAPE, dialect)(
          'linked-write:key-off',
          'sql-statements-writer',
          without.linkedWrite
        )
      }
    )

    test(
      `PERF-ORGANIZATIONS-LINK-${dialect.toUpperCase()}: the same record, in an app serving two`,
      { tag: ['@perf'] },
      async ({ startTenantApp, executeQuery }, testInfo) => {
        test.setTimeout(300_000)
        const scene = await startTenantApp(linking(organizationsApp), {
          databaseEngine: dialect,
          env: SERVER_ENV,
          people: ['memberA', 'memberB'],
        })
        const { a, b } = scene.organizations
        for (const statement of organizationsSeed([a.id, b.id])) await executeQuery(statement)

        const linkedWrite = await countLinkedWrite(scene.people.memberA.request)
        perfRecorder(testInfo, SHAPE, dialect)('linked-write', 'sql-statements-writer', linkedWrite)

        if (without.linkedWrite === undefined) return
        expect(linkedWrite, 'one statement more, to judge the link').toBe(without.linkedWrite + 1)
      }
    )

    test(
      `PERF-ORGANIZATIONS-PEOPLE-${dialect.toUpperCase()}: the page listing the people of an organisation, for its owner`,
      { tag: ['@perf'] },
      async ({ startTenantApp, executeQuery, page }, testInfo) => {
        test.setTimeout(300_000)
        const scene = await startTenantApp(listingPeople, {
          databaseEngine: dialect,
          env: SERVER_ENV,
          people: ['ownerA'],
        })
        await seatColleagues(executeQuery, scene)

        await scene.showPageAs(scene.people.ownerA)
        await measurePageLoad(
          page,
          PEOPLE_PATH,
          'people-load',
          perfRecorder(testInfo, SHAPE, dialect)
        )
        // A page drawn without its lines would weigh little and read as a saving.
        await expect(page.getByRole('button', { name: /^Actions for/ })).toHaveCount(DRAWN_PEOPLE)
      }
    )
  })
}
