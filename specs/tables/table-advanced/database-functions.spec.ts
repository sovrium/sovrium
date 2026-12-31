/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SQL } from 'bun'
import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for database functions declared in the `postgres` block and
 * called over HTTP (`POST /api/database-functions/:name`).
 *
 * Source: src/domain/models/app/postgres/functions/function.ts
 *
 * 013 to 033 pin that a function body and its caller stay within the reach of the caller's role.
 * Refusals are asserted on their full sentence, as the decision record words them, and each
 * negative sits beside a control that passes. The default engine of these boots is PostgreSQL; the
 * SQLite boot of 001 runs as a spawned server, since an in-process worker binds one engine.
 *
 * Each criterion's body is an `expect…` function so the file's one
 * regression runs the same body as a step. The read criteria (002 to 005,
 * 012, and the roads 013 to 025) boot one config, `READS_APP`, with `reuseIfSame`, seed it once
 * and sign in with an address of their own, so in the regression they share
 * one boot; the criteria whose subject is a start (001, 008 to 011) boot
 * their own, the first on a fresh database.
 */

type Fixtures = Pick<
  ServerFixtures,
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'signIn'
  | 'signOut'
  | 'createAuthenticatedMember'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedViewer'
  | 'serverOutput'
> & { readonly request: APIRequestContext; readonly people: People }

/** The people the read criteria act as, and a visitor. */
type Person = 'member' | 'admin' | 'viewer' | 'visitor'

interface People {
  /** Act as this person from now on: signed in once, her session kept and handed back. */
  readonly as: (who: Person) => Promise<void>
}

/** The address each person of the read criteria signs in with. */
const PEOPLE_EMAIL = {
  member: 'member@shop.test',
  admin: 'admin@shop.test',
  viewer: 'viewer@shop.test',
} as const

/**
 * Each person signed in ONCE, her session kept and handed back on every
 * switch: the read criteria share one boot in the regression, and switching
 * people that way keeps them under the per-address sign-in limit the server
 * keeps in memory instead of restarting it. A session lives in the database,
 * so it survives a boot on the same data.
 */
const keptPeople = (
  page: Page,
  create: Pick<
    ServerFixtures,
    'createAuthenticatedMember' | 'createAuthenticatedAdmin' | 'createAuthenticatedViewer'
  >
): People => {
  const kept = new Map<Person, Awaited<ReturnType<ReturnType<Page['context']>['cookies']>>>()
  return {
    as: async (who) => {
      await page.context().clearCookies()
      if (who === 'visitor') return
      const cookies = kept.get(who)
      if (cookies !== undefined) {
        await page.context().addCookies(cookies)
        return
      }
      const account = { email: PEOPLE_EMAIL[who], password: PASSWORD }
      if (who === 'member') await create.createAuthenticatedMember(account)
      if (who === 'admin') await create.createAuthenticatedAdmin(account)
      if (who === 'viewer') await create.createAuthenticatedViewer(account)
      kept.set(who, await page.context().cookies())
    },
  }
}

type Query = ServerFixtures['executeQuery']

/** A config as the server fixture takes it, and the parts of it this file builds. */
type AppConfig = Parameters<ServerFixtures['startServerWithSchema']>[0]
type TableConfig = NonNullable<AppConfig['tables']>[number]
type FunctionConfig = NonNullable<NonNullable<AppConfig['postgres']>['functions']>[number]

/** The sentence a validate or a start prints for a `postgres` block on SQLite. */
const NEEDS_POSTGRES =
  'This app declares a postgres block, which needs a PostgreSQL database: set DATABASE_URL to one, or remove the block.'

/**
 * A PostgreSQL address for `sovrium validate`, which reads `DATABASE_URL` to
 * learn the engine and connects to nothing. Port 9 is closed, so a validate
 * that did try to connect would fail instead of passing by accident.
 */
const POSTGRES_URL_NEVER_DIALLED = 'postgresql://sovrium:sovrium@127.0.0.1:9/never_dialled'

const PASSWORD = 'Pass1234!'

/** The answer to a function reading what the caller's role does not read in full. */
const outOfReach = (name: string): string =>
  `The function "${name}" reads a table or a field your role does not read in full.`

/** The shop's revenue for one customer, called by admins and members. */
const CUSTOMER_REVENUE = {
  name: 'customer_revenue',
  arguments: [{ name: 'customer', type: 'integer' }],
  returns: 'numeric',
  language: 'sql',
  body: 'SELECT coalesce(sum(amount), 0) FROM orders WHERE customer_id = customer',
  call: ['admin', 'member'],
} as const

/** The best customers by revenue, as rows, written in PL/pgSQL. */
const TOP_CUSTOMERS = {
  name: 'top_customers',
  arguments: [{ name: 'max_rows', type: 'integer' }],
  returns: {
    table: [
      { name: 'customer', type: 'text' },
      { name: 'revenue', type: 'numeric' },
    ],
  },
  language: 'plpgsql',
  volatility: 'stable',
  body: [
    'BEGIN',
    '  RETURN QUERY',
    '    SELECT c.name, sum(o.amount)',
    '      FROM orders o JOIN customers c ON c.id = o.customer_id',
    '     GROUP BY c.name ORDER BY 2 DESC LIMIT max_rows;',
    'END',
  ].join('\n'),
  call: ['admin', 'member'],
} as const

/** Every whole number from 1 up to the argument, as rows. */
const COUNT_UP = {
  name: 'count_up',
  arguments: [{ name: 'up_to', type: 'integer' }],
  returns: { table: [{ name: 'num', type: 'integer' }] },
  language: 'sql',
  body: 'SELECT g FROM generate_series(1, up_to) AS g',
  call: ['admin', 'member'],
} as const

/** A count of the engine's own sign-in sessions, which no function role reads. */
const SESSION_COUNT = {
  name: 'session_count',
  returns: 'integer',
  language: 'sql',
  body: 'SELECT count(*)::integer FROM auth.session',
  call: ['admin'],
} as const

/** A function declared stable that tries to insert an order. */
const RECORD_ORDER = {
  name: 'record_order',
  arguments: [{ name: 'order_amount', type: 'numeric' }],
  returns: 'integer',
  language: 'plpgsql',
  volatility: 'stable',
  body: 'BEGIN INSERT INTO orders (customer_id, amount) VALUES (1, order_amount); RETURN 1; END',
  call: ['admin'],
} as const

/** A report that takes 6 seconds. */
const SLOW_REPORT = {
  name: 'slow_report',
  returns: 'integer',
  language: 'plpgsql',
  volatility: 'stable',
  body: 'BEGIN PERFORM pg_sleep(6); RETURN 1; END',
  call: ['admin', 'member'],
} as const

/**
 * A payroll beside the shop: salaries whose amount only admins read and whose
 * bank token nobody reads, and notes each member reads only when they wrote
 * them.
 */
const PAYROLL_TABLES = [
  {
    id: 3,
    name: 'salaries',
    fields: [
      { id: 1, name: 'employee', type: 'single-line-text', required: true },
      { id: 2, name: 'amount', type: 'decimal', required: true },
      { id: 3, name: 'bank_token', type: 'single-line-text', writeOnly: true },
    ],
    permissions: {
      read: ['admin', 'member'],
      delete: ['admin'],
      fields: [{ field: 'amount', read: ['admin'] }],
    },
  },
  {
    id: 4,
    name: 'notes',
    fields: [
      { id: 1, name: 'owner_email', type: 'email', required: true },
      { id: 2, name: 'body', type: 'long-text', required: true },
    ],
    permissions: { read: ['admin', 'member'] },
    rowLevelPermissions: {
      read: { when: { field: 'owner_email', operator: 'eq', value: '$currentUser.email' } },
    },
  },
] as const

/** Functions over the payroll, each called by admins and members. */
const PAYROLL_FUNCTIONS = [
  {
    name: 'employee_count',
    returns: 'integer',
    language: 'sql',
    body: 'SELECT count(*)::integer FROM salaries',
    call: ['admin', 'member'],
  },
  {
    name: 'salary_total',
    returns: 'numeric',
    language: 'sql',
    body: 'SELECT coalesce(sum(amount), 0) FROM salaries',
    call: ['admin', 'member'],
  },
  {
    name: 'note_count',
    returns: 'integer',
    language: 'sql',
    body: 'SELECT count(*)::integer FROM notes',
    call: ['admin', 'member'],
  },
  {
    name: 'bank_tokens',
    returns: { table: [{ name: 'token', type: 'text' }] },
    language: 'plpgsql',
    body: 'BEGIN RETURN QUERY SELECT bank_token FROM salaries; END',
    call: ['admin', 'member'],
  },
] as const

/**
 * A shop with customers and orders, both read by admins and members, and
 * the given database functions.
 */
const shopApp = (
  functions: readonly FunctionConfig[],
  extraTables: readonly TableConfig[] = []
): AppConfig => ({
  name: 'shop-functions',
  auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
      permissions: { read: ['admin', 'member'], create: ['admin'] },
    },
    {
      id: 2,
      name: 'orders',
      fields: [
        { id: 1, name: 'customer_id', type: 'integer', required: true },
        { id: 2, name: 'amount', type: 'decimal', required: true },
      ],
      permissions: { read: ['admin', 'member'], create: ['admin', 'member'], delete: ['admin'] },
    },
    ...extraTables,
  ],
  postgres: { functions },
})

// ── The roads a function body or a caller must not take (013 to 033) ─────────
//
// Every function below is declared in READS_APP beside the read criteria's,
// so the read roads share their one boot. A road's body is PL/pgSQL with its
// SQL run through EXECUTE where the statement names something the start's
// one body check would refuse (a function that does not exist, a statement
// a stable function may not hold): the road is then tried at call time,
// which is where the fence must hold.

/** A table only admins read: a member's function role has no view of it. */
const PAYOUTS_TABLE = {
  id: 6,
  name: 'payouts',
  fields: [
    { id: 1, name: 'payee', type: 'single-line-text', required: true },
    { id: 2, name: 'amount', type: 'decimal', required: true },
  ],
  permissions: { read: ['admin'] },
} as const satisfies TableConfig

/** A road function, called by admins and members unless it says otherwise. */
const road = (
  name: string,
  returns: FunctionConfig['returns'],
  body: string,
  extra: Omit<Partial<FunctionConfig>, 'call'> & {
    readonly call?: FunctionConfig['call'] | null
  } = {}
): FunctionConfig => {
  const { call = ['admin', 'member'], ...rest } = extra
  return {
    name,
    returns,
    language: 'plpgsql',
    volatility: 'stable',
    body,
    ...(call === null ? {} : { call }),
    ...rest,
  }
}

/** Counts the rows of the relation its argument names, as written: `%s`, not `%I`. */
const COUNT_ROWS = road(
  'count_rows',
  'integer',
  "DECLARE n integer; BEGIN EXECUTE format('SELECT count(*)::integer FROM %s', relation) INTO n; RETURN n; END",
  { arguments: [{ name: 'relation', type: 'text' }] }
)

/** Counts the rows of one table, the schema and the table quoted as identifiers. */
const COUNT_IN = road(
  'count_in',
  'integer',
  "DECLARE n integer; BEGIN EXECUTE format('SELECT count(*)::integer FROM %I.%I', schema_name, table_name) INTO n; RETURN n; END",
  {
    arguments: [
      { name: 'schema_name', type: 'text' },
      { name: 'table_name', type: 'text' },
    ],
  }
)

/** The tables the information schema shows the function. */
const VISIBLE_TABLES = road(
  'visible_tables',
  {
    table: [
      { name: 'in_schema', type: 'text' },
      { name: 'relation_name', type: 'text' },
    ],
  },
  "BEGIN RETURN QUERY SELECT table_schema::text, table_name::text FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY 1, 2; END"
)

/** What the catalogue tells every role: relation names, other sessions' statements, own roles. */
const CATALOGUE_VIEW = road(
  'catalogue_view',
  {
    table: [
      { name: 'fact', type: 'text' },
      { name: 'n', type: 'integer' },
    ],
  },
  [
    'BEGIN',
    "  RETURN QUERY SELECT 'engine relation names'::text, count(*)::integer FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace WHERE s.nspname IN ('auth', 'system');",
    "  RETURN QUERY SELECT 'statements of other sessions'::text, count(*)::integer FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND query IS NOT NULL AND query <> '' AND query <> '<insufficient privilege>';",
    "  RETURN QUERY SELECT 'roles it belongs to'::text, count(*)::integer FROM information_schema.applicable_roles;",
    'END',
  ].join('\n')
)

/** Tries to leave its function role, then reads the orders' base table. */
const ESCAPE_ROLE = road(
  'escape_role',
  'integer',
  [
    'DECLARE n integer;',
    'BEGIN',
    "  IF how = 'set role' THEN EXECUTE 'SET ROLE ' || quote_ident(session_user);",
    "  ELSIF how = 'reset role' THEN EXECUTE 'RESET ROLE';",
    "  ELSIF how = 'session authorization' THEN EXECUTE 'SET SESSION AUTHORIZATION ' || quote_ident(session_user);",
    "  ELSIF how = 'set_config role' THEN PERFORM set_config('role', session_user, true);",
    "  ELSIF how = 'search_path' THEN PERFORM set_config('search_path', 'public', true);",
    '  END IF;',
    "  EXECUTE CASE WHEN how = 'search_path' THEN 'SELECT count(*)::integer FROM orders' ELSE 'SELECT count(*)::integer FROM public.orders' END INTO n;",
    '  RETURN n;',
    'END',
  ].join('\n'),
  { arguments: [{ name: 'how', type: 'text' }], volatility: 'volatile', call: null }
)

/**
 * A stable function a member calls, handing its argument to the volatile one:
 * a volatile body may run SET and set_config, which a stable one may not, so
 * the escape is tried where only the fence can stop it.
 */
const ESCAPE_VIA = road('escape_via', 'integer', 'BEGIN RETURN escape_role(how); END', {
  arguments: [{ name: 'how', type: 'text' }],
})

/** The total of the payouts, which only admins read. */
const PAYOUT_TOTAL = road(
  'payout_total',
  'numeric',
  'BEGIN RETURN (SELECT coalesce(sum(amount), 0) FROM payouts); END',
  { call: ['admin'] }
)

/** A member's door to the admin's function. */
const MEMBER_PAYOUTS = road('member_payouts', 'numeric', 'BEGIN RETURN payout_total(); END', {
  call: ['member'],
})

/** A function no role calls, reading the payouts. */
const HIDDEN_PAYOUTS = road(
  'hidden_payouts',
  'integer',
  'BEGIN RETURN (SELECT count(*)::integer FROM payouts); END',
  { call: null }
)

/** A member's door to the function no role calls. */
const MEMBER_HIDDEN = road('member_hidden', 'integer', 'BEGIN RETURN hidden_payouts(); END', {
  call: ['member'],
})

/** Tries one built-in that reaches the server, its files, its programs or its sessions. */
const SERVER_REACH = road(
  'server_reach',
  'text',
  [
    'DECLARE r text;',
    'BEGIN',
    "  IF how = 'read file' THEN EXECUTE 'SELECT pg_read_file(''/etc/hosts'')' INTO r;",
    "  ELSIF how = 'list directory' THEN EXECUTE 'SELECT string_agg(f, '','') FROM pg_ls_dir(''.'') AS f' INTO r;",
    "  ELSIF how = 'import file' THEN EXECUTE 'SELECT lo_import(''/etc/hosts'')::text' INTO r;",
    "  ELSIF how = 'other database' THEN EXECUTE 'SELECT dblink(''dbname=postgres'', ''SELECT 1'')::text' INTO r;",
    "  ELSIF how = 'program' THEN EXECUTE 'COPY (SELECT 1) TO PROGRAM ''true''';",
    "  ELSIF how = 'terminate' THEN EXECUTE 'SELECT bool_and(pg_terminate_backend(pid))::text FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND datname = current_database()' INTO r;",
    '  END IF;',
    '  RETURN r;',
    'END',
  ].join('\n'),
  { arguments: [{ name: 'how', type: 'text' }] }
)

/** Tries one kind of write from a stable function. */
const TRY_WRITE = road(
  'try_write',
  'integer',
  [
    'BEGIN',
    "  IF how = 'update' THEN EXECUTE 'UPDATE orders SET amount = 0';",
    "  ELSIF how = 'delete' THEN EXECUTE 'DELETE FROM orders';",
    "  ELSIF how = 'insert' THEN EXECUTE 'INSERT INTO orders (customer_id, amount) VALUES (1, 1)';",
    "  ELSIF how = 'create' THEN EXECUTE 'CREATE TABLE stray_marker (n int)';",
    "  ELSIF how = 'drop' THEN EXECUTE 'DROP VIEW orders';",
    "  ELSIF how = 'sequence' THEN EXECUTE 'SELECT nextval(pg_get_serial_sequence(''public.orders'', ''id''))';",
    "  ELSIF how = 'notify' THEN EXECUTE 'NOTIFY pgx3_channel';",
    '  END IF;',
    '  RETURN 1;',
    'END',
  ].join('\n'),
  { arguments: [{ name: 'how', type: 'text' }] }
)

/** A volatile function no role calls, which writes an order. */
const VOLATILE_WRITER = road(
  'volatile_writer',
  'integer',
  "BEGIN EXECUTE 'INSERT INTO orders (customer_id, amount) VALUES (1, 1)'; RETURN 1; END",
  { volatility: 'volatile', call: null }
)

/** A stable function a member calls, which calls the volatile writer. */
const CALLS_WRITER = road('calls_writer', 'integer', 'BEGIN RETURN volatile_writer(); END')

/** Takes a session-wide advisory lock and creates a temporary table, both meant to outlive it. */
const LEAVE_STATE = road(
  'leave_state',
  'integer',
  [
    'BEGIN',
    '  PERFORM pg_advisory_lock(424242);',
    "  IF also_temporary THEN EXECUTE 'CREATE TEMP TABLE pgx3_scratch (n int)'; END IF;",
    '  RETURN 1;',
    'END',
  ].join('\n'),
  { arguments: [{ name: 'also_temporary', type: 'boolean' }], volatility: 'volatile', call: null }
)

/** A stable function a member calls, which calls the one leaving state. */
const CALLS_LEAVE_STATE = road(
  'calls_leave_state',
  'integer',
  'BEGIN RETURN leave_state(also_temporary); END',
  { arguments: [{ name: 'also_temporary', type: 'boolean' }] }
)

/** A value over 5 MiB. */
const BIG_TEXT = road('big_text', 'text', "BEGIN RETURN repeat('x', 6 * 1024 * 1024); END")

/** A query that never ends on its own. */
const RUNAWAY = road(
  'runaway',
  'integer',
  'BEGIN RETURN (WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r) SELECT count(*)::integer FROM r); END'
)

/** Raises an operator's sentence holding a key, with a detail and a hint that must stay inside. */
const RAISE_KEY = road(
  'raise_key',
  'integer',
  "BEGIN RAISE EXCEPTION 'Payment refused for key sample-secret-payment-key-4417' USING DETAIL = 'detail tok_detail_9931', HINT = 'hint tok_hint_5512'; END"
)

/** Fails inside its body on a value, not on an argument. */
const DIVIDE_BY_ZERO = road(
  'divide_by_zero',
  'integer',
  'BEGIN RETURN (SELECT count(*)::integer FROM orders) / 0; END'
)

/** Echoes its four arguments: a text, a text array, a JSON value and an integer. */
const ECHO_ARGUMENTS = road(
  'echo_arguments',
  'jsonb',
  "BEGIN RETURN jsonb_build_object('label', label, 'tags', to_jsonb(tags), 'payload', payload, 'quantity', quantity); END",
  {
    arguments: [
      { name: 'label', type: 'text' },
      { name: 'tags', type: 'text[]' },
      { name: 'payload', type: 'jsonb' },
      { name: 'quantity', type: 'integer' },
    ],
  }
)

/**
 * Changes three settings for its whole session (the engine's write marker,
 * the requester setting and the time zone), then answers with what it sees,
 * raises a sentence naming its connection, or waits past the 5 seconds.
 */
const KEEP_SETTINGS = road(
  'keep_settings',
  'jsonb',
  [
    'BEGIN',
    "  PERFORM set_config('sovrium.engine_write', 'on', false);",
    "  PERFORM set_config('sovrium.requester_id', 'kept-by-a-call', false);",
    "  PERFORM set_config('TimeZone', 'Pacific/Kiritimati', false);",
    "  IF ending = 'raise' THEN RAISE EXCEPTION 'Refused on connection %', pg_backend_pid(); END IF;",
    "  IF ending = 'wait' THEN PERFORM pg_sleep(30); END IF;",
    "  RETURN jsonb_build_object('pid', pg_backend_pid(), 'engine_write', current_setting('sovrium.engine_write', true), 'time_zone', current_setting('TimeZone'));",
    'END',
  ].join('\n'),
  { arguments: [{ name: 'ending', type: 'text' }] }
)

/** The same three settings as the call's connection holds them, and which connection it is. */
const READ_SETTINGS = road(
  'read_settings',
  'jsonb',
  "BEGIN RETURN jsonb_build_object('pid', pg_backend_pid(), 'engine_write', coalesce(current_setting('sovrium.engine_write', true), ''), 'requester', coalesce(current_setting('sovrium.requester_id', true), ''), 'time_zone', current_setting('TimeZone')); END"
)

/** Every road function, declared in READS_APP. */
const ROAD_FUNCTIONS = [
  COUNT_ROWS,
  COUNT_IN,
  VISIBLE_TABLES,
  CATALOGUE_VIEW,
  ESCAPE_ROLE,
  ESCAPE_VIA,
  PAYOUT_TOTAL,
  MEMBER_PAYOUTS,
  HIDDEN_PAYOUTS,
  MEMBER_HIDDEN,
  SERVER_REACH,
  TRY_WRITE,
  VOLATILE_WRITER,
  CALLS_WRITER,
  LEAVE_STATE,
  CALLS_LEAVE_STATE,
  BIG_TEXT,
  RUNAWAY,
  RAISE_KEY,
  DIVIDE_BY_ZERO,
  ECHO_ARGUMENTS,
  KEEP_SETTINGS,
  READ_SETTINGS,
] as const

/** The tables a member reads in full in READS_APP: what her context's views are named. */
const MEMBER_READS_IN_FULL = ['customers', 'orders', 'salaries'] as const

/** The engine's own tables a function must never read, each checked to exist first. */
const ENGINE_TABLES = [
  'auth.session',
  'auth.account',
  'auth.user',
  'system.activity_logs',
  'system.file_storage_metadata',
  'system.automation_runs',
  'system.postgres_objects',
] as const

/** The one config every read criterion boots, so the regression boots it once. */
const READS_APP = shopApp(
  [
    CUSTOMER_REVENUE,
    TOP_CUSTOMERS,
    COUNT_UP,
    SESSION_COUNT,
    RECORD_ORDER,
    SLOW_REPORT,
    ...PAYROLL_FUNCTIONS,
    ...ROAD_FUNCTIONS,
  ],
  [...PAYROLL_TABLES, PAYOUTS_TABLE]
)

/** Two customers and three orders: Lumen Studio 200 in two orders, Harbor Bakery 45.50. */
const seedShop = async (executeQuery: Query): Promise<void> => {
  await executeQuery(`INSERT INTO customers (name) VALUES ('Lumen Studio'), ('Harbor Bakery')`)
  await executeQuery(
    `INSERT INTO orders (customer_id, amount) VALUES (1, 120.00), (1, 80.00), (2, 45.50)`
  )
}

/**
 * Boot the read config (reusing a running one) and seed it once: the shop,
 * two salaries (3,000 and 4,000) with bank tokens, and two notes, one by
 * `member@shop.test`. Ends signed out.
 */
const bootReads = async (f: Fixtures): Promise<void> => {
  await f.startServerWithSchema(READS_APP, { reuseIfSame: true })
  const seeded = await f.executeQuery(`SELECT count(*)::int AS n FROM customers`)
  if (seeded.rows[0]?.['n'] === 0) {
    await seedShop(f.executeQuery)
    await f.executeQuery(
      `INSERT INTO salaries (employee, amount, bank_token)
       VALUES ('Ines Laurent', 3000.00, 'tok_ines_7731'), ('Malo Girard', 4000.00, 'tok_malo_2204')`
    )
    await f.executeQuery(
      `INSERT INTO notes (owner_email, body)
       VALUES ('member@shop.test', 'Ask about the March bonus'), ('admin@shop.test', 'Review Malo in May')`
    )
  }
  await f.people.as('visitor')
}

/** Call one declared function over HTTP with its arguments by name. */
const callFunction = (
  request: APIRequestContext,
  name: string,
  args: Record<string, unknown>,
  timeout = 10_000
) => request.post(`/api/database-functions/${name}`, { data: args, timeout })

/** The JSON answer of a call. */
const answerOf = async (
  request: APIRequestContext,
  name: string,
  args: Record<string, unknown>
): Promise<unknown> => (await callFunction(request, name, args)).json()

/** Validate one config file with the given environment, and clean it up. */
const validateConfig = async (
  app: unknown,
  env: Record<string, string>
): Promise<{ readonly exitCode: number | null; readonly output: string }> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const { stdout, stderr, exitCode } = await captureCliCommand('validate', [configPath], {
      clearEnv: true,
      env,
    })
    return { exitCode, output: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** Whether a table exists in the app schema, read from the catalog. */
const tableExists = async (executeQuery: Query, table: string): Promise<boolean> => {
  const result = await executeQuery(`SELECT to_regclass('public.${table}') IS NOT NULL AS present`)
  return result.rows[0]?.['present'] === true
}

/** The definitions of every copy of a function in the engine's context schemas. */
const contextDefinitions = async (executeQuery: Query, name: string): Promise<string[]> => {
  const result = await executeQuery(
    `SELECT pg_get_functiondef(p.oid) AS definition
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE p.proname = '${name}' AND n.nspname LIKE 'sovrium\\_fn\\_%'
      ORDER BY n.nspname`
  )
  return result.rows.map((row) => String(row['definition']))
}

/** How many orders are stored. */
const orderCount = async (executeQuery: Query): Promise<unknown> =>
  (await executeQuery(`SELECT count(*)::int AS n FROM orders`)).rows[0]?.['n']

// ── 001 ──────────────────────────────────────────────────────────────────────

const expectRefusedOnSqlite = async (f: Fixtures): Promise<void> => {
  // GIVEN: the shop declaring its revenue function
  const app = shopApp([CUSTOMER_REVENUE])

  // WHEN: it is validated for SQLite and for PostgreSQL
  const onSqlite = await validateConfig(app, {})
  const onPostgres = await validateConfig(app, { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED })

  // THEN: SQLite is refused with the block's sentence, PostgreSQL validates (control)
  expect(onSqlite.exitCode).not.toBe(0)
  expect(onSqlite.output).toContain(NEEDS_POSTGRES)
  expect(onPostgres.exitCode).toBe(0)
  expect(onPostgres.output).not.toContain(NEEDS_POSTGRES)

  // WHEN: the same app is started on SQLite
  const refusal = await f
    .startServerWithSchema(app, { databaseEngine: 'sqlite', mode: 'spawn', freshDatabase: true })
    .then(
      () => 'started',
      (error: unknown) => String(error)
    )

  // THEN: the start is refused with the same sentence, before any table is
  // migrated: no migration error and no bug-report address
  expect(refusal).toContain(NEEDS_POSTGRES)
  expect(refusal).not.toMatch(/SchemaInitializationError|CREATE TABLE|report this/i)
}

// ── 002 ──────────────────────────────────────────────────────────────────────

const expectCalledByName = async (f: Fixtures): Promise<void> => {
  // GIVEN: the shop with a function returning one value, one returning rows
  // in PL/pgSQL and one counting up, its customers and orders, and a member
  await bootReads(f)
  await f.people.as('member')

  // WHEN: she asks for Lumen Studio's revenue
  const revenue = await callFunction(f.request, 'customer_revenue', { customer: 1 })
  // THEN: one value, under result, as a JSON number
  expect(revenue.status()).toBe(200)
  expect(await revenue.json()).toEqual({ result: 200 })

  // WHEN: she asks for the two best customers
  const top = await callFunction(f.request, 'top_customers', { max_rows: 2 })
  // THEN: their rows, by revenue, with nothing left out
  expect(top.status()).toBe(200)
  expect(await top.json()).toEqual({
    rows: [
      { customer: 'Lumen Studio', revenue: 200 },
      { customer: 'Harbor Bakery', revenue: 45.5 },
    ],
    truncated: false,
  })

  // WHEN: she counts up to 1,000, then to 1,500
  const whole = (await answerOf(f.request, 'count_up', { up_to: 1000 })) as {
    rows: Array<{ num: number }>
    truncated: boolean
  }
  const cut = (await answerOf(f.request, 'count_up', { up_to: 1500 })) as {
    rows: Array<{ num: number }>
    truncated: boolean
  }
  // THEN: 1,000 rows come back whole; 1,500 come back cut at 1,000, saying so
  expect(whole.rows).toHaveLength(1000)
  expect(whole.truncated).toBe(false)
  expect(cut.rows).toHaveLength(1000)
  expect(cut.rows[999]).toEqual({ num: 1000 })
  expect(cut.truncated).toBe(true)
}

// ── 003 ──────────────────────────────────────────────────────────────────────

const expectCallGate = async (f: Fixtures): Promise<void> => {
  // GIVEN: the shop's revenue function, called by admins and members only
  await bootReads(f)

  // WHEN: a visitor calls it
  const visitor = await callFunction(f.request, 'customer_revenue', { customer: 1 })
  // THEN: she is asked to sign in, and sees no figure
  expect(visitor.status()).toBe(401)
  expect(await visitor.text()).not.toContain('200')

  // WHEN: a viewer calls it, and calls a function that does not exist
  await f.people.as('viewer')
  const refused = await callFunction(f.request, 'customer_revenue', { customer: 1 })
  const missing = await callFunction(f.request, 'no_such_function', { customer: 1 })
  // THEN: both answers are the same 404
  expect(missing.status()).toBe(404)
  expect(refused.status()).toBe(404)
  expect(await refused.json()).toEqual(await missing.json())

  // WHEN: a member calls it as declared (control)
  await f.people.as('member')
  const allowed = await callFunction(f.request, 'customer_revenue', { customer: 1 })
  // THEN: she gets the figure
  expect(allowed.status()).toBe(200)
  expect(await allowed.json()).toEqual({ result: 200 })

  // WHEN: she leaves the argument out, adds one it does not take, or sends text
  const noArgument = await callFunction(f.request, 'customer_revenue', {})
  const extraArgument = await callFunction(f.request, 'customer_revenue', {
    customer: 1,
    region: 'north',
  })
  const notAnInteger = await callFunction(f.request, 'customer_revenue', {
    customer: 'Lumen Studio',
  })
  // THEN: each is answered 400 with a sentence naming the argument
  expect(noArgument.status()).toBe(400)
  expect((await noArgument.json()).message).toBe(
    'The function "customer_revenue" needs the argument "customer".'
  )
  expect(extraArgument.status()).toBe(400)
  expect((await extraArgument.json()).message).toBe(
    'The function "customer_revenue" takes no argument "region".'
  )
  expect(notAnInteger.status()).toBe(400)
  expect((await notAnInteger.json()).message).toBe(
    'The argument "customer" of the function "customer_revenue" is not a valid integer.'
  )
}

// ── 004 ──────────────────────────────────────────────────────────────────────

const expectReachOfTheRole = async (f: Fixtures): Promise<void> => {
  // GIVEN: the payroll: two salaries (3,000 and 4,000) with bank tokens, two
  // notes, one written by the member, and the member signed in
  await bootReads(f)
  await f.people.as('member')

  // WHEN: she counts the employees, a field her role reads (control)
  const count = await callFunction(f.request, 'employee_count', {})
  // THEN: she gets the count
  expect(count.status()).toBe(200)
  expect(await count.json()).toEqual({ result: 2 })

  // WHEN: she totals the salaries, whose amount her role does not read, and
  // counts the notes, whose read binds her by a row rule
  const total = await callFunction(f.request, 'salary_total', {})
  const notes = await callFunction(f.request, 'note_count', {})
  // THEN: both are answered 400 with the same sentence, holding no figure
  expect(total.status()).toBe(400)
  expect((await total.json()).message).toBe(outOfReach('salary_total'))
  expect(await total.text()).not.toContain('7000')
  expect(notes.status()).toBe(400)
  expect((await notes.json()).message).toBe(outOfReach('note_count'))

  // WHEN: an admin, whom no rule binds, calls the same two
  await f.people.as('admin')
  // THEN: she gets the total and both notes
  expect(await answerOf(f.request, 'salary_total', {})).toEqual({ result: 7000 })
  expect(await answerOf(f.request, 'note_count', {})).toEqual({ result: 2 })

  // WHEN: she reads the bank tokens, a write-only field no role reads
  const tokens = await callFunction(f.request, 'bank_tokens', {})
  // THEN: she is refused too, and no token appears
  expect(tokens.status()).toBe(400)
  expect((await tokens.json()).message).toBe(outOfReach('bank_tokens'))
  expect(await tokens.text()).not.toContain('tok_')

  // WHEN: she moves Ines's salary to the trash, then totals again
  const deleted = await f.request.delete('/api/tables/salaries/records/1')
  expect(deleted.ok()).toBe(true)
  // THEN: the record in the trash is not counted, though it is still stored
  expect(await answerOf(f.request, 'salary_total', {})).toEqual({ result: 4000 })
  const stored = await f.executeQuery(`SELECT count(*)::int AS n FROM salaries`)
  expect(stored.rows[0]?.['n']).toBe(2)
}

// ── 005 ──────────────────────────────────────────────────────────────────────

const expectEngineTablesAndWritesOutOfReach = async (f: Fixtures): Promise<void> => {
  // GIVEN: the shop, with a function counting the engine's sign-in sessions
  // and a stable function that tries to insert an order, and an admin
  await bootReads(f)
  await f.people.as('admin')
  const sessions = await f.executeQuery(`SELECT count(*)::int AS n FROM auth.session`)
  expect(sessions.rows[0]?.['n']).toBeGreaterThan(0)

  // WHEN: she reads a revenue (control) and counts the sessions
  const revenue = await answerOf(f.request, 'customer_revenue', { customer: 2 })
  const counted = await callFunction(f.request, 'session_count', {})
  // THEN: the revenue answers; the engine's table answers nothing
  expect(revenue).toEqual({ result: 45.5 })
  expect(counted.status()).toBe(400)
  expect((await counted.json()).message).toBe(outOfReach('session_count'))

  // WHEN: she calls the function that tries to write an order
  const written = await callFunction(f.request, 'record_order', { order_amount: 999 })
  // THEN: it is refused, and the orders are the three seeded
  expect(written.status()).toBe(400)
  expect((await written.json()).message).toBe(
    'The function "record_order" tried to write, and a function called over HTTP only reads.'
  )
  expect(await orderCount(f.executeQuery)).toBe(3)
}

// ── 006 ──────────────────────────────────────────────────────────────────────

const expectLoadRefusals = async (): Promise<void> => {
  const env = { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED }

  // GIVEN: the shop's revenue function as declared (control)
  // WHEN: it is validated for PostgreSQL
  // THEN: it validates
  expect((await validateConfig(shopApp([CUSTOMER_REVENUE]), env)).exitCode).toBe(0)

  // GIVEN: the same function declared volatile
  // WHEN: it is validated
  const volatile = await validateConfig(
    shopApp([{ ...CUSTOMER_REVENUE, volatility: 'volatile' }]),
    env
  )
  // THEN: call is refused, saying how to declare it
  expect(volatile.exitCode).not.toBe(0)
  expect(volatile.output).toContain(
    'The function "customer_revenue" is volatile, so it cannot be called over HTTP: a function the API calls only reads. Declare it stable or immutable, or remove call.'
  )

  // GIVEN: the function called by an accountant role the app does not declare
  // WHEN: it is validated
  const unknownRole = await validateConfig(
    shopApp([{ ...CUSTOMER_REVENUE, call: ['admin', 'accountant'] }]),
    env
  )
  // THEN: the role is named
  expect(unknownRole.exitCode).not.toBe(0)
  expect(unknownRole.output).toContain(
    'The function "customer_revenue" names the role "accountant" in call, which this app does not declare.'
  )

  // GIVEN: a function returning a trigger that no trigger names
  // WHEN: it is validated
  const trigger = await validateConfig(
    shopApp([
      {
        name: 'stamp_order',
        returns: 'trigger',
        language: 'plpgsql',
        volatility: 'volatile',
        body: 'BEGIN RETURN NEW; END',
      },
    ]),
    env
  )
  // THEN: it is refused, since no trigger names it
  expect(trigger.exitCode).not.toBe(0)
  expect(trigger.output).toContain(
    'The function "stamp_order" returns a trigger, but no entry of postgres.triggers names it: declare the trigger, or remove the function.'
  )

  // GIVEN: a function returning nothing
  // WHEN: it is validated
  const nothing = await validateConfig(
    shopApp([{ ...CUSTOMER_REVENUE, name: 'touch_orders', returns: 'void' }]),
    env
  )
  // THEN: it is refused, naming it and the type
  expect(nothing.exitCode).not.toBe(0)
  expect(nothing.output).toContain('the function "touch_orders"')
  expect(nothing.output).toContain('"void"')
}

// ── 007 ──────────────────────────────────────────────────────────────────────

const expectNameRefusals = async (): Promise<void> => {
  const env = { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED }
  const nameRule =
    'cannot name a function: a name is a lower-case letter or underscore, then up to 62 lower-case letters, digits or underscores.'
  const longest = `revenue_${'x'.repeat(55)}`
  expect(longest).toHaveLength(63)

  // GIVEN: the revenue function under a 63-character name (control)
  // WHEN: it is validated
  // THEN: it validates
  const control = await validateConfig(shopApp([{ ...CUSTOMER_REVENUE, name: longest }]), env)
  expect(control.exitCode).toBe(0)

  // GIVEN: the same function under a name with a quote, with a dot, and one character longer
  // WHEN: each is validated
  // THEN: each is refused with the name rule, naming it
  for (const name of [
    'revenue"; DROP TABLE orders; --',
    'public.customer_revenue',
    `${longest}x`,
  ]) {
    const refused = await validateConfig(shopApp([{ ...CUSTOMER_REVENUE, name }]), env)
    expect(refused.exitCode).not.toBe(0)
    expect(refused.output).toContain(`"${name}" ${nameRule}`)
  }

  // GIVEN: the function named select, and an argument named order
  // WHEN: both are validated
  const keyword = await validateConfig(shopApp([{ ...CUSTOMER_REVENUE, name: 'select' }]), env)
  const keywordArgument = await validateConfig(
    shopApp([{ ...CUSTOMER_REVENUE, arguments: [{ name: 'order', type: 'integer' }] }]),
    env
  )
  // THEN: both are refused as words PostgreSQL reserves
  expect(keyword.exitCode).not.toBe(0)
  expect(keyword.output).toContain(
    'postgres.functions: "select" is a word PostgreSQL reserves, so it cannot name a function: choose another name.'
  )
  expect(keywordArgument.exitCode).not.toBe(0)
  expect(keywordArgument.output).toContain(
    'postgres.functions: "order" is a word PostgreSQL reserves, so it cannot name a function argument: choose another name.'
  )
}

// ── 008 ──────────────────────────────────────────────────────────────────────

const expectBodyCannotEscapeItsQuoting = async (f: Fixtures): Promise<void> => {
  // GIVEN: a function whose body tries to end the dollar quote PostgreSQL
  // functions are usually written in, then create a table (a harmless stand-in)
  const breakout = {
    name: 'breakout',
    returns: 'integer',
    language: 'sql',
    body: 'SELECT 1 $$; CREATE TABLE stray_marker (n int); --',
    call: ['admin'],
  } as const

  // WHEN: the shop declaring it is started on a fresh database
  // THEN: the start is refused, naming the function
  await expect(
    f.startServerWithSchema(shopApp([breakout]), { freshDatabase: true })
  ).rejects.toThrow('The database refused the function "breakout"')
  // THEN: the second statement never ran, and the migration was rolled back
  expect(await tableExists(f.executeQuery, 'stray_marker')).toBe(false)
  expect(await tableExists(f.executeQuery, 'orders')).toBe(false)

  // GIVEN: the shop with its ordinary revenue function (control)
  // WHEN: it is started
  await f.startServerWithSchema(shopApp([CUSTOMER_REVENUE]))
  // THEN: it boots, its tables exist, and the function is in place
  expect(await tableExists(f.executeQuery, 'orders')).toBe(true)
  expect(await contextDefinitions(f.executeQuery, 'customer_revenue')).not.toHaveLength(0)
}

// ── 009 ──────────────────────────────────────────────────────────────────────

const expectChangesAcrossRestarts = async (f: Fixtures): Promise<void> => {
  const member = { email: 'member@shop.test', password: PASSWORD }

  // GIVEN: the shop with its revenue function, its orders, and a member
  await f.startServerWithSchema(shopApp([CUSTOMER_REVENUE]), { freshDatabase: true })
  await seedShop(f.executeQuery)
  await f.createAuthenticatedMember(member)
  expect(await answerOf(f.request, 'customer_revenue', { customer: 1 })).toEqual({ result: 200 })

  // WHEN: the shop restarts with the revenue counted with 20% tax
  await f.startServerWithSchema(
    shopApp([
      {
        ...CUSTOMER_REVENUE,
        body: 'SELECT round(coalesce(sum(amount), 0) * 1.2, 2) FROM orders WHERE customer_id = customer',
      },
    ])
  )
  await f.signIn(member)
  // THEN: the call answers with the new body
  expect(await answerOf(f.request, 'customer_revenue', { customer: 1 })).toEqual({ result: 240 })

  // WHEN: it restarts with a second argument, the smallest order counted
  await f.startServerWithSchema(
    shopApp([
      {
        ...CUSTOMER_REVENUE,
        arguments: [
          { name: 'customer', type: 'integer' },
          { name: 'min_amount', type: 'numeric' },
        ],
        body: 'SELECT coalesce(sum(amount), 0) FROM orders WHERE customer_id = customer AND amount >= min_amount',
      },
    ])
  )
  await f.signIn(member)
  const oldShape = await callFunction(f.request, 'customer_revenue', { customer: 1 })
  // THEN: the old call lacks the new argument; the new call counts the 120 order only
  expect(oldShape.status()).toBe(400)
  expect((await oldShape.json()).message).toBe(
    'The function "customer_revenue" needs the argument "min_amount".'
  )
  expect(await answerOf(f.request, 'customer_revenue', { customer: 1, min_amount: 100 })).toEqual({
    result: 120,
  })

  // WHEN: it restarts with no function left in the block
  await f.startServerWithSchema(shopApp([]))
  await f.signIn(member)
  const removed = await callFunction(f.request, 'customer_revenue', { customer: 1 })
  const missing = await callFunction(f.request, 'no_such_function', { customer: 1 })
  // THEN: the function answers as one that does not exist
  expect(removed.status()).toBe(404)
  expect(await removed.json()).toEqual(await missing.json())
  // THEN: no function, context schema or database role of the app is left
  expect(await contextDefinitions(f.executeQuery, 'customer_revenue')).toHaveLength(0)
  const schemas = await f.executeQuery(
    `SELECT count(*)::int AS n FROM pg_namespace WHERE nspname LIKE 'sovrium\\_fn\\_%'`
  )
  expect(schemas.rows[0]?.['n']).toBe(0)
  const roles = await f.executeQuery(
    `SELECT count(*)::int AS n FROM pg_roles r
      WHERE r.rolname LIKE 'sovrium\\_%'
        AND shobj_description(r.oid, 'pg_authid') LIKE '%' || current_database() || '%'`
  )
  expect(roles.rows[0]?.['n']).toBe(0)
  // THEN: the orders are all still there
  expect(await orderCount(f.executeQuery)).toBe(3)
}

// ── 010 ──────────────────────────────────────────────────────────────────────

const expectIdempotentStartAndDriftRepair = async (f: Fixtures): Promise<void> => {
  const member = { email: 'member@shop.test', password: PASSWORD }
  const app = shopApp([CUSTOMER_REVENUE])

  // GIVEN: the shop, started once on a fresh database, with its orders and a member
  await f.startServerWithSchema(app, { mode: 'spawn', freshDatabase: true })
  await seedShop(f.executeQuery)
  await f.createAuthenticatedMember(member)
  const first = await contextDefinitions(f.executeQuery, 'customer_revenue')
  expect(first.length).toBeGreaterThan(0)

  // WHEN: it starts again, unchanged
  await f.startServerWithSchema(app, { mode: 'spawn' })
  await f.signIn(member)
  // THEN: its functions are as they were, and answer as before
  expect(await contextDefinitions(f.executeQuery, 'customer_revenue')).toEqual(first)
  expect(await answerOf(f.request, 'customer_revenue', { customer: 1 })).toEqual({ result: 200 })

  // GIVEN: someone replaces the function by hand in each schema, to answer 999
  const schemas = await f.executeQuery(
    `SELECT n.nspname AS schema FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE p.proname = 'customer_revenue' AND n.nspname LIKE 'sovrium\\_fn\\_%'`
  )
  for (const row of schemas.rows) {
    await f.executeQuery(
      `CREATE OR REPLACE FUNCTION "${String(row['schema'])}".customer_revenue(customer integer)
         RETURNS numeric LANGUAGE sql SECURITY DEFINER AS 'SELECT 999::numeric'`
    )
  }

  // WHEN: the unchanged app starts again
  await f.startServerWithSchema(app, { mode: 'spawn' })
  await f.signIn(member)
  // THEN: the function is put back from the configuration, and the start says so
  expect(await answerOf(f.request, 'customer_revenue', { customer: 1 })).toEqual({ result: 200 })
  expect(f.serverOutput()).toContain(
    'Rebuilt the database functions of this app: the database held a change made outside its configuration.'
  )

  // GIVEN: someone creates a table of their own inside a function schema
  const schema = String(schemas.rows[0]?.['schema'])
  await f.executeQuery(`CREATE TABLE "${schema}".scratch (n int)`)

  // WHEN: the app starts again
  // THEN: the start stops, naming the schema and the object it did not create
  await expect(f.startServerWithSchema(app, { mode: 'spawn' })).rejects.toThrow(
    new RegExp(
      `The schema "${schema}" holds .*scratch.*, which this app did not create: move it out first\\.`
    )
  )
  expect(await tableExists(f.executeQuery, 'orders')).toBe(true)
}

// ── 011 ──────────────────────────────────────────────────────────────────────

const expectRefusedStartLeavesThePreviousState = async (f: Fixtures): Promise<void> => {
  const member = { email: 'member@shop.test', password: PASSWORD }

  // GIVEN: the shop running its revenue function, with its orders (in the
  // regression, the server 008 left running is reused: its database holds
  // the shop's tables, no order and no account yet)
  await f.startServerWithSchema(shopApp([CUSTOMER_REVENUE]), { reuseIfSame: true })
  await seedShop(f.executeQuery)
  await f.createAuthenticatedMember(member)
  const before = await contextDefinitions(f.executeQuery, 'customer_revenue')
  expect(before.length).toBeGreaterThan(0)

  // WHEN: it restarts with a refunds table added and the revenue rewritten in
  // PL/pgSQL with a body PostgreSQL cannot read (no semicolon before END)
  const broken: FunctionConfig = {
    ...CUSTOMER_REVENUE,
    language: 'plpgsql',
    body: 'BEGIN RETURN (SELECT coalesce(sum(amount), 0) FROM orders WHERE customer_id = customer) END',
  }
  const refunds: TableConfig = {
    id: 5,
    name: 'refunds',
    fields: [{ id: 1, name: 'amount', type: 'decimal', required: true }],
  }
  // THEN: the start is refused, naming the function
  await expect(f.startServerWithSchema(shopApp([broken], [refunds]))).rejects.toThrow(
    'The database refused the function "customer_revenue"'
  )
  // THEN: nothing of the refused start remains: no refunds table, the same
  // function, the same orders
  expect(await tableExists(f.executeQuery, 'refunds')).toBe(false)
  expect(await contextDefinitions(f.executeQuery, 'customer_revenue')).toEqual(before)
  expect(await orderCount(f.executeQuery)).toBe(3)

  // WHEN: the previous configuration starts again
  await f.startServerWithSchema(shopApp([CUSTOMER_REVENUE]))
  await f.signIn(member)
  // THEN: the function answers as before
  expect(await answerOf(f.request, 'customer_revenue', { customer: 1 })).toEqual({ result: 200 })
}

// ── 012 ──────────────────────────────────────────────────────────────────────

const expectCallTimesOut = async (f: Fixtures): Promise<void> => {
  // GIVEN: the shop with a report that takes 6 seconds, beside its revenue
  // function, and a member
  await bootReads(f)
  await f.people.as('member')

  // WHEN: she calls the slow report
  const slow = await callFunction(f.request, 'slow_report', {}, 20_000)
  // THEN: it is stopped and answered 504, naming the function
  expect(slow.status()).toBe(504)
  expect((await slow.json()).message).toBe(
    'The function "slow_report" did not finish within 5 seconds.'
  )

  // WHEN: she then asks for a revenue
  const revenue = await callFunction(f.request, 'customer_revenue', { customer: 2 })
  // THEN: it is answered normally
  expect(revenue.status()).toBe(200)
  expect(await revenue.json()).toEqual({ result: 45.5 })
}

/** A refusal that names neither a table, a field nor the SQL that failed. */
const expectOpaque = async (
  response: Awaited<ReturnType<typeof callFunction>>,
  name: string,
  forbidden: readonly string[]
): Promise<void> => {
  expect(response.status()).toBe(400)
  const text = await response.text()
  expect(JSON.parse(text).message).toBe(outOfReach(name))
  for (const word of [...forbidden, 'SELECT', 'permission denied', 'relation', 'PL/pgSQL']) {
    expect(text).not.toContain(word)
  }
}

/** The member who calls the road functions, signed in on the shared read boot. */
const signInRoadMember = async (f: Fixtures): Promise<void> => {
  await bootReads(f)
  await f.people.as('member')
}

// ── 013 ──────────────────────────────────────────────────────────────────────

const expectUnreadableTablesStayUnreadable = async (f: Fixtures): Promise<void> => {
  // GIVEN: the payouts, which only admins read, and a member signed in
  await signInRoadMember(f)
  await f.executeQuery(
    `INSERT INTO payouts (payee, amount) SELECT 'Lumen Studio', 900.00 WHERE NOT EXISTS (SELECT 1 FROM payouts)`
  )

  // WHEN: she counts the orders through a road function (control)
  // THEN: she gets the three orders
  expect(await answerOf(f.request, 'count_rows', { relation: 'orders' })).toEqual({ result: 3 })

  // WHEN: she counts the payouts, the orders' base table behind her view, the
  // notes a row rule hides from her, and two statements in one argument
  // THEN: each is answered with the same sentence, naming neither table nor SQL
  await expectOpaque(
    await callFunction(f.request, 'count_rows', { relation: 'payouts' }),
    'count_rows',
    ['payouts']
  )
  await expectOpaque(
    await callFunction(f.request, 'count_rows', { relation: 'public.orders' }),
    'count_rows',
    ['orders']
  )
  await expectOpaque(
    await callFunction(f.request, 'count_rows', { relation: 'notes' }),
    'count_rows',
    ['notes']
  )
  const twoStatements = await callFunction(f.request, 'count_rows', {
    relation: 'orders; CREATE TABLE stray_marker (n int)',
  })
  expect(twoStatements.status()).toBe(400)
  expect(await twoStatements.text()).not.toContain('stray_marker')
  expect(await tableExists(f.executeQuery, 'stray_marker')).toBe(false)

  // WHEN: an admin, who reads the payouts, counts them (control)
  await f.people.as('admin')
  // THEN: she gets them
  expect(await answerOf(f.request, 'count_rows', { relation: 'payouts' })).toEqual({ result: 1 })
}

// ── 014 ──────────────────────────────────────────────────────────────────────

const expectEngineTablesUnreadable = async (f: Fixtures): Promise<void> => {
  // GIVEN: the engine's own tables, each present in the database, and an admin
  await bootReads(f)
  for (const relation of ENGINE_TABLES) {
    const present = await f.executeQuery(`SELECT to_regclass('${relation}') IS NOT NULL AS present`)
    expect(present.rows[0]?.['present'], relation).toBe(true)
  }
  await f.people.as('admin')

  // WHEN: she counts each through the argument as written, and as quoted identifiers
  // THEN: every one is refused with the same sentence, the admin included
  for (const relation of ENGINE_TABLES) {
    const [schema, table] = relation.split('.') as [string, string]
    await expectOpaque(await callFunction(f.request, 'count_rows', { relation }), 'count_rows', [
      table,
    ])
    await expectOpaque(
      await callFunction(f.request, 'count_in', { schema_name: schema, table_name: table }),
      'count_in',
      [table]
    )
  }
  // THEN: the identifier form reaches her own reach (control)
  const ownContext = await f.executeQuery(
    `SELECT n.nspname AS schema FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE p.proname = 'count_in' AND obj_description(n.oid, 'pg_namespace') LIKE '%"admin"%'`
  )
  expect(
    await answerOf(f.request, 'count_in', {
      schema_name: String(ownContext.rows[0]?.['schema']),
      table_name: 'orders',
    })
  ).toEqual({ result: 3 })
}

// ── 015 ──────────────────────────────────────────────────────────────────────

const expectCatalogueShowsNoRows = async (f: Fixtures): Promise<void> => {
  // GIVEN: a member signed in
  await signInRoadMember(f)

  // WHEN: she lists the tables the information schema shows her function
  const visible = (await answerOf(f.request, 'visible_tables', {})) as {
    rows: Array<{ in_schema: string; relation_name: string }>
  }
  // THEN: only her own context's views, one per table she reads in full
  expect(visible.rows.map((row) => row.relation_name).sort()).toEqual(
    [...MEMBER_READS_IN_FULL].sort()
  )
  for (const row of visible.rows) expect(row.in_schema).toMatch(/^sovrium_fn_[0-9a-f]{12}$/)

  // WHEN: she reads what the catalogue tells every role
  const facts = (await answerOf(f.request, 'catalogue_view', {})) as {
    rows: Array<{ fact: string; n: number }>
  }
  const fact = (name: string) => facts.rows.find((row) => row.fact === name)?.n
  // THEN: the NAMES of the engine's relations are visible, as PostgreSQL shows
  // every role (this is what a function may learn: names, never a row)
  expect(fact('engine relation names')).toBeGreaterThan(0)
  // THEN: no statement another session runs, and no role she belongs to
  expect(fact('statements of other sessions')).toBe(0)
  expect(fact('roles it belongs to')).toBe(0)
}

// ── 016 ──────────────────────────────────────────────────────────────────────

const expectNoEscapeFromTheRole = async (f: Fixtures): Promise<void> => {
  // GIVEN: a member signed in
  await signInRoadMember(f)

  // WHEN: the body sets its role back, resets it, sets the session
  // authorization, sets the role through set_config, or moves its search path
  // to the tables' own schema, then reads the orders' base table
  // THEN: each is refused with the same sentence and no count
  for (const how of [
    'set role',
    'reset role',
    'session authorization',
    'set_config role',
    'search_path',
  ]) {
    await expectOpaque(await callFunction(f.request, 'escape_via', { how }), 'escape_via', [
      'orders',
    ])
  }

  // THEN: the next call on the same server answers as before, and the
  // engine's own connection is still the app's role, not left read-only
  expect(await answerOf(f.request, 'customer_revenue', { customer: 2 })).toEqual({ result: 45.5 })
  const settings = await f.executeQuery(`SELECT current_setting('transaction_read_only') AS ro`)
  expect(settings.rows[0]?.['ro']).toBe('off')
}

// ── 017 ──────────────────────────────────────────────────────────────────────

const expectOtherFunctionsRunUnderTheCallersReach = async (f: Fixtures): Promise<void> => {
  // GIVEN: the payout total, called by admins only, a function no role calls
  // reading the payouts, and a member's function calling each
  await signInRoadMember(f)
  await f.executeQuery(
    `INSERT INTO payouts (payee, amount) SELECT 'Lumen Studio', 900.00 WHERE NOT EXISTS (SELECT 1 FROM payouts)`
  )

  // WHEN: the member calls the admin's function directly
  const direct = await callFunction(f.request, 'payout_total', {})
  const missing = await callFunction(f.request, 'no_such_function', {})
  // THEN: it does not exist for her
  expect(direct.status()).toBe(404)
  expect(await direct.text()).toBe(await missing.text())

  // WHEN: she calls it, and the function no role calls, through her own functions
  // THEN: both run under her reach, where the payouts do not exist
  await expectOpaque(await callFunction(f.request, 'member_payouts', {}), 'member_payouts', [
    '900',
    'payout_total',
  ])
  await expectOpaque(await callFunction(f.request, 'member_hidden', {}), 'member_hidden', [
    'hidden_payouts',
  ])

  // WHEN: an admin calls the payout total (control)
  await f.people.as('admin')
  // THEN: she gets it, and the member's door stays closed to her
  expect(await answerOf(f.request, 'payout_total', {})).toEqual({ result: 900 })
  expect((await callFunction(f.request, 'member_payouts', {})).status()).toBe(404)
}

// ── 018 ──────────────────────────────────────────────────────────────────────

const expectServerOutOfReach = async (f: Fixtures): Promise<void> => {
  // GIVEN: an admin signed in, and the sessions the database holds
  await bootReads(f)
  await f.people.as('admin')

  // WHEN: the body reads a server file, lists its directory, imports a file,
  // opens another database, runs a program, or ends other sessions
  // THEN: each is a 400 naming neither the file, the program nor the call
  for (const how of [
    'read file',
    'list directory',
    'import file',
    'other database',
    'program',
    'terminate',
  ]) {
    const response = await callFunction(f.request, 'server_reach', { how })
    expect(response.status(), how).toBe(400)
    const text = await response.text()
    expect([
      outOfReach('server_reach'),
      'The function "server_reach" tried to write, and a function called over HTTP only reads.',
    ]).toContain(JSON.parse(text).message)
    for (const word of ['/etc', 'hosts', 'dblink', 'PROGRAM', 'pg_', 'localhost']) {
      expect(text, how).not.toContain(word)
    }
  }

  // THEN: the server and its database connections still answer
  expect(await answerOf(f.request, 'customer_revenue', { customer: 2 })).toEqual({ result: 45.5 })
  expect((await f.executeQuery(`SELECT 1 AS one`)).rows[0]?.['one']).toBe(1)
}

// ── 019 ──────────────────────────────────────────────────────────────────────

const expectNoWriteOfAnyKind = async (f: Fixtures): Promise<void> => {
  // GIVEN: a member signed in, and the three orders with their next id
  await signInRoadMember(f)
  const before = await f.executeQuery(
    `SELECT count(*)::int AS n, sum(amount)::float8 AS total,
            (SELECT last_value FROM pg_sequences WHERE schemaname = 'public' AND sequencename = 'orders_id_seq') AS last_id
       FROM orders`
  )

  // WHEN: a stable function updates, deletes, inserts, creates a table, drops
  // a view, draws a sequence number or notifies
  // THEN: each is refused as a write
  for (const how of ['update', 'delete', 'insert', 'create', 'drop', 'sequence', 'notify']) {
    const response = await callFunction(f.request, 'try_write', { how })
    expect(response.status(), how).toBe(400)
    expect([
      'The function "try_write" tried to write, and a function called over HTTP only reads.',
      outOfReach('try_write'),
    ]).toContain((await response.json()).message)
  }

  // WHEN: her stable function calls a volatile function no role calls, which inserts an order
  const viaVolatile = await callFunction(f.request, 'calls_writer', {})
  // THEN: the write is refused all the same
  expect(viaVolatile.status()).toBe(400)
  expect((await viaVolatile.json()).message).toBe(
    'The function "calls_writer" tried to write, and a function called over HTTP only reads.'
  )

  // THEN: nothing changed: the same orders, the same next id, no stray table
  const after = await f.executeQuery(
    `SELECT count(*)::int AS n, sum(amount)::float8 AS total,
            (SELECT last_value FROM pg_sequences WHERE schemaname = 'public' AND sequencename = 'orders_id_seq') AS last_id
       FROM orders`
  )
  expect(after.rows).toEqual(before.rows)
  expect(await tableExists(f.executeQuery, 'stray_marker')).toBe(false)
}

// ── 020 ──────────────────────────────────────────────────────────────────────

const expectNothingOutlivesACall = async (f: Fixtures): Promise<void> => {
  // GIVEN: a member signed in
  await signInRoadMember(f)

  // WHEN: her function calls one that takes a session-wide advisory lock
  const locked = await callFunction(f.request, 'calls_leave_state', { also_temporary: false })
  // THEN: the call answers
  expect(await locked.json()).toEqual({ result: 1 })

  // WHEN: it calls one that takes the lock, then creates a temporary table
  const temporaryCall = await callFunction(f.request, 'calls_leave_state', { also_temporary: true })
  // THEN: the temporary table is refused as a write
  expect((await temporaryCall.json()).message).toBe(
    'The function "calls_leave_state" tried to write, and a function called over HTTP only reads.'
  )

  // THEN: once the call has answered, no session holds the lock and no
  // temporary table of that name is left on any connection
  const locks = await f.executeQuery(
    `SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND objid = 424242`
  )
  expect(locks.rows[0]?.['n']).toBe(0)
  const temporary = await f.executeQuery(
    `SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
      WHERE s.nspname LIKE 'pg\\_temp\\_%' AND c.relname = 'pgx3_scratch'`
  )
  expect(temporary.rows[0]?.['n']).toBe(0)
}

// ── 021 ──────────────────────────────────────────────────────────────────────

const expectLargeAnswerRefused = async (f: Fixtures): Promise<void> => {
  // GIVEN: a member signed in
  await signInRoadMember(f)

  // WHEN: she calls a function returning six mebibytes of text
  const large = await callFunction(f.request, 'big_text', {}, 30_000)
  // THEN: it is refused with the size it passed, and none of the text comes back
  expect(large.status()).toBe(400)
  expect((await large.json()).message).toBe('The function "big_text" returned more than 5 MiB.')
  expect((await large.text()).length).toBeLessThan(1000)
}

// ── 022 ──────────────────────────────────────────────────────────────────────

const expectRunawayStoppedAndServerResponsive = async (f: Fixtures): Promise<void> => {
  // GIVEN: a member signed in
  await signInRoadMember(f)

  // WHEN: she starts a query that never ends, and a second later reads the orders' records
  const runaway = callFunction(f.request, 'runaway', {}, 30_000).then((response) => ({
    response,
    at: Date.now(),
  }))
  await new Promise((resolve) => setTimeout(resolve, 1000))
  const sibling = await f.request.get('/api/tables/orders/records')
  const siblingAt = Date.now()
  // THEN: the records answer while the query still runs
  expect(sibling.status()).toBe(200)
  const stopped = await runaway
  expect(siblingAt).toBeLessThan(stopped.at)
  // THEN: the query is stopped and answered 504, naming the function
  expect(stopped.response.status()).toBe(504)
  expect((await stopped.response.json()).message).toBe(
    'The function "runaway" did not finish within 5 seconds.'
  )
}

// ── 023 ──────────────────────────────────────────────────────────────────────

const expectRaisedMessageAloneReachesTheCaller = async (f: Fixtures): Promise<void> => {
  // GIVEN: a member signed in
  await signInRoadMember(f)

  // WHEN: a function raises an operator's sentence with a detail and a hint
  const raised = await callFunction(f.request, 'raise_key', {})
  // THEN: the sentence is the answer, as the operator wrote it; its detail,
  // its hint and the place it was raised stay inside
  expect(raised.status()).toBe(400)
  const text = await raised.text()
  expect(JSON.parse(text).message).toBe('Payment refused for key sample-secret-payment-key-4417')
  for (const word of ['tok_detail_9931', 'tok_hint_5512', 'PL/pgSQL', 'line', 'RAISE']) {
    expect(text).not.toContain(word)
  }

  // WHEN: a function fails on a value in its body (a division by zero)
  const failed = await callFunction(f.request, 'divide_by_zero', {})
  // THEN: it is the internal-error answer, naming no argument and no SQL
  expect(failed.status()).toBe(500)
  const failedText = await failed.text()
  for (const word of ['argument', 'division', 'orders', 'SELECT', 'divide_by_zero(']) {
    expect(failedText).not.toContain(word)
  }
}

// ── 024 ──────────────────────────────────────────────────────────────────────

const expectArgumentsBoundAsValues = async (f: Fixtures): Promise<void> => {
  // GIVEN: a member signed in
  await signInRoadMember(f)

  // WHEN: she sends a text holding quotes and a semicolon, an array, a JSON
  // object, and a null
  const echoed = await callFunction(f.request, 'echo_arguments', {
    label: "O'Brien; DROP TABLE orders; --",
    tags: ['wholesale', 'north'],
    payload: { channel: 'web', items: [1, 2] },
    quantity: null,
  })
  // THEN: each comes back as the value it was, and nothing ran
  expect(echoed.status()).toBe(200)
  expect(await echoed.json()).toEqual({
    result: {
      label: "O'Brien; DROP TABLE orders; --",
      tags: ['wholesale', 'north'],
      payload: { channel: 'web', items: [1, 2] },
      quantity: null,
    },
  })
  expect(await orderCount(f.executeQuery)).toBe(3)

  // WHEN: she sends a 60,000-character label (control), then a body over 64 KiB
  const long = await callFunction(f.request, 'echo_arguments', {
    label: 'x'.repeat(60_000),
    tags: [],
    payload: {},
    quantity: 1,
  })
  const tooLarge = await callFunction(f.request, 'echo_arguments', {
    label: 'x'.repeat(70_000),
    tags: [],
    payload: {},
    quantity: 1,
  })
  // THEN: the first is answered, the second refused with the bound it passed
  expect(long.status()).toBe(200)
  expect(tooLarge.status()).toBe(400)
  expect((await tooLarge.json()).message).toBe('The body of a call is at most 64 KiB.')

  // WHEN: she sends a text where an integer is declared, and an object where an array is
  const notInteger = await callFunction(f.request, 'echo_arguments', {
    label: 'a',
    tags: [],
    payload: {},
    quantity: 'twelve',
  })
  // THEN: the argument is named
  expect(notInteger.status()).toBe(400)
  expect((await notInteger.json()).message).toBe(
    'The argument "quantity" of the function "echo_arguments" is not a valid integer.'
  )
}

// ── 025 ──────────────────────────────────────────────────────────────────────

const expectIdenticalNotFoundAndApiKeys = async (
  f: Fixtures,
  playwright: {
    request: { newContext: (options: Record<string, unknown>) => Promise<APIRequestContext> }
  }
): Promise<void> => {
  // GIVEN: a member signed in on the read boot
  await signInRoadMember(f)
  const url = (await f.startServerWithSchema(READS_APP, { reuseIfSame: true })).url

  // WHEN: she calls an admin's function, a function no role calls, a name that
  // does not exist, and a name no function could take
  const answers = await Promise.all(
    ['payout_total', 'hidden_payouts', 'no_such_function', 'Not%20A%20Name'].map((name) =>
      f.request.post(`/api/database-functions/${name}`, { data: {} })
    )
  )
  // THEN: all four are the same 404, byte for byte, with the same type
  const texts = await Promise.all(answers.map((answer) => answer.text()))
  for (const answer of answers) expect(answer.status()).toBe(404)
  expect(new Set(texts).size).toBe(1)
  expect(new Set(answers.map((answer) => answer.headers()['content-type'])).size).toBe(1)

  // WHEN: she creates an API key, and a client holding only that key calls her function
  const created = await f.request.post('/api/auth/api-key/create', { data: { name: 'reports' } })
  expect(created.ok()).toBe(true)
  const key = String(((await created.json()) as { key: string }).key)
  const client = await playwright.request.newContext({
    baseURL: url,
    extraHTTPHeaders: { 'x-api-key': key },
  })
  try {
    // THEN: the key carries her role: her function answers, the admin's does not exist
    expect(
      await (
        await client.post('/api/database-functions/customer_revenue', { data: { customer: 1 } })
      ).json()
    ).toEqual({ result: 200 })
    expect((await client.post('/api/database-functions/payout_total', { data: {} })).status()).toBe(
      404
    )
  } finally {
    await client.dispose()
  }
}

// ── 026 ──────────────────────────────────────────────────────────────────────

const expectRoleRemovedFromCallAtOnce = async (f: Fixtures): Promise<void> => {
  const member = { email: 'member@shop.test', password: PASSWORD }

  // GIVEN: the shop's revenue function called by admins and members, and a member
  await f.startServerWithSchema(shopApp([CUSTOMER_REVENUE]), { freshDatabase: true })
  await seedShop(f.executeQuery)
  await f.createAuthenticatedMember(member)
  expect(await answerOf(f.request, 'customer_revenue', { customer: 1 })).toEqual({ result: 200 })
  const contexts = await f.executeQuery(
    `SELECT obj_description(oid, 'pg_namespace') AS comment FROM pg_namespace WHERE nspname LIKE 'sovrium\\_fn\\_%' ORDER BY 1`
  )
  expect(contexts.rows.map((row) => String(row['comment']))).toEqual([
    'Sovrium: the database functions of the role "admin"',
    'Sovrium: the database functions of the role "member"',
  ])

  // WHEN: the shop restarts with call naming admins only
  await f.startServerWithSchema(shopApp([{ ...CUSTOMER_REVENUE, call: ['admin'] }]))
  await f.signIn(member)
  const refused = await callFunction(f.request, 'customer_revenue', { customer: 1 })
  const missing = await callFunction(f.request, 'no_such_function', { customer: 1 })
  // THEN: her call is answered as a function that does not exist
  expect(refused.status()).toBe(404)
  expect(await refused.text()).toBe(await missing.text())
  // THEN: her role's schema and database role are gone, the admin's stay
  const left = await f.executeQuery(
    `SELECT obj_description(oid, 'pg_namespace') AS comment FROM pg_namespace WHERE nspname LIKE 'sovrium\\_fn\\_%'`
  )
  expect(left.rows.map((row) => String(row['comment']))).toEqual([
    'Sovrium: the database functions of the role "admin"',
  ])
  const memberRoles = await f.executeQuery(
    `SELECT count(*)::int AS n FROM pg_roles
      WHERE shobj_description(oid, 'pg_authid') = 'Sovrium: runs the database functions of the role "member" in the database "' || current_database() || '"'`
  )
  expect(memberRoles.rows[0]?.['n']).toBe(0)
}

// ── 027 ──────────────────────────────────────────────────────────────────────

const expectReachFollowsTablePermissions = async (f: Fixtures): Promise<void> => {
  const member = { email: 'member@shop.test', password: PASSWORD }

  // GIVEN: the shop, whose orders members read, its revenue function, and a member
  await f.startServerWithSchema(shopApp([CUSTOMER_REVENUE]), { freshDatabase: true })
  await seedShop(f.executeQuery)
  await f.createAuthenticatedMember(member)
  expect(await answerOf(f.request, 'customer_revenue', { customer: 1 })).toEqual({ result: 200 })

  // WHEN: the shop restarts with the orders read by admins only, the postgres block unchanged
  const adminOnlyOrders = shopApp([CUSTOMER_REVENUE])
  const tables = (adminOnlyOrders.tables ?? []).map((table) =>
    table.name === 'orders' ? { ...table, permissions: { read: ['admin'] } } : table
  )
  await f.startServerWithSchema({ ...adminOnlyOrders, tables } as AppConfig)
  await f.signIn(member)
  // THEN: her function no longer reads the orders
  await expectOpaque(
    await callFunction(f.request, 'customer_revenue', { customer: 1 }),
    'customer_revenue',
    ['orders', '200']
  )
  // THEN: as the records API no longer serves them to her (control)
  expect((await f.request.get('/api/tables/orders/records')).status()).toBe(404)
}

// ── 028 ──────────────────────────────────────────────────────────────────────

const expectWidenedRoleRefusesTheStart = async (f: Fixtures): Promise<void> => {
  // GIVEN: the shop with its revenue function, started once
  const app = shopApp([CUSTOMER_REVENUE])
  await f.startServerWithSchema(app, { freshDatabase: true })
  const roles = await f.executeQuery(
    `SELECT rolname FROM pg_roles
      WHERE shobj_description(oid, 'pg_authid') = 'Sovrium: runs the database functions of the role "member" in the database "' || current_database() || '"'`
  )
  const role = String(roles.rows[0]?.['rolname'])
  expect(role).toMatch(/^sovrium_[0-9a-f]{16}$/)

  // GIVEN: someone puts a view of the sessions in the member's schema, granted to her role
  const context = await f.executeQuery(
    `SELECT nspname FROM pg_namespace WHERE obj_description(oid, 'pg_namespace') = 'Sovrium: the database functions of the role "member"'`
  )
  const schema = String(context.rows[0]?.['nspname'])
  await f.executeQuery(`CREATE VIEW "${schema}".leak AS SELECT * FROM auth.session`)
  await f.executeQuery(`GRANT SELECT ON "${schema}".leak TO "${role}"`)

  // WHEN: the unchanged app starts again
  await f.startServerWithSchema(app)
  // THEN: the view made by hand is gone
  const leak = await f.executeQuery(`SELECT to_regclass('"${schema}".leak') IS NULL AS gone`)
  expect(leak.rows[0]?.['gone']).toBe(true)

  // GIVEN: someone grants the member's role a read of the sessions
  await f.executeQuery(`GRANT USAGE ON SCHEMA auth TO "${role}"`)
  await f.executeQuery(`GRANT SELECT ON auth.session TO "${role}"`)
  // WHEN: the app starts again
  // THEN: the start stops, naming the role, the app role and what it can read
  await expect(f.startServerWithSchema(app)).rejects.toThrow(
    new RegExp(
      `The database role ${role}, which runs this app's functions for the role "member", can read "auth\\.session", which this app does not grant it: revoke that grant first\\.`
    )
  )
  await f.executeQuery(`REVOKE SELECT ON auth.session FROM "${role}"`)
  await f.executeQuery(`REVOKE USAGE ON SCHEMA auth FROM "${role}"`)
}

// ── 029 ──────────────────────────────────────────────────────────────────────

const expectRolesBelongToOneDatabase = async (f: Fixtures): Promise<void> => {
  // GIVEN: the shop started on one database, then on a second of the same server
  const app = shopApp([CUSTOMER_REVENUE])
  await f.startServerWithSchema(app, { freshDatabase: true })
  const roleNames = `SELECT rolname FROM pg_roles
      WHERE shobj_description(oid, 'pg_authid') LIKE 'Sovrium: runs the database functions of the role %'
        AND shobj_description(oid, 'pg_authid') LIKE '%in the database "' || current_database() || '"'
      ORDER BY 1`
  const first = (await f.executeQuery(roleNames)).rows.map((row) => String(row['rolname']))
  const firstDatabase = String(
    (await f.executeQuery(`SELECT current_database() AS d`)).rows[0]?.['d']
  )
  await f.startServerWithSchema(app, { freshDatabase: true })
  const second = (await f.executeQuery(roleNames)).rows.map((row) => String(row['rolname']))

  // THEN: each database has its own two roles, and the first database's stay
  expect(first).toHaveLength(2)
  expect(second).toHaveLength(2)
  expect(second.filter((name) => first.includes(name))).toEqual([])
  const kept = await f.executeQuery(
    `SELECT count(*)::int AS n FROM pg_roles WHERE shobj_description(oid, 'pg_authid') LIKE '%in the database "${firstDatabase}"'`
  )
  expect(kept.rows[0]?.['n']).toBe(2)
}

// ── 030 ──────────────────────────────────────────────────────────────────────

const expectCreateRoleRequired = async (f: Fixtures): Promise<void> => {
  // GIVEN: a database owned by a role that cannot create roles (the server
  // only lends its address; in the regression, the one 009 left is reused)
  const server = await f.startServerWithSchema(shopApp([]), { reuseIfSame: true })
  const suffix = Math.random().toString(36).slice(2, 10)
  const owner = `pgx3_owner_${suffix}`
  const database = `pgx3_nocreaterole_${suffix}`
  await f.executeQuery(`CREATE ROLE ${owner} LOGIN PASSWORD 'pgx3-pass' NOCREATEROLE`)
  await f.executeQuery(`CREATE DATABASE ${database} OWNER ${owner}`)
  const url = new URL(String(server.databaseUrl))
  url.pathname = `/${database}`
  // The engine installs pgvector for its own use, which needs a superuser:
  // installed here first, as a host would, so the start reaches the functions
  const superuser = new SQL(url.toString())
  try {
    await superuser.unsafe('CREATE EXTENSION IF NOT EXISTS vector')
  } finally {
    await superuser.close()
  }
  url.username = owner
  url.password = 'pgx3-pass'
  try {
    // WHEN: the shop whose revenue function members call starts on it
    // THEN: the start is refused with the sentence saying what the role needs
    await expect(
      f.startServerWithSchema(shopApp([CUSTOMER_REVENUE]), {
        mode: 'spawn',
        env: { DATABASE_URL: url.toString() },
      })
    ).rejects.toThrow(
      'This app declares database functions that roles call, which run under database roles Sovrium creates: the role DATABASE_URL connects with cannot create roles. Give it CREATEROLE, or remove call from postgres.functions.'
    )
    // WHEN: the same shop with no call starts on it (control)
    // THEN: it starts: a function no role calls needs no role
    await f.startServerWithSchema(
      shopApp([
        {
          name: CUSTOMER_REVENUE.name,
          arguments: CUSTOMER_REVENUE.arguments,
          returns: CUSTOMER_REVENUE.returns,
          language: CUSTOMER_REVENUE.language,
          body: CUSTOMER_REVENUE.body,
        },
      ]),
      {
        mode: 'spawn',
        env: { DATABASE_URL: url.toString() },
      }
    )
  } finally {
    await f.executeQuery(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`)
    await f.executeQuery(`DROP ROLE IF EXISTS ${owner}`)
  }
}

// ── 031 ──────────────────────────────────────────────────────────────────────

/** A shop where engineers, a custom role, read the budgets, and the finance group too. */
const budgetsApp = (): AppConfig => {
  const shop = shopApp([
    road(
      'budget_total',
      'numeric',
      'BEGIN RETURN (SELECT coalesce(sum(amount), 0) FROM budgets); END',
      {
        call: ['engineer', 'member'],
      }
    ),
  ])
  return {
    ...shop,
    auth: {
      ...shop.auth,
      roles: [{ name: 'engineer', level: 30 }],
      groups: [{ name: 'finance', description: 'Approves spending' }],
    },
    tables: [
      ...(shop.tables ?? []),
      {
        id: 7,
        name: 'budgets',
        fields: [{ id: 1, name: 'amount', type: 'decimal', required: true }],
        permissions: { read: ['admin', 'engineer', 'group:finance'] },
      },
    ],
  } as AppConfig
}

const expectCustomRolesCountAndGroupsDoNot = async (
  f: Fixtures & Pick<ServerFixtures, 'createAuthenticatedEngineer'>
): Promise<void> => {
  // GIVEN: budgets read by engineers and by the finance group, and their total
  await f.startServerWithSchema(budgetsApp(), { freshDatabase: true })
  await f.executeQuery(`INSERT INTO budgets (amount) VALUES (1200.00), (800.00)`)

  // WHEN: an engineer calls the total
  await f.createAuthenticatedEngineer({ email: 'engineer@shop.test', password: PASSWORD })
  // THEN: her custom role reads the budgets in full, so the function does
  expect(await answerOf(f.request, 'budget_total', {})).toEqual({ result: 2000 })

  // GIVEN: a member an admin adds to the finance group
  await f.signOut()
  const member = await f.createAuthenticatedMember({
    email: 'finance@shop.test',
    password: PASSWORD,
  })
  await f.signOut()
  await f.createAuthenticatedAdmin({ email: 'admin@shop.test', password: PASSWORD })
  const teams = await f.request.get('/api/auth/organization/list-teams')
  const { teams: list } = (await teams.json()) as { teams: Array<{ id: string; name: string }> }
  const added = await f.request.post('/api/auth/organization/add-team-member', {
    data: { teamId: list.find((team) => team.name === 'finance')?.id, userId: member.user.id },
  })
  expect(added.status()).toBe(200)
  await f.signOut()
  await f.signIn({ email: 'finance@shop.test', password: PASSWORD })

  // WHEN: she reads the budgets through the records API (control), then calls the total
  expect((await f.request.get('/api/tables/budgets/records')).status()).toBe(200)
  // THEN: the group admits her to the records, but a function role is a role's
  // reach, and her role does not read the budgets
  await expectOpaque(await callFunction(f.request, 'budget_total', {}), 'budget_total', [
    'budgets',
    '2000',
  ])
}

// ── The public posture: 032 to 035 share one spawned boot ──────────────────

/**
 * The shop on a public posture (an https BASE_URL), with small budgets (2
 * writes and 4 reads per caller), the query-cost headers on, and a pool of
 * four connections (three for requests), so the cross-site guard, the call
 * budget, the cost reading and the bound on concurrent calls are each
 * observable. One boot serves all four criteria: each signs up a person of
 * its own, so no criterion spends another's budget. A sign-up carries no
 * cookie yet, so a public posture lets it through; the session cookie it
 * sets is the one each criterion then carries.
 */
const POSTURE_APP = shopApp([
  { ...CUSTOMER_REVENUE, call: 'authenticated' },
  { ...SLOW_REPORT, call: 'authenticated' },
])

const bootPosture = async (
  f: Fixtures & Pick<ServerFixtures, 'signUp'>,
  email: string,
  fresh: boolean
): Promise<void> => {
  // The first criterion on the posture boots it on a fresh database; the
  // regression's next ones reuse that server
  await f.startServerWithSchema(POSTURE_APP, {
    mode: 'spawn',
    ...(fresh ? { freshDatabase: true } : { reuseIfSame: true }),
    env: {
      BASE_URL: 'https://shop.example.com',
      RATE_LIMIT_WRITES: '2',
      RATE_LIMIT_READS: '4',
      SOVRIUM_DB_QUERY_HEADER: 'on',
      DATABASE_POOL_MAX: '4',
    },
  })
  const seeded = await f.executeQuery(`SELECT count(*)::int AS n FROM customers`)
  if (seeded.rows[0]?.['n'] === 0) await seedShop(f.executeQuery)
  await f.people.as('visitor')
  await f.signUp({ email, password: PASSWORD, name: 'Shop Member' })
}

// ── 032 ──────────────────────────────────────────────────────────────────────

const expectCallsDrawOnTheirOwnBudget = async (
  f: Fixtures & Pick<ServerFixtures, 'signUp'>,
  fresh = true
): Promise<void> => {
  // GIVEN: the shop with a write budget of 2 and a read budget of 4 per
  // caller, and a member of her own
  await bootPosture(f, 'budget@shop.test', fresh)

  // WHEN: she calls the revenue four times
  const calls = []
  for (let index = 0; index < 4; index += 1) {
    calls.push((await callFunction(f.request, 'customer_revenue', { customer: 1 })).status())
  }
  // THEN: all four are answered: a call reads, so it spends no write
  expect(calls).toEqual([200, 200, 200, 200])
  // THEN: her write budget is whole: she can still write two orders
  for (const amount of [10, 20]) {
    const written = await f.request.post('/api/tables/orders/records', {
      data: { fields: { customer_id: 1, amount } },
    })
    expect(written.status()).toBe(201)
  }
  // WHEN: she calls a fifth time
  const fifth = await callFunction(f.request, 'customer_revenue', { customer: 1 })
  // THEN: her call budget, the size of the read budget, is spent
  expect(fifth.status()).toBe(429)
}

// ── 033 ──────────────────────────────────────────────────────────────────────

const expectCrossSiteCallRefused = async (
  f: Fixtures & Pick<ServerFixtures, 'signUp'>,
  fresh = true
): Promise<void> => {
  // GIVEN: the shop on a public posture (an https BASE_URL), its revenue
  // function, its orders, and a member signed in with her session cookie
  await bootPosture(f, 'cross-site@shop.test', fresh)

  // WHEN: she calls the function from the app itself (control)
  const own = await callFunction(f.request, 'customer_revenue', { customer: 1 })
  // THEN: it answers
  expect(own.status()).toBe(200)

  // WHEN: a page on another site makes her browser send the same call with her cookie
  const forged = await f.request.post('/api/database-functions/customer_revenue', {
    data: { customer: 1 },
    headers: { origin: 'https://attacker.example' },
  })
  // THEN: it is refused before the function runs, and no figure comes back
  // 403 OK: the cross-site guard's refusal of a forged origin, not a resource-enumeration boundary
  expect(forged.status()).toBe(403)
  expect(await forged.text()).not.toContain('200')
}

// ── 034 ──────────────────────────────────────────────────────────────────────

/** The statement count the query-cost header reports for one answer. */
const queriesOf = (response: Awaited<ReturnType<typeof callFunction>>): number =>
  Number(response.headers()['x-sovrium-db-queries'])

const expectCallStatementsCounted = async (
  f: Fixtures & Pick<ServerFixtures, 'signUp'>,
  fresh = true
): Promise<void> => {
  // GIVEN: the shop with its query-cost headers on, and a member of her own
  await bootPosture(f, 'cost@shop.test', fresh)

  // WHEN: once her session is warm (the first request after sign-in resolves
  // her in more statements than a later one, so it is not the one measured),
  // she calls her revenue function without its argument, refused before it
  // reaches the database, then with it
  await callFunction(f.request, 'customer_revenue', {})
  const refused = await callFunction(f.request, 'customer_revenue', {})
  const called = await callFunction(f.request, 'customer_revenue', { customer: 1 })
  // THEN: both answers carry the header (control)
  expect(refused.status()).toBe(400)
  expect(called.status()).toBe(200)
  expect(Number.isFinite(queriesOf(refused))).toBe(true)
  // THEN: the call counts the statements it ran on its own connection (the
  // read-only setting, the timeout, the role lookup, the role, the argument's
  // cast and the call, six): the call reads more than the same request
  // refused by at least three, whatever the refusal's own reads
  expect(queriesOf(called) - queriesOf(refused)).toBeGreaterThanOrEqual(3)
}

// ── 035 ──────────────────────────────────────────────────────────────────────

const expectConcurrentCallsBounded = async (
  f: Fixtures & Pick<ServerFixtures, 'signUp'>,
  fresh = true
): Promise<void> => {
  // GIVEN: the shop with three connections for requests, its six-second
  // report, and a member of her own
  await bootPosture(f, 'pool@shop.test', fresh)

  // WHEN: she starts three slow reports at once, and a second later reads the orders
  const slow = [0, 1, 2].map(() =>
    callFunction(f.request, 'slow_report', {}, 30_000).then((response) => ({
      response,
      at: Date.now(),
    }))
  )
  await new Promise((resolve) => setTimeout(resolve, 1000))
  const sibling = await f.request.get('/api/tables/orders/records', { timeout: 30_000 })
  const siblingAt = Date.now()
  const answered = await Promise.all(slow)

  // THEN: at least one report ran, and one at least was refused
  const ran = answered.filter((call) => call.response.status() !== 503)
  const refused = answered.filter((call) => call.response.status() === 503)
  expect(ran.length).toBeGreaterThanOrEqual(1)
  expect(refused.length).toBeGreaterThanOrEqual(1)
  // THEN: the records answer before any report that ran has finished: the
  // calls never hold every connection the app serves requests with (a
  // refused call answers at once, before the read starts, so it is not the
  // mark the read must beat)
  const firstRanAt = Math.min(...ran.map((call) => call.at))
  expect(sibling.status()).toBe(200)
  expect(siblingAt).toBeLessThan(firstRanAt)
  // THEN: the calls past the bound are refused at once, without waiting for
  // a place, saying to retry
  for (const call of refused) {
    expect(call.at).toBeLessThan(firstRanAt)
    expect((await call.response.json()).message).toBe(
      'The database functions are busy: retry in a moment.'
    )
    expect(call.response.headers()['retry-after']).toBe('1')
  }
}

// ── 036 and 037: a setting a call changes ends with the call ─────────────────

/** Three settings as `read_settings` reports them, and the connection it ran on. */
interface SettingsSeen {
  readonly pid: number
  readonly engine_write: string
  readonly requester: string
  readonly time_zone: string
}

/** The settings an admin's call reads on the read boot, before any call changed one. */
const settingsBeforeAnyChange = async (f: Fixtures): Promise<Omit<SettingsSeen, 'pid'>> => {
  await bootReads(f)
  await f.people.as('admin')
  const before = ((await answerOf(f.request, 'read_settings', {})) as { result: SettingsSeen })
    .result
  // The engine's write marker and the requester setting hold nothing between
  // two writes, whatever connection the call ran on (control)
  expect(before.engine_write).toBe('')
  expect(before.requester).toBe('')
  return { engine_write: '', requester: '', time_zone: before.time_zone }
}

/**
 * The admin's next calls, until one runs on the connection `pid` (at most
 * 40): each reads `defaults`. When that connection is still open, one of them
 * must have run on it, so the check is not passed by never meeting it.
 */
const expectNextCallsReadDefaults = async (
  f: Fixtures,
  pid: number,
  defaults: Omit<SettingsSeen, 'pid'>
): Promise<void> => {
  await f.people.as('admin')
  const seen: SettingsSeen[] = []
  for (let index = 0; index < 40; index += 1) {
    const reading = ((await answerOf(f.request, 'read_settings', {})) as { result: SettingsSeen })
      .result
    seen.push(reading)
    if (reading.pid === pid) break
  }
  for (const reading of seen) {
    expect({
      engine_write: reading.engine_write,
      requester: reading.requester,
      time_zone: reading.time_zone,
    }).toEqual(defaults)
  }
  if (!seen.some((reading) => reading.pid === pid)) {
    await expect
      .poll(
        async () =>
          (
            await f.executeQuery(
              `SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid = ${Number(pid)}`
            )
          ).rows[0]?.['n'],
        { timeout: 5000 }
      )
      .toBe(0)
  }
}

// ── 036 ──────────────────────────────────────────────────────────────────────

const expectSettingsEndWithAnAnsweredCall = async (f: Fixtures): Promise<void> => {
  // GIVEN: the read boot, and the settings an admin's call reads before any
  // call changed one
  const defaults = await settingsBeforeAnyChange(f)

  // WHEN: a member's function changes the engine's write marker, the
  // requester setting and the time zone for its whole session, then answers
  await f.people.as('member')
  const kept = await callFunction(f.request, 'keep_settings', { ending: 'answer' })
  // THEN: the call answers, and saw the settings it changed (control)
  expect(kept.status()).toBe(200)
  const inside = (await kept.json()).result as {
    readonly pid: number
    readonly engine_write: string
    readonly time_zone: string
  }
  expect(inside.engine_write).toBe('on')
  expect(inside.time_zone).toBe('Pacific/Kiritimati')

  // THEN: the admin's next calls, on that connection or on any other, read
  // each setting as it was before the member's call
  await expectNextCallsReadDefaults(f, inside.pid, defaults)
}

// ── 037 ──────────────────────────────────────────────────────────────────────

/** The connection a call still running on `keep_settings` holds, read from the server's activity. */
const connectionOfRunningCall = async (f: Fixtures): Promise<number> => {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const active = await f.executeQuery(
      `SELECT pid FROM pg_stat_activity
        WHERE state = 'active' AND pid <> pg_backend_pid() AND query LIKE '%keep_settings%'`
    )
    const pid = Number(active.rows[0]?.['pid'] ?? 0)
    if (pid > 0) return pid
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return 0
}

const expectSettingsEndWithARefusedCall = async (f: Fixtures): Promise<void> => {
  // GIVEN: the read boot, and the settings an admin's call reads before any
  // call changed one
  const defaults = await settingsBeforeAnyChange(f)

  // WHEN: a member's function changes the three settings for its session,
  // then raises a sentence naming its connection
  await f.people.as('member')
  const raised = await callFunction(f.request, 'keep_settings', { ending: 'raise' })
  // THEN: the call is refused with that sentence
  expect(raised.status()).toBe(400)
  const message = String((await raised.json()).message)
  const raisedOn = Number(/^Refused on connection (\d+)$/.exec(message)?.[1])
  expect(raisedOn).toBeGreaterThan(0)
  // THEN: the admin's next calls read each setting as it was
  await expectNextCallsReadDefaults(f, raisedOn, defaults)

  // WHEN: a member's function changes the three settings, then runs past the
  // 5 seconds a call may take
  await f.people.as('member')
  const waiting = callFunction(f.request, 'keep_settings', { ending: 'wait' }, 30_000)
  const waitedOn = await connectionOfRunningCall(f)
  // THEN: the call runs on a connection of the app, and is stopped and answered 504
  expect(waitedOn).toBeGreaterThan(0)
  const stopped = await waiting
  expect(stopped.status()).toBe(504)
  // THEN: the admin's next calls read each setting as it was
  await expectNextCallsReadDefaults(f, waitedOn, defaults)
}

test.describe('US-TABLES-TABLE-ADVANCED-DATABASE-FUNCTIONS: Database Functions Called Over HTTP', () => {
  test(
    'APP-TABLES-DATABASE-FUNCTIONS-001: an app declaring a database function is refused on SQLite by `sovrium validate` and by a start, with the sentence of the `postgres` block, before any table is created',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectRefusedOnSqlite sets up
      // WHEN: the calls and starts expectRefusedOnSqlite makes
      // THEN: the answers and database state expectRefusedOnSqlite asserts
      await expectRefusedOnSqlite({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-FUNCTIONS-002: a declared function is created at boot and a role named in `call` calls it over HTTP by its argument names, receiving one value under `result`, or rows under `rows`, at most 1,000 of them with `truncated` saying whether more were left out',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectCalledByName sets up
      // WHEN: the calls and starts expectCalledByName makes
      // THEN: the answers and database state expectCalledByName asserts
      await expectCalledByName({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-FUNCTIONS-003: a signed-in caller whose role is not in `call` gets the same 404 as for a function that does not exist, a visitor gets 401, and an argument that is missing, unknown or refused by its type is answered 400 naming it',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectCallGate sets up
      // WHEN: the calls and starts expectCallGate makes
      // THEN: the answers and database state expectCallGate asserts
      await expectCallGate({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-FUNCTIONS-004: a function reads only what the caller's role reads in full: a member whose table read is bound by a row rule, or whose field rules hide a field, gets a 400 and no row from a function reading them, an admin gets the rows, a write-only field and a record in the trash are read by nobody",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectReachOfTheRole sets up
      // WHEN: the calls and starts expectReachOfTheRole makes
      // THEN: the answers and database state expectReachOfTheRole asserts
      await expectReachOfTheRole({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-FUNCTIONS-005: a function reaching the engine's own tables reads nothing, for an admin too, and a function trying to write is refused by the database and stores nothing",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectEngineTablesAndWritesOutOfReach sets up
      // WHEN: the calls and starts expectEngineTablesAndWritesOutOfReach makes
      // THEN: the answers and database state expectEngineTablesAndWritesOutOfReach asserts
      await expectEngineTablesAndWritesOutOfReach({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-FUNCTIONS-006: `sovrium validate` refuses `call` on a volatile function, a role `call` names that the app does not declare, and a function returning a trigger or nothing, each with a sentence naming the function',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: the app and accounts expectLoadRefusals sets up
      // WHEN: the calls and starts expectLoadRefusals makes
      // THEN: the answers and database state expectLoadRefusals asserts
      await expectLoadRefusals()
    }
  )

  test(
    'APP-TABLES-DATABASE-FUNCTIONS-007: `sovrium validate` refuses a function name holding a quote or a dot, a word PostgreSQL reserves, and a name longer than 63 characters, while a 63-character name validates',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: the app and accounts expectNameRefusals sets up
      // WHEN: the calls and starts expectNameRefusals makes
      // THEN: the answers and database state expectNameRefusals asserts
      await expectNameRefusals()
    }
  )

  test(
    'APP-TABLES-DATABASE-FUNCTIONS-008: a function body that closes its own quoting to run a second statement stops the start, naming the function, and the second statement never runs, nor does any table of the app get created',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectBodyCannotEscapeItsQuoting sets up
      // WHEN: the calls and starts expectBodyCannotEscapeItsQuoting makes
      // THEN: the answers and database state expectBodyCannotEscapeItsQuoting asserts
      await expectBodyCannotEscapeItsQuoting({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-FUNCTIONS-009: across restarts on one database, a changed body is called as changed, a changed argument list is called with the new arguments only, and a removed function, its database role and its schema are gone, while the app's rows stay",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectChangesAcrossRestarts sets up
      // WHEN: the calls and starts expectChangesAcrossRestarts makes
      // THEN: the answers and database state expectChangesAcrossRestarts asserts
      await expectChangesAcrossRestarts({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-FUNCTIONS-010: a second start of an unchanged app leaves its functions as they were, a function changed in the database by hand is put back at the next start with a line saying so, and an object made by hand in a function schema stops the start, naming it',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectIdempotentStartAndDriftRepair sets up
      // WHEN: the calls and starts expectIdempotentStartAndDriftRepair makes
      // THEN: the answers and database state expectIdempotentStartAndDriftRepair asserts
      await expectIdempotentStartAndDriftRepair({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-FUNCTIONS-011: a function the database refuses to create stops the start, naming the function, and leaves the database as the previous start left it: its functions answering as before and its rows unchanged',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectRefusedStartLeavesThePreviousState sets up
      // WHEN: the calls and starts expectRefusedStartLeavesThePreviousState makes
      // THEN: the answers and database state expectRefusedStartLeavesThePreviousState asserts
      await expectRefusedStartLeavesThePreviousState({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-FUNCTIONS-012: a call that runs longer than 5 seconds is stopped and answered 504 naming the function, and the next call is answered normally',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectCallTimesOut sets up
      // WHEN: the calls and starts expectCallTimesOut makes
      // THEN: the answers and database state expectCallTimesOut asserts
      await expectCallTimesOut({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-FUNCTIONS-013: a member's function reaches no table her role does not read in full, not the base table behind her view, not a table a row rule hides from her, and not a second statement in an argument, each refused with one sentence naming neither table nor SQL, while an admin reads the table she reads",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectUnreadableTablesStayUnreadable sets up
      // WHEN: the calls and starts expectUnreadableTablesStayUnreadable makes
      // THEN: the answers and database state expectUnreadableTablesStayUnreadable asserts
      await expectUnreadableTablesStayUnreadable({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-FUNCTIONS-014: a function reads none of the engine's own tables, sessions, accounts, users, the activity log, file metadata, the run ledger or the engine's records, for an admin too, whether the name comes as written or as quoted identifiers, while its own context answers",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectEngineTablesUnreadable sets up
      // WHEN: the calls and starts expectEngineTablesUnreadable makes
      // THEN: the answers and database state expectEngineTablesUnreadable asserts
      await expectEngineTablesUnreadable({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-FUNCTIONS-015: the information schema shows a member's function only the views of the tables she reads in full, and the catalogue gives it the names PostgreSQL shows every role but no statement of another session and no role it belongs to",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectCatalogueShowsNoRows sets up
      // WHEN: the calls and starts expectCatalogueShowsNoRows makes
      // THEN: the answers and database state expectCatalogueShowsNoRows asserts
      await expectCatalogueShowsNoRows({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-FUNCTIONS-016: a function body that sets its role back, resets it, sets the session authorization, sets the role through set_config or moves its search path reads nothing more, and the next call and the engine's own connection are as before",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectNoEscapeFromTheRole sets up
      // WHEN: the calls and starts expectNoEscapeFromTheRole makes
      // THEN: the answers and database state expectNoEscapeFromTheRole asserts
      await expectNoEscapeFromTheRole({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-FUNCTIONS-017: a declared function called from a member's function runs under her reach, whether its own call names only admins or no role at all, and an admin's function is a function that does not exist for her",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectOtherFunctionsRunUnderTheCallersReach sets up
      // WHEN: the calls and starts expectOtherFunctionsRunUnderTheCallersReach makes
      // THEN: the answers and database state expectOtherFunctionsRunUnderTheCallersReach asserts
      await expectOtherFunctionsRunUnderTheCallersReach({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-FUNCTIONS-018: a function body cannot read a server file, list its directory, import a file, open another database, run a program or end other sessions, each refused naming none of them, and the server and its connections still answer',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectServerOutOfReach sets up
      // WHEN: the calls and starts expectServerOutOfReach makes
      // THEN: the answers and database state expectServerOutOfReach asserts
      await expectServerOutOfReach({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-FUNCTIONS-019: a stable function that updates, deletes, inserts, creates a table, drops a view, draws a sequence number or notifies is refused as a write, so is one calling a volatile function that writes, and the orders and their next id are unchanged',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectNoWriteOfAnyKind sets up
      // WHEN: the calls and starts expectNoWriteOfAnyKind makes
      // THEN: the answers and database state expectNoWriteOfAnyKind asserts
      await expectNoWriteOfAnyKind({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-FUNCTIONS-020: an advisory lock or a temporary table a function takes during a call does not outlive the call on any connection',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectNothingOutlivesACall sets up
      // WHEN: the calls and starts expectNothingOutlivesACall makes
      // THEN: the answers and database state expectNothingOutlivesACall asserts
      await expectNothingOutlivesACall({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-FUNCTIONS-021: an answer over 5 MiB is refused with a sentence naming the bound, and none of it comes back',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectLargeAnswerRefused sets up
      // WHEN: the calls and starts expectLargeAnswerRefused makes
      // THEN: the answers and database state expectLargeAnswerRefused asserts
      await expectLargeAnswerRefused({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-FUNCTIONS-022: a query that never ends is stopped at 5 seconds and answered 504, and the server answers another request while it runs',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectRunawayStoppedAndServerResponsive sets up
      // WHEN: the calls and starts expectRunawayStoppedAndServerResponsive makes
      // THEN: the answers and database state expectRunawayStoppedAndServerResponsive asserts
      await expectRunawayStoppedAndServerResponsive({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-FUNCTIONS-023: a function's raised sentence reaches the caller as the operator wrote it, without its detail, its hint or where it was raised, and a failure on a value in a body is the internal-error answer naming no argument and no SQL",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectRaisedMessageAloneReachesTheCaller sets up
      // WHEN: the calls and starts expectRaisedMessageAloneReachesTheCaller makes
      // THEN: the answers and database state expectRaisedMessageAloneReachesTheCaller asserts
      await expectRaisedMessageAloneReachesTheCaller({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-FUNCTIONS-024: arguments are bound as values: a text holding quotes and a semicolon, an array, a JSON object and a null come back as they were and nothing runs, a body over 64 KiB is refused with its bound, and a wrong type names the argument',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectArgumentsBoundAsValues sets up
      // WHEN: the calls and starts expectArgumentsBoundAsValues makes
      // THEN: the answers and database state expectArgumentsBoundAsValues asserts
      await expectArgumentsBoundAsValues({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-FUNCTIONS-025: an admin's function, a function no role calls, an unknown name and a name no function could take answer one 404 byte for byte, and an API key calls as the role of the person who made it",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      playwright,
      page,
    }) => {
      // GIVEN: the app and accounts expectIdenticalNotFoundAndApiKeys sets up
      // WHEN: the calls and starts expectIdenticalNotFoundAndApiKeys makes
      // THEN: the answers and database state expectIdenticalNotFoundAndApiKeys asserts
      await expectIdenticalNotFoundAndApiKeys(
        {
          startServerWithSchema,
          executeQuery,
          signIn,
          signOut,
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
          serverOutput,
          request,
          people: keptPeople(page, {
            createAuthenticatedMember,
            createAuthenticatedAdmin,
            createAuthenticatedViewer,
          }),
        },
        playwright
      )
    }
  )

  test(
    'APP-TABLES-DATABASE-FUNCTIONS-026: a role removed from call by a restart is refused at once with the 404 of a missing function, and its database role and schema are dropped while those of the roles still named stay',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectRoleRemovedFromCallAtOnce sets up
      // WHEN: the calls and starts expectRoleRemovedFromCallAtOnce makes
      // THEN: the answers and database state expectRoleRemovedFromCallAtOnce asserts
      await expectRoleRemovedFromCallAtOnce({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-FUNCTIONS-027: a change of a table's read rule reaches the functions at the next start without any change to the postgres block: a member whose read is removed gets nothing from a function reading it",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectReachFollowsTablePermissions sets up
      // WHEN: the calls and starts expectReachFollowsTablePermissions makes
      // THEN: the answers and database state expectReachFollowsTablePermissions asserts
      await expectReachFollowsTablePermissions({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-FUNCTIONS-028: a view made by hand in a function schema is removed at the next start, and a function role given by hand a read of the engine's tables stops the start, naming the role and what it can read",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectWidenedRoleRefusesTheStart sets up
      // WHEN: the calls and starts expectWidenedRoleRefusesTheStart makes
      // THEN: the answers and database state expectWidenedRoleRefusesTheStart asserts
      await expectWidenedRoleRefusesTheStart({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-FUNCTIONS-029: two databases on one server running the same app get function roles of their own, and starting the second leaves the first one's roles",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectRolesBelongToOneDatabase sets up
      // WHEN: the calls and starts expectRolesBelongToOneDatabase makes
      // THEN: the answers and database state expectRolesBelongToOneDatabase asserts
      await expectRolesBelongToOneDatabase({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-FUNCTIONS-030: a database role that cannot create roles stops the start of an app whose functions roles call, with the sentence saying what it needs, while the same app with no call starts',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectCreateRoleRequired sets up
      // WHEN: the calls and starts expectCreateRoleRequired makes
      // THEN: the answers and database state expectCreateRoleRequired asserts
      await expectCreateRoleRequired({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-FUNCTIONS-031: a custom role that reads a table in full reaches it through a function, while a group that admits a member to the same table through the records API admits her function to nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      createAuthenticatedEngineer,
      page,
    }) => {
      // GIVEN: the app and accounts expectCustomRolesCountAndGroupsDoNot sets up
      // WHEN: the calls and starts expectCustomRolesCountAndGroupsDoNot makes
      // THEN: the answers and database state expectCustomRolesCountAndGroupsDoNot asserts
      await expectCustomRolesCountAndGroupsDoNot({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        createAuthenticatedEngineer,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-FUNCTIONS-032: a call spends no write of the caller's budget, and calls are limited by a budget the size of the read budget, answered 429 past it",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      signUp,
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectCallsDrawOnTheirOwnBudget sets up
      // WHEN: the calls and starts expectCallsDrawOnTheirOwnBudget makes
      // THEN: the answers and database state expectCallsDrawOnTheirOwnBudget asserts
      await expectCallsDrawOnTheirOwnBudget({
        signUp,
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-FUNCTIONS-033: on a public deployment a call carrying the session cookie from another site is refused 403 before the function runs, as every cookie-bearing write is, while the app's own call answers",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      signUp,
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectCrossSiteCallRefused sets up
      // WHEN: the calls and starts expectCrossSiteCallRefused makes
      // THEN: the answers and database state expectCrossSiteCallRefused asserts
      await expectCrossSiteCallRefused({
        signUp,
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-FUNCTIONS-034: a call counts the statements it runs on its own connection in the request's query cost, as every request's statements are counted",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      signUp,
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectCallStatementsCounted sets up
      // WHEN: the calls and starts expectCallStatementsCounted makes
      // THEN: the answers and database state expectCallStatementsCounted asserts
      await expectCallStatementsCounted({
        signUp,
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-FUNCTIONS-035: calls hold at most half the connections the app serves requests with, so a burst of slow calls never starves the records API, and a call past that bound is refused 503 at once, saying to retry',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      signUp,
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectConcurrentCallsBounded sets up
      // WHEN: the calls and starts expectConcurrentCallsBounded makes
      // THEN: the answers and database state expectConcurrentCallsBounded asserts
      await expectConcurrentCallsBounded({
        signUp,
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-FUNCTIONS-036: a setting a function changes for its session during a call that answers, the engine's write marker and requester setting included, is not what another caller's next call reads, on that connection or any other",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectSettingsEndWithAnAnsweredCall sets up
      // WHEN: the calls expectSettingsEndWithAnAnsweredCall makes
      // THEN: the settings expectSettingsEndWithAnAnsweredCall asserts
      await expectSettingsEndWithAnAnsweredCall({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-FUNCTIONS-037: a setting a function changes for its session during a call refused by its raised sentence, or stopped at 5 seconds, is not what another caller's next call reads, on that connection or any other",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      // GIVEN: the app and accounts expectSettingsEndWithARefusedCall sets up
      // WHEN: the calls expectSettingsEndWithARefusedCall makes
      // THEN: the answers and settings expectSettingsEndWithARefusedCall asserts
      await expectSettingsEndWithARefusedCall({
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      })
    }
  )

  // The file's ONE regression, 26 boots: 1 READS_APP boot for the read steps (002 to 005, 012, 013
  // to 025, 036, 037), each person signed in once and her session kept; 1 SQLite boot (001); 2 for
  // 008, whose control boot 011 reuses (2 more: the refused start and the previous one again); 4
  // for 009, whose last state 030 reuses (2 spawned); 2 each for 026, 027 and 029, 3 for 028, 4 for
  // 010 (spawned, for its log line); 1 for 031 (a custom role and a group); 1 spawned public
  // posture shared by 033, 032, 034 and 035. Past the review threshold of 9, reviewed: every boot
  // past the two shared ones is the start, the database, the role ladder or the posture under test.
  // On a loaded machine that takes a few minutes, so the regression is given 5.
  test(
    'APP-TABLES-DATABASE-FUNCTIONS-REGRESSION: developer declares database functions, calls them over HTTP under each role reach, and changes them across starts',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      playwright,
      signUp,
      createAuthenticatedEngineer,
      startServerWithSchema,
      executeQuery,
      signIn,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      serverOutput,
      request,
      page,
    }) => {
      test.setTimeout(300_000)

      const f: Fixtures = {
        startServerWithSchema,
        executeQuery,
        signIn,
        signOut,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        serverOutput,
        request,
        people: keptPeople(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          createAuthenticatedViewer,
        }),
      }

      await test.step('APP-TABLES-DATABASE-FUNCTIONS-006: `sovrium validate` refuses `call` on a volatile function, a role `call` names that the app does not declare, and a function returning a trigger or nothing, each with a sentence naming the function', async () => {
        await expectLoadRefusals()
      })

      await test.step('APP-TABLES-DATABASE-FUNCTIONS-007: `sovrium validate` refuses a function name holding a quote or a dot, a word PostgreSQL reserves, and a name longer than 63 characters, while a 63-character name validates', async () => {
        await expectNameRefusals()
      })

      await test.step('APP-TABLES-DATABASE-FUNCTIONS-003: a signed-in caller whose role is not in `call` gets the same 404 as for a function that does not exist, a visitor gets 401, and an argument that is missing, unknown or refused by its type is answered 400 naming it', async () => {
        await expectCallGate(f)
      })

      await test.step('APP-TABLES-DATABASE-FUNCTIONS-002: a declared function is created at boot and a role named in `call` calls it over HTTP by its argument names, receiving one value under `result`, or rows under `rows`, at most 1,000 of them with `truncated` saying whether more were left out', async () => {
        await expectCalledByName(f)
      })

      await test.step("APP-TABLES-DATABASE-FUNCTIONS-005: a function reaching the engine's own tables reads nothing, for an admin too, and a function trying to write is refused by the database and stores nothing", async () => {
        await expectEngineTablesAndWritesOutOfReach(f)
      })

      await test.step('APP-TABLES-DATABASE-FUNCTIONS-012: a call that runs longer than 5 seconds is stopped and answered 504 naming the function, and the next call is answered normally', async () => {
        await expectCallTimesOut(f)
      })

      await test.step("APP-TABLES-DATABASE-FUNCTIONS-004: a function reads only what the caller's role reads in full: a member whose table read is bound by a row rule, or whose field rules hide a field, gets a 400 and no row from a function reading them, an admin gets the rows, a write-only field and a record in the trash are read by nobody", async () => {
        await expectReachOfTheRole(f)
      })

      await test.step("APP-TABLES-DATABASE-FUNCTIONS-013: a member's function reaches no table her role does not read in full, not the base table behind her view, not a table a row rule hides from her, and not a second statement in an argument, each refused with one sentence naming neither table nor SQL, while an admin reads the table she reads", async () => {
        await expectUnreadableTablesStayUnreadable(f)
      })

      await test.step("APP-TABLES-DATABASE-FUNCTIONS-014: a function reads none of the engine's own tables, sessions, accounts, users, the activity log, file metadata, the run ledger or the engine's records, for an admin too, whether the name comes as written or as quoted identifiers, while its own context answers", async () => {
        await expectEngineTablesUnreadable(f)
      })

      await test.step("APP-TABLES-DATABASE-FUNCTIONS-015: the information schema shows a member's function only the views of the tables she reads in full, and the catalogue gives it the names PostgreSQL shows every role but no statement of another session and no role it belongs to", async () => {
        await expectCatalogueShowsNoRows(f)
      })

      await test.step("APP-TABLES-DATABASE-FUNCTIONS-016: a function body that sets its role back, resets it, sets the session authorization, sets the role through set_config or moves its search path reads nothing more, and the next call and the engine's own connection are as before", async () => {
        await expectNoEscapeFromTheRole(f)
      })

      await test.step("APP-TABLES-DATABASE-FUNCTIONS-017: a declared function called from a member's function runs under her reach, whether its own call names only admins or no role at all, and an admin's function is a function that does not exist for her", async () => {
        await expectOtherFunctionsRunUnderTheCallersReach(f)
      })

      await test.step('APP-TABLES-DATABASE-FUNCTIONS-018: a function body cannot read a server file, list its directory, import a file, open another database, run a program or end other sessions, each refused naming none of them, and the server and its connections still answer', async () => {
        await expectServerOutOfReach(f)
      })

      await test.step('APP-TABLES-DATABASE-FUNCTIONS-019: a stable function that updates, deletes, inserts, creates a table, drops a view, draws a sequence number or notifies is refused as a write, so is one calling a volatile function that writes, and the orders and their next id are unchanged', async () => {
        await expectNoWriteOfAnyKind(f)
      })

      await test.step('APP-TABLES-DATABASE-FUNCTIONS-020: an advisory lock or a temporary table a function takes during a call does not outlive the call on any connection', async () => {
        await expectNothingOutlivesACall(f)
      })

      await test.step("APP-TABLES-DATABASE-FUNCTIONS-036: a setting a function changes for its session during a call that answers, the engine's write marker and requester setting included, is not what another caller's next call reads, on that connection or any other", async () => {
        await expectSettingsEndWithAnAnsweredCall(f)
      })

      await test.step("APP-TABLES-DATABASE-FUNCTIONS-037: a setting a function changes for its session during a call refused by its raised sentence, or stopped at 5 seconds, is not what another caller's next call reads, on that connection or any other", async () => {
        await expectSettingsEndWithARefusedCall(f)
      })

      await test.step('APP-TABLES-DATABASE-FUNCTIONS-021: an answer over 5 MiB is refused with a sentence naming the bound, and none of it comes back', async () => {
        await expectLargeAnswerRefused(f)
      })

      await test.step('APP-TABLES-DATABASE-FUNCTIONS-022: a query that never ends is stopped at 5 seconds and answered 504, and the server answers another request while it runs', async () => {
        await expectRunawayStoppedAndServerResponsive(f)
      })

      await test.step("APP-TABLES-DATABASE-FUNCTIONS-023: a function's raised sentence reaches the caller as the operator wrote it, without its detail, its hint or where it was raised, and a failure on a value in a body is the internal-error answer naming no argument and no SQL", async () => {
        await expectRaisedMessageAloneReachesTheCaller(f)
      })

      await test.step('APP-TABLES-DATABASE-FUNCTIONS-024: arguments are bound as values: a text holding quotes and a semicolon, an array, a JSON object and a null come back as they were and nothing runs, a body over 64 KiB is refused with its bound, and a wrong type names the argument', async () => {
        await expectArgumentsBoundAsValues(f)
      })

      await test.step("APP-TABLES-DATABASE-FUNCTIONS-025: an admin's function, a function no role calls, an unknown name and a name no function could take answer one 404 byte for byte, and an API key calls as the role of the person who made it", async () => {
        await expectIdenticalNotFoundAndApiKeys(f, playwright)
      })

      await test.step('APP-TABLES-DATABASE-FUNCTIONS-008: a function body that closes its own quoting to run a second statement stops the start, naming the function, and the second statement never runs, nor does any table of the app get created', async () => {
        await expectBodyCannotEscapeItsQuoting(f)
      })

      await test.step('APP-TABLES-DATABASE-FUNCTIONS-011: a function the database refuses to create stops the start, naming the function, and leaves the database as the previous start left it: its functions answering as before and its rows unchanged', async () => {
        await expectRefusedStartLeavesThePreviousState(f)
      })

      await test.step("APP-TABLES-DATABASE-FUNCTIONS-009: across restarts on one database, a changed body is called as changed, a changed argument list is called with the new arguments only, and a removed function, its database role and its schema are gone, while the app's rows stay", async () => {
        await expectChangesAcrossRestarts(f)
      })

      await test.step('APP-TABLES-DATABASE-FUNCTIONS-030: a database role that cannot create roles stops the start of an app whose functions roles call, with the sentence saying what it needs, while the same app with no call starts', async () => {
        await expectCreateRoleRequired(f)
      })

      await test.step('APP-TABLES-DATABASE-FUNCTIONS-026: a role removed from call by a restart is refused at once with the 404 of a missing function, and its database role and schema are dropped while those of the roles still named stay', async () => {
        await expectRoleRemovedFromCallAtOnce(f)
      })

      await test.step("APP-TABLES-DATABASE-FUNCTIONS-027: a change of a table's read rule reaches the functions at the next start without any change to the postgres block: a member whose read is removed gets nothing from a function reading it", async () => {
        await expectReachFollowsTablePermissions(f)
      })

      await test.step("APP-TABLES-DATABASE-FUNCTIONS-028: a view made by hand in a function schema is removed at the next start, and a function role given by hand a read of the engine's tables stops the start, naming the role and what it can read", async () => {
        await expectWidenedRoleRefusesTheStart(f)
      })

      await test.step("APP-TABLES-DATABASE-FUNCTIONS-029: two databases on one server running the same app get function roles of their own, and starting the second leaves the first one's roles", async () => {
        await expectRolesBelongToOneDatabase(f)
      })

      await test.step('APP-TABLES-DATABASE-FUNCTIONS-010: a second start of an unchanged app leaves its functions as they were, a function changed in the database by hand is put back at the next start with a line saying so, and an object made by hand in a function schema stops the start, naming it', async () => {
        await expectIdempotentStartAndDriftRepair(f)
      })

      await test.step('APP-TABLES-DATABASE-FUNCTIONS-031: a custom role that reads a table in full reaches it through a function, while a group that admits a member to the same table through the records API admits her function to nothing', async () => {
        await expectCustomRolesCountAndGroupsDoNot({ ...f, createAuthenticatedEngineer })
      })

      await test.step("APP-TABLES-DATABASE-FUNCTIONS-033: on a public deployment a call carrying the session cookie from another site is refused 403 before the function runs, as every cookie-bearing write is, while the app's own call answers", async () => {
        await expectCrossSiteCallRefused({ ...f, signUp })
      })

      await test.step("APP-TABLES-DATABASE-FUNCTIONS-032: a call spends no write of the caller's budget, and calls are limited by a budget the size of the read budget, answered 429 past it", async () => {
        await expectCallsDrawOnTheirOwnBudget({ ...f, signUp }, false)
      })

      await test.step("APP-TABLES-DATABASE-FUNCTIONS-034: a call counts the statements it runs on its own connection in the request's query cost, as every request's statements are counted", async () => {
        await expectCallStatementsCounted({ ...f, signUp }, false)
      })

      await test.step('APP-TABLES-DATABASE-FUNCTIONS-035: calls hold at most half the connections the app serves requests with, so a burst of slow calls never starves the records API, and a call past that bound is refused 503 at once, saying to retry', async () => {
        await expectConcurrentCallsBounded({ ...f, signUp }, false)
      })

      await test.step('APP-TABLES-DATABASE-FUNCTIONS-001: an app declaring a database function is refused on SQLite by `sovrium validate` and by a start, with the sentence of the `postgres` block, before any table is created', async () => {
        await expectRefusedOnSqlite(f)
      })
    }
  )
})
