/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs: read replicas and pool sizes set in the environment.
 *
 * Source story: docs/user-stories/as-developer/infrastructure/scaling.md
 *   (US-INFRASTRUCTURE-SCALING)
 * Decision: docs/user-stories/decisions.md DEC-1539 point 2, Amendments A1 and A2
 * Schema: src/domain/models/process-env/database/database-replicas.ts
 *
 * How a replica is observed without a streaming standby. A replica need not be a
 * standby (a logical subscriber is a primary of its own), so the specs stand one
 * up as a SECOND empty database migrated by a first boot of the same app. The two
 * then hold DIFFERENT rows on purpose, written from outside the process: a
 * product only the replica holds tells a read the replica answered from one the
 * primary answered. Lag, two web processes and the statement timeout are unit
 * contracts of the story.
 *
 * Each spec boots against databases it creates itself (`createEmptyDatabase`)
 * through `rawDatabaseUrl`, so no fixture holds a connection there, and drops
 * them in `finally`. Storage is the bytea default (`useStorage: false`).
 */

import { Pool } from 'pg'
import { test, expect } from '@/specs/fixtures'
import { createEmptyDatabase, dropReleasedBaseline } from '@/specs/helpers/released-baseline'
import type { APIRequestContext } from '@playwright/test'

/** A shop's catalogue: anyone reads the products, a signed-in person adds them. */
const catalogApp = {
  name: 'corner-shop-catalog',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'price', type: 'decimal' },
      ],
      permissions: {
        read: 'all',
        create: 'authenticated',
        update: 'authenticated',
        delete: 'authenticated',
      },
    },
  ],
} as const

/**
 * The catalogue plus the trade price list, which only an admin may read: what
 * a lowered role must stop reaching at once (-006).
 */
const tradeCatalogApp = {
  ...catalogApp,
  tables: [
    ...catalogApp.tables,
    {
      id: 2,
      name: 'trade_prices',
      fields: [
        { id: 1, name: 'supplier', type: 'single-line-text', required: true },
        { id: 2, name: 'unit_cost', type: 'decimal' },
      ],
      permissions: {
        read: ['admin'],
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
  ],
} as const

/**
 * The catalogue with a short link to the spring sale, declared in the file:
 * the console's switch for it is a row of the engine's own (-009).
 */
const saleLinkApp = {
  ...catalogApp,
  links: [{ slug: 'spring-sale', to: 'https://cornershop.example/spring-sale' }],
} as const

/**
 * A shop's rota: each shift belongs to a crew, and a person sees the shifts of
 * the crews that list them, through a row rule that reads the crew (-010).
 */
const rotaApp = {
  name: 'corner-shop-rota',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'crews',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'members', type: 'user', allowMultiple: true },
      ],
      permissions: { read: ['admin'], create: ['admin'] },
    },
    {
      id: 2,
      name: 'shifts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'crew',
          type: 'relationship',
          relatedTable: 'crews',
          relationType: 'many-to-one',
        },
      ],
      permissions: { read: 'authenticated' },
      rowLevelPermissions: {
        read: { when: { field: 'crew.members', operator: 'contains', value: '$currentUser.id' } },
      },
    },
  ],
} as const

/** A product only the replica holds: a read listing it was answered by the replica. */
const REPLICA_ONLY = 'Hand-thrown lantern'
/** A product only the primary holds: a read listing it was answered by the primary. */
const PRIMARY_ONLY = 'Copper kettle'

/** Add a product straight into one database, from outside the instance. */
const insertProduct = async (databaseUrl: string, title: string, price: number): Promise<void> => {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 })
  try {
    await pool.query('INSERT INTO products (title, price) VALUES ($1, $2)', [title, price])
  } finally {
    await pool.end()
  }
}

/** The sum of the products' prices a caller is answered by the table's figures. */
const priceTotal = async (request: APIRequestContext): Promise<number> => {
  const response = await request.get('/api/tables/products/aggregate?aggregate=price:sum')
  expect(response.status(), await response.text()).toBe(200)
  const body = (await response.json()) as { aggregations?: { sum?: string | number | null } }
  return Number(body.aggregations?.sum ?? 0)
}

/**
 * APP-SCALING-REPLICAS-012. The replica holds one product, at 24: a figure
 * read there says 24, and says more as soon as the replica holds more.
 */
const expectFigureReadFromTheReplicaOnEveryRequest = async (
  request: APIRequestContext,
  replicaUrl: string
): Promise<void> => {
  // GIVEN: a visitor has asked the total of the prices, and asks it again
  // more than a second later, then once more: a server that kept answers
  // would answer the third from memory
  expect(await priceTotal(request)).toBe(24)
  await new Promise((resolve) => setTimeout(resolve, 1500))
  expect(await priceTotal(request)).toBe(24)
  expect(await priceTotal(request)).toBe(24)

  // WHEN: the replica receives one more product, which the server is not told of
  await insertProduct(replicaUrl, 'Beeswax candle', 9)

  // THEN: the very next request counts it: the figure is read on every request
  expect(await priceTotal(request)).toBe(33)
}

/** The titles a caller is shown by the products list. */
const listedTitles = async (request: APIRequestContext): Promise<readonly string[]> => {
  const response = await request.get('/api/tables/products/records')
  expect(response.status()).toBe(200)
  const body = (await response.json()) as {
    readonly records: ReadonlyArray<{ readonly fields: { readonly title: string } }>
  }
  return body.records.map((record) => record.fields.title)
}

/** A superuser pool on the container's maintenance database. */
const maintenancePool = (databaseUrl: string): Pool => {
  const adminUrl = new URL(databaseUrl)
  adminUrl.pathname = '/postgres'
  return new Pool({ connectionString: adminUrl.toString(), max: 1 })
}

/** Client connections currently open to the named databases. */
const connectionsTo = async (admin: Pool, databases: readonly string[]): Promise<number> => {
  const result = await admin.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM pg_stat_activity WHERE backend_type = 'client backend' AND datname = ANY($1)",
    [databases]
  )
  return Number(result.rows[0]?.n ?? 0)
}

const databaseNameOf = (databaseUrl: string): string => new URL(databaseUrl).pathname.slice(1)

type ReplicaApp = typeof catalogApp | typeof tradeCatalogApp | typeof saleLinkApp | typeof rotaApp

type StartServer = (
  app: ReplicaApp,
  options: {
    readonly rawDatabaseUrl: string
    readonly useStorage: false
    readonly env?: Record<string, string>
    readonly stopPreviousFirst?: boolean
  }
) => Promise<unknown>

/**
 * A primary and a replica holding the catalogue's schema, with one product
 * each holds and the other does not, and the instance booted on the primary
 * with the replica set. The replica's schema comes from a first boot on it.
 */
const bootWithReplica = async (
  startServerWithSchema: StartServer,
  env: Record<string, string> = {},
  app: ReplicaApp = catalogApp
): Promise<{ readonly primaryUrl: string; readonly replicaUrl: string }> => {
  const primaryUrl = await createEmptyDatabase()
  const replicaUrl = await createEmptyDatabase()
  await startServerWithSchema(app, { rawDatabaseUrl: replicaUrl, useStorage: false })
  await startServerWithSchema(app, {
    rawDatabaseUrl: primaryUrl,
    useStorage: false,
    env: { DATABASE_READ_REPLICA_URLS: replicaUrl, ...env },
    stopPreviousFirst: true,
  })
  if (app.tables.some((table) => table.name === 'products')) {
    await insertProduct(replicaUrl, REPLICA_ONLY, 24)
    await insertProduct(primaryUrl, PRIMARY_ONLY, 39)
  }
  return { primaryUrl, replicaUrl }
}

/** Run `statements` in order on one database, from outside the instance. */
const runOn = async (
  databaseUrl: string,
  statements: ReadonlyArray<{ readonly sql: string; readonly values?: readonly unknown[] }>
): Promise<void> => {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 })
  try {
    for (const { sql, values } of statements) {
      await pool.query(sql, [...(values ?? [])])
    }
  } finally {
    await pool.end()
  }
}

/**
 * Copy one person's account row from the primary into the replica, holding
 * `role` there: the replica then stands for a standby that has not replayed a
 * later change of that role yet.
 */
const copyAccountToReplica = async (
  primaryUrl: string,
  replicaUrl: string,
  email: string,
  role: string
): Promise<void> => {
  const primary = new Pool({ connectionString: primaryUrl, max: 1 })
  try {
    const found = await primary.query<{ readonly account: unknown }>(
      'SELECT row_to_json(u) AS account FROM auth."user" u WHERE email = $1',
      [email]
    )
    expect(found.rows).toHaveLength(1)
    await runOn(replicaUrl, [
      {
        sql: 'INSERT INTO auth."user" SELECT * FROM json_populate_record(NULL::auth."user", $1::json)',
        values: [JSON.stringify(found.rows[0]?.account)],
      },
      { sql: 'UPDATE auth."user" SET role = $1 WHERE email = $2', values: [role, email] },
    ])
  } finally {
    await primary.end()
  }
}

/**
 * Make the replica's `products` a view whose `price` cannot be computed for
 * one product (a division by zero): a statement error of the replica's data,
 * raised only by a read that reaches that product.
 */
const poisonReplicaProducts = async (replicaUrl: string, poisonedTitle: string): Promise<void> => {
  const pool = new Pool({ connectionString: replicaUrl, max: 1 })
  try {
    await pool.query('ALTER TABLE products RENAME TO products_stored')
    const columns = await pool.query<{ readonly column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'products_stored' ORDER BY ordinal_position"
    )
    const selectList = columns.rows
      .map(({ column_name: name }) =>
        name === 'price'
          ? `CASE WHEN title = '${poisonedTitle}' THEN price / 0 ELSE price END AS price`
          : `"${name}"`
      )
      .join(', ')
    await pool.query(`CREATE VIEW products AS SELECT ${selectList} FROM products_stored`)
    await pool.query('INSERT INTO products_stored (title, price) VALUES ($1, $2)', [
      poisonedTitle,
      7,
    ])
  } finally {
    await pool.end()
  }
}

/**
 * Make the replica's `products` a view that takes `seconds` to answer (a
 * heavy report on a healthy replica), while the replica answers every other
 * statement, its health check included, at once (-011).
 */
const slowReplicaProducts = async (replicaUrl: string, seconds: number): Promise<void> => {
  const pool = new Pool({ connectionString: replicaUrl, max: 1 })
  try {
    await pool.query('ALTER TABLE products RENAME TO products_stored')
    const columns = await pool.query<{ readonly column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'products_stored' ORDER BY ordinal_position"
    )
    const selectList = columns.rows.map(({ column_name: name }) => `p."${name}"`).join(', ')
    await pool.query(
      `CREATE VIEW products AS SELECT ${selectList} FROM products_stored p, (SELECT pg_sleep(${String(seconds)})) AS heavy`
    )
  } finally {
    await pool.end()
  }
}

/** A boot refused at start, as the text it was refused with; `undefined` when it booted. */
const refusalOf = async (boot: Promise<unknown>): Promise<string | undefined> =>
  boot.then(
    () => undefined,
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )

test.describe('US-INFRASTRUCTURE-SCALING: Read replicas and pool sizes set in the environment', () => {
  // ============================================================================
  // @spec tests — one per acceptance criterion
  // ============================================================================

  test(
    'APP-SCALING-REPLICAS-001: with a read replica set, an anonymous read is answered from the replica, while signing up and signing in work against the primary',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, signUp, signIn }) => {
      // GIVEN: the catalogue on a primary with one read replica, each holding a
      // product the other does not
      const { primaryUrl, replicaUrl } = await bootWithReplica(startServerWithSchema)
      try {
        // WHEN: an anonymous visitor lists the products
        const titles = await listedTitles(request)

        // THEN: the replica answered — its product is listed, the primary's is not
        expect(titles).toContain(REPLICA_ONLY)
        expect(titles).not.toContain(PRIMARY_ONLY)

        // WHEN: a shopkeeper signs up and signs in (the replica never holds the account)
        await signUp({
          email: 'amara.okafor@cornershop.example',
          password: 'Lantern-Shelf-42!',
          name: 'Amara Okafor',
        })
        const signedIn = await signIn({
          email: 'amara.okafor@cornershop.example',
          password: 'Lantern-Shelf-42!',
        })

        // THEN: both went to the primary and succeeded
        expect(signedIn.user.email).toBe('amara.okafor@cornershop.example')
      } finally {
        await dropReleasedBaseline(primaryUrl)
        await dropReleasedBaseline(replicaUrl)
      }
    }
  )

  test(
    'APP-SCALING-REPLICAS-002: a signed-in person reads the replica until they write, reads their own write from the primary for the read-your-writes window, then reads the replica again',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: the catalogue with a replica, a lag ceiling and a read-your-writes
      // window of 2 seconds each
      const { primaryUrl, replicaUrl } = await bootWithReplica(startServerWithSchema, {
        DATABASE_REPLICA_MAX_LAG_SECONDS: '2',
        DATABASE_READ_YOUR_WRITES_SECONDS: '2',
      })
      try {
        // AND: a signed-in shopkeeper who has not written data of the app yet,
        // past the window her sign-up opened
        await createAuthenticatedUser({ name: 'Amara Okafor' })
        await new Promise((resolve) => setTimeout(resolve, 3000))

        // WHEN: they list the products before writing
        // THEN: the replica answers
        expect(await listedTitles(page.request)).toContain(REPLICA_ONLY)

        // WHEN: they add a product, which only the primary receives
        const created = await page.request.post('/api/tables/products/records', {
          data: { fields: { title: 'Linen apron', price: 18 } },
        })
        expect(created.status()).toBe(201)
        // THEN: the answer carries the read-your-writes marker for a client that keeps no cookies
        expect(created.headers()['sovrium-read-after']).toBeTruthy()

        // WHEN: they list the products straight after
        const afterWrite = await listedTitles(page.request)
        // THEN: the primary answers, so they see their own product
        expect(afterWrite).toContain('Linen apron')
        expect(afterWrite).toContain(PRIMARY_ONLY)

        // WHEN: the window has passed
        await new Promise((resolve) => setTimeout(resolve, 3000))
        // THEN: the replica answers again
        const later = await listedTitles(page.request)
        expect(later).toContain(REPLICA_ONLY)
        expect(later).not.toContain('Linen apron')
      } finally {
        await dropReleasedBaseline(primaryUrl)
        await dropReleasedBaseline(replicaUrl)
      }
    }
  )

  test(
    'APP-SCALING-REPLICAS-003: with a replica set, the primary and the replica together never hold more connections than DATABASE_POOL_MAX, and the replica holds some',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the catalogue with a replica, budgeted at 4 connections in all
      const { primaryUrl, replicaUrl } = await bootWithReplica(startServerWithSchema, {
        DATABASE_POOL_MAX: '4',
      })
      const admin = maintenancePool(primaryUrl)
      const databases = [databaseNameOf(primaryUrl), databaseNameOf(replicaUrl)]
      try {
        // WHEN: 40 anonymous visitors list the products at once, while the
        // connections to both databases are sampled every 20 ms
        let peak = 0
        let sampling = true
        const sampler = (async () => {
          while (sampling) {
            peak = Math.max(peak, await connectionsTo(admin, databases))
            await new Promise((resolve) => setTimeout(resolve, 20))
          }
        })()
        const burst = await Promise.all(
          Array.from({ length: 40 }, () => request.get('/api/tables/products/records'))
        )
        const onReplica = await connectionsTo(admin, [databaseNameOf(replicaUrl)])
        sampling = false
        await sampler

        // THEN: every visitor was answered
        expect(burst.map((response) => response.status())).toEqual(Array(40).fill(200))
        // AND: the replica held connections of its own (the reads went there)
        expect(onReplica).toBeGreaterThan(0)
        // AND: both databases together never held more than the budget
        expect(peak).toBeLessThanOrEqual(4)
      } finally {
        await admin.end()
        await dropReleasedBaseline(primaryUrl)
        await dropReleasedBaseline(replicaUrl)
      }
    }
  )

  test(
    'APP-SCALING-REPLICAS-004: a replica set beside a SQLite database stops the start naming DATABASE_URL, and a replica URL that is not PostgreSQL stops it naming DATABASE_READ_REPLICA_URLS without printing its password',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the catalogue on SQLite, with a replica the operator copied from another app
      // WHEN: the instance starts
      const onSqlite = await refusalOf(
        startServerWithSchema(catalogApp, {
          databaseEngine: 'sqlite',
          env: {
            DATABASE_READ_REPLICA_URLS: 'postgresql://reader:Rpl-s3cret-77@127.0.0.1:5432/catalog',
          },
        })
      )
      // THEN: it is refused, naming DATABASE_URL, since replicas are PostgreSQL only
      expect(onSqlite).toBeDefined()
      expect(onSqlite).toContain('DATABASE_URL')
      expect(onSqlite).not.toContain('Rpl-s3cret-77')

      // GIVEN: the catalogue on PostgreSQL, with a MySQL address given as its replica
      const primaryUrl = await createEmptyDatabase()
      try {
        // WHEN: the instance starts
        const notPostgres = await refusalOf(
          startServerWithSchema(catalogApp, {
            rawDatabaseUrl: primaryUrl,
            useStorage: false,
            env: { DATABASE_READ_REPLICA_URLS: 'mysql://reader:Rpl-s3cret-77@db.internal/catalog' },
          })
        )
        // THEN: it is refused, naming the variable, and the password is not written back
        expect(notPostgres).toBeDefined()
        expect(notPostgres).toContain('DATABASE_READ_REPLICA_URLS')
        expect(notPostgres).not.toContain('Rpl-s3cret-77')
      } finally {
        await dropReleasedBaseline(primaryUrl)
      }
    }
  )

  test(
    'APP-SCALING-REPLICAS-005: with DATABASE_POOL_IDLE_TIMEOUT_SECONDS set, the connections that serve requests are closed once idle that long, and the instance keeps only the one that hears what other processes write',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the catalogue on its own PostgreSQL database, with idle
      // connections closed after 2 seconds
      const databaseUrl = await createEmptyDatabase()
      const admin = maintenancePool(databaseUrl)
      const database = [databaseNameOf(databaseUrl)]
      try {
        await startServerWithSchema(catalogApp, {
          rawDatabaseUrl: databaseUrl,
          useStorage: false,
          env: { DATABASE_POOL_IDLE_TIMEOUT_SECONDS: '2' },
        })

        // WHEN: 20 visitors list the products at once
        const burst = await Promise.all(
          Array.from({ length: 20 }, () => request.get('/api/tables/products/records'))
        )
        expect(burst.map((response) => response.status())).toEqual(Array(20).fill(200))
        // THEN (control): the pool is open right after
        expect(await connectionsTo(admin, database)).toBeGreaterThan(0)

        // WHEN: nobody calls for a while
        // THEN: within a few seconds of the idle timeout the instance holds one
        // connection, the one that hears what other processes write …
        await expect
          .poll(() => connectionsTo(admin, database), { timeout: 10_000, intervals: [500] })
          .toBe(1)
        // … and still holds exactly that one a few seconds later
        await new Promise((resolve) => setTimeout(resolve, 3000))
        expect(await connectionsTo(admin, database)).toBe(1)
      } finally {
        await admin.end()
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'APP-SCALING-REPLICAS-006: a member whose role was lowered on the primary is refused a table the old role could read at once, even while the replica still holds the old role',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: the shop with its trade price list, which only an admin reads,
      // on a primary with one read replica
      const { primaryUrl, replicaUrl } = await bootWithReplica(
        startServerWithSchema,
        { DATABASE_REPLICA_MAX_LAG_SECONDS: '2', DATABASE_READ_YOUR_WRITES_SECONDS: '2' },
        tradeCatalogApp
      )
      try {
        await runOn(replicaUrl, [
          {
            sql: 'INSERT INTO trade_prices (supplier, unit_cost) VALUES ($1, $2)',
            values: ['Kiln & Clay wholesale', 11],
          },
        ])
        // AND: Tomas, the shop's buyer, signed in and made an admin on both
        // databases (the replica has replayed it)
        const email = 'tomas.lindqvist@cornershop.example'
        await createAuthenticatedUser({ name: 'Tomas Lindqvist', email })
        await runOn(primaryUrl, [
          { sql: 'UPDATE auth."user" SET role = $1 WHERE email = $2', values: ['admin', email] },
        ])
        await copyAccountToReplica(primaryUrl, replicaUrl, email, 'admin')
        // AND: past the read-your-writes window his sign-up opened, so his
        // reads of data go to the replica again
        await new Promise((resolve) => setTimeout(resolve, 3000))

        // WHEN (control): he opens the trade price list as an admin
        const asAdmin = await page.request.get('/api/tables/trade_prices/records')
        // THEN: he reads it
        expect(asAdmin.status()).toBe(200)

        // WHEN: the owner lowers his role to member on the primary, and the
        // replica has not replayed that change yet
        await runOn(primaryUrl, [
          { sql: 'UPDATE auth."user" SET role = $1 WHERE email = $2', values: ['member', email] },
        ])
        const asMember = await page.request.get('/api/tables/trade_prices/records')

        // THEN: he is refused at once, as for a table he may not see
        expect(asMember.status()).toBe(404)
        expect(await asMember.text()).not.toContain('Kiln & Clay wholesale')
      } finally {
        await dropReleasedBaseline(primaryUrl)
        await dropReleasedBaseline(replicaUrl)
      }
    }
  )

  test(
    'APP-SCALING-REPLICAS-007: a lag ceiling above 60 seconds stops the start naming DATABASE_REPLICA_MAX_LAG_SECONDS, and a read-your-writes window shorter than the ceiling stops it naming both variables',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an operator's primary and replica
      const primaryUrl = await createEmptyDatabase()
      const replicaUrl = await createEmptyDatabase()
      const bootWith = (env: Record<string, string>) =>
        refusalOf(
          startServerWithSchema(catalogApp, {
            rawDatabaseUrl: primaryUrl,
            useStorage: false,
            env: { DATABASE_READ_REPLICA_URLS: replicaUrl, ...env },
            stopPreviousFirst: true,
          })
        )
      try {
        // WHEN: the operator lets a replica lag two minutes behind
        const tooFarBehind = await bootWith({ DATABASE_REPLICA_MAX_LAG_SECONDS: '120' })
        // THEN: the start is refused, naming the variable
        expect(tooFarBehind).toBeDefined()
        expect(tooFarBehind).toContain('DATABASE_REPLICA_MAX_LAG_SECONDS')

        // WHEN: the writer's window is shorter than the lag a replica may have
        const windowTooShort = await bootWith({
          DATABASE_REPLICA_MAX_LAG_SECONDS: '10',
          DATABASE_READ_YOUR_WRITES_SECONDS: '5',
        })
        // THEN: the start is refused, naming both variables
        expect(windowTooShort).toBeDefined()
        expect(windowTooShort).toContain('DATABASE_REPLICA_MAX_LAG_SECONDS')
        expect(windowTooShort).toContain('DATABASE_READ_YOUR_WRITES_SECONDS')

        // WHEN (control): the window covers the ceiling
        const covered = await bootWith({
          DATABASE_REPLICA_MAX_LAG_SECONDS: '10',
          DATABASE_READ_YOUR_WRITES_SECONDS: '10',
        })
        // THEN: the instance starts
        expect(covered).toBeUndefined()
      } finally {
        await dropReleasedBaseline(primaryUrl)
        await dropReleasedBaseline(replicaUrl)
      }
    }
  )

  test(
    'APP-SCALING-REPLICAS-008: a read that fails on the replica with an error of its data is answered with that error and not run again on the primary, and the replica keeps answering the next reads',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the catalogue with a replica, on which one product's price
      // cannot be computed
      const { primaryUrl, replicaUrl } = await bootWithReplica(startServerWithSchema)
      try {
        await poisonReplicaProducts(replicaUrl, 'Cracked crate')
        const replica = new Pool({ connectionString: replicaUrl, max: 1 })
        const found = await replica.query<{ readonly id: number }>(
          'SELECT id FROM products_stored WHERE title = $1',
          [REPLICA_ONLY]
        )
        await replica.end()
        const lanternId = found.rows[0]?.id
        expect(lanternId).toBeDefined()

        // WHEN: a visitor lists every product, which reaches the product whose
        // price fails on the replica
        const listing = await request.get('/api/tables/products/records')

        // THEN: the error is the visitor's answer, as the primary would have
        // given it (a data exception is answered 400); the primary's catalogue
        // is not served in its place
        expect(listing.status()).toBe(400)
        expect(await listing.text()).not.toContain(PRIMARY_ONLY)

        // WHEN: the next visitor opens the lantern, a product only the replica holds
        const opened = await request.get(`/api/tables/products/records/${String(lanternId)}`)

        // THEN: the replica answers it: it was not taken out of rotation
        expect(opened.status()).toBe(200)
        expect(await opened.text()).toContain(REPLICA_ONLY)
      } finally {
        await dropReleasedBaseline(primaryUrl)
        await dropReleasedBaseline(replicaUrl)
      }
    }
  )

  test(
    'APP-SCALING-REPLICAS-009: a short link switched off from the console on the primary answers 410 at once, even while the replica holds no such switch',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the catalogue with its spring-sale short link, on a primary
      // with one read replica
      const { primaryUrl, replicaUrl } = await bootWithReplica(
        startServerWithSchema,
        {},
        saleLinkApp
      )
      try {
        // WHEN (control): a shopper follows the link while it is on
        const open = await request.get('/l/spring-sale', { maxRedirects: 0 })
        // THEN: it sends them to the sale
        expect(open.status()).toBe(302)
        expect(open.headers()['location']).toBe('https://cornershop.example/spring-sale')

        // WHEN: the owner switches the link off from the console, which writes
        // its switch on the primary, and the replica has not replayed it yet
        await runOn(primaryUrl, [
          {
            sql: "INSERT INTO system.links (app_name, slug, source, disabled_at) VALUES ($1, 'spring-sale', 'config', now())",
            values: [saleLinkApp.name],
          },
        ])
        const switchedOff = await request.get('/l/spring-sale', { maxRedirects: 0 })

        // THEN: the link is gone at once: the switch is read on the primary,
        // like everything the engine keeps for itself
        expect(switchedOff.status()).toBe(410)
        expect(switchedOff.headers()['location']).toBeUndefined()
      } finally {
        await dropReleasedBaseline(primaryUrl)
        await dropReleasedBaseline(replicaUrl)
      }
    }
  )

  test(
    "APP-SCALING-REPLICAS-010: a person removed from a crew on the primary stops listing the crew's shifts at once, under a row rule that reads the crew's members, even while the replica still lists them",
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: the shop's rota on a primary with one read replica, with a
      // lag ceiling and a read-your-writes window of 2 seconds each
      const { primaryUrl, replicaUrl } = await bootWithReplica(
        startServerWithSchema,
        { DATABASE_REPLICA_MAX_LAG_SECONDS: '2', DATABASE_READ_YOUR_WRITES_SECONDS: '2' },
        rotaApp
      )
      try {
        // AND: Lucía, signed in, on the Saturday crew and its opening shift on
        // both databases (the replica has replayed them)
        const email = 'lucia.ferrer@cornershop.example'
        const { user } = await createAuthenticatedUser({ name: 'Lucía Ferrer', email })
        await copyAccountToReplica(primaryUrl, replicaUrl, email, 'member')
        for (const databaseUrl of [primaryUrl, replicaUrl]) {
          await runOn(databaseUrl, [
            {
              sql: "INSERT INTO crews (name, members) VALUES ('Saturday crew', ARRAY[$1]::text[])",
              values: [user.id],
            },
            {
              sql: "INSERT INTO shifts (title, crew) SELECT 'Saturday opening, 8:00 to 14:00', id FROM crews WHERE name = 'Saturday crew'",
            },
          ])
        }
        // AND: past the read-your-writes window her sign-up opened
        await new Promise((resolve) => setTimeout(resolve, 3000))

        // WHEN (control): she lists her shifts while on the crew
        const before = await page.request.get('/api/tables/shifts/records')
        // THEN: she sees the Saturday opening
        expect(before.status()).toBe(200)
        expect(await before.text()).toContain('Saturday opening, 8:00 to 14:00')

        // WHEN: the manager takes her off the crew on the primary, and the
        // replica has not replayed it yet
        await runOn(primaryUrl, [
          { sql: "UPDATE crews SET members = '{}'::text[] WHERE name = 'Saturday crew'" },
        ])
        const after = await page.request.get('/api/tables/shifts/records')

        // THEN: the shift is no longer listed to her: the rule reading the crew
        // is decided on the primary
        expect(after.status()).toBe(200)
        expect(await after.text()).not.toContain('Saturday opening, 8:00 to 14:00')
      } finally {
        await dropReleasedBaseline(primaryUrl)
        await dropReleasedBaseline(replicaUrl)
      }
    }
  )

  // ============================================================================
  // @regression test — the file's one workflow
  // ============================================================================

  test(
    'APP-SCALING-REPLICAS-011: a read a healthy replica answers after the 3-second deadline is answered by the replica, not run again on the primary, and the replica keeps answering the next reads',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the catalogue with a replica whose products take 3.5 seconds to
      // read, while the replica answers its health check at once
      const { primaryUrl, replicaUrl } = await bootWithReplica(startServerWithSchema)
      try {
        await slowReplicaProducts(replicaUrl, 3.5)

        // WHEN: a visitor lists the products, past the 3-second deadline
        const first = await listedTitles(request)

        // THEN: the replica answered, slowly: its product is listed, the
        // primary's is not, so the read was not run again on the primary
        expect(first).toContain(REPLICA_ONLY)
        expect(first).not.toContain(PRIMARY_ONLY)

        // WHEN: the next visitor lists them
        const next = await listedTitles(request)

        // THEN: the replica answers again: a slow read did not take it out
        // of rotation
        expect(next).toContain(REPLICA_ONLY)
      } finally {
        await dropReleasedBaseline(primaryUrl)
        await dropReleasedBaseline(replicaUrl)
      }
    }
  )

  test(
    'APP-SCALING-REPLICAS-012: with a read replica set, a table’s figure is read from the replica on every request: a product the replica gains is counted by the very next request',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the catalogue with a replica holding one product, at 24
      const { primaryUrl, replicaUrl } = await bootWithReplica(startServerWithSchema)
      try {
        // WHEN: the replica gains a product between two requests of the figure
        // THEN: the next request counts it
        await expectFigureReadFromTheReplicaOnEveryRequest(request, replicaUrl)
      } finally {
        await dropReleasedBaseline(primaryUrl)
        await dropReleasedBaseline(replicaUrl)
      }
    }
  )

  test(
    'APP-SCALING-REPLICAS-REGRESSION: an operator adds a read replica, and anonymous reads leave the primary while every writer reads their own writes',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, page, createAuthenticatedUser }) => {
      await test.step('APP-SCALING-REPLICAS-004: replicas are refused on SQLite and as a non-PostgreSQL address', async () => {
        const onSqlite = await refusalOf(
          startServerWithSchema(catalogApp, {
            databaseEngine: 'sqlite',
            env: { DATABASE_READ_REPLICA_URLS: 'postgresql://reader:Rpl-s3cret-77@127.0.0.1/c' },
          })
        )
        expect(onSqlite).toContain('DATABASE_URL')
        expect(onSqlite).not.toContain('Rpl-s3cret-77')
      })

      await test.step('APP-SCALING-REPLICAS-007: a lag ceiling above 60 or a window shorter than it stops the start, naming the variables', async () => {
        const primaryUrl = await createEmptyDatabase()
        const replicaUrl = await createEmptyDatabase()
        const bootWith = (env: Record<string, string>) =>
          refusalOf(
            startServerWithSchema(catalogApp, {
              rawDatabaseUrl: primaryUrl,
              useStorage: false,
              env: { DATABASE_READ_REPLICA_URLS: replicaUrl, ...env },
              stopPreviousFirst: true,
            })
          )
        try {
          expect(await bootWith({ DATABASE_REPLICA_MAX_LAG_SECONDS: '120' })).toContain(
            'DATABASE_REPLICA_MAX_LAG_SECONDS'
          )
          const windowTooShort = await bootWith({
            DATABASE_REPLICA_MAX_LAG_SECONDS: '10',
            DATABASE_READ_YOUR_WRITES_SECONDS: '5',
          })
          expect(windowTooShort).toContain('DATABASE_REPLICA_MAX_LAG_SECONDS')
          expect(windowTooShort).toContain('DATABASE_READ_YOUR_WRITES_SECONDS')
        } finally {
          await dropReleasedBaseline(primaryUrl)
          await dropReleasedBaseline(replicaUrl)
        }
      })

      const { primaryUrl, replicaUrl } = await bootWithReplica(startServerWithSchema, {
        DATABASE_POOL_MAX: '4',
        DATABASE_REPLICA_MAX_LAG_SECONDS: '2',
        DATABASE_READ_YOUR_WRITES_SECONDS: '2',
      })
      const admin = maintenancePool(primaryUrl)
      try {
        await test.step('APP-SCALING-REPLICAS-001: an anonymous read is the replica', async () => {
          const titles = await listedTitles(request)
          expect(titles).toContain(REPLICA_ONLY)
          expect(titles).not.toContain(PRIMARY_ONLY)
        })

        // Before any step writes a product: the replica still holds its one
        await test.step('APP-SCALING-REPLICAS-012: a figure is read from the replica on every request', async () => {
          await expectFigureReadFromTheReplicaOnEveryRequest(request, replicaUrl)
        })

        await test.step('APP-SCALING-REPLICAS-003: the replica holds connections within one budget', async () => {
          await Promise.all(
            Array.from({ length: 20 }, () => request.get('/api/tables/products/records'))
          )
          expect(await connectionsTo(admin, [databaseNameOf(replicaUrl)])).toBeGreaterThan(0)
          expect(
            await connectionsTo(admin, [databaseNameOf(primaryUrl), databaseNameOf(replicaUrl)])
          ).toBeLessThanOrEqual(4)
        })

        await test.step('APP-SCALING-REPLICAS-002: a writer reads their own write, then the replica', async () => {
          await createAuthenticatedUser({ name: 'Amara Okafor' })
          const created = await page.request.post('/api/tables/products/records', {
            data: { fields: { title: 'Linen apron', price: 18 } },
          })
          expect(created.status()).toBe(201)
          expect(await listedTitles(page.request)).toContain('Linen apron')
          await new Promise((resolve) => setTimeout(resolve, 3000))
          expect(await listedTitles(page.request)).toContain(REPLICA_ONLY)
        })

        await test.step("APP-SCALING-REPLICAS-008: an error of the replica's data is the answer, and the replica stays in rotation", async () => {
          await poisonReplicaProducts(replicaUrl, 'Cracked crate')
          const replica = new Pool({ connectionString: replicaUrl, max: 1 })
          const found = await replica.query<{ readonly id: number }>(
            'SELECT id FROM products_stored WHERE title = $1',
            [REPLICA_ONLY]
          )
          await replica.end()
          const listing = await request.get('/api/tables/products/records')
          expect(listing.status()).toBe(400)
          expect(await listing.text()).not.toContain(PRIMARY_ONLY)
          const opened = await request.get(
            `/api/tables/products/records/${String(found.rows[0]?.id)}`
          )
          expect(opened.status()).toBe(200)
          expect(await opened.text()).toContain(REPLICA_ONLY)
        })
      } finally {
        await admin.end()
        await dropReleasedBaseline(primaryUrl)
        await dropReleasedBaseline(replicaUrl)
      }

      await test.step('APP-SCALING-REPLICAS-005: idle connections close after the idle timeout, but the one that hears', async () => {
        const databaseUrl = await createEmptyDatabase()
        const idleAdmin = maintenancePool(databaseUrl)
        try {
          await startServerWithSchema(catalogApp, {
            rawDatabaseUrl: databaseUrl,
            useStorage: false,
            env: { DATABASE_POOL_IDLE_TIMEOUT_SECONDS: '2' },
            stopPreviousFirst: true,
          })
          await request.get('/api/tables/products/records')
          await expect
            .poll(() => connectionsTo(idleAdmin, [databaseNameOf(databaseUrl)]), {
              timeout: 10_000,
              intervals: [500],
            })
            .toBe(1)
        } finally {
          await idleAdmin.end()
          await dropReleasedBaseline(databaseUrl)
        }
      })

      await test.step('APP-SCALING-REPLICAS-006: a lowered role is refused at once, though the replica still holds the old one', async () => {
        // Reboot: the trade price list, which only an admin reads, beside a replica
        const trade = await bootWithReplica(
          startServerWithSchema,
          { DATABASE_REPLICA_MAX_LAG_SECONDS: '2', DATABASE_READ_YOUR_WRITES_SECONDS: '2' },
          tradeCatalogApp
        )
        try {
          await runOn(trade.replicaUrl, [
            {
              sql: 'INSERT INTO trade_prices (supplier, unit_cost) VALUES ($1, $2)',
              values: ['Kiln & Clay wholesale', 11],
            },
          ])
          const email = 'tomas.lindqvist@cornershop.example'
          await createAuthenticatedUser({ name: 'Tomas Lindqvist', email })
          await runOn(trade.primaryUrl, [
            { sql: 'UPDATE auth."user" SET role = $1 WHERE email = $2', values: ['admin', email] },
          ])
          await copyAccountToReplica(trade.primaryUrl, trade.replicaUrl, email, 'admin')
          await new Promise((resolve) => setTimeout(resolve, 3000))
          expect((await page.request.get('/api/tables/trade_prices/records')).status()).toBe(200)
          await runOn(trade.primaryUrl, [
            { sql: 'UPDATE auth."user" SET role = $1 WHERE email = $2', values: ['member', email] },
          ])
          const asMember = await page.request.get('/api/tables/trade_prices/records')
          expect(asMember.status()).toBe(404)
          expect(await asMember.text()).not.toContain('Kiln & Clay wholesale')
        } finally {
          await dropReleasedBaseline(trade.primaryUrl)
          await dropReleasedBaseline(trade.replicaUrl)
        }
      })

      await test.step("APP-SCALING-REPLICAS-009: a short link switched off on the primary is gone at once, the engine's state being read there", async () => {
        // Reboot: the spring-sale short link, beside a replica
        const sale = await bootWithReplica(startServerWithSchema, {}, saleLinkApp)
        try {
          expect((await request.get('/l/spring-sale', { maxRedirects: 0 })).status()).toBe(302)
          await runOn(sale.primaryUrl, [
            {
              sql: "INSERT INTO system.links (app_name, slug, source, disabled_at) VALUES ($1, 'spring-sale', 'config', now())",
              values: [saleLinkApp.name],
            },
          ])
          const switchedOff = await request.get('/l/spring-sale', { maxRedirects: 0 })
          expect(switchedOff.status()).toBe(410)
          expect(switchedOff.headers()['location']).toBeUndefined()
        } finally {
          await dropReleasedBaseline(sale.primaryUrl)
          await dropReleasedBaseline(sale.replicaUrl)
        }
      })

      await test.step('APP-SCALING-REPLICAS-010: a row rule reading another table is decided on the primary', async () => {
        // Reboot: the rota, whose shifts are read through the crew's members, beside a replica
        const rota = await bootWithReplica(
          startServerWithSchema,
          { DATABASE_REPLICA_MAX_LAG_SECONDS: '2', DATABASE_READ_YOUR_WRITES_SECONDS: '2' },
          rotaApp
        )
        try {
          const email = 'lucia.ferrer@cornershop.example'
          const { user } = await createAuthenticatedUser({ name: 'Lucía Ferrer', email })
          await copyAccountToReplica(rota.primaryUrl, rota.replicaUrl, email, 'member')
          for (const databaseUrl of [rota.primaryUrl, rota.replicaUrl]) {
            await runOn(databaseUrl, [
              {
                sql: "INSERT INTO crews (name, members) VALUES ('Saturday crew', ARRAY[$1]::text[])",
                values: [user.id],
              },
              {
                sql: "INSERT INTO shifts (title, crew) SELECT 'Saturday opening, 8:00 to 14:00', id FROM crews WHERE name = 'Saturday crew'",
              },
            ])
          }
          await new Promise((resolve) => setTimeout(resolve, 3000))
          const before = await page.request.get('/api/tables/shifts/records')
          expect(await before.text()).toContain('Saturday opening, 8:00 to 14:00')
          await runOn(rota.primaryUrl, [
            { sql: "UPDATE crews SET members = '{}'::text[] WHERE name = 'Saturday crew'" },
          ])
          const after = await page.request.get('/api/tables/shifts/records')
          expect(after.status()).toBe(200)
          expect(await after.text()).not.toContain('Saturday opening, 8:00 to 14:00')
        } finally {
          await dropReleasedBaseline(rota.primaryUrl)
          await dropReleasedBaseline(rota.replicaUrl)
        }
      })

      await test.step('APP-SCALING-REPLICAS-011: a slow read on a healthy replica is answered there, and the replica stays in rotation', async () => {
        // Reboot: the catalogue beside a replica whose products take 3.5 seconds to read
        const slow = await bootWithReplica(startServerWithSchema)
        try {
          await slowReplicaProducts(slow.replicaUrl, 3.5)
          const first = await listedTitles(request)
          expect(first).toContain(REPLICA_ONLY)
          expect(first).not.toContain(PRIMARY_ONLY)
          expect(await listedTitles(request)).toContain(REPLICA_ONLY)
        } finally {
          await dropReleasedBaseline(slow.primaryUrl)
          await dropReleasedBaseline(slow.replicaUrl)
        }
      })
    }
  )
})
