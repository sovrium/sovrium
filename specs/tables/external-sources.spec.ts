/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createConnection, createServer, type AddressInfo, type Socket } from 'node:net'
import { Pool } from 'pg'
import { eachDialect, test, expect } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import { findRunSteps, getLatestRunByName } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { extractUrlFromEmail, type MailpitHelper } from '@/specs/fixtures/email'
import { bootRefusal } from '@/specs/fixtures/posture-flags'
import { userAccessInsert } from '@/specs/fixtures/user-access-seed'
import { lit, sqlFor } from '@/specs/helpers/account-erasure'
import type { AppEncoded } from '@/domain/models/app'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { ExecuteQueryFn, StartedServer } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for outside table sources: a table whose rows live in an outside
 * PostgreSQL table, read and written in place under the app's permissions.
 *
 * User Story: US-TABLES-EXTERNAL-SOURCES
 *   (docs/user-stories/as-developer/tables/external-sources.md)
 * Decision: DEC-1538, Amendments A1 and A2; ADR-064
 * Source: src/domain/models/app/tables/source.ts
 *         src/domain/models/app/connections/sql-source.ts
 *
 * A furniture maker keeps its customers in its own operations database. Until
 * the harness has its outside-database containers (ADR-064 D7), the "outside
 * database" is a second schema, `crm`, of the harness's PostgreSQL, reached
 * through a role granted only that schema's tables: the source connects as
 * that role, never as the engine. TLS by address with a name, and MySQL and
 * MariaDB, wait for the containers and are unit contracts of the story.
 *
 * Every test boots twice: once without the outside table, so the test's
 * database exists and the `crm` schema can be laid out in it, then with it.
 * A small TCP relay written here stands in for a database that is away and
 * comes back, and counts the connections that reach it.
 *
 * It stays on spawned servers: two criteria are boot refusals, the private-network lift is read at
 * boot, and three criteria read the server's output.
 */

const READER_PASSWORD = 'Ops-Reader-7Qx2Rz8v'

interface Outside {
  readonly host: string
  readonly port: number
  readonly database: string
  readonly role: string
}

/** The app's own table: present in every boot, so no boot drops anything. */
const visitsTable = {
  id: 1,
  name: 'visits',
  fields: [
    { id: 1, name: 'subject', type: 'single-line-text' as const },
    { id: 2, name: 'visited_on', type: 'date' as const },
  ],
  permissions: { read: ['admin', 'member'] },
}

/** The first boot: the app's own table only. */
const bootstrapApp = {
  name: 'atelier-lefort',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [visitsTable],
}

/** Lay the operations schema out, with a role granted only its tables. */
async function layOutOutside(executeQuery: ExecuteQueryFn, role: string): Promise<void> {
  for (const statement of [
    'CREATE SCHEMA crm',
    `CREATE TABLE crm.customers (
       customer_id integer PRIMARY KEY,
       company text NOT NULL,
       email_address text,
       tier text NOT NULL,
       credit_limit numeric(12, 2)
     )`,
    `INSERT INTO crm.customers VALUES
       (1, 'Scierie du Hainaut', 'compta@scierie-hainaut.example', 'standard', 5000.00),
       (2, 'Quincaillerie Morel', 'achats@morel.example', 'gold', 20000.00),
       (3, 'Atelier Lefort', 'paul@atelier-lefort.example', 'standard', 2500.00),
       (4, 'Boulangerie Martin', 'contact@boulangerie-martin.example', 'standard', 1000.00)`,
    `CREATE TABLE crm.suppliers (supplier_id integer PRIMARY KEY, company text NOT NULL, city text)`,
    `INSERT INTO crm.suppliers VALUES (1, 'Bois du Morvan', 'Autun'), (2, 'Visserie Lyonnaise', 'Lyon')`,
    `CREATE FUNCTION crm.slowly() RETURNS boolean LANGUAGE sql AS $$ SELECT pg_sleep(3); SELECT true $$`,
    'CREATE VIEW crm.slow_customers AS SELECT * FROM crm.customers WHERE crm.slowly()',
    `CREATE ROLE ${role} LOGIN PASSWORD '${READER_PASSWORD}'`,
    `GRANT USAGE ON SCHEMA crm TO ${role}`,
    `GRANT SELECT, UPDATE, DELETE ON crm.customers TO ${role}`,
    `GRANT SELECT ON crm.suppliers, crm.slow_customers TO ${role}`,
    `GRANT EXECUTE ON FUNCTION crm.slowly() TO ${role}`,
  ]) {
    await executeQuery(statement)
  }
}

interface SourceOptions {
  readonly host?: string
  readonly port?: number
  readonly tls?: 'disable' | 'verify-full'
  readonly customersFields?: ReadonlyArray<Record<string, unknown>>
  readonly extraTables?: ReadonlyArray<Record<string, unknown>>
}

const customerFields = [
  { id: 1, name: 'customer_id', type: 'integer' as const },
  { id: 2, name: 'company', type: 'single-line-text' as const },
  { id: 3, name: 'email', type: 'email' as const },
  { id: 4, name: 'tier', type: 'single-select' as const, options: ['standard', 'gold'] },
  { id: 5, name: 'credit_limit', type: 'decimal' as const },
]

/** The app reading the operations database: customers, suppliers and a slow view. */
const operationsApp = (outside: Outside, options: SourceOptions = {}) =>
  ({
    name: 'atelier-lefort',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    env: [{ key: 'OPS_DB_USER' }, { key: 'OPS_DB_PASSWORD', secret: true }],
    connections: [
      {
        name: 'ops-db',
        type: 'postgres' as const,
        props: {
          host: options.host ?? outside.host,
          port: options.port ?? outside.port,
          database: outside.database,
          username: '$env.OPS_DB_USER',
          password: '$env.OPS_DB_PASSWORD',
          tls: { mode: options.tls ?? ('disable' as const) },
        },
      },
    ],
    tables: [
      visitsTable,
      {
        id: 40,
        name: 'customers',
        source: {
          connection: 'ops-db',
          table: 'crm.customers',
          primaryKey: 'customer_id',
          columns: { email: 'email_address' },
          write: ['update', 'delete'] as const,
          personalData: { userField: 'email', erasure: 'delete' as const },
        },
        fields: options.customersFields ?? customerFields,
        permissions: {
          read: ['admin', 'member'],
          update: ['admin'],
          fields: [{ field: 'credit_limit', read: ['admin'] }],
        },
        rowLevelPermissions: {
          read: { when: { field: 'tier', operator: 'neq', value: 'gold' }, exemptRoles: ['admin'] },
        },
      },
      {
        id: 41,
        name: 'suppliers',
        source: { connection: 'ops-db', table: 'crm.suppliers', primaryKey: 'supplier_id' },
        fields: [
          { id: 1, name: 'supplier_id', type: 'integer' as const },
          { id: 2, name: 'company', type: 'single-line-text' as const },
          { id: 3, name: 'city', type: 'single-line-text' as const },
        ],
        permissions: { read: ['admin', 'member'] },
      },
      {
        id: 42,
        name: 'slow_customers',
        source: { connection: 'ops-db', table: 'crm.slow_customers', primaryKey: 'customer_id' },
        fields: [
          { id: 1, name: 'customer_id', type: 'integer' as const },
          { id: 2, name: 'company', type: 'single-line-text' as const },
        ],
        permissions: { read: ['admin'] },
      },
      ...(options.extraTables ?? []),
    ],
  }) as const

const sourceEnv = (outside: Outside, extra: Record<string, string> = {}) => ({
  OPS_DB_USER: outside.role,
  OPS_DB_PASSWORD: READER_PASSWORD,
  SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `${outside.host}:${String(outside.port)}`,
  // A one-second bound on every statement, so a slow read is cancelled quickly.
  SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS: '1000',
  ...extra,
})

type Fixtures = {
  readonly startServerWithSchema: (app: never, options?: never) => Promise<StartedServer>
  readonly executeQuery: ExecuteQueryFn
  readonly request: APIRequestContext
  readonly createAuthenticatedAdmin: (data: { email: string }) => Promise<unknown>
  readonly createAuthenticatedMember: (data: { email: string }) => Promise<unknown>
  readonly createAuthenticatedViewer: (data: { email: string }) => Promise<unknown>
  readonly signIn: (data: { email: string; password: string }) => Promise<unknown>
}

/** Every account's password: an account is created once per test, then signed in again. */
const ACCOUNT_PASSWORD = 'Atelier-Lefort-Pass-42'

/** The accounts each test has created, so a second step signs the same person in again. */
const createdAccounts = new WeakMap<Fixtures, Set<string>>()

/**
 * Act as `email` with `role`: the account is created the first time, signed in
 * after. Its address is marked verified, as following the link of a
 * verification email does, unless `verified` is false: a person's outside rows
 * follow only an address she has proven (DEC-1538 A5 point 2).
 */
async function actAs(
  fixtures: Fixtures,
  role: 'admin' | 'member' | 'viewer',
  email: string,
  { verified = true }: { readonly verified?: boolean } = {}
): Promise<unknown> {
  const created = createdAccounts.get(fixtures) ?? new Set<string>()
  createdAccounts.set(fixtures, created)
  if (created.has(email)) return fixtures.signIn({ email, password: ACCOUNT_PASSWORD })
  created.add(email)
  const create = {
    admin: fixtures.createAuthenticatedAdmin,
    member: fixtures.createAuthenticatedMember,
    viewer: fixtures.createAuthenticatedViewer,
  }[role] as (data: { email: string; password: string }) => Promise<unknown>
  const account = await create({ email, password: ACCOUNT_PASSWORD })
  if (verified) await verifyAddress(fixtures, email)
  return account
}

/** Mark `email`'s account as having proven its address, as the verification link does. */
async function verifyAddress(fixtures: Fixtures, email: string): Promise<void> {
  await fixtures.executeQuery('UPDATE auth.user SET email_verified = true WHERE email = $1', [
    email,
  ])
}

/** Boot once without the outside table, lay the schema out, and say where it is. */
async function prepareOutside(
  fixtures: Fixtures,
  { freshDatabase = false }: { readonly freshDatabase?: boolean } = {}
): Promise<Outside> {
  // The database held elsewhere is PostgreSQL, whichever engine the app itself runs on
  const server = await fixtures.startServerWithSchema(
    bootstrapApp as never,
    { databaseEngine: 'postgres', freshDatabase } as never
  )
  const url = new URL(server.databaseUrl ?? '')
  const role = `ops_reader_${test.info().workerIndex}_${Date.now().toString(36)}`
  await layOutOutside(fixtures.executeQuery, role)
  return {
    host: url.hostname === 'localhost' ? '127.0.0.1' : url.hostname,
    port: Number(url.port || 5432),
    database: url.pathname.slice(1),
    role,
  }
}

/** Boot the operations app on the same database. */
async function bootOperations(
  fixtures: Fixtures,
  outside: Outside,
  options: SourceOptions = {},
  extraEnv: Record<string, string> = {}
): Promise<void> {
  await fixtures.startServerWithSchema(
    operationsApp(outside, options) as never,
    { env: sourceEnv(outside, extraEnv) } as never
  )
}

interface ListAnswer {
  readonly records: ReadonlyArray<{ readonly id: string; readonly fields: Record<string, unknown> }>
}

const companiesOf = async (request: APIRequestContext, query = ''): Promise<string[]> => {
  const response = await request.get(`/api/tables/customers/records${query}`)
  expect(response.status(), await response.text()).toBe(200)
  return ((await response.json()) as ListAnswer).records.map((record) =>
    String(record.fields['company'])
  )
}

// ─── A TCP relay standing in for a database that is away, then back ─────────

interface Relay {
  readonly port: number
  /** Connections accepted while open and relayed to the database. */
  relayed(): number
  /** Connections that arrived at all, refused or relayed. */
  arrived(): number
  /** Bytes the database has sent through the relay. */
  received(): number
  open(): void
  close(): Promise<void>
}

async function startRelay(target: Outside): Promise<Relay> {
  const sockets = new Set<Socket>()
  let isOpen = false
  let relayed = 0
  let arrived = 0
  let received = 0
  const server = createServer((client) => {
    arrived += 1
    sockets.add(client)
    client.on('close', () => sockets.delete(client))
    client.on('error', () => undefined)
    if (!isOpen) {
      client.destroy()
      return
    }
    relayed += 1
    const upstream = createConnection({ host: target.host, port: target.port })
    upstream.on('error', () => client.destroy())
    upstream.on('data', (chunk: Buffer) => {
      received += chunk.length
    })
    sockets.add(upstream)
    upstream.on('close', () => sockets.delete(upstream))
    client.pipe(upstream)
    upstream.pipe(client)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  return {
    port: (server.address() as AddressInfo).port,
    relayed: () => relayed,
    arrived: () => arrived,
    received: () => received,
    open: () => {
      isOpen = true
    },
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

/** A refusal answer: 503, naming nothing of the database. */
async function expectSourceUnavailable(
  response: Awaited<ReturnType<APIRequestContext['get']>>,
  outside: Outside
) {
  expect(response.status()).toBe(503)
  const body = await response.text()
  expect(body.toLowerCase()).toContain('unavailable')
  for (const detail of [
    outside.role,
    outside.database,
    String(outside.port),
    'crm.',
    READER_PASSWORD,
  ]) {
    expect(body).not.toContain(detail)
  }
}

// ─── Criteria, one helper each, shared by the @spec tests and the regression ─

async function expectMemberReadsInPlace(fixtures: Fixtures) {
  // WHEN: Maya, a member, lists the customers and opens one
  await actAs(fixtures, 'member', 'maya@atelier-lefort.example')
  const list = await fixtures.request.get('/api/tables/customers/records?sort=customer_id:asc')
  const one = await fixtures.request.get('/api/tables/customers/records/3')

  // THEN: she reads the outside rows her row rule admits, the email from its renamed column
  expect(list.status(), await list.text()).toBe(200)
  expect(((await list.json()) as ListAnswer).records.map((record) => record.fields)).toEqual([
    {
      customer_id: 1,
      company: 'Scierie du Hainaut',
      email: 'compta@scierie-hainaut.example',
      tier: 'standard',
    },
    {
      customer_id: 3,
      company: 'Atelier Lefort',
      email: 'paul@atelier-lefort.example',
      tier: 'standard',
    },
    {
      customer_id: 4,
      company: 'Boulangerie Martin',
      email: 'contact@boulangerie-martin.example',
      tier: 'standard',
    },
  ])
  expect(one.status()).toBe(200)
  expect(((await one.json()) as { fields: Record<string, unknown> }).fields['company']).toBe(
    'Atelier Lefort'
  )

  // AND: no customers table exists in the app's own database
  const own = await fixtures.executeQuery(
    "SELECT to_regclass('public.customers') AS own, to_regclass('public.suppliers') AS other"
  )
  expect(own.rows).toEqual([{ own: null, other: null }])
}

async function expectFilterAnsweredAtOnce(fixtures: Fixtures) {
  // GIVEN: a customer added in the operations database after the start
  await actAs(fixtures, 'member', 'maya@atelier-lefort.example')
  await fixtures.executeQuery(
    "INSERT INTO crm.customers VALUES (5, 'Menuiserie Roux', 'devis@roux.example', 'standard', 3000.00)"
  )

  // WHEN: Maya lists the standard customers by company, descending
  const filter = JSON.stringify({ and: [{ field: 'tier', operator: 'equals', value: 'standard' }] })
  const companies = await companiesOf(
    fixtures.request,
    `?filter=${encodeURIComponent(filter)}&sort=company:desc`
  )

  // THEN: the new customer is there, in order, read from the outside table
  expect(companies).toEqual([
    'Scierie du Hainaut',
    'Menuiserie Roux',
    'Boulangerie Martin',
    'Atelier Lefort',
  ])
}

async function expectPermissionsBeforeTheSource(fixtures: Fixtures) {
  // GIVEN: Victor, a viewer, whom the table does not admit
  await actAs(fixtures, 'viewer', 'victor@atelier-lefort.example')

  // WHEN / THEN: the list and a record are missing to him
  expect((await fixtures.request.get('/api/tables/customers/records')).status()).toBe(404)
  expect((await fixtures.request.get('/api/tables/customers/records/1')).status()).toBe(404)

  // GIVEN: Maya, a member
  await actAs(fixtures, 'member', 'maya@atelier-lefort.example')

  // WHEN / THEN: the gold customer her row rule hides is missing to her
  const hidden = await fixtures.request.get('/api/tables/customers/records/2')
  const absent = await fixtures.request.get('/api/tables/customers/records/999')
  expect(hidden.status()).toBe(404)
  expect(await hidden.text()).toBe(await absent.text())

  // AND: the credit limit she may not read is absent from every row she reads
  const list = (await (
    await fixtures.request.get('/api/tables/customers/records')
  ).json()) as ListAnswer
  expect(list.records.length).toBeGreaterThan(0)
  for (const record of list.records) expect(record.fields).not.toHaveProperty('credit_limit')
}

async function expectDeclaredWritesOnly(fixtures: Fixtures) {
  // GIVEN: Amel, an administrator
  await actAs(fixtures, 'admin', 'amel@atelier-lefort.example')

  // WHEN: she raises the Scierie's credit limit
  const raised = await fixtures.request.patch('/api/tables/customers/records/1', {
    data: { fields: { credit_limit: 7500 } },
  })

  // THEN: the outside row holds the new limit
  expect(raised.status(), await raised.text()).toBe(200)
  const limit = await fixtures.executeQuery(
    'SELECT credit_limit::text AS credit_limit FROM crm.customers WHERE customer_id = 1'
  )
  expect(limit.rows).toEqual([{ credit_limit: '7500.00' }])

  // WHEN: she deletes a supplier, whose source declares no write
  const deleted = await fixtures.request.delete('/api/tables/suppliers/records/1')

  // THEN: the delete is a write she may not make, and the outside row stays
  expect(deleted.status()).toBe(404)
  const suppliers = await fixtures.executeQuery('SELECT supplier_id FROM crm.suppliers ORDER BY 1')
  expect(suppliers.rows).toEqual([{ supplier_id: 1 }, { supplier_id: 2 }])
}

async function expectUnreachableAtStart(fixtures: Fixtures, outside: Outside, relay: Relay) {
  // GIVEN: the app pointed at the relay, which refuses every connection
  await bootOperations(
    fixtures,
    outside,
    { host: '127.0.0.1', port: relay.port },
    {
      SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${String(relay.port)}`,
    }
  )

  // WHEN: Amel, an administrator, lists the customers
  await actAs(fixtures, 'admin', 'amel@atelier-lefort.example')
  const admitted = await fixtures.request.get('/api/tables/customers/records')

  // THEN: the app is up, and she is told the source is unavailable, nothing more
  await expectSourceUnavailable(admitted, outside)
  expect(Number(admitted.headers()['retry-after'])).toBeGreaterThan(0)

  // AND: Victor, whom the table does not admit, is told it does not exist
  await actAs(fixtures, 'viewer', 'victor@atelier-lefort.example')
  expect((await fixtures.request.get('/api/tables/customers/records')).status()).toBe(404)
}

async function expectRecoveryWithoutRestart(fixtures: Fixtures, relay: Relay) {
  // GIVEN: the database comes back
  relay.open()
  await actAs(fixtures, 'admin', 'amel@atelier-lefort.example')

  // WHEN / THEN: within the check's period, the same read is served
  await expect
    .poll(async () => (await fixtures.request.get('/api/tables/customers/records')).status(), {
      timeout: 45_000,
      intervals: [2000],
    })
    .toBe(200)
  expect(relay.relayed()).toBeGreaterThan(0)
}

async function expectOutsideErrorNeverEchoed(
  fixtures: Fixtures,
  outside: Outside,
  serverOutput: () => string
) {
  // GIVEN: the operations role loses its read grant after the start
  await actAs(fixtures, 'admin', 'amel@atelier-lefort.example')
  await fixtures.executeQuery(`REVOKE SELECT ON crm.suppliers FROM ${outside.role}`)

  // WHEN: Amel lists the suppliers
  const refused = await fixtures.request.get('/api/tables/suppliers/records')

  // THEN: she gets 503 without the database's own words
  await expectSourceUnavailable(refused, outside)
  expect((await refused.text()).toLowerCase()).not.toContain('permission denied')

  // AND: the log names the connection, never the password
  await expect.poll(() => serverOutput()).toContain('ops-db')
  expect(serverOutput()).not.toContain(READER_PASSWORD)

  // The grant is given back, so a later start finds the suppliers' columns again.
  await fixtures.executeQuery(`GRANT SELECT ON crm.suppliers TO ${outside.role}`)
}

async function expectMissingColumnStopsStart(fixtures: Fixtures, outside: Outside) {
  // WHEN: the app declares a phone the outside table does not have
  const refusal = await bootRefusal(
    fixtures.startServerWithSchema(
      operationsApp(outside, {
        customersFields: [...customerFields, { id: 6, name: 'phone', type: 'phone-number' }],
      }) as never,
      { env: sourceEnv(outside) } as never
    )
  )

  // THEN: the start stops, naming the table, the field and the column
  expect(refusal).toBeDefined()
  expect(refusal).toContain("'customers'")
  expect(refusal).toContain("'phone'")
  expect(refusal).toContain('crm.customers')
}

async function expectTlsNeverInClearText(
  fixtures: Fixtures,
  outside: Outside,
  serverOutput: () => string
) {
  // GIVEN: the app requiring TLS of a server that offers none
  await bootOperations(fixtures, outside, { tls: 'verify-full' })
  await actAs(fixtures, 'admin', 'amel@atelier-lefort.example')

  // WHEN: Amel lists the customers
  const refused = await fixtures.request.get('/api/tables/customers/records')

  // THEN: she gets 503, and the log names TLS as the cause
  await expectSourceUnavailable(refused, outside)
  await expect.poll(() => serverOutput().toLowerCase()).toContain('tls')
}

async function expectClearTextNeedsListedHost(fixtures: Fixtures, outside: Outside) {
  // WHEN: the app disables TLS toward a host the operator has not listed
  const refusal = await bootRefusal(
    fixtures.startServerWithSchema(
      operationsApp(outside) as never,
      { env: sourceEnv(outside, { SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: '' }) } as never
    )
  )

  // THEN: the start stops, naming the connection and the list
  expect(refusal).toBeDefined()
  expect(refusal).toContain("'ops-db'")
  expect(refusal).toContain('SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS')
}

async function expectPrivateAddressRefusedUnlessListed(
  fixtures: Fixtures,
  outside: Outside,
  relay: Relay,
  serverOutput: () => string
) {
  // GIVEN: the private-network lift off, the relay open, and its address not listed
  relay.open()
  const arrivedBefore = relay.arrived()
  await bootOperations(
    fixtures,
    outside,
    { host: '127.0.0.1', port: relay.port, tls: 'verify-full' },
    { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '', SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: '' }
  )
  await actAs(fixtures, 'admin', 'amel@atelier-lefort.example')

  // WHEN: Amel lists the customers
  const refused = await fixtures.request.get('/api/tables/customers/records')

  // THEN: 503, the log names the refused address, and nothing reached the relay
  await expectSourceUnavailable(refused, outside)
  await expect.poll(() => serverOutput().toLowerCase()).toContain('address refused')
  expect(relay.arrived()).toBe(arrivedBefore)

  // GIVEN: the same app with the relay's address listed (which also admits clear text)
  await bootOperations(
    fixtures,
    outside,
    { host: '127.0.0.1', port: relay.port, tls: 'disable' },
    {
      SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
      SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${String(relay.port)}`,
    }
  )
  await actAs(fixtures, 'admin', 'amel@atelier-lefort.example')

  // WHEN / THEN: the same read goes through the relay
  expect((await fixtures.request.get('/api/tables/customers/records')).status()).toBe(200)
  expect(relay.relayed()).toBeGreaterThan(0)
}

async function expectUnlistedSourceRefused(
  fixtures: Fixtures,
  outside: Outside,
  relay: Relay,
  serverOutput: () => string
) {
  // GIVEN: the relay open, on a server whose operator lists the payment partner alone
  relay.open()
  await bootOperations(
    fixtures,
    outside,
    { host: '127.0.0.1', port: relay.port, tls: 'disable' },
    {
      SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${String(relay.port)}`,
      SOVRIUM_EGRESS_ALLOW_HOSTS: 'api.payments.example',
    }
  )

  // WHEN: Amel lists the customers of the outside database, the app having started
  await actAs(fixtures, 'admin', 'amel@atelier-lefort.example')
  const refused = await fixtures.request.get('/api/tables/customers/records')

  // THEN: 503, the log says the address is refused, and nothing reached the relay
  await expectSourceUnavailable(refused, outside)
  await expect.poll(() => serverOutput().toLowerCase()).toContain('address refused')
  expect(relay.arrived()).toBe(0)

  // GIVEN: the same app with the address of the database listed
  await bootOperations(
    fixtures,
    outside,
    { host: '127.0.0.1', port: relay.port, tls: 'disable' },
    {
      SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${String(relay.port)}`,
      SOVRIUM_EGRESS_ALLOW_HOSTS: 'api.payments.example,127.0.0.1',
    }
  )
  await actAs(fixtures, 'admin', 'amel@atelier-lefort.example')

  // WHEN / THEN: the same read goes through
  expect((await fixtures.request.get('/api/tables/customers/records')).status()).toBe(200)
}

/** Write one app as a temporary JSON config. */
const writeConfig = (app: Record<string, unknown>) =>
  createTempConfigFile(JSON.stringify(app), 'json')

async function expectValidateRefusals() {
  // GIVEN: a valid app, and four apps each holding one refused declaration
  const outside: Outside = {
    host: 'db.atelier-lefort.example',
    port: 5432,
    database: 'operations',
    role: 'reader',
  }
  const base = operationsApp(outside)
  const [, customers, suppliers] = base.tables
  const sftp = {
    name: 'carrier-sftp',
    type: 'sftp',
    props: {
      host: 'sftp.carrier.example',
      username: 'acme-orders',
      password: '$env.OPS_DB_PASSWORD',
      hostKeyFingerprint: 'SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk',
    },
  }
  const valid = await writeConfig({ ...base, tables: [visitsTable, customers, suppliers] })
  const refused = [
    {
      what: 'a relationship to an outside table',
      config: await writeConfig({
        ...base,
        tables: [
          {
            ...visitsTable,
            fields: [
              ...visitsTable.fields,
              {
                id: 3,
                name: 'customer',
                type: 'relationship',
                relatedTable: 'customers',
                relationType: 'many-to-one',
              },
            ],
          },
          customers,
        ],
      }),
    },
    {
      what: 'a formula on an outside table',
      config: await writeConfig({
        ...base,
        tables: [
          visitsTable,
          {
            ...customers,
            fields: [
              ...customerFields,
              { id: 6, name: 'label', type: 'formula', formula: 'company', resultType: 'text' },
            ],
          },
        ],
      }),
    },
    {
      what: 'a delete permission its source does not declare',
      config: await writeConfig({
        ...base,
        tables: [
          visitsTable,
          { ...suppliers, permissions: { read: ['admin'], delete: ['admin'] } },
        ],
      }),
    },
    {
      what: 'a source on a connection that is not a database',
      config: await writeConfig({
        ...base,
        connections: [...base.connections, sftp],
        tables: [
          visitsTable,
          { ...suppliers, source: { ...suppliers.source, connection: 'carrier-sftp' } },
        ],
      }),
    },
  ]
  try {
    // WHEN: the valid app is validated
    // THEN: it passes, so each refusal below is the one under test
    const control = await captureCliCommand('validate', [valid])
    expect(control.exitCode, `${control.stdout}${control.stderr}`).toBe(0)

    for (const { what, config } of refused) {
      // WHEN: each refused app is validated
      const result = await captureCliCommand('validate', [config])

      // THEN: it is refused, naming the table
      expect(result.exitCode, what).not.toBe(0)
      const said = `${result.stdout}${result.stderr}`
      expect(said, what).toMatch(/'(customers|suppliers)'/)
    }
  } finally {
    await cleanupTempConfigFile(valid)
    for (const { config } of refused) await cleanupTempConfigFile(config)
  }
}

async function expectExportNamesTablesHeldElsewhere(fixtures: Fixtures) {
  // GIVEN: Paul, a member whose address is the Atelier Lefort's
  await actAs(fixtures, 'member', 'paul@atelier-lefort.example')

  // WHEN: he exports his data
  const response = await fixtures.request.get('/api/account/export')

  // THEN: the suppliers are named as held elsewhere, and his customer row is carried
  expect(response.status()).toBe(200)
  const exported = (await response.json()) as {
    heldElsewhere?: ReadonlyArray<{
      tableSlug: string
      connection: string
      records?: ReadonlyArray<{ recordId: string; fields: Record<string, unknown> }>
    }>
  }
  const byTable = new Map((exported.heldElsewhere ?? []).map((entry) => [entry.tableSlug, entry]))
  expect(byTable.get('suppliers')).toEqual({ tableSlug: 'suppliers', connection: 'ops-db' })
  expect(byTable.get('customers')?.connection).toBe('ops-db')
  expect(byTable.get('customers')?.records).toEqual([
    expect.objectContaining({
      recordId: '3',
      fields: expect.objectContaining({
        company: 'Atelier Lefort',
        email: 'paul@atelier-lefort.example',
      }),
    }),
  ])
}

async function expectErasureReachesTheSource(fixtures: Fixtures) {
  // GIVEN: Paul, a member whose address is the Atelier Lefort's
  const paul = (await actAs(fixtures, 'member', 'paul@atelier-lefort.example')) as {
    user: { id: string }
  }

  // WHEN: his erasure is scheduled, its grace window collapsed, and the sweep run
  const scheduled = await fixtures.request.post('/api/account/delete', { data: { confirm: true } })
  expect(scheduled.status()).toBe(202)
  await fixtures.executeQuery(
    `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
    [paul.user.id]
  )
  const purge = await fixtures.request.post('/api/account/purge-due', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  expect(purge.status()).toBe(200)

  // THEN: his customer row is gone from the operations database, and only his
  await expect
    .poll(async () =>
      (await fixtures.executeQuery('SELECT customer_id FROM crm.customers ORDER BY 1')).rows.map(
        (row) => Number(row['customer_id'])
      )
    )
    .not.toContain(3)
  const left = await fixtures.executeQuery('SELECT customer_id FROM crm.customers ORDER BY 1')
  expect(left.rows.map((row) => Number(row['customer_id']))).toEqual(
    expect.arrayContaining([1, 2, 4])
  )
}

async function expectSlowStatementCancelled(fixtures: Fixtures, outside: Outside) {
  // GIVEN: Amel, an administrator, and a view that takes seconds per row
  await actAs(fixtures, 'admin', 'amel@atelier-lefort.example')

  // WHEN: she lists it, under a one-second statement timeout
  const startedAt = Date.now()
  const refused = await fixtures.request.get('/api/tables/slow_customers/records')

  // THEN: she gets 503 within the bound
  await expectSourceUnavailable(refused, outside)
  expect(Date.now() - startedAt).toBeLessThan(2500)

  // AND: no statement of the operations role is left running
  await expect
    .poll(
      async () =>
        Number(
          (
            await fixtures.executeQuery(
              "SELECT count(*) AS n FROM pg_stat_activity WHERE usename = $1 AND state = 'active'",
              [outside.role]
            )
          ).rows[0]?.['n']
        ),
      { timeout: 3000 }
    )
    .toBe(0)
}

/** A start of the operations app whose connection still sets `statementTimeoutMs` is refused. */
async function expectConnectionBoundRefused(fixtures: Fixtures, outside: Outside) {
  const app = operationsApp(outside)
  const withOwnBound = {
    ...app,
    connections: app.connections.map((connection) => ({
      ...connection,
      props: { ...connection.props, statementTimeoutMs: 5000 },
    })),
  }
  await expect(
    fixtures.startServerWithSchema(withOwnBound as never, { env: sourceEnv(outside) } as never)
  ).rejects.toThrow(
    '`statementTimeoutMs` has been removed from connection `props`: set `SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS` on the server'
  )
}

// ─── The second batch of criteria (DEC-1538 Amendment A3) ──────────────────

/** Schedule `userId`'s erasure, collapse its grace window and run the sweep once. */
async function eraseAccountNow(fixtures: Fixtures, userId: string): Promise<void> {
  const scheduled = await fixtures.request.post('/api/account/delete', { data: { confirm: true } })
  expect(scheduled.status()).toBe(202)
  await fixtures.executeQuery(
    `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
    [userId]
  )
  // A thousand rows go one statement each, over ten seconds of them on a loaded machine. Sent a
  // body, the server bounds the sweep by the API's deadline (30 s); the caller waits past it, so
  // a sweep that is too slow is told by the server's own answer.
  const purge = await fixtures.request.post('/api/account/purge-due', {
    headers: INTERNAL_SCHEDULER_HEADERS,
    data: {},
    timeout: 35_000,
  })
  expect(purge.status(), await purge.text()).toBe(200)
}

const countOf = async (fixtures: Fixtures, query: string, params: unknown[] = []) =>
  Number((await fixtures.executeQuery(query, params)).rows[0]?.['n'])

async function expectErasureReachesEveryRow(fixtures: Fixtures) {
  // GIVEN: the Atelier Lefort's address on 1,005 archived customer rows besides its own
  await fixtures.executeQuery(
    `INSERT INTO crm.customers
       SELECT 1000 + g, 'Atelier Lefort, archive ' || g, 'paul@atelier-lefort.example', 'standard', 0
       FROM generate_series(1, 1005) AS g`
  )
  const paul = (await actAs(fixtures, 'member', 'paul@atelier-lefort.example')) as {
    user: { id: string }
  }

  // WHEN: Paul's account is erased by one sweep
  await eraseAccountNow(fixtures, paul.user.id)

  // THEN: no row of the operations database holds his address any more
  await expect
    .poll(() =>
      countOf(
        fixtures,
        "SELECT count(*) AS n FROM crm.customers WHERE email_address = 'paul@atelier-lefort.example'"
      )
    )
    .toBe(0)

  // AND: every other row is still there, and so is nothing of his account
  expect(
    await countOf(
      fixtures,
      'SELECT count(*) AS n FROM crm.customers WHERE customer_id IN (1, 2, 4)'
    )
  ).toBe(3)
  expect(
    await countOf(fixtures, 'SELECT count(*) AS n FROM auth.user WHERE id = $1', [paul.user.id])
  ).toBe(0)
}

/** A contact list whose address is unique, as most are, erased by anonymising. */
async function layOutContacts(fixtures: Fixtures, outside: Outside): Promise<void> {
  for (const statement of [
    `CREATE TABLE crm.contacts (
       contact_id integer PRIMARY KEY,
       full_name text,
       email text UNIQUE,
       phone text
     )`,
    `INSERT INTO crm.contacts VALUES
       (1, 'Anna Lefort', 'anna@atelier-lefort.example', '+33 3 53 01 10 11'),
       (2, 'Bruno Morel', 'Bruno.Morel@Quincaillerie-Morel.example', '+33 4 65 71 18 40'),
       (3, 'Chloé Martin', 'chloe@boulangerie-martin.example', '+33 1 99 00 33 07')`,
    `GRANT SELECT, UPDATE ON crm.contacts TO ${outside.role}`,
  ]) {
    await fixtures.executeQuery(statement)
  }
}

const contactsTable = {
  id: 43,
  name: 'contacts',
  source: {
    connection: 'ops-db',
    table: 'crm.contacts',
    primaryKey: 'contact_id',
    write: ['update'] as const,
    personalData: { userField: 'email', erasure: 'anonymise' as const },
  },
  fields: [
    { id: 1, name: 'contact_id', type: 'integer' as const },
    { id: 2, name: 'full_name', type: 'single-line-text' as const },
    { id: 3, name: 'email', type: 'email' as const },
    { id: 4, name: 'phone', type: 'phone-number' as const },
  ],
  permissions: { read: ['admin'], update: ['admin'] },
}

async function expectAnonymiseRespectsTheColumns(fixtures: Fixtures, outside: Outside) {
  // GIVEN: the app reading the contacts, Anna and Bruno members with their addresses
  await fixtures.startServerWithSchema(
    {
      ...operationsApp(outside),
      tables: [...operationsApp(outside).tables, contactsTable],
    } as never,
    { env: sourceEnv(outside) } as never
  )
  const anna = (await actAs(fixtures, 'member', 'anna@atelier-lefort.example')) as {
    user: { id: string }
  }
  await eraseAccountNow(fixtures, anna.user.id)
  const bruno = (await actAs(fixtures, 'member', 'bruno.morel@quincaillerie-morel.example')) as {
    user: { id: string }
  }

  // WHEN: Bruno's account is erased too, his address written in capitals over there
  await eraseAccountNow(fixtures, bruno.user.id)

  // THEN: both rows are kept with nothing of either person left in them
  await expect
    .poll(async () =>
      (
        await fixtures.executeQuery(
          'SELECT contact_id, full_name, email, phone FROM crm.contacts ORDER BY contact_id'
        )
      ).rows.map((row) => [Number(row['contact_id']), row['full_name'], row['email'], row['phone']])
    )
    .toEqual([
      [1, null, null, null],
      [2, null, null, null],
      [3, 'Chloé Martin', 'chloe@boulangerie-martin.example', '+33 1 99 00 33 07'],
    ])

  // AND: both accounts are gone
  expect(
    await countOf(fixtures, 'SELECT count(*) AS n FROM auth.user WHERE id IN ($1, $2)', [
      anna.user.id,
      bruno.user.id,
    ])
  ).toBe(0)
}

const filterQuery = (filter: unknown) => `?filter=${encodeURIComponent(JSON.stringify(filter))}`

async function expectCallerMistakesAnswered400(fixtures: Fixtures) {
  // GIVEN: Amel, an administrator
  await actAs(fixtures, 'admin', 'amel@atelier-lefort.example')

  // WHEN: she sends requests the engine can judge wrong before asking the database
  const mistakes = [
    filterQuery({ field: 'tier', operator: 'resembles', value: 'gold' }),
    filterQuery({ field: 'customer_id', operator: 'in', value: ['one', 'two'] }),
    '?page=1e300',
  ]
  for (const query of mistakes) {
    const answer = await fixtures.request.get(`/api/tables/customers/records${query}`)

    // THEN: each is a 400 of her request, never the source's 503
    expect(answer.status(), query).toBe(400)
    expect(answer.headers()['retry-after'], query).toBeUndefined()
  }

  // WHEN: she opens ids no row of an integer key can hold
  for (const id of ['99999999999', 'customer-3']) {
    const answer = await fixtures.request.get(`/api/tables/customers/records/${id}`)

    // THEN: each is the records API's 404
    expect(answer.status(), id).toBe(404)
  }

  // AND: the source was never marked unavailable: the next read is served
  expect(await companiesOf(fixtures.request, '?sort=customer_id:asc')).toEqual([
    'Scierie du Hainaut',
    'Quincaillerie Morel',
    'Atelier Lefort',
    'Boulangerie Martin',
  ])
}

async function expectMalformedIdIsPlain404(fixtures: Fixtures) {
  // GIVEN: Amel, an administrator
  await actAs(fixtures, 'admin', 'amel@atelier-lefort.example')

  // WHEN: she opens a record whose id is a broken percent-encoding
  const broken = await fixtures.request.get('/api/tables/customers/records/%E0%A4%A')

  // THEN: it is a 404, not a server error
  expect(broken.status()).toBe(404)

  // GIVEN: Maya, a member, who may not read the slow customers
  await actAs(fixtures, 'member', 'maya@atelier-lefort.example')

  // WHEN: she opens the same broken id there and on a table that does not exist
  const outside = await fixtures.request.get('/api/tables/slow_customers/records/%E0%A4%A')
  const missing = await fixtures.request.get('/api/tables/no_such_table/records/%E0%A4%A')

  // THEN: both are the same 404, so nothing tells her the first table exists
  expect(outside.status()).toBe(404)
  expect(missing.status()).toBe(404)
  expect(await outside.json()).toEqual(await missing.json())
}

/** The customers, with members allowed to add one. */
const creatingApp = (outside: Outside) => {
  const app = operationsApp(outside)
  const [own, customers, ...rest] = app.tables
  return {
    ...app,
    tables: [
      own,
      {
        ...customers,
        source: { ...customers.source, write: ['create', 'update', 'delete'] as const },
        permissions: { ...customers.permissions, create: ['admin', 'member'] },
      },
      ...rest,
    ],
  }
}

/** A member's create of a standard customer, carrying `extra` beside its fields. */
const createCustomerCarrying = (
  fixtures: Fixtures,
  customerId: number,
  extra: Record<string, unknown>
) =>
  fixtures.request.post('/api/tables/customers/records', {
    data: {
      fields: {
        customer_id: customerId,
        company: `Menuiserie Duval ${String(customerId)}`,
        tier: 'standard',
        ...extra,
      },
    },
  })

async function expectRefusedCreateHidesHiddenRows(fixtures: Fixtures, outside: Outside) {
  // GIVEN: the app letting members add customers, the role allowed to insert
  await fixtures.executeQuery(`GRANT INSERT ON crm.customers TO ${outside.role}`)
  await fixtures.startServerWithSchema(
    creatingApp(outside) as never,
    {
      env: sourceEnv(outside),
    } as never
  )
  await actAs(fixtures, 'member', 'maya@atelier-lefort.example')
  const create = (customerId: number) =>
    fixtures.request.post('/api/tables/customers/records', {
      data: {
        fields: { customer_id: customerId, company: 'Menuiserie Duval', tier: 'standard' },
      },
    })

  // WHEN: Maya adds a customer under the key of a gold customer her row rule hides
  const hidden = await create(2)
  const outOfReach = await fixtures.request.post('/api/tables/no_such_table/records', {
    data: { fields: { company: 'Menuiserie Duval' } },
  })

  // THEN: she gets the 404 of a write out of her reach, body for body
  expect(hidden.status()).toBe(404)
  expect(await hidden.json()).toEqual(await outOfReach.json())

  // WHEN: she uses the key of a customer she reads, then a free key
  const visible = await create(1)
  const fresh = await create(9)

  // THEN: the first is the source's refusal, the second is added
  expect(visible.status()).toBe(409)
  expect(((await visible.json()) as { code: string }).code).toBe('SOURCE_REFUSED_WRITE')
  expect(fresh.status()).toBe(201)
  expect(
    await countOf(
      fixtures,
      "SELECT count(*) AS n FROM crm.customers WHERE company = 'Menuiserie Duval'"
    )
  ).toBe(1)
}

async function expectNonJsonWritesRefused(fixtures: Fixtures) {
  // GIVEN: Amel, an administrator, and the credit limit as it stands
  await actAs(fixtures, 'admin', 'amel@atelier-lefort.example')
  const limitOf = async () =>
    (
      await fixtures.executeQuery(
        'SELECT credit_limit::text AS credit_limit FROM crm.customers WHERE customer_id = 1'
      )
    ).rows
  const before = await limitOf()

  // WHEN: she sends an update whose body is not declared as JSON
  const update = await fixtures.request.patch('/api/tables/customers/records/1', {
    headers: { 'content-type': 'text/plain' },
    data: Buffer.from('{"fields":{"credit_limit":9000}}'),
  })

  // THEN: it is refused as an unsupported media type, and the row is unchanged
  expect(update.status()).toBe(415)
  expect(((await update.json()) as { code: string }).code).toBe('UNSUPPORTED_MEDIA_TYPE')
  expect(await limitOf()).toEqual(before)

  // GIVEN: Victor, a viewer, whom the table does not admit
  await actAs(fixtures, 'viewer', 'victor@atelier-lefort.example')

  // WHEN: he sends the same body
  const stranger = await fixtures.request.patch('/api/tables/customers/records/1', {
    headers: { 'content-type': 'text/plain' },
    data: Buffer.from('{"fields":{"credit_limit":9000}}'),
  })

  // THEN: he gets 404, as for a table that does not exist
  expect(stranger.status()).toBe(404)
}

async function expectRoadsRefusedAtValidate() {
  // GIVEN: the operations app with the customers shown on a page, and apps reaching them another way
  const outside: Outside = {
    host: 'db.atelier-lefort.example',
    port: 5432,
    database: 'operations',
    role: 'reader',
  }
  const base = operationsApp(outside)
  const [own, customers] = base.tables
  const shown = {
    ...base,
    tables: [own, customers],
    pages: [
      {
        name: 'customers',
        path: '/customers',
        meta: { lang: 'en-GB', title: 'Customers', description: 'Our customers' },
        components: [
          {
            type: 'table',
            dataSource: { table: 'customers' },
            columns: [{ field: 'company' }, { field: 'tier' }],
          },
        ],
      },
    ],
  }
  const roads = [
    {
      what: 'an automation step reading the table',
      config: {
        ...base,
        tables: [own, customers],
        automations: [
          {
            name: 'weekly-digest',
            trigger: { type: 'cron', expression: '0 7 * * 1' },
            actions: [
              {
                name: 'readCustomers',
                type: 'record',
                operator: 'list',
                props: { table: 'customers' },
              },
            ],
          },
        ],
      },
    },
    {
      what: 'a form adding rows to the table',
      config: {
        ...base,
        tables: [own, customers],
        forms: [
          {
            id: 1,
            name: 'new-customer',
            title: 'New customer',
            submitTo: { table: 'customers' },
            fields: [{ kind: 'table-field', column: 'company', required: true }],
          },
        ],
      },
    },
  ]
  const valid = await writeConfig(shown)
  const refused = await Promise.all(
    roads.map(async ({ what, config }) => ({ what, file: await writeConfig(config) }))
  )
  try {
    // WHEN: the app showing the customers on a page is validated
    // THEN: it passes, so each refusal below is the one under test
    const control = await captureCliCommand('validate', [valid])
    expect(control.exitCode, `${control.stdout}${control.stderr}`).toBe(0)

    for (const { what, file } of refused) {
      // WHEN: each app reaching the customers by a road that does not serve an outside table is validated
      const result = await captureCliCommand('validate', [file])

      // THEN: it is refused, naming the table and saying its rows live elsewhere
      expect(result.exitCode, what).not.toBe(0)
      const said = `${result.stdout}${result.stderr}`
      expect(said, what).toContain("'customers'")
      expect(said, what).toContain('outside database')
    }
  } finally {
    await cleanupTempConfigFile(valid)
    for (const { file } of refused) await cleanupTempConfigFile(file)
  }
}

async function expectDataProtectionRefusedOnOutsideTables() {
  // GIVEN: the operations app with a mask rule on its own visits table, and apps
  // carrying a mask rule or a block rule on the outside customers table
  const outside: Outside = {
    host: 'db.atelier-lefort.example',
    port: 5432,
    database: 'operations',
    role: 'reader',
  }
  const base = operationsApp(outside)
  const [own, customers] = base.tables
  const maskedVisits = {
    ...own,
    dataProtection: [{ detect: 'phone', fields: ['subject'], action: 'mask' }],
  }
  const valid = await writeConfig({ ...base, tables: [maskedVisits, customers] })
  const rules = [
    {
      what: 'a mask rule on the outside table',
      file: await writeConfig({
        ...base,
        tables: [
          own,
          {
            ...customers,
            dataProtection: [{ detect: 'email', fields: ['company'], action: 'mask' }],
          },
        ],
      }),
    },
    {
      what: 'a block rule on the outside table',
      file: await writeConfig({
        ...base,
        tables: [
          own,
          {
            ...customers,
            dataProtection: [{ detect: 'card-number', fields: ['company'], action: 'block' }],
          },
        ],
      }),
    },
  ]
  try {
    // WHEN: the app masking a field of its own table is validated
    // THEN: it passes, so each refusal below is the one under test
    const control = await captureCliCommand('validate', [valid])
    expect(control.exitCode, `${control.stdout}${control.stderr}`).toBe(0)

    for (const { what, file } of rules) {
      // WHEN: each app declaring a data-protection rule on the outside table is validated
      const result = await captureCliCommand('validate', [file])

      // THEN: it is refused, naming the table, the key and where its rows live
      expect(result.exitCode, what).not.toBe(0)
      const said = `${result.stdout}${result.stderr}`
      expect(said, what).toContain("'customers'")
      expect(said, what).toContain('dataProtection')
      expect(said, what).toContain('outside database')
    }
  } finally {
    await cleanupTempConfigFile(valid)
    for (const { file } of rules) await cleanupTempConfigFile(file)
  }
}

async function expectPageShowsOutsideRows(fixtures: Fixtures, page: Page, outside: Outside) {
  // GIVEN: the operations app with a page listing the customers
  await fixtures.startServerWithSchema(
    {
      ...operationsApp(outside),
      pages: [
        {
          name: 'customers',
          path: '/customers',
          meta: { lang: 'en-GB', title: 'Customers', description: 'Our customers' },
          components: [
            {
              type: 'table',
              dataSource: { table: 'customers' },
              columns: [{ field: 'company' }, { field: 'tier' }],
            },
          ],
        },
      ],
    } as never,
    { env: sourceEnv(outside) } as never
  )
  await actAs(fixtures, 'member', 'maya@atelier-lefort.example')

  // WHEN: Maya, a member, opens the page
  await page.goto('/customers')

  // THEN: the table shows the customers her row rule lets her read, and not the gold one
  const table = page.getByRole('table')
  await expect(table).toBeVisible()
  for (const company of ['Scierie du Hainaut', 'Atelier Lefort', 'Boulangerie Martin']) {
    await expect(table.getByRole('row').filter({ hasText: company })).toHaveCount(1)
  }
  await expect(table).not.toContainText('Quincaillerie Morel')
}

async function expectRunTimeRoadFailsCleanly(fixtures: Fixtures, outside: Outside) {
  // GIVEN: an automation whose code step names its table only when it runs
  await fixtures.startServerWithSchema(
    {
      ...operationsApp(outside),
      automations: [
        {
          name: 'read-named-table',
          trigger: { type: 'manual', requiredRole: 'admin' },
          actions: [
            {
              name: 'readNamed',
              type: 'code',
              operator: 'runTypescript',
              props: {
                inputData: { table: '{{trigger.data.table}}' },
                code: [
                  'async function execute(context) {',
                  '  return context.actions.record.create({',
                  '    table: context.inputData.table,',
                  "    data: { company: 'Menuiserie Duval', tier: 'standard' },",
                  '  })',
                  '}',
                ].join('\n'),
              },
            },
          ],
        },
      ],
    } as never,
    { env: sourceEnv(outside) } as never
  )
  await actAs(fixtures, 'admin', 'amel@atelier-lefort.example')

  // WHEN: Amel runs it naming the customers
  const started = await fixtures.request.post('/api/automations/read-named-table/trigger', {
    data: { table: 'customers' },
  })
  expect([200, 202]).toContain(started.status())
  await expect
    .poll(
      async () => (await getLatestRunByName(fixtures.executeQuery, 'read-named-table')).status,
      {
        timeout: 30_000,
      }
    )
    .toMatch(/^(completed|failed|exhausted)$/)

  // THEN: the step failed with a sentence naming the table, and no word of the database's own
  const run = await getLatestRunByName(fixtures.executeQuery, 'read-named-table')
  expect(run.status).toBe('failed')
  const steps = (await findRunSteps(fixtures.executeQuery, run.id)) as unknown as ReadonlyArray<{
    actionName: string
    error: unknown
  }>
  const error = String(steps.find((step) => step.actionName === 'readNamed')?.error ?? '')
  expect(error).toContain("'customers'")
  expect(error).toContain('outside database')
  expect(error.toLowerCase()).not.toMatch(/relation|does not exist|no such table|syntax/)
}

// ─── The third batch of criteria (DEC-1538 Amendment A4) ───────────────────

/** Count the statements of the source's user the outside database is running. */
const activeStatementsOf = (fixtures: Fixtures, outside: Outside) =>
  countOf(
    fixtures,
    "SELECT count(*) AS n FROM pg_stat_activity WHERE usename = $1 AND state = 'active'",
    [outside.role]
  )

/** A note whose one row is 48 MiB of text, made by the database as it is read. */
const hugeNotesTable = {
  id: 44,
  name: 'huge_notes',
  source: { connection: 'ops-db', table: 'crm.huge_notes', primaryKey: 'note_id' },
  fields: [
    { id: 1, name: 'note_id', type: 'integer' as const },
    { id: 2, name: 'body', type: 'long-text' as const },
  ],
  permissions: { read: ['admin'] },
}

async function expectHugeRowNeverTransferred(fixtures: Fixtures, outside: Outside) {
  // GIVEN: a view whose one row is 48 MiB, read through a relay that counts what the database sends
  for (const statement of [
    "CREATE VIEW crm.huge_notes AS SELECT 1 AS note_id, repeat('x', 48 * 1048576) AS body",
    `GRANT SELECT ON crm.huge_notes TO ${outside.role}`,
  ]) {
    await fixtures.executeQuery(statement)
  }
  const relay = await startRelay(outside)
  try {
    relay.open()
    await bootOperations(
      fixtures,
      outside,
      { host: '127.0.0.1', port: relay.port, extraTables: [hugeNotesTable] },
      { SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${String(relay.port)}` }
    )
    await actAs(fixtures, 'admin', 'amel@atelier-lefort.example')

    // WHEN: Amel lists the customers through the relay
    // THEN: they are served, so the relay carries the database's answers
    expect(await companiesOf(fixtures.request)).toContain('Atelier Lefort')
    expect(relay.received()).toBeGreaterThan(0)

    // WHEN: she lists the notes, whose one row is far over the 1 MiB a row may hold
    const before = relay.received()
    const refused = await fixtures.request.get('/api/tables/huge_notes/records')

    // THEN: she is told the source is unavailable
    await expectSourceUnavailable(refused, outside)

    // AND: the engine stopped before the row reached it: far less than the row went through
    expect(relay.received() - before).toBeLessThan(8 * 1_048_576)
  } finally {
    await relay.close()
  }
}

async function expectGoneCallerCancelsStatement(fixtures: Fixtures, page: Page, outside: Outside) {
  // GIVEN: the app with a 20-second statement timeout, and Amel, an administrator, in her browser
  await bootOperations(fixtures, outside, {}, { SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS: '20000' })
  await actAs(fixtures, 'admin', 'amel@atelier-lefort.example')
  await page.goto('/api/tables/suppliers/records')

  // WHEN: she starts reading the view that takes seconds per row
  await page.evaluate(() => {
    const leaving = new AbortController()
    Object.assign(window, { leaving })
    void fetch('/api/tables/slow_customers/records', { signal: leaving.signal }).catch(
      () => undefined
    )
  })

  // THEN: while she waits, its statement runs on the outside database
  await expect
    .poll(() => activeStatementsOf(fixtures, outside), { timeout: 5000 })
    .toBeGreaterThan(0)

  // WHEN: she goes away before the answer
  await page.evaluate(() => (window as unknown as { leaving: AbortController }).leaving.abort())

  // THEN: the statement is cancelled at once, long before its timeout would end it
  await expect.poll(() => activeStatementsOf(fixtures, outside), { timeout: 3000 }).toBe(0)
}

/** Orders keyed by a UUID the app does not declare as a field. */
const ordersTable = {
  id: 45,
  name: 'orders',
  source: { connection: 'ops-db', table: 'crm.orders', primaryKey: 'order_ref' },
  fields: [{ id: 1, name: 'label', type: 'single-line-text' as const }],
  permissions: { read: ['admin', 'member'] },
}

const MOREL_ORDER = '3f2504e0-4f89-11d3-9a0c-0305e82c3301'

async function expectUuidKeyJudgedBeforeTheSource(fixtures: Fixtures, outside: Outside) {
  // GIVEN: orders keyed by a UUID, and the app reading them
  for (const statement of [
    'CREATE TABLE crm.orders (order_ref uuid PRIMARY KEY, label text NOT NULL)',
    `INSERT INTO crm.orders VALUES ('${MOREL_ORDER}', 'Commande Quincaillerie Morel')`,
    `GRANT SELECT ON crm.orders TO ${outside.role}`,
  ]) {
    await fixtures.executeQuery(statement)
  }
  await bootOperations(fixtures, outside, { extraTables: [ordersTable] })
  await actAs(fixtures, 'admin', 'amel@atelier-lefort.example')

  // WHEN: Amel opens the order by its key
  const found = await fixtures.request.get(`/api/tables/orders/records/${MOREL_ORDER}`)

  // THEN: it is served, so the table is reachable
  expect(found.status(), await found.text()).toBe(200)
  expect(((await found.json()) as { fields: Record<string, unknown> }).fields['label']).toBe(
    'Commande Quincaillerie Morel'
  )

  // WHEN: she opens an id that cannot be a UUID
  const impossible = await fixtures.request.get('/api/tables/orders/records/order-42')

  // THEN: it is the records API's 404, not the source's failure
  expect(impossible.status()).toBe(404)
  expect(impossible.headers()['retry-after']).toBeUndefined()

  // AND: the source was never marked unavailable: the orders and the customers are still served
  expect((await fixtures.request.get('/api/tables/orders/records')).status()).toBe(200)
  expect(await companiesOf(fixtures.request)).toContain('Atelier Lefort')
}

async function expectListVerdictBeforeTheQuery(fixtures: Fixtures) {
  // GIVEN: Amel, an administrator, and a filter that is not JSON
  await actAs(fixtures, 'admin', 'amel@atelier-lefort.example')
  const broken = '?filter=not-a-filter'

  // WHEN: she lists the customers with it
  const admitted = await fixtures.request.get(`/api/tables/customers/records${broken}`)

  // THEN: she is told her request is wrong, so the filter is one the engine refuses
  expect(admitted.status()).toBe(400)

  // GIVEN: Victor, a viewer, whom the table does not admit
  await actAs(fixtures, 'viewer', 'victor@atelier-lefort.example')

  // WHEN: he sends the same list request, and the same to a table that does not exist
  const outsideTable = await fixtures.request.get(`/api/tables/customers/records${broken}`)
  const missing = await fixtures.request.get(`/api/tables/no_such_table/records${broken}`)

  // THEN: both are the same 404, so nothing tells him the first table exists
  expect(missing.status()).toBe(404)
  expect(outsideTable.status()).toBe(404)
  expect(await outsideTable.json()).toEqual(await missing.json())
}

/** A filter of `count` conditions, each leaving out one tier the operations database never uses. */
const tierExclusions = (count: number): string =>
  JSON.stringify({
    and: Array.from({ length: count }, (_, index) => ({
      field: 'tier',
      operator: 'notEquals',
      value: `retired tier ${String(index + 1)}`,
    })),
  })

async function expectOutsideListHoldsTheListBounds(fixtures: Fixtures) {
  // GIVEN: Amel, an administrator the customers table admits
  await actAs(fixtures, 'admin', 'amel@atelier-lefort.example')
  const listCustomers = (params: Record<string, string>) =>
    fixtures.request.get('/api/tables/customers/records', { params })

  // WHEN: she lists the customers with 101 conditions, a group 4 levels deep and 11 sort keys
  const tooMany = await listCustomers({ filter: tierExclusions(101) })
  const deepGroup = {
    or: [{ and: [{ or: [{ and: [{ field: 'tier', operator: 'equals', value: 'gold' }] }] }] }],
  }
  const tooDeep = await listCustomers({ filter: JSON.stringify({ and: [deepGroup] }) })
  const tooLongSort = await listCustomers({
    sort: 'company,tier,email_address,credit_limit,customer_id,company:desc,tier:desc,a,b,c,d',
  })

  // THEN: each is refused with 400 naming the limit, as the records API refuses it
  for (const [response, limit] of [
    [tooMany, '100'],
    [tooDeep, '3'],
    [tooLongSort, '10'],
  ] as const) {
    expect(response.status(), await response.text()).toBe(400)
    const body = (await response.json()) as { code?: string; message?: string }
    expect(body.code).toBe('VALIDATION_ERROR')
    expect(body.message).toContain(limit)
  }

  // AND: exactly 100 conditions are answered with every customer
  expect(
    await companiesOf(fixtures.request, `?filter=${encodeURIComponent(tierExclusions(100))}`)
  ).toEqual(
    expect.arrayContaining([
      'Scierie du Hainaut',
      'Quincaillerie Morel',
      'Atelier Lefort',
      'Boulangerie Martin',
    ])
  )

  // GIVEN: Victor, a viewer the table does not admit
  await actAs(fixtures, 'viewer', 'victor@atelier-lefort.example')

  // WHEN: he sends the same 101 conditions to it, and to a table that does not exist
  const outsideTable = await fixtures.request.get(
    `/api/tables/customers/records?filter=${encodeURIComponent(tierExclusions(101))}`
  )
  const missing = await fixtures.request.get(
    `/api/tables/no_such_table/records?filter=${encodeURIComponent(tierExclusions(101))}`
  )

  // THEN: both are the same 404: the bound never speaks before the table's gate
  expect(outsideTable.status()).toBe(404)
  expect(await outsideTable.json()).toEqual(await missing.json())
}

/** The held-elsewhere section of the signed-in person's export, by table. */
async function heldElsewhereByTable(fixtures: Fixtures) {
  const response = await fixtures.request.get('/api/account/export')
  expect(response.status(), await response.text()).toBe(200)
  const exported = (await response.json()) as {
    heldElsewhere?: ReadonlyArray<{
      tableSlug: string
      connection: string
      recordsWithheld?: string
      records?: ReadonlyArray<{ recordId: string; fields: Record<string, unknown> }>
    }>
  }
  return new Map((exported.heldElsewhere ?? []).map((entry) => [entry.tableSlug, entry]))
}

async function expectUnprovenAddressCarriesNoOutsideRow(fixtures: Fixtures) {
  // GIVEN: two customers whose people have no account in the app, Nadia's shop and Olivier's
  await fixtures.executeQuery(
    `INSERT INTO crm.customers VALUES
       (7, 'Boutique Nadia', 'nadia@boutique-nadia.example', 'standard', 1200.00),
       (8, 'Menuiserie Olivier', 'olivier@menuiserie-olivier.example', 'standard', 950.00)`
  )

  // WHEN: someone signs up as a viewer under Olivier's address, never proving it, and exports
  await actAs(fixtures, 'viewer', 'olivier@menuiserie-olivier.example', { verified: false })
  const asViewer = await heldElsewhereByTable(fixtures)

  // THEN: the customers table, which a viewer may not read, is not named and nothing of Olivier is carried
  expect(asViewer.has('customers')).toBe(false)

  // WHEN: someone signs up as a member under Nadia's address, never proving it, and exports
  await actAs(fixtures, 'member', 'nadia@boutique-nadia.example', { verified: false })
  const asMember = await heldElsewhereByTable(fixtures)

  // THEN: the customers table, which a member may read, is named without a row, saying why
  expect(asMember.get('customers')).toEqual({
    tableSlug: 'customers',
    connection: 'ops-db',
    recordsWithheld: 'address-not-verified',
  })

  // WHEN: the same account proves the address and exports again
  await verifyAddress(fixtures, 'nadia@boutique-nadia.example')
  const proven = await heldElsewhereByTable(fixtures)

  // THEN: Nadia's row is carried, so the withholding above was the address, not the table
  expect(proven.get('customers')?.recordsWithheld).toBeUndefined()
  expect(proven.get('customers')?.records).toEqual([
    expect.objectContaining({
      recordId: '7',
      fields: expect.objectContaining({ company: 'Boutique Nadia' }),
    }),
  ])
}

async function expectUnprovenAddressErasesNoOutsideRow(fixtures: Fixtures) {
  // GIVEN: Nadia's shop among the customers, its person without an account, and someone
  // signed up under her address who never proved it, beside Paul, who did
  await fixtures.executeQuery(
    "INSERT INTO crm.customers VALUES (7, 'Boutique Nadia', 'nadia@boutique-nadia.example', 'standard', 1200.00)"
  )
  const unproven = (await actAs(fixtures, 'member', 'nadia@boutique-nadia.example', {
    verified: false,
  })) as { user: { id: string } }

  // WHEN: that account is erased by one sweep
  await eraseAccountNow(fixtures, unproven.user.id)

  // THEN: the account is gone
  await expect
    .poll(() =>
      countOf(fixtures, 'SELECT count(*) AS n FROM auth.user WHERE id = $1', [unproven.user.id])
    )
    .toBe(0)

  // AND: Nadia's row is still in the operations database
  expect(
    await countOf(fixtures, 'SELECT count(*) AS n FROM crm.customers WHERE customer_id = 7')
  ).toBe(1)

  // AND: the audit log says the outside rows were left, and why, naming the table
  const skipped = await fixtures.executeQuery(
    "SELECT metadata FROM system.audit_log WHERE action = 'account.erasure_elsewhere_skipped' AND resource_id = $1",
    [unproven.user.id]
  )
  expect(skipped.rows).toHaveLength(1)
  expect(skipped.rows[0]?.['metadata']).toEqual(
    expect.objectContaining({ reason: 'address-not-verified', tables: ['customers'] })
  )

  // WHEN: Paul, whose address is proven, is erased by the same sweep
  const paul = (await actAs(fixtures, 'member', 'paul@atelier-lefort.example')) as {
    user: { id: string }
  }
  await eraseAccountNow(fixtures, paul.user.id)

  // THEN: his row is gone, so the row left above was the address, not the sweep
  await expect
    .poll(() => countOf(fixtures, 'SELECT count(*) AS n FROM crm.customers WHERE customer_id = 3'))
    .toBe(0)
}

/** The link that erases at once the signed-in account, asked for and mailed to `address`. */
async function askForDeletionLink(fixtures: Fixtures, mailpit: MailpitHelper, address: string) {
  const asked = await fixtures.request.post('/api/auth/delete-user', { data: {} })
  expect(asked.status(), await asked.text()).toBe(200)
  const mail = await mailpit.waitForEmail(
    (one) => one.To[0]?.Address === address && /deletion/i.test(one.Subject)
  )
  const href = extractUrlFromEmail(mail.HTML, /delete-user\/callback/)
  const link = new URL((href ?? '').replaceAll('&amp;', '&'))
  return `${link.pathname}${link.search}`
}

/** Follow the link that erases at once the signed-in account, mailed to `address`. */
async function followDeletionLink(fixtures: Fixtures, mailpit: MailpitHelper, address: string) {
  const link = await askForDeletionLink(fixtures, mailpit, address)
  return fixtures.request.get(link, { maxRedirects: 0 })
}

/** The four people of each engine's app, among the customers of the operations database. */
async function layOutPeopleErasedAtOnce(
  fixtures: Fixtures,
  mailpit: MailpitHelper,
  engines: readonly ('postgres' | 'sqlite')[] = ['postgres', 'sqlite']
) {
  const people = engines.flatMap((engine) => [
    `paul-${engine}@lefort.example`,
    `nadia-${engine}@boutique.example`,
    mailpit.email(`leon-${engine}`),
    mailpit.email(`irma-${engine}`),
  ])
  for (const [index, address] of people.entries()) {
    await fixtures.executeQuery(
      `INSERT INTO crm.customers VALUES (${String(20 + index)}, 'Customer ${String(index)}', ${lit(address)}, 'standard', 0)`
    )
  }
}

/** The doors that erase at once do with the outside rows what the scheduled erasure does (-038). */
async function expectImmediateErasureReachesOutside(
  fixtures: Fixtures,
  mailpit: MailpitHelper,
  engine: 'postgres' | 'sqlite',
  outside: Outside
) {
  const s = sqlFor(engine)
  const relay = await startRelay(outside)
  const reader = new Pool({
    host: outside.host,
    port: outside.port,
    database: outside.database,
    user: outside.role,
    password: READER_PASSWORD,
    max: 1,
  })
  reader.on('error', () => undefined)
  const amel = `amel-${engine}@atelier-lefort.example`
  const [paul, nadia] = [`paul-${engine}@lefort.example`, `nadia-${engine}@boutique.example`]
  const [leon, irma] = [mailpit.email(`leon-${engine}`), mailpit.email(`irma-${engine}`)]
  /** Which of them the app still has an account for, and which the operations database a row. */
  const left = async () => {
    const all = [paul, nadia, leon, irma]
    const accounts = await fixtures.executeQuery(
      `SELECT email FROM ${s.auth('user')} WHERE email IN (${all.map(lit).join(', ')})`
    )
    const rows = await reader.query<{ readonly email_address: string }>(
      'SELECT email_address FROM crm.customers WHERE email_address = ANY($1)',
      [all]
    )
    return {
      accounts: all.filter((one) => accounts.rows.some((row) => row['email'] === one)),
      rows: all.filter((one) => rows.rows.some((row) => row.email_address === one)),
    }
  }
  try {
    // GIVEN: four people among the customers of an operations database that is away, each with
    // an account; Nadia alone never proved her address
    await fixtures.startServerWithSchema(
      operationsApp(outside, { host: '127.0.0.1', port: relay.port }) as never,
      {
        databaseEngine: engine,
        env: sourceEnv(outside, {
          SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${String(relay.port)}`,
        }),
      } as never
    )
    await actAs(fixtures, 'admin', amel, { verified: false })
    const ids = new Map<string, string>()
    for (const person of [paul, nadia, irma, leon]) {
      const account = (await actAs(fixtures, 'member', person, { verified: false })) as {
        user: { id: string }
      }
      ids.set(person, account.user.id)
    }
    await fixtures.executeQuery(
      `UPDATE ${s.auth('user')} SET email_verified = ${engine === 'sqlite' ? '1' : 'true'} WHERE email IN (${[paul, leon, irma].map(lit).join(', ')})`
    )
    const everyone = { accounts: [paul, nadia, leon, irma], rows: [paul, nadia, leon, irma] }
    expect(await left()).toEqual(everyone)
    const remove = (person: string) =>
      fixtures.request.post('/api/auth/admin/remove-user', { data: { userId: ids.get(person) } })

    // WHEN: Léon follows the link that erases his account, and Amel removes Paul's
    const byLink = await followDeletionLink(fixtures, mailpit, leon)
    await actAs(fixtures, 'admin', amel)
    const byAmel = await remove(paul)

    // THEN: both are refused, are told that nothing is done and to ask again, and nobody is erased
    for (const refused of [byLink, byAmel]) {
      const answer = await refused.text()
      expect(refused.status(), answer).toBe(503)
      expect(refused.headers()['retry-after']).toBe('30')
      expect(answer).toMatch(/not erased/i)
      expect(answer).toMatch(/again/i)
      expect(answer).not.toMatch(/crm\.|lefort\.example/)
    }
    expect(await left()).toEqual(everyone)

    // WHEN: the database is back, Amel removes Paul and Nadia, and Irma follows her own link
    relay.open()
    await expect
      .poll(async () => (await fixtures.request.get('/api/tables/customers/records')).status(), {
        timeout: 45_000,
        intervals: [2000],
      })
      .toBe(200)
    for (const person of [paul, nadia]) {
      const removed = await remove(person)
      expect(removed.status(), await removed.text()).toBe(200)
    }
    await actAs(fixtures, 'member', irma)
    expect((await followDeletionLink(fixtures, mailpit, irma)).status()).toBe(302)

    // THEN: their rows went with their accounts, but for the address Nadia never proved
    expect(await left()).toEqual({ accounts: [leon], rows: [nadia, leon] })

    // AND: the audit log says that rows at her address were left, and why
    const skipped = await fixtures.executeQuery(
      `SELECT resource_id, metadata FROM ${s.sys('audit_log')} WHERE action = 'account.erasure_elsewhere_skipped'`
    )
    expect(skipped.rows.map((row) => row['resource_id'])).toEqual([ids.get(nadia)])
    expect(JSON.stringify(skipped.rows[0]?.['metadata'])).toContain('address-not-verified')
  } finally {
    await reader.end()
    await relay.close()
  }
}

/** An answer that came before the end of an erasure says neither that it failed nor that it is done. */
const expectNoOutcomeTold = (answer: string) =>
  expect(answer).not.toMatch(/not erased|nothing|fail|"success":true|deleted/i)

/**
 * An erasure at once that outlives its request goes on to its end, by both doors (-040).
 * Each person has two rows out there and the test holds one of them, so the erasure has begun
 * and cannot end while the request waits, however fast or slow the machine is.
 */
async function expectErasureOutlivesItsRequest(
  fixtures: Fixtures & { readonly serverOutput: () => string },
  mailpit: MailpitHelper,
  engine: 'postgres' | 'sqlite',
  outside: Outside
) {
  const s = sqlFor(engine)
  const operations = new Pool({
    host: outside.host,
    port: outside.port,
    database: outside.database,
    user: outside.role,
    password: READER_PASSWORD,
    max: 2,
  })
  operations.on('error', () => undefined)
  const amel = 'amel@atelier-lefort.example'
  const paul = 'paul@lefort-et-fils.example'
  const irma = mailpit.email('irma')
  /** How many accounts and outside rows `person` still has, and how often the trail tells her erasure. */
  const left = async (person: string) => {
    const accounts = await fixtures.executeQuery(
      `SELECT id FROM ${s.auth('user')} WHERE email = ${lit(person)}`
    )
    const rows = await operations.query(
      'SELECT customer_id FROM crm.customers WHERE email_address = $1',
      [person]
    )
    const told = await fixtures.executeQuery(
      `SELECT metadata FROM ${s.sys('audit_log')} WHERE action = 'account.deletion.purged'`
    )
    return {
      accounts: accounts.rows.length,
      rows: rows.rows.length,
      told: told.rows.filter((row) => JSON.stringify(row['metadata']).includes(person)).length,
    }
  }
  const holder = await operations.connect()
  /** Hold the customer `id`: whoever would delete it waits until {@link letGo}. */
  const hold = async (id: number) => {
    await holder.query('BEGIN')
    const held = await holder.query('DELETE FROM crm.customers WHERE customer_id = $1', [id])
    expect(held.rowCount).toBe(1)
  }
  const letGo = () => holder.query('ROLLBACK')
  const underWay = { accounts: 1, rows: 1, told: 0 }
  const erased = { accounts: 0, rows: 0, told: 1 }
  try {
    // GIVEN: Paul and Irma, each with an account and two rows among the customers, on a server
    // that answers within six seconds, four for a request that sends no body
    for (const [index, address] of [paul, paul, irma, irma].entries()) {
      await fixtures.executeQuery(
        `INSERT INTO crm.customers VALUES (${String(50 + index)}, 'Customer ${String(index)}', ${lit(address)}, 'standard', 0)`
      )
    }
    await fixtures.startServerWithSchema(
      operationsApp(outside) as never,
      {
        databaseEngine: engine,
        env: sourceEnv(outside, {
          API_TIMEOUT_MS: '6000',
          SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '4',
          SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS: '60000',
        }),
      } as never
    )
    await actAs(fixtures, 'admin', amel, { verified: false })
    const { user } = (await actAs(fixtures, 'member', paul, { verified: false })) as {
      user: { id: string }
    }
    await actAs(fixtures, 'member', irma, { verified: false })
    await fixtures.executeQuery(
      `UPDATE ${s.auth('user')} SET email_verified = ${engine === 'sqlite' ? '1' : 'true'} WHERE email IN (${lit(paul)}, ${lit(irma)})`
    )
    expect(await left(paul)).toEqual({ accounts: 1, rows: 2, told: 0 })
    expect(await left(irma)).toEqual({ accounts: 1, rows: 2, told: 0 })

    // WHEN: Amel removes Paul's account while one of his rows is held over there, and asks again
    await actAs(fixtures, 'admin', amel)
    const remove = () =>
      fixtures.request.post('/api/auth/admin/remove-user', { data: { userId: user.id } })
    await hold(51)
    for (const byAmel of [await remove(), await remove()]) {
      // THEN: she is answered before the end, in words that tell no outcome
      expect(byAmel.status(), await byAmel.text()).toBe(504)
      expectNoOutcomeTold(await byAmel.text())
    }
    // AND: his erasure has begun, and is not over
    expect(await left(paul)).toEqual(underWay)

    // WHEN: his row is let go, and nobody asks anything more
    await letGo()

    // THEN: his account went with his rows, and the trail says it once
    await expect.poll(() => left(paul), { timeout: 15_000 }).toEqual(erased)

    // WHEN: she asks once more
    const afterwards = await remove()

    // THEN: she is told that there is no such account, and the trail still says it once
    expect(afterwards.status(), await afterwards.text()).toBe(404)
    expect(await left(paul)).toEqual(erased)

    // WHEN: Irma follows the link that erases her account while one of her rows is held
    await actAs(fixtures, 'member', irma)
    await hold(53)
    const link = await askForDeletionLink(fixtures, mailpit, irma)
    const follow = () => fixtures.request.get(link, { maxRedirects: 0 })
    const byLink = await follow()

    // THEN: she is answered before the end too, her erasure begun
    expect(byLink.status(), await byLink.text()).toBe(503)
    expectNoOutcomeTold(await byLink.text())
    expect(await left(irma)).toEqual(underWay)

    // WHEN: she follows the link again, then her row is let go
    const followedAgain = await follow()
    await letGo()

    // THEN: a link serves once
    expect(followedAgain.status(), await followedAgain.text()).toBe(404)

    // AND: her account went with her rows, and the trail says it once
    await expect.poll(() => left(irma), { timeout: 15_000 }).toEqual(erased)

    // AND: the server's log tells of no erasure that failed
    expect(fixtures.serverOutput()).not.toContain('[account-purge] an erasure failed')
  } finally {
    // Closes the held transaction too, when a step above failed before it was let go.
    holder.release(true)
    await operations.end()
  }
}

/** The operations app serving customer organisations, to whom every table of it is common. */
const officeApp = (outside: Outside) => {
  const app = operationsApp(outside)
  return {
    ...app,
    auth: { ...app.auth, organizations: { sharedTables: app.tables.map(({ name }) => name) } },
  } as unknown as AppEncoded
}

/** How the office starts: its administrator alone, on `dialect`, its server log read. */
const officeOptions = (outside: Outside, dialect: 'postgres' | 'sqlite') => ({
  databaseEngine: dialect,
  mode: 'spawn' as const,
  people: ['admin'] as const,
  env: sourceEnv(outside),
})

/** The three people of the office, among the customers of the operations database. */
async function layOutOfficePeople(executeQuery: ExecuteQueryFn, mailpit: MailpitHelper) {
  for (const [index, label] of ['olive', 'admin', 'paul'].entries()) {
    await executeQuery(
      `INSERT INTO crm.customers VALUES (${String(40 + index)}, 'Customer ${String(index)}', ${lit(mailpit.email(label))}, 'standard', 0)`
    )
  }
}

/** A date that passes while an account may not go leaves its outside rows with it (-039). */
async function expectRefusedErasureLeavesOutsideRows(
  { executeQuery, serverOutput }: { executeQuery: ExecuteQueryFn; serverOutput: () => string },
  scene: TenantScene,
  outside: Outside
) {
  const s = sqlFor(scene.dialect)
  const reader = new Pool({
    host: outside.host,
    port: outside.port,
    database: outside.database,
    user: outside.role,
    password: READER_PASSWORD,
    max: 1,
  })
  reader.on('error', () => undefined)
  const { admin } = scene.people
  const olive = await scene.addPerson('olive')
  const paul = await scene.addPerson('paul')
  const hugo = await scene.addPerson('hugo')
  const amel = await scene.addPerson('amel', { appRole: 'admin' })
  const leaving = [olive, admin, paul]
  /** Which of the three the app still has an account for, and the operations database a row. */
  const left = async () => {
    const accounts = await executeQuery(`SELECT id FROM ${s.auth('user')}`)
    const rows = await reader.query<{ readonly email_address: string }>(
      'SELECT email_address FROM crm.customers'
    )
    return {
      accounts: leaving
        .filter(({ userId }) => accounts.rows.some((row) => row['id'] === userId))
        .map(({ name }) => name),
      rows: leaving
        .filter(({ email }) => rows.rows.some((row) => row.email_address === email))
        .map(({ name }) => name),
    }
  }
  /** Make the date of every erasure asked for pass, run the sweep, and say how many it erased. */
  const sweep = async () => {
    await executeQuery(
      `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE "scheduledErasureAt" IS NOT NULL`
    )
    const swept = await scene.visitor.post('/api/account/purge-due', {
      headers: INTERNAL_SCHEDULER_HEADERS,
    })
    expect(swept.status(), await swept.text()).toBe(200)
    return ((await swept.json()) as { readonly purgedCount: number }).purgedCount
  }
  /** The administrator signs in again, since asking for her erasure signed her out. */
  const giveAmelTheRole = async (role: 'admin' | 'member') => {
    const again = await scene.signInAgain(admin)
    const given = await again.request.post('/api/auth/admin/set-role', {
      data: { userId: amel.userId, role },
    })
    expect(given.status(), await given.text()).toBe(200)
  }
  /** What the audit log keeps of the erasure put off for `person`: one entry's details. */
  const recordedFor = async (person: ScenePerson) => {
    const entries = await scene.rows('system.audit_log', {
      action: 'account.deletion.deferred',
      resource_id: person.userId,
    })
    expect(entries, person.name).toHaveLength(1)
    const kept = entries[0]?.['metadata']
    return (typeof kept === 'string' ? JSON.parse(kept) : kept) as Record<string, unknown>
  }
  const warnedOf = ({ userId }: ScenePerson) =>
    serverOutput()
      .split('\n')
      .filter((line) => line.includes(userId) && line.includes('deferred'))
      .join('\n')

  try {
    // GIVEN: a customer, an administrator and Paul, each with an account and a row in the
    // operations database, who each asked for their erasure while nothing stood in its way
    expect(await left()).toEqual({
      accounts: leaving.map(({ name }) => name),
      rows: leaving.map(({ name }) => name),
    })
    for (const person of leaving) {
      const asked = await person.request.post('/api/account/delete', { data: { confirm: true } })
      expect(asked.status(), await asked.text()).toBe(202)
    }

    // AND: since then the customer became the only owner of an open workshop, and the
    // administrator the only one left who can administer the app
    const workshop = await scene.createOrganization('Atelier Sologne', [[olive, 'owner']])
    await giveAmelTheRole('member')

    // WHEN: the date passes, and the sweep runs
    // THEN: it erases Paul alone, his row with him, and both others keep their account AND their row
    expect(await sweep()).toBe(1)
    const kept = [olive.name, admin.name]
    expect(await left()).toEqual({ accounts: kept, rows: kept })

    // AND: the audit log says why for each, the workshop by its id alone
    expect(await recordedFor(olive)).toEqual({
      reason: 'last-owner',
      organizations: [{ id: workshop.id }],
    })
    expect(await recordedFor(admin)).toEqual({ reason: 'last-admin' })

    // AND: so does the warning of the server, which names the workshop
    await expect.poll(() => warnedOf(olive)).toMatch(/last owner of 'Atelier Sologne'/)
    expect(warnedOf(olive)).not.toContain('administer the app')
    expect(warnedOf(admin)).toContain('administer the app')

    // WHEN: Hugo becomes an owner of the workshop too, Amel an administrator again, and the next
    // sweep runs
    await scene.addMember(workshop, hugo, 'owner')
    await giveAmelTheRole('admin')

    // THEN: both are erased, and their rows of the operations database with them
    expect(await sweep()).toBe(2)
    expect(await left()).toEqual({ accounts: [], rows: [] })
  } finally {
    await reader.end()
  }
}

// ─── A role held on one record of another table (-041) ─────────────────────

const HANDLED_BY = ['admin', 'account-manager', 'group:sales']

/**
 * The operations customers, no row rule, opened to account managers and to the
 * sales group, beside a table of the app's own under the same permissions. An
 * account manager of one region is one by an assignment on `regions`.
 */
const accountManagersApp = (outside: Outside) => {
  const app = operationsApp(outside)
  const handled = { read: HANDLED_BY, create: HANDLED_BY, update: HANDLED_BY, delete: HANDLED_BY }
  const { rowLevelPermissions: _rule, source, ...customers } = app.tables[1]
  return {
    ...app,
    auth: {
      ...app.auth,
      roles: [{ name: 'account-manager', description: 'Follows customers', level: 30 }],
      groups: [{ name: 'sales', description: 'The sales desk' }],
      scopeTables: ['regions'],
    },
    tables: [
      visitsTable,
      {
        id: 2,
        name: 'regions',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
        permissions: { read: ['admin'], create: ['admin'] },
      },
      {
        id: 3,
        name: 'agreements',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
        permissions: handled,
      },
      {
        ...customers,
        source: { ...source, write: ['create', 'update', 'delete'] as const },
        permissions: handled,
      },
    ],
  }
}

/** Every verb of a table by its records routes, as the signed-in person: the statuses, in order. */
async function verbsOn(
  request: APIRequestContext,
  records: string,
  row: { readonly id: string; readonly change: unknown; readonly added: unknown }
): Promise<Readonly<Record<string, number>>> {
  const list = await request.get(records)
  const one = await request.get(`${records}/${row.id}`)
  const create = await request.post(records, { data: { fields: row.added } })
  const update = await request.patch(`${records}/${row.id}`, { data: { fields: row.change } })
  const remove = await request.delete(`${records}/${row.id}`)
  return {
    list: list.status(),
    one: one.status(),
    create: create.status(),
    update: update.status(),
    delete: remove.status(),
  }
}

const EVERY_VERB = { list: 200, one: 200, create: 201, update: 200, delete: 200 }
const NO_VERB = { list: 404, one: 404, create: 404, update: 404, delete: 404 }

/** A new customer of the operations database under the key `id`. */
const addedCustomer = (id: number) => ({
  customer_id: id,
  company: `Menuiserie Duval ${String(id)}`,
  tier: 'standard',
})

async function expectAssignedRoleOpensNoOutsideTable(
  fixtures: Fixtures & {
    readonly adminSetRole: (userId: string, role: string) => Promise<unknown>
  },
  outside: Outside,
  dialect: DatabaseDialect
) {
  const { request, executeQuery } = fixtures
  const customers = '/api/tables/customers/records'

  // GIVEN: the operations customers, and three people of the workshop: Basile's
  // account is an account manager, Lise is a member in the sales group, and Maya
  // is a member who manages the accounts of the North region alone
  await executeQuery(`GRANT INSERT ON crm.customers TO ${outside.role}`)
  await fixtures.startServerWithSchema(
    accountManagersApp(outside) as never,
    { databaseEngine: dialect, env: sourceEnv(outside) } as never
  )
  type Account = { readonly user: { readonly id: string } }
  await actAs(fixtures, 'admin', 'odile@atelier-lefort.example', { verified: false })
  const people = { verified: false } as const
  const basile = (await actAs(
    fixtures,
    'member',
    'basile@atelier-lefort.example',
    people
  )) as Account
  const lise = (await actAs(fixtures, 'member', 'lise@atelier-lefort.example', people)) as Account
  const maya = (await actAs(fixtures, 'member', 'maya@atelier-lefort.example', people)) as Account
  await actAs(fixtures, 'admin', 'odile@atelier-lefort.example')
  await fixtures.adminSetRole(basile.user.id, 'account-manager')
  const teams = (await (await request.get('/api/auth/organization/list-teams')).json()) as {
    readonly teams: ReadonlyArray<{ readonly id: string; readonly name: string }>
  }
  const joined = await request.post('/api/auth/organization/add-team-member', {
    data: { teamId: teams.teams.find(({ name }) => name === 'sales')?.id, userId: lise.user.id },
  })
  expect(joined.status(), await joined.text()).toBe(200)
  const made = async (table: string, fields: Record<string, unknown>) => {
    const created = await request.post(`/api/tables/${table}/records`, { data: { fields } })
    expect(created.status(), await created.text()).toBe(201)
    return String(((await created.json()) as { readonly id: string | number }).id)
  }
  const north = await made('regions', { name: 'North' })
  const agreement = await made('agreements', { title: 'Maintenance 2027' })
  await executeQuery(
    userAccessInsert(dialect, {
      userId: maya.user.id,
      tableSlug: 'regions',
      recordIds: [north],
      role: 'account-manager',
    })
  )

  // WHEN: Basile, then Lise, use every verb on the outside customers
  // THEN: the role of an account, and a group, open them all
  await actAs(fixtures, 'member', 'basile@atelier-lefort.example')
  expect(
    await verbsOn(request, customers, {
      id: '1',
      change: { company: 'Scierie du Nord' },
      added: addedCustomer(11),
    })
  ).toEqual(EVERY_VERB)
  await actAs(fixtures, 'member', 'lise@atelier-lefort.example')
  expect(
    await verbsOn(request, customers, {
      id: '3',
      change: { company: 'Atelier Lefort et Fils' },
      added: addedCustomer(12),
    })
  ).toEqual(EVERY_VERB)

  // WHEN: Maya uses every verb on the app's own table under the same permissions, then outside
  // THEN: her role on one region opens neither, the two answers alike
  await actAs(fixtures, 'member', 'maya@atelier-lefort.example')
  expect(
    await verbsOn(request, '/api/tables/agreements/records', {
      id: agreement,
      change: { title: 'Maintenance 2028' },
      added: { title: 'Maintenance 2029' },
    })
  ).toEqual(NO_VERB)
  expect(
    await verbsOn(request, customers, {
      id: '4',
      change: { company: 'Boulangerie du Nord' },
      added: addedCustomer(13),
    })
  ).toEqual(NO_VERB)

  // AND: the outside rows are those Basile and Lise left
  await actAs(fixtures, 'member', 'basile@atelier-lefort.example')
  expect(await companiesOf(request, '?sort=customer_id:asc')).toEqual([
    'Quincaillerie Morel',
    'Boulangerie Martin',
    'Menuiserie Duval 11',
    'Menuiserie Duval 12',
  ])
}

/** Sign `email`'s member account in again and erase it by one sweep, her outside rows with it. */
async function eraseProvenAccount(fixtures: Fixtures, email: string): Promise<void> {
  const found = await fixtures.executeQuery('SELECT id FROM auth.user WHERE email = $1', [email])
  await actAs(fixtures, 'member', email)
  await eraseAccountNow(fixtures, String(found.rows[0]?.['id']))
  await expect
    .poll(() => countOf(fixtures, 'SELECT count(*) AS n FROM auth.user WHERE email = $1', [email]))
    .toBe(0)
}

async function expectOwnRowsInExportWhatever(fixtures: Fixtures) {
  // GIVEN: Victor, a viewer whom the customers table does not admit, and his garage among the customers
  await fixtures.executeQuery(
    "INSERT INTO crm.customers VALUES (6, 'Garage Vidal', 'victor@atelier-lefort.example', 'standard', 800.00)"
  )
  await actAs(fixtures, 'viewer', 'victor@atelier-lefort.example')

  // WHEN: he exports his data
  const response = await fixtures.request.get('/api/account/export')

  // THEN: his customer row is carried, without the credit limit his field rule withholds
  expect(response.status(), await response.text()).toBe(200)
  const exported = (await response.json()) as {
    heldElsewhere?: ReadonlyArray<{
      tableSlug: string
      connection: string
      records?: ReadonlyArray<{ recordId: string; fields: Record<string, unknown> }>
    }>
  }
  const byTable = new Map((exported.heldElsewhere ?? []).map((entry) => [entry.tableSlug, entry]))
  const customers = byTable.get('customers')
  expect(customers?.connection).toBe('ops-db')
  expect(customers?.records).toEqual([
    {
      recordId: '6',
      fields: expect.objectContaining({
        company: 'Garage Vidal',
        email: 'victor@atelier-lefort.example',
      }),
    },
  ])
  expect(customers?.records?.[0]?.fields).not.toHaveProperty('credit_limit')

  // AND: the tables he may not read and that hold nothing of him are not named
  expect(byTable.has('suppliers')).toBe(false)
  expect(byTable.has('slow_customers')).toBe(false)
}

/** What a refused start must not print: the address of a bug report. */
const expectPlainRefusal = (refusal: string | undefined, sentence: string) => {
  expect(refusal, 'the server started').toBeDefined()
  expect(refusal).toContain(sentence)
  expect(refusal).not.toContain('issues/new')
  expect(refusal ?? '').not.toMatch(/looks like a bug|report it/i)
}

async function expectStartRefusalsPrintedPlainly(fixtures: Fixtures, outside: Outside) {
  // GIVEN: a ledger whose note must not be empty, and the app's visits kept over there too
  for (const statement of [
    'CREATE TABLE crm.ledger (entry_id integer PRIMARY KEY, email text, note text NOT NULL)',
    'CREATE TABLE crm.visits (visit_id integer PRIMARY KEY, subject text, visited_on date)',
    `GRANT SELECT, UPDATE ON crm.ledger TO ${outside.role}`,
    `GRANT SELECT ON crm.visits TO ${outside.role}`,
  ]) {
    await fixtures.executeQuery(statement)
  }
  const ledger = {
    id: 46,
    name: 'ledger',
    source: {
      connection: 'ops-db',
      table: 'crm.ledger',
      primaryKey: 'entry_id',
      write: ['update'] as const,
      personalData: { userField: 'email', erasure: 'anonymise' as const },
    },
    fields: [
      { id: 1, name: 'entry_id', type: 'integer' as const },
      { id: 2, name: 'email', type: 'email' as const },
      { id: 3, name: 'note', type: 'long-text' as const },
    ],
    permissions: { read: ['admin'], update: ['admin'] },
  }

  // WHEN: the app erases the ledger's rows by anonymising them
  const anonymise = await bootRefusal(
    fixtures.startServerWithSchema(
      operationsApp(outside, { extraTables: [ledger] }) as never,
      { env: sourceEnv(outside) } as never
    )
  )

  // THEN: the start stops with the refusal alone, never as a crash to report
  expectPlainRefusal(anonymise, "Table 'ledger' erases a person's rows by anonymise")

  // WHEN: the app's own visits table now names the outside visits as its source
  const app = operationsApp(outside)
  const [, ...outsideTables] = app.tables
  const moved = await bootRefusal(
    fixtures.startServerWithSchema(
      {
        ...app,
        tables: [
          {
            ...visitsTable,
            source: { connection: 'ops-db', table: 'crm.visits', primaryKey: 'visit_id' },
          },
          ...outsideTables,
        ],
      } as never,
      { env: sourceEnv(outside) } as never
    )
  )

  // THEN: the start stops with the refusal alone, never as a crash to report
  expectPlainRefusal(moved, "Table 'visits' was stored by the app and now reads its rows")
}

async function expectRecordPageByAnyParamName(fixtures: Fixtures, page: Page, outside: Outside) {
  // GIVEN: the operations app with a page showing one customer, addressed by `id`
  await fixtures.startServerWithSchema(
    {
      ...operationsApp(outside),
      pages: [
        {
          name: 'customer',
          path: '/customers/:id',
          meta: { lang: 'en-GB', title: 'Customer', description: 'One customer' },
          dataSource: { table: 'customers', mode: 'single', param: 'id' },
          components: [{ type: 'text', element: 'h1', content: '$record.company' }],
        },
      ],
    } as never,
    { env: sourceEnv(outside) } as never
  )
  await actAs(fixtures, 'member', 'maya@atelier-lefort.example')

  // WHEN: Maya, a member, opens the Atelier Lefort's page
  const shown = await page.goto('/customers/3')

  // THEN: the page shows that customer, read in place by its key
  expect(shown?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1, name: 'Atelier Lefort' })).toBeVisible()

  // WHEN: she opens the page of the gold customer her row rule hides
  const hidden = await page.goto('/customers/2')

  // THEN: it is the page's 404, and nothing of that customer is shown
  expect(hidden?.status()).toBe(404)
  await expect(page.getByText('Quincaillerie Morel')).toHaveCount(0)
}

test.describe('US-TABLES-EXTERNAL-SOURCES: A Table Backed by an Outside PostgreSQL or MySQL Table', () => {
  test(
    "API-TABLES-EXTERNAL-SOURCES-001: A member lists an outside table's records and reads one: each row of the outside table is answered with its fields read from their columns, a renamed column under its field's name, and no table is created in the app's own database",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database and the app reading it
      const outside = await prepareOutside(fixtures)
      await bootOperations(fixtures, outside)
      // WHEN: a member lists the customers and opens one
      // THEN: she reads the outside rows, and no table exists in the app's own database
      await expectMemberReadsInPlace(fixtures)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-002: A filter and a sort sent by the caller are answered from the outside table at once, so a row inserted in the outside database after the start is in the next filtered list, in order',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database and the app reading it
      const outside = await prepareOutside(fixtures)
      await bootOperations(fixtures, outside)
      // WHEN: a row is added outside and a member filters and sorts
      // THEN: the new row is in the answer, in order
      await expectFilterAnsweredAtOnce(fixtures)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-003: A role the table does not admit gets 404 for the list and for a record, a record the row rule hides is 404 to a member, and a field the member may not read is absent from every row she reads',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database and the app reading it
      const outside = await prepareOutside(fixtures)
      await bootOperations(fixtures, outside)
      // WHEN: a viewer, then a member, read the customers
      // THEN: the viewer gets 404, the hidden row is 404 and the limited field is absent
      await expectPermissionsBeforeTheSource(fixtures)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-004: An update on a source that declares updates is written to the outside row, and a delete the source does not declare is answered as a write the caller may not make and leaves the outside row in place',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database and the app reading it
      const outside = await prepareOutside(fixtures)
      await bootOperations(fixtures, outside)
      // WHEN: an admin updates a customer and deletes a supplier
      // THEN: the update reaches the outside row and the delete is refused
      await expectDeclaredWritesOnly(fixtures)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-005: A source that cannot be reached at start does not stop the app: a caller the table admits gets 503 naming no host, port, database or outside message, and a caller it does not admit gets 404',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database behind a relay that refuses every connection
      const outside = await prepareOutside(fixtures)
      const relay = await startRelay(outside)
      try {
        // WHEN: an admin and a viewer read while the source is away
        // THEN: the admin gets 503 naming nothing, the viewer 404
        await expectUnreachableAtStart(fixtures, outside, relay)
      } finally {
        await relay.close()
      }
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-006: A source that was unreachable at start is served once it becomes reachable, without a restart',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the app started while the relay refused every connection
      const outside = await prepareOutside(fixtures)
      const relay = await startRelay(outside)
      try {
        await expectUnreachableAtStart(fixtures, outside, relay)
        // WHEN: the relay opens
        // THEN: the same read is served without a restart
        await expectRecoveryWithoutRestart(fixtures, relay)
      } finally {
        await relay.close()
      }
    }
  )

  test(
    "API-TABLES-EXTERNAL-SOURCES-007: When the outside database refuses a read, the caller gets 503 without the database's own message, and the server's log names the connection and the kind of failure but never the password",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      serverOutput,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database and the app reading it
      const outside = await prepareOutside(fixtures)
      await bootOperations(fixtures, outside)
      // WHEN: the outside role loses its grant and an admin reads
      // THEN: 503 without the database's words, and the log names the connection only
      await expectOutsideErrorNeverEchoed(fixtures, outside, serverOutput)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-008: A declared field with no column in the outside table stops the start, naming the table, the field and the column',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database
      const outside = await prepareOutside(fixtures)
      // WHEN: the app declares a field with no column
      // THEN: the start stops naming the table, the field and the column
      await expectMissingColumnStopsStart(fixtures, outside)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-009: A connection that requires TLS is never used in clear text: against a server that offers no TLS the table answers 503, and the log names TLS as the cause',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      serverOutput,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database, whose server offers no TLS
      const outside = await prepareOutside(fixtures)
      // WHEN: an admin reads through a connection requiring TLS
      // THEN: 503, and the log names TLS
      await expectTlsNeverInClearText(fixtures, outside, serverOutput)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-010: A connection with TLS disabled toward a host the operator has not listed as private stops the start, naming the connection',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database
      const outside = await prepareOutside(fixtures)
      // WHEN: the app disables TLS toward an unlisted host
      // THEN: the start stops naming the connection
      await expectClearTextNeedsListedHost(fixtures, outside)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-011: With the private-network lift off, a source on a private address the operator has not listed answers 503 and the log names the refused address, and listing the host lets the same read through',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      serverOutput,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database behind a relay that counts what reaches it
      const outside = await prepareOutside(fixtures)
      const relay = await startRelay(outside)
      try {
        // WHEN: an admin reads with the lift off, then with the relay listed
        // THEN: 503 with the refused address logged, then 200
        await expectPrivateAddressRefusedUnlessListed(fixtures, outside, relay, serverOutput)
      } finally {
        await relay.close()
      }
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-012: A relationship to an outside table, a formula on one, a permission granting a write its source does not declare, and a source naming a connection that is not a database are each refused at validate, naming the table',
    { tag: ['@spec', '@domain:tables'] },
    async ({}) => {
      // GIVEN: a valid app and the refused apps
      // WHEN: each app is validated
      // THEN: the valid one passes and each refused one names its table
      await expectValidateRefusals()
    }
  )

  test(
    "API-TABLES-EXTERNAL-SOURCES-013: A person's data export names an outside table without a personal-data declaration as held elsewhere, and carries her rows of one that declares it",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database and the app reading it
      const outside = await prepareOutside(fixtures)
      await bootOperations(fixtures, outside)
      // WHEN: a member exports her data
      // THEN: the outside tables are named and her customer row carried
      await expectExportNamesTablesHeldElsewhere(fixtures)
    }
  )

  test(
    "API-TABLES-EXTERNAL-SOURCES-014: Erasing a person's account deletes her rows from an outside table whose personal-data declaration says delete, and leaves every other row",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database and the app reading it
      const outside = await prepareOutside(fixtures)
      await bootOperations(fixtures, outside)
      // WHEN: a member's account is erased
      // THEN: her outside row is deleted and the others stay
      await expectErasureReachesTheSource(fixtures)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-015: A connection that still sets its own `statementTimeoutMs` is refused at start, naming SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS, which bounds every outside statement instead',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database, and the app reading it whose
      // connection still sets its own statement bound
      const outside = await prepareOutside(fixtures)
      // WHEN: it is started
      // THEN: the start is refused, naming the operator's variable
      await expectConnectionBoundRefused(fixtures, outside)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-016: Erasing an account whose address holds more rows of an outside table than one page deletes every one of them before the account itself is erased, and leaves every other row',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database and the app reading it
      const outside = await prepareOutside(fixtures)
      await bootOperations(fixtures, outside)
      // WHEN: a member whose address holds 1,006 outside rows is erased by one sweep
      // THEN: none of them is left, the other rows are, and so is nothing of the account
      await expectErasureReachesEveryRow(fixtures)
    }
  )

  test(
    "API-TABLES-EXTERNAL-SOURCES-017: Anonymising a person's rows empties every mapped column but the primary key, so two people erased from a table whose address is unique both succeed, and an address written in other capitals over there is still found",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database with a contact list whose address is unique
      const outside = await prepareOutside(fixtures)
      await layOutContacts(fixtures, outside)
      // WHEN: two members are erased in turn, one written in capitals there
      // THEN: both rows are kept and emptied, the third untouched, and both accounts gone
      await expectAnonymiseRespectsTheColumns(fixtures, outside)
    }
  )

  test(
    "API-TABLES-EXTERNAL-SOURCES-018: A mistake in the caller's own request (an unknown filter operator, a text value where the key is a number, a page beyond any count) is answered 400 and an id no row can hold 404, before any statement, and the source stays available",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database and the app reading it
      const outside = await prepareOutside(fixtures)
      await bootOperations(fixtures, outside)
      // WHEN: an admin sends malformed list requests and impossible ids
      // THEN: 400s and 404s, then a normal read is served
      await expectCallerMistakesAnswered400(fixtures)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-019: A record id that is a broken percent-encoding is answered 404, and to a member the table does not admit that 404 is the one a table that does not exist answers',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database and the app reading it
      const outside = await prepareOutside(fixtures)
      await bootOperations(fixtures, outside)
      // WHEN: an admin and a member open a broken id
      // THEN: 404 each time, identical to a missing table's for the member
      await expectMalformedIdIsPlain404(fixtures)
    }
  )

  test(
    "API-TABLES-EXTERNAL-SOURCES-020: A create the outside database refuses on the key of a row the caller's row rule hides answers the 404 of a write out of her reach, a key she can read answers 409, and a free key creates the row",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database
      const outside = await prepareOutside(fixtures)
      // WHEN: a member creates under a hidden key, a visible key and a free one
      // THEN: 404, 409 and 201
      await expectRefusedCreateHidesHiddenRows(fixtures, outside)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-021: A write to an outside table whose body is not declared as JSON is refused 415 without reaching the outside database, and a caller the table does not admit gets 404 instead',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database and the app reading it
      const outside = await prepareOutside(fixtures)
      await bootOperations(fixtures, outside)
      // WHEN: an admin, then a viewer, send an update labelled as plain text
      // THEN: 415 for the admin with the row unchanged, 404 for the viewer
      await expectNonJsonWritesRefused(fixtures)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-022: An automation record step, a form and AI tools naming an outside table are each refused at validate, naming the table and saying its rows live in an outside database, while a page listing it is accepted',
    { tag: ['@spec', '@domain:tables'] },
    async ({}) => {
      // GIVEN: an app showing the customers on a page, and apps reaching them by other roads
      // WHEN: each app is validated
      // THEN: the page passes and each other road is refused naming the table
      await expectRoadsRefusedAtValidate()
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-023: A page table listing an outside table shows a member the rows her row rule lets her read, read in place, and none other',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      page,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database
      const outside = await prepareOutside(fixtures)
      // WHEN: a member opens a page listing the customers
      // THEN: the rows she may read are shown and the gold one is not
      await expectPageShowsOutsideRows(fixtures, page, outside)
    }
  )

  test(
    "API-TABLES-EXTERNAL-SOURCES-024: An automation step naming an outside table only when it runs fails with a sentence naming the table, and its run keeps no word of the outside database's own error",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database
      const outside = await prepareOutside(fixtures)
      // WHEN: an admin runs a step naming the customers at run time
      // THEN: the step fails naming the table, with no database text
      await expectRunTimeRoadFailsCleanly(fixtures, outside)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-025: A row larger than 1 MiB is answered 503 without the engine receiving it: the database sends far less than the row before the read stops',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database with a view whose one row is 48 MiB
      const outside = await prepareOutside(fixtures)
      // WHEN: an admin lists it through a relay counting the bytes the database sends
      // THEN: 503, and far less than the row went through
      await expectHugeRowNeverTransferred(fixtures, outside)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-026: A read whose caller goes away is cancelled on the outside database at once, well before its statement timeout would end it',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      page,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database
      const outside = await prepareOutside(fixtures)
      // WHEN: an admin starts a slow read under a 20-second timeout, then aborts it
      // THEN: the statement is seen running, then gone within 3 seconds
      await expectGoneCallerCancelsStatement(fixtures, page, outside)
    }
  )

  test(
    "API-TABLES-EXTERNAL-SOURCES-027: On an outside table keyed by a UUID column the app does not declare as a field, an id that cannot be a UUID is the records API's 404 and the source stays available, while the real key is served",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database
      const outside = await prepareOutside(fixtures)
      // WHEN: an admin opens an order by its UUID, then by an id that is no UUID
      // THEN: 200, then 404, and both tables are still served
      await expectUuidKeyJudgedBeforeTheSource(fixtures, outside)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-028: A list request with a malformed filter from a caller the outside table does not admit is answered the 404 of a table that does not exist, body for body, while a caller it admits is told 400',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database and the app reading it
      const outside = await prepareOutside(fixtures)
      await bootOperations(fixtures, outside)
      // WHEN: an admin, then a viewer, list the customers with a filter that is not JSON
      // THEN: 400 for the admin, and for the viewer the same 404 a missing table answers
      await expectListVerdictBeforeTheQuery(fixtures)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-037: A list of an outside table holds the records list bounds, refusing more than 100 conditions, groups more than 3 levels deep or more than 10 sort keys with 400 naming the limit, after the table answers its 404 to a caller it does not admit',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database and the app reading it
      const outside = await prepareOutside(fixtures)
      await bootOperations(fixtures, outside)
      // WHEN: an admin, then a viewer, list the customers with requests over the list's bounds
      // THEN: 400 naming the limit for the admin, 100 conditions answered, and the 404 of a missing table for the viewer
      await expectOutsideListHoldsTheListBounds(fixtures)
    }
  )

  test(
    "API-TABLES-EXTERNAL-SOURCES-029: A person's export carries her rows of an outside table that declares personal data even when her role may not read that table, without the fields her field rules withhold, while tables that hold nothing of her and that she may not read are not named",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database and the app reading it
      const outside = await prepareOutside(fixtures)
      await bootOperations(fixtures, outside)
      // WHEN: a viewer the customers table does not admit exports his data
      // THEN: his customer row is carried without the credit limit, and the other tables are not named
      await expectOwnRowsInExportWhatever(fixtures)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-030: A mapped column that cannot be emptied by anonymise, and a stored table that now names an outside source, each stop the start with the refusal alone, never printed as a crash to report',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database with a ledger and a visits table of its own
      const outside = await prepareOutside(fixtures)
      // WHEN: the app starts once with each refused declaration
      // THEN: each start stops with its sentence and no bug-report address
      await expectStartRefusalsPrintedPlainly(fixtures, outside)
    }
  )

  test(
    "API-TABLES-EXTERNAL-SOURCES-031: A page showing one record of an outside table finds it by the URL segment its param names, whatever that segment is called, and answers 404 for a row the visitor's row rule hides",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      page,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database
      const outside = await prepareOutside(fixtures)
      // WHEN: a member opens a customer's page addressed by `id`, then the hidden gold customer's
      // THEN: the first shows the customer, the second is a 404
      await expectRecordPageByAnyParamName(fixtures, page, outside)
    }
  )

  test(
    "API-TABLES-EXTERNAL-SOURCES-032: A person's export carries no row of an outside table matched by an address her account has not proven: a table she may not read is not named, one she may read is named saying the rows are withheld, and once she proves the address her rows are carried",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database and the app reading it, open to sign-up without verification
      const outside = await prepareOutside(fixtures)
      await bootOperations(fixtures, outside)
      // WHEN: accounts created under other people's addresses export their data, then one proves it
      // THEN: no outside row is carried until the address is proven
      await expectUnprovenAddressCarriesNoOutsideRow(fixtures)
    }
  )

  test(
    "API-TABLES-EXTERNAL-SOURCES-033: Erasing an account whose address was never proven erases the account and no row of an outside table, and the audit log records that those rows were left and why, while a proven address's rows are erased by the same sweep",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database and the app reading it
      const outside = await prepareOutside(fixtures)
      await bootOperations(fixtures, outside)
      // WHEN: an account that never proved its address is erased, then one that did
      // THEN: the first leaves the outside row and says so in the audit log; the second erases its row
      await expectUnprovenAddressErasesNoOutsideRow(fixtures)
    }
  )

  test(
    "API-TABLES-EXTERNAL-SOURCES-034: The operator's SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS bounds every statement on an outside database: a read past it answers 503 within the bound, and no statement of it is left running",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database, and the app reading it with no bound
      // of its own, on a server whose operator set a one-second bound
      const outside = await prepareOutside(fixtures)
      await bootOperations(
        fixtures,
        outside,
        {},
        { SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS: '1000' }
      )
      // WHEN: an admin reads a view slower than the bound
      // THEN: 503 within the bound and no statement left running
      await expectSlowStatementCancelled(fixtures, outside)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-035: A data-protection rule on an outside table, a mask or a block, is refused at validate, naming the table and saying its rows live in an outside database, while the same kind of rule on a table the app stores is accepted',
    { tag: ['@spec', '@domain:tables'] },
    async ({}) => {
      // GIVEN: an app masking a field of its own table, and apps with a rule on the outside table
      // WHEN: each app is validated
      // THEN: the first passes and each other one is refused, naming the outside table
      await expectDataProtectionRefusedOnOutsideTables()
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-036: A create on an outside table that carries a field its writer may not read is answered exactly as one carrying a field the table does not have, so the answer never tells her the hidden field exists, and the hidden value is never written',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database, the app letting members add customers, and
      // Maya, a member, who may not read a customer's credit limit
      const outside = await prepareOutside(fixtures)
      await executeQuery(`GRANT INSERT ON crm.customers TO ${outside.role}`)
      await startServerWithSchema(
        creatingApp(outside) as never,
        {
          env: sourceEnv(outside),
        } as never
      )
      await actAs(fixtures, 'member', 'maya@atelier-lefort.example')
      const create = (customerId: number, extra: Record<string, unknown>) =>
        request.post('/api/tables/customers/records', {
          data: {
            fields: {
              customer_id: customerId,
              company: `Menuiserie Duval ${String(customerId)}`,
              tier: 'standard',
              ...extra,
            },
          },
        })

      // WHEN: she adds a customer carrying a credit limit, and another carrying a
      // field the table does not have
      const withHidden = await create(10, { credit_limit: 9000 })
      const withMissing = await create(11, { payment_terms: 9000 })

      // THEN: both get the same answer, which names neither field as one the table holds
      expect(withHidden.status()).toBe(withMissing.status())
      expect(await withHidden.text()).not.toContain('credit_limit')

      // AND: the credit limit she may not set was never written
      expect(
        await countOf(fixtures, 'SELECT count(*) AS n FROM crm.customers WHERE credit_limit = 9000')
      ).toBe(0)

      // WHEN (control): she adds a customer with only the fields she may read
      const plain = await create(12, {})

      // THEN (control): it is added
      expect(plain.status()).toBe(201)
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-038: an account erased at once, by its mailed link or by an administrator, takes its outside rows with it: while the source is away the erasure is refused, says so and leaves the account, and an address never proved leaves the rows and an entry in the audit log, on both dialects',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      mailpit,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: an operations database whose customers hold four people of each app
      const outside = await prepareOutside(fixtures)
      await layOutPeopleErasedAtOnce(fixtures, mailpit)
      for (const engine of ['postgres', 'sqlite'] as const) {
        // WHEN: accounts are erased at once, while the database is away and once it is back
        // THEN: none is erased without its rows, and the rows left are told
        await expectImmediateErasureReachesOutside(fixtures, mailpit, engine, outside)
      }
    }
  )

  test(
    'API-TABLES-EXTERNAL-SOURCES-042: With SOVRIUM_EGRESS_ALLOW_HOSTS set, the app starts with an outside database on a host the list does not name, its tables answer 503, the log says the address is refused and the database sees no connection, and listing the host lets the same read through',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      serverOutput,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // GIVEN: the operations database behind a relay that counts what reaches it
      const outside = await prepareOutside(fixtures)
      const relay = await startRelay(outside)
      try {
        // WHEN: an admin reads with the database off the list, then on it
        // THEN: 503 with nothing sent, then 200
        await expectUnlistedSourceRefused(fixtures, outside, relay, serverOutput)
      } finally {
        await relay.close()
      }
    }
  )

  eachDialect('A refused erasure', (dialect) => {
    test(
      'API-TABLES-EXTERNAL-SOURCES-039: an erasure whose date passes while the account is the only owner of an open organisation, or the last administrator, leaves the account and its outside rows, says why in the audit log and in the server log, and takes both at the first sweep after somebody else holds the place',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, startTenantApp, executeQuery, mailpit, serverOutput }) => {
        // GIVEN: an operations database whose customers hold the three people of an office
        const outside = await prepareOutside({
          startServerWithSchema,
          executeQuery,
        } as unknown as Fixtures)
        await layOutOfficePeople(executeQuery, mailpit)
        const scene = await startTenantApp(officeApp(outside), officeOptions(outside, dialect))
        // WHEN: the date of their erasure passes while two of them may not go, then once they may
        // THEN: nothing of theirs is erased outside before their account can be
        await expectRefusedErasureLeavesOutsideRows({ executeQuery, serverOutput }, scene, outside)
      }
    )
  })

  eachDialect('An erasure slower than its request', (dialect) => {
    test(
      'API-TABLES-EXTERNAL-SOURCES-040: an erasure at once slower than its request, by an administrator or by the mailed link, is answered before its end in words that tell no outcome and goes on: the account goes with its outside rows, asking again is safe, and the audit log tells it once',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        serverOutput,
        mailpit,
      }) => {
        const fixtures = {
          startServerWithSchema,
          executeQuery,
          request,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          createAuthenticatedViewer,
          signIn,
          serverOutput,
        } as unknown as Fixtures & { readonly serverOutput: () => string }
        // GIVEN: an operations database the app reaches
        const outside = await prepareOutside(fixtures)
        // WHEN: accounts are erased at once while one row of each is held over there
        // THEN: each request is answered first, and each erasure ends
        await expectErasureOutlivesItsRequest(fixtures, mailpit, dialect, outside)
      }
    )
  })

  eachDialect('A role held on one record of another table', (dialect) => {
    test(
      "API-TABLES-EXTERNAL-SOURCES-041: an outside table without row rules opens each verb to the role of an account and to a group, and a role held on one record of another table opens none, as on a table of the app's own",
      { tag: ['@spec', '@domain:tables'] },
      async ({
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      }) => {
        const fixtures = {
          startServerWithSchema,
          executeQuery,
          request,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          createAuthenticatedViewer,
          signIn,
          adminSetRole,
        } as unknown as Fixtures & {
          readonly adminSetRole: (userId: string, role: string) => Promise<unknown>
        }
        // GIVEN: an operations database whose customers account managers and sales handle
        const outside = await prepareOutside(fixtures)
        // WHEN: an account manager, a member of sales and the manager of one region use every verb
        // THEN: the first two hold them all, the third none
        await expectAssignedRoleOpensNoOutsideTable(fixtures, outside, dialect)
      }
    )
  })

  // The file's regression, first of two: the records API's doors and the
  // writes it refuses, then the scheduled erasure that may not go through.
  // Thirteen boots: the bootstrap, an app serving organisations, the operations
  // app (every same-config step), then the same app with a page, with a
  // run-time step, letting members add customers, with orders keyed by a UUID,
  // through a relay counting bytes, with a page showing one customer, two
  // refused starts, and on SQLite the erasures at once and on their date.
  test(
    'API-TABLES-EXTERNAL-SOURCES-REGRESSION: A team works on its customers where they live: members list and filter them under their row rule, an admin raises a credit limit, and every door answers before the outside database is asked',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      serverOutput,
      startTenantApp,
      page,
      mailpit,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // Boot 1: the bootstrap.
      const outside = await prepareOutside(fixtures)

      // Boot 2: the operations database under an app serving organisations, first while nobody
      // else administers it. The three customers it lays out are erased by the end of the step.
      await test.step('API-TABLES-EXTERNAL-SOURCES-039: a scheduled erasure that is refused leaves the account and its outside rows, and says why', async () => {
        await layOutOfficePeople(executeQuery, mailpit)
        const scene = await startTenantApp(officeApp(outside), officeOptions(outside, 'postgres'))
        await expectRefusedErasureLeavesOutsideRows({ executeQuery, serverOutput }, scene, outside)
      })

      // Boot 3: the operations app on the same database.
      await bootOperations(fixtures, outside)

      await test.step('API-TABLES-EXTERNAL-SOURCES-001: a member reads the outside rows in place', async () => {
        await expectMemberReadsInPlace(fixtures)
      })

      await test.step('API-TABLES-EXTERNAL-SOURCES-003: permissions decide before the source', async () => {
        await expectPermissionsBeforeTheSource(fixtures)
      })

      // Before any row is added: the next read is checked against the four customers.
      await test.step("API-TABLES-EXTERNAL-SOURCES-018: a caller's mistake is a 400 or a 404", async () => {
        await expectCallerMistakesAnswered400(fixtures)
      })

      await test.step('API-TABLES-EXTERNAL-SOURCES-019: a broken id is a plain 404', async () => {
        await expectMalformedIdIsPlain404(fixtures)
      })

      await test.step('API-TABLES-EXTERNAL-SOURCES-028: the read verdict comes before the query string', async () => {
        await expectListVerdictBeforeTheQuery(fixtures)
      })

      await test.step('API-TABLES-EXTERNAL-SOURCES-037: the outside list holds the list bounds', async () => {
        await expectOutsideListHoldsTheListBounds(fixtures)
      })

      await test.step('API-TABLES-EXTERNAL-SOURCES-002: a filter is answered at once', async () => {
        await expectFilterAnsweredAtOnce(fixtures)
      })

      await test.step('API-TABLES-EXTERNAL-SOURCES-004: only declared writes reach the source', async () => {
        await expectDeclaredWritesOnly(fixtures)
      })

      await test.step('API-TABLES-EXTERNAL-SOURCES-021: a write not labelled JSON is refused 415', async () => {
        await expectNonJsonWritesRefused(fixtures)
      })

      // It revokes the suppliers grant and gives it back.
      await test.step("API-TABLES-EXTERNAL-SOURCES-007: the database's words are never echoed", async () => {
        await expectOutsideErrorNeverEchoed(fixtures, outside, serverOutput)
      })

      // Boot 4: the same app with a page listing the customers.
      await test.step('API-TABLES-EXTERNAL-SOURCES-023: a page table shows the rows she may read', async () => {
        await expectPageShowsOutsideRows(fixtures, page, outside)
      })

      // Boot 5: the same app with a step naming its table at run time.
      await test.step('API-TABLES-EXTERNAL-SOURCES-024: a step naming it at run time fails cleanly', async () => {
        await expectRunTimeRoadFailsCleanly(fixtures, outside)
      })

      // Boot 6: the same app letting members add customers.
      await test.step('API-TABLES-EXTERNAL-SOURCES-020: a refused create never reveals a hidden row', async () => {
        await expectRefusedCreateHidesHiddenRows(fixtures, outside)
      })

      await test.step('API-TABLES-EXTERNAL-SOURCES-036: a create carrying a field she may not read is answered as one carrying a field the table does not have, and the value is never written', async () => {
        const withHidden = await createCustomerCarrying(fixtures, 10, { credit_limit: 9000 })
        const withMissing = await createCustomerCarrying(fixtures, 11, { payment_terms: 9000 })
        expect(withHidden.status()).toBe(withMissing.status())
        expect(await withHidden.text()).not.toContain('credit_limit')
        expect(
          await countOf(
            fixtures,
            'SELECT count(*) AS n FROM crm.customers WHERE credit_limit = 9000'
          )
        ).toBe(0)
        expect((await createCustomerCarrying(fixtures, 12, {})).status()).toBe(201)
      })

      // Boot 7: the same app with orders keyed by a UUID.
      await test.step("API-TABLES-EXTERNAL-SOURCES-027: an id the key's column cannot hold is a plain 404", async () => {
        await expectUuidKeyJudgedBeforeTheSource(fixtures, outside)
      })

      // Boot 8: the same app through a relay counting what the database sends.
      await test.step('API-TABLES-EXTERNAL-SOURCES-025: a row over 1 MiB never reaches the engine', async () => {
        await expectHugeRowNeverTransferred(fixtures, outside)
      })

      // Boot 9: the same app with a page showing one customer.
      await test.step('API-TABLES-EXTERNAL-SOURCES-031: a record page finds its row by any param name', async () => {
        await expectRecordPageByAnyParamName(fixtures, page, outside)
      })

      // Boots 10 and 11: two refused starts.
      await test.step('API-TABLES-EXTERNAL-SOURCES-030: a start refusal is printed as a refusal', async () => {
        await expectStartRefusalsPrintedPlainly(fixtures, outside)
      })

      // Boots 12 and 13, last: what follows a SQLite boot in this test stays on SQLite, so the
      // people of both steps are laid out in the operations database before the first.
      await test.step('API-TABLES-EXTERNAL-SOURCES-038: an account erased at once takes its outside rows with it from an app on SQLite', async () => {
        await layOutPeopleErasedAtOnce(fixtures, mailpit, ['sqlite'])
        await layOutOfficePeople(executeQuery, mailpit)
        await expectImmediateErasureReachesOutside(fixtures, mailpit, 'sqlite', outside)
      })

      await test.step('API-TABLES-EXTERNAL-SOURCES-039: a scheduled erasure that is refused leaves the outside rows from an app on SQLite', async () => {
        const options = { ...officeOptions(outside, 'sqlite'), freshDatabase: true }
        const scene = await startTenantApp(officeApp(outside), options)
        await expectRefusedErasureLeavesOutsideRows({ executeQuery, serverOutput }, scene, outside)
      })
    }
  )

  // REGRESSION-SPLIT: suite-perf 73s — the person's data and the source's lifecycle are split off at their own seam, so neither half carries twelve boots
  test(
    "API-TABLES-EXTERNAL-SOURCES-REGRESSION-2: A person's rows in the operations database follow her export and her erasure, and the app rides out the database going away and coming back without ever giving up TLS or its private-network guard",
    { tag: ['@regression', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
      serverOutput,
      page,
      mailpit,
    }) => {
      const fixtures = {
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
      } as unknown as Fixtures
      // Some seventeen servers start one after the other: more than the default 180 s on a loaded machine.
      test.setTimeout(360_000)

      // Boot 1: the bootstrap.
      const outside = await prepareOutside(fixtures)

      // Boot 2: the operations app through a relay that is away, then back.
      await test.step('API-TABLES-EXTERNAL-SOURCES-038: an account erased at once takes its outside rows with it, or is refused', async () => {
        await layOutPeopleErasedAtOnce(fixtures, mailpit, ['postgres'])
        await expectImmediateErasureReachesOutside(fixtures, mailpit, 'postgres', outside)
        // The steps below count the customers laid out by the bootstrap.
        await executeQuery('DELETE FROM crm.customers WHERE customer_id BETWEEN 20 AND 23')
      })

      // Boot 3: the operations app answering within six seconds. Whoever it erases takes her
      // customers with her; its administrator goes too, the steps below open the same account.
      await test.step('API-TABLES-EXTERNAL-SOURCES-040: an erasure at once slower than its request goes on to its end', async () => {
        await expectErasureOutlivesItsRequest(
          { ...fixtures, serverOutput },
          mailpit,
          'postgres',
          outside
        )
        await executeQuery("DELETE FROM auth.user WHERE email = 'amel@atelier-lefort.example'")
      })

      // Boot 4: the operations app on the same database, the outside one reached directly.
      await bootOperations(fixtures, outside)

      await test.step('API-TABLES-EXTERNAL-SOURCES-013: the export names tables held elsewhere', async () => {
        await expectExportNamesTablesHeldElsewhere(fixtures)
      })

      await test.step('API-TABLES-EXTERNAL-SOURCES-029: her own rows are in her export whatever her role reads', async () => {
        await expectOwnRowsInExportWhatever(fixtures)
      })

      await test.step('API-TABLES-EXTERNAL-SOURCES-032: an unproven address carries no outside row', async () => {
        await expectUnprovenAddressCarriesNoOutsideRow(fixtures)
      })

      await test.step('API-TABLES-EXTERNAL-SOURCES-014: erasure reaches the source', async () => {
        await expectErasureReachesTheSource(fixtures)
      })

      // Paul, erased above, signs up again as a new account.
      await test.step('API-TABLES-EXTERNAL-SOURCES-016: erasure reaches every row, past one page', async () => {
        await expectErasureReachesEveryRow({ ...fixtures })
      })

      // Nadia, who proved her address at the end of 032, is erased with her row first,
      // so 033 lays out her shop again and signs her address up afresh, never proving it.
      await test.step('API-TABLES-EXTERNAL-SOURCES-033: an unproven address erases no outside row', async () => {
        await eraseProvenAccount(fixtures, 'nadia@boutique-nadia.example')
        await expectUnprovenAddressErasesNoOutsideRow({ ...fixtures })
      })

      // The app booted above runs under the operator's one-second bound.
      await test.step("API-TABLES-EXTERNAL-SOURCES-034: the operator's statement bound cancels a slow statement", async () => {
        await expectSlowStatementCancelled(fixtures, outside)
      })

      // Boot 5, refused: the same app whose connection still sets its own bound.
      await test.step('API-TABLES-EXTERNAL-SOURCES-015: a connection setting its own statement bound is refused', async () => {
        await expectConnectionBoundRefused(fixtures, outside)
      })

      // Boot 6: the same app under a 20-second statement timeout.
      await test.step('API-TABLES-EXTERNAL-SOURCES-026: a caller who goes away cancels her statement', async () => {
        await expectGoneCallerCancelsStatement(fixtures, page, outside)
      })

      // Boot 7: the same app with a contact list erased by anonymising.
      await test.step('API-TABLES-EXTERNAL-SOURCES-017: anonymise empties the mapped columns', async () => {
        await layOutContacts(fixtures, outside)
        await expectAnonymiseRespectsTheColumns(fixtures, outside)
      })

      const relay = await startRelay(outside)
      try {
        // Boot 8: the relay refusing every connection, then reopened.
        await test.step('API-TABLES-EXTERNAL-SOURCES-005: unreachable at start, the app still starts', async () => {
          await expectUnreachableAtStart(fixtures, outside, relay)
        })

        await test.step('API-TABLES-EXTERNAL-SOURCES-006: the source comes back without a restart', async () => {
          await expectRecoveryWithoutRestart(fixtures, relay)
        })

        // Boots 9 and 10: the lift off, then the relay listed.
        await test.step('API-TABLES-EXTERNAL-SOURCES-011: a private address needs listing', async () => {
          await expectPrivateAddressRefusedUnlessListed(fixtures, outside, relay, serverOutput)
        })
      } finally {
        await relay.close()
      }

      // Boots 11 and 12: the database off the list of allowed hosts, then on it, behind a relay
      // of its own, which counts every connection it ever saw.
      const listedRelay = await startRelay(outside)
      try {
        await test.step('API-TABLES-EXTERNAL-SOURCES-042: a database off the list of allowed hosts answers 503', async () => {
          await expectUnlistedSourceRefused(fixtures, outside, listedRelay, serverOutput)
        })
      } finally {
        await listedRelay.close()
      }

      // Boot 13: TLS required of a server that offers none.
      await test.step('API-TABLES-EXTERNAL-SOURCES-009: TLS is never given up', async () => {
        await expectTlsNeverInClearText(fixtures, outside, serverOutput)
      })

      // Boots 14 and 15: two refused starts.
      await test.step('API-TABLES-EXTERNAL-SOURCES-008: a missing column stops the start', async () => {
        await expectMissingColumnStopsStart(fixtures, outside)
      })

      await test.step('API-TABLES-EXTERNAL-SOURCES-010: clear text needs a listed host', async () => {
        await expectClearTextNeedsListedHost(fixtures, outside)
      })

      await test.step('API-TABLES-EXTERNAL-SOURCES-012: validate refuses what an outside table cannot hold', async () => {
        await expectValidateRefusals()
      })

      await test.step('API-TABLES-EXTERNAL-SOURCES-022: validate refuses the roads that do not serve it', async () => {
        await expectRoadsRefusedAtValidate()
      })

      await test.step('API-TABLES-EXTERNAL-SOURCES-035: validate refuses a data-protection rule on it', async () => {
        await expectDataProtectionRefusedOnOutsideTables()
      })

      // Boots 16 and 17, last: the bootstrap again on a database of its own, whose customers no
      // step above has touched, then the app whose customers account managers and sales handle.
      await test.step("API-TABLES-EXTERNAL-SOURCES-041: a role held on one record of another table opens no verb, an account's role and a group open each", async () => {
        const people = { ...fixtures, adminSetRole }
        const fresh = await prepareOutside(people, { freshDatabase: true })
        await expectAssignedRoleOpensNoOutsideTable(people, fresh, 'postgres')
      })
    }
  )
})
