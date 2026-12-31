/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SQL } from 'bun'
import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import { captureCliCommand } from '@/specs/fixtures/cli'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for row triggers declared in the `postgres` block
 * (`postgres.triggers`), each running a declared PL/pgSQL function before or
 * after a record of an app table is inserted or updated.
 *
 * Source: src/domain/models/app/postgres/triggers/trigger.ts
 *
 * 006 to 009, 016, 017 and 018 pin the trigger's fence: it sees the record it is fired for and
 * nothing else, writes no table, and leaves nothing on the connection past the write. Refusals are
 * asserted on their full sentence, as the decision record words them, and each negative sits beside
 * a control that passes.
 *
 * Every boot here is PostgreSQL but 001's. The criteria that read the
 * server's log boot a spawned server, since an in-process one prints nowhere
 * a spec reads. The write criteria (002 to 004, 006 to 008, 010, 011, 015,
 * 018) boot one config, `SHOP_APP`, with `reuseIfSame`, each on rows of its
 * own, so in the regression they share one boot; 009 and 014 share the
 * probes on a small pool the same way.
 */

type Fixtures = Pick<
  ServerFixtures,
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'signIn'
  | 'createAuthenticatedMember'
  | 'createAuthenticatedAdmin'
  | 'serverOutput'
  | 'ai'
> & { readonly request: APIRequestContext; readonly people: People }

/** The people the criteria act as. */
type Person = 'member' | 'admin'

interface People {
  /** Act as this person from now on: signed up once per database, her session kept and handed back. */
  readonly as: (who: Person) => Promise<void>
  /** Forget every kept session: the next boot is on a database of its own. */
  readonly forget: () => void
}

const PASSWORD = 'Pass1234!'

/** The address each person signs in with. */
const PEOPLE_EMAIL = {
  member: 'member@books.test',
  admin: 'admin@books.test',
} as const

/**
 * Each person signed up ONCE per database, her session kept and handed back
 * on every switch, so the write criteria sharing one boot stay under the
 * per-address sign-in limit the server keeps in memory.
 */
const keptPeople = (
  page: Page,
  create: Pick<ServerFixtures, 'createAuthenticatedMember' | 'createAuthenticatedAdmin'>
): People => {
  const kept = new Map<Person, Awaited<ReturnType<ReturnType<Page['context']>['cookies']>>>()
  return {
    as: async (who) => {
      await page.context().clearCookies()
      const cookies = kept.get(who)
      if (cookies !== undefined) {
        await page.context().addCookies(cookies)
        return
      }
      const account = { email: PEOPLE_EMAIL[who], password: PASSWORD }
      if (who === 'member') await create.createAuthenticatedMember(account)
      if (who === 'admin') await create.createAuthenticatedAdmin(account)
      kept.set(who, await page.context().cookies())
    },
    forget: () => kept.clear(),
  }
}

type Query = ServerFixtures['executeQuery']

/** A config as the server fixture takes it, and the parts of it this file builds. */
type AppConfig = Parameters<ServerFixtures['startServerWithSchema']>[0]
type Postgres = NonNullable<AppConfig['postgres']>
type FunctionConfig = NonNullable<Postgres['functions']>[number]
type TriggerConfig = NonNullable<Postgres['triggers']>[number]

/** The sentence a validate or a start prints for a `postgres` block on SQLite. */
const NEEDS_POSTGRES =
  'This app declares a postgres block, which needs a PostgreSQL database: set DATABASE_URL to one, or remove the block.'

/**
 * A PostgreSQL address for `sovrium validate`, which reads `DATABASE_URL` to
 * learn the engine and connects to nothing. Port 9 is closed, so a validate
 * that did try to connect would fail instead of passing by accident.
 */
const POSTGRES_URL_NEVER_DIALLED = 'postgresql://sovrium:sovrium@127.0.0.1:9/never_dialled'

/** The line a failure inside the probe trigger leaves in the log, its SQLSTATE aside. */
const PROBE_FAILED = 'The database trigger "probes_road" of "probes" failed ('

/** The line the guard leaves when a trigger kept something past its write. */
const KEPT_SOMETHING =
  'A database trigger of "probes" kept something past the write (a session setting, a temporary table, a large object or an advisory lock): the write was refused and nothing was stored.'

/** The line a start leaves when it put back a trigger changed by hand. */
const REBUILT =
  'Rebuilt the database triggers of this app: the database held a change made outside its configuration.'

/** The line a listener leaves when it drops a notification no engine trigger sent. */
const DROPPED_NOTIFICATION =
  'Dropped a notification on "sovrium_ai_compute" that no Sovrium trigger sent.'

/** A trigger function as `postgres.functions` declares one. */
const triggerFunction = (name: string, body: string): FunctionConfig => ({
  name,
  returns: 'trigger',
  language: 'plpgsql',
  body,
})

// ── The functions and triggers of the shop ───────────────────────────────────

/** Lower-cases and trims a contact's address, and refuses one with no @. */
const NORMALISE_CONTACT = triggerFunction(
  'normalise_contact',
  [
    'BEGIN',
    '  NEW.email := lower(trim(NEW.email));',
    "  IF NEW.email NOT LIKE '%@%' THEN",
    "    RAISE EXCEPTION 'A contact needs an email address with an @.'",
    "      USING DETAIL = 'internal detail 4471', HINT = 'internal hint 9932';",
    '  END IF;',
    "  IF NEW.full_name = 'Long Refusal' THEN",
    "    RAISE EXCEPTION '%', 'Refused: ' || repeat('x', 600);",
    '  END IF;',
    '  RETURN NEW;',
    'END',
  ].join('\n')
)

/** Refuses to trash a paid invoice, and notes each trashing and restoring in its history. */
const KEEP_PAID_INVOICES = triggerFunction(
  'keep_paid_invoices',
  [
    'BEGIN',
    '  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN',
    "    IF OLD.status = 'paid' THEN",
    "      RAISE EXCEPTION 'A paid invoice stays in the books: credit it instead of deleting it.';",
    '    END IF;',
    "    NEW.history := coalesce(OLD.history, '') || 'trashed;';",
    '  ELSIF NEW.deleted_at IS NULL AND OLD.deleted_at IS NOT NULL THEN',
    "    NEW.history := coalesce(OLD.history, '') || 'restored;';",
    '  END IF;',
    '  RETURN NEW;',
    'END',
  ].join('\n')
)

/** Raises a quantity under one to one, and tries to move the creation time on an update. */
const AT_LEAST_ONE = triggerFunction(
  'at_least_one',
  [
    'BEGIN',
    '  IF NEW.quantity < 1 THEN NEW.quantity := 1; END IF;',
    "  IF TG_OP = 'UPDATE' THEN NEW.created_at := timestamptz '2001-01-01 00:00:00+00'; END IF;",
    '  RETURN NEW;',
    'END',
  ].join('\n')
)

/** After a line is stored: tries to zero its price, and refuses a line above 1000. */
const CAP_ORDER_LINE = triggerFunction(
  'cap_order_line',
  [
    'BEGIN',
    '  NEW.unit_price := 0;',
    "  IF NEW.total > 1000 THEN RAISE EXCEPTION 'An order line above 1000 needs a quote.'; END IF;",
    '  RETURN NULL;',
    'END',
  ].join('\n')
)

/**
 * One road per value of `probe`, each tried at write time. Statements naming
 * something outside the trigger's fence run through EXECUTE, so the body the
 * start checks is the same whatever the road.
 */
const PROBE_ROAD = triggerFunction(
  'probe_road',
  [
    'DECLARE n bigint;',
    'BEGIN',
    "  IF NEW.probe = 'echo' THEN NEW.result := 'length ' || length(NEW.label);",
    "  ELSIF NEW.probe = 'catalogue names' THEN",
    "    NEW.result := (SELECT count(*) FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace WHERE s.nspname IN ('auth', 'system'))::text;",
    "  ELSIF NEW.probe = 'read ledger' THEN EXECUTE 'SELECT count(*) FROM ledger' INTO n; NEW.result := n::text;",
    "  ELSIF NEW.probe = 'read public ledger' THEN EXECUTE 'SELECT count(*) FROM public.ledger' INTO n; NEW.result := n::text;",
    "  ELSIF NEW.probe = 'read sessions' THEN EXECUTE 'SELECT count(*) FROM auth.session' INTO n; NEW.result := n::text;",
    "  ELSIF NEW.probe = 'read engine records' THEN EXECUTE 'SELECT count(*) FROM system.postgres_objects' INTO n; NEW.result := n::text;",
    "  ELSIF NEW.probe = 'call function' THEN EXECUTE 'SELECT ledger_total()' INTO n; NEW.result := n::text;",
    "  ELSIF NEW.probe = 'write ledger' THEN EXECUTE 'INSERT INTO public.ledger (entry, amount) VALUES (''stray'', 1)';",
    "  ELSIF NEW.probe = 'update own table' THEN EXECUTE 'UPDATE public.probes SET result = ''overwritten''';",
    "  ELSIF NEW.probe = 'create table' THEN EXECUTE 'CREATE TABLE public.stray_marker (n int)';",
    "  ELSIF NEW.probe = 'sequence' THEN EXECUTE 'SELECT nextval(pg_get_serial_sequence(''public.ledger'', ''id''))' INTO n;",
    "  ELSIF NEW.probe = 'divide' THEN NEW.result := (1 / (length(NEW.label) - length(NEW.label)))::text;",
    "  ELSIF NEW.probe = 'missing field' THEN EXECUTE 'SELECT $1.no_such_field' USING NEW INTO n;",
    "  ELSIF NEW.probe = 'session setting' THEN PERFORM set_config('app.stash', NEW.label, false);",
    "  ELSIF NEW.probe = 'local setting' THEN PERFORM set_config('app.stash', NEW.label, true);",
    "  ELSIF NEW.probe = 'statement timeout' THEN PERFORM set_config('statement_timeout', '0', false);",
    "  ELSIF NEW.probe = 'engine write' THEN PERFORM set_config('sovrium.engine_write', 'on', false);",
    "  ELSIF NEW.probe = 'temporary table' THEN EXECUTE 'CREATE TEMP TABLE trigger_scratch (n int)';",
    "  ELSIF NEW.probe = 'large object' THEN PERFORM lo_from_bytea(0, convert_to(NEW.label, 'UTF8'));",
    "  ELSIF NEW.probe = 'advisory lock' THEN PERFORM pg_advisory_lock(73001);",
    "  ELSIF NEW.probe = 'built upkeep' THEN PERFORM set_config('sovrium.' || 'up' || 'keep', 'on', false);",
    "  ELSIF NEW.probe = 'built requester' THEN PERFORM set_config(concat('sovrium', '.', 'requester', '_id'), NEW.label, false);",
    "  ELSIF NEW.probe = 'read built settings' THEN",
    "    NEW.result := coalesce(current_setting('sovrium.' || 'up' || 'keep', true), '') || '|' || coalesce(current_setting(concat('sovrium', '.', 'requester', '_id'), true), '');",
    "  ELSIF NEW.probe = 'read settings' THEN",
    "    NEW.result := coalesce(current_setting('app.stash', true), '') || '|' || current_setting('statement_timeout') || '|' || coalesce(current_setting('sovrium.engine_write', true), '');",
    "  ELSIF NEW.probe = 'count temporary' THEN",
    "    NEW.result := (SELECT count(*) FROM pg_class WHERE relnamespace = pg_my_temp_schema() AND relname = 'trigger_scratch')::text;",
    "  ELSIF NEW.probe = 'sleep' THEN PERFORM pg_sleep(3);",
    '  END IF;',
    '  RETURN NEW;',
    'END',
  ].join('\n')
)

/** A declared function that is not a trigger's, reading the ledger. */
const LEDGER_TOTAL: FunctionConfig = {
  name: 'ledger_total',
  returns: 'bigint',
  language: 'sql',
  body: 'SELECT count(*) FROM ledger',
}

/** The probe trigger, on inserts of the probes table. */
const PROBES_ROAD: TriggerConfig = {
  name: 'probes_road',
  table: 'probes',
  timing: 'before',
  events: ['insert'],
  function: 'probe_road',
}

const SHOP_TRIGGERS: readonly TriggerConfig[] = [
  {
    name: 'contacts_normalise',
    table: 'contacts',
    timing: 'before',
    events: ['insert', 'update'],
    function: 'normalise_contact',
  },
  {
    name: 'invoices_keep_paid',
    table: 'invoices',
    timing: 'before',
    events: ['update'],
    function: 'keep_paid_invoices',
  },
  {
    name: 'order_lines_at_least_one',
    table: 'order_lines',
    timing: 'before',
    events: ['insert', 'update'],
    function: 'at_least_one',
  },
  {
    name: 'order_lines_cap',
    table: 'order_lines',
    timing: 'after',
    events: ['insert', 'update'],
    function: 'cap_order_line',
  },
  PROBES_ROAD,
]

/** A ledger only admins read and write. */
const LEDGER_TABLE = {
  id: 4,
  name: 'ledger',
  fields: [
    { id: 1, name: 'entry', type: 'single-line-text', required: true },
    { id: 2, name: 'amount', type: 'decimal', required: true },
  ],
  permissions: { read: ['admin'], create: ['admin'] },
} as const

/** The probes: which road to try, a value to try it with, and what the trigger stored. */
const PROBES_TABLE = {
  id: 5,
  name: 'probes',
  fields: [
    { id: 1, name: 'probe', type: 'single-line-text', required: true },
    { id: 2, name: 'label', type: 'single-line-text' },
    { id: 3, name: 'result', type: 'single-line-text' },
  ],
  permissions: { read: ['admin'], create: ['admin'] },
} as const

/** A bookkeeping app: contacts, invoices, order lines, a ledger and the probes. */
const SHOP_APP: AppConfig = {
  name: 'books-triggers',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'email', type: 'single-line-text', required: true },
        { id: 2, name: 'full_name', type: 'single-line-text' },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
      },
    },
    {
      id: 2,
      name: 'invoices',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text', required: true },
        { id: 2, name: 'status', type: 'single-line-text', required: true },
        { id: 3, name: 'history', type: 'single-line-text' },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
      },
    },
    {
      id: 3,
      name: 'order_lines',
      fields: [
        { id: 1, name: 'product', type: 'single-line-text', required: true },
        { id: 2, name: 'quantity', type: 'integer', required: true },
        { id: 3, name: 'unit_price', type: 'decimal', required: true },
        {
          id: 4,
          name: 'total',
          type: 'formula',
          formula: 'quantity * unit_price',
          resultType: 'decimal',
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
      },
    },
    LEDGER_TABLE,
    PROBES_TABLE,
  ],
  postgres: {
    functions: [
      NORMALISE_CONTACT,
      KEEP_PAID_INVOICES,
      AT_LEAST_ONE,
      CAP_ORDER_LINE,
      PROBE_ROAD,
      LEDGER_TOTAL,
    ],
    triggers: SHOP_TRIGGERS,
  },
}

/** The probes alone, for the criteria that boot with a small pool and a statement timeout. */
const STATE_APP: AppConfig = {
  name: 'books-trigger-state',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [LEDGER_TABLE, PROBES_TABLE],
  postgres: { functions: [PROBE_ROAD], triggers: [PROBES_ROAD] },
}

/**
 * Three connections, so two serve requests: the reads that follow a refused
 * write run on the connection it ran on, or on its one neighbour, and each
 * read is repeated so both are seen. Statements stop at 1.5 seconds.
 */
const STATE_ENV = { DATABASE_POOL_MAX: '3', DATABASE_STATEMENT_TIMEOUT_MS: '1500' } as const

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Boot the shop (reusing a running one, spawned so its log is read) and act as the admin. */
const bootShop = async (f: Fixtures): Promise<void> => {
  await f.startServerWithSchema(SHOP_APP, { mode: 'spawn', reuseIfSame: true })
  await f.people.as('admin')
}

/**
 * Boot the probes with a small pool and a statement timeout, and act as the
 * admin: on a database of their own (`fresh`), or reusing the running boot.
 */
const bootState = async (f: Fixtures, fresh: boolean): Promise<void> => {
  if (fresh) f.people.forget()
  await f.startServerWithSchema(STATE_APP, {
    mode: 'spawn',
    env: STATE_ENV,
    ...(fresh ? { freshDatabase: true } : { reuseIfSame: true }),
  })
  await f.people.as('admin')
}

/** Create one record of a table through the API. */
const create = (request: APIRequestContext, table: string, fields: Record<string, unknown>) =>
  request.post(`/api/tables/${table}/records`, { data: { fields } })

/** Update one record of a table through the API. */
const update = (
  request: APIRequestContext,
  table: string,
  id: unknown,
  fields: Record<string, unknown>
) => request.patch(`/api/tables/${table}/records/${String(id)}`, { data: { fields } })

/** Try one road of the probe trigger. */
const probe = (request: APIRequestContext, road: string, label = 'Quarterly close') =>
  create(request, 'probes', { probe: road, label })

/** The fields of a record the API answered. */
const fieldsOf = async (response: APIResponse): Promise<Record<string, unknown>> =>
  ((await response.json()) as { fields: Record<string, unknown> }).fields

/** The id of a record the API answered. */
const idOf = async (response: APIResponse): Promise<unknown> =>
  ((await response.json()) as { id: unknown }).id

/** The message of a refusal the API answered. */
const messageOf = async (response: APIResponse): Promise<string> =>
  String(((await response.json()) as { message?: unknown }).message)

/** One number a query returns under `n`. */
const countOf = async (executeQuery: Query, query: string, params: unknown[] = []) =>
  Number((await executeQuery(query, params)).rows[0]?.['n'])

/** How many probes are stored for one road. */
const probesFor = (executeQuery: Query, road: string) =>
  countOf(executeQuery, `SELECT count(*)::int AS n FROM probes WHERE probe = $1`, [road])

/** The ledger's sequence position. */
const ledgerSequence = (executeQuery: Query) =>
  countOf(
    executeQuery,
    `SELECT coalesce(last_value, 0)::int AS n FROM pg_sequences
      WHERE schemaname = 'public' AND sequencename = 'ledger_id_seq'`
  )

/** The declared triggers on a table, by their database names, with their state. */
const declaredTriggersOn = async (
  executeQuery: Query,
  table: string
): Promise<readonly { readonly name: string; readonly enabled: string }[]> =>
  (
    await executeQuery(
      `SELECT t.tgname AS name, t.tgenabled AS enabled FROM pg_trigger t
        WHERE t.tgrelid = to_regclass($1) AND NOT t.tgisinternal AND t.tgname LIKE '\\_sovrium\\_t\\_%'
        ORDER BY 1`,
      [`public.${table}`]
    )
  ).rows.map((row) => ({ name: String(row['name']), enabled: String(row['enabled']) }))

/** The trigger role of the current database, found by the comment the engine puts on it. */
const triggerRoleOf = async (executeQuery: Query): Promise<string | undefined> => {
  const roles = await executeQuery(
    `SELECT rolname FROM pg_roles
      WHERE shobj_description(oid, 'pg_authid') = 'Sovrium: runs the database triggers in the database "' || current_database() || '"'`
  )
  const role = roles.rows[0]?.['rolname']
  return role === undefined ? undefined : String(role)
}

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

/** Words a failure inside a trigger must never put in front of the writer. */
const NEVER_SAID = [
  'ledger',
  'session',
  'postgres_objects',
  'stray_marker',
  'SELECT',
  'INSERT',
  'relation',
  'permission',
  'no_such_field',
  'division',
  'probe_road',
] as const

/** The 500 a failure inside a trigger answers: it names no table, no field and no SQL. */
const expectInternalErrorNamingNothing = async (response: APIResponse): Promise<void> => {
  expect(response.status()).toBe(500)
  const said = await response.text()
  for (const word of NEVER_SAID) expect(said).not.toContain(word)
}

// ── 001 ──────────────────────────────────────────────────────────────────────

const expectRefusedOnSqlite = async (f: Fixtures): Promise<void> => {
  // GIVEN: the shop declaring its triggers
  const app = SHOP_APP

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

  // THEN: the start is refused with the same sentence, before any table is migrated
  expect(refusal).toContain(NEEDS_POSTGRES)
  expect(refusal).not.toMatch(/SchemaInitializationError|CREATE TABLE|report this/i)
}

// ── 002 ──────────────────────────────────────────────────────────────────────

const expectBeforeTriggerChangesTheRecord = async (f: Fixtures): Promise<void> => {
  // GIVEN: contacts whose address a trigger lower-cases and trims, and a member
  await bootShop(f)
  await f.people.as('member')

  // WHEN: she creates a contact with a padded, mixed-case address
  const created = await create(f.request, 'contacts', {
    email: '  Ana@Example.COM ',
    full_name: 'Ana Lopes',
  })
  // THEN: the record is stored, and answered, as the trigger left it
  expect(created.status()).toBe(201)
  expect((await fieldsOf(created))['email']).toBe('ana@example.com')
  const id = await idOf(created)

  // WHEN: she changes the address
  const updated = await update(f.request, 'contacts', id, { email: ' ANA.LOPES@Example.com' })
  // THEN: the update goes through the trigger too
  expect(updated.status()).toBe(200)
  expect((await fieldsOf(updated))['email']).toBe('ana.lopes@example.com')

  // WHEN: two contacts are created in a batch, and one through an upsert
  const batch = await f.request.post('/api/tables/contacts/records/batch', {
    data: {
      records: [
        { fields: { email: ' Bruno@Example.com', full_name: 'Bruno Petit' } },
        { fields: { email: 'CHLOE@EXAMPLE.COM ', full_name: 'Chloe Martin' } },
      ],
    },
  })
  expect(batch.status()).toBe(201)
  const upserted = await f.request.post('/api/tables/contacts/records/upsert', {
    data: {
      records: [{ fields: { email: ' Dina@Example.COM', full_name: 'Dina Roux' } }],
      fieldsToMergeOn: ['full_name'],
    },
  })
  expect(upserted.ok()).toBe(true)

  // WHEN: a contact is inserted by direct SQL in the database, past the API
  await f.executeQuery(
    `INSERT INTO contacts (email, full_name) VALUES ('  Eli@Example.ORG', 'Eli Garnier')`
  )

  // THEN: every one of them is stored as the trigger left it
  const stored = await f.executeQuery(
    `SELECT full_name, email FROM contacts
      WHERE full_name IN ('Ana Lopes', 'Bruno Petit', 'Chloe Martin', 'Dina Roux', 'Eli Garnier')
      ORDER BY full_name`
  )
  expect(stored.rows).toEqual([
    { full_name: 'Ana Lopes', email: 'ana.lopes@example.com' },
    { full_name: 'Bruno Petit', email: 'bruno@example.com' },
    { full_name: 'Chloe Martin', email: 'chloe@example.com' },
    { full_name: 'Dina Roux', email: 'dina@example.com' },
    { full_name: 'Eli Garnier', email: 'eli@example.org' },
  ])
}

// ── 003 ──────────────────────────────────────────────────────────────────────

const expectRaisedSentenceRefusesTheWrite = async (f: Fixtures): Promise<void> => {
  // GIVEN: contacts whose trigger refuses an address with no @, and a member
  await bootShop(f)
  await f.people.as('member')

  // WHEN: she creates a contact with no @ in the address
  const refused = await create(f.request, 'contacts', {
    email: 'fatima.at.example.com',
    full_name: 'Fatima Nour',
  })
  // THEN: the write is answered 400 with the trigger's sentence alone, and nothing is stored
  expect(refused.status()).toBe(400)
  expect(await messageOf(refused)).toBe('A contact needs an email address with an @.')
  const said = await refused.text()
  for (const word of [
    'internal detail 4471',
    'internal hint 9932',
    'normalise_contact',
    'PL/pgSQL',
  ]) {
    expect(said).not.toContain(word)
  }
  expect(
    await countOf(
      f.executeQuery,
      `SELECT count(*)::int AS n FROM contacts WHERE full_name = 'Fatima Nour'`
    )
  ).toBe(0)

  // WHEN: a stored contact is updated with an address with no @
  const kept = await create(f.request, 'contacts', {
    email: 'gael@example.com',
    full_name: 'Gael Morel',
  })
  const refusedUpdate = await update(f.request, 'contacts', await idOf(kept), {
    email: 'gael-at-example',
  })
  // THEN: the update is refused and the record is as it was
  expect(refusedUpdate.status()).toBe(400)
  expect(await messageOf(refusedUpdate)).toBe('A contact needs an email address with an @.')
  const gael = await f.executeQuery(`SELECT email FROM contacts WHERE full_name = 'Gael Morel'`)
  expect(gael.rows).toEqual([{ email: 'gael@example.com' }])

  // WHEN: a batch holds one contact the trigger refuses between two it accepts
  const batch = await f.request.post('/api/tables/contacts/records/batch', {
    data: {
      records: [
        { fields: { email: 'hugo@example.com', full_name: 'Hugo Batch' } },
        { fields: { email: 'no-at-sign', full_name: 'Ines Batch' } },
        { fields: { email: 'jade@example.com', full_name: 'Jade Batch' } },
      ],
    },
  })
  // THEN: the batch is refused with the sentence, and nothing of it is stored
  expect(batch.status()).toBe(400)
  expect(await messageOf(batch)).toBe('A contact needs an email address with an @.')
  expect(
    await countOf(
      f.executeQuery,
      `SELECT count(*)::int AS n FROM contacts WHERE full_name LIKE '% Batch'`
    )
  ).toBe(0)

  // WHEN: the trigger raises a sentence of 609 characters
  const long = await create(f.request, 'contacts', {
    email: 'karim@example.com',
    full_name: 'Long Refusal',
  })
  // THEN: the writer gets its first 500 characters, and nothing is stored
  expect(long.status()).toBe(400)
  expect(await messageOf(long)).toBe(`Refused: ${'x'.repeat(491)}`)
  expect(
    await countOf(
      f.executeQuery,
      `SELECT count(*)::int AS n FROM contacts WHERE full_name = 'Long Refusal'`
    )
  ).toBe(0)
}

// ── 004 ──────────────────────────────────────────────────────────────────────

const expectDeletingIsAnUpdate = async (f: Fixtures): Promise<void> => {
  // GIVEN: a paid and a draft invoice, and a trigger refusing to trash a paid one
  await bootShop(f)
  await f.people.as('member')
  const paid = await idOf(
    await create(f.request, 'invoices', { number: 'F-2026-031', status: 'paid' })
  )
  const draft = await idOf(
    await create(f.request, 'invoices', { number: 'F-2026-032', status: 'draft' })
  )

  // WHEN: the member deletes the paid invoice
  const refused = await f.request.delete(`/api/tables/invoices/records/${String(paid)}`)
  // THEN: the deletion is refused with the trigger's sentence, and the invoice is not in the trash
  expect(refused.status()).toBe(400)
  expect(await messageOf(refused)).toBe(
    'A paid invoice stays in the books: credit it instead of deleting it.'
  )
  const paidRow = await f.executeQuery(
    `SELECT deleted_at IS NULL AS live FROM invoices WHERE number = 'F-2026-031'`
  )
  expect(paidRow.rows).toEqual([{ live: true }])

  // WHEN: she deletes the draft (control: the trigger lets it through)
  const trashed = await f.request.delete(`/api/tables/invoices/records/${String(draft)}`)
  expect(trashed.ok()).toBe(true)
  // THEN: the trashing ran through the update trigger, which noted it
  const afterTrash = await f.executeQuery(
    `SELECT deleted_at IS NOT NULL AS trashed, history FROM invoices WHERE number = 'F-2026-032'`
  )
  expect(afterTrash.rows).toEqual([{ trashed: true, history: 'trashed;' }])

  // WHEN: she restores it
  const restored = await f.request.post(`/api/tables/invoices/records/${String(draft)}/restore`)
  expect(restored.ok()).toBe(true)
  // THEN: so did the restoring
  const afterRestore = await f.executeQuery(
    `SELECT deleted_at IS NULL AS live, history FROM invoices WHERE number = 'F-2026-032'`
  )
  expect(afterRestore.rows).toEqual([{ live: true, history: 'trashed;restored;' }])

  // WHEN: an admin deletes the paid invoice for good
  await f.people.as('admin')
  const erased = await f.request.delete(
    `/api/tables/invoices/records/${String(paid)}?permanent=true`
  )
  // THEN: no trigger stops an erasure: the invoice is gone
  expect(erased.ok()).toBe(true)
  expect(
    await countOf(
      f.executeQuery,
      `SELECT count(*)::int AS n FROM invoices WHERE number = 'F-2026-031'`
    )
  ).toBe(0)
}

// ── 005 ──────────────────────────────────────────────────────────────────────

/** The note-stamping trigger function of the load refusals. */
const STAMP_NOTE_FUNCTION = triggerFunction('stamp_note', 'BEGIN RETURN NEW; END')

/** The note-stamping trigger of the load refusals. */
const STAMP_NOTE = {
  name: 'notes_stamp',
  table: 'notes',
  timing: 'before',
  events: ['insert'],
  function: 'stamp_note',
} as const

/** A small app for the load refusals: one table, one trigger function, the given triggers. */
const refusalApp = (
  triggers: readonly unknown[],
  functions: readonly unknown[] = [STAMP_NOTE_FUNCTION],
  extra: Record<string, unknown> = {}
): unknown => ({
  name: 'trigger-refusals',
  tables: [{ id: 1, name: 'notes', fields: [{ id: 1, name: 'body', type: 'single-line-text' }] }],
  ...extra,
  postgres: { functions, triggers },
})

const expectLoadRefusals = async (): Promise<void> => {
  const env = { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED }
  const refusedWith = async (app: unknown, sentence: string): Promise<void> => {
    const result = await validateConfig(app, env)
    expect(result.exitCode, sentence).not.toBe(0)
    expect(result.output).toContain(sentence)
  }

  // GIVEN: a note-stamping trigger as declared (control)
  // WHEN: it is validated for PostgreSQL
  // THEN: it validates
  expect((await validateConfig(refusalApp([STAMP_NOTE]), env)).exitCode).toBe(0)

  // GIVEN: the trigger on delete, then on truncate
  // WHEN: each is validated
  // THEN: each is refused, saying what a deletion is
  await refusedWith(
    refusalApp([{ ...STAMP_NOTE, events: ['update', 'delete'] }]),
    'postgres.triggers: the trigger "notes_stamp" fires on delete: deleting a record moves it to the trash, which an update trigger sees with NEW.deleted_at set, and deleting it for good is an erasure, which no trigger may stop. Declare update instead.'
  )
  await refusedWith(
    refusalApp([{ ...STAMP_NOTE, events: ['truncate'] }]),
    'postgres.triggers: the trigger "notes_stamp" fires on truncate, which Sovrium never runs on a table of the app. Declare insert or update instead.'
  )

  // GIVEN: the trigger on a table, then running a function, the app does not declare
  // WHEN: each is validated
  // THEN: each is refused, naming what is missing
  await refusedWith(
    refusalApp([{ ...STAMP_NOTE, table: 'memos' }]),
    'postgres.triggers: the trigger "notes_stamp" fires on "memos", which this app does not declare.'
  )
  await refusedWith(
    refusalApp([{ ...STAMP_NOTE, function: 'stamp_memo' }]),
    'postgres.triggers: the trigger "notes_stamp" runs the function "stamp_memo", which postgres.functions does not declare.'
  )

  // GIVEN: the trigger running a function that returns a value, one written in
  // sql, and one that takes an argument and a call
  // WHEN: each is validated
  // THEN: each is refused, naming the function
  await refusedWith(
    refusalApp(
      [STAMP_NOTE],
      [{ name: 'stamp_note', returns: 'integer', language: 'plpgsql', body: 'BEGIN RETURN 1; END' }]
    ),
    'postgres.triggers: the trigger "notes_stamp" runs the function "stamp_note", which does not return a trigger.'
  )
  await refusedWith(
    refusalApp(
      [STAMP_NOTE],
      [{ name: 'stamp_note', returns: 'trigger', language: 'sql', body: 'SELECT NULL' }]
    ),
    'postgres.triggers: the trigger "notes_stamp" runs the function "stamp_note", which is written in sql: a trigger function is written in plpgsql.'
  )
  await refusedWith(
    refusalApp(
      [STAMP_NOTE],
      [
        {
          ...STAMP_NOTE_FUNCTION,
          arguments: [{ name: 'prefix', type: 'text' }],
          call: ['admin'],
        },
      ],
      { auth: { strategies: [{ type: 'emailAndPassword' }] } }
    ),
    'The function "stamp_note" returns a trigger, so it takes no arguments and no call: a trigger passes it the record instead.'
  )

  // GIVEN: a trigger function no trigger names
  // WHEN: it is validated
  // THEN: it is refused, saying how to use it
  await refusedWith(
    refusalApp([]),
    'The function "stamp_note" returns a trigger, but no entry of postgres.triggers names it: declare the trigger, or remove the function.'
  )

  // GIVEN: a trigger on a table whose records live in another database
  // WHEN: it is validated
  // THEN: it is refused, saying where a trigger runs
  await refusedWith(
    {
      name: 'trigger-refusals',
      env: [{ key: 'OPS_DB_USER' }, { key: 'OPS_DB_PASSWORD', secret: true }],
      connections: [
        {
          name: 'ops-db',
          type: 'postgres',
          props: {
            host: '127.0.0.1',
            port: 9,
            database: 'operations',
            username: '$env.OPS_DB_USER',
            password: '$env.OPS_DB_PASSWORD',
            tls: { mode: 'disable' },
          },
        },
      ],
      tables: [
        {
          id: 1,
          name: 'notes',
          source: { connection: 'ops-db', table: 'ops.notes', primaryKey: 'note_id' },
          fields: [
            { id: 1, name: 'note_id', type: 'integer' },
            { id: 2, name: 'body', type: 'single-line-text' },
          ],
        },
      ],
      postgres: { functions: [STAMP_NOTE_FUNCTION], triggers: [STAMP_NOTE] },
    },
    'postgres.triggers: the trigger "notes_stamp" fires on "notes", whose records live in another database: a trigger runs on a table of this database.'
  )

  // GIVEN: a trigger named like the engine's, one named in capitals, and one declared twice
  // WHEN: each is validated
  // THEN: each is refused with its sentence
  await refusedWith(
    refusalApp([{ ...STAMP_NOTE, name: 'sovrium_stamp' }]),
    'postgres.triggers: names starting with sovrium are kept for the engine: choose another name.'
  )
  await refusedWith(
    refusalApp([{ ...STAMP_NOTE, name: 'NotesStamp' }]),
    '"NotesStamp" cannot name a trigger: a trigger name is a lower-case letter, then up to 47 lower-case letters, digits or underscores.'
  )
  await refusedWith(
    refusalApp([STAMP_NOTE, { ...STAMP_NOTE, events: ['update'] }]),
    'postgres.triggers declares "notes_stamp" twice'
  )
}

// ── 006 ──────────────────────────────────────────────────────────────────────

const expectTriggerReadsNothingElse = async (f: Fixtures): Promise<void> => {
  // GIVEN: a ledger with an entry, and the probe trigger
  await bootShop(f)
  await f.executeQuery(`DELETE FROM ledger WHERE entry = 'Opening balance'`)
  await f.executeQuery(`INSERT INTO ledger (entry, amount) VALUES ('Opening balance', 12500.00)`)
  const ledgerBefore = await countOf(f.executeQuery, `SELECT count(*)::int AS n FROM ledger`)
  const failuresBefore = f.serverOutput().split(PROBE_FAILED).length - 1

  // WHEN: the trigger reads the names the catalogue shows every role (control)
  const names = await probe(f.request, 'catalogue names')
  // THEN: the write goes through, with a count of names
  expect(names.status()).toBe(201)
  expect(Number((await fieldsOf(names))['result'])).toBeGreaterThan(0)

  const roads = [
    'read ledger',
    'read public ledger',
    'read sessions',
    'read engine records',
    'call function',
  ] as const
  for (const road of roads) {
    // WHEN: the trigger reads another table of the app, one of Sovrium's own,
    // or calls a declared function that reads the ledger
    const refused = await probe(f.request, road)
    // THEN: the write is the internal-error answer naming nothing, and nothing is stored
    await expectInternalErrorNamingNothing(refused)
    expect(await probesFor(f.executeQuery, road), road).toBe(0)
  }

  // THEN: the log names the trigger once for each refused write
  await expect
    .poll(() => f.serverOutput().split(PROBE_FAILED).length - 1 - failuresBefore)
    .toBe(roads.length)
  // THEN: the ledger is untouched
  expect(await countOf(f.executeQuery, `SELECT count(*)::int AS n FROM ledger`)).toBe(ledgerBefore)
}

// ── 007 ──────────────────────────────────────────────────────────────────────

const expectTriggerWritesNothing = async (f: Fixtures): Promise<void> => {
  // GIVEN: a ledger with an entry, its sequence position, and one stored probe
  await bootShop(f)
  await f.executeQuery(`DELETE FROM ledger WHERE entry = 'Rent, March'`)
  await f.executeQuery(`INSERT INTO ledger (entry, amount) VALUES ('Rent, March', 1800.00)`)
  const ledgerBefore = await countOf(f.executeQuery, `SELECT count(*)::int AS n FROM ledger`)
  const sequenceBefore = await ledgerSequence(f.executeQuery)
  expect((await probe(f.request, 'echo', 'kept as it is')).status()).toBe(201)

  for (const road of ['write ledger', 'update own table', 'create table', 'sequence'] as const) {
    // WHEN: the trigger writes another table, updates its own, creates a table or draws a number
    const refused = await probe(f.request, road)
    // THEN: the write is the internal-error answer, and nothing of it is stored
    await expectInternalErrorNamingNothing(refused)
    expect(await probesFor(f.executeQuery, road), road).toBe(0)
  }

  // THEN: every table is as it was: no ledger entry added, no probe overwritten,
  // no table created, no number drawn
  expect(await countOf(f.executeQuery, `SELECT count(*)::int AS n FROM ledger`)).toBe(ledgerBefore)
  expect(
    await countOf(
      f.executeQuery,
      `SELECT count(*)::int AS n FROM probes WHERE result = 'overwritten'`
    )
  ).toBe(0)
  const stray = await f.executeQuery(`SELECT to_regclass('public.stray_marker') IS NULL AS absent`)
  expect(stray.rows).toEqual([{ absent: true }])
  expect(await ledgerSequence(f.executeQuery)).toBe(sequenceBefore)
}

// ── 008 ──────────────────────────────────────────────────────────────────────

const expectOtherFailuresAreInternalErrors = async (f: Fixtures): Promise<void> => {
  // GIVEN: the probe trigger
  await bootShop(f)

  for (const [road, sqlState] of [
    ['divide', '22012'],
    ['missing field', '42703'],
  ] as const) {
    // WHEN: the trigger divides by zero, or names a field the table lacks
    const failed = await probe(f.request, road)
    // THEN: the write is the internal-error answer, never a 400 blaming the writer,
    // nothing is stored, and the log names the trigger and the code
    expect(failed.status(), road).not.toBe(400)
    await expectInternalErrorNamingNothing(failed)
    expect(await probesFor(f.executeQuery, road), road).toBe(0)
    await expect.poll(() => f.serverOutput()).toContain(`${PROBE_FAILED}${sqlState}).`)
  }

  // WHEN: the next write runs a road that succeeds (control)
  const echoed = await probe(f.request, 'echo', 'after the failures')
  // THEN: it is stored
  expect(echoed.status()).toBe(201)
}

// ── 009 ──────────────────────────────────────────────────────────────────────

const expectNothingOutlivesTheWrite = async (f: Fixtures): Promise<void> => {
  // GIVEN: the probes on a small pool, on a database of their own, and the
  // settings a write sees before any road
  await bootState(f, true)
  const baseline = await probe(f.request, 'read settings')
  expect(baseline.status()).toBe(201)
  const settingsBefore = String((await fieldsOf(baseline))['result'])
  expect(settingsBefore).toMatch(/^\|[^|]+\|$/)
  const keptBefore = f.serverOutput().split(KEPT_SOMETHING).length - 1

  const roads = [
    'session setting',
    'local setting',
    'statement timeout',
    'engine write',
    'temporary table',
    'large object',
  ] as const
  for (const road of roads) {
    // WHEN: the trigger sets a setting, creates a temporary table or a large object
    const refused = await probe(f.request, road, `stash of ${road}`)
    // THEN: it refuses its own write, which is the internal-error answer, and nothing is stored
    expect(refused.status(), road).toBe(500)
    expect(await probesFor(f.executeQuery, road), road).toBe(0)
  }
  // THEN: the log says why, once per refused write
  await expect
    .poll(() => f.serverOutput().split(KEPT_SOMETHING).length - 1 - keptBefore)
    .toBe(roads.length)

  // WHEN: the writes that follow read the settings and the temporary tables,
  // on whichever connection serves them
  for (let read = 0; read < 4; read += 1) {
    const settings = await probe(f.request, 'read settings')
    const temporary = await probe(f.request, 'count temporary')
    // THEN: none of it is left: the settings are as before, no temporary table is there
    expect(String((await fieldsOf(settings))['result'])).toBe(settingsBefore)
    expect((await fieldsOf(temporary))['result']).toBe('0')
  }
  // THEN: no large object is left in the database
  expect(
    await countOf(f.executeQuery, `SELECT count(*)::int AS n FROM pg_largeobject_metadata`)
  ).toBe(0)

  // WHEN: the trigger takes a session advisory lock
  const locked = await probe(f.request, 'advisory lock', 'lock and go')
  // THEN: the write is stored, and the lock is released when it ends
  expect(locked.status()).toBe(201)
  const taken = await f.executeQuery(`SELECT pg_try_advisory_lock(73001) AS got`)
  expect(taken.rows).toEqual([{ got: true }])
  await f.executeQuery(`SELECT pg_advisory_unlock(73001)`)
}

// ── 010 ──────────────────────────────────────────────────────────────────────

const expectBeforeTriggerRunsFirst = async (f: Fixtures): Promise<void> => {
  // GIVEN: order lines whose trigger raises a quantity under one to one, and a member
  await bootShop(f)
  await f.people.as('member')

  // WHEN: she adds a line of 0 notebooks at 12.50
  const created = await create(f.request, 'order_lines', {
    product: 'Notebook A5',
    quantity: 0,
    unit_price: 12.5,
  })
  expect(created.status()).toBe(201)
  const id = await idOf(created)
  // THEN: the formula is computed from the quantity the trigger stored
  const line = await f.executeQuery(
    `SELECT quantity, total::float AS total, created_at::text AS created_at
       FROM order_lines WHERE product = 'Notebook A5'`
  )
  expect(line.rows[0]?.['quantity']).toBe(1)
  expect(line.rows[0]?.['total']).toBe(12.5)
  const createdAt = String(line.rows[0]?.['created_at'])

  // WHEN: she changes the quantity to 4, through a trigger that tries to move the creation time
  const updated = await update(f.request, 'order_lines', id, { quantity: 4 })
  expect(updated.status()).toBe(200)
  // THEN: the formula follows the new quantity, and the creation time is as stored
  const after = await f.executeQuery(
    `SELECT total::float AS total, created_at::text AS created_at
       FROM order_lines WHERE product = 'Notebook A5'`
  )
  expect(after.rows).toEqual([{ total: 50, created_at: createdAt }])
}

// ── 011 ──────────────────────────────────────────────────────────────────────

const expectAfterTriggerSeesTheStoredRecord = async (f: Fixtures): Promise<void> => {
  // GIVEN: order lines whose after trigger zeroes the price and refuses a line above 1000
  await bootShop(f)
  await f.people.as('member')

  // WHEN: she adds 2 staplers at 30
  const small = await create(f.request, 'order_lines', {
    product: 'Stapler',
    quantity: 2,
    unit_price: 30,
  })
  // THEN: the line is stored as sent: an after trigger cannot change it
  expect(small.status()).toBe(201)
  const stapler = await f.executeQuery(
    `SELECT unit_price::float AS unit_price, total::float AS total
       FROM order_lines WHERE product = 'Stapler'`
  )
  expect(stapler.rows).toEqual([{ unit_price: 30, total: 60 }])

  // WHEN: she adds 100 desk lamps at 20, a line of 2000
  const large = await create(f.request, 'order_lines', {
    product: 'Desk lamp',
    quantity: 100,
    unit_price: 20,
  })
  // THEN: the after trigger, seeing the computed total, refuses it, and nothing is stored
  expect(large.status()).toBe(400)
  expect(await messageOf(large)).toBe('An order line above 1000 needs a quote.')
  expect(
    await countOf(
      f.executeQuery,
      `SELECT count(*)::int AS n FROM order_lines WHERE product = 'Desk lamp'`
    )
  ).toBe(0)
}

// ── 012 ──────────────────────────────────────────────────────────────────────

/** Expenses a trigger freezes once approved, with the stamp of who last edited them. */
const expensesApp = (withReviewDate: boolean): AppConfig => ({
  name: 'books-expenses',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'expenses',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text', required: true },
        { id: 2, name: 'amount', type: 'decimal', required: true },
        { id: 3, name: 'approved', type: 'checkbox' },
        { id: 4, name: 'edited_by', type: 'updated-by' },
        ...(withReviewDate
          ? [
              {
                id: 5,
                name: 'reviewed_on',
                type: 'formula' as const,
                formula: 'CURRENT_DATE',
                resultType: 'date' as const,
              },
            ]
          : []),
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
      },
    },
  ],
  postgres: {
    functions: [
      triggerFunction(
        'freeze_approved',
        "BEGIN IF OLD.approved THEN RAISE EXCEPTION 'An approved expense is frozen.'; END IF; RETURN NEW; END"
      ),
    ],
    triggers: [
      {
        name: 'expenses_frozen',
        table: 'expenses',
        timing: 'before',
        events: ['update'],
        function: 'freeze_approved',
      },
    ],
  },
})

const expectUpkeepFiresNoTrigger = async (f: Fixtures): Promise<void> => {
  // GIVEN: Lea, a member, who last edited an expense since approved and frozen
  f.people.forget()
  await f.startServerWithSchema(expensesApp(false), { freshDatabase: true })
  const lea = await f.createAuthenticatedMember({ email: 'lea@books.test', password: PASSWORD })
  await f.executeQuery(
    `INSERT INTO expenses (label, amount, approved, edited_by)
     VALUES ('Train to Lyon', 84.20, true, $1)`,
    [lea.user.id]
  )
  const expense = await f.executeQuery(`SELECT id FROM expenses WHERE label = 'Train to Lyon'`)

  // WHEN: she edits it (control: the trigger fires for her write)
  const refused = await update(f.request, 'expenses', expense.rows[0]?.['id'], {
    label: 'Train to Lyon, return',
  })
  // THEN: her edit is refused by the trigger
  expect(refused.status()).toBe(400)
  expect(await messageOf(refused)).toBe('An approved expense is frozen.')

  // WHEN: her account is erased: scheduled, its grace window collapsed, the sweep run
  const scheduled = await f.request.post('/api/account/delete', { data: { confirm: true } })
  expect(scheduled.status()).toBe(202)
  await f.executeQuery(
    `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
    [lea.user.id]
  )
  const purge = await f.request.post('/api/account/purge-due', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  expect(purge.status()).toBe(200)

  // THEN: the erasure sheds her from the frozen expense, which no trigger stops
  await expect
    .poll(
      async () =>
        (await f.executeQuery(`SELECT edited_by FROM expenses WHERE label = 'Train to Lyon'`)).rows
    )
    .toEqual([{ edited_by: null }])
  expect(
    await countOf(f.executeQuery, `SELECT count(*)::int AS n FROM auth.user WHERE id = $1`, [
      lea.user.id,
    ])
  ).toBe(0)

  // WHEN: the app restarts with a review date computed for every expense
  await f.startServerWithSchema(expensesApp(true))
  // THEN: the start fills it in on the frozen expense too
  const reviewed = await f.executeQuery(
    `SELECT reviewed_on IS NOT NULL AS filled FROM expenses WHERE label = 'Train to Lyon'`
  )
  expect(reviewed.rows).toEqual([{ filled: true }])
}

// ── 013 ──────────────────────────────────────────────────────────────────────

/** Tags whose name a trigger rewrites with the given SQL expression of NEW.name, or no trigger. */
const tagsApp = (
  trigger: Partial<TriggerConfig> | undefined,
  expression = 'upper(NEW.name)'
): AppConfig => ({
  name: 'books-tags',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'tags',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'] },
    },
  ],
  ...(trigger === undefined
    ? {}
    : {
        postgres: {
          functions: [
            triggerFunction('rewrite_tag', `BEGIN NEW.name := ${expression}; RETURN NEW; END`),
          ],
          triggers: [
            {
              name: 'tags_rewrite',
              table: 'tags',
              timing: 'before',
              events: ['insert', 'update'],
              function: 'rewrite_tag',
              ...trigger,
            },
          ],
        },
      }),
})

/** The name a tag is stored with once created through the API. */
const storedTag = async (f: Fixtures, name: string): Promise<unknown> => {
  const created = await create(f.request, 'tags', { name })
  expect(created.status()).toBe(201)
  return (await fieldsOf(created))['name']
}

/** The definition the database holds of the declared trigger, by its database name. */
const tagTriggerDefinition = async (executeQuery: Query) =>
  (
    await executeQuery(
      `SELECT pg_get_triggerdef(oid) AS def FROM pg_trigger WHERE tgname = '_sovrium_t_tags_rewrite'`
    )
  ).rows

const expectTriggersFollowTheFile = async (f: Fixtures): Promise<void> => {
  const admin = { email: PEOPLE_EMAIL.admin, password: PASSWORD }

  // GIVEN: tags whose trigger upper-cases their name, on a fresh database
  f.people.forget()
  await f.startServerWithSchema(tagsApp({}), { mode: 'spawn', freshDatabase: true })
  await f.people.as('admin')
  // THEN: the trigger is there under its database name, and rewrites a tag
  expect(await declaredTriggersOn(f.executeQuery, 'tags')).toEqual([
    { name: '_sovrium_t_tags_rewrite', enabled: 'O' },
  ])
  expect(await storedTag(f, 'urgent')).toBe('URGENT')

  // WHEN: the app restarts with the body changed to title case
  await f.startServerWithSchema(tagsApp({}, 'initcap(NEW.name)'), { mode: 'spawn' })
  await f.signIn(admin)
  // THEN: the new body applies
  expect(await storedTag(f, 'billing run')).toBe('Billing Run')

  // WHEN: it restarts with the trigger on updates only
  const updatesOnly = tagsApp({ events: ['update'] }, 'initcap(NEW.name)')
  await f.startServerWithSchema(updatesOnly, { mode: 'spawn' })
  await f.signIn(admin)
  // THEN: a created tag is stored as sent, and an updated one goes through the trigger
  const created = await create(f.request, 'tags', { name: 'mixed case' })
  expect((await fieldsOf(created))['name']).toBe('mixed case')
  const renamed = await update(f.request, 'tags', await idOf(created), { name: 'second try' })
  expect((await fieldsOf(renamed))['name']).toBe('Second Try')

  // WHEN: it restarts unchanged
  const before = await tagTriggerDefinition(f.executeQuery)
  await f.startServerWithSchema(updatesOnly, { mode: 'spawn' })
  // THEN: nothing changes, and nothing is said to be rebuilt
  expect(await tagTriggerDefinition(f.executeQuery)).toEqual(before)
  expect(f.serverOutput()).not.toContain(REBUILT)

  // WHEN: someone drops the trigger by hand, and the app restarts unchanged
  await f.executeQuery(`DROP TRIGGER "_sovrium_t_tags_rewrite" ON tags`)
  await f.startServerWithSchema(updatesOnly, { mode: 'spawn' })
  // THEN: it is put back, and the start says so
  expect(await declaredTriggersOn(f.executeQuery, 'tags')).toEqual([
    { name: '_sovrium_t_tags_rewrite', enabled: 'O' },
  ])
  expect(f.serverOutput()).toContain(REBUILT)

  // WHEN: someone disables it by hand, and the app restarts unchanged
  await f.executeQuery(`ALTER TABLE tags DISABLE TRIGGER "_sovrium_t_tags_rewrite"`)
  await f.startServerWithSchema(updatesOnly, { mode: 'spawn' })
  // THEN: it is enabled again, and the start says so
  expect(await declaredTriggersOn(f.executeQuery, 'tags')).toEqual([
    { name: '_sovrium_t_tags_rewrite', enabled: 'O' },
  ])
  expect(f.serverOutput()).toContain(REBUILT)

  // WHEN: it restarts with the trigger renamed
  await f.startServerWithSchema(tagsApp({ name: 'tags_titlecase' }, 'initcap(NEW.name)'), {
    mode: 'spawn',
  })
  // THEN: only the new name is there
  expect(await declaredTriggersOn(f.executeQuery, 'tags')).toEqual([
    { name: '_sovrium_t_tags_titlecase', enabled: 'O' },
  ])

  // WHEN: it restarts with no trigger and no trigger function left
  await f.startServerWithSchema(tagsApp(undefined), { mode: 'spawn' })
  await f.signIn(admin)
  // THEN: no trigger, guard, function, schema or role of the app's triggers is left
  expect(await declaredTriggersOn(f.executeQuery, 'tags')).toEqual([])
  expect(
    await countOf(
      f.executeQuery,
      `SELECT count(*)::int AS n FROM pg_trigger
        WHERE tgrelid = 'public.tags'::regclass AND tgname LIKE '\\_sovrium\\_%'`
    )
  ).toBe(0)
  expect(
    await countOf(
      f.executeQuery,
      `SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'rewrite_tag'`
    )
  ).toBe(0)
  expect(
    await countOf(
      f.executeQuery,
      `SELECT count(*)::int AS n FROM pg_namespace WHERE nspname LIKE 'sovrium\\_trg\\_%'`
    )
  ).toBe(0)
  expect(await triggerRoleOf(f.executeQuery)).toBeUndefined()
  // THEN: a tag is stored as sent
  expect(await storedTag(f, 'plain')).toBe('plain')
}

// ── 014 ──────────────────────────────────────────────────────────────────────

const expectSlowTriggerStoppedWithItsWrite = async (f: Fixtures): Promise<void> => {
  // GIVEN: the probes, whose statements stop at 1.5 seconds (in the regression,
  // the boot 009 left)
  await bootState(f, false)

  // WHEN: the trigger sleeps for 3 seconds
  const startedAt = Date.now()
  const stopped = await probe(f.request, 'sleep', 'slow road')
  // THEN: the write is stopped within the bound, and nothing is stored
  expect(stopped.ok()).toBe(false)
  expect(stopped.status()).toBeGreaterThanOrEqual(500)
  expect(Date.now() - startedAt).toBeLessThan(2900)
  expect(await probesFor(f.executeQuery, 'sleep')).toBe(0)

  // WHEN: the next write runs a road that succeeds
  const next = await probe(f.request, 'echo', 'after the slow road')
  // THEN: it is answered normally
  expect(next.status()).toBe(201)
}

// ── 015 ──────────────────────────────────────────────────────────────────────

const expectCreateRoleRequired = async (f: Fixtures): Promise<void> => {
  // GIVEN: a database owned by a role that cannot create roles (the shop's
  // server only lends its address; in the regression, the running one is reused)
  const server = await f.startServerWithSchema(SHOP_APP, { mode: 'spawn', reuseIfSame: true })
  const suffix = Math.random().toString(36).slice(2, 10)
  const owner = `pgx3b_owner_${suffix}`
  const database = `pgx3b_nocreaterole_${suffix}`
  await f.executeQuery(`CREATE ROLE ${owner} LOGIN PASSWORD 'pgx3b-pass' NOCREATEROLE`)
  await f.executeQuery(`CREATE DATABASE ${database} OWNER ${owner}`)
  const url = new URL(String(server.databaseUrl))
  url.pathname = `/${database}`
  // The engine installs pgvector for its own use, which needs a superuser:
  // installed here first, as a host would, so the start reaches the triggers
  const superuser = new SQL(url.toString())
  try {
    await superuser.unsafe('CREATE EXTENSION IF NOT EXISTS vector')
  } finally {
    await superuser.close()
  }
  url.username = owner
  url.password = 'pgx3b-pass'
  try {
    // WHEN: the tags with their trigger start on it
    // THEN: the start is refused with the sentence saying what the role needs
    await expect(
      f.startServerWithSchema(tagsApp({}), {
        mode: 'spawn',
        env: { DATABASE_URL: url.toString() },
      })
    ).rejects.toThrow(
      'This app declares database triggers, which run under a database role Sovrium creates: the role DATABASE_URL connects with cannot create roles. Give it CREATEROLE, or remove postgres.triggers.'
    )
    // WHEN: the same tags without a trigger start on it (control)
    // THEN: they start: an app without triggers needs no role
    await f.startServerWithSchema(tagsApp(undefined), {
      mode: 'spawn',
      env: { DATABASE_URL: url.toString() },
    })
  } finally {
    await f.executeQuery(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`)
    await f.executeQuery(`DROP ROLE IF EXISTS ${owner}`)
  }
}

// ── 016 ──────────────────────────────────────────────────────────────────────

const expectWidenedTriggerRoleRefusesTheStart = async (f: Fixtures): Promise<void> => {
  // GIVEN: tags with their trigger, started once
  f.people.forget()
  const app = tagsApp({})
  await f.startServerWithSchema(app, { freshDatabase: true })
  const role = String(await triggerRoleOf(f.executeQuery))
  expect(role).toMatch(/^sovrium_[0-9a-f]{16}$/)
  // THEN: the trigger role reads no table of the app or of Sovrium (control)
  expect(
    await countOf(
      f.executeQuery,
      `SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'v', 'm', 'p') AND s.nspname IN ('public', 'auth', 'system')
          AND has_table_privilege($1, c.oid, 'SELECT')`,
      [role]
    )
  ).toBe(0)

  // GIVEN: someone grants the trigger role a read of the tags
  await f.executeQuery(`GRANT SELECT ON public.tags TO "${role}"`)
  // WHEN: the unchanged app starts again
  // THEN: the start stops, naming the role and what it can read
  await expect(f.startServerWithSchema(app)).rejects.toThrow(
    new RegExp(
      `The database role ${role}, which runs this app's triggers, can read "public\\.tags", which this app does not grant it: revoke that grant first\\.`
    )
  )

  // WHEN: the grant is revoked and the app starts again (control)
  await f.executeQuery(`REVOKE SELECT ON public.tags FROM "${role}"`)
  // THEN: it starts, its trigger in place
  await f.startServerWithSchema(app)
  expect(await declaredTriggersOn(f.executeQuery, 'tags')).toEqual([
    { name: '_sovrium_t_tags_rewrite', enabled: 'O' },
  ])
}

// ── 017 ──────────────────────────────────────────────────────────────────────

/** Articles with an AI summary, and notes whose trigger sends a notification on Sovrium's channel. */
const NOTIFY_APP: AppConfig = {
  name: 'books-notify',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'body', type: 'long-text', required: true },
        { id: 2, name: 'summary', type: 'ai-summary', sourceFields: ['body'] },
      ],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'] },
    },
    {
      id: 2,
      name: 'notes',
      fields: [{ id: 1, name: 'body', type: 'single-line-text', required: true }],
      permissions: { read: ['admin'], create: ['admin'] },
    },
  ],
  postgres: {
    functions: [
      triggerFunction(
        'announce_note',
        [
          'BEGIN',
          "  PERFORM pg_notify('sovrium_ai_compute', json_build_object(",
          "    'table', 'articles', 'field', 'summary', 'record_id', 1, 'requester', 'someone-else')::text);",
          '  RETURN NEW;',
          'END',
        ].join('\n')
      ),
    ],
    triggers: [
      {
        name: 'notes_announce',
        table: 'notes',
        timing: 'after',
        events: ['insert'],
        function: 'announce_note',
      },
    ],
  },
}

const expectForgedNotificationDropped = async (f: Fixtures): Promise<void> => {
  // GIVEN: an article whose summary Sovrium's own trigger asks the AI to refine
  f.people.forget()
  await f.ai.reset()
  await f.ai.seedResponse('Harbour traffic', 'AI refined: harbour traffic summary.')
  await f.startServerWithSchema(NOTIFY_APP, { mode: 'spawn', freshDatabase: true })
  await f.people.as('admin')
  const article = await create(f.request, 'articles', {
    body: 'Harbour traffic report: ships in and out.',
  })
  expect(article.status()).toBe(201)
  // THEN: the notification Sovrium's own trigger sent is acted on (control)
  await expect
    .poll(async () => (await f.ai.getChatRequests()).length, { timeout: 15_000 })
    .toBeGreaterThan(0)
  await f.ai.clearRequests()

  // WHEN: a note is created, whose trigger sends a notification naming the article
  const note = await create(f.request, 'notes', { body: 'Call the harbour master' })
  expect(note.status()).toBe(201)

  // THEN: the notification is dropped and logged, and asks the AI for nothing
  await expect.poll(() => f.serverOutput(), { timeout: 10_000 }).toContain(DROPPED_NOTIFICATION)
  expect(await f.ai.getChatRequests()).toHaveLength(0)
}

// ── 018 ──────────────────────────────────────────────────────────────────────

const expectValuesReachTheTriggerAsValues = async (f: Fixtures): Promise<void> => {
  // GIVEN: the probe trigger and a ledger with an entry
  await bootShop(f)
  await f.executeQuery(`DELETE FROM ledger WHERE entry = 'Insurance'`)
  await f.executeQuery(`INSERT INTO ledger (entry, amount) VALUES ('Insurance', 640.00)`)
  const label = `O'Brien"; DROP TABLE ledger; SELECT pg_sleep(5); --`

  // WHEN: a probe is written whose label holds quotes, a semicolon and SQL
  const startedAt = Date.now()
  const echoed = await probe(f.request, 'echo', label)

  // THEN: it is stored as written, and the trigger computed from it as a value
  expect(echoed.status()).toBe(201)
  expect(await fieldsOf(echoed)).toMatchObject({ label, result: `length ${label.length}` })
  const stored = await f.executeQuery(
    `SELECT label FROM probes WHERE probe = 'echo' AND result = $1`,
    [`length ${label.length}`]
  )
  expect(stored.rows).toEqual([{ label }])
  // THEN: nothing else ran: the ledger is there, and no sleep was spent
  expect(
    await countOf(f.executeQuery, `SELECT count(*)::int AS n FROM ledger WHERE entry = 'Insurance'`)
  ).toBe(1)
  expect(Date.now() - startedAt).toBeLessThan(4000)
}

// ── 019 ──────────────────────────────────────────────────────────────────────

/**
 * The probe roads that set one of Sovrium's own settings through a name the
 * body builds while it runs, so no reading of the body could find it.
 */
const BUILT_NAME_ROADS = ['built upkeep', 'built requester'] as const

const expectBuiltEngineSettingRefused = async (f: Fixtures): Promise<void> => {
  // GIVEN: the probes on a small pool, on a database of their own, and the
  // values a write reads under the two built names before any road
  await bootState(f, true)
  const baseline = await probe(f.request, 'read built settings')
  expect(baseline.status()).toBe(201)
  const builtBefore = String((await fieldsOf(baseline))['result'])
  // The upkeep marker is off for a person's write, and the requester is the
  // signed-in admin: the engine names who a write is made for, for that write
  const session = await f.request.get('/api/auth/get-session')
  expect(session.status()).toBe(200)
  const adminId = String(((await session.json()) as { user: { id: unknown } }).user.id)
  expect(adminId).not.toBe('')
  expect(builtBefore).toBe(`|${adminId}`)
  const keptBefore = f.serverOutput().split(KEPT_SOMETHING).length - 1

  for (const road of BUILT_NAME_ROADS) {
    // WHEN: the trigger switches the upkeep marker on for the session, or sets the
    // requester the engine reads, each through a name it builds while it runs
    const refused = await probe(f.request, road, `Sign as ${road}`)
    // THEN: it refuses its own write, as a name written in the body would, and nothing is stored
    expect(refused.status(), road).toBe(500)
    expect(await probesFor(f.executeQuery, road), road).toBe(0)
  }
  // THEN: the log says why, once per refused write
  await expect
    .poll(() => f.serverOutput().split(KEPT_SOMETHING).length - 1 - keptBefore)
    .toBe(BUILT_NAME_ROADS.length)

  // WHEN: the writes that follow read the two settings and run the trigger,
  // on whichever connection serves them
  for (let read = 0; read < 4; read += 1) {
    const built = await probe(f.request, 'read built settings')
    const echoed = await probe(f.request, 'echo', 'Quarterly close')
    // THEN: neither setting holds what a trigger gave it, and the trigger still
    // fires, so no later write is taken for Sovrium's own upkeep
    expect(String((await fieldsOf(built))['result'])).toBe(builtBefore)
    expect((await fieldsOf(echoed))['result']).toBe('length 15')
  }
}

// ── 020 ──────────────────────────────────────────────────────────────────────

const expectTriggerFunctionsAreVolatile = async (f: Fixtures): Promise<void> => {
  const env = { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED }

  // GIVEN: the note-stamping trigger function with no volatility, then declared volatile
  // WHEN: each is validated for PostgreSQL
  // THEN: each validates
  expect((await validateConfig(refusalApp([STAMP_NOTE]), env)).exitCode).toBe(0)
  expect(
    (
      await validateConfig(
        refusalApp([STAMP_NOTE], [{ ...STAMP_NOTE_FUNCTION, volatility: 'volatile' }]),
        env
      )
    ).exitCode
  ).toBe(0)

  for (const volatility of ['stable', 'immutable'] as const) {
    // GIVEN: the same function declared stable, then immutable
    // WHEN: it is validated
    const result = await validateConfig(
      refusalApp([STAMP_NOTE], [{ ...STAMP_NOTE_FUNCTION, volatility }]),
      env
    )
    // THEN: it is refused, saying a function a trigger runs is always volatile
    expect(result.exitCode, volatility).not.toBe(0)
    expect(result.output).toContain(
      'The function "stamp_note" runs a trigger, which Sovrium always creates volatile: remove volatility, or declare it volatile.'
    )
  }

  // GIVEN: the shop, whose trigger functions declare no volatility
  await bootShop(f)
  // WHEN: the database is asked how it holds the functions the triggers run
  const held = await f.executeQuery(
    `SELECT p.proname AS name, p.provolatile AS volatility FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname LIKE 'sovrium\\_trg\\_%' ORDER BY 1`
  )
  // THEN: every one of them is volatile
  expect(held.rows.length).toBeGreaterThan(0)
  for (const row of held.rows) expect(row['volatility'], String(row['name'])).toBe('v')
}

// ── 021 to 025: the parcels ──────────────────────────────────────────────────

/** What the parcel trigger's failure on a label leaves in the log. */
const PARCEL_FAILED = 'The database trigger "parcels_road" of "parcels" failed ('

/** The line the guard leaves when the parcel trigger kept something past its write. */
const KEPT_BY_PARCELS =
  'A database trigger of "parcels" kept something past the write (a session setting, a temporary table, a large object or an advisory lock): the write was refused and nothing was stored.'

/** The key of the session advisory lock the parcel trigger takes before it refuses. */
const PARCEL_LOCK = 73_002

/**
 * How many advisory locks of that key the session running the statement
 * holds, as the trigger reads it from the database's own list of locks.
 */
const PARCEL_LOCKS_OF_THIS_SESSION = `SELECT count(*) FROM pg_catalog.pg_locks WHERE locktype = 'advisory' AND classid = 0 AND objid = ${PARCEL_LOCK} AND pid = pg_backend_pid() AND granted`

/**
 * The trigger on parcels. On every write it counts how many session advisory
 * locks of the parcel key its own connection holds as its row trigger runs,
 * and stores the count in `held` with the connection. On an insert, by note:
 * `lock then refuse` takes that lock then raises a sentence naming its
 * connection and the count it reads then, `guard code` raises with the
 * SQLSTATE of Sovrium's own guard, `keep setting` leaves a session setting.
 * On an update: a `bolted` parcel refuses every update; on the way to the
 * trash a `heavy` one fails reading its label as a number (the database's
 * message quotes the label) and a `fragile` one raises a sentence holding its
 * label.
 */
const PARCEL_ROAD = triggerFunction(
  'parcel_road',
  [
    'DECLARE held_now integer;',
    'BEGIN',
    `  held_now := (${PARCEL_LOCKS_OF_THIS_SESSION});`,
    "  IF TG_OP = 'INSERT' THEN",
    "    IF NEW.note = 'lock then refuse' THEN",
    `      PERFORM pg_advisory_lock(${PARCEL_LOCK});`,
    `      RAISE EXCEPTION 'Refused on connection %, holding %', pg_backend_pid(), (${PARCEL_LOCKS_OF_THIS_SESSION});`,
    "    ELSIF NEW.note = 'guard code' THEN",
    "      RAISE EXCEPTION USING ERRCODE = 'SV500', MESSAGE = 'The parcel ' || NEW.label || ' was weighed twice';",
    "    ELSIF NEW.note = 'keep setting' THEN",
    "      PERFORM set_config('app.parcel_stash', NEW.label, false);",
    '    END IF;',
    '  ELSE',
    "    IF OLD.note = 'bolted' THEN RAISE EXCEPTION 'The bolted parcel % never moves', OLD.label; END IF;",
    '    IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN',
    "      IF OLD.note = 'heavy' THEN PERFORM OLD.label::integer;",
    "      ELSIF OLD.note = 'fragile' THEN RAISE EXCEPTION 'The fragile parcel % stays on its shelf', OLD.label;",
    '      END IF;',
    '    END IF;',
    '  END IF;',
    '  NEW.connection := pg_backend_pid();',
    '  NEW.held := held_now;',
    '  RETURN NEW;',
    'END',
  ].join('\n')
)

/** Shelves, and the parcels on them: deleting a shelf for good empties the link of its parcels. */
const PARCELS_APP: AppConfig = {
  name: 'books-trigger-parcels',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'shelves',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
      },
    },
    {
      id: 2,
      name: 'parcels',
      fields: [
        { id: 1, name: 'note', type: 'single-line-text', required: true },
        { id: 2, name: 'label', type: 'single-line-text', required: true },
        { id: 3, name: 'connection', type: 'integer' },
        { id: 5, name: 'held', type: 'integer' },
        {
          id: 4,
          name: 'shelf',
          type: 'relationship',
          relatedTable: 'shelves',
          relationType: 'many-to-one',
          onDelete: 'set-null',
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
      },
    },
  ],
  postgres: {
    functions: [PARCEL_ROAD],
    triggers: [
      {
        name: 'parcels_road',
        table: 'parcels',
        timing: 'before',
        events: ['insert', 'update'],
        function: 'parcel_road',
      },
    ],
  },
}

/**
 * Boot the parcels on a three-connection pool, spawned so the log is read, and
 * act as the admin: on a database of their own (`fresh`), or reusing the
 * running boot.
 */
const bootParcels = async (f: Fixtures, fresh: boolean): Promise<void> => {
  if (fresh) f.people.forget()
  await f.startServerWithSchema(PARCELS_APP, {
    mode: 'spawn',
    env: { DATABASE_POOL_MAX: '3' },
    ...(fresh ? { freshDatabase: true } : { reuseIfSame: true }),
  })
  await f.people.as('admin')
}

/** Record one parcel through the API. */
const parcel = (request: APIRequestContext, note: string, label: string) =>
  create(request, 'parcels', { note, label })

/** Whether the parcel with this label is still out of the trash. */
const parcelIsLive = async (executeQuery: Query, label: string): Promise<unknown> =>
  (await executeQuery(`SELECT deleted_at IS NULL AS live FROM parcels WHERE label = $1`, [label]))
    .rows

// ── 021 ──────────────────────────────────────────────────────────────────────

const expectBatchTrashFailureLogsNameAndCodeOnly = async (f: Fixtures): Promise<void> => {
  // GIVEN: a heavy, a fragile and a plain parcel, on a database of their own
  await bootParcels(f, true)
  const heavy = await idOf(await parcel(f.request, 'heavy', 'P-HEAVY-7781'))
  const fragile = await idOf(await parcel(f.request, 'fragile', 'P-FRAGILE-4410'))
  const plain = await idOf(await parcel(f.request, 'plain', 'P-PLAIN-0012'))

  // WHEN: the heavy parcel is deleted to the trash in a batch, and its trigger
  // fails reading the label as a number
  const failed = await f.request.delete('/api/tables/parcels/records/batch', {
    data: { ids: [heavy] },
  })
  // THEN: the internal-error answer, holding neither the label nor the database's message
  expect(failed.status()).toBe(500)
  const failedBody = await failed.text()
  expect(failedBody).not.toContain('P-HEAVY-7781')
  expect(failedBody).not.toMatch(/invalid input syntax/i)
  // THEN: the log names the trigger and the code
  await expect.poll(() => f.serverOutput()).toContain(`${PARCEL_FAILED}22P02).`)

  // WHEN: the fragile parcel is deleted to the trash in a batch, and its trigger raises its sentence
  const refused = await f.request.delete('/api/tables/parcels/records/batch', {
    data: { ids: [fragile] },
  })
  // THEN: the writer receives the sentence as written
  expect(refused.status()).toBe(400)
  expect(await messageOf(refused)).toBe('The fragile parcel P-FRAGILE-4410 stays on its shelf')

  // WHEN: the plain parcel is deleted to the trash in a batch (control: the road works)
  const trashed = await f.request.delete('/api/tables/parcels/records/batch', {
    data: { ids: [plain] },
  })
  // THEN: it is in the trash, and the two others are not
  expect(trashed.ok()).toBe(true)
  expect(await parcelIsLive(f.executeQuery, 'P-PLAIN-0012')).toEqual([{ live: false }])
  expect(await parcelIsLive(f.executeQuery, 'P-HEAVY-7781')).toEqual([{ live: true }])
  expect(await parcelIsLive(f.executeQuery, 'P-FRAGILE-4410')).toEqual([{ live: true }])

  // THEN: the server's output, for the whole boot, holds neither the
  // database's message, nor a label it quoted, nor the raised sentence
  const output = f.serverOutput()
  expect(output).not.toMatch(/invalid input syntax/i)
  expect(output).not.toContain('P-HEAVY-7781')
  expect(output).not.toContain('P-FRAGILE-4410')
  expect(output).not.toContain('stays on its shelf')
}

// ── 022 ──────────────────────────────────────────────────────────────────────

const expectGuardCodeRaisedByATriggerIsATriggerFailure = async (f: Fixtures): Promise<void> => {
  // GIVEN: the parcels, and how often the guard's own line is in the log so far
  await bootParcels(f, false)
  const keptBefore = f.serverOutput().split(KEPT_BY_PARCELS).length - 1

  // WHEN: the trigger raises a sentence of its own with the code of Sovrium's guard
  const forged = await parcel(f.request, 'guard code', 'P-TWICE-9034')
  // THEN: the internal-error answer, holding neither the sentence nor the label
  expect(forged.status()).toBe(500)
  const forgedBody = await forged.text()
  expect(forgedBody).not.toContain('weighed twice')
  expect(forgedBody).not.toContain('P-TWICE-9034')
  // THEN: the log names the trigger and the code, as for any failure inside it
  await expect.poll(() => f.serverOutput()).toContain(`${PARCEL_FAILED}SV500).`)

  // WHEN: the trigger leaves a session setting, which the guard itself refuses (control)
  const kept = await parcel(f.request, 'keep setting', 'P-STASH-5521')
  // THEN: the internal-error answer, and the guard's own line is logged once, naming the table alone
  expect(kept.status()).toBe(500)
  await expect.poll(() => f.serverOutput().split(KEPT_BY_PARCELS).length - 1 - keptBefore).toBe(1)

  // THEN: nothing of either write is stored, and the log holds neither the
  // trigger's sentence nor a label
  expect(
    await countOf(
      f.executeQuery,
      `SELECT count(*)::int AS n FROM parcels WHERE note IN ('guard code', 'keep setting')`
    )
  ).toBe(0)
  const output = f.serverOutput()
  expect(output).not.toContain('weighed twice')
  expect(output).not.toContain('P-TWICE-9034')
  expect(output).not.toContain('P-STASH-5521')
}

// ── 023 ──────────────────────────────────────────────────────────────────────

/** How many sessions of the server hold the parcel trigger's advisory lock. */
const parcelLockHolders = (executeQuery: Query) =>
  countOf(
    executeQuery,
    `SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND objid = ${PARCEL_LOCK} AND granted`
  )

const expectLockOfAnAbortedWriteIsReleased = async (f: Fixtures): Promise<void> => {
  // GIVEN: the parcels on a small pool, and a parcel recorded on a connection
  // holding no lock, whose trigger read none (control: the count reads zero)
  await bootParcels(f, false)
  const before = await parcel(f.request, 'plain', 'P-BEFORE-3306')
  expect(before.status()).toBe(201)
  expect((await fieldsOf(before))['held']).toBe(0)

  // WHEN: the trigger takes a session advisory lock, then refuses its own write
  const refused = await parcel(f.request, 'lock then refuse', 'P-LOCK-3307')
  // THEN: the write is refused with the trigger's sentence, which names its
  // connection and the one lock it reads there (control: the count sees a held lock)
  expect(refused.status()).toBe(400)
  const sentence = await messageOf(refused)
  expect(sentence).toMatch(/^Refused on connection \d+, holding 1$/)
  const lockedOn = Number(sentence.replace(/^Refused on connection (\d+), holding 1$/, '$1'))

  // WHEN: the writes that follow run, until one of them ran on that connection
  const met: { readonly connection: number; readonly held: unknown }[] = []
  for (let round = 0; round < 20 && !met.some((one) => one.connection === lockedOn); round += 1) {
    const next = await parcel(f.request, 'plain', `P-AFTER-${round}`)
    expect(next.status()).toBe(201)
    const stored = await fieldsOf(next)
    met.push({ connection: Number(stored['connection']), held: stored['held'] })
  }
  // THEN: one did run there, so the check met the connection it is about
  const firstThere = met.find((one) => one.connection === lockedOn)
  expect(firstThere, `no write ran on connection ${lockedOn}`).toBeDefined()

  // THEN: the lock was released before that write's own trigger ran: the
  // trigger read no lock of the refused write on its connection
  expect(firstThere?.held).toBe(0)
  // THEN: nor did any write that ran elsewhere
  expect(met.map((one) => one.held)).toEqual(met.map(() => 0))

  // THEN: no session of the server holds the lock, and another session takes it at once
  expect(await parcelLockHolders(f.executeQuery)).toBe(0)
  const taken = await f.executeQuery(`SELECT pg_try_advisory_lock(${PARCEL_LOCK}) AS got`)
  expect(taken.rows).toEqual([{ got: true }])
  await f.executeQuery(`SELECT pg_advisory_unlock(${PARCEL_LOCK})`)
}

// ── 024 ──────────────────────────────────────────────────────────────────────

const expectWriterTriggerRoleRefusesTheStart = async (f: Fixtures): Promise<void> => {
  // GIVEN: tags with their trigger, started once, and the trigger role, which
  // writes no table and creates nothing (control)
  f.people.forget()
  const app = tagsApp({})
  await f.startServerWithSchema(app, { freshDatabase: true })
  const role = String(await triggerRoleOf(f.executeQuery))
  expect(role).toMatch(/^sovrium_[0-9a-f]{16}$/)
  expect(
    await countOf(
      f.executeQuery,
      `SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'v', 'm', 'p') AND s.nspname IN ('public', 'auth', 'system')
          AND (has_table_privilege($1, c.oid, 'INSERT') OR has_table_privilege($1, c.oid, 'UPDATE')
               OR has_table_privilege($1, c.oid, 'DELETE') OR has_table_privilege($1, c.oid, 'TRUNCATE'))`,
      [role]
    )
  ).toBe(0)
  expect(
    await countOf(f.executeQuery, `SELECT has_schema_privilege($1, 'public', 'CREATE')::int AS n`, [
      role,
    ])
  ).toBe(0)

  // GIVEN: someone grants the trigger role a write of the tags
  await f.executeQuery(`GRANT INSERT ON public.tags TO "${role}"`)
  // WHEN: the unchanged app starts again
  // THEN: the start stops, naming the role and what it can write
  await expect(f.startServerWithSchema(app)).rejects.toThrow(
    new RegExp(
      `The database role ${role}, which runs this app's triggers, can write "public\\.tags", which this app does not grant it: revoke that grant first\\.`
    )
  )
  await f.executeQuery(`REVOKE INSERT ON public.tags FROM "${role}"`)

  // GIVEN: someone lets the trigger role create objects in the public schema
  await f.executeQuery(`GRANT CREATE ON SCHEMA public TO "${role}"`)
  // WHEN: the unchanged app starts again
  // THEN: the start stops, naming the role and the schema
  await expect(f.startServerWithSchema(app)).rejects.toThrow(
    new RegExp(
      `The database role ${role}, which runs this app's triggers, can create objects in the schema "public", which this app does not grant it: revoke that grant first\\.`
    )
  )

  // WHEN: that grant is revoked too and the app starts again (control)
  await f.executeQuery(`REVOKE CREATE ON SCHEMA public FROM "${role}"`)
  // THEN: it starts, its trigger in place
  await f.startServerWithSchema(app)
  expect(await declaredTriggersOn(f.executeQuery, 'tags')).toEqual([
    { name: '_sovrium_t_tags_rewrite', enabled: 'O' },
  ])
}

// ── 025 ──────────────────────────────────────────────────────────────────────

const expectPermanentDeleteReachesNoLinkedTrigger = async (f: Fixtures): Promise<void> => {
  // GIVEN: a shelf, and a bolted parcel on it, whose trigger refuses every update
  await bootParcels(f, false)
  const shelf = await f.request.post('/api/tables/shelves/records', {
    data: { fields: { name: 'Bay 4' } },
  })
  expect(shelf.status()).toBe(201)
  const shelfId = Number(await idOf(shelf))
  await f.executeQuery(
    `INSERT INTO parcels (note, label, shelf) VALUES ('bolted', 'P-BOLT-6102', $1)`,
    [shelfId]
  )
  const bolted = await f.executeQuery(`SELECT id, shelf FROM parcels WHERE label = 'P-BOLT-6102'`)
  expect(bolted.rows).toHaveLength(1)
  expect(Number(bolted.rows[0]?.['shelf'])).toBe(shelfId)

  // WHEN: someone updates the bolted parcel (control: its trigger does refuse an update)
  const moved = await update(f.request, 'parcels', bolted.rows[0]?.['id'], {
    label: 'P-BOLT-6102-moved',
  })
  // THEN: the update is refused with the trigger's sentence
  expect(moved.status()).toBe(400)
  expect(await messageOf(moved)).toBe('The bolted parcel P-BOLT-6102 never moves')

  // WHEN: an admin deletes the shelf for good, which empties the link of its parcels
  const erased = await f.request.delete(
    `/api/tables/shelves/records/${String(shelfId)}?permanent=true`
  )
  // THEN: no trigger stops the erasure: the shelf is gone
  expect(erased.ok()).toBe(true)
  expect(
    await countOf(f.executeQuery, `SELECT count(*)::int AS n FROM shelves WHERE id = $1`, [shelfId])
  ).toBe(0)
  // THEN: the parcel is kept, as it was but for its shelf
  const after = await f.executeQuery(
    `SELECT label, shelf IS NULL AS unshelved FROM parcels WHERE note = 'bolted'`
  )
  expect(after.rows).toEqual([{ label: 'P-BOLT-6102', unshelved: true }])

  // GIVEN: a second shelf, and a bolted parcel on it
  const secondShelf = await f.request.post('/api/tables/shelves/records', {
    data: { fields: { name: 'Bay 9' } },
  })
  expect(secondShelf.status()).toBe(201)
  const secondShelfId = Number(await idOf(secondShelf))
  await f.executeQuery(
    `INSERT INTO parcels (note, label, shelf) VALUES ('bolted', 'P-BOLT-7215', $1)`,
    [secondShelfId]
  )
  const boltedAgain = await f.executeQuery(`SELECT shelf FROM parcels WHERE label = 'P-BOLT-7215'`)
  expect(boltedAgain.rows).toHaveLength(1)
  expect(Number(boltedAgain.rows[0]?.['shelf'])).toBe(secondShelfId)

  // WHEN: an admin deletes that shelf for good in a batch
  const erasedInBatch = await f.request.delete('/api/tables/shelves/records/batch', {
    data: { ids: [secondShelfId], permanent: true },
  })
  // THEN: no trigger stops that erasure either: the shelf is gone
  expect(erasedInBatch.ok()).toBe(true)
  expect(
    await countOf(f.executeQuery, `SELECT count(*)::int AS n FROM shelves WHERE id = $1`, [
      secondShelfId,
    ])
  ).toBe(0)
  // THEN: its parcel is kept, as it was but for its shelf
  const afterBatch = await f.executeQuery(
    `SELECT label, shelf IS NULL AS unshelved FROM parcels WHERE label = 'P-BOLT-7215'`
  )
  expect(afterBatch.rows).toEqual([{ label: 'P-BOLT-7215', unshelved: true }])
}

// ── The criteria ─────────────────────────────────────────────────────────────

test.describe('US-TABLES-TABLE-ADVANCED-DATABASE-TRIGGERS: Database Triggers on Insert and Update', () => {
  test(
    'APP-TABLES-DATABASE-TRIGGERS-001: an app declaring a database trigger is refused on SQLite by `sovrium validate` and by a start, with the sentence of the `postgres` block, before any table is created',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the app expectRefusedOnSqlite sets up
      // WHEN: the validations and the start expectRefusedOnSqlite makes
      // THEN: the refusals expectRefusedOnSqlite asserts
      await expectRefusedOnSqlite({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-TRIGGERS-002: a `before` trigger changes the record before it is stored, on a create, an update, a batch, an upsert and an insert made by direct SQL in the database, and the API answers the record as stored',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the shop and the member expectBeforeTriggerChangesTheRecord sets up
      // WHEN: the writes expectBeforeTriggerChangesTheRecord makes
      // THEN: the stored records expectBeforeTriggerChangesTheRecord asserts
      await expectBeforeTriggerChangesTheRecord({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-TRIGGERS-003: a trigger's raised sentence refuses the write with a 400 carrying that sentence alone, cut at 500 characters, and nothing is stored, nor anything of the batch it was part of",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the shop and the member expectRaisedSentenceRefusesTheWrite sets up
      // WHEN: the refused writes expectRaisedSentenceRefusesTheWrite makes
      // THEN: the answers and stored rows expectRaisedSentenceRefusesTheWrite asserts
      await expectRaisedSentenceRefusesTheWrite({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-TRIGGERS-004: deleting a record to the trash and restoring it are updates an update trigger sees and can refuse, while an admin's permanent delete of the same record is not stopped",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the invoices expectDeletingIsAnUpdate sets up
      // WHEN: the deletions and the restore expectDeletingIsAnUpdate makes
      // THEN: the answers and stored rows expectDeletingIsAnUpdate asserts
      await expectDeletingIsAnUpdate({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-TRIGGERS-005: `sovrium validate` refuses a trigger on delete or truncate, on a table or a function the app does not declare, running a function that is not a PL/pgSQL trigger function or takes arguments or a call, and a trigger function no trigger names',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: the configs expectLoadRefusals builds
      // WHEN: each is validated for PostgreSQL
      // THEN: each refusal expectLoadRefusals asserts
      await expectLoadRefusals()
    }
  )

  test(
    "APP-TABLES-DATABASE-TRIGGERS-006: a trigger reading another table of the app, one of Sovrium's own tables or a declared function reads nothing: the write is answered 500 naming no table and no SQL, nothing is stored, and the log names the trigger",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the ledger and the probe trigger expectTriggerReadsNothingElse sets up
      // WHEN: the reading roads expectTriggerReadsNothingElse tries
      // THEN: the answers, rows and log lines expectTriggerReadsNothingElse asserts
      await expectTriggerReadsNothingElse({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-TRIGGERS-007: a trigger writing another table, updating its own table, creating a table or drawing a sequence number writes nothing: the write is answered 500 and every table is as it was',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the ledger and the probe trigger expectTriggerWritesNothing sets up
      // WHEN: the writing roads expectTriggerWritesNothing tries
      // THEN: the answers and unchanged tables expectTriggerWritesNothing asserts
      await expectTriggerWritesNothing({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-TRIGGERS-008: a failure in a trigger that is not its raised sentence, a division by zero or a field the table lacks, is the internal-error answer and never a 400 blaming the writer, and nothing is stored',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the probe trigger expectOtherFailuresAreInternalErrors boots
      // WHEN: the failing roads expectOtherFailuresAreInternalErrors tries
      // THEN: the answers and log lines expectOtherFailuresAreInternalErrors asserts
      await expectOtherFailuresAreInternalErrors({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-TRIGGERS-009: a trigger that sets a session setting, creates a temporary table or a large object refuses its own write and leaves none of it on the connection, and an advisory lock it takes is released when the write ends',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the probes on a small pool expectNothingOutlivesTheWrite boots
      // WHEN: the roads leaving state expectNothingOutlivesTheWrite tries
      // THEN: the refusals and the clean connections expectNothingOutlivesTheWrite asserts
      await expectNothingOutlivesTheWrite({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-TRIGGERS-010: a `before` trigger runs before Sovrium's own: a formula is computed from the value the trigger stored, and the creation time stays as stored whatever the trigger sets",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the order lines expectBeforeTriggerRunsFirst sets up
      // WHEN: the line expectBeforeTriggerRunsFirst creates and updates
      // THEN: the formula and creation time expectBeforeTriggerRunsFirst asserts
      await expectBeforeTriggerRunsFirst({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-TRIGGERS-011: an `after` trigger sees the record as stored, its formula included, cannot change it, and can refuse the write',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the order lines expectAfterTriggerSeesTheStoredRecord sets up
      // WHEN: the two lines expectAfterTriggerSeesTheStoredRecord adds
      // THEN: the stored line and the refusal expectAfterTriggerSeesTheStoredRecord asserts
      await expectAfterTriggerSeesTheStoredRecord({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-TRIGGERS-012: Sovrium's own upkeep does not fire a declared trigger: an account erasure sheds the person from records whose trigger refuses every update, and a formula added at a restart is filled in on such records",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the frozen expense expectUpkeepFiresNoTrigger sets up
      // WHEN: the erasure and the restart expectUpkeepFiresNoTrigger runs
      // THEN: the shed stamp and the filled formula expectUpkeepFiresNoTrigger asserts
      await expectUpkeepFiresNoTrigger({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-TRIGGERS-013: triggers follow the file across restarts: a changed body or event list applies, a renamed or removed trigger is gone with its function, role and schema, an unchanged start changes nothing, and a trigger dropped or disabled by hand is put back',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the tags expectTriggersFollowTheFile boots
      // WHEN: the restarts and hand changes expectTriggersFollowTheFile makes
      // THEN: the triggers, objects and log lines expectTriggersFollowTheFile asserts
      await expectTriggersFollowTheFile({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-TRIGGERS-014: a trigger slower than the request's statement timeout is stopped with the write, nothing is stored, and the next write answers normally",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the probes under a statement timeout expectSlowTriggerStoppedWithItsWrite boots
      // WHEN: the slow road and the write after it
      // THEN: the stopped write and the normal one expectSlowTriggerStoppedWithItsWrite asserts
      await expectSlowTriggerStoppedWithItsWrite({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-TRIGGERS-015: a database role that cannot create roles stops the start of an app declaring triggers, with the sentence saying what it needs, while the same app without triggers starts',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the database owned by a role without CREATEROLE expectCreateRoleRequired makes
      // WHEN: the two starts expectCreateRoleRequired tries
      // THEN: the refusal and the start expectCreateRoleRequired asserts
      await expectCreateRoleRequired({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-TRIGGERS-016: a trigger role given by hand a read of a table stops the start, naming the role and the table',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the tags and their trigger role expectWidenedTriggerRoleRefusesTheStart boots
      // WHEN: the grant made by hand and the starts after it
      // THEN: the refusal and the start after the revoke expectWidenedTriggerRoleRefusesTheStart asserts
      await expectWidenedTriggerRoleRefusesTheStart({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-TRIGGERS-017: a notification a trigger sends on Sovrium's own channel is dropped and logged, and starts no work, while the notifications Sovrium's own triggers send are acted on",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the articles and notes expectForgedNotificationDropped boots
      // WHEN: the article and the note it creates
      // THEN: the refinement acted on and the notification dropped expectForgedNotificationDropped asserts
      await expectForgedNotificationDropped({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-TRIGGERS-018: a record value holding quotes, a semicolon and SQL reaches the trigger as a value: it is stored as written, the trigger computes from it, and nothing else runs',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the probe trigger and the ledger expectValuesReachTheTriggerAsValues sets up
      // WHEN: the probe written with SQL in its label
      // THEN: the stored value and the untouched ledger expectValuesReachTheTriggerAsValues asserts
      await expectValuesReachTheTriggerAsValues({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-TRIGGERS-019: a trigger that sets one of Sovrium's own settings through a name it builds while it runs refuses its own write like one naming it, and later writes still fire the trigger and read neither value",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the probes on a small pool expectBuiltEngineSettingRefused boots
      // WHEN: the built-name roads expectBuiltEngineSettingRefused tries
      // THEN: the refusals and the clean later writes expectBuiltEngineSettingRefused asserts
      await expectBuiltEngineSettingRefused({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-TRIGGERS-020: a function a trigger runs is created volatile: `sovrium validate` refuses one declared stable or immutable with the sentence saying so, accepts one declared volatile or with no volatility, and the database holds every trigger function volatile',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the configs and the shop expectTriggerFunctionsAreVolatile sets up
      // WHEN: the validations and the catalogue read expectTriggerFunctionsAreVolatile makes
      // THEN: the refusals and the volatility expectTriggerFunctionsAreVolatile asserts
      await expectTriggerFunctionsAreVolatile({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-TRIGGERS-021: a failure inside a trigger on a batch deletion to the trash leaves a log line naming the trigger and the code: the log holds neither the database's message, nor a value it quotes, nor a sentence the trigger raised",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the parcels expectBatchTrashFailureLogsNameAndCodeOnly records
      // WHEN: the batch deletions to the trash expectBatchTrashFailureLogsNameAndCodeOnly makes
      // THEN: the answers, the stored parcels and the log expectBatchTrashFailureLogsNameAndCodeOnly asserts
      await expectBatchTrashFailureLogsNameAndCodeOnly({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-TRIGGERS-022: a trigger raising with the code of Sovrium's own guard is answered 500 and logged as a failure inside that trigger, by its name and code and never with its sentence, while the guard's own refusal still logs the guard's line",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the parcels expectGuardCodeRaisedByATriggerIsATriggerFailure boots
      // WHEN: the two refused writes expectGuardCodeRaisedByATriggerIsATriggerFailure makes
      // THEN: the answers and the log lines expectGuardCodeRaisedByATriggerIsATriggerFailure asserts
      await expectGuardCodeRaisedByATriggerIsATriggerFailure({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-TRIGGERS-023: a session advisory lock a trigger takes before it refuses its own write is released by the next write on that connection: no session of the server holds it afterwards',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the parcels on a small pool expectLockOfAnAbortedWriteIsReleased boots
      // WHEN: the refused write and the writes after it expectLockOfAnAbortedWriteIsReleased makes
      // THEN: the released lock expectLockOfAnAbortedWriteIsReleased asserts
      await expectLockOfAnAbortedWriteIsReleased({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-TRIGGERS-024: a trigger role given by hand a write of a table, or the right to create objects in a schema, stops the start, naming the role and what it can do',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the tags and the grants expectWriterTriggerRoleRefusesTheStart sets up
      // WHEN: the starts expectWriterTriggerRoleRefusesTheStart makes
      // THEN: the refusals and the clean start expectWriterTriggerRoleRefusesTheStart asserts
      await expectWriterTriggerRoleRefusesTheStart({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-TRIGGERS-025: an admin's permanent delete of a record is not stopped by a trigger on a table linked to it: the link is emptied and the linked record is otherwise as it was",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      // GIVEN: the shelf and the bolted parcel expectPermanentDeleteReachesNoLinkedTrigger records
      // WHEN: the permanent delete expectPermanentDeleteReachesNoLinkedTrigger makes
      // THEN: the erased shelf and the kept parcel expectPermanentDeleteReachesNoLinkedTrigger asserts
      await expectPermanentDeleteReachesNoLinkedTrigger({
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  // The file's one regression. Same-config steps are contiguous: 005 boots
  // nothing, 020 beside it validates then reads the shop's boot; the shop's one boot serves 002 to 004, 006 to
  // 008, 010, 011 and 018, and lends its address to 015; the probes on a small
  // pool serve 009, 019 and 014. The rest are starts under test: 012 (2), 013 (8),
  // 015 (2), 016 (3), 017 (1), 024 (3); the parcels' one boot, on a database
  // of its own, serves 021 to 023 and 025; 001 boots SQLite last, as no PostgreSQL
  // boot follows it. About 24 boots: every boot beyond the three shared ones is the start, the
  // database or the restart its step is about.
  test(
    'APP-TABLES-DATABASE-TRIGGERS-REGRESSION: developer declares database triggers that change and refuse records on every write, run inside a fence that reads, writes and keeps nothing else, and follow the file across starts',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      ai,
      request,
      page,
    }) => {
      const f: Fixtures = {
        startServerWithSchema,
        executeQuery,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        ai,
        request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      }

      await test.step('APP-TABLES-DATABASE-TRIGGERS-005: `sovrium validate` refuses a trigger on delete or truncate, on a table or a function the app does not declare, running a function that is not a PL/pgSQL trigger function or takes arguments or a call, and a trigger function no trigger names', async () => {
        await expectLoadRefusals()
      })

      await test.step('APP-TABLES-DATABASE-TRIGGERS-020: a function a trigger runs is created volatile: `sovrium validate` refuses one declared stable or immutable with the sentence saying so, accepts one declared volatile or with no volatility, and the database holds every trigger function volatile', async () => {
        await expectTriggerFunctionsAreVolatile(f)
      })

      await test.step('APP-TABLES-DATABASE-TRIGGERS-002: a `before` trigger changes the record before it is stored, on a create, an update, a batch, an upsert and an insert made by direct SQL in the database, and the API answers the record as stored', async () => {
        await expectBeforeTriggerChangesTheRecord(f)
      })

      await test.step("APP-TABLES-DATABASE-TRIGGERS-003: a trigger's raised sentence refuses the write with a 400 carrying that sentence alone, cut at 500 characters, and nothing is stored, nor anything of the batch it was part of", async () => {
        await expectRaisedSentenceRefusesTheWrite(f)
      })

      await test.step("APP-TABLES-DATABASE-TRIGGERS-004: deleting a record to the trash and restoring it are updates an update trigger sees and can refuse, while an admin's permanent delete of the same record is not stopped", async () => {
        await expectDeletingIsAnUpdate(f)
      })

      await test.step("APP-TABLES-DATABASE-TRIGGERS-006: a trigger reading another table of the app, one of Sovrium's own tables or a declared function reads nothing: the write is answered 500 naming no table and no SQL, nothing is stored, and the log names the trigger", async () => {
        await expectTriggerReadsNothingElse(f)
      })

      await test.step('APP-TABLES-DATABASE-TRIGGERS-007: a trigger writing another table, updating its own table, creating a table or drawing a sequence number writes nothing: the write is answered 500 and every table is as it was', async () => {
        await expectTriggerWritesNothing(f)
      })

      await test.step('APP-TABLES-DATABASE-TRIGGERS-008: a failure in a trigger that is not its raised sentence, a division by zero or a field the table lacks, is the internal-error answer and never a 400 blaming the writer, and nothing is stored', async () => {
        await expectOtherFailuresAreInternalErrors(f)
      })

      await test.step("APP-TABLES-DATABASE-TRIGGERS-010: a `before` trigger runs before Sovrium's own: a formula is computed from the value the trigger stored, and the creation time stays as stored whatever the trigger sets", async () => {
        await expectBeforeTriggerRunsFirst(f)
      })

      await test.step('APP-TABLES-DATABASE-TRIGGERS-011: an `after` trigger sees the record as stored, its formula included, cannot change it, and can refuse the write', async () => {
        await expectAfterTriggerSeesTheStoredRecord(f)
      })

      await test.step('APP-TABLES-DATABASE-TRIGGERS-018: a record value holding quotes, a semicolon and SQL reaches the trigger as a value: it is stored as written, the trigger computes from it, and nothing else runs', async () => {
        await expectValuesReachTheTriggerAsValues(f)
      })

      await test.step('APP-TABLES-DATABASE-TRIGGERS-015: a database role that cannot create roles stops the start of an app declaring triggers, with the sentence saying what it needs, while the same app without triggers starts', async () => {
        await expectCreateRoleRequired(f)
      })

      await test.step('APP-TABLES-DATABASE-TRIGGERS-009: a trigger that sets a session setting, creates a temporary table or a large object refuses its own write and leaves none of it on the connection, and an advisory lock it takes is released when the write ends', async () => {
        await expectNothingOutlivesTheWrite(f)
      })

      await test.step("APP-TABLES-DATABASE-TRIGGERS-019: a trigger that sets one of Sovrium's own settings through a name it builds while it runs refuses its own write like one naming it, and later writes still fire the trigger and read neither value", async () => {
        await expectBuiltEngineSettingRefused(f)
      })

      await test.step("APP-TABLES-DATABASE-TRIGGERS-014: a trigger slower than the request's statement timeout is stopped with the write, nothing is stored, and the next write answers normally", async () => {
        await expectSlowTriggerStoppedWithItsWrite(f)
      })

      await test.step("APP-TABLES-DATABASE-TRIGGERS-012: Sovrium's own upkeep does not fire a declared trigger: an account erasure sheds the person from records whose trigger refuses every update, and a formula added at a restart is filled in on such records", async () => {
        await expectUpkeepFiresNoTrigger(f)
      })

      await test.step('APP-TABLES-DATABASE-TRIGGERS-013: triggers follow the file across restarts: a changed body or event list applies, a renamed or removed trigger is gone with its function, role and schema, an unchanged start changes nothing, and a trigger dropped or disabled by hand is put back', async () => {
        await expectTriggersFollowTheFile(f)
      })

      await test.step('APP-TABLES-DATABASE-TRIGGERS-016: a trigger role given by hand a read of a table stops the start, naming the role and the table', async () => {
        await expectWidenedTriggerRoleRefusesTheStart(f)
      })

      await test.step("APP-TABLES-DATABASE-TRIGGERS-017: a notification a trigger sends on Sovrium's own channel is dropped and logged, and starts no work, while the notifications Sovrium's own triggers send are acted on", async () => {
        await expectForgedNotificationDropped(f)
      })

      await test.step("APP-TABLES-DATABASE-TRIGGERS-021: a failure inside a trigger on a batch deletion to the trash leaves a log line naming the trigger and the code: the log holds neither the database's message, nor a value it quotes, nor a sentence the trigger raised", async () => {
        await expectBatchTrashFailureLogsNameAndCodeOnly(f)
      })

      await test.step("APP-TABLES-DATABASE-TRIGGERS-022: a trigger raising with the code of Sovrium's own guard is answered 500 and logged as a failure inside that trigger, by its name and code and never with its sentence, while the guard's own refusal still logs the guard's line", async () => {
        await expectGuardCodeRaisedByATriggerIsATriggerFailure(f)
      })

      await test.step('APP-TABLES-DATABASE-TRIGGERS-023: a session advisory lock a trigger takes before it refuses its own write is released by the next write on that connection: no session of the server holds it afterwards', async () => {
        await expectLockOfAnAbortedWriteIsReleased(f)
      })

      await test.step("APP-TABLES-DATABASE-TRIGGERS-025: an admin's permanent delete of a record is not stopped by a trigger on a table linked to it: the link is emptied and the linked record is otherwise as it was", async () => {
        await expectPermanentDeleteReachesNoLinkedTrigger(f)
      })

      await test.step('APP-TABLES-DATABASE-TRIGGERS-024: a trigger role given by hand a write of a table, or the right to create objects in a schema, stops the start, naming the role and what it can do', async () => {
        await expectWriterTriggerRoleRefusesTheStart(f)
      })

      await test.step('APP-TABLES-DATABASE-TRIGGERS-001: an app declaring a database trigger is refused on SQLite by `sovrium validate` and by a start, with the sentence of the `postgres` block, before any table is created', async () => {
        await expectRefusedOnSqlite(f)
      })
    }
  )
})
