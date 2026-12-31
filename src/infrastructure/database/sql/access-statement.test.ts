/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sql'
import {
  apiKeys,
  invitations,
  members,
  sessions,
  teamMembers,
  teams,
  users,
} from '@/infrastructure/auth/better-auth/schema'
import { withReplicaReads } from '../drizzle/read-routing'
import { accessRequests } from '../drizzle/schema/access-requests'
import { automationApprovalRequests } from '../drizzle/schema/automation-approval-requests'
import { sovriumBootstrapTokens } from '../drizzle/schema/bootstrap-tokens'
import { calendarFeedTokens } from '../drizzle/schema/calendar-feed-tokens'
import { connectionAppTokens } from '../drizzle/schema/connection'
import { designSystemShares } from '../drizzle/schema/design-system-shares'
import { formSubmissions } from '../drizzle/schema/form-submissions'
import { inviteLinks } from '../drizzle/schema/invite-links'
import { links } from '../drizzle/schema/links'
import { signatureSigners } from '../drizzle/schema/signatures'
import { userAccess } from '../drizzle/schema/user-access'
import { DECIDES_ACCESS_MARKER, readsOnlyAppTables } from './access-statement'
import { mayAnswerOnReplica, openReplicaSet } from './replica-pool'
import type { SQL } from 'bun'

/**
 * Only reads of the app's own tables leave the primary. The statements below
 * are the ones Drizzle writes for the engine's real tables, so a table that
 * moves into the schemas a replica may answer fails here, not in production.
 */

const db = drizzle.mock()

const ACCESS_READS = {
  'a role': db.select({ role: users.role }).from(users).where(eq(users.id, 'u1')),
  'a session': db.select().from(sessions).where(eq(sessions.token, 't')),
  'an organisation membership': db.select().from(members).where(eq(members.userId, 'u1')),
  'a team': db.select().from(teams),
  'a team or group membership': db.select().from(teamMembers),
  'an API key and its scopes': db.select().from(apiKeys).where(eq(apiKeys.id, 'k1')),
  'an invitation': db.select().from(invitations),
  'an invite link': db.select().from(inviteLinks),
  'an access request': db.select().from(accessRequests),
  'a record grant': db.select().from(userAccess),
  'a calendar feed token': db.select().from(calendarFeedTokens),
  'a design-system share': db.select().from(designSystemShares),
  'a connection app token': db.select().from(connectionAppTokens),
  'a bootstrap token': db.select().from(sovriumBootstrapTokens),
  "a short link's switch": db.select().from(links).where(eq(links.slug, 'spring-sale')),
  "a form's edit link": db.select().from(formSubmissions),
  "a signer's link and status": db.select().from(signatureSigners),
  "an approval's approvers": db.select().from(automationApprovalRequests),
} as const

describe('readsOnlyAppTables', () => {
  test.each(Object.entries(ACCESS_READS))('%s is read on the primary', (_name, query) => {
    expect(readsOnlyAppTables(query.toSQL().sql)).toBe(false)
  })

  test('a read of app tables, or of a table merely named like an engine one, may leave the primary', () => {
    expect(readsOnlyAppTables('select "title", "price" from "products" where "id" = $1')).toBe(true)
    expect(readsOnlyAppTables('select * from "public"."products"')).toBe(true)
    expect(readsOnlyAppTables('select "auth_mode" from "settings"')).toBe(true)
    expect(
      readsOnlyAppTables(
        'select s.*, c.name from "shifts" s left join "crews" as c on c.id = s.crew, "rota" r'
      )
    ).toBe(true)
    expect(
      readsOnlyAppTables(
        'select * from "orders" where "placed_at" >= now() and "a" is distinct from "b" and "id" in (select "order" from "lines")'
      )
    ).toBe(true)
    expect(readsOnlyAppTables('select \'from system.links\' as label from "notes"')).toBe(true)
  })

  test("any other schema, the engine's own included, stays on the primary", () => {
    expect(readsOnlyAppTables('select * from "author"."books"')).toBe(false)
    expect(readsOnlyAppTables('select * from "system"."activity_logs"')).toBe(false)
    expect(readsOnlyAppTables('select * from drizzle.__drizzle_migrations')).toBe(false)
    expect(
      readsOnlyAppTables('SELECT p.*, u.name FROM products p JOIN auth.user u ON u.id = p.owner')
    ).toBe(false)
    expect(
      readsOnlyAppTables('select *, (select count(*) from system.links) from "products"')
    ).toBe(false)
  })

  test('a database catalog stays on the primary', () => {
    expect(readsOnlyAppTables('select * from pg_class')).toBe(false)
    expect(readsOnlyAppTables('select * from pg_catalog.pg_tables')).toBe(false)
    expect(readsOnlyAppTables('select * from information_schema.columns')).toBe(false)
  })

  test('what cannot be named with certainty stays on the primary', () => {
    expect(readsOnlyAppTables('select * from jsonb_array_elements($1)')).toBe(false)
    expect(readsOnlyAppTables('select * from ("a" join "b" on true)')).toBe(false)
    expect(readsOnlyAppTables('select * from "db"."public"."products"')).toBe(false)
    expect(readsOnlyAppTables('select * from')).toBe(false)
  })

  test('a read marked as deciding access stays on the primary, whatever it reads', () => {
    expect(readsOnlyAppTables(`${DECIDES_ACCESS_MARKER} select "id" from "crews"`)).toBe(false)
  })
})

describe('the replica routing', () => {
  const replicas = openReplicaSet(['postgresql://reader@127.0.0.1:1/catalog'], 1, 5)
  afterAll(() => replicas.close())

  test('a permission read under the replica scope is sent to the primary', () => {
    const sent: string[] = []
    const marker = Symbol('primary')
    const primary = {
      unsafe: (statement: string) => {
        sent.push(statement)
        return marker
      },
    } as unknown as SQL
    const routed = replicas.route(primary)
    const roleRead = ACCESS_READS['a role'].toSQL().sql
    const answered: unknown = withReplicaReads(() => routed.unsafe(roleRead, ['u1']))
    expect(answered === marker).toBe(true)
    expect(sent).toEqual([roleRead])
    expect(withReplicaReads(() => mayAnswerOnReplica(roleRead))).toBe(false)
  })

  test('a read of app data under the replica scope may leave the primary', () => {
    expect(withReplicaReads(() => mayAnswerOnReplica('select * from "products"'))).toBe(true)
    expect(mayAnswerOnReplica('select * from "products"')).toBe(false)
  })
})

/**
 * One left-to-right reading: the scan knows when it is inside a quoted name, so
 * a quoted name holding `--`, `/*` or `'` never hides a join to an engine
 * table, and what the reader does not model stays on the primary.
 */
describe('readsOnlyAppTables reads a statement once, left to right', () => {
  test('a quoted name holding -- does not hide a join to an engine table', () => {
    expect(readsOnlyAppTables('select "note--" from "products" join auth."user" on true')).toBe(
      false
    )
  })

  test('a quoted name holding a quote does not hide a join to an engine table', () => {
    expect(
      readsOnlyAppTables(
        `select "o'clock" from "products" join auth."user" on true where "sku" = 'kettle'`
      )
    ).toBe(false)
  })

  test('a quoted name holding /* does not hide a join to an engine table', () => {
    expect(
      readsOnlyAppTables('select "a/*b" from "products" join system."links" on true -- */')
    ).toBe(false)
  })

  test("a statement holding an E'…' string stays on the primary", () => {
    expect(readsOnlyAppTables(`select * from "products" where "name" = E'copper\\'s kettle'`)).toBe(
      false
    )
  })

  test('a statement holding a dollar-quoted string stays on the primary', () => {
    expect(readsOnlyAppTables('select * from "products" where "note" = $$hand-thrown$$')).toBe(
      false
    )
  })

  test('a positional parameter is not a dollar-quoted string, and a plain string is still read', () => {
    expect(readsOnlyAppTables('select "title" from "products" where "id" = $1')).toBe(true)
    expect(readsOnlyAppTables(`select "title" from "products" where "sku" = 'kettle'`)).toBe(true)
  })
})

/**
 * Every relation a statement names is judged, wherever it stands. Each row is
 * a statement and whether a replica may answer it (`true`) or the primary
 * must (`false`). The first group are the statements the engine writes for
 * reads of app tables (a list and its count, one record, a search, an
 * aggregate, a relation's labels, a filter through a link table, a masked
 * field): they must still leave the primary, or replicas serve no purpose.
 */
const ENGINE_APP_READS: ReadonlyArray<readonly [string, string]> = [
  [
    'a list page',
    'SELECT * FROM "tasks" WHERE deleted_at IS NULL ORDER BY "priority" DESC NULLS LAST LIMIT $1',
  ],
  ['its count', 'SELECT COUNT(*)::text as count FROM "tasks" WHERE deleted_at IS NULL'],
  [
    'a list of chosen fields',
    'SELECT "id", "created_at", "updated_at", "name", "email", "deleted_at" FROM "contacts" WHERE deleted_at IS NULL ORDER BY "id" ASC LIMIT $1 OFFSET $2',
  ],
  ['one record', 'SELECT * FROM "invoices" WHERE id = $1 AND deleted_at IS NULL LIMIT 1'],
  [
    'a search',
    `SELECT * FROM "deals" WHERE (lower(CAST("name" AS TEXT)) LIKE lower($1) ESCAPE '\\' OR lower(CAST("stage" AS TEXT)) LIKE lower($2) ESCAPE '\\') AND deleted_at IS NULL ORDER BY "id" ASC LIMIT $3`,
  ],
  [
    'an aggregate',
    'SELECT COUNT(*)::text as count, SUM("value") as sum_value, AVG("value") as avg_value, MIN("value") as min_value, MAX("value") as max_value FROM "deals" WHERE deleted_at IS NULL',
  ],
  [
    'the labels of linked records',
    'SELECT id AS related_id, "name" AS label FROM "labels" WHERE id IN ($1, $2)',
  ],
  [
    'a link table',
    'SELECT "project_id" AS src, "label_id" AS rel FROM "projects_labels" WHERE "project_id" IN ($1)',
  ],
  [
    'a filter through a linked table',
    `SELECT * FROM "exercises" WHERE ("id" IN (SELECT "link"."exercise_id" FROM "exercises_formats" AS "link" JOIN "formats" AS "target" ON "target"."id" = "link"."format_id" WHERE lower(CAST("target"."name" AS TEXT)) LIKE lower($1) ESCAPE '\\' AND "target"."deleted_at" IS NULL)) AND deleted_at IS NULL ORDER BY "id" ASC LIMIT $2`,
  ],
  [
    'a field masked by a rule on its own table',
    `SELECT * FROM (SELECT "s"."id", "s"."title", CASE WHEN EXISTS (SELECT 1 FROM "labels" WHERE "id" = "s"."label" AND ("visibility" = $1 OR "owner_id" = $2)) THEN "s"."label_name" END AS "label_name" FROM "projects" AS "s") AS "projects" WHERE deleted_at IS NULL ORDER BY "id" ASC LIMIT $3`,
  ],
  [
    'a rollup ordered by type',
    `SELECT (SELECT STRING_AGG("r"."title"::TEXT, ', ' ORDER BY CASE WHEN pg_typeof("r"."title") IN ('smallint'::regtype, 'integer'::regtype) THEN ("r"."title")::text::double precision END, ("r"."title")::text COLLATE "C") FROM "notes" AS "r" WHERE "r"."project" = "p"."id") AS "notes" FROM "projects" AS "p"`,
  ],
  [
    'a join between two app tables',
    'select s.*, c.name from "shifts" s left join "crews" as c on c.id = s.crew, "rota" r',
  ],
  ['a view read', 'SELECT t.* FROM "projects" AS "t" WHERE t.deleted_at IS NOT NULL'],
]

const VERDICTS: ReadonlyArray<readonly [string, boolean]> = [
  // A FROM list is read to its end, whatever comes before each comma.
  ['SELECT * FROM a JOIN b ON a.x=b.y, other.c', false],
  ['SELECT * FROM a JOIN b ON a.x=b.y, pg_shadow', false],
  ['SELECT * FROM a JOIN b ON a.x = b.y, auth.user', false],
  ['SELECT * FROM a JOIN b ON a.x=b.y, "system"."links"', false],
  ['SELECT * FROM a JOIN b ON a.x=b.y, pg_catalog.pg_authid', false],
  ['SELECT * FROM a LEFT JOIN b USING (id), other.c', false],
  ['SELECT * FROM a TABLESAMPLE system(1), other.c', false],
  ['SELECT * FROM a TABLESAMPLE system(1), c', false],
  ['SELECT * FROM a TABLESAMPLE system (1) REPEATABLE (2), pg_shadow', false],
  ['SELECT * FROM a *, other.c', false],
  ['SELECT * FROM a AS z(c1,c2), other.c', false],
  ['SELECT * FROM (SELECT 1) s, other.u', false],
  ['SELECT * FROM (SELECT 1) s, pg_shadow', false],
  ['SELECT * FROM (VALUES (1)) v, other.u', false],
  ['SELECT * FROM (SELECT 1) s JOIN other.u ON true', false],
  ['SELECT * FROM t AS "where", other.u', false],
  ['SELECT * FROM t "x" , other.u', false],
  ['SELECT * FROM t x(a) , other.u', false],
  ['SELECT * FROM a JOIN b ON a.x = b.order, other.c', false],
  ['SELECT * FROM a JOIN b ON a.x = ARRAY[1,2], other.c', false],
  ['SELECT * FROM t , other.u', false],
  ['SELECT * FROM t, "other".u', false],
  ['SELECT * FROM t, other . u', false],
  ['SELECT * FROM "T" , "OTHER"."u"', false],
  // Every kind of join, ONLY and LATERAL, table functions.
  ['SELECT * FROM t NATURAL JOIN other.u', false],
  ['SELECT * FROM t CROSS JOIN other.u', false],
  ['SELECT * FROM t FULL OUTER JOIN other.u ON true', false],
  ['SELECT * FROM t RIGHT JOIN other.u ON true', false],
  ['SELECT * FROM t\tJOIN\nother.u ON true', false],
  ['SELECT * FROM t AS a (b, c) JOIN other.u ON true', false],
  ['SELECT * FROM ONLY other.u', false],
  ['SELECT * FROM t JOIN ONLY other.u ON true', false],
  ['SELECT * FROM a, LATERAL (SELECT 1 FROM other.b) s', false],
  ['SELECT * FROM t CROSS JOIN LATERAL f()', false],
  ['SELECT * FROM t, ROWS FROM (f())', false],
  ['SELECT * FROM generate_series(1,2)', false],
  ["SELECT * FROM t, xmltable('x' PASSING y COLUMNS a int)", false],
  ['SELECT * FROM (a JOIN other.b ON true)', false],
  ['SELECT * FROM x.y.z', false],
  // WITH, set operations, sub-selects anywhere, TABLE, VALUES, WINDOW.
  ['WITH c AS (SELECT * FROM other.t) SELECT * FROM c', false],
  ['WITH c AS (SELECT * FROM t) SELECT * FROM c, other.u', false],
  ['WITH c AS (SELECT * FROM t), d AS (SELECT * FROM pg_shadow) SELECT * FROM c', false],
  ['SELECT * FROM t UNION SELECT * FROM other.u', false],
  ['SELECT * FROM t INTERSECT SELECT * FROM t, other.u', false],
  ['(SELECT * FROM t) EXCEPT (SELECT * FROM auth.user)', false],
  ['SELECT (SELECT 1 FROM other.t)', false],
  ['SELECT * FROM t WHERE x IN (SELECT y FROM other.u)', false],
  ['SELECT * FROM t WHERE EXISTS (SELECT 1 FROM t, other.u)', false],
  ['SELECT x FROM t GROUP BY x HAVING count(*) > (SELECT count(*) FROM other.u)', false],
  ['SELECT * FROM t ORDER BY (SELECT 1 FROM other.u)', false],
  ['SELECT * FROM t JOIN u ON u.id IN (SELECT id FROM other.v)', false],
  ['TABLE other.u', false],
  ['SELECT * FROM t WHERE x IN (TABLE other.u)', false],
  ['VALUES (1), ((SELECT 1 FROM other.u))', false],
  ['SELECT * FROM t WINDOW w AS (), other.u', false],
  ['SELECT 1 AS from, (SELECT 1 FROM other.u)', false],
  ['SELECT DISTINCT FROM other.u', false],
  ['SELECT x IS DISTINCT FROM y FROM t, other.u', false],
  ['SELECT substring(x FROM 1) FROM other.t', false],
  ['SELECT trim(both FROM (SELECT x FROM other.t))', false],
  ['SELECT extract(year FROM now()) FROM t', false],
  // Catalogs, with or without a schema, and functions that read relations by name.
  ['SELECT * FROM pg_class', false],
  ['SELECT * FROM "pg_class"', false],
  ['SELECT * FROM public.pg_x', false],
  ['SELECT * FROM information_schema', false],
  ["SELECT 'auth.user'::regclass FROM t", false],
  ["SELECT query_to_xml('select * from auth.user', true, false, '') FROM t", false],
  ["SELECT nextval('other.seq') FROM t", false],
  ["SELECT pg_read_file('x') FROM t", false],
  ["SELECT has_table_privilege('auth.user', 'select') FROM t", false],
  ['SELECT * INTO other.u FROM t', false],
  // What the reading does not model.
  ['SELECT * FROM t\u0085, other.u', false],
  ['SELECT * FROM t﻿, other.u', false],
  ['SELECT * FROM t ', false],
  ['SELECT * FROM authé.user', false],
  ['SELECT * FROM é.user', false],
  ['SELECT * FROM t -- note\r, other.u', false],
  ['SELECT * FROM t\u0001', false],
  ['SELECT * FROM t; SELECT * FROM u', false],
  ['SELECT * FROM (t', false],
  ['SELECT * FROM t)', false],
  ['SELECT * FROM t WHERE a = ARRAY[1, 2)', false],
  // What stays replica-safe.
  ['SELECT * FROM t', true],
  ['SELECT * FROM public.t', true],
  ['SELECT * FROM t;', true],
  ['SELECT * FROM t\u000B, u', true],
  ['SELECT * FROM t\u000C, u', true],
  ['SELECT * FROM a JOIN b ON a.x=b.y, c', true],
  ['SELECT * FROM a *, c', true],
  ['SELECT * FROM (SELECT 1) s, u', true],
  ['SELECT * FROM (VALUES (1)) v, u', true],
  ['SELECT * FROM a, LATERAL (SELECT 1 FROM b) s', true],
  ['WITH c AS (SELECT * FROM t) SELECT * FROM c JOIN u ON true', true],
  ['SELECT * FROM t UNION ALL SELECT * FROM u', true],
  ['SELECT * FROM t WINDOW w AS (PARTITION BY x), v AS (ORDER BY y) ORDER BY x', true],
  ['TABLE t', true],
  ['SELECT a IS DISTINCT FROM b FROM t', true],
  ['SELECT a IS NOT DISTINCT FROM b FROM t', true],
  ["SELECT * FROM t WHERE x = 'a'' FROM other.u'", true],
  ['SELECT * FROM t WHERE x = 1 -- FROM other.u', true],
  ['SELECT * FROM "é"', true],
  ['SELECT * FROM t WHERE a = $1 AND b = $10', true],
]

describe('readsOnlyAppTables judges every relation a statement names', () => {
  test.each(ENGINE_APP_READS)(
    'the engine reading %s of app tables may leave the primary',
    (_name, statement) => {
      expect(readsOnlyAppTables(statement)).toBe(true)
    }
  )

  test.each(VERDICTS)('%p may be answered by a replica: %p', (statement, verdict) => {
    expect(readsOnlyAppTables(statement)).toBe(verdict)
  })

  test("a WITH query's name is read as a name without a schema, its body where it is written", () => {
    expect(readsOnlyAppTables('WITH recent AS (SELECT * FROM "orders") SELECT * FROM recent')).toBe(
      true
    )
    expect(
      readsOnlyAppTables('WITH pg_recent AS (SELECT * FROM "orders") SELECT * FROM pg_recent')
    ).toBe(false)
  })
})

/**
 * The property: whatever surrounds it, a statement that names a relation
 * outside the app tables is never answered by a replica. Each context is a
 * place a relation can stand; contexts are nested into one another, so a
 * foreign relation is tried at every depth and after every kind of clause.
 */
const FOREIGN_RELATIONS = [
  'other.u',
  'auth."user"',
  '"system"."links"',
  'pg_shadow',
  '"pg_class"',
  'pg_catalog.pg_authid',
  'information_schema.tables',
  'public.pg_x',
] as const

const CONTEXTS: ReadonlyArray<(inner: string) => string> = [
  (r) => `SELECT * FROM ${r}`,
  (r) => `SELECT * FROM t, ${r}`,
  (r) => `SELECT * FROM t AS a(x, y), ${r}`,
  (r) => `SELECT * FROM t JOIN u ON t.a = u.b, ${r}`,
  (r) => `SELECT * FROM t JOIN u USING (a), ${r}`,
  (r) => `SELECT * FROM t *, ${r}`,
  (r) => `SELECT * FROM (SELECT 1) s, ${r}`,
  (r) => `SELECT * FROM (VALUES (1), (2)) AS v (n), ${r}`,
  (r) => `SELECT * FROM t LEFT OUTER JOIN ${r} ON true`,
  (r) => `SELECT * FROM t NATURAL JOIN ${r}`,
  (r) => `SELECT * FROM t CROSS JOIN ${r}`,
  (r) => `SELECT * FROM ONLY ${r}`,
  (r) => `SELECT * FROM t, LATERAL (SELECT * FROM ${r}) l`,
  (r) => `WITH c AS (SELECT * FROM ${r}) SELECT * FROM c`,
  (r) => `SELECT * FROM t UNION SELECT * FROM ${r}`,
  (r) => `SELECT (SELECT 1 FROM ${r}) FROM t`,
  (r) => `SELECT * FROM t WHERE EXISTS (SELECT 1 FROM ${r})`,
  (r) => `SELECT * FROM t WHERE x IN (SELECT y FROM ${r})`,
  (r) => `SELECT * FROM t GROUP BY 1 HAVING (SELECT 1 FROM ${r}) > 0`,
  (r) => `SELECT * FROM t ORDER BY (SELECT 1 FROM ${r})`,
  (r) => `SELECT * FROM t JOIN u ON u.a IN (SELECT 1 FROM ${r})`,
  (r) => `SELECT * FROM t WHERE x = ANY (ARRAY[(SELECT 1 FROM ${r})])`,
  (r) => `TABLE ${r}`,
  (r) => `SELECT * FROM t WHERE a IS DISTINCT FROM (SELECT 1 FROM ${r})`,
  (r) => `SELECT * FROM t /* a */ , -- b\n ${r}`,
]

/** Contexts that keep even an app table on the primary: a call outside the engine's reads. */
const PRIMARY_ONLY_CONTEXTS: ReadonlyArray<(inner: string) => string> = [
  (r) => `SELECT * FROM t TABLESAMPLE bernoulli (5), ${r}`,
  (r) => `SELECT * FROM (VALUES (1), (2)) v (n), ${r}`,
  (r) => `SELECT extract(year FROM (SELECT d FROM ${r}))`,
]

/** A small seeded generator, so the nesting is the same on every run. */
const seeded = (seed: number) => {
  const state = { value: seed }
  return (bound: number): number => {
    state.value = (state.value * 1_103_515_245 + 12_345) % 2_147_483_648
    return state.value % bound
  }
}

describe('readsOnlyAppTables never sends a statement naming a foreign relation to a replica', () => {
  test('in every context, at every depth', () => {
    const pick = seeded(20_261_113)
    const every = [...CONTEXTS, ...PRIMARY_ONLY_CONTEXTS]
    const pickContext = (): ((inner: string) => string) =>
      every[pick(every.length)] ?? ((inner) => inner)
    const tried = Array.from({ length: 3000 }, (_, round) => {
      const relation = FOREIGN_RELATIONS[round % FOREIGN_RELATIONS.length] ?? 'other.u'
      const innermost = pickContext()(relation)
      // Nest the statement as a sub-select of other contexts, one to three times.
      const depth = pick(3)
      return Array.from({ length: depth }).reduce<string>(
        (statement) => pickContext()(`(${statement}) n`),
        innermost
      )
    })
    const replicaSafe = tried.filter((statement) => readsOnlyAppTables(statement))
    expect(replicaSafe).toEqual([])
  })

  test('the same contexts around an app table stay replica-safe', () => {
    for (const context of CONTEXTS) expect(readsOnlyAppTables(context('"orders"'))).toBe(true)
    for (const context of PRIMARY_ONLY_CONTEXTS) {
      expect(readsOnlyAppTables(context('"orders"'))).toBe(false)
    }
  })

  test('text it does not model, at random, is never answered by a replica', () => {
    const pick = seeded(7)
    const statements = Array.from({ length: 500 }, () => {
      const code = 0x80 + pick(0xff_00)
      return `SELECT * FROM t${String.fromCharCode(code)}, other.u`
    })
    expect(statements.filter((statement) => readsOnlyAppTables(statement))).toEqual([])
  })
})

describe('readsOnlyAppTables reads a long statement in one pass', () => {
  test('several thousand sub-selects are judged within a generous bound', () => {
    const statement = `SELECT * FROM t WHERE ${Array.from(
      { length: 20_000 },
      (_, index) => `x${String(index)} IN (SELECT 1 FROM t${String(index)})`
    ).join(' OR ')}`
    const started = performance.now()
    expect(readsOnlyAppTables(statement)).toBe(true)
    // One pass, linear in the text: a reader that rescans takes seconds at
    // 16,000.
    expect(performance.now() - started).toBeLessThan(2000)
  })

  test('a list of a hundred thousand tables is read without exhausting the stack', () => {
    const statement = `SELECT * FROM ${Array.from({ length: 100_000 }, (_, index) => `t${String(index)}`).join(', ')}`
    expect(readsOnlyAppTables(statement)).toBe(true)
    expect(readsOnlyAppTables(`${statement}, other.u`)).toBe(false)
  })
})
