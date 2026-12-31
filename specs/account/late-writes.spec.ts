/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  columnsNaming,
  count,
  lit,
  purgeTriggerHeaders,
  sqlFor,
} from '@/specs/helpers/account-erasure'
import { DB_ENGINES, type DbEngine } from '@/specs/helpers/db-engines'
import { stopWritesOn } from '@/specs/helpers/held-database-writes'
import {
  beginSendingAnswers,
  openHeldModel,
  openHeldService,
  openHeldStore,
} from '@/specs/helpers/held-doors'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse, PlaywrightWorkerArgs } from '@playwright/test'

/**
 * A write under way when its author's account is erased.
 *
 * A canal association: its members file site visits, by the records API and on
 * two forms, one filling the table and one keeping its answers on their own; a
 * suggestion box anybody may fill; and automations writing on their own.
 */
const VISITS = '/api/tables/visits/records'

const canalApp = (service = 'http://127.0.0.1:9') => ({
  name: 'amis-du-canal',
  auth: { strategies: [{ type: 'emailAndPassword' as const }], apiKeys: true },
  buckets: [{ name: 'photos' }],
  tables: [
    {
      id: 1,
      name: 'visits',
      fields: [
        { id: 1, name: 'site', type: 'single-line-text' as const, unique: true },
        { id: 2, name: 'deleted_by', type: 'deleted-by' as const },
        { id: 3, name: 'author', type: 'created-by' as const },
        { id: 4, name: 'editor', type: 'updated-by' as const },
        { id: 5, name: 'photo', type: 'single-attachment' as const, bucket: 'photos' },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
      },
    },
    {
      id: 2,
      name: 'suggestions',
      fields: [{ id: 1, name: 'idea', type: 'single-line-text' as const }],
      permissions: { read: ['admin', 'member'], create: 'all' as const },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'visit',
      title: 'File a visit',
      submitTo: { table: 'visits' },
      fields: [{ kind: 'table-field' as const, column: 'site' }],
    },
    {
      id: 2,
      name: 'opinion',
      title: 'Your opinion',
      submitTo: {},
      fields: [
        {
          kind: 'standalone' as const,
          name: 'opinion',
          label: 'Your opinion',
          inputType: 'short-text' as const,
        },
      ],
    },
    {
      id: 3,
      name: 'suggestion',
      title: 'Suggestion box',
      submitTo: { table: 'suggestions' },
      fields: [{ kind: 'table-field' as const, column: 'idea' }],
    },
  ],
  agents: [
    {
      name: 'lock-keeper',
      role: 'member',
      systemPrompt: 'You know every lock of the canal.',
      permissions: { type: 'agent' as const, trigger: 'authenticated' as const },
    },
  ],
  automations: [
    {
      name: 'nightly-visit',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'file',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'visits', data: { site: '{{trigger.data.site}}' } },
        },
      ],
    },
    {
      name: 'ask-then-file',
      trigger: { type: 'manual' as const, label: 'Ask, then file', requiredRole: 'member' },
      actions: [
        {
          name: 'ask',
          type: 'http' as const,
          operator: 'get' as const,
          props: { url: `${service}/weather` },
        },
        {
          name: 'file',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'visits', data: { site: 'Filed by a run' } },
        },
      ],
    },
  ],
})

/** What a write says once its author's account is gone. */
const ACCOUNT_GONE = 'This account no longer exists. Nothing was saved.'

/** Bring `userId`'s erasure due, and run the sweep: answered once the account is gone. */
const erase = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  engine: DbEngine,
  userId: string
): Promise<void> => {
  const s = sqlFor(engine)
  await executeQuery(
    `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(userId)}`
  )
  const swept = await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })
  expect(swept.status(), await swept.text()).toBe(200)
}

/** How many rows still name `userId`: her account, the visits, the form entries. */
const rowsNaming = async (executeQuery: ExecuteQueryFn, engine: DbEngine, userId: string) => {
  const s = sqlFor(engine)
  const id = lit(userId)
  const { rows } = await executeQuery(
    `SELECT (SELECT count(*) FROM ${s.auth('user')} WHERE id = ${id}) AS account,
            (SELECT count(*) FROM visits WHERE author = ${id} OR editor = ${id} OR deleted_by = ${id}) AS visits,
            (SELECT count(*) FROM ${s.sys('form_submissions')} WHERE submitter_user_id = ${id}) AS entries`
  )
  return {
    account: count(rows[0]?.['account']),
    visits: count(rows[0]?.['visits']),
    entries: count(rows[0]?.['entries']),
  }
}

const NOTHING_OF_HERS = { account: 0, visits: 0, entries: 0 } as const

/** The session of `request`, as a browser sends it. */
const cookieOf = async (request: APIRequestContext): Promise<string> =>
  (await request.storageState()).cookies.map(({ name, value }) => `${name}=${value}`).join('; ')

/** How many form submissions the server says it has begun to read. */
const formsReceived = (output: string): number =>
  output.split('POST /api/forms/:name/submissions').length - 1

/** The message of an answer, whichever envelope carries it. */
const messageIn = (body: string): unknown =>
  body === '' ? undefined : (JSON.parse(body) as { readonly message?: unknown }).message

/** Every fixture the writers of `-102` need. */
type WritersFixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'executeQuery' | 'signUp' | 'signIn' | 'createApiKey'
> & {
  readonly request: APIRequestContext
  readonly playwright: PlaywrightWorkerArgs['playwright']
}

/**
 * A run its erased starter left behind writes nothing; every writer with no
 * account, and a person whose erasure is only scheduled, goes on writing. On
 * both databases.
 */
const expectOtherWritersGoOn = async ({
  startServerWithSchema,
  playwright,
  request,
  executeQuery,
  signUp,
  signIn,
  createApiKey,
}: WritersFixtures): Promise<void> => {
  const weather = await openHeldService()
  try {
    for (const engine of DB_ENGINES) {
      const { url } = await startServerWithSchema(canalApp(weather.url), {
        databaseEngine: engine,
        freshDatabase: true,
        mode: 'spawn',
        env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' },
      })
      const visitor = await playwright.request.newContext({ baseURL: url })
      try {
        // GIVEN: Mia, erased while a run she started waits for an answer from outside
        const mia = await signUp({
          email: 'mia@canal.example',
          password: 'MiaPassword123!',
          name: 'Mia Lambert',
        })
        weather.hold()
        const run = request.post('/api/automations/ask-then-file/trigger', { data: {} })
        await weather.arrived()
        await erase(request, executeQuery, engine, mia.user.id)

        // WHEN: the answer comes and the run goes on
        weather.release()
        await run

        // THEN: the run files nothing
        expect((await executeQuery('SELECT site FROM visits')).rows, engine).toEqual([])

        // WHEN: a visitor writes through the records API, a form with a table and one without,
        // and a run nobody started files a visit
        const written = {
          visitor: await visitor.post('/api/tables/suggestions/records', {
            data: { fields: { idea: 'A bench at lock 48' } },
          }),
          'visitor, form with a table': await visitor.post('/api/forms/suggestion/submissions', {
            data: { idea: 'A map at the station' },
          }),
          'visitor, form without': await visitor.post('/api/forms/opinion/submissions', {
            data: { opinion: 'Keep it wild' },
          }),
          'run nobody started': await visitor.post('/api/automations/nightly-visit/webhook', {
            data: { site: 'Lock 80' },
          }),
        }

        // WHEN: Claire writes with her key, schedules her erasure, signs in again and writes
        await signUp({
          email: 'claire@canal.example',
          password: 'ClairePassword123!',
          name: 'Claire Morel',
        })
        const { key } = await createApiKey({ name: 'field-tablet' })
        const byKey = await visitor.post(VISITS, {
          headers: { 'x-api-key': key },
          data: { fields: { site: 'Lock 81' } },
        })
        const scheduled = await request.post('/api/account/delete', { data: { confirm: true } })
        expect(scheduled.status()).toBe(202)
        await signIn({ email: 'claire@canal.example', password: 'ClairePassword123!' })
        const pending = await request.post(VISITS, { data: { fields: { site: 'Lock 82' } } })

        // THEN: every one of them is kept
        const statuses = Object.fromEntries(
          Object.entries({ ...written, key: byKey, scheduled: pending }).map(([writer, answer]) => [
            writer,
            answer.status(),
          ])
        )
        expect(statuses, engine).toEqual({
          visitor: 201,
          'visitor, form with a table': 201,
          'visitor, form without': 201,
          'run nobody started': 200,
          key: 201,
          scheduled: 201,
        })
        const { rows } = await executeQuery('SELECT site FROM visits ORDER BY site')
        expect(
          rows.map(({ site }) => site),
          engine
        ).toEqual(['Lock 80', 'Lock 81', 'Lock 82'])
        expect((await executeQuery('SELECT idea FROM suggestions')).rows).toHaveLength(2)
      } finally {
        await visitor.dispose()
      }

      // WHEN: the same association runs an app with no sign-in at all
      const suggestions = canalApp().tables.filter(({ name }) => name === 'suggestions')
      await startServerWithSchema(
        { name: 'canal-open-board', tables: suggestions },
        { databaseEngine: engine, freshDatabase: true, mode: 'spawn' }
      )
      const open = await request.post('/api/tables/suggestions/records', {
        data: { fields: { idea: 'A footbridge' } },
      })

      // THEN: its records are kept too
      expect(open.status(), await open.text()).toBe(201)
    }
  } finally {
    await weather.close()
  }
}

/** Every fixture the writers of `-099` to `-101` need. */
type LateWritesFixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'executeQuery' | 'signUp' | 'signOut'
> & { readonly request: APIRequestContext }

/**
 * What a member was still sending when her account was erased is refused with
 * one answer, and nothing in the database or the store is hers. On both databases.
 */
const expectWritesUnderWayRefused = async ({
  startServerWithSchema,
  request,
  executeQuery,
  signUp,
  signOut,
  serverOutput,
  storage,
  ai,
}: LateWritesFixtures & Pick<ServerFixtures, 'serverOutput' | 'storage' | 'ai'>): Promise<void> => {
  const store = await openHeldStore(storage.getEnv().STORAGE_S3_ENDPOINT!)
  const model = await openHeldModel(ai.getEnv().AI_BASE_URL!)
  try {
    for (const engine of DB_ENGINES) {
      const { url } = await startServerWithSchema(canalApp(), {
        databaseEngine: engine,
        freshDatabase: true,
        mode: 'spawn',
        useStorage: true,
        useAi: false,
        env: {
          ...ai.getEnv(),
          AI_BASE_URL: `${model.url}/v1`,
          STORAGE_S3_ENDPOINT: store.url,
        },
      })
      const outcomes: Record<string, unknown> = {}
      const erased: string[] = []
      for (const [form, answers] of [
        ['visit', { site: 'Écluse de Thoraise' }],
        ['opinion', { opinion: 'Open the towpath on Sundays' }],
      ] as const) {
        // GIVEN: a member whose answers are still arriving, her request admitted
        const { user } = await signUp({
          email: `mia.${form}@canal.example`,
          password: 'MiaPassword123!',
          name: 'Mia Lambert',
        })
        const before = formsReceived(serverOutput())
        const sending = beginSendingAnswers(
          new URL(`/api/forms/${form}/submissions`, url).href,
          answers,
          await cookieOf(request)
        )
        await expect.poll(() => formsReceived(serverOutput())).toBeGreaterThan(before)

        // WHEN: her account is erased, and the rest of her answers arrives
        erased.push(user.id)
        await erase(request, executeQuery, engine, user.id)
        const { status, body } = await sending.finish()

        outcomes[form] = {
          status,
          message: messageIn(body),
          left: await rowsNaming(executeQuery, engine, user.id),
        }
        await signOut()
      }

      // GIVEN: a member whose record waits for its photo to be stored
      const { user } = await signUp({
        email: 'mia.photo@canal.example',
        password: 'MiaPassword123!',
        name: 'Mia Lambert',
      })
      const photo = { name: `ecluse-${engine}.png`, content: 'iVBORw0KGgo=' }
      store.hold()
      const sending = request.post(VISITS, { data: { fields: { site: 'Écluse 50', photo } } })
      await store.arrived()

      // WHEN: her account is erased, and the photo is stored
      await erase(request, executeQuery, engine, user.id)
      erased.push(user.id)
      store.release()
      const answer = await sending
      outcomes['record with a file'] = {
        status: answer.status(),
        message: messageIn(await answer.text()),
        left: await rowsNaming(executeQuery, engine, user.id),
      }

      // THEN: each is refused with the one sentence, and nothing names her
      const refused = { status: 401, message: ACCOUNT_GONE, left: NOTHING_OF_HERS }
      expect(outcomes, engine).toEqual({
        visit: refused,
        opinion: refused,
        'record with a file': refused,
      })
      await signOut()

      // GIVEN: a member whose question to an agent waits for the model
      const { user: asking } = await signUp({
        email: 'mia.question@canal.example',
        password: 'MiaPassword123!',
        name: 'Mia Lambert',
      })
      await ai.seedResponse('Which lock leaks', 'Lock 48.')
      model.hold()
      const turn = request.post('/api/ai/chat', {
        data: { message: 'Which lock leaks?', agent: 'lock-keeper', sessionId: engine },
      })
      await model.arrived()

      // WHEN: her account is erased, and the model answers
      await erase(request, executeQuery, engine, asking.id)
      model.release()
      await turn

      // THEN: no table of the database names any of them
      expect(await columnsNaming(executeQuery, engine, [...erased, asking.id]), engine).toEqual([])

      // THEN: nor did a visit stay without her name, nor the photo in the store
      const { rows } = await executeQuery('SELECT site FROM visits')
      expect(rows, engine).toEqual([])
      await expect
        .poll(
          async () => (await storage.listFiles()).filter(({ key }) => key.includes(photo.name)),
          { message: `the photo stays in the store (${engine})` }
        )
        .toEqual([])
    }
  } finally {
    await store.close()
    await model.close()
  }
}

/** On PostgreSQL, a write sent during its author's erasure waits for it, then is refused. */
const expectWritesWaitForErasure = async ({
  startServerWithSchema,
  request,
  executeQuery,
  signUp,
  signOut,
}: LateWritesFixtures): Promise<void> => {
  // GIVEN: five visits Claire filed, one of them in the trash
  const { databaseUrl } = await startServerWithSchema(canalApp(), { databaseEngine: 'postgres' })
  await signUp({
    email: 'claire@canal.example',
    password: 'ClairePassword123!',
    name: 'Claire Morel',
  })
  const visit = async (site: string) => {
    const filed = await request.post(VISITS, { data: { fields: { site } } })
    expect(filed.status(), await filed.text()).toBe(201)
    return ((await filed.json()) as { readonly id: string }).id
  }
  const [edited, removed, batchEdited, batchRemoved, trashed] = [
    await visit('Lock 48'),
    await visit('Lock 49'),
    await visit('Lock 50'),
    await visit('Lock 51'),
    await visit('Lock 52'),
  ]
  expect((await request.delete(`${VISITS}/${trashed}`)).status()).toBe(204)
  await signOut()
  const visits = async () =>
    (await executeQuery('SELECT id, site, author, deleted_at FROM visits ORDER BY id')).rows
  const untouched = await visits()

  const roads: Readonly<Record<string, () => Promise<APIResponse>>> = {
    create: () => request.post(VISITS, { data: { fields: { site: 'Lock 60' } } }),
    update: () => request.patch(`${VISITS}/${edited}`, { data: { fields: { site: 'Lock 61' } } }),
    delete: () => request.delete(`${VISITS}/${removed}`),
    restore: () => request.post(`${VISITS}/${trashed}/restore`),
    'batch create': () =>
      request.post(`${VISITS}/batch`, { data: { records: [{ fields: { site: 'Lock 62' } }] } }),
    'batch update': () =>
      request.patch(`${VISITS}/batch`, {
        data: { records: [{ id: batchEdited, fields: { site: 'Lock 63' } }] },
      }),
    'batch delete': () => request.delete(`${VISITS}/batch`, { data: { ids: [batchRemoved] } }),
    upsert: () =>
      request.post(`${VISITS}/upsert`, {
        data: { records: [{ fields: { site: 'Lock 64' } }], fieldsToMergeOn: ['site'] },
      }),
    'form with a table': () =>
      request.post('/api/forms/visit/submissions', { data: { site: 'Lock 65' } }),
    'form without': () =>
      request.post('/api/forms/opinion/submissions', { data: { opinion: 'More benches' } }),
  }
  const outcomes: Record<string, unknown> = {}
  for (const [road, send] of Object.entries(roads)) {
    // GIVEN: a member whose erasure has removed all she had, and is about to remove her account
    const { user } = await signUp({
      email: `mia.${road.replaceAll(' ', '-')}@canal.example`,
      password: 'MiaPassword123!',
      name: 'Mia Lambert',
    })
    const erasure = await stopWritesOn(databaseUrl!, 'DELETE', 'auth."user"')
    const erased = erase(request, executeQuery, 'postgres', user.id)
    await erasure.reached()

    // WHEN: she writes, and the erasure ends
    const answered = send()
    const meanwhile = await erasure.answeredOrWaits(answered)
    await erasure.release()
    await erased
    const answer = await answered

    outcomes[road] = {
      meanwhile,
      status: answer.status(),
      message: messageIn(await answer.text()),
      left: await rowsNaming(executeQuery, 'postgres', user.id),
    }
    await signOut()
  }

  // THEN: each write waited, was refused with the one sentence, and kept nothing
  const refused = {
    meanwhile: 'waits',
    status: 401,
    message: ACCOUNT_GONE,
    left: NOTHING_OF_HERS,
  }
  expect(outcomes).toEqual(Object.fromEntries(Object.keys(roads).map((road) => [road, refused])))
  // THEN: Claire's visits are as she left them
  expect(await visits()).toEqual(untouched)
}

/** On PostgreSQL, an erasure started during its owner's write waits for it, and leaves none of it. */
const expectErasureWaitsForWrites = async ({
  startServerWithSchema,
  request,
  executeQuery,
  signUp,
  signOut,
}: LateWritesFixtures): Promise<void> => {
  const { databaseUrl } = await startServerWithSchema(canalApp(), { databaseEngine: 'postgres' })
  const roads = {
    create: {
      table: 'visits',
      send: () => request.post(VISITS, { data: { fields: { site: 'Lock 70' } } }),
    },
    'batch create': {
      table: 'visits',
      send: () =>
        request.post(`${VISITS}/batch`, {
          data: { records: [{ fields: { site: 'Lock 71' } }] },
        }),
    },
    'form with a table': {
      table: 'visits',
      send: () => request.post('/api/forms/visit/submissions', { data: { site: 'Lock 72' } }),
    },
    'form without': {
      table: 'system.form_submissions',
      send: () =>
        request.post('/api/forms/opinion/submissions', { data: { opinion: 'More benches' } }),
    },
  } as const
  const outcomes: Record<string, unknown> = {}
  for (const [road, { table, send }] of Object.entries(roads)) {
    // GIVEN: a member whose write is inside its transaction, its row about to be stored
    const { user } = await signUp({
      email: `mia.${road.replaceAll(' ', '-')}@canal.example`,
      password: 'MiaPassword123!',
      name: 'Mia Lambert',
    })
    const write = await stopWritesOn(databaseUrl!, 'INSERT', table)
    const answered = send()
    await write.reached()

    // WHEN: her erasure is asked for, and the write ends
    const erased = erase(request, executeQuery, 'postgres', user.id)
    const meanwhile = await write.answeredOrWaits(erased)
    await write.release()
    const answer = await answered
    await erased

    outcomes[road] = {
      meanwhile,
      status: answer.status(),
      left: await rowsNaming(executeQuery, 'postgres', user.id),
    }
    await signOut()
  }

  // THEN: the write was kept, the erasure answered after it, and nothing of it is left
  const erasedAfter = { meanwhile: 'waits', status: 201, left: NOTHING_OF_HERS }
  expect(outcomes).toEqual(
    Object.fromEntries(Object.keys(roads).map((road) => [road, erasedAfter]))
  )
}

/** A walking club whose walks name their guide, each announced to `calendar`. */
const walkingClubApp = (calendar = 'http://127.0.0.1:9') => ({
  name: 'walking-club',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'walks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'guide', type: 'user' as const },
      ],
      permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
      webhooks: [
        {
          name: 'calendar',
          url: `${calendar}/walks`,
          events: ['create' as const],
          enabled: true,
        },
      ],
    },
  ],
})

/** Plan a walk naming `guide`; answers the status. */
const planWalk = async (request: APIRequestContext, guide: string): Promise<number> =>
  (
    await request.post('/api/tables/walks/records', {
      data: { fields: { title: 'Along the towpath', guide } },
    })
  ).status()

/** How many walks are planned at once, while the guide leaves or changes her address. */
const WALKS_AT_ONCE = 12

/**
 * A webhook delivery names the person its record names: hers go with her
 * account, those being written as it is erased included, and stay when only her
 * address changes. On both databases.
 */
const expectDeliveriesFollowTheAccount = async ({
  startServerWithSchema,
  request,
  executeQuery,
  signUp,
}: Pick<ServerFixtures, 'startServerWithSchema' | 'executeQuery' | 'signUp'> & {
  readonly request: APIRequestContext
}): Promise<void> => {
  for (const engine of DB_ENGINES) {
    const s = sqlFor(engine)
    await startServerWithSchema(walkingClubApp(), {
      databaseEngine: engine,
      freshDatabase: true,
      mode: 'spawn',
      env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' },
    })
    const deliveriesNaming = async (userId: string) =>
      count(
        (
          await executeQuery(
            `SELECT count(DISTINCT outbox_id) AS n FROM ${s.sys('webhook_outbox_subjects')} WHERE user_id = ${lit(userId)}`
          )
        ).rows[0]?.['n']
      )
    const planMany = (guide: string) =>
      Promise.all(Array.from({ length: WALKS_AT_ONCE }, () => planWalk(request, guide)))

    // GIVEN: two guides, Nora and Paul, and Claire, who plans the walks
    const password = 'TowpathPassword123!'
    const nora = await signUp({ email: 'nora@walks.example', password, name: 'Nora Petit' })
    const paul = await signUp({ email: 'paul@walks.example', password, name: 'Paul Girard' })
    await signUp({ email: 'claire@walks.example', password, name: 'Claire Morel' })
    expect(await planWalk(request, nora.user.id), engine).toBe(201)
    expect(await deliveriesNaming(nora.user.id), engine).toBe(1)

    // WHEN: Nora's account is erased while Claire plans walks naming her
    const [walks] = await Promise.all([
      planMany(nora.user.id),
      erase(request, executeQuery, engine, nora.user.id),
    ])

    // THEN: every walk was answered, and no delivery names Nora, nor does anything else (what the
    // log keeps of an attempt under way is -112)
    expect(
      walks.filter((status) => status >= 500),
      engine
    ).toEqual([])
    expect(await deliveriesNaming(nora.user.id), engine).toBe(0)
    const naming = await columnsNaming(executeQuery, engine, [nora.user.id])
    expect(
      naming.filter((column) => !column.includes('_webhook_deliveries')),
      engine
    ).toEqual([])

    // WHEN: Paul's address changes while Claire plans walks naming him
    const [kept] = await Promise.all([
      planMany(paul.user.id),
      executeQuery(
        `UPDATE ${s.auth('user')} SET email = 'paul.girard@walks.example' WHERE id = ${lit(paul.user.id)}`
      ),
    ])

    // THEN: each walk is kept, and so is its delivery
    expect(kept, engine).toEqual(Array.from({ length: WALKS_AT_ONCE }, () => 201))
    expect(await deliveriesNaming(paul.user.id), engine).toBe(WALKS_AT_ONCE)
  }
}

/**
 * A delivery under way while the person it names is erased: once the service
 * answers, the delivery log names her nowhere, and logs the next one. On both
 * databases.
 */
const expectNothingLoggedOfTheErased = async ({
  startServerWithSchema,
  request,
  executeQuery,
  signUp,
}: Pick<ServerFixtures, 'startServerWithSchema' | 'executeQuery' | 'signUp'> & {
  readonly request: APIRequestContext
}): Promise<void> => {
  const calendar = await openHeldService()
  try {
    for (const engine of DB_ENGINES) {
      // GIVEN: two guides, Nora and Paul, Claire who plans the walks, and a slow calendar
      await startServerWithSchema(walkingClubApp(calendar.url), {
        databaseEngine: engine,
        freshDatabase: true,
        mode: 'spawn',
        env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' },
      })
      const password = 'TowpathPassword123!'
      const nora = await signUp({ email: 'nora@walks.example', password, name: 'Nora Petit' })
      const paul = await signUp({ email: 'paul@walks.example', password, name: 'Paul Girard' })
      await signUp({ email: 'claire@walks.example', password, name: 'Claire Morel' })
      const logged = async (userId: string) =>
        (await executeQuery('SELECT payload FROM _webhook_deliveries')).rows.filter((row) =>
          JSON.stringify(row).includes(userId)
        ).length

      // GIVEN: the calendar is being told of a walk Nora guides
      calendar.hold()
      expect(await planWalk(request, nora.user.id), engine).toBe(201)
      await calendar.arrived()

      // WHEN: her account is erased, and only then the calendar answers
      await erase(request, executeQuery, engine, nora.user.id)
      calendar.release()

      // THEN (control): a walk Paul guides, planned next, is told and logged
      expect(await planWalk(request, paul.user.id), engine).toBe(201)
      await expect.poll(() => logged(paul.user.id), { message: engine }).toBe(1)

      // THEN: the log names Nora nowhere
      expect(await logged(nora.user.id), engine).toBe(0)
    }
  } finally {
    await calendar.close()
  }
}

/** The duty rota of a front desk: each shift lists the people on it in one field. */
const rotaApp = {
  name: 'front-desk-rota',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'shifts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'crew', type: 'user' as const, allowMultiple: true },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
  ],
}

const ROUNDS = 4
const WRITES_PER_ROUND = 10

/**
 * A crew written while a person's erasure runs never keeps her, whichever of
 * the two finishes first. A field naming one person gets this from its foreign
 * key; a list has none, so the write must confirm the accounts it names in the
 * transaction that stores them.
 *
 * One erasure and one write are a narrow window, so each round erases a fresh
 * person while ten writes naming her are in flight, and four rounds run back to
 * back: forty-four writes, under the per-person write budget.
 */
const expectNoCrewKeepsAnErasedPerson = async ({
  startServerWithSchema,
  request,
  executeQuery,
  signUp,
  signIn,
}: Pick<ServerFixtures, 'startServerWithSchema' | 'executeQuery' | 'signUp' | 'signIn'> & {
  readonly request: APIRequestContext
}): Promise<void> => {
  const password = 'DeletePassword123!'
  for (const engine of DB_ENGINES) {
    const s = sqlFor(engine)
    const staggerMs = engine === 'sqlite' ? 0 : 4
    await startServerWithSchema(rotaApp, { databaseEngine: engine, freshDatabase: true })
    const file = (title: string, crew: readonly string[]) =>
      request.post('/api/tables/shifts/records', { data: { fields: { title, crew } } })

    // GIVEN: Inès, who files the shifts, and Omar, who is on every crew
    await signUp({ email: 'ines@desk.example', password, name: 'Ines Duval' })
    const omar = await signUp({ email: 'omar@desk.example', password, name: 'Omar Said' })
    const erased: string[] = []
    let filed = 0

    for (let round = 1; round <= ROUNDS; round++) {
      // AND: a temporary hand whose erasure is due
      const relief = await signUp({
        email: `relief-${round}@desk.example`,
        password,
        name: `Relief Hand ${round}`,
      })
      await executeQuery(
        `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(relief.user.id)}`
      )
      await signIn({ email: 'ines@desk.example', password })

      // AND (control): one shift crewed with Omar and her is filed before the erasure runs
      const crew = [omar.user.id, relief.user.id]
      const before = await file(`Harbour watch ${round}.0`, crew)
      expect(before.status(), `${engine}, round ${round}`).toBe(201)

      // WHEN: Inès files ten more while the erasure runs. SQLite takes one writer at a time, so
      // the writes leave together and queue behind or ahead of it; PostgreSQL runs them side by
      // side, so they leave a few milliseconds apart to straddle it, and the erasure leaves after
      // the first two: when it left first, a loaded host could let it win every write
      const after = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
      const [purged, ...writes] = await Promise.all([
        after(staggerMs * 2).then(() =>
          request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })
        ),
        ...Array.from({ length: WRITES_PER_ROUND }, (_, i) =>
          after(staggerMs * i).then(() => file(`Harbour watch ${round}.${i + 1}`, crew))
        ),
      ])
      expect(purged!.status(), `${engine}, round ${round}`).toBe(200)
      erased.push(relief.user.id)

      // THEN: each write was either filed or refused as naming an unknown account
      for (const write of writes) {
        expect([201, 400], `${engine}, round ${round}`).toContain(write.status())
      }
      filed += writes.filter((write) => write.status() === 201).length
    }

    // AND (control): every relief hand is really gone, and Omar stays on the crews. On PostgreSQL
    // some writes sent during the erasure were filed too: a run where the erasure always won would
    // prove nothing there. SQLite's half is a guard, not a probe
    const left = await executeQuery(
      `SELECT id FROM ${s.auth('user')} WHERE id IN (${erased.map(lit).join(', ')})`
    )
    expect(left.rows, engine).toHaveLength(0)
    expect(engine === 'sqlite' || filed > 0, `${filed} writes filed during the erasure`).toBe(true)
    const stored = JSON.stringify((await executeQuery('SELECT crew FROM shifts')).rows)
    expect(stored, engine).toContain(omar.user.id)

    // AND: no crew holds an erased person, stored or read back
    const listed = await (await request.get('/api/tables/shifts/records?limit=100')).text()
    expect(listed, engine).toContain(omar.user.id)
    for (const id of erased) {
      expect(stored, engine).not.toContain(id)
      expect(listed, engine).not.toContain(id)
    }
  }
}

test.describe('US-ACCOUNT-LATE-WRITES: nothing of a person is kept after her erasure', () => {
  test(
    'API-ACCOUNT-DELETE-099: a write under way when its author is erased is refused with one answer, a form filling a table, a form that fills none and a record sent with a file, and nothing in the database names her afterwards, a question she was asking an agent included, nor is her file kept',
    { tag: ['@spec', '@domain:api'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      signUp,
      signOut,
      serverOutput,
      storage,
      ai,
    }) => {
      test.setTimeout(120_000)
      // GIVEN: the canal's app on each database, its store and its model held
      // WHEN: a member is erased while she sends two forms, a record with a photo and a question
      // THEN: each write is refused with the one sentence, and nothing anywhere names her
      await expectWritesUnderWayRefused({
        ...{ startServerWithSchema, request, executeQuery, signUp, signOut },
        ...{ serverOutput, storage, ai },
      })
    }
  )

  test(
    'API-ACCOUNT-DELETE-100: on PostgreSQL, a write sent while its author is being erased waits for the erasure and is then refused, on every road that writes a record or keeps an answer',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, request, executeQuery, signUp, signOut }) => {
      test.setTimeout(120_000)
      // GIVEN: Claire's visits, and a member whose erasure is about to remove her account
      // WHEN: the member writes on each road, and the erasure ends
      // THEN: each write waited, was refused, and Claire's visits are untouched
      await expectWritesWaitForErasure({
        ...{ startServerWithSchema, request, executeQuery, signUp, signOut },
      })
    }
  )

  test(
    'API-ACCOUNT-DELETE-101: on PostgreSQL, an erasure started while its owner is writing waits for the write, answers once it is over, and leaves nothing of what was written',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, request, executeQuery, signUp, signOut }) => {
      // GIVEN: a member whose write is inside its transaction
      // WHEN: her erasure is asked for, and the write ends
      // THEN: the erasure answered after it, and nothing of the write is left
      await expectErasureWaitsForWrites({
        ...{ startServerWithSchema, request, executeQuery, signUp, signOut },
      })
    }
  )

  test(
    'API-ACCOUNT-DELETE-102: a writer with no account goes on writing, as does a person whose erasure is only scheduled, while a run of an erased person writes nothing more',
    { tag: ['@spec', '@domain:api'] },
    async ({
      startServerWithSchema,
      playwright,
      request,
      executeQuery,
      signUp,
      signIn,
      createApiKey,
    }) => {
      test.setTimeout(120_000)
      // GIVEN: the canal's app on each database, and a member erased while her run waits
      // WHEN: visitors, a run nobody started, a key and a person due for erasure write
      // THEN: each of them is stored, and the erased person's run files nothing
      await expectOtherWritersGoOn({
        ...{ startServerWithSchema, playwright, request, executeQuery },
        ...{ signUp, signIn, createApiKey },
      })
    }
  )

  test(
    'API-ACCOUNT-DELETE-111: a webhook delivery naming a person goes with her account, one written while the account is erased included, and stays when only her address changes',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, request, executeQuery, signUp }) => {
      test.setTimeout(120_000)
      // GIVEN: a club on each database, whose walks name a guide and are announced to a calendar
      // WHEN: walks are planned while one guide is erased, then while another changes his address
      // THEN: no delivery names the first, and every delivery naming the second is kept
      await expectDeliveriesFollowTheAccount({
        ...{ startServerWithSchema, request, executeQuery, signUp },
      })
    }
  )

  test(
    'API-ACCOUNT-DELETE-112: a webhook delivery being sent while the person it names is erased leaves nothing in the delivery log once it is over, while a delivery naming someone else is logged',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, request, executeQuery, signUp }) => {
      test.setTimeout(120_000)
      // GIVEN: a slow calendar being told of a walk Nora guides, on each database
      // WHEN: her account is erased, and only then the calendar answers
      // THEN: a walk Paul guides, told next, is logged, and the log names Nora nowhere
      await expectNothingLoggedOfTheErased({
        ...{ startServerWithSchema, request, executeQuery, signUp },
      })
    }
  )

  test(
    'API-ACCOUNT-DELETE-048: a user field holding several people never keeps an erased person, even when a write naming her and her erasure run at the same time',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, request, executeQuery, signUp, signIn }) => {
      test.setTimeout(120_000)
      // GIVEN: a rota on each database, with a person whose erasure is due, round after round
      // WHEN: shifts naming her are written while her erasure runs
      // THEN: every write is filed or refused, and no stored crew keeps her
      await expectNoCrewKeepsAnErasedPerson({
        ...{ startServerWithSchema, request, executeQuery, signUp, signIn },
      })
    }
  )

  test(
    'API-ACCOUNT-LATE-WRITES-REGRESSION: an erased person writes nothing more, and every other writer goes on',
    { tag: ['@regression', '@domain:api'] },
    async ({
      startServerWithSchema,
      playwright,
      request,
      executeQuery,
      signUp,
      signIn,
      signOut,
      createApiKey,
      serverOutput,
      storage,
      ai,
    }) => {
      test.setTimeout(300_000)

      await test.step('API-ACCOUNT-DELETE-099: a write under way when its author is erased is refused with one answer, a form filling a table, a form that fills none and a record sent with a file, and nothing in the database names her afterwards, a question she was asking an agent included, nor is her file kept', async () => {
        await expectWritesUnderWayRefused({
          ...{ startServerWithSchema, request, executeQuery, signUp, signOut },
          ...{ serverOutput, storage, ai },
        })
      })

      await test.step('API-ACCOUNT-DELETE-100: on PostgreSQL, a write sent while its author is being erased waits for the erasure and is then refused, on every road that writes a record or keeps an answer', async () => {
        await expectWritesWaitForErasure({
          ...{ startServerWithSchema, request, executeQuery, signUp, signOut },
        })
      })

      await test.step('API-ACCOUNT-DELETE-101: on PostgreSQL, an erasure started while its owner is writing waits for the write, answers once it is over, and leaves nothing of what was written', async () => {
        await expectErasureWaitsForWrites({
          ...{ startServerWithSchema, request, executeQuery, signUp, signOut },
        })
      })

      await test.step('API-ACCOUNT-DELETE-102: a writer with no account goes on writing, as does a person whose erasure is only scheduled, while a run of an erased person writes nothing more', async () => {
        await expectOtherWritersGoOn({
          ...{ startServerWithSchema, playwright, request, executeQuery },
          ...{ signUp, signIn, createApiKey },
        })
      })

      await test.step('API-ACCOUNT-DELETE-111: a webhook delivery naming a person goes with her account, one written while the account is erased included, and stays when only her address changes', async () => {
        await expectDeliveriesFollowTheAccount({
          ...{ startServerWithSchema, request, executeQuery, signUp },
        })
      })

      await test.step('API-ACCOUNT-DELETE-112: a webhook delivery being sent while the person it names is erased leaves nothing in the delivery log once it is over, while a delivery naming someone else is logged', async () => {
        await expectNothingLoggedOfTheErased({
          ...{ startServerWithSchema, request, executeQuery, signUp },
        })
      })

      await test.step('API-ACCOUNT-DELETE-048: every write is filed or refused, and no stored crew keeps an erased person', async () => {
        await expectNoCrewKeepsAnErasedPerson({
          ...{ startServerWithSchema, request, executeQuery, signUp, signIn },
        })
      })
    }
  )
})
