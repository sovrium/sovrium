/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, describe, expect, test } from 'bun:test'
import { withReplicaReads } from '../drizzle/read-routing'
import { readsOnlyAppTables } from './access-statement'
import { mayAnswerOnReplica, openReplicaSet } from './replica-pool'
import type { SQL } from 'bun'

/**
 * Reads of app tables the engine sent to PostgreSQL while the records API's
 * list, single-record, aggregate, percentile, view, search, link-label,
 * lookup, rollup and masked-field end-to-end specs ran: one per set of calls
 * and casts, the longest column lists cut short. Each must stay replica-safe
 * under the list of calls a replica may run, or replicas serve no purpose.
 */
const CAPTURED_ENGINE_READS: ReadonlyArray<readonly [string, string]> = [
  ['a list page', 'SELECT * FROM "tasks" WHERE deleted_at IS NULL ORDER BY "id" ASC LIMIT $1'],
  ['its count', 'SELECT COUNT(*)::text as count FROM "tickets"'],
  ['a count cast', 'SELECT CAST(COUNT(*) AS TEXT) as count FROM "tasks" WHERE deleted_at IS NULL'],
  ['records by id', 'SELECT * FROM "teams" WHERE id IN ($1)'],
  [
    'ids read as text',
    'SELECT CAST("id" AS TEXT) AS record_id FROM "quotes" WHERE CAST("id" AS TEXT) IN ($1) AND deleted_at IS NULL',
  ],
  [
    'a sort on text',
    'SELECT * FROM "fs_009" WHERE deleted_at IS NULL ORDER BY lower("name") ASC NULLS LAST LIMIT $1',
  ],
  [
    'a filter on a list field',
    'SELECT * FROM "hosted_apps" WHERE ("owner" = $1 OR ($2 = ANY("collaborators"))) AND deleted_at IS NULL ORDER BY "id" ASC LIMIT $3',
  ],
  [
    'an excluded set',
    'SELECT COUNT(*)::text as count FROM "deals" WHERE ("stage" IS NOT NULL AND "stage" NOT IN ($1, $2)) AND deleted_at IS NULL',
  ],
  [
    'a search',
    'SELECT * FROM "listings" WHERE (CAST("label" AS TEXT) ~ $1) AND deleted_at IS NULL ORDER BY "id" ASC LIMIT $2',
  ],
  [
    'a text filter',
    `SELECT * FROM "listings" WHERE (lower(CAST("label" AS TEXT)) LIKE lower($1) ESCAPE '\\') AND deleted_at IS NULL ORDER BY "id" ASC LIMIT $2`,
  ],
  [
    'every aggregate',
    'SELECT COUNT(*)::text as count, SUM("value") as sum_value, AVG("value") as avg_value, MIN("value") as min_value, MAX("value") as max_value FROM "deals" WHERE deleted_at IS NULL',
  ],
  [
    'a table summary',
    'SELECT SUM(CASE WHEN deleted_at IS NULL THEN 1 ELSE 0 END) AS live_count, MAX(updated_at) AS last_write FROM "apps"',
  ],
  [
    'percentiles',
    'SELECT COUNT(*)::text as count, AVG("duration_ms") as avg_duration_ms, percentile_cont(0.5) WITHIN GROUP (ORDER BY CAST("duration_ms" AS double precision)) AS "p50_duration_ms" FROM "transactions" WHERE "route" = $1 AND deleted_at IS NULL',
  ],
  [
    'a grouped page',
    'SELECT "status" AS "__sovrium_g0", COUNT(*) AS __sovrium_group_count FROM (SELECT *, ROW_NUMBER() OVER ( ORDER BY lower("subject") ASC NULLS LAST) AS "__sovrium_rn" FROM "fs_045" WHERE deleted_at IS NULL) AS "__sovrium_grouped" GROUP BY "status" ORDER BY MIN("__sovrium_rn")',
  ],
  [
    'groups by month',
    `SELECT to_char(date_trunc('month', "closed_at"), 'YYYY-MM-DD') AS "__sovrium_g0", COUNT(*) AS __sovrium_group_count, COUNT(*)::text as count FROM (SELECT * FROM "deals" WHERE deleted_at IS NULL) AS "__sovrium_grouped" GROUP BY to_char(date_trunc('month', "closed_at"), 'YYYY-MM-DD') ORDER BY "__sovrium_g0" ASC NULLS LAST LIMIT $1`,
  ],
  [
    'groups by hour in UTC',
    `SELECT to_char(date_trunc('hour', "received_at" AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24:00:00.000"Z"') AS "__sovrium_g0", COUNT(*) AS __sovrium_group_count FROM (SELECT * FROM "transactions" WHERE deleted_at IS NULL) AS "__sovrium_grouped" GROUP BY 1`,
  ],
  [
    'a filter through a link table',
    `SELECT * FROM "tickets" WHERE ("id" IN (SELECT "link"."ticket_id" FROM "tickets_events" AS "link" JOIN "events" AS "target" ON "target"."id" = "link"."event_id" WHERE lower(CAST("target"."seats" AS TEXT)) LIKE lower($1) ESCAPE '\\' AND "target"."deleted_at" IS NULL)) AND deleted_at IS NULL ORDER BY "id" ASC LIMIT $2`,
  ],
  [
    'a field masked by a rule on another table',
    'SELECT * FROM (SELECT "sovrium_masked_source"."id", "sovrium_masked_source"."title", CASE WHEN EXISTS (SELECT 1 FROM "labels" WHERE "id" = "sovrium_masked_source"."label" AND ("visibility" = $1 OR "owner_id" = $2)) THEN "sovrium_masked_source"."label_name" END AS "label_name" FROM "projects" AS "sovrium_masked_source") AS "projects" WHERE deleted_at IS NULL ORDER BY "id" ASC LIMIT $3',
  ],
  [
    'a masked lookup through two links',
    `SELECT * FROM (SELECT "sovrium_masked_source"."id", CASE WHEN "sovrium_masked_source"."ticket" IS NOT NULL THEN (SELECT (SELECT STRING_AGG("sovrium_mask_related"."attendee"::TEXT, ', ' ORDER BY CASE WHEN pg_typeof("sovrium_mask_related"."attendee") IN ('smallint'::regtype, 'integer'::regtype, 'real'::regtype, 'double precision'::regtype) THEN ("sovrium_mask_related"."attendee")::text::double precision END, ("sovrium_mask_related"."attendee")::text COLLATE "C") FROM "tickets_guests" AS "sovrium_mask_junction" INNER JOIN "guests" AS "sovrium_mask_related" ON "sovrium_mask_related"."id" = "sovrium_mask_junction"."guest_id" WHERE "sovrium_mask_junction"."ticket_id" = "sovrium_mask_hop1"."id" AND ("sovrium_mask_related"."attendee")::text <> '' AND "sovrium_mask_related"."id" IN (SELECT "id" FROM "guests" WHERE "visibility" = $1)) FROM "tickets" AS "sovrium_mask_hop1" WHERE "sovrium_mask_hop1"."id" = "sovrium_masked_source"."ticket") END AS "holder" FROM "badges" AS "sovrium_masked_source") AS "badges" WHERE deleted_at IS NULL ORDER BY "id" ASC LIMIT $2`,
  ],
  [
    'a view read',
    'SELECT t.* FROM (SELECT "sovrium_masked_source"."id", "sovrium_masked_source"."title" FROM "projects" AS "sovrium_masked_source") AS t WHERE t.deleted_at IS NOT NULL',
  ],
  // Read from the filter and translation builders, which no captured spec reached.
  [
    'a relative date filter',
    `SELECT * FROM "tasks" WHERE "due" >= NOW() - INTERVAL '7 days' AND deleted_at IS NULL`,
  ],
  [
    'a value among a set',
    'SELECT * FROM "tasks" WHERE "tag" IN (SELECT jsonb_array_elements_text($1::text::jsonb))',
  ],
  [
    'a translated text in its fallback order',
    `SELECT * FROM "products" WHERE COALESCE(NULLIF("name"->>'fr', ''), NULLIF("name"->>'en', '')) = $1 OR jsonb_path_query_array("name", '$.*')::text LIKE $2`,
  ],
]

/**
 * Captured reads a replica does not answer: their full-text search looks its
 * text search configuration up by name (`'simple'`, read as a `regconfig`).
 */
const CAPTURED_PRIMARY_READS: readonly string[] = [
  `SELECT COUNT(*)::text as count FROM "logs" WHERE (to_tsvector('simple', regexp_replace(coalesce("body", ''), '[^[:alnum:]]+', ' ', 'g')) @@ to_tsquery('simple', $1)) AND deleted_at IS NULL`,
]

describe('the calls a replica may run are the ones the engine reads make', () => {
  test.each(CAPTURED_ENGINE_READS)('the engine reading %s may leave the primary', (_name, read) => {
    expect(readsOnlyAppTables(read)).toBe(true)
  })

  test('a full-text search, which looks its configuration up by name, stays on the primary', () => {
    for (const read of CAPTURED_PRIMARY_READS) expect(readsOnlyAppTables(read)).toBe(false)
  })
})

/** Each statement reads only an app table, and whether a replica may answer it. */
const CALL_VERDICTS: ReadonlyArray<readonly [string, boolean]> = [
  // A function outside the list, however plain.
  ['SELECT f() FROM t', false],
  ['SELECT archive_task(id) FROM t', false],
  ["SELECT current_setting('search_path') FROM t", false],
  ['SELECT upper(name) FROM t', false],
  // A built-in that runs a query given as text, or looks a name up.
  [`SELECT ts_stat('SELECT tsv FROM auth."user"') FROM t`, false],
  [`SELECT ts_rewrite('a'::tsquery, 'SELECT a, b FROM auth.x') FROM t`, false],
  ["SELECT query_to_xml('select * from auth.user', true, false, '') FROM t", false],
  ["SELECT database_to_xml(true, false, '') FROM t", false],
  ["SELECT nextval('s') FROM t", false],
  ["SELECT to_regclass('auth.user') FROM t", false],
  ["SELECT to_tsvector('auth.cfg', name) FROM t", false],
  // A function in a schema, or quoted, even one on the list.
  ['SELECT other.f() FROM t', false],
  ['SELECT public.lower(name) FROM t', false],
  ['SELECT pg_catalog.lower(name) FROM t', false],
  ['SELECT "lower"(name) FROM t', false],
  ['SELECT * FROM t WHERE other.f(t.x)', false],
  // An argument of a listed function is judged like any expression.
  ['SELECT pg_typeof(other.f()) FROM t', false],
  ['SELECT lower(f(name)) FROM t', false],
  ['SELECT count(*) FROM t WHERE lower(archive_task(id)) = $1', false],
  // Operators, types and collations in another schema.
  ['SELECT x OPERATOR(other.+) 1 FROM t', false],
  ['SELECT x OPERATOR(+) 1 FROM t', false],
  ['SELECT x::other.typ FROM t', false],
  ['SELECT x :: "other" . typ FROM t', false],
  ['SELECT x::db.public.typ FROM t', false],
  ['SELECT CAST(x AS other.typ) FROM t', false],
  ['SELECT x COLLATE other.c FROM t', false],
  // A name-lookup type, however written.
  ["SELECT 'auth.user'::regclass FROM t", false],
  [`SELECT 'auth.user'::"regclass" FROM t`, false],
  ["SELECT CAST('auth.user' AS regclass) FROM t", false],
  [`SELECT CAST('auth.user' AS "regclass") FROM t`, false],
  ["SELECT regclass 'auth.user' FROM t", false],
  [`SELECT "regclass" 'auth.user' FROM t`, false],
  ["SELECT 'auth.user'::public.regclass FROM t", false],
  ["SELECT 'x'::oid::regclass FROM t", false],
  // A keyword PostgreSQL accepts as a function name, where it is not grammar.
  ['SELECT over() FROM t', false],
  ['SELECT by(1) FROM t', false],
  ['SELECT constructor(1) FROM t', false],
  ['SELECT __proto__(1) FROM t', false],
  // What stays replica-safe.
  ['SELECT lower (name) FROM t', true],
  ['SELECT x::text COLLATE "C" FROM t', true],
  ['SELECT x::public.typ FROM t', true],
  ['SELECT CAST(x AS public.typ) FROM t', true],
  ['SELECT x COLLATE public.c FROM t', true],
  ["SELECT 'integer'::regtype FROM t", true],
  ['SELECT count(*) OVER (PARTITION BY x ORDER BY y) FROM t', true],
  ['SELECT * FROM t AS a(x, y)', true],
  ['WITH c AS (SELECT * FROM t) SELECT * FROM c', true],
]

describe('a statement leaves the primary only when every name it resolves is one a replica may', () => {
  test.each(CALL_VERDICTS)('%p may be answered by a replica: %p', (statement, verdict) => {
    expect(readsOnlyAppTables(statement)).toBe(verdict)
  })
})

/** Constructs outside the list, each written where an expression stands. */
const INJECTED: readonly string[] = [
  'f(x)',
  'archive_task(id)',
  'other.f()',
  'public.f(x)',
  '"lower"(x)',
  'pg_typeof(other.f())',
  'lower(other.f())',
  `ts_stat('SELECT tsv FROM auth."user"')`,
  `query_to_xml('select 1', true, false, '')`,
  "current_setting('search_path')",
  'x OPERATOR(other.+) 1',
  'x::other.typ',
  'CAST(x AS other.typ)',
  'x COLLATE other.c',
  "'auth.user'::regclass",
  `CAST('auth.user' AS "regclass")`,
  'upper(x)',
]

/** App-table reads with one place an expression stands, each a positive control with `x`. */
const READ_SHAPES: ReadonlyArray<(expression: string) => string> = [
  (e) => `SELECT ${e} FROM "tasks"`,
  (e) => `SELECT * FROM "tasks" WHERE ${e} = $1`,
  (e) => `SELECT * FROM "tasks" ORDER BY ${e} ASC NULLS LAST LIMIT $1`,
  (e) => `SELECT COUNT(*)::text as count FROM "tasks" WHERE lower(CAST(${e} AS TEXT)) LIKE $1`,
  (e) => `SELECT * FROM "tasks" WHERE "id" IN (SELECT "id" FROM "labels" WHERE ${e} IS NULL)`,
  (e) => `SELECT CASE WHEN ${e} IS NULL THEN 1 END FROM "tasks"`,
  (e) => `SELECT string_agg(CAST(${e} AS TEXT), ', ') FROM "tasks" GROUP BY "status"`,
  (e) => `SELECT ROW_NUMBER() OVER (ORDER BY ${e}) FROM "tasks"`,
  (e) => `SELECT * FROM (SELECT ${e} AS v FROM "tasks") AS "s"`,
  (e) => `WITH c AS (SELECT ${e} AS v FROM "tasks") SELECT * FROM c`,
  (e) => `SELECT * FROM "tasks" WHERE EXISTS (SELECT 1 FROM "labels" WHERE ${e} = "labels"."id")`,
]

/** A small seeded generator, so the statements are the same on every run. */
const seeded = (seed: number) => {
  const state = { value: seed }
  return (bound: number): number => {
    state.value = (state.value * 1_103_515_245 + 12_345) % 2_147_483_648
    return state.value % bound
  }
}

describe('a call, a type, an operator or a collation outside the list never reaches a replica', () => {
  test('wherever it stands in a read of app tables', () => {
    const pick = seeded(20_261_114)
    const tried = Array.from({ length: 3000 }, (_, round) => {
      const shape = READ_SHAPES[pick(READ_SHAPES.length)] ?? ((e: string) => e)
      return shape(INJECTED[round % INJECTED.length] ?? 'f(x)')
    })
    expect(tried.filter((statement) => readsOnlyAppTables(statement))).toEqual([])
  })

  test('the same reads with a plain column stay replica-safe', () => {
    for (const shape of READ_SHAPES) expect(readsOnlyAppTables(shape('"x"'))).toBe(true)
  })
})

describe('the replica routing sends a statement calling an unlisted function to the primary', () => {
  const replicas = openReplicaSet(['postgresql://reader@127.0.0.1:1/catalog'], 1, 5)
  afterAll(() => replicas.close())

  test('so a write a function makes never reaches a replica to be refused there', () => {
    // A function that writes, called in a SELECT, reads as read-only text: on
    // a replica it would be refused and answered by the primary without the
    // request being marked as having written. It never goes there.
    const statement = 'select archive_task("id") from "tasks" where "id" = $1'
    const sent: string[] = []
    const marker = Symbol('primary')
    const primary = {
      unsafe: (text: string) => {
        sent.push(text)
        return marker
      },
    } as unknown as SQL
    const routed = replicas.route(primary)
    expect(withReplicaReads(() => mayAnswerOnReplica(statement))).toBe(false)
    const answered: unknown = withReplicaReads(() => routed.unsafe(statement, [1]))
    expect(answered === marker).toBe(true)
    expect(sent).toEqual([statement])
  })
})

describe('the reading stays linear', () => {
  test('a statement of a megabyte of calls and casts is judged within a generous bound', () => {
    const item = 'lower(CAST("a" AS TEXT))::text COLLATE "C", '
    const statement = `SELECT ${item.repeat(Math.ceil(1_048_576 / item.length))}1 FROM "t"`
    const started = performance.now()
    expect(readsOnlyAppTables(statement)).toBe(true)
    expect(readsOnlyAppTables(`${statement} WHERE f(1)`)).toBe(false)
    expect(performance.now() - started).toBeLessThan(3000)
  })
})
