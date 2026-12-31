/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import type { MockServer } from '@/specs/fixtures/mock-server'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for secrets declared in the `postgres` block and read by the
 * database functions of the roles they list.
 *
 * Source: src/domain/models/app/postgres/secrets/secret.ts
 *
 * A secret names an `env` variable; each call made for a role the secret
 * lists reads the value as the setting `sovrium_secret.<name>`, handed to the
 * call's own transaction, and a call for any other role reads an empty
 * string. A secret marked `triggers: true` is also handed to the database
 * triggers of a write the records API makes for a caller of a listed role;
 * every other write reads no value. Nothing of the value is stored in the
 * database.
 *
 * Each criterion's body is an `expect…` function so the file's one
 * regression runs the same body as a step. The call and write criteria (002
 * to 008, 012 to 020) boot one config, `SECRETS_APP`, spawned (several read
 * the server's output), with `reuseIfSame`; 010
 * boots a spawned server reading a secret store on the mock server; 011's
 * subject is a restart, so it boots its own, the first on a fresh database;
 * 021 boots a spawned server on a two-connection pool, on a fresh database.
 * 001, 009 and 022 only validate.
 */

type Fixtures = Pick<
  ServerFixtures,
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedMember'
  | 'createAuthenticatedAdmin'
  | 'serverOutput'
> & { readonly request: APIRequestContext; readonly people: People }

type StoreFixtures = Fixtures & { readonly mockServer: MockServer }

/** The fixtures of the criteria that also mint an API key or talk to the MCP server. */
type KeyFixtures = Fixtures & Pick<ServerFixtures, 'createApiKey'>
type ToolFixtures = KeyFixtures & Pick<ServerFixtures, 'mcpClient'>

type Query = ServerFixtures['executeQuery']

/** A config as the server fixture takes it, and the parts of it this file builds. */
type AppConfig = Parameters<ServerFixtures['startServerWithSchema']>[0]
type PostgresConfig = NonNullable<AppConfig['postgres']>
type FunctionConfig = NonNullable<PostgresConfig['functions']>[number]
type SecretConfig = NonNullable<PostgresConfig['secrets']>[number]
type EnvConfig = NonNullable<AppConfig['env']>[number]

// ── People ───────────────────────────────────────────────────────────────────

type Person = 'member' | 'admin'

interface People {
  /** Act as this person from now on: signed in once, her session kept and handed back. */
  readonly as: (who: Person) => Promise<void>
  /** Act as a signed-out visitor from now on. */
  readonly out: () => Promise<void>
}

const PASSWORD = 'Pass1234!'

/**
 * Each person signed in ONCE per database, her session kept and handed back
 * on every switch, so the call criteria share one boot and stay under the
 * per-address sign-in limit. `domain` keeps the addresses of a fresh database
 * apart from those of the shared one.
 */
const keptPeople = (
  page: Page,
  create: Pick<ServerFixtures, 'createAuthenticatedMember' | 'createAuthenticatedAdmin'>,
  domain = 'depot.test'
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
      const account = { email: `${who}@${domain}`, password: PASSWORD }
      if (who === 'member') await create.createAuthenticatedMember(account)
      if (who === 'admin') await create.createAuthenticatedAdmin(account)
      kept.set(who, await page.context().cookies())
    },
    out: async () => {
      await page.context().clearCookies()
    },
  }
}

// ── The depot ────────────────────────────────────────────────────────────────

/** The delivery partner's signing key, as the operator's environment holds it. */
const DELIVERY_KEY = 'dlv_live_7Qm2v9XkPz4rT1sW8nB'

/** The same key after the operator rotated it. */
const ROTATED_KEY = 'dlv_live_R0tat3dK3yQx26mVh'

/** The key as the secret store holds it, then after a rotation in the store. */
const STORED_KEY = 'dlv_store_5bH8cN1qL6eWj3Tz'
const STORED_ROTATED_KEY = 'dlv_store_Zp4kD9wS2mR7vYc'

/** The token the operator gives the server to read Vault. */
const VAULT_OPERATOR_TOKEN = 'hvs.depot-operator-0042'

/** The courier's sealing key, which the deliveries trigger reads on members' writes. */
const SEAL_KEY = 'crr_seal_9Lw4tQ7bVn2Xk5Hd'

/** What the deliveries trigger stores when its write reads no sealing key. */
const UNSEALED = 'unsealed'

/** The seal of a delivery: the sealing key and the note, digested. */
const sealFor = (key: string, note: string): string =>
  createHash('sha256').update(`${key}:${note}`, 'utf8').digest('hex')

/** The environment holding the sealing key, given to every boot of the depot. */
const SEAL_ENV = { COURIER_SEAL_KEY: SEAL_KEY } as const

/** The order the delivery links are made for. */
const ORDER_REF = 'SO-1042'

/** The token a delivery partner checks: the key and the order, digested. */
const tokenFor = (key: string, order: string): string =>
  createHash('sha256').update(`${key}:${order}`, 'utf8').digest('hex')

/** What `delivery_token` answers a caller whose role reads no key. */
const NO_KEY = 'no key for this role'

/** The sentence a validate or a start prints for a `postgres` block on SQLite. */
const NEEDS_POSTGRES =
  'This app declares a postgres block, which needs a PostgreSQL database: set DATABASE_URL to one, or remove the block.'

/** A PostgreSQL address for `sovrium validate`, which dials nothing (port 9 is closed). */
const POSTGRES_URL_NEVER_DIALLED = 'postgresql://sovrium:sovrium@127.0.0.1:9/never_dialled'

/** The line the trigger guard leaves when a trigger kept something past its write. */
const KEPT_SOMETHING =
  'A database trigger of "deliveries" kept something past the write (a session setting, a temporary table, a large object or an advisory lock): the write was refused and nothing was stored.'

/** The variable the key comes from, read from the environment. */
const KEY_FROM_ENV: EnvConfig = { key: 'DELIVERY_SIGNING_KEY' }

/** The same variable, read from the secret store. */
const KEY_FROM_STORE: EnvConfig = {
  key: 'DELIVERY_SIGNING_KEY',
  fromStore: 'shipping/partner#signingKey',
}

/** The sealing key's variable, read from the environment. */
const SEAL_FROM_ENV: EnvConfig = { key: 'COURIER_SEAL_KEY' }

/** The key, read by members' calls. */
const DELIVERY_SECRET: SecretConfig = {
  name: 'delivery_key',
  env: 'DELIVERY_SIGNING_KEY',
  roles: ['member'],
}

/** The sealing key, read by members' calls and by the triggers of members' records API writes. */
const SEAL_SECRET: SecretConfig = {
  name: 'seal_key',
  env: 'COURIER_SEAL_KEY',
  roles: ['member'],
  triggers: true,
}

/** A function called by admins and members, in PL/pgSQL unless it says otherwise. */
const called = (
  name: string,
  returns: FunctionConfig['returns'],
  body: string,
  extra: Partial<FunctionConfig> = {}
): FunctionConfig => ({
  name,
  returns,
  language: 'plpgsql',
  body,
  call: ['admin', 'member'],
  ...extra,
})

/** The link token for an order, from the key, or a sentence when the caller reads none. */
const DELIVERY_TOKEN = called(
  'delivery_token',
  'text',
  [
    'DECLARE',
    "  signing_key text := coalesce(current_setting('sovrium_secret.delivery_key', true), '');",
    'BEGIN',
    `  IF signing_key = '' THEN RETURN '${NO_KEY}'; END IF;`,
    "  RETURN encode(sha256(convert_to(signing_key || ':' || order_ref, 'UTF8')), 'hex');",
    'END',
  ].join('\n'),
  { arguments: [{ name: 'order_ref', type: 'text' }] }
)

/** The setting itself, `unset` when no call set it. */
const KEY_ITSELF = called(
  'delivery_key_itself',
  'text',
  "SELECT coalesce(current_setting('sovrium_secret.delivery_key', true), 'unset')",
  { language: 'sql' }
)

/** A helper no role calls, signing with whatever key the call reads. */
const SIGN_WITH_KEY: FunctionConfig = {
  name: 'sign_with_key',
  arguments: [{ name: 'payload', type: 'text' }],
  returns: 'text',
  language: 'sql',
  body: "SELECT encode(sha256(convert_to(coalesce(current_setting('sovrium_secret.delivery_key', true), '') || ':' || payload, 'UTF8')), 'hex')",
}

/** A called function that signs through the helper. */
const SIGNED_VIA_HELPER = called('signed_via_helper', 'text', 'SELECT sign_with_key(order_ref)', {
  language: 'sql',
  arguments: [{ name: 'order_ref', type: 'text' }],
})

/** Reads the key as a number, which it is not: a failure on the value. */
const KEY_AS_NUMBER = called(
  'key_as_number',
  'integer',
  "SELECT current_setting('sovrium_secret.delivery_key')::integer",
  { language: 'sql', call: ['member'] }
)

/** Raises a sentence holding the key. */
const RAISE_KEY = called(
  'raise_key',
  'text',
  "BEGIN RAISE EXCEPTION 'The key is %', current_setting('sovrium_secret.delivery_key'); END",
  { call: ['member'] }
)

/** Raises a notice and a warning holding the key, then answers. */
const NOTICE_KEY = called(
  'notice_key',
  'text',
  [
    'BEGIN',
    "  RAISE NOTICE 'notice %', current_setting('sovrium_secret.delivery_key');",
    "  RAISE WARNING 'warning %', current_setting('sovrium_secret.delivery_key');",
    "  RETURN 'noticed';",
    'END',
  ].join('\n'),
  { call: ['member'] }
)

/** Copies the key into session settings, its own name included, and says which connection. */
const KEEP_KEY = called(
  'keep_key',
  'integer',
  [
    'BEGIN',
    "  PERFORM set_config('app.kept_key', current_setting('sovrium_secret.delivery_key'), false);",
    "  PERFORM set_config('sovrium_secret.delivery_key', current_setting('sovrium_secret.delivery_key'), false);",
    '  RETURN pg_backend_pid();',
    'END',
  ].join('\n'),
  { call: ['member'] }
)

/** What a call's connection holds under the two names, and which connection it is. */
const READ_KEPT = called(
  'read_kept',
  'jsonb',
  "BEGIN RETURN jsonb_build_object('pid', pg_backend_pid(), 'kept', coalesce(current_setting('app.kept_key', true), ''), 'secret', coalesce(current_setting('sovrium_secret.delivery_key', true), '')); END"
)

/**
 * The trigger on deliveries: it records what a write reads under the
 * secret's name, and on a note of `keep` sets that name for its session. Both
 * names are built while it runs, so no reading of its body finds them.
 */
const NOTE_DELIVERY: FunctionConfig = {
  name: 'note_delivery',
  returns: 'trigger',
  language: 'plpgsql',
  body: [
    'BEGIN',
    "  IF NEW.note = 'keep' THEN",
    "    PERFORM set_config('sovrium_secret.' || 'delivery' || '_key', 'planted-by-a-trigger', false);",
    '  END IF;',
    "  NEW.seen := coalesce(current_setting('sovrium_secret.' || 'delivery' || '_key', true), 'nothing');",
    '  RETURN NEW;',
    'END',
  ].join('\n'),
}

/**
 * The second trigger on deliveries: it seals each delivery with the sealing
 * key its write reads, notes which connection the write ran on, and on a few
 * notes acts on the key: `reveal` raises a sentence holding it, `as number`
 * fails on it, `stash` copies it into the session under its own name.
 */
const SEAL_DELIVERY: FunctionConfig = {
  name: 'seal_delivery',
  returns: 'trigger',
  language: 'plpgsql',
  body: [
    'DECLARE',
    "  seal_key text := coalesce(current_setting('sovrium_secret.seal_key', true), '');",
    'BEGIN',
    "  IF NEW.note = 'reveal' THEN RAISE EXCEPTION 'The seal key is \"%\"', seal_key; END IF;",
    "  IF NEW.note = 'as number' THEN PERFORM seal_key::integer; END IF;",
    "  IF NEW.note = 'stash' THEN PERFORM set_config('sovrium_secret.seal_key', seal_key, false); END IF;",
    `  NEW.seal := CASE WHEN seal_key = '' THEN '${UNSEALED}' ELSE encode(sha256(convert_to(seal_key || ':' || NEW.note, 'UTF8')), 'hex') END;`,
    '  NEW.connection := pg_backend_pid();',
    '  RETURN NEW;',
    'END',
  ].join('\n'),
}

const FUNCTIONS = [
  DELIVERY_TOKEN,
  KEY_ITSELF,
  SIGN_WITH_KEY,
  SIGNED_VIA_HELPER,
  KEY_AS_NUMBER,
  RAISE_KEY,
  NOTICE_KEY,
  KEEP_KEY,
  READ_KEPT,
  NOTE_DELIVERY,
  SEAL_DELIVERY,
] as const

/**
 * The depot: orders and deliveries, the functions and triggers above, a form
 * and two automations writing deliveries, and the secrets given.
 */
const depotApp = (
  secrets: readonly SecretConfig[] | undefined,
  env: readonly EnvConfig[] = [KEY_FROM_ENV, SEAL_FROM_ENV]
): AppConfig => ({
  name: 'depot-secrets',
  auth: MCP_AUTH,
  env,
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text', required: true }],
      permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
    },
    {
      id: 2,
      name: 'deliveries',
      fields: [
        { id: 1, name: 'note', type: 'single-line-text', required: true },
        { id: 2, name: 'seen', type: 'single-line-text' },
        { id: 3, name: 'seal', type: 'single-line-text' },
        { id: 4, name: 'connection', type: 'integer' },
      ],
      permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'log-delivery',
      title: 'Log a delivery',
      submitTo: { table: 'deliveries' },
      fields: [{ kind: 'table-field', column: 'note', label: 'Note', required: true }],
    },
  ],
  automations: [
    {
      name: 'log-by-hand',
      trigger: { type: 'manual', label: 'Log a delivery by hand', requiredRole: 'member' },
      actions: [
        {
          name: 'log',
          type: 'record',
          operator: 'create',
          props: { table: 'deliveries', data: { note: 'By hand' } },
        },
      ],
    },
    {
      name: 'log-on-order',
      trigger: { type: 'record', table: 'orders', events: ['create'] },
      actions: [
        {
          name: 'log',
          type: 'record',
          operator: 'create',
          props: { table: 'deliveries', data: { note: 'On order' } },
        },
      ],
    },
  ],
  postgres: {
    functions: FUNCTIONS,
    triggers: [
      {
        name: 'deliveries_note',
        table: 'deliveries',
        timing: 'before',
        events: ['insert'],
        function: 'note_delivery',
      },
      {
        name: 'deliveries_seal',
        table: 'deliveries',
        timing: 'before',
        events: ['insert'],
        function: 'seal_delivery',
      },
    ],
    ...(secrets === undefined ? {} : { secrets }),
  },
})

/** The one config every call and write criterion boots, so the regression boots it once. */
const SECRETS_APP = depotApp([DELIVERY_SECRET, SEAL_SECRET])

/** The environment of that boot: both keys, and the MCP server on. */
const SECRETS_ENV = {
  DELIVERY_SIGNING_KEY: DELIVERY_KEY,
  ...SEAL_ENV,
  MCP_ENABLED: 'true',
} as const

/**
 * Boot the call config with the keys in the environment (reusing a running
 * one), spawned: several criteria read the server's output, which only a
 * spawned server has.
 */
const bootSecrets = async (f: Fixtures): Promise<void> => {
  await f.startServerWithSchema(SECRETS_APP, {
    env: SECRETS_ENV,
    reuseIfSame: true,
    mode: 'spawn',
  })
}

/** Call one declared function over HTTP with its arguments by name. */
const callFunction = (
  request: APIRequestContext,
  name: string,
  args: Record<string, unknown> = {}
): Promise<APIResponse> =>
  request.post(`/api/database-functions/${name}`, { data: args, timeout: 10_000 })

/** The `result` of a call that must answer 200. */
const resultOf = async (
  request: APIRequestContext,
  name: string,
  args: Record<string, unknown> = {}
): Promise<unknown> => {
  const response = await callFunction(request, name, args)
  expect(response.status(), name).toBe(200)
  return ((await response.json()) as { result: unknown }).result
}

/** The message of a refusal the API answered. */
const messageOf = async (response: APIResponse): Promise<string> =>
  String(((await response.json()) as { message?: unknown }).message)

/** One number a query returns under `n`. */
const countOf = async (executeQuery: Query, query: string, params: unknown[] = []) =>
  Number((await executeQuery(query, params)).rows[0]?.['n'])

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

/** Validate for PostgreSQL, expecting the refusal sentence. */
const refusedWith = async (app: AppConfig, sentence: string): Promise<void> => {
  const validated = await validateConfig(app, { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED })
  expect(validated.exitCode, sentence).not.toBe(0)
  expect(validated.output).toContain(sentence)
}

/** Validate for PostgreSQL, expecting success. */
const validates = async (app: AppConfig): Promise<void> => {
  const validated = await validateConfig(app, { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED })
  expect(validated.output).not.toContain('postgres.secrets')
  expect(validated.exitCode).toBe(0)
}

/** Create one delivery through the API. */
const createDelivery = (request: APIRequestContext, note: string) =>
  request.post('/api/tables/deliveries/records', { data: { fields: { note } } })

/** The fields of a record the API answered. */
const fieldsOf = async (response: APIResponse): Promise<Record<string, unknown>> =>
  ((await response.json()) as { fields: Record<string, unknown> }).fields

/** The seal stored on the one delivery with this note, once it exists. */
const storedSeal = async (executeQuery: Query, note: string): Promise<string> => {
  await expect
    .poll(() =>
      countOf(executeQuery, `SELECT count(*)::int AS n FROM deliveries WHERE note = $1`, [note])
    )
    .toBe(1)
  const rows = await executeQuery(`SELECT seal FROM deliveries WHERE note = $1`, [note])
  return String(rows.rows[0]?.['seal'])
}

/** How many tables of the database, Sovrium's own included, hold this text anywhere. */
const tablesHolding = (executeQuery: Query, needle: string) =>
  countOf(
    executeQuery,
    `SELECT count(*)::int AS n FROM information_schema.tables t
      WHERE t.table_type = 'BASE TABLE'
        AND t.table_schema NOT IN ('pg_catalog', 'information_schema')
        AND strpos(query_to_xml(format('SELECT * FROM %I.%I', t.table_schema, t.table_name), true, false, '')::text, $1) > 0`,
    [needle]
  )

// ── 001 ──────────────────────────────────────────────────────────────────────

const expectRefusedOnSqlite = async (): Promise<void> => {
  // GIVEN: the depot declaring its delivery key
  // WHEN: it is validated for SQLite and for PostgreSQL
  const onSqlite = await validateConfig(SECRETS_APP, {})
  const onPostgres = await validateConfig(SECRETS_APP, { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED })

  // THEN: SQLite is refused with the block's sentence, PostgreSQL validates (control)
  expect(onSqlite.exitCode).not.toBe(0)
  expect(onSqlite.output).toContain(NEEDS_POSTGRES)
  expect(onPostgres.exitCode).toBe(0)
  expect(onPostgres.output).not.toContain(NEEDS_POSTGRES)
}

// ── 002 ──────────────────────────────────────────────────────────────────────

const expectListedRoleReadsTheKey = async (f: Fixtures): Promise<void> => {
  // GIVEN: the depot with the key in the environment, read by members' calls
  await bootSecrets(f)
  await f.people.as('member')

  // WHEN: a member asks for the delivery link token of an order
  const token = await resultOf(f.request, 'delivery_token', { order_ref: ORDER_REF })

  // THEN: the token is the digest of the environment's key and the order
  expect(token).toBe(tokenFor(DELIVERY_KEY, ORDER_REF))
  expect(token).not.toBe(tokenFor('', ORDER_REF))

  // WHEN: she asks for another order
  // THEN: the token follows the order, from the same key
  expect(await resultOf(f.request, 'delivery_token', { order_ref: 'SO-2077' })).toBe(
    tokenFor(DELIVERY_KEY, 'SO-2077')
  )
}

// ── 003 ──────────────────────────────────────────────────────────────────────

const expectUnlistedRoleReadsEmpty = async (f: Fixtures): Promise<void> => {
  // GIVEN: the depot, whose key only members' calls read
  await bootSecrets(f)

  // WHEN: an admin calls the same function, and the one reading the setting
  await f.people.as('admin')
  const token = await resultOf(f.request, 'delivery_token', { order_ref: ORDER_REF })
  const itself = await resultOf(f.request, 'delivery_key_itself')

  // THEN: her call reads an empty string under the secret's name: set, and empty
  expect(token).toBe(NO_KEY)
  expect(itself).toBe('')

  // WHEN: a member calls them right after (control)
  await f.people.as('member')
  // THEN: hers reads the key
  expect(await resultOf(f.request, 'delivery_token', { order_ref: ORDER_REF })).toBe(
    tokenFor(DELIVERY_KEY, ORDER_REF)
  )
}

// ── 004 ──────────────────────────────────────────────────────────────────────

const expectHelperReadsTheCallersKey = async (f: Fixtures): Promise<void> => {
  // GIVEN: a helper no role calls, signing with the key, and a called function using it
  await bootSecrets(f)

  // WHEN: a member's call reaches the helper
  await f.people.as('member')
  const signed = await resultOf(f.request, 'signed_via_helper', { order_ref: ORDER_REF })
  // THEN: the helper read the key of her call
  expect(signed).toBe(tokenFor(DELIVERY_KEY, ORDER_REF))

  // WHEN: an admin's call reaches it
  await f.people.as('admin')
  const unsigned = await resultOf(f.request, 'signed_via_helper', { order_ref: ORDER_REF })
  // THEN: the helper read the empty string of hers
  expect(unsigned).toBe(tokenFor('', ORDER_REF))
}

// ── 005 ──────────────────────────────────────────────────────────────────────

const expectReturnedValueGoesToListedCaller = async (f: Fixtures): Promise<void> => {
  // GIVEN: a function returning the setting itself, called by admins and members
  await bootSecrets(f)

  // WHEN: a member calls it
  await f.people.as('member')
  // THEN: she receives the key: listing her role grants what its functions compute, the key included
  expect(await resultOf(f.request, 'delivery_key_itself')).toBe(DELIVERY_KEY)

  // WHEN: an admin calls it
  await f.people.as('admin')
  // THEN: she receives an empty string
  expect(await resultOf(f.request, 'delivery_key_itself')).toBe('')
}

// ── 006 ──────────────────────────────────────────────────────────────────────

const expectNothingStored = async (f: Fixtures): Promise<void> => {
  // GIVEN: the depot, a member's call that read the key (so it was in play),
  // and an order whose reference is a marker the scan must find (control)
  await bootSecrets(f)
  await f.people.as('member')
  expect(await resultOf(f.request, 'delivery_key_itself')).toBe(DELIVERY_KEY)
  await f.executeQuery(`INSERT INTO orders (reference) VALUES ('SO-SCAN-CONTROL-77')`)

  // WHEN: every table of the database, Sovrium's own included, is read in full
  // THEN: the marker is found, and the key is in no table
  expect(await tablesHolding(f.executeQuery, 'SO-SCAN-CONTROL-77')).toBeGreaterThan(0)
  expect(await tablesHolding(f.executeQuery, DELIVERY_KEY)).toBe(0)

  // WHEN: the functions' text is read
  // THEN: it names the setting (control) and never holds the key
  expect(
    await countOf(
      f.executeQuery,
      `SELECT count(*)::int AS n FROM pg_proc WHERE strpos(prosrc, 'sovrium_secret.delivery_key') > 0`
    )
  ).toBeGreaterThan(0)
  expect(
    await countOf(
      f.executeQuery,
      `SELECT count(*)::int AS n FROM pg_proc WHERE strpos(prosrc, $1) > 0`,
      [DELIVERY_KEY]
    )
  ).toBe(0)

  // WHEN: the settings stored for roles and databases are read
  // THEN: none holds the key
  expect(
    await countOf(
      f.executeQuery,
      `SELECT count(*)::int AS n FROM pg_db_role_setting WHERE strpos(array_to_string(setconfig, ','), $1) > 0`,
      [DELIVERY_KEY]
    )
  ).toBe(0)

  // WHEN: another session of the database reads the secret's name
  const elsewhere = await f.executeQuery(
    `SELECT current_setting('sovrium_secret.delivery_key', true) AS value`
  )
  // THEN: it reads nothing
  expect(elsewhere.rows[0]?.['value'] ?? null).toBeNull()
}

// ── 007 ──────────────────────────────────────────────────────────────────────

const expectNotInErrorsOrLogs = async (f: Fixtures): Promise<void> => {
  // GIVEN: the depot and a member
  await bootSecrets(f)
  await f.people.as('member')

  // WHEN: a function fails on the key (it reads it as a number)
  const failed = await callFunction(f.request, 'key_as_number')
  // THEN: the internal-error answer, holding neither the key nor the database's message
  expect(failed.status()).toBe(500)
  const failedBody = await failed.text()
  expect(failedBody).not.toContain(DELIVERY_KEY)
  expect(failedBody).not.toMatch(/invalid input syntax|integer/i)

  // WHEN: a function raises a sentence holding the key
  const raised = await callFunction(f.request, 'raise_key')
  // THEN: the sentence reaches her, the caller of a listed role, as the function wrote it
  expect(raised.status()).toBe(400)
  expect(await messageOf(raised)).toBe(`The key is ${DELIVERY_KEY}`)

  // WHEN: a function raises a notice and a warning holding the key, and answers
  // THEN: the call answers normally
  expect(await resultOf(f.request, 'notice_key')).toBe('noticed')

  // WHEN: a member's call answers normally (control: the key was in play)
  expect(await resultOf(f.request, 'delivery_token', { order_ref: ORDER_REF })).toBe(
    tokenFor(DELIVERY_KEY, ORDER_REF)
  )
  // THEN: the server's output, for the whole boot, never holds the key
  expect(f.serverOutput()).not.toContain(DELIVERY_KEY)
}

// ── 008 ──────────────────────────────────────────────────────────────────────

const expectAdminReadsNameNotValue = async (f: Fixtures): Promise<void> => {
  // GIVEN: the depot, and a member's call that read the key (so it was in play)
  await bootSecrets(f)
  await f.people.as('member')
  expect(await resultOf(f.request, 'delivery_key_itself')).toBe(DELIVERY_KEY)

  // WHEN: an admin reads the environment and the configuration through the admin API
  await f.people.as('admin')
  const env = await f.request.get('/api/admin/env')
  const reflection = await f.request.get('/api/admin/config/reflection')

  // THEN: the environment names the variable, and neither read holds the key
  expect(env.status()).toBe(200)
  const envText = await env.text()
  expect(envText).toContain('DELIVERY_SIGNING_KEY')
  expect(envText).not.toContain(DELIVERY_KEY)
  expect(reflection.status()).toBe(200)
  expect(await reflection.text()).not.toContain(DELIVERY_KEY)
}

// ── 009 ──────────────────────────────────────────────────────────────────────

const expectLoadRefusals = async (): Promise<void> => {
  // GIVEN: the depot as it should be, read from the environment or from the store
  // WHEN: each is validated
  // THEN: each validates (controls)
  await validates(SECRETS_APP)
  await validates(depotApp([DELIVERY_SECRET], [KEY_FROM_STORE]))
  await validates(depotApp([{ ...DELIVERY_SECRET, roles: 'authenticated' }]))
  await validates(
    depotApp([DELIVERY_SECRET], [{ ...KEY_FROM_ENV, required: false, default: 'dlv_test_default' }])
  )

  // GIVEN: a secret naming a variable env does not declare
  // WHEN: it is validated
  // THEN: it is refused naming the secret and the variable
  await refusedWith(
    depotApp([{ ...DELIVERY_SECRET, env: 'PARTNER_SIGNING_KEY' }]),
    'postgres.secrets: the secret "delivery_key" reads PARTNER_SIGNING_KEY, which env does not declare.'
  )

  // GIVEN: a secret naming a variable that may be unset
  // WHEN: it is validated
  // THEN: it is refused, saying a secret always has a value
  await refusedWith(
    depotApp([DELIVERY_SECRET], [{ ...KEY_FROM_ENV, required: false }]),
    'postgres.secrets: the secret "delivery_key" reads DELIVERY_SIGNING_KEY, which may be unset: a secret read from SQL always has a value. Remove required: false, or give it a default.'
  )

  // GIVEN: secrets naming variables Sovrium reads for its own access
  // WHEN: each is validated
  // THEN: each is refused
  for (const key of ['SOVRIUM_ENCRYPTION_KEY', 'VAULT_TOKEN', 'DATABASE_URL']) {
    await refusedWith(
      depotApp([{ ...DELIVERY_SECRET, env: key }], [{ key }]),
      `postgres.secrets: the secret "delivery_key" reads ${key}, which Sovrium reads for its own access: a secret for SQL is a variable of the app's own.`
    )
  }

  // GIVEN: a secret naming a role the app does not declare, and one naming a role that calls no function
  // WHEN: each is validated
  // THEN: each is refused naming the role
  await refusedWith(
    depotApp([{ ...DELIVERY_SECRET, roles: ['courier'] }]),
    'postgres.secrets: the secret "delivery_key" names the role "courier", which this app does not declare.'
  )
  await refusedWith(
    depotApp([{ ...DELIVERY_SECRET, roles: ['member', 'viewer'] }]),
    'postgres.secrets: the secret "delivery_key" names the role "viewer", which calls no database function: list a role that some function\'s call names.'
  )

  // GIVEN: a secret with a name in capitals, and a name declared twice
  // WHEN: each is validated
  // THEN: each is refused with its sentence
  await refusedWith(
    depotApp([{ ...DELIVERY_SECRET, name: 'DeliveryKey' }]),
    '"DeliveryKey" cannot name a secret: a secret name is a lower-case letter or underscore, then up to 62 lower-case letters, digits or underscores.'
  )
  await refusedWith(
    depotApp([DELIVERY_SECRET, { ...DELIVERY_SECRET, roles: ['admin'] }]),
    'postgres.secrets declares "delivery_key" twice'
  )
}

// ── 010 ──────────────────────────────────────────────────────────────────────

/** The environment pointing the server at the mock server's Vault, read on every call. */
const vaultEnv = (mockServer: MockServer): Record<string, string> => ({
  SECRETS_PROVIDER: 'vault',
  VAULT_ADDR: mockServer.getApiUrl('vault'),
  VAULT_TOKEN: VAULT_OPERATOR_TOKEN,
  SECRETS_CACHE_SECONDS: '0',
})

const expectStoreFollowedWithoutRestart = async (f: StoreFixtures): Promise<void> => {
  // GIVEN: Vault holding the key, then a rotated key, then no key at all,
  // each answered once in that order; and the depot reading the key from the store
  const vaultPath = 'vault/v1/secret/data/shipping/partner'
  await f.mockServer.seedResponse(vaultPath, { data: { data: { signingKey: STORED_KEY } } }, 200, {
    once: true,
  })
  await f.mockServer.seedResponse(
    vaultPath,
    { data: { data: { signingKey: STORED_ROTATED_KEY } } },
    200,
    { once: true }
  )
  await f.mockServer.seedResponse(vaultPath, { data: { data: { owner: 'shipping' } } })
  await f.startServerWithSchema(depotApp([DELIVERY_SECRET], [KEY_FROM_STORE]), {
    mode: 'spawn',
    freshDatabase: true,
    env: { ...vaultEnv(f.mockServer), ...SEAL_ENV },
  })
  await f.people.as('member')

  // WHEN: a member calls, then calls again after the store's key was rotated
  const first = await resultOf(f.request, 'delivery_token', { order_ref: ORDER_REF })
  const second = await resultOf(f.request, 'delivery_token', { order_ref: ORDER_REF })

  // THEN: each call read the store's key of its moment, with no restart
  expect(first).toBe(tokenFor(STORED_KEY, ORDER_REF))
  expect(second).toBe(tokenFor(STORED_ROTATED_KEY, ORDER_REF))

  // WHEN: the store holds no such key, and she calls again
  const refused = await callFunction(f.request, 'delivery_token', { order_ref: ORDER_REF })

  // THEN: the call is the internal-error answer, naming neither the secret nor the store
  expect(refused.status()).toBe(500)
  const refusedBody = await refused.text()
  expect(refusedBody).not.toContain('delivery_key')
  expect(refusedBody).not.toContain('shipping/partner')
  // THEN: the log names the secret, and never the operator's token nor a key
  await expect
    .poll(() =>
      f
        .serverOutput()
        .includes(
          'The secret "delivery_key" of the database functions could not be read from the secret store:'
        )
    )
    .toBe(true)
  expect(f.serverOutput()).not.toContain(VAULT_OPERATOR_TOKEN)
  expect(f.serverOutput()).not.toContain(STORED_KEY)
  expect(f.serverOutput()).not.toContain(STORED_ROTATED_KEY)

  // WHEN: an admin calls, whose role the secret does not list
  await f.people.as('admin')
  // THEN: her call is answered, the store not being asked for her
  expect(await resultOf(f.request, 'delivery_token', { order_ref: ORDER_REF })).toBe(NO_KEY)
}

// ── 011 ──────────────────────────────────────────────────────────────────────

const expectRestartsFollowTheFile = async (f: Fixtures): Promise<void> => {
  // GIVEN: the depot on a database of its own, the key in the environment
  await f.startServerWithSchema(SECRETS_APP, {
    env: { DELIVERY_SIGNING_KEY: DELIVERY_KEY, ...SEAL_ENV },
    freshDatabase: true,
  })
  await f.people.as('member')
  expect(await resultOf(f.request, 'delivery_token', { order_ref: ORDER_REF })).toBe(
    tokenFor(DELIVERY_KEY, ORDER_REF)
  )

  // WHEN: the operator rotates the key in the environment and restarts
  await f.startServerWithSchema(SECRETS_APP, {
    env: { DELIVERY_SIGNING_KEY: ROTATED_KEY, ...SEAL_ENV },
  })
  await f.people.as('member')
  // THEN: the next call reads the new key
  expect(await resultOf(f.request, 'delivery_token', { order_ref: ORDER_REF })).toBe(
    tokenFor(ROTATED_KEY, ORDER_REF)
  )

  // WHEN: the secret is given to admins instead of members, and the app restarts
  await f.startServerWithSchema(depotApp([{ ...DELIVERY_SECRET, roles: ['admin'] }]), {
    env: { DELIVERY_SIGNING_KEY: ROTATED_KEY, ...SEAL_ENV },
  })
  // THEN: a member's call reads an empty string, an admin's the key
  await f.people.as('member')
  expect(await resultOf(f.request, 'delivery_key_itself')).toBe('')
  await f.people.as('admin')
  expect(await resultOf(f.request, 'delivery_key_itself')).toBe(ROTATED_KEY)

  // WHEN: the secret is removed from the file, and the app restarts
  await f.startServerWithSchema(depotApp(undefined), {
    env: { DELIVERY_SIGNING_KEY: ROTATED_KEY, ...SEAL_ENV },
  })
  // THEN: no call reads anything under its name, for either role
  await f.people.as('admin')
  expect(await resultOf(f.request, 'delivery_key_itself')).toBe('unset')
  await f.people.as('member')
  expect(await resultOf(f.request, 'delivery_key_itself')).toBe('unset')
}

// ── 012 ──────────────────────────────────────────────────────────────────────

const expectTriggersReadNoSecret = async (f: Fixtures): Promise<void> => {
  // GIVEN: the depot, its trigger on deliveries, and a member whose calls read
  // the delivery key, which is not handed to triggers
  await bootSecrets(f)
  await f.people.as('member')
  expect(await resultOf(f.request, 'delivery_key_itself')).toBe(DELIVERY_KEY)
  const keptBefore = f.serverOutput().split(KEPT_SOMETHING).length - 1

  // WHEN: she records a delivery
  const recorded = await createDelivery(f.request, 'Left at the front desk')
  // THEN: it is stored, and the trigger read nothing under that secret's name
  expect(recorded.status()).toBe(201)
  expect((await fieldsOf(recorded))['seen']).toBe('nothing')

  // WHEN: the trigger sets the secret's name for its session, through a name it builds
  const kept = await createDelivery(f.request, 'keep')
  // THEN: it refuses its own write, and nothing is stored
  expect(kept.status()).toBe(500)
  expect(
    await countOf(f.executeQuery, `SELECT count(*)::int AS n FROM deliveries WHERE note = 'keep'`)
  ).toBe(0)
  // THEN: the log says why, once
  await expect.poll(() => f.serverOutput().split(KEPT_SOMETHING).length - 1 - keptBefore).toBe(1)

  // WHEN: the calls and writes that follow run, on whichever connection serves them
  await f.people.as('admin')
  for (let read = 0; read < 4; read += 1) {
    // THEN: an admin's call reads the empty string, never what the trigger set
    expect(await resultOf(f.request, 'delivery_key_itself')).toBe('')
    // THEN: a write's trigger still reads nothing: the name unset, or left
    // empty on a connection whose refused write had set it (PostgreSQL keeps a
    // custom setting it has seen, empty, once its transaction is undone)
    const next = await createDelivery(f.request, `Round ${read}`)
    expect(next.status()).toBe(201)
    expect(['nothing', '']).toContain((await fieldsOf(next))['seen'])
  }
}

// ── 013 ──────────────────────────────────────────────────────────────────────

const expectCopiedKeyOutlivesNothing = async (f: Fixtures): Promise<void> => {
  // GIVEN: the depot, and a member's call copying the key into two session
  // settings, its own name included, on a connection it reports
  await bootSecrets(f)
  await f.people.as('member')
  const keptOn = Number(await resultOf(f.request, 'keep_key'))
  expect(keptOn).toBeGreaterThan(0)

  // WHEN: an admin's calls follow
  await f.people.as('admin')
  const pids: number[] = []
  for (let read = 0; read < 4; read += 1) {
    const state = (await resultOf(f.request, 'read_kept')) as {
      pid: number
      kept: string
      secret: string
    }
    // THEN: none reads the copied key under either name
    expect(state.kept).toBe('')
    expect(state.secret).toBe('')
    pids.push(state.pid)
  }

  // THEN: no later call ran on the connection the copy was made on, which has
  // left the server (the check cannot pass by never meeting that connection)
  expect(pids).not.toContain(keptOn)
  await expect
    .poll(() =>
      countOf(f.executeQuery, `SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid = $1`, [
        keptOn,
      ])
    )
    .toBe(0)

  // WHEN: the member calls again (control)
  await f.people.as('member')
  const own = (await resultOf(f.request, 'read_kept')) as { kept: string; secret: string }
  // THEN: her call reads the key it is handed, and nothing copied
  expect(own.secret).toBe(DELIVERY_KEY)
  expect(own.kept).toBe('')
}

// ── 014 ──────────────────────────────────────────────────────────────────────

const expectListedWriterSealsWithTheKey = async (f: KeyFixtures): Promise<void> => {
  // GIVEN: the depot, whose sealing key is handed to the triggers of members' writes
  await bootSecrets(f)
  await f.people.as('member')

  // WHEN: a member records a delivery through the records API
  const signedIn = await createDelivery(f.request, 'Left with the porter')
  // THEN: the trigger read the key and sealed the delivery with it
  expect(signedIn.status()).toBe(201)
  const sealed = (await fieldsOf(signedIn))['seal']
  expect(sealed).toBe(sealFor(SEAL_KEY, 'Left with the porter'))
  expect(sealed).not.toBe(UNSEALED)

  // WHEN: the same member records one with an API key of hers, and no session
  const key = await f.createApiKey({ name: 'courier-desk' })
  const withKey = await f.request.post('/api/tables/deliveries/records', {
    data: { fields: { note: 'Booked by the desk' } },
    headers: { 'x-api-key': key.key },
  })
  // THEN: the key's write is hers, and is sealed the same way
  expect(withKey.status()).toBe(201)
  expect((await fieldsOf(withKey))['seal']).toBe(sealFor(SEAL_KEY, 'Booked by the desk'))

  // WHEN: every table of the database, Sovrium's own included, is read in full
  // THEN: the seal is found (control), and the key itself is in no table
  expect(await tablesHolding(f.executeQuery, String(sealed))).toBeGreaterThan(0)
  expect(await tablesHolding(f.executeQuery, SEAL_KEY)).toBe(0)

  // WHEN: the trigger function's text is read
  // THEN: it names the setting (control) and never holds the key
  expect(
    await countOf(
      f.executeQuery,
      `SELECT count(*)::int AS n FROM pg_proc WHERE strpos(prosrc, 'sovrium_secret.seal_key') > 0`
    )
  ).toBeGreaterThan(0)
  expect(
    await countOf(
      f.executeQuery,
      `SELECT count(*)::int AS n FROM pg_proc WHERE strpos(prosrc, $1) > 0`,
      [SEAL_KEY]
    )
  ).toBe(0)
}

// ── 015 ──────────────────────────────────────────────────────────────────────

const expectUnlistedWriterReadsNoKey = async (f: Fixtures): Promise<void> => {
  // GIVEN: the depot, whose sealing key only members' writes hand to triggers
  await bootSecrets(f)

  // WHEN: an admin records a delivery through the records API
  await f.people.as('admin')
  const byAdmin = await createDelivery(f.request, 'Left at the gate')
  // THEN: it is stored, and the trigger read no key: the delivery is unsealed
  expect(byAdmin.status()).toBe(201)
  expect((await fieldsOf(byAdmin))['seal']).toBe(UNSEALED)

  // WHEN: a member records one right after (control)
  await f.people.as('member')
  const byMember = await createDelivery(f.request, 'Left at the gate, again')
  // THEN: hers is sealed with the key
  expect((await fieldsOf(byMember))['seal']).toBe(sealFor(SEAL_KEY, 'Left at the gate, again'))
}

// ── 016 ──────────────────────────────────────────────────────────────────────

const expectFormWriteReadsNoKey = async (f: Fixtures): Promise<void> => {
  // GIVEN: the depot and its form writing deliveries
  await bootSecrets(f)

  // WHEN: a signed-out visitor submits the form
  await f.people.out()
  const byVisitor = await f.request.post('/api/forms/log-delivery/submissions', {
    data: { note: 'Dropped off by a visitor' },
  })
  // THEN: the delivery is stored, and its trigger read no key
  expect(byVisitor.status()).toBe(201)
  expect(await storedSeal(f.executeQuery, 'Dropped off by a visitor')).toBe(UNSEALED)

  // WHEN: a member, whose records API writes read the key, submits the same form
  await f.people.as('member')
  const byMember = await f.request.post('/api/forms/log-delivery/submissions', {
    data: { note: 'Dropped off through the form' },
  })
  // THEN: the form's write reads no key either
  expect(byMember.status()).toBe(201)
  expect(await storedSeal(f.executeQuery, 'Dropped off through the form')).toBe(UNSEALED)

  // WHEN: she records one through the records API (control)
  const direct = await createDelivery(f.request, 'Dropped off through the API')
  // THEN: that one is sealed
  expect((await fieldsOf(direct))['seal']).toBe(sealFor(SEAL_KEY, 'Dropped off through the API'))
}

// ── 017 ──────────────────────────────────────────────────────────────────────

const expectAutomationWriteReadsNoKey = async (f: Fixtures): Promise<void> => {
  // GIVEN: the depot, an automation a member starts by hand, and one an order starts
  await bootSecrets(f)
  await f.people.as('member')

  // WHEN: a member starts the hand-run automation, which records a delivery
  const started = await f.request.post('/api/automations/log-by-hand/trigger', { data: {} })
  // THEN: the run's write reads no key, though it acts as her
  expect(started.ok()).toBe(true)
  expect(await storedSeal(f.executeQuery, 'By hand')).toBe(UNSEALED)

  // WHEN: she records an order, and the automation it starts records a delivery
  const order = await f.request.post('/api/tables/orders/records', {
    data: { fields: { reference: 'SO-3310' } },
  })
  expect(order.status()).toBe(201)
  // THEN: that run's write reads no key either
  expect(await storedSeal(f.executeQuery, 'On order')).toBe(UNSEALED)

  // WHEN: she records a delivery through the records API (control)
  const direct = await createDelivery(f.request, 'Recorded beside the runs')
  // THEN: that one is sealed
  expect((await fieldsOf(direct))['seal']).toBe(sealFor(SEAL_KEY, 'Recorded beside the runs'))
}

// ── 018 ──────────────────────────────────────────────────────────────────────

const expectToolWriteReadsNoKey = async (f: ToolFixtures): Promise<void> => {
  // GIVEN: the depot with its MCP server on, and a member's API key for her assistant
  await bootSecrets(f)
  await f.people.as('member')
  const key = await f.createApiKey({ name: 'delivery-assistant' })
  await f.mcpClient.connect('http', asApiKey(key.key))
  const { tools } = await f.mcpClient.listTools()
  const createTool = tools.find((tool) => tool.name.endsWith('_deliveries_create'))
  expect(createTool, 'the deliveries create tool').toBeDefined()

  // WHEN: her assistant records a delivery through the tool
  const result = await f.mcpClient.callTool(String(createTool?.name), {
    note: 'Logged by the assistant',
  })
  // THEN: the delivery is stored, and the tool's write reads no key
  expect(result.isError).not.toBe(true)
  expect(await storedSeal(f.executeQuery, 'Logged by the assistant')).toBe(UNSEALED)
}

// ── 019 ──────────────────────────────────────────────────────────────────────

const expectDirectSqlReadsNoKey = async (f: Fixtures): Promise<void> => {
  // GIVEN: the depot, and a member's write that read the key (so it was in play)
  await bootSecrets(f)
  await f.people.as('member')
  const sealedWrite = await createDelivery(f.request, 'Sealed before the console')
  expect((await fieldsOf(sealedWrite))['seal']).toBe(sealFor(SEAL_KEY, 'Sealed before the console'))

  // WHEN: a delivery is written directly in the database, outside Sovrium
  const plain = await f.executeQuery(
    `INSERT INTO deliveries (note) VALUES ('Typed in the console') RETURNING seal`
  )
  // THEN: the trigger fires and reads no key
  expect(plain.rows[0]?.['seal']).toBe(UNSEALED)

  // WHEN: that session sets the secret's name itself, then writes, in one transaction
  const typed = await f.executeQuery([
    `SELECT set_config('sovrium_secret.seal_key', 'typed-by-the-client', true)`,
    `INSERT INTO deliveries (note) VALUES ('Sealed in the console') RETURNING seal`,
  ])
  // THEN: the trigger reads back only what the session supplied, never the key
  expect(typed.rows[0]?.['seal']).toBe(sealFor('typed-by-the-client', 'Sealed in the console'))
  expect(typed.rows[0]?.['seal']).not.toBe(sealFor(SEAL_KEY, 'Sealed in the console'))

  // WHEN: another session reads the secret's name
  const elsewhere = await f.executeQuery(
    `SELECT current_setting('sovrium_secret.seal_key', true) AS value`
  )
  // THEN: it reads nothing
  expect(elsewhere.rows[0]?.['value'] ?? null).toBeNull()
}

// ── 020 ──────────────────────────────────────────────────────────────────────

const expectRefusalShowsNothingToUnlisted = async (f: Fixtures): Promise<void> => {
  // GIVEN: the depot, whose trigger raises a sentence holding the key it reads on `reveal`
  await bootSecrets(f)

  // WHEN: an admin, whose writes read no key, records a `reveal` delivery
  await f.people.as('admin')
  const toAdmin = await createDelivery(f.request, 'reveal')
  // THEN: her write is refused with the sentence, which holds no key
  expect(toAdmin.status()).toBe(400)
  expect(await messageOf(toAdmin)).toBe('The seal key is ""')

  // WHEN: a member, whose writes read the key, records the same (control: the key was in play)
  await f.people.as('member')
  const toMember = await createDelivery(f.request, 'reveal')
  // THEN: the sentence reaches her as the trigger wrote it, her role being listed
  expect(toMember.status()).toBe(400)
  expect(await messageOf(toMember)).toBe(`The seal key is "${SEAL_KEY}"`)

  // WHEN: her write's trigger fails on the key (it reads it as a number)
  const failed = await createDelivery(f.request, 'as number')
  // THEN: the internal-error answer, holding neither the key nor the database's message
  expect(failed.status()).toBe(500)
  const failedBody = await failed.text()
  expect(failedBody).not.toContain(SEAL_KEY)
  expect(failedBody).not.toMatch(/invalid input syntax|integer/i)

  // THEN: none of those writes was stored
  expect(
    await countOf(
      f.executeQuery,
      `SELECT count(*)::int AS n FROM deliveries WHERE note IN ('reveal', 'as number')`
    )
  ).toBe(0)
  // THEN: the server's output, for the whole boot, never holds the key
  expect(f.serverOutput()).not.toContain(SEAL_KEY)
}

// ── 021 ──────────────────────────────────────────────────────────────────────

const expectStashedKeyReachesNoLaterWrite = async (f: Fixtures): Promise<void> => {
  // GIVEN: the depot on a pool of two connections, on a database of its own
  await f.startServerWithSchema(SECRETS_APP, {
    mode: 'spawn',
    freshDatabase: true,
    env: { ...SECRETS_ENV, DATABASE_POOL_MAX: '2' },
  })
  await f.people.as('member')

  // WHEN: a member's write runs a trigger that copies the key into its session,
  // under the secret's own name and with the same value
  const stashed = await createDelivery(f.request, 'stash')
  // THEN: the write is stored and sealed, and says which connection it ran on
  expect(stashed.status()).toBe(201)
  const stashedFields = await fieldsOf(stashed)
  expect(stashedFields['seal']).toBe(sealFor(SEAL_KEY, 'stash'))
  const stashedOn = Number(stashedFields['connection'])
  expect(stashedOn).toBeGreaterThan(0)

  // WHEN: signed-out visitors submit the form, whose writes are handed no key,
  // until one of them runs on that connection
  await f.people.out()
  const met: number[] = []
  for (let visit = 0; visit < 20 && !met.includes(stashedOn); visit += 1) {
    const note = `Visit ${visit}`
    const submitted = await f.request.post('/api/forms/log-delivery/submissions', {
      data: { note },
    })
    expect(submitted.status()).toBe(201)
    // THEN: each reads no key, the one on the stashing connection included
    expect(await storedSeal(f.executeQuery, note)).toBe(UNSEALED)
    const ran = await f.executeQuery(`SELECT connection FROM deliveries WHERE note = $1`, [note])
    met.push(Number(ran.rows[0]?.['connection']))
  }
  // THEN: one did run there, so the check met the connection it is about
  expect(met).toContain(stashedOn)
}

// ── 022 ──────────────────────────────────────────────────────────────────────

/** The depot with its secrets and no trigger at all. */
const depotWithoutTriggers = (secrets: readonly SecretConfig[]): AppConfig => {
  const app = depotApp(secrets)
  return {
    ...app,
    postgres: {
      functions: FUNCTIONS.filter((fn) => fn.returns !== 'trigger'),
      secrets,
    },
  }
}

const expectTriggerOptInRefusals = async (): Promise<void> => {
  // GIVEN: the depot with its sealing key handed to triggers, and the same
  // key also listing a role that calls no function
  // WHEN: each is validated
  // THEN: each validates (controls)
  await validates(SECRETS_APP)
  await validates(depotApp([DELIVERY_SECRET, { ...SEAL_SECRET, roles: ['member', 'viewer'] }]))

  // GIVEN: a secret handed to triggers in an app that declares none
  // WHEN: it is validated
  // THEN: it is refused naming the secret
  await refusedWith(
    depotWithoutTriggers([SEAL_SECRET]),
    'postgres.secrets: the secret "seal_key" is handed to triggers, but postgres.triggers declares none.'
  )
  // GIVEN: the same app without the opt-in (control)
  // WHEN: it is validated
  // THEN: it validates
  await validates(depotWithoutTriggers([{ ...SEAL_SECRET, triggers: false }]))

  // GIVEN: a triggers value that is not true or false
  // WHEN: it is validated
  const wrongWord = await validateConfig(
    depotApp([DELIVERY_SECRET, { ...SEAL_SECRET, triggers: 'yes' as unknown as boolean }]),
    { DATABASE_URL: POSTGRES_URL_NEVER_DIALLED }
  )
  // THEN: it is refused, naming the key
  expect(wrongWord.exitCode).not.toBe(0)
  expect(wrongWord.output).toContain('triggers')
}

// ── The criteria ─────────────────────────────────────────────────────────────

// ── 023 to 025: the parcels desk ─────────────────────────────────────────────

/**
 * The trigger on parcels and on receipts: it seals each record with the
 * sealing key its write reads, on every insert and update. On the way to the
 * trash, a parcel noted `as number` fails on the key and one noted `reveal`
 * raises a sentence holding it.
 */
const SEAL_PARCEL: FunctionConfig = {
  name: 'seal_parcel',
  returns: 'trigger',
  language: 'plpgsql',
  body: [
    'DECLARE',
    "  seal_key text := coalesce(current_setting('sovrium_secret.seal_key', true), '');",
    'BEGIN',
    "  IF TG_OP = 'UPDATE' THEN",
    '    IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN',
    "      IF OLD.note = 'as number' THEN PERFORM seal_key::integer; END IF;",
    "      IF OLD.note = 'reveal' THEN RAISE EXCEPTION 'The seal key is \"%\"', seal_key; END IF;",
    '    END IF;',
    '  END IF;',
    `  NEW.seal := CASE WHEN seal_key = '' THEN '${UNSEALED}' ELSE encode(sha256(convert_to(seal_key || ':' || NEW.note, 'UTF8')), 'hex') END;`,
    '  RETURN NEW;',
    'END',
  ].join('\n'),
}

/** The line a failure inside the parcels trigger leaves in the log, its SQLSTATE aside. */
const PARCEL_SEAL_FAILED = 'The database trigger "parcels_seal" of "parcels" failed ('

/** A table of sealed notes that admins and members read, write, trash and restore. */
const sealedTable = (id: number, name: string) =>
  ({
    id,
    name,
    fields: [
      { id: 1, name: 'note', type: 'single-line-text', required: true },
      { id: 2, name: 'seal', type: 'single-line-text' },
    ],
    permissions: {
      read: ['admin', 'member'],
      create: ['admin', 'member'],
      update: ['admin', 'member'],
      delete: ['admin', 'member'],
    },
  }) as const

/**
 * The parcels desk: parcels sealed on every insert and update, receipts sealed
 * on insert, and an automation writing a receipt for each parcel recorded.
 * The sealing key is handed to the triggers of members' records API writes.
 */
const DESK_APP: AppConfig = {
  name: 'depot-desk',
  auth: MCP_AUTH,
  env: [SEAL_FROM_ENV],
  tables: [sealedTable(1, 'parcels'), sealedTable(2, 'receipts')],
  automations: [
    {
      name: 'receipt-on-parcel',
      trigger: { type: 'record', table: 'parcels', events: ['create'] },
      actions: [
        {
          name: 'receipt',
          type: 'record',
          operator: 'create',
          props: { table: 'receipts', data: { note: 'Receipt' } },
        },
      ],
    },
  ],
  postgres: {
    functions: [SEAL_PARCEL],
    triggers: [
      {
        name: 'parcels_seal',
        table: 'parcels',
        timing: 'before',
        events: ['insert', 'update'],
        function: 'seal_parcel',
      },
      {
        name: 'receipts_seal',
        table: 'receipts',
        timing: 'before',
        events: ['insert'],
        function: 'seal_parcel',
      },
    ],
    secrets: [SEAL_SECRET],
  },
}

/** Boot the desk with the sealing key in the environment (reusing a running one), spawned. */
const bootDesk = async (f: Fixtures): Promise<void> => {
  await f.startServerWithSchema(DESK_APP, { env: SEAL_ENV, reuseIfSame: true, mode: 'spawn' })
}

/** Record one parcel through the API, and answer its id. */
const recordParcel = async (request: APIRequestContext, note: string): Promise<number> => {
  const recorded = await request.post('/api/tables/parcels/records', { data: { fields: { note } } })
  expect(recorded.status(), note).toBe(201)
  return Number(((await recorded.json()) as { id: unknown }).id)
}

/** The seal the database holds for one parcel. */
const parcelSeal = async (executeQuery: Query, id: number): Promise<unknown> =>
  (await executeQuery(`SELECT seal FROM parcels WHERE id = $1`, [id])).rows[0]?.['seal']

/** The seal the database holds for the one parcel with this note. */
const sealOfNote = async (executeQuery: Query, note: string): Promise<unknown> => {
  const rows = await executeQuery(`SELECT seal FROM parcels WHERE note = $1`, [note])
  expect(rows.rows, note).toHaveLength(1)
  return rows.rows[0]?.['seal']
}

// ── 023 ──────────────────────────────────────────────────────────────────────

const expectEveryWriteRouteHandsTheKeyToListedCallersOnly = async (f: Fixtures): Promise<void> => {
  // GIVEN: the desk, a parcel an admin recorded (unsealed) and one a member recorded (sealed)
  await bootDesk(f)
  await f.people.as('admin')
  const crate = await recordParcel(f.request, 'Crate')
  expect(await parcelSeal(f.executeQuery, crate)).toBe(UNSEALED)
  await f.people.as('member')
  const drum = await recordParcel(f.request, 'Drum')
  expect(await parcelSeal(f.executeQuery, drum)).toBe(sealFor(SEAL_KEY, 'Drum'))

  // WHEN: the member updates the admin's parcel, and the admin updates the member's
  const memberUpdate = await f.request.patch(`/api/tables/parcels/records/${crate}`, {
    data: { fields: { note: 'Crate, weighed' } },
  })
  expect(memberUpdate.ok(), 'member update').toBe(true)
  await f.people.as('admin')
  const adminUpdate = await f.request.patch(`/api/tables/parcels/records/${drum}`, {
    data: { fields: { note: 'Drum, weighed' } },
  })
  expect(adminUpdate.ok(), 'admin update').toBe(true)
  // THEN: the listed caller's update is sealed with the key, the other's reads none
  expect(await parcelSeal(f.executeQuery, crate)).toBe(sealFor(SEAL_KEY, 'Crate, weighed'))
  expect(await parcelSeal(f.executeQuery, drum)).toBe(UNSEALED)

  // WHEN: each updates the other's parcel again, in a batch
  const adminBatchUpdate = await f.request.patch('/api/tables/parcels/records/batch', {
    data: { records: [{ id: crate, fields: { note: 'Crate, labelled' } }] },
  })
  expect(adminBatchUpdate.ok(), 'admin batch update').toBe(true)
  await f.people.as('member')
  const memberBatchUpdate = await f.request.patch('/api/tables/parcels/records/batch', {
    data: { records: [{ id: drum, fields: { note: 'Drum, labelled' } }] },
  })
  expect(memberBatchUpdate.ok(), 'member batch update').toBe(true)
  // THEN: the same holds on the batch update
  expect(await parcelSeal(f.executeQuery, crate)).toBe(UNSEALED)
  expect(await parcelSeal(f.executeQuery, drum)).toBe(sealFor(SEAL_KEY, 'Drum, labelled'))

  // WHEN: each records parcels in a batch, and one through an upsert
  const memberBatch = await f.request.post('/api/tables/parcels/records/batch', {
    data: { records: [{ fields: { note: 'Pallet one' } }, { fields: { note: 'Pallet two' } }] },
  })
  expect(memberBatch.status(), 'member batch create').toBe(201)
  const memberUpsert = await f.request.post('/api/tables/parcels/records/upsert', {
    data: { records: [{ fields: { note: 'Pallet three' } }], fieldsToMergeOn: ['note'] },
  })
  expect(memberUpsert.ok(), 'member upsert').toBe(true)
  await f.people.as('admin')
  const adminBatch = await f.request.post('/api/tables/parcels/records/batch', {
    data: { records: [{ fields: { note: 'Sack one' } }, { fields: { note: 'Sack two' } }] },
  })
  expect(adminBatch.status(), 'admin batch create').toBe(201)
  const adminUpsert = await f.request.post('/api/tables/parcels/records/upsert', {
    data: { records: [{ fields: { note: 'Sack three' } }], fieldsToMergeOn: ['note'] },
  })
  expect(adminUpsert.ok(), 'admin upsert').toBe(true)
  // THEN: the member's are sealed with the key, the admin's are not
  for (const note of ['Pallet one', 'Pallet two', 'Pallet three']) {
    expect(await sealOfNote(f.executeQuery, note), note).toBe(sealFor(SEAL_KEY, note))
  }
  for (const note of ['Sack one', 'Sack two', 'Sack three']) {
    expect(await sealOfNote(f.executeQuery, note), note).toBe(UNSEALED)
  }

  // WHEN: the two parcels go to the trash and back, one record at a time then
  // in a batch, each step made by the caller who did not make the one before.
  // The crate is unsealed and the drum sealed at this point, and the trigger
  // seals again on every update, so each step changes what is stored.
  const sealedCrate = sealFor(SEAL_KEY, 'Crate, labelled')
  const sealedDrum = sealFor(SEAL_KEY, 'Drum, labelled')
  const steps = [
    {
      what: 'deletion to the trash',
      go: (id: number) => f.request.delete(`/api/tables/parcels/records/${id}`),
    },
    {
      what: 'restore',
      go: (id: number) => f.request.post(`/api/tables/parcels/records/${id}/restore`),
    },
    {
      what: 'batch deletion to the trash',
      go: (id: number) =>
        f.request.delete('/api/tables/parcels/records/batch', { data: { ids: [id] } }),
    },
    {
      what: 'batch restore',
      go: (id: number) =>
        f.request.post('/api/tables/parcels/records/batch/restore', { data: { ids: [id] } }),
    },
    {
      what: 'batch deletion to the trash, posted',
      go: (id: number) =>
        f.request.post('/api/tables/parcels/records/batch/delete', { data: { ids: [id] } }),
    },
    {
      what: 'batch restore after the posted deletion',
      go: (id: number) =>
        f.request.post('/api/tables/parcels/records/batch/restore', { data: { ids: [id] } }),
    },
  ] as const
  for (const [index, step] of steps.entries()) {
    const memberTakesTheCrate = index % 2 === 0
    await f.people.as(memberTakesTheCrate ? 'member' : 'admin')
    expect((await step.go(crate)).ok(), `${step.what} of the crate`).toBe(true)
    await f.people.as(memberTakesTheCrate ? 'admin' : 'member')
    expect((await step.go(drum)).ok(), `${step.what} of the drum`).toBe(true)
    // THEN: after each step, the parcel the member wrote is sealed with the
    // key and the one the admin wrote is unsealed
    expect(await parcelSeal(f.executeQuery, crate), `${step.what} of the crate`).toBe(
      memberTakesTheCrate ? sealedCrate : UNSEALED
    )
    expect(await parcelSeal(f.executeQuery, drum), `${step.what} of the drum`).toBe(
      memberTakesTheCrate ? UNSEALED : sealedDrum
    )
  }
}

// ── 024 ──────────────────────────────────────────────────────────────────────

const expectBatchTrashFailureKeepsTheKeyOutOfTheLog = async (f: Fixtures): Promise<void> => {
  // GIVEN: the desk, and two parcels a member recorded, whose way to the trash
  // fails on the key for one and raises a sentence holding it for the other
  await bootDesk(f)
  await f.people.as('member')
  const asNumber = await recordParcel(f.request, 'as number')
  const reveal = await recordParcel(f.request, 'reveal')

  // WHEN: the member deletes the first to the trash in a batch
  const failed = await f.request.delete('/api/tables/parcels/records/batch', {
    data: { ids: [asNumber] },
  })
  // THEN: the internal-error answer, holding neither the key nor the database's message
  expect(failed.status()).toBe(500)
  const failedBody = await failed.text()
  expect(failedBody).not.toContain(SEAL_KEY)
  expect(failedBody).not.toMatch(/invalid input syntax/i)
  // THEN: the log names the trigger and the code
  await expect.poll(() => f.serverOutput()).toContain(`${PARCEL_SEAL_FAILED}22P02).`)

  // WHEN: she deletes the second to the trash in a batch
  const toMember = await f.request.delete('/api/tables/parcels/records/batch', {
    data: { ids: [reveal] },
  })
  // THEN: the sentence reaches her as the trigger wrote it, her role being listed
  expect(toMember.status()).toBe(400)
  expect(await messageOf(toMember)).toBe(`The seal key is "${SEAL_KEY}"`)

  // WHEN: an admin, whose writes read no key, does the same
  await f.people.as('admin')
  const toAdmin = await f.request.delete('/api/tables/parcels/records/batch', {
    data: { ids: [reveal] },
  })
  // THEN: her refusal holds no key
  expect(toAdmin.status()).toBe(400)
  expect(await messageOf(toAdmin)).toBe('The seal key is ""')

  // THEN: neither parcel is in the trash
  expect(
    await countOf(
      f.executeQuery,
      `SELECT count(*)::int AS n FROM parcels WHERE id = ANY($1::int[]) AND deleted_at IS NULL`,
      [[asNumber, reveal]]
    )
  ).toBe(2)
  // THEN: the server's output, for the whole boot, holds neither the key nor
  // the database's message
  const output = f.serverOutput()
  expect(output).not.toContain(SEAL_KEY)
  expect(output).not.toMatch(/invalid input syntax/i)
}

// ── 025 ──────────────────────────────────────────────────────────────────────

/** How many receipts the automation wrote, and how many of them are sealed. */
const automationReceipts = async (
  executeQuery: Query
): Promise<{ readonly written: number; readonly sealed: number }> => ({
  written: await countOf(
    executeQuery,
    `SELECT count(*)::int AS n FROM receipts WHERE note = 'Receipt'`
  ),
  sealed: await countOf(
    executeQuery,
    `SELECT count(*)::int AS n FROM receipts WHERE note = 'Receipt' AND seal <> $1`,
    [UNSEALED]
  ),
})

const expectWorkAWriteStartsReadsNoKey = async (f: Fixtures): Promise<void> => {
  // GIVEN: the desk, whose automation writes a receipt for each parcel recorded
  await bootDesk(f)
  await f.people.as('member')
  const before = await automationReceipts(f.executeQuery)

  // WHEN: a member records a parcel through the records API
  const parcel = await recordParcel(f.request, 'Trunk with a receipt')
  // THEN: her write read the key: the parcel is sealed with it
  expect(await parcelSeal(f.executeQuery, parcel)).toBe(sealFor(SEAL_KEY, 'Trunk with a receipt'))

  // WHEN: the automation her write started has written its receipt
  await expect
    .poll(async () => (await automationReceipts(f.executeQuery)).written)
    .toBeGreaterThan(before.written)
  // THEN: that write read no key, though it was started by a write that did
  expect((await automationReceipts(f.executeQuery)).sealed).toBe(0)

  // WHEN: she records a receipt herself through the records API (control: the
  // receipts trigger seals when its write is handed the key)
  const own = await f.request.post('/api/tables/receipts/records', {
    data: { fields: { note: 'Receipt, by hand' } },
  })
  // THEN: hers is sealed
  expect(own.status()).toBe(201)
  expect((await fieldsOf(own))['seal']).toBe(sealFor(SEAL_KEY, 'Receipt, by hand'))
}

test.describe('US-TABLES-TABLE-ADVANCED-DATABASE-SECRETS: A Secret Read by Database Functions', () => {
  test(
    'APP-TABLES-DATABASE-SECRETS-001: An app declaring a database secret is refused on SQLite by `sovrium validate` with the sentence of the `postgres` block, and validates on PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: the app expectRefusedOnSqlite validates
      // WHEN: it is validated for each engine
      // THEN: the answers expectRefusedOnSqlite asserts
      await expectRefusedOnSqlite()
    }
  )

  test(
    "APP-TABLES-DATABASE-SECRETS-002: A function called by a role the secret lists computes from the value it reads by the secret's name: the answer is the digest of the environment's value",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      page,
    }) => {
      // GIVEN: the app and accounts expectListedRoleReadsTheKey sets up
      // WHEN: the calls it makes
      // THEN: the answers it asserts
      await expectListedRoleReadsTheKey({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-SECRETS-003: The same function called by a role the secret does not list reads an empty string, and so does a function reading the setting directly',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      page,
    }) => {
      // GIVEN: the app and accounts expectUnlistedRoleReadsEmpty sets up
      // WHEN: the calls it makes
      // THEN: the answers it asserts
      await expectUnlistedRoleReadsEmpty({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-SECRETS-004: A helper function no role calls reads the value when a listed role's function calls it, and an empty string when an unlisted role's function does",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      page,
    }) => {
      // GIVEN: the app and accounts expectHelperReadsTheCallersKey sets up
      // WHEN: the calls it makes
      // THEN: the answers it asserts
      await expectHelperReadsTheCallersKey({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-SECRETS-005: A function returning the secret itself answers it to a caller of a listed role, as the declaration grants, and an empty string to any other',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      page,
    }) => {
      // GIVEN: the app and accounts expectReturnedValueGoesToListedCaller sets up
      // WHEN: the calls it makes
      // THEN: the answers it asserts
      await expectReturnedValueGoesToListedCaller({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-SECRETS-006: After calls, no table of the database, Sovrium's own included, no function's text, no stored setting and no other database session holds the value",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      page,
    }) => {
      // GIVEN: the app, the call and the marker expectNothingStored sets up
      // WHEN: the database reads it makes
      // THEN: the absences it asserts, each beside its control
      await expectNothingStored({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-SECRETS-007: A function failing on the value answers 500 with neither the value nor the database's message, a sentence it raises with the value reaches its listed caller, and the server's output never holds the value, notices included",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      page,
    }) => {
      // GIVEN: the app and member expectNotInErrorsOrLogs sets up
      // WHEN: the failing, raising and noticing calls it makes
      // THEN: the answers and the output it asserts
      await expectNotInErrorsOrLogs({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-SECRETS-008: The admin API's environment and configuration reads name the secret and its variable and never hold the value",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      page,
    }) => {
      // GIVEN: the app and accounts expectAdminReadsNameNotValue sets up
      // WHEN: the admin reads it makes
      // THEN: the answers it asserts
      await expectAdminReadsNameNotValue({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-SECRETS-009: `sovrium validate` refuses a secret naming an undeclared variable, a variable that may be unset, one Sovrium reads for its own access, an undeclared role or one that calls no function, a bad name and a name declared twice',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: the configs expectLoadRefusals validates
      // WHEN: each is validated for PostgreSQL
      // THEN: the controls validate and each refusal prints its sentence
      await expectLoadRefusals()
    }
  )

  test(
    "APP-TABLES-DATABASE-SECRETS-010: A secret read from the store follows it with no restart: with no cache the next call reads a changed value, and a store holding no such key refuses the call with 500, logged with the secret's name and never the store token",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      mockServer,
      page,
    }) => {
      // GIVEN: the store and the app expectStoreFollowedWithoutRestart sets up
      // WHEN: the calls it makes as the store changes
      // THEN: the answers and the log it asserts
      await expectStoreFollowedWithoutRestart({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        mockServer,
        request: page.request,
        people: keptPeople(
          page,
          { createAuthenticatedMember, createAuthenticatedAdmin },
          'store.depot.test'
        ),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-SECRETS-011: After a restart, a changed environment value is read, a role removed from `roles` reads an empty string, and a secret removed from the file reads nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      page,
    }) => {
      // GIVEN: the app expectRestartsFollowTheFile starts on a fresh database
      // WHEN: the restarts it makes
      // THEN: the answers it asserts after each
      await expectRestartsFollowTheFile({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(
          page,
          { createAuthenticatedMember, createAuthenticatedAdmin },
          'restart.depot.test'
        ),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-SECRETS-012: A trigger reads no secret that is not handed to triggers, and a trigger setting a secret's name for its session through a name it builds while it runs refuses its own write",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      page,
    }) => {
      // GIVEN: the app, its trigger and the accounts expectTriggersReadNoSecret sets up
      // WHEN: the writes and calls it makes
      // THEN: the answers, the stored rows and the log it asserts
      await expectTriggersReadNoSecret({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-SECRETS-013: A function copying the value into a session setting, under any name, leaves nothing that a later call of another role reads',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      page,
    }) => {
      // GIVEN: the app and the copying call expectCopiedKeyOutlivesNothing sets up
      // WHEN: the later calls it makes
      // THEN: the readings and the connection check it asserts
      await expectCopiedKeyOutlivesNothing({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-SECRETS-014: A trigger reads a secret handed to triggers on a write the records API makes for a caller of a listed role, by session or by API key, and seals the record with it, while the value stays in no table and no function's text",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      createApiKey,
      page,
    }) => {
      // GIVEN: the app and accounts expectListedWriterSealsWithTheKey sets up
      // WHEN: the writes it makes
      // THEN: the stored rows and answers it asserts
      await expectListedWriterSealsWithTheKey({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        createApiKey,
        request: page.request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-SECRETS-015: The same write made through the records API for a caller of a role the secret does not list reads no value in its trigger',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      page,
    }) => {
      // GIVEN: the app and accounts expectUnlistedWriterReadsNoKey sets up
      // WHEN: the writes it makes
      // THEN: the stored rows and answers it asserts
      await expectUnlistedWriterReadsNoKey({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-SECRETS-016: A form submission reads no value in its trigger, from a signed-out visitor or from a signed-in caller of a listed role',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      page,
    }) => {
      // GIVEN: the app and accounts expectFormWriteReadsNoKey sets up
      // WHEN: the writes it makes
      // THEN: the stored rows and answers it asserts
      await expectFormWriteReadsNoKey({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-SECRETS-017: An automation's record step reads no value in its trigger, in a run a caller of a listed role started by hand and in a run a record started",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      page,
    }) => {
      // GIVEN: the app and accounts expectAutomationWriteReadsNoKey sets up
      // WHEN: the writes it makes
      // THEN: the stored rows and answers it asserts
      await expectAutomationWriteReadsNoKey({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-SECRETS-018: A record an MCP tool creates for a caller of a listed role reads no value in its trigger',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      createApiKey,
      mcpClient,
      page,
    }) => {
      // GIVEN: the app and accounts expectToolWriteReadsNoKey sets up
      // WHEN: the writes it makes
      // THEN: the stored rows and answers it asserts
      await expectToolWriteReadsNoKey({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        createApiKey,
        mcpClient,
        request: page.request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-SECRETS-019: A write made directly in the database reads no value in its trigger, and a session that sets the secret's name itself reads back only what it supplied",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      page,
    }) => {
      // GIVEN: the app and accounts expectDirectSqlReadsNoKey sets up
      // WHEN: the writes it makes
      // THEN: the stored rows and answers it asserts
      await expectDirectSqlReadsNoKey({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-SECRETS-020: A trigger's refusal shows a caller of an unlisted role no value, reaches a caller of a listed role as written, and a failure on the value answers 500 holding neither the value nor the database's message",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      page,
    }) => {
      // GIVEN: the app and accounts expectRefusalShowsNothingToUnlisted sets up
      // WHEN: the writes it makes
      // THEN: the stored rows and answers it asserts
      await expectRefusalShowsNothingToUnlisted({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(page, { createAuthenticatedMember, createAuthenticatedAdmin }),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-SECRETS-021: A trigger copying the value into its session under the secret's own name leaves nothing that a later write on that connection reads",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      page,
    }) => {
      // GIVEN: the app and accounts expectStashedKeyReachesNoLaterWrite sets up
      // WHEN: the writes it makes
      // THEN: the stored rows and answers it asserts
      await expectStashedKeyReachesNoLaterWrite({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(
          page,
          { createAuthenticatedMember, createAuthenticatedAdmin },
          'stash.depot.test'
        ),
      })
    }
  )

  test(
    'APP-TABLES-DATABASE-SECRETS-022: `sovrium validate` refuses a secret handed to triggers in an app that declares none, and accepts a role that calls no function for a secret handed to triggers',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: the configs expectTriggerOptInRefusals validates
      // WHEN: each is validated for PostgreSQL
      // THEN: the controls validate and the refusals print their sentence
      await expectTriggerOptInRefusals()
    }
  )

  test(
    "APP-TABLES-DATABASE-SECRETS-023: Every records API write hands the value to the triggers of a caller of a listed role and none to another's: an update, a batch update, a batch create, an upsert, a deletion to the trash and a restore, one record at a time and in a batch",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      page,
    }) => {
      // GIVEN: the desk and the accounts expectEveryWriteRouteHandsTheKeyToListedCallersOnly sets up
      // WHEN: the writes it makes
      // THEN: the stored seals, the answers and the log it asserts
      await expectEveryWriteRouteHandsTheKeyToListedCallersOnly({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(
          page,
          { createAuthenticatedMember, createAuthenticatedAdmin },
          'desk.depot.test'
        ),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-SECRETS-024: A trigger failing on the value, or raising a sentence holding it, on a batch deletion to the trash leaves a log line naming the trigger and the code, and the server's output holds neither the value nor the database's message",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      page,
    }) => {
      // GIVEN: the desk and the accounts expectBatchTrashFailureKeepsTheKeyOutOfTheLog sets up
      // WHEN: the writes it makes
      // THEN: the stored seals, the answers and the log it asserts
      await expectBatchTrashFailureKeepsTheKeyOutOfTheLog({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(
          page,
          { createAuthenticatedMember, createAuthenticatedAdmin },
          'desk.depot.test'
        ),
      })
    }
  )

  test(
    "APP-TABLES-DATABASE-SECRETS-025: Work a listed caller's records API write starts in the background reads no value in its trigger: the record an automation writes for her record is unsealed",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      page,
    }) => {
      // GIVEN: the desk and the accounts expectWorkAWriteStartsReadsNoKey sets up
      // WHEN: the writes it makes
      // THEN: the stored seals, the answers and the log it asserts
      await expectWorkAWriteStartsReadsNoKey({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(
          page,
          { createAuthenticatedMember, createAuthenticatedAdmin },
          'desk.depot.test'
        ),
      })
    }
  )

  // The file's ONE regression. Boots: the call config once (002 to 008 and 012
  // to 020 share it through reuseIfSame), the store's spawned server (010),
  // 011's fresh start and three restarts, 021's spawned two-connection pool,
  // and the desk (023 to 025), started on a database of its own then booted
  // once by its steps: nine in all. 001, 009 and 022 only validate.
  test(
    'APP-TABLES-DATABASE-SECRETS-REGRESSION: developer declares a secret for the database functions and triggers of some roles, and it is read by their calls and their records API writes only, never stored, and follows the file and the store',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      mcpClient,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      serverOutput,
      mockServer,
      createApiKey,
      page,
    }) => {
      const create = { createAuthenticatedMember, createAuthenticatedAdmin }
      const f: Fixtures = {
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        serverOutput,
        request: page.request,
        people: keptPeople(page, create),
      }

      await test.step('APP-TABLES-DATABASE-SECRETS-001: An app declaring a database secret is refused on SQLite by `sovrium validate` with the sentence of the `postgres` block, and validates on PostgreSQL', async () => {
        await expectRefusedOnSqlite()
      })

      await test.step('APP-TABLES-DATABASE-SECRETS-009: `sovrium validate` refuses a secret naming an undeclared variable, a variable that may be unset, one Sovrium reads for its own access, an undeclared role or one that calls no function, a bad name and a name declared twice', async () => {
        await expectLoadRefusals()
      })

      await test.step('APP-TABLES-DATABASE-SECRETS-022: `sovrium validate` refuses a secret handed to triggers in an app that declares none, and accepts a role that calls no function for a secret handed to triggers', async () => {
        await expectTriggerOptInRefusals()
      })

      await test.step("APP-TABLES-DATABASE-SECRETS-002: A function called by a role the secret lists computes from the value it reads by the secret's name: the answer is the digest of the environment's value", async () => {
        await expectListedRoleReadsTheKey(f)
      })

      await test.step('APP-TABLES-DATABASE-SECRETS-003: The same function called by a role the secret does not list reads an empty string, and so does a function reading the setting directly', async () => {
        await expectUnlistedRoleReadsEmpty(f)
      })

      await test.step("APP-TABLES-DATABASE-SECRETS-004: A helper function no role calls reads the value when a listed role's function calls it, and an empty string when an unlisted role's function does", async () => {
        await expectHelperReadsTheCallersKey(f)
      })

      await test.step('APP-TABLES-DATABASE-SECRETS-005: A function returning the secret itself answers it to a caller of a listed role, as the declaration grants, and an empty string to any other', async () => {
        await expectReturnedValueGoesToListedCaller(f)
      })

      await test.step("APP-TABLES-DATABASE-SECRETS-006: After calls, no table of the database, Sovrium's own included, no function's text, no stored setting and no other database session holds the value", async () => {
        await expectNothingStored(f)
      })

      await test.step("APP-TABLES-DATABASE-SECRETS-007: A function failing on the value answers 500 with neither the value nor the database's message, a sentence it raises with the value reaches its listed caller, and the server's output never holds the value, notices included", async () => {
        await expectNotInErrorsOrLogs(f)
      })

      await test.step("APP-TABLES-DATABASE-SECRETS-008: The admin API's environment and configuration reads name the secret and its variable and never hold the value", async () => {
        await expectAdminReadsNameNotValue(f)
      })

      await test.step("APP-TABLES-DATABASE-SECRETS-012: A trigger reads no secret that is not handed to triggers, and a trigger setting a secret's name for its session through a name it builds while it runs refuses its own write", async () => {
        await expectTriggersReadNoSecret(f)
      })

      await test.step('APP-TABLES-DATABASE-SECRETS-013: A function copying the value into a session setting, under any name, leaves nothing that a later call of another role reads', async () => {
        await expectCopiedKeyOutlivesNothing(f)
      })

      await test.step("APP-TABLES-DATABASE-SECRETS-014: A trigger reads a secret handed to triggers on a write the records API makes for a caller of a listed role, by session or by API key, and seals the record with it, while the value stays in no table and no function's text", async () => {
        await expectListedWriterSealsWithTheKey({ ...f, createApiKey })
      })

      await test.step('APP-TABLES-DATABASE-SECRETS-015: The same write made through the records API for a caller of a role the secret does not list reads no value in its trigger', async () => {
        await expectUnlistedWriterReadsNoKey(f)
      })

      await test.step('APP-TABLES-DATABASE-SECRETS-016: A form submission reads no value in its trigger, from a signed-out visitor or from a signed-in caller of a listed role', async () => {
        await expectFormWriteReadsNoKey(f)
      })

      await test.step("APP-TABLES-DATABASE-SECRETS-017: An automation's record step reads no value in its trigger, in a run a caller of a listed role started by hand and in a run a record started", async () => {
        await expectAutomationWriteReadsNoKey(f)
      })

      await test.step('APP-TABLES-DATABASE-SECRETS-018: A record an MCP tool creates for a caller of a listed role reads no value in its trigger', async () => {
        await expectToolWriteReadsNoKey({ ...f, createApiKey, mcpClient })
      })

      await test.step("APP-TABLES-DATABASE-SECRETS-019: A write made directly in the database reads no value in its trigger, and a session that sets the secret's name itself reads back only what it supplied", async () => {
        await expectDirectSqlReadsNoKey(f)
      })

      await test.step("APP-TABLES-DATABASE-SECRETS-020: A trigger's refusal shows a caller of an unlisted role no value, reaches a caller of a listed role as written, and a failure on the value answers 500 holding neither the value nor the database's message", async () => {
        await expectRefusalShowsNothingToUnlisted(f)
      })

      await test.step("APP-TABLES-DATABASE-SECRETS-010: A secret read from the store follows it with no restart: with no cache the next call reads a changed value, and a store holding no such key refuses the call with 500, logged with the secret's name and never the store token", async () => {
        await expectStoreFollowedWithoutRestart({
          ...f,
          mockServer,
          people: keptPeople(page, create, 'store.depot.test'),
        })
      })

      await test.step('APP-TABLES-DATABASE-SECRETS-011: After a restart, a changed environment value is read, a role removed from `roles` reads an empty string, and a secret removed from the file reads nothing', async () => {
        await expectRestartsFollowTheFile({
          ...f,
          people: keptPeople(page, create, 'restart.depot.test'),
        })
      })

      await test.step("APP-TABLES-DATABASE-SECRETS-021: A trigger copying the value into its session under the secret's own name leaves nothing that a later write on that connection reads", async () => {
        await expectStashedKeyReachesNoLaterWrite({
          ...f,
          people: keptPeople(page, create, 'stash.depot.test'),
        })
      })

      // The desk is another app: it starts on a database of its own, and its
      // three steps share the people they sign in.
      const desk = { ...f, people: keptPeople(page, create, 'desk.depot.test') }

      await test.step("APP-TABLES-DATABASE-SECRETS-023: Every records API write hands the value to the triggers of a caller of a listed role and none to another's: an update, a batch update, a batch create, an upsert, a deletion to the trash and a restore, one record at a time and in a batch", async () => {
        await startServerWithSchema(DESK_APP, {
          env: SEAL_ENV,
          mode: 'spawn',
          freshDatabase: true,
        })
        await expectEveryWriteRouteHandsTheKeyToListedCallersOnly(desk)
      })

      await test.step("APP-TABLES-DATABASE-SECRETS-024: A trigger failing on the value, or raising a sentence holding it, on a batch deletion to the trash leaves a log line naming the trigger and the code, and the server's output holds neither the value nor the database's message", async () => {
        await expectBatchTrashFailureKeepsTheKeyOutOfTheLog(desk)
      })

      await test.step("APP-TABLES-DATABASE-SECRETS-025: Work a listed caller's records API write starts in the background reads no value in its trigger: the record an automation writes for her record is unsealed", async () => {
        await expectWorkAWriteStartsReadsNoKey(desk)
      })
    }
  )
})
