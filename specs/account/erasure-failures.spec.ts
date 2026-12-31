/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer, type ServerResponse } from 'node:http'
import { test, expect, eachDialect } from '@/specs/fixtures'
import { lit, purgeTriggerHeaders, sqlFor } from '@/specs/helpers/account-erasure'
import { waitForHeldInserts } from '@/specs/helpers/held-database-writes'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for an account erasure that is interrupted, fails or is asked twice
 *
 * Source: docs/user-stories/as-developer/account/erasure-failures.md
 *
 * An erasure is one transaction: it happens whole or not at all. These criteria
 * make the database refuse it, slow it or run it beside another write, and read
 * what is left of the person, what the trail says and what the administrator is
 * told.
 *
 * A write that locks what an erasure needs, while waiting for what the erasure
 * holds, exists on PostgreSQL alone: SQLite lets one writer in at a time, so a
 * second waits before it has locked anything. -103 is PostgreSQL's for that
 * reason; the others run on both.
 */

const PASSWORD = 'DeletePassword123!'

type DeskFx = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'createAuthenticatedUser' | 'signIn'
> & { readonly request: APIRequestContext; readonly executeQuery: ExecuteQueryFn }

/** The studio: Inès administers it; Mia filed a quote and stored a scan, and is to be erased. */
const openStudio = async (
  {
    request,
    startServerWithSchema,
    createAuthenticatedAdmin,
    createAuthenticatedUser,
    signIn,
  }: DeskFx,
  dialect: DatabaseDialect,
  env: Readonly<Record<string, string>> = {}
) => {
  await startServerWithSchema(
    {
      name: 'erasure-failures',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      tables: [
        {
          id: 1,
          name: 'quotes',
          fields: [
            { id: 1, name: 'title', type: 'single-line-text', required: true },
            { id: 2, name: 'filed_by', type: 'created-by' },
          ],
          permissions: { read: 'authenticated', create: 'authenticated' },
        },
      ],
    },
    { databaseEngine: dialect, freshDatabase: true, env }
  )
  const { user: ines } = await createAuthenticatedAdmin({
    email: 'ines.moreau@studio.example',
    password: PASSWORD,
    name: 'Inès Moreau',
  })
  const { user: mia } = await createAuthenticatedUser({
    email: 'mia.laurent@studio.example',
    password: PASSWORD,
    name: 'Mia Laurent',
  })
  const filed = await request.post('/api/tables/quotes/records', {
    data: { fields: { title: 'Quote 88, bakery shelves' } },
  })
  expect(filed.status(), await filed.text()).toBe(201)
  const stored = await request.post('/api/buckets/system/files', {
    multipart: {
      file: {
        name: 'passport-scan.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4 passport scan of Mia Laurent'),
      },
    },
  })
  expect(stored.status(), await stored.text()).toBe(201)
  await signIn({ email: ines.email, password: PASSWORD })
  return { ines, mia }
}

/** Inès removes the account `userId`. */
const removeAccount = (request: APIRequestContext, userId: string) =>
  request.post('/api/auth/admin/remove-user', { data: { userId } })

/** What the database holds of `person`: her account, her quote, her scan, and each erasure told. */
const whatIsLeftOf = async (
  executeQuery: ExecuteQueryFn,
  dialect: DatabaseDialect,
  person: { readonly id: string; readonly email: string }
) => {
  const s = sqlFor(dialect)
  const accounts = await executeQuery(
    `SELECT id FROM ${s.auth('user')} WHERE id = ${lit(person.id)}`
  )
  const quotes = await executeQuery('SELECT title FROM quotes')
  const files = await executeQuery(`SELECT filename FROM ${s.sys('file_storage_metadata')}`)
  const erasures = await executeQuery(
    `SELECT actor_id, metadata FROM ${s.sys('audit_log')} WHERE action = 'account.deletion.purged' ORDER BY created_at`
  )
  return {
    accounts: accounts.rows.length,
    quotes: quotes.rows.length,
    files: files.rows.length,
    // one entry per erasure the trail tells, whether or not it still says whose it was
    erasures: erasures.rows.map((row) => {
      const kept = row['metadata']
      return {
        by: row['actor_id'],
        namesHer: (typeof kept === 'string' ? kept : JSON.stringify(kept)).includes(person.email),
      }
    }),
  }
}

const WHOLE = { accounts: 1, quotes: 1, files: 1, erasures: [] }

/** Nothing of her left, and one erasure told: hers, by the administrator `by`. */
const erasedOnceBy = (by: string) => ({
  accounts: 0,
  quotes: 0,
  files: 0,
  erasures: [{ by, namesHer: true }],
})

/**
 * Have the database refuse every erasure at its last step: on PostgreSQL as the
 * conflict of two writes it reports, on SQLite as a trigger that aborts.
 */
const refuseErasures = async (executeQuery: ExecuteQueryFn, dialect: DatabaseDialect) => {
  const trail = sqlFor(dialect).sys('audit_log')
  if (dialect === 'sqlite') {
    await executeQuery(
      `CREATE TRIGGER spec_refuse_erasure BEFORE INSERT ON ${trail} WHEN NEW.action = 'account.deletion.purged' BEGIN SELECT RAISE(ABORT, 'the trail is closed for the night'); END`
    )
    return
  }
  await executeQuery(
    `CREATE FUNCTION spec_refuse_erasure() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'the trail is closed for the night' USING ERRCODE = 'deadlock_detected'; END $$ LANGUAGE plpgsql`
  )
  await executeQuery(
    `CREATE TRIGGER spec_refuse_erasure BEFORE INSERT ON ${trail} FOR EACH ROW WHEN (NEW.action = 'account.deletion.purged') EXECUTE FUNCTION spec_refuse_erasure()`
  )
}

const acceptErasures = (executeQuery: ExecuteQueryFn, dialect: DatabaseDialect) =>
  executeQuery(
    dialect === 'sqlite'
      ? 'DROP TRIGGER spec_refuse_erasure'
      : `DROP TRIGGER spec_refuse_erasure ON ${sqlFor(dialect).sys('audit_log')}`
  )

/** An erasure a concurrent write interrupts runs again and finishes (-103). */
const expectInterruptedErasureFinishes = async (fixtures: DeskFx): Promise<void> => {
  const { request, executeQuery } = fixtures
  // GIVEN: Mia's account, and a write about her scan that has locked the scan and will ask
  // for her account once somebody waits for the scan
  const { ines, mia } = await openStudio(fixtures, 'postgres')
  expect(await whatIsLeftOf(executeQuery, 'postgres', mia)).toEqual(WHOLE)
  const deadlocks = async (): Promise<number> =>
    Number(
      (
        await executeQuery(
          'SELECT deadlocks FROM pg_stat_database WHERE datname = current_database()'
        )
      ).rows[0]?.['deadlocks']
    )
  const before = await deadlocks()
  const write = executeQuery(`DO $$
    DECLARE waiting integer := 0;
    BEGIN
      PERFORM set_config('deadlock_timeout', '60s', true);
      PERFORM 1 FROM system.file_storage_metadata FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'there is no scan to lock'; END IF;
      FOR turn IN 1..600 LOOP
        PERFORM pg_sleep(0.05);
        PERFORM pg_stat_clear_snapshot();
        SELECT count(*) INTO waiting FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock';
        EXIT WHEN waiting > 0;
      END LOOP;
      IF waiting = 0 THEN RAISE EXCEPTION 'nothing waited for the scan'; END IF;
      UPDATE auth."user" SET updated_at = now() WHERE id = ${lit(mia.id)};
    END $$`)
  const locked = async (): Promise<number> =>
    (
      await executeQuery(
        `SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'PgSleep'`
      )
    ).rows.length
  await expect.poll(locked, { timeout: 10_000 }).toBe(1)

  // WHEN: Inès removes Mia's account at that moment, each now waiting for the other
  const removed = await removeAccount(request, mia.id)
  await write

  // THEN (control): the database did abort one of the two
  await expect.poll(deadlocks, { timeout: 15_000 }).toBeGreaterThan(before)

  // AND: the erasure ran again and finished: nothing of Mia is left, and the trail says once
  // who erased her
  expect(removed.status(), await removed.text()).toBe(200)
  expect(await whatIsLeftOf(executeQuery, 'postgres', mia)).toEqual(erasedOnceBy(ines.id))
}

/** An erasure the database refuses erases nothing and can be asked again (-104). */
const expectRefusedErasureLeavesHerWhole = async (
  fixtures: DeskFx,
  dialect: DatabaseDialect
): Promise<void> => {
  const { request, executeQuery, signIn } = fixtures
  // GIVEN: Mia, whose erasure fell due, and a database that refuses each erasure at its end
  const s = sqlFor(dialect)
  const { ines, mia } = await openStudio(fixtures, dialect)
  await signIn({ email: mia.email, password: PASSWORD })
  const asked = await request.post('/api/account/delete', { data: { confirm: true } })
  expect(asked.status()).toBe(202)
  await executeQuery(
    `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(mia.id)}`
  )
  await signIn({ email: ines.email, password: PASSWORD })
  await refuseErasures(executeQuery, dialect)
  const stillDue = async (): Promise<number> =>
    (
      await executeQuery(
        `SELECT id FROM ${s.auth('user')} WHERE id = ${lit(mia.id)} AND "scheduledErasureAt" IS NOT NULL`
      )
    ).rows.length

  // WHEN: the sweep of the due erasures runs
  const swept = await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })

  // THEN: it says it failed, and Mia is whole and still to be erased
  expect(swept.ok()).toBe(false)
  expect(await whatIsLeftOf(executeQuery, dialect, mia)).toEqual(WHOLE)
  expect(await stillDue()).toBe(1)

  // WHEN: Inès removes her account herself
  const removed = await removeAccount(request, mia.id)
  const answer = await removed.text()

  // THEN: nothing is erased either
  expect(removed.status()).toBe(500)
  expect(await whatIsLeftOf(executeQuery, dialect, mia)).toEqual(WHOLE)
  expect(await stillDue()).toBe(1)

  // AND: she is told so, and that she can ask again, in no word of the database's
  const said = (): string => {
    try {
      return String((JSON.parse(answer) as { readonly message?: unknown }).message)
    } catch {
      return answer
    }
  }
  expect(said()).toMatch(/nothing was erased/i)
  expect(said()).toMatch(/again/i)
  expect(answer).not.toMatch(/trail is closed|trigger|deadlock|insert into|audit_log/i)

  // WHEN: the database accepts erasures again, and she asks again
  await acceptErasures(executeQuery, dialect)
  const again = await removeAccount(request, mia.id)

  // THEN: Mia is erased whole, once, by Inès
  expect(again.status(), await again.text()).toBe(200)
  expect(await whatIsLeftOf(executeQuery, dialect, mia)).toEqual(erasedOnceBy(ines.id))
}

/** An erasure asked a second time while the first still runs is told once (-105). */
const expectErasureToldOnce = async (fixtures: DeskFx, dialect: DatabaseDialect): Promise<void> => {
  const { request, executeQuery } = fixtures
  // GIVEN: Mia's account, on a server that answers within four seconds
  const { ines, mia } = await openStudio(fixtures, dialect, { API_TIMEOUT_MS: '4000' })

  if (dialect === 'sqlite') {
    // WHEN: Inès asks several times at the same moment, the database running one at a time
    const answers = await Promise.all(
      Array.from({ length: 6 }, () => removeAccount(request, mia.id))
    )

    // THEN: each is told the account is erased or that there is none, and the trail says so
    // once, naming her
    const statuses = answers.map((answer) => answer.status())
    expect(statuses).toContain(200)
    expect(statuses.filter((status) => status !== 200 && status !== 404)).toEqual([])
    expect(await whatIsLeftOf(executeQuery, dialect, mia)).toEqual(erasedOnceBy(ines.id))
    return
  }

  // WHEN: Inès removes it while the database takes six seconds over the end of that erasure
  await executeQuery('CREATE SEQUENCE spec_erasures')
  await executeQuery(
    `CREATE FUNCTION spec_slow_first_erasure() RETURNS trigger AS $$ BEGIN IF nextval('spec_erasures') = 1 THEN PERFORM pg_sleep(6); END IF; RETURN NEW; END $$ LANGUAGE plpgsql`
  )
  await executeQuery(
    `CREATE TRIGGER spec_slow_first_erasure BEFORE INSERT ON system.audit_log FOR EACH ROW WHEN (NEW.action = 'account.deletion.purged') EXECUTE FUNCTION spec_slow_first_erasure()`
  )
  const first = await removeAccount(request, mia.id)

  // THEN: the answer comes first, and the erasure goes on
  expect(first.status()).toBe(504)

  // WHEN: she asks again before it ends
  const second = await removeAccount(request, mia.id)

  // THEN: she is told the account is erased, and the trail says so once, naming her
  expect(second.status(), await second.text()).toBe(200)
  await waitForHeldInserts(executeQuery)
  expect(await whatIsLeftOf(executeQuery, dialect, mia)).toEqual(erasedOnceBy(ines.id))
}

/** Inès administers the desk of `app`; Noah and Mia work there, and Mia is to be erased. */
const openDeskOf = async (
  { startServerWithSchema, createAuthenticatedAdmin, createAuthenticatedUser }: DeskFx,
  dialect: DatabaseDialect,
  app: { readonly name: string } & Readonly<Record<string, unknown>>
) => {
  await startServerWithSchema(
    { auth: { strategies: [{ type: 'emailAndPassword' }] }, ...app },
    { databaseEngine: dialect, freshDatabase: true }
  )
  const { user: ines } = await createAuthenticatedAdmin({
    email: 'ines.moreau@studio.example',
    password: PASSWORD,
    name: 'Inès Moreau',
  })
  const { user: noah } = await createAuthenticatedUser({
    email: 'noah.perrin@studio.example',
    password: PASSWORD,
    name: 'Noah Perrin',
  })
  const { user: mia } = await createAuthenticatedUser({
    email: 'mia.laurent@studio.example',
    password: PASSWORD,
    name: 'Mia Laurent',
  })
  return { ines, noah, mia }
}

/**
 * A partner that keeps each first delivery waiting until it is told to answer
 * it `503`, to be tried again a second later, and accepts every later one.
 */
const startPartner = async () => {
  const taken: string[] = []
  const waiting = new Map<string, ServerResponse>()
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf-8')
      const title = /Quote for [A-Z][a-z]+/.exec(body)?.[0] ?? body
      const isFirst = !taken.includes(title)
      taken.push(title)
      if (isFirst) waiting.set(title, res)
      else res.writeHead(200).end('{}')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('the partner did not bind')
  return {
    url: `http://127.0.0.1:${String(address.port)}/quotes`,
    deliveriesOf: (title: string) => taken.filter((one) => one === title).length,
    refuse: (title: string) => waiting.get(title)?.writeHead(503, { 'Retry-After': '1' }).end('{}'),
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

/** A delivery under way as she is erased is the last one that carries anything of hers (-106). */
const expectDeliveryUnderWayIsTheLast = async (
  fixtures: DeskFx,
  dialect: DatabaseDialect
): Promise<void> => {
  const { request, executeQuery, signIn } = fixtures
  const partner = await startPartner()
  try {
    // GIVEN: a quote Noah filed and one Mia filed, each being delivered to a slow partner
    const { noah, ines, mia } = await openDeskOf(fixtures, dialect, {
      name: 'erasure-deliveries',
      tables: [
        {
          id: 1,
          name: 'quotes',
          fields: [
            { id: 1, name: 'title', type: 'single-line-text', required: true },
            { id: 2, name: 'filed_by', type: 'created-by' },
          ],
          permissions: { read: 'authenticated', create: 'authenticated' },
          webhooks: [
            { name: 'partner', url: partner.url, events: ['create'], retry: { maxAttempts: 3 } },
          ],
        },
      ],
    })
    const file = async (title: string) => {
      const filed = await request.post('/api/tables/quotes/records', {
        data: { fields: { title } },
      })
      expect(filed.status(), await filed.text()).toBe(201)
      await expect.poll(() => partner.deliveriesOf(title), { timeout: 10_000 }).toBe(1)
    }
    await file('Quote for Mia')
    await signIn({ email: noah.email, password: PASSWORD })
    await file('Quote for Noah')
    await signIn({ email: ines.email, password: PASSWORD })

    // WHEN: Mia's account is erased, then the partner refuses both, hers first
    const removed = await removeAccount(request, mia.id)
    expect(removed.status(), await removed.text()).toBe(200)
    partner.refuse('Quote for Mia')
    partner.refuse('Quote for Noah')

    // THEN (control): Noah's is sent again, accepted and logged
    const logged = async (): Promise<string> =>
      JSON.stringify((await executeQuery('SELECT payload FROM _webhook_deliveries')).rows)
    await expect.poll(logged, { timeout: 15_000 }).toContain('Quote for Noah')
    expect(partner.deliveriesOf('Quote for Noah')).toBe(2)

    // AND: hers is not sent again, and no log keeps anything of it
    expect(partner.deliveriesOf('Quote for Mia')).toBe(1)
    expect(await logged()).not.toContain('Quote for Mia')
    const owed = await executeQuery(`SELECT payload FROM ${sqlFor(dialect).sys('webhook_outbox')}`)
    expect(JSON.stringify(owed.rows)).not.toContain('Quote for Mia')
  } finally {
    await partner.stop()
  }
}

/** What each of Inès's searches finds in the console: the titles, whatever their kind. */
const titlesFound = async (
  request: APIRequestContext,
  words: string
): Promise<readonly string[]> => {
  const searched = await request.get(`/api/admin/search?q=${encodeURIComponent(words)}`)
  expect(searched.status(), await searched.text()).toBe(200)
  const { groups } = (await searched.json()) as {
    readonly groups: readonly { readonly results: readonly { readonly title: string }[] }[]
  }
  return groups.flatMap(({ results }) => results.map(({ title }) => title)).toSorted()
}

/** Her files' names and her conversations' titles leave the console's search with her account (-107). */
const expectSearchForgetsHer = async (
  fixtures: DeskFx,
  dialect: DatabaseDialect
): Promise<void> => {
  const { request, executeQuery, signIn } = fixtures
  const s = sqlFor(dialect)
  // GIVEN: Noah and Mia each stored a file and titled a conversation, which the search finds
  const { ines, noah, mia } = await openDeskOf(fixtures, dialect, {
    name: 'erasure-search',
    tables: [
      { id: 1, name: 'quotes', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
    ],
  })
  const store = async (name: string) => {
    const stored = await request.post('/api/buckets/system/files', {
      multipart: {
        file: { name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 tenancy') },
      },
    })
    expect(stored.status(), await stored.text()).toBe(201)
  }
  await store('tenancy-mia-laurent.pdf')
  await signIn({ email: noah.email, password: PASSWORD })
  await store('tenancy-noah-perrin.pdf')
  for (const [id, userId, title] of [
    ['talk-mia', mia.id, 'Tenancy of Mia Laurent'],
    ['talk-noah', noah.id, 'Tenancy of Noah Perrin'],
  ] as const) {
    await executeQuery(
      `INSERT INTO ${s.sys('ai_conversations')} (id, user_id, agent_name, title, created_at, updated_at)
       VALUES (${lit(id)}, ${lit(userId)}, 'assistant', ${lit(title)}, ${s.now}, ${s.now})`
    )
  }
  await signIn({ email: ines.email, password: PASSWORD })
  expect(await titlesFound(request, 'tenancy')).toEqual([
    'Tenancy of Mia Laurent',
    'Tenancy of Noah Perrin',
    'tenancy-mia-laurent.pdf',
    'tenancy-noah-perrin.pdf',
  ])

  // WHEN: Mia's account is erased
  const removed = await removeAccount(request, mia.id)
  expect(removed.status(), await removed.text()).toBe(200)

  // THEN: the search finds Noah's file and conversation, and nothing of hers
  expect(await titlesFound(request, 'tenancy')).toEqual([
    'Tenancy of Noah Perrin',
    'tenancy-noah-perrin.pdf',
  ])
}

/** A desk whose clerk holds every call for approval, and whose purchases two people sign off. */
const signOffDesk = {
  name: 'erasure-decisions',
  tables: [
    {
      id: 1,
      name: 'refunds',
      fields: [
        { id: 1, name: 'customer', type: 'single-line-text' },
        { id: 2, name: 'amount', type: 'integer' },
      ],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
  ],
  agents: [
    {
      name: 'refund-clerk',
      role: 'member',
      systemPrompt: 'You record the refunds of a customer.',
      tools: { tables: ['refunds'], actions: ['record.create'] },
      approval: { mode: 'all', timeout: 3600 },
    },
  ],
  automations: [
    ['sign-off-by-both', ['mia.laurent@studio.example', 'noah.perrin@studio.example']],
    ['sign-off-by-mia', ['mia.laurent@studio.example']],
  ].map(([name, approvers]) => ({
    name,
    trigger: { type: 'webhook', method: 'POST' },
    actions: [
      {
        name: 'ask',
        type: 'approval',
        operator: 'request',
        props: { approvers, message: 'Approve the purchase of a screen?' },
      },
    ],
  })),
}

/** The call `id` of the refund clerk, as Inès reads it. */
const refundCall = async (request: APIRequestContext, id: string) => {
  const read = await request.get(`/api/agents/refund-clerk/approvals/${id}`)
  expect(read.status(), await read.text()).toBe(200)
  return (await read.json()) as Record<string, unknown>
}

/** A decided call keeps its decision and loses her words; no list of approvers names her (-108). */
const expectDecisionsKeptWithoutHer = async (
  fixtures: DeskFx,
  dialect: DatabaseDialect
): Promise<void> => {
  const { request, executeQuery, signIn } = fixtures
  // GIVEN: two calls Mia asked for and one Noah asked for, each decided by Inès
  const { ines, noah, mia } = await openDeskOf(fixtures, dialect, signOffDesk)
  const ask = async (customer: string) => {
    const asked = await request.post('/api/agents/refund-clerk/execute', {
      data: { action: 'record.create', table: 'refunds', fields: { customer, amount: 40 } },
    })
    expect(asked.status(), await asked.text()).toBe(202)
    return String(((await asked.json()) as { readonly approvalId: string }).approvalId)
  }
  const approved = await ask('Mia, 4 rue des Lilas Bavards')
  const rejected = await ask('Mia, 12 quai des Brumes Dormantes')
  await signIn({ email: noah.email, password: PASSWORD })
  const noahs = await ask('Bakery Lefort')
  await signIn({ email: ines.email, password: PASSWORD })
  for (const [id, answer] of [
    [approved, 'approve'],
    [rejected, 'reject'],
    [noahs, 'approve'],
  ] as const) {
    const decided = await request.post(`/api/agents/refund-clerk/approvals/${id}/${answer}`)
    expect(decided.status(), await decided.text()).toBe(200)
  }
  // GIVEN: a purchase Mia and Noah are asked to sign off, and one Mia alone is asked to
  for (const name of ['sign-off-by-both', 'sign-off-by-mia']) {
    const raised = await request.post(`/api/automations/${name}/webhook`, { data: {} })
    expect(raised.ok(), await raised.text()).toBe(true)
  }
  const waiting = async () => {
    const listed = await request.get('/api/automations/approvals')
    expect(listed.status(), await listed.text()).toBe(200)
    const { approvals } = (await listed.json()) as {
      readonly approvals: readonly {
        readonly automationName: string
        readonly approvers: unknown
      }[]
    }
    return Object.fromEntries(approvals.map((one) => [one.automationName, one.approvers]))
  }
  await expect.poll(waiting, { timeout: 10_000 }).toEqual({
    'sign-off-by-both': [mia.email, noah.email],
    'sign-off-by-mia': [mia.email],
  })
  const requests = sqlFor(dialect).sys('automation_approval_requests')
  const decisions = async () =>
    (
      await executeQuery(
        `SELECT id, status, approved_by_id, created_at, responded_at FROM ${requests} WHERE agent_name IS NOT NULL ORDER BY id`
      )
    ).rows
  const decidedBefore = await decisions()
  const noahsBefore = await refundCall(request, noahs)
  expect(JSON.stringify(noahsBefore)).toContain('Bakery Lefort')
  expect(JSON.stringify(await refundCall(request, approved))).toContain('rue des Lilas Bavards')

  // WHEN: Mia's account is erased
  const removed = await removeAccount(request, mia.id)
  expect(removed.status(), await removed.text()).toBe(200)

  // THEN: who decided each call, what and when, is as it was
  expect(await decisions()).toEqual(decidedBefore)
  const [first, second] = [await refundCall(request, approved), await refundCall(request, rejected)]
  expect([first['status'], second['status']]).toEqual(['approved', 'rejected'])
  expect([first['arguments'], second['arguments']]).toEqual([{}, {}])
  expect(await refundCall(request, noahs)).toEqual(noahsBefore)

  // AND: her address left both lists, in which nobody took her place
  expect(await waiting()).toEqual({
    'sign-off-by-both': ['deleted account', noah.email],
    'sign-off-by-mia': ['deleted account'],
  })

  // AND: no request keeps a word or an address of hers
  const kept = JSON.stringify((await executeQuery(`SELECT * FROM ${requests}`)).rows)
  expect(kept).toContain('Bakery Lefort')
  expect(kept).not.toMatch(/Lilas|Brumes|mia\.laurent/)
}

/** The AI activity written while she had another address goes with her account (-109). */
const expectActivityUnderFormerAddressGone = async (
  fixtures: DeskFx & Pick<ServerFixtures, 'ai'>,
  dialect: DatabaseDialect
): Promise<void> => {
  const { request, executeQuery, signIn, ai } = fixtures
  // GIVEN: Mia and Noah each had the assistant add a contact, under the address each had then
  const { ines, noah, mia } = await openDeskOf(fixtures, dialect, {
    name: 'erasure-former-address',
    tables: [
      { id: 1, name: 'contacts', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
    ],
  })
  const addContact = async (name: string) => {
    await ai.seedResponse(
      name,
      JSON.stringify({ actions: [{ type: 'create', table: 'contacts', data: { name } }] })
    )
    const turn = await request.post('/api/ai/chat', {
      data: { message: `Create a new contact named "${name}"`, sessionId: `add ${name}` },
    })
    expect(turn.status(), await turn.text()).toBe(200)
  }
  await addContact('Bakery Lefort')
  await signIn({ email: noah.email, password: PASSWORD })
  await addContact('Garage Morel')
  const addresses = async () =>
    (
      await executeQuery(
        `SELECT user_email FROM ${sqlFor(dialect).sys('ai_activity_logs')} WHERE action = 'ai.chat.mutation' ORDER BY user_email`
      )
    ).rows.map((row) => row['user_email'])
  await expect.poll(addresses, { timeout: 10_000 }).toEqual([mia.email, noah.email])

  // WHEN: Inès gives Mia's account another address, then erases it
  await signIn({ email: ines.email, password: PASSWORD })
  const moved = await request.post('/api/auth/admin/update-user', {
    data: { userId: mia.id, data: { email: 'mia.garnier@studio.example' } },
  })
  expect(moved.status(), await moved.text()).toBe(200)
  const removed = await removeAccount(request, mia.id)
  expect(removed.status(), await removed.text()).toBe(200)

  // THEN: what the assistant did for Noah is all the activity keeps
  expect(await addresses()).toEqual([noah.email])
}

/** A run an erasure emptied has nothing to replay, and says so (-110). */
const expectEmptiedRunNotReplayed = async (
  fixtures: DeskFx,
  dialect: DatabaseDialect
): Promise<void> => {
  const { request, signIn } = fixtures
  // GIVEN: a run started by a quote of Mia's, and one started by a quote of Noah's
  const { ines, noah, mia } = await openDeskOf(fixtures, dialect, {
    name: 'erasure-replay',
    tables: [
      {
        id: 1,
        name: 'quotes',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true },
          { id: 2, name: 'filed_by', type: 'created-by' },
        ],
        permissions: { read: 'authenticated', create: 'authenticated' },
      },
    ],
    automations: [
      {
        name: 'quote-intake',
        trigger: { type: 'record', table: 'quotes', events: ['create'] },
        actions: [
          {
            name: 'note',
            type: 'data',
            operator: 'set',
            props: { value: '{{trigger.data.record.title}}' },
          },
        ],
      },
    ],
  })
  const file = async (title: string) => {
    const filed = await request.post('/api/tables/quotes/records', { data: { fields: { title } } })
    expect(filed.status(), await filed.text()).toBe(201)
  }
  await file('Quote for Mia')
  await signIn({ email: noah.email, password: PASSWORD })
  await file('Quote for Noah')
  await signIn({ email: ines.email, password: PASSWORD })
  const runs = async () =>
    (
      (await (await request.get('/api/automations/runs?automationName=quote-intake')).json()) as {
        readonly runs: readonly { readonly id: string; readonly status: string }[]
      }
    ).runs
  await expect
    .poll(async () => (await runs()).map((run) => run.status), { timeout: 10_000 })
    .toEqual(['completed', 'completed'])
  const runOf = async (title: string) => {
    const started = await runs()
    const read = await Promise.all(
      started.map(async ({ id }) => (await request.get(`/api/automations/runs/${id}`)).text())
    )
    return started[read.findIndex((run) => run.includes(title))]?.id
  }
  const hers = await runOf('Quote for Mia')
  const his = await runOf('Quote for Noah')
  expect(hers).toBeTruthy()
  const removed = await removeAccount(request, mia.id)
  expect(removed.status(), await removed.text()).toBe(200)

  // WHEN: Inès replays each of them
  const replay = (id: string | undefined, data: Readonly<Record<string, unknown>> = {}) =>
    request.post(`/api/automations/quote-intake/runs/${id}/replay`, { data })

  // THEN: the emptied one is refused with its reason, data of its own or not, and starts no run
  for (const data of [{}, { record: { title: 'Quote for the bakery' } }]) {
    const emptied = await replay(hers, data)
    expect(emptied.status(), await emptied.text()).toBe(409)
    expect(await emptied.text()).toContain('kept no trigger data')
  }
  expect(await runs()).toHaveLength(2)

  // AND (control): Noah's is replayed
  const replayed = await replay(his)
  expect(replayed.ok(), await replayed.text()).toBe(true)
  await expect.poll(async () => (await runs()).length, { timeout: 10_000 }).toBe(3)
}

test.describe('US-ACCOUNT-ERASURE-FAILURES: an erasure beside another write', () => {
  test(
    'API-ACCOUNT-DELETE-103: an erasure the database aborts because a write about one of her files runs at the same moment runs again and finishes, and is told once',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: a write that holds her scan and is about to ask for her account
      // WHEN: her account is erased at that moment
      // THEN: the database aborts the erasure, which runs again and leaves nothing of her
      await expectInterruptedErasureFinishes({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
        executeQuery,
      })
    }
  )

  test(
    'API-ACCOUNT-DELETE-FAILURES-REGRESSION: an erasure interrupted, refused or asked twice leaves the person whole or gone, and is told once',
    { tag: ['@regression', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      executeQuery,
      ai,
    }) => {
      test.setTimeout(600_000)
      const fixtures = {
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
        executeQuery,
        ai,
      }

      await test.step('API-ACCOUNT-DELETE-103: an erasure the database aborts beside a write about her file runs again and finishes', async () => {
        await expectInterruptedErasureFinishes(fixtures)
      })

      await test.step('API-ACCOUNT-DELETE-104: an erasure the database refuses erases nothing, is told so and can be asked again', async () => {
        await expectRefusedErasureLeavesHerWhole(fixtures, 'postgres')
        await expectRefusedErasureLeavesHerWhole(fixtures, 'sqlite')
      })

      await test.step('API-ACCOUNT-DELETE-105: an erasure asked again while the first still runs is told once', async () => {
        await expectErasureToldOnce(fixtures, 'postgres')
        await expectErasureToldOnce(fixtures, 'sqlite')
      })

      await test.step('API-ACCOUNT-DELETE-106: a delivery under way when a person is erased is the last that carries anything of hers', async () => {
        await expectDeliveryUnderWayIsTheLast(fixtures, 'postgres')
        await expectDeliveryUnderWayIsTheLast(fixtures, 'sqlite')
      })

      await test.step('API-ACCOUNT-DELETE-107: her files’ names and her conversations’ titles leave the search of the console', async () => {
        await expectSearchForgetsHer(fixtures, 'postgres')
        await expectSearchForgetsHer(fixtures, 'sqlite')
      })

      await test.step('API-ACCOUNT-DELETE-108: a decided call keeps its decision without her words, and no list of approvers names her', async () => {
        await expectDecisionsKeptWithoutHer(fixtures, 'postgres')
        await expectDecisionsKeptWithoutHer(fixtures, 'sqlite')
      })

      await test.step('API-ACCOUNT-DELETE-109: the AI activity written under an address she has left goes with her account', async () => {
        await expectActivityUnderFormerAddressGone(fixtures, 'postgres')
        await expectActivityUnderFormerAddressGone(fixtures, 'sqlite')
      })

      await test.step('API-ACCOUNT-DELETE-110: a run an erasure emptied is not replayed', async () => {
        await expectEmptiedRunNotReplayed(fixtures, 'postgres')
        await expectEmptiedRunNotReplayed(fixtures, 'sqlite')
      })
    }
  )
})

eachDialect(
  'US-ACCOUNT-ERASURE-FAILURES: an erasure that fails or is asked twice',
  (dialect: DatabaseDialect) => {
    test(
      'API-ACCOUNT-DELETE-104: an erasure the database refuses erases nothing, keeps the person among the erasures to run, and tells the administrator who asked that nothing was erased and that she can ask again',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
        executeQuery,
      }) => {
        // GIVEN: a person whose erasure is due, and a database that refuses each erasure
        // WHEN: the sweep runs, then an administrator removes her account
        // THEN: she is whole and still due, the administrator is told, and asking again works
        await expectRefusedErasureLeavesHerWhole(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            signIn,
            executeQuery,
          },
          dialect
        )
      }
    )

    test(
      'API-ACCOUNT-DELETE-105: an erasure asked again while the first still runs is written once in the audit log, naming the administrator, and both leave nothing of the person',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
        executeQuery,
      }) => {
        // GIVEN: an erasure that is still running when its request is answered
        // WHEN: the administrator asks for it again
        // THEN: she is told the account is erased, and the trail says it once
        await expectErasureToldOnce(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            signIn,
            executeQuery,
          },
          dialect
        )
      }
    )

    test(
      'API-ACCOUNT-DELETE-106: a webhook delivery under way when a person is erased is the last to carry anything of hers: it is not sent again and no log keeps it, while the delivery about a colleague is sent again and logged',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
        executeQuery,
      }) => {
        // GIVEN: a delivery about each of two people, taken by a partner that has not answered
        // WHEN: one of them is erased, then the partner refuses both
        // THEN: the other delivery alone is tried again and logged
        await expectDeliveryUnderWayIsTheLast(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            signIn,
            executeQuery,
          },
          dialect
        )
      }
    )

    test(
      'API-ACCOUNT-DELETE-107: the names of the files and the titles of the conversations of an erased person leave the search of the console with her account, and a colleague’s stay',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
        executeQuery,
      }) => {
        // GIVEN: a file and a titled conversation of each of two people, found by the search
        // WHEN: the account of one of them is erased
        // THEN: the search finds the other’s alone
        await expectSearchForgetsHer(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            signIn,
            executeQuery,
          },
          dialect
        )
      }
    )

    test(
      'API-ACCOUNT-DELETE-108: a call an erased person asked an agent for keeps who decided it, what and when, and none of what she wrote, and her address leaves the approvers of every request without anybody taking her place',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
        executeQuery,
      }) => {
        // GIVEN: calls already decided, and requests that name her among their approvers
        // WHEN: her account is erased
        // THEN: the decisions stay as they were, without a word or an address of hers
        await expectDecisionsKeptWithoutHer(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            signIn,
            executeQuery,
          },
          dialect
        )
      }
    )

    test(
      'API-ACCOUNT-DELETE-109: the AI activity written for a person under an address she no longer has goes with her account, and a colleague’s stays',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
        executeQuery,
        ai,
      }) => {
        // GIVEN: activity written for two people, one of whom then changes address
        // WHEN: her account is erased
        // THEN: the activity of the other alone is left
        await expectActivityUnderFormerAddressGone(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            signIn,
            executeQuery,
            ai,
          },
          dialect
        )
      }
    )

    test(
      'API-ACCOUNT-DELETE-110: a run an erasure emptied is not replayed: the replay is refused, says the run kept nothing to replay and starts no run, while a colleague’s run is replayed',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
        executeQuery,
      }) => {
        // GIVEN: a run of each of two people, one of them emptied by an erasure
        // WHEN: the administrator replays both
        // THEN: the emptied one is refused and the other runs again
        await expectEmptiedRunNotReplayed(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            signIn,
            executeQuery,
          },
          dialect
        )
      }
    )
  }
)
