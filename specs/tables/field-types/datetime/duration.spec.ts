/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { getLatestRunByName } from '@/specs/fixtures/automations'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext, APIResponse } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Duration Field
 *
 * Source: src/domain/models/app/tables/fields/field-types/date-time/duration-field.ts
 *
 * ## The contract: a whole number of seconds, on every road, on both engines
 *
 * The manual says a duration is "stored in seconds whatever the display
 * format", and that storing the unit is what lets a rollup sum it and a filter
 * compare it. Both engines store an `INTEGER` column of seconds. A column an earlier version
 * created as `INTERVAL` on PostgreSQL is converted at boot.
 *
 * This file runs on PostgreSQL (the in-process default). `-015` boots the same
 * recipe book on SQLite.
 *
 * Seeds written straight into the database use numeric TEXT (`'5400'`): both
 * an `INTEGER` column and a legacy `INTERVAL` column read it as 5400 seconds,
 * so a seed never decides the outcome — the engine does.
 */

/**
 * A recipe book: each recipe has a preparation time and a resting time (with a
 * ten-minute default), its steps each take a duration, and two computed fields
 * read the preparation time — minutes as a number, and a label comparing it to
 * an hour. Any signed-in cook may read, add and edit.
 */
const RECIPE_BOOK = {
  name: 'recipe-book',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'recipes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'prep_time', type: 'duration', displayFormat: 'h:mm' },
        { id: 3, name: 'rest_time', type: 'duration', default: 600 },
        {
          id: 4,
          name: 'steps',
          type: 'relationship',
          relatedTable: 'steps',
          relationType: 'one-to-many',
          foreignKey: 'recipe_id',
        },
        {
          id: 5,
          name: 'steps_time',
          type: 'rollup',
          relationshipField: 'steps',
          relatedField: 'length',
          aggregation: 'sum',
        },
        {
          id: 6,
          name: 'prep_minutes',
          type: 'formula',
          formula: 'prep_time / 60',
          resultType: 'number',
        },
        {
          id: 7,
          name: 'pace',
          type: 'formula',
          formula: "CASE WHEN prep_time > 3600 THEN 'long' ELSE 'quick' END",
          resultType: 'text',
        },
      ],
      permissions: { read: 'authenticated', create: 'authenticated', update: 'authenticated' },
    },
    {
      id: 2,
      name: 'steps',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' },
        { id: 2, name: 'length', type: 'duration' },
        {
          id: 3,
          name: 'recipe_id',
          type: 'relationship',
          relatedTable: 'recipes',
          relationType: 'many-to-one',
        },
      ],
      permissions: { read: 'authenticated' },
    },
  ],
} as const

/** The recipe book without its computed fields: a table every road can boot. */
const PLAIN_RECIPES = {
  name: 'recipe-book',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'recipes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'prep_time', type: 'duration', displayFormat: 'h:mm' },
        { id: 3, name: 'rest_time', type: 'duration', default: 600 },
      ],
      permissions: { read: 'authenticated', create: 'authenticated', update: 'authenticated' },
    },
  ],
} as const

/**
 * A recipe intake: one webhook creates a recipe from the posted seconds, a
 * second tags every recipe longer than an hour.
 */
const RECIPE_INTAKE = {
  name: 'recipe-intake',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'recipes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'prep_time', type: 'duration' },
        { id: 3, name: 'pace', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated' },
    },
  ],
  automations: [
    {
      name: 'add-recipe',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'createRecipe',
          type: 'record',
          operator: 'create',
          props: {
            table: 'recipes',
            data: {
              title: '{{trigger.data.body.title}}',
              prep_time: '{{trigger.data.body.prep_seconds}}',
            },
          },
        },
      ],
    },
    {
      name: 'tag-long-recipes',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'tagLong',
          type: 'record',
          operator: 'update',
          props: {
            table: 'recipes',
            filter: {
              conditions: [{ field: 'prep_time', operator: 'greaterThan', value: 3600 }],
            },
            data: { pace: 'long' },
          },
        },
      ],
    },
  ],
} as const

interface RecordBody {
  readonly id: string | number
  readonly fields: Readonly<Record<string, unknown>>
}

interface ListBody {
  readonly records: readonly RecordBody[]
}

/** The `field` of every record a list read returned, keyed by title. */
const byTitle = async (response: APIResponse, field: string): Promise<Record<string, unknown>> => {
  const body = (await response.json()) as ListBody
  return Object.fromEntries(body.records.map((r) => [String(r.fields['title']), r.fields[field]]))
}

/** The titles a list read returned, in order. */
const titlesOf = async (response: APIResponse): Promise<readonly string[]> =>
  ((await response.json()) as ListBody).records.map((r) => String(r.fields['title']))

/** A records-API filter with one condition, as the `filter` query parameter. */
const where = (field: string, operator: string, value: unknown): string =>
  JSON.stringify({ and: [{ field, operator, value }] })

const DIALECTS = ['sqlite', 'postgres'] as const
type Dialect = (typeof DIALECTS)[number]
type ExecuteQuery = ServerFixtures['executeQuery']

/**
 * How a criterion boots an engine from this in-process file: SQLite spawns.
 * PostgreSQL is named explicitly, so `executeQuery` leaves a SQLite file an
 * earlier boot of the same test used.
 */
const onEngine = (dialect: Dialect, sqlitePath?: string) =>
  dialect === 'sqlite'
    ? {
        databaseEngine: 'sqlite' as const,
        mode: 'spawn' as const,
        ...(sqlitePath === undefined ? {} : { sqlitePath }),
      }
    : { databaseEngine: 'postgres' as const }

/**
 * A recipe desk: cooks record each recipe's preparation time, and a webhook
 * from the recipe-card scanner adds a recipe with the time printed on the card.
 */
const RECIPE_DESK = {
  name: 'recipe-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'recipes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'prep_time', type: 'duration' as const, displayFormat: 'h:mm' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
  ],
  automations: [
    {
      name: 'scan-recipe-card',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'addRecipe',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'recipes',
            data: {
              title: '{{trigger.data.body.title}}',
              prep_time: '{{trigger.data.body.printed_time}}',
            },
          },
        },
      ],
    },
  ],
}

/** The recipe desk's config file, for `sovrium seed`. */
const RECIPE_DESK_YAML = `name: recipe-desk
tables:
  - id: 1
    name: recipes
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: prep_time, type: duration, displayFormat: 'h:mm' }
`

/** How many recipes carry a title. */
const recipesTitled = async (executeQuery: ExecuteQuery, title: string): Promise<number> =>
  Number(
    (await executeQuery(`SELECT COUNT(*) AS n FROM recipes WHERE title = '${title}'`)).rows[0]?.n
  )

/** A recipe created through the records API from a number of seconds; its id. */
const recordedRecipe = async (
  request: APIRequestContext,
  title: string,
  seconds: number
): Promise<string> => {
  const created = await request.post('/api/tables/recipes/records', {
    data: { fields: { title, prep_time: seconds } },
  })
  expect(created.status(), await created.text()).toBe(201)
  return String(((await created.json()) as RecordBody).id)
}

/** A refusal naming the preparation time. */
const expectPrepTimeRefusal = async (response: APIResponse, dialect: Dialect) => {
  const text = await response.text()
  expect(response.status(), `${dialect}: ${text}`).toBe(400)
  expect(text, dialect).toContain('prep_time')
}

const expectWordRefused = async (
  request: APIRequestContext,
  executeQuery: ExecuteQuery,
  dialect: Dialect
) => {
  // WHEN: a cook types a word for the soup's preparation time
  const created = await request.post('/api/tables/recipes/records', {
    data: { fields: { title: 'Leek soup', prep_time: 'soon' } },
  })
  // THEN: the create is refused and no soup is stored
  await expectPrepTimeRefusal(created, dialect)
  expect(await recipesTitled(executeQuery, 'Leek soup'), dialect).toBe(0)

  // WHEN: a cook corrects a recorded bread to a word
  const bread = await recordedRecipe(request, 'Rye bread', 5400)
  const updated = await request.patch(`/api/tables/recipes/records/${bread}`, {
    data: { fields: { prep_time: 'about an hour' } },
  })
  // THEN: the update is refused and the bread keeps its seconds
  await expectPrepTimeRefusal(updated, dialect)
  const read = await request.get(`/api/tables/recipes/records/${bread}`)
  expect(((await read.json()) as RecordBody).fields['prep_time'], dialect).toBe(5400)
}

const expectClockTextStoredAsSeconds = async (request: APIRequestContext, dialect: Dialect) => {
  // WHEN: a cook writes an hour and a half as clock text
  const created = await request.post('/api/tables/recipes/records', {
    data: { fields: { title: 'Focaccia', prep_time: '1:30' } },
  })
  // THEN: it is created and answered as 5400 seconds
  expect(created.status(), `${dialect}: ${await created.text()}`).toBe(201)
  const focaccia = (await created.json()) as RecordBody
  expect(focaccia.fields['prep_time'], dialect).toBe(5400)

  // WHEN: the time is corrected with hours, minutes and seconds
  const updated = await request.patch(`/api/tables/recipes/records/${focaccia.id}`, {
    data: { fields: { prep_time: '0:45:30' } },
  })
  // THEN: it answers 2730 seconds
  expect(updated.status(), `${dialect}: ${await updated.text()}`).toBe(200)
  expect(((await updated.json()) as RecordBody).fields['prep_time'], dialect).toBe(2730)

  // WHEN: a batch, an upsert and an import write clock text
  const batch = await request.post('/api/tables/recipes/records/batch', {
    data: { records: [{ fields: { title: 'Brioche', prep_time: '3:00' } }] },
  })
  expect(batch.status(), `${dialect}: ${await batch.text()}`).toBe(201)
  const upsert = await request.post('/api/tables/recipes/records/upsert', {
    data: {
      records: [{ fields: { title: 'Brioche', prep_time: '2:15:00' } }],
      matchFields: ['title'],
    },
  })
  expect(upsert.status(), `${dialect}: ${await upsert.text()}`).toBe(200)
  const imported = await request.post('/api/tables/recipes/records/import', {
    data: { records: [{ fields: { title: 'Gazpacho', prep_time: '0:20' } }] },
  })
  expect(imported.status(), `${dialect}: ${await imported.text()}`).toBe(200)

  // THEN: every recipe reads back the seconds its last write named
  const list = await request.get('/api/tables/recipes/records', { params: { limit: '100' } })
  const prep = await byTitle(list, 'prep_time')
  expect(
    { Focaccia: prep['Focaccia'], Brioche: prep['Brioche'], Gazpacho: prep['Gazpacho'] },
    dialect
  ).toEqual({ Focaccia: 2730, Brioche: 8100, Gazpacho: 1200 })
}

const expectFractionRefused = async (
  request: APIRequestContext,
  executeQuery: ExecuteQuery,
  dialect: Dialect
) => {
  // WHEN: a script sends ninety and a half seconds for a vinaigrette
  const created = await request.post('/api/tables/recipes/records', {
    data: { fields: { title: 'Vinaigrette', prep_time: 90.5 } },
  })
  // THEN: it is refused and nothing is stored, neither the fraction nor a rounding of it
  await expectPrepTimeRefusal(created, dialect)
  expect(await recipesTitled(executeQuery, 'Vinaigrette'), dialect).toBe(0)
}

const expectAutomationReadsClockText = async (
  request: APIRequestContext,
  executeQuery: ExecuteQuery,
  dialect: Dialect
) => {
  // WHEN: the scanner reads a card printed « 0:50 »
  const crumble = await request.post('/api/automations/scan-recipe-card/webhook', {
    data: { title: 'Apple crumble', printed_time: '0:50' },
  })
  expect(crumble.status(), `${dialect}: ${await crumble.text()}`).toBe(200)

  // THEN: the crumble is stored at 3000 seconds
  const list = await request.get('/api/tables/recipes/records', { params: { limit: '100' } })
  expect((await byTitle(list, 'prep_time'))['Apple crumble'], dialect).toBe(3000)

  // WHEN: the scanner misreads a card as a word
  await request.post('/api/automations/scan-recipe-card/webhook', {
    data: { title: 'Lemon tart', printed_time: 'soon' },
  })

  // THEN: the run fails naming the field, and no tart is created
  await expect
    .poll(async () => (await getLatestRunByName(executeQuery, 'scan-recipe-card', dialect)).status)
    .toBe('failed')
  const run = await getLatestRunByName(executeQuery, 'scan-recipe-card', dialect)
  expect(String(run.error), dialect).toContain('prep_time')
  expect(await recipesTitled(executeQuery, 'Lemon tart'), dialect).toBe(0)
}

/** A recipe desk on disk with one seed file, ready for `sovrium seed`. */
const seededDesk = async (seedFile: string) => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-duration-seed-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, RECIPE_DESK_YAML, 'utf-8')
  await mkdir(join(dir, 'seed'), { recursive: true })
  await writeFile(join(dir, 'seed', 'recipes.yaml'), seedFile, 'utf-8')
  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const dbPath = join(dataDir, 'database.db')
  const run = await captureCliCommand('seed', [configPath], {
    env: {
      DATABASE_URL: `file:${dbPath}`,
      SOVRIUM_DATA_DIR: dataDir,
      AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
    },
  })
  return { run, db: new SqliteTestManager(dbPath) }
}

const expectSeedReadsClockText = async () => {
  // GIVEN / WHEN: a seed writing one recipe as clock text and one as seconds
  const accepted = await seededDesk(`records:
  - { key: bread, fields: { title: Country bread, prep_time: '1:30' } }
  - { key: pancakes, fields: { title: Pancakes, prep_time: 900 } }
`)
  // THEN: the run succeeds and the bread is stored as 5400 seconds, a number
  expect(accepted.run.exitCode, accepted.run.stderr).toBe(0)
  const bread = await accepted.db.executeQuery(
    "SELECT prep_time, typeof(prep_time) AS kind FROM recipes WHERE title = 'Country bread'"
  )
  expect(bread.rows[0]).toEqual({ prep_time: 5400, kind: 'integer' })

  // WHEN: a seed writes a word for a recipe's time
  const refused = await seededDesk(`records:
  - { key: pancakes, fields: { title: Pancakes, prep_time: 900 } }
  - { key: stew, fields: { title: Beef stew, prep_time: soon } }
`)
  // THEN: the run is refused, naming the file, the row, the field and the value
  expect(refused.run.exitCode).toBe(1)
  for (const named of ['recipes.yaml', 'stew', 'prep_time', 'soon']) {
    expect(refused.run.stderr).toContain(named)
  }
  // AND: nothing is written, not even the pancakes before it
  const stored = await refused.db
    .executeQuery('SELECT COUNT(*) AS n FROM recipes')
    .then((result) => Number(result.rows[0]?.n ?? 0))
    .catch((error: unknown) => {
      if (String(error).includes('no such table')) return 0
      throw error
    })
  expect(stored).toBe(0)
}

/**
 * On SQLite, rows an earlier version stored as text: clock text reads as its
 * seconds after a restart without its `updatedAt` moving, a word reads back as
 * stored and its record stays editable. `boot` restarts the same database file.
 */
const expectLegacyTextAfterRestart = async (
  request: APIRequestContext,
  executeQuery: ExecuteQuery,
  boot: () => Promise<void>
) => {
  // GIVEN: two recipes an earlier version stored as typed
  await executeQuery([
    "INSERT INTO recipes (title, prep_time, updated_at) VALUES ('Old focaccia', '1:30', '2026-01-05 09:00:00')",
    "INSERT INTO recipes (title, prep_time, updated_at) VALUES ('Old stew', 'soon', '2026-01-05 09:00:00')",
  ])
  const before = await executeQuery("SELECT updated_at FROM recipes WHERE title = 'Old focaccia'")

  // WHEN: the app starts again on that database
  await boot()

  // THEN: the focaccia reads 5400 seconds and its updatedAt did not move
  const list = await request.get('/api/tables/recipes/records', { params: { limit: '100' } })
  expect(list.status(), await list.text()).toBe(200)
  const prep = await byTitle(list, 'prep_time')
  expect(prep['Old focaccia']).toBe(5400)
  const after = await executeQuery("SELECT updated_at FROM recipes WHERE title = 'Old focaccia'")
  expect(after.rows[0].updated_at).toBe(before.rows[0].updated_at)

  // AND: the stew reads back as stored, and is still editable through its title
  expect(prep['Old stew']).toBe('soon')
  const stew = await executeQuery("SELECT id FROM recipes WHERE title = 'Old stew'")
  const renamed = await request.patch(`/api/tables/recipes/records/${stew.rows[0].id}`, {
    data: { fields: { title: 'Old beef stew' } },
  })
  expect(renamed.status(), await renamed.text()).toBe(200)
}

test.describe('US-TABLES-FIELD-TYPES-DATETIME-DURATION: Duration Field', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-001: should create an INTEGER column holding a number of seconds when table configuration has duration field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a tasks table with an optional duration field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'duration', type: 'duration' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: reading the column the engine created
      const columnInfo = await executeQuery(
        "SELECT data_type, is_nullable FROM information_schema.columns WHERE table_name='tasks' AND column_name='duration'"
      )

      // THEN: it is a nullable integer column, as on SQLite — not an INTERVAL
      expect(columnInfo.data_type).toBe('integer')
      expect(columnInfo.is_nullable).toBe('YES')

      // WHEN: two and a half hours are stored as seconds
      const stored = await executeQuery(
        'INSERT INTO tasks (duration) VALUES (9000) RETURNING duration'
      )

      // THEN: the column hands back the same number
      expect(Number(stored.duration)).toBe(9000)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-002: should read durations of a day, hours and minutes back as their exact number of seconds',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: three recipes whose preparation lasts a day, three hours and
      // three quarters of an hour
      await startServerWithSchema(PLAIN_RECIPES)
      await createAuthenticatedUser()
      await executeQuery([
        "INSERT INTO recipes (title, prep_time) VALUES ('Sourdough', '86400'), ('Cassoulet', '10800'), ('Quiche', '2700')",
      ])

      // WHEN: a cook lists the recipes
      const response = await request.get('/api/tables/recipes/records')

      // THEN: each preparation time is its number of seconds, not interval text
      expect(response.status()).toBe(200)
      expect(await byTitle(response, 'prep_time')).toEqual({
        Sourdough: 86_400,
        Cassoulet: 10_800,
        Quiche: 2700,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-003: should reject NULL value when duration field is required',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'meetings',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'length', type: 'duration', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='meetings' AND column_name='length'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')

      // THEN: assertion
      await expect(executeQuery('INSERT INTO meetings (length) VALUES (NULL)')).rejects.toThrow(
        /violates not-null constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-004: should apply the default number of seconds when a row is inserted without a value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: sessions that time out after 30 minutes unless told otherwise
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 4,
            name: 'sessions',
            fields: [
              { id: 1, name: 'label', type: 'single-line-text' },
              { id: 2, name: 'timeout', type: 'duration', default: 1800 },
            ],
            permissions: { read: 'authenticated', create: 'authenticated' },
          },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: a row is inserted without a timeout
      const inserted = await executeQuery(
        "INSERT INTO sessions (label) VALUES ('kiosk') RETURNING timeout"
      )

      // THEN: the column holds 1800 seconds
      expect(Number(inserted.timeout)).toBe(1800)

      // WHEN: a session is created through the records API without a timeout
      const created = await request.post('/api/tables/sessions/records', {
        data: { fields: { label: 'front desk' } },
      })

      // THEN: the created record reads the default as 1800 seconds
      expect(created.status()).toBe(201)
      expect(((await created.json()) as RecordBody).fields['timeout']).toBe(1800)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-005: should index a duration field a view sorts on, for fast queries',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: videos read by a "Longest videos" view listing them by length, longest first
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'videos',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'length',
                type: 'duration',
                required: true,
              },
            ],
            views: [
              {
                id: 'longest',
                name: 'Longest videos',
                sorts: [{ field: 'length', direction: 'desc' }],
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const indexExists = await executeQuery(
        "SELECT indexname FROM pg_indexes WHERE indexname = 'sovrium_videos_length'"
      )
      // THEN: assertion
      expect(indexExists.indexname).toBe('sovrium_videos_length')
    }
  )

  // NOTE: Display formatting tests (h:mm, h:mm:ss, decimal formats) are
  // API-TABLES-RECORDS-FORMAT-016..018.

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-006: should create a record from a number of seconds and read it back as that number',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: the recipe book and a signed-in cook
      await startServerWithSchema(PLAIN_RECIPES)
      await createAuthenticatedUser()

      // WHEN: the cook adds a bread that takes an hour and a half to prepare
      const created = await request.post('/api/tables/recipes/records', {
        data: { fields: { title: 'Country bread', prep_time: 5400 } },
      })

      // THEN: the record is created and answers the seconds it was given
      expect(created.status(), await created.text()).toBe(201)
      const record = (await created.json()) as RecordBody
      expect(record.fields['prep_time']).toBe(5400)

      // AND: reading the record back answers the same number
      const read = await request.get(`/api/tables/recipes/records/${record.id}`)
      expect(read.status()).toBe(200)
      expect(((await read.json()) as RecordBody).fields['prep_time']).toBe(5400)

      // AND: the database holds 5400 seconds
      const stored = await executeQuery(
        "SELECT prep_time FROM recipes WHERE title = 'Country bread'"
      )
      expect(Number(stored.prep_time)).toBe(5400)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-007: should update a duration from a number of seconds and read the new number back',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: a bread recorded at an hour and a half
      await startServerWithSchema(PLAIN_RECIPES)
      await createAuthenticatedUser()
      const seeded = await executeQuery(
        "INSERT INTO recipes (title, prep_time) VALUES ('Country bread', '5400') RETURNING id"
      )

      // WHEN: the cook corrects it to two hours
      const updated = await request.patch(`/api/tables/recipes/records/${seeded.id}`, {
        data: { fields: { prep_time: 7200 } },
      })

      // THEN: the update succeeds and answers the new number of seconds
      expect(updated.status(), await updated.text()).toBe(200)
      expect(((await updated.json()) as RecordBody).fields['prep_time']).toBe(7200)

      // AND: a fresh read agrees
      const read = await request.get(`/api/tables/recipes/records/${seeded.id}`)
      expect(((await read.json()) as RecordBody).fields['prep_time']).toBe(7200)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-008: should write seconds through batch create, upsert and import',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: the recipe book and a signed-in cook
      await startServerWithSchema(PLAIN_RECIPES)
      await createAuthenticatedUser()

      // WHEN: the cook adds two recipes in one batch
      const batch = await request.post('/api/tables/recipes/records/batch', {
        data: {
          records: [
            { fields: { title: 'Pancakes', prep_time: 900 } },
            { fields: { title: 'Brioche', prep_time: 10_800 } },
          ],
        },
      })

      // THEN: the batch is created
      expect(batch.status(), await batch.text()).toBe(201)

      // WHEN: an upsert matches the pancakes by title and shortens them to ten minutes
      const upsert = await request.post('/api/tables/recipes/records/upsert', {
        data: {
          records: [{ fields: { title: 'Pancakes', prep_time: 600 } }],
          matchFields: ['title'],
        },
      })

      // THEN: the upsert takes the update branch
      expect(upsert.status(), await upsert.text()).toBe(200)

      // WHEN: a recipe arrives through an import
      const imported = await request.post('/api/tables/recipes/records/import', {
        data: { records: [{ fields: { title: 'Gazpacho', prep_time: 1200 } }] },
      })

      // THEN: the import creates it
      expect(imported.status(), await imported.text()).toBe(200)

      // AND: every recipe reads back the seconds its last write carried
      const list = await request.get('/api/tables/recipes/records')
      expect(await byTitle(list, 'prep_time')).toEqual({
        Pancakes: 600,
        Brioche: 10_800,
        Gazpacho: 1200,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-009: should filter and sort records on a duration compared as seconds',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: four recipes taking 15 minutes, 45 minutes, 90 minutes and 3 hours
      await startServerWithSchema(PLAIN_RECIPES)
      await createAuthenticatedUser()
      await executeQuery([
        "INSERT INTO recipes (title, prep_time) VALUES ('Brioche', '10800'), ('Pancakes', '900'), ('Country bread', '5400'), ('Quiche', '2700')",
      ])

      // WHEN: the cook asks for recipes longer than an hour
      const longer = await request.get('/api/tables/recipes/records', {
        params: { filter: where('prep_time', 'greaterThan', 3600), sort: 'prep_time:asc' },
      })

      // THEN: the two long recipes come back, shortest first, in seconds
      expect(longer.status(), await longer.text()).toBe(200)
      expect(await titlesOf(longer)).toEqual(['Country bread', 'Brioche'])
      expect(await byTitle(longer, 'prep_time')).toEqual({ 'Country bread': 5400, Brioche: 10_800 })

      // WHEN: the cook asks for exactly an hour and a half
      const exact = await request.get('/api/tables/recipes/records', {
        params: { filter: where('prep_time', 'equals', 5400) },
      })

      // THEN: only the country bread matches
      expect(exact.status(), await exact.text()).toBe(200)
      expect(await titlesOf(exact)).toEqual(['Country bread'])

      // WHEN: the cook sorts every recipe by preparation time, longest first
      const sorted = await request.get('/api/tables/recipes/records', {
        params: { sort: 'prep_time:desc' },
      })

      // THEN: the order follows the seconds
      expect(await titlesOf(sorted)).toEqual(['Brioche', 'Country bread', 'Quiche', 'Pancakes'])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-010: should answer the sum, average, minimum and maximum of a duration in seconds',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: recipes taking 15 minutes, 45 minutes, 90 minutes and 3 hours
      await startServerWithSchema(PLAIN_RECIPES)
      await createAuthenticatedUser()
      await executeQuery([
        "INSERT INTO recipes (title, prep_time) VALUES ('Brioche', '10800'), ('Pancakes', '900'), ('Country bread', '5400'), ('Quiche', '2700')",
      ])

      // WHEN: a dashboard asks for the preparation-time figures
      const response = await request.get('/api/tables/recipes/aggregate', {
        params: { aggregate: 'prep_time:sum,prep_time:avg,prep_time:min,prep_time:max' },
      })

      // THEN: every figure is present and counted in seconds — none is
      // silently left out of the answer
      expect(response.status()).toBe(200)
      const { aggregations } = (await response.json()) as {
        aggregations: Readonly<Record<string, unknown>>
      }
      expect(Number(aggregations['sum'])).toBe(19_800)
      expect(Number(aggregations['avg'])).toBe(4950)
      expect(Number(aggregations['min'])).toBe(900)
      expect(Number(aggregations['max'])).toBe(10_800)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-011: should boot a rollup and formulas over a duration and compute them in seconds',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: a recipe book whose recipes sum their steps' lengths and compute
      // their preparation in minutes and against an hour — this config must boot
      await startServerWithSchema(RECIPE_BOOK)
      await createAuthenticatedUser()

      // AND: a bread prepared in 90 minutes whose steps take 10 and 30 minutes
      // (a rollup puts the recipes behind a view, which hands back no id from
      // an INSERT, so the id is read afterwards)
      await executeQuery("INSERT INTO recipes (title, prep_time) VALUES ('Country bread', '5400')")
      const bread = await executeQuery("SELECT id FROM recipes WHERE title = 'Country bread'")
      await executeQuery([
        `INSERT INTO steps (label, length, recipe_id) VALUES ('Knead', '600', ${bread.id}), ('Bake', '1800', ${bread.id})`,
      ])

      // WHEN: the cook opens the bread
      const response = await request.get(`/api/tables/recipes/records/${bread.id}`)

      // THEN: the steps add up to 2400 seconds, the preparation is 90 minutes,
      // and it is a long recipe
      expect(response.status()).toBe(200)
      const { fields } = (await response.json()) as RecordBody
      expect(Number(fields['steps_time'])).toBe(2400)
      expect(Number(fields['prep_minutes'])).toBe(90)
      expect(fields['pace']).toBe('long')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-012: should store seconds written by an automation record step and filter an automation update on them',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: a recipe intake webhook that creates a recipe from the posted
      // seconds, and a webhook that tags every recipe longer than an hour
      await startServerWithSchema(RECIPE_INTAKE)
      await createAuthenticatedAdmin()

      // WHEN: two recipes arrive through the intake webhook
      for (const [title, seconds] of [
        ['Country bread', 5400],
        ['Pancakes', 900],
      ] as const) {
        const added = await request.post('/api/automations/add-recipe/webhook', {
          data: { title, prep_seconds: seconds },
        })
        expect(added.status()).toBe(200)
      }

      // AND: the tagging automation runs
      const tagged = await request.post('/api/automations/tag-long-recipes/webhook', { data: {} })
      expect(tagged.status()).toBe(200)

      // THEN: both recipes read back their seconds, and only the long one is tagged
      const list = await request.get('/api/tables/recipes/records')
      expect(await byTitle(list, 'prep_time')).toEqual({ 'Country bread': 5400, Pancakes: 900 })
      const pace = await byTitle(await request.get('/api/tables/recipes/records'), 'pace')
      expect(pace['Country bread']).toBe('long')
      expect(pace['Pancakes'] ?? null).toBeNull()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-013: should export a duration as its number of seconds in CSV and JSON',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: a bread prepared in an hour and a half
      await startServerWithSchema(PLAIN_RECIPES)
      await createAuthenticatedUser()
      await executeQuery([
        "INSERT INTO recipes (title, prep_time) VALUES ('Country bread', '5400')",
      ])

      // WHEN: the cook exports the recipes as JSON
      const json = await request.get('/api/tables/recipes/export?format=json')

      // THEN: the preparation time is 5400 seconds
      expect(json.status()).toBe(200)
      const rows = (await json.json()) as ReadonlyArray<Readonly<Record<string, unknown>>>
      expect(rows.map((row) => row['prep_time'])).toEqual([5400])

      // WHEN: the cook exports the recipes as CSV
      const csv = await request.get('/api/tables/recipes/export')

      // THEN: the prep_time cell holds 5400, never interval text
      expect(csv.status()).toBe(200)
      const [header, firstRow] = (await csv.text()).trim().split('\n')
      const column = (header ?? '').split(',').indexOf('prep_time')
      expect(column).toBeGreaterThanOrEqual(0)
      expect((firstRow ?? '').split(',')[column]).toBe('5400')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-014: should convert a duration column an earlier version stored as an interval to seconds at boot, keeping every value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: a recipe book whose preparation-time column is an INTERVAL, as
      // an earlier version created it, holding an hour and a half
      await startServerWithSchema(PLAIN_RECIPES)
      await createAuthenticatedUser()
      await executeQuery([
        'ALTER TABLE recipes ALTER COLUMN prep_time TYPE interval USING (prep_time::text)::interval',
        "INSERT INTO recipes (title, prep_time) VALUES ('Country bread', INTERVAL '1 hour 30 minutes')",
      ])

      // WHEN: the same config boots again on that database — the upgrade
      await startServerWithSchema(PLAIN_RECIPES)
      await createAuthenticatedUser()

      // THEN: the column is an integer column again
      const columnInfo = await executeQuery(
        "SELECT data_type FROM information_schema.columns WHERE table_name='recipes' AND column_name='prep_time'"
      )
      expect(columnInfo.data_type).toBe('integer')

      // AND: the bread kept its hour and a half, read as 5400 seconds
      const list = await request.get('/api/tables/recipes/records')
      expect(await byTitle(list, 'prep_time')).toEqual({ 'Country bread': 5400 })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-015: should write, read, filter and aggregate a duration in seconds on SQLite',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: the recipe book booted on SQLite
      await startServerWithSchema(RECIPE_BOOK, { databaseEngine: 'sqlite', mode: 'spawn' })
      await createAuthenticatedUser()

      // WHEN: the cook adds a bread at an hour and a half and pancakes at 15 minutes
      const bread = await request.post('/api/tables/recipes/records', {
        data: { fields: { title: 'Country bread', prep_time: 5400 } },
      })
      const pancakes = await request.post('/api/tables/recipes/records', {
        data: { fields: { title: 'Pancakes', prep_time: 900 } },
      })

      // THEN: both are created and answer their seconds
      expect(bread.status()).toBe(201)
      expect(pancakes.status()).toBe(201)
      expect(((await bread.json()) as RecordBody).fields['prep_time']).toBe(5400)

      // AND: a filter on more than an hour finds only the bread
      const longer = await request.get('/api/tables/recipes/records', {
        params: { filter: where('prep_time', 'greaterThan', 3600) },
      })
      expect(await titlesOf(longer)).toEqual(['Country bread'])

      // AND: the aggregate sums the two in seconds
      const figures = await request.get('/api/tables/recipes/aggregate', {
        params: { aggregate: 'prep_time:sum' },
      })
      const { aggregations } = (await figures.json()) as {
        aggregations: Readonly<Record<string, unknown>>
      }
      expect(Number(aggregations['sum'])).toBe(6300)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-016: should refuse a word written to a duration with 400 naming the field, on create as on update, storing nothing, on SQLite and PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedAdmin }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: a recipe desk and a signed-in cook, on this engine
        await startServerWithSchema(RECIPE_DESK, onEngine(dialect))
        await createAuthenticatedAdmin()

        // WHEN: the value is written through this road
        // THEN: it is judged as the helper named below asserts
        await expectWordRefused(request, executeQuery, dialect)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-017: should store clock text written through a create, an update, a batch create, an upsert or an import as its number of seconds, on SQLite and PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: a recipe desk and a signed-in cook, on this engine
        await startServerWithSchema(RECIPE_DESK, onEngine(dialect))
        await createAuthenticatedAdmin()

        // WHEN: the value is written through this road
        // THEN: it is judged as the helper named below asserts
        await expectClockTextStoredAsSeconds(request, dialect)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-018: should refuse a fraction of a second written to a duration with 400 naming the field, storing nothing, on SQLite and PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedAdmin }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: a recipe desk and a signed-in cook, on this engine
        await startServerWithSchema(RECIPE_DESK, onEngine(dialect))
        await createAuthenticatedAdmin()

        // WHEN: the value is written through this road
        // THEN: it is judged as the helper named below asserts
        await expectFractionRefused(request, executeQuery, dialect)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-019: should store the seconds of clock text an automation step writes to a duration, and fail a run writing a word with the field named',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedAdmin }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: a recipe desk whose card scanner adds recipes, on this engine
        await startServerWithSchema(RECIPE_DESK, onEngine(dialect))
        await createAuthenticatedAdmin()

        // WHEN: the value is written through this road
        // THEN: it is judged as the helper named below asserts
        await expectAutomationReadsClockText(request, executeQuery, dialect)
      }
    }
  )

  test(
    "APP-TABLES-FIELD-TYPES-DURATION-020: should store a seed file's clock text for a duration as its seconds, and refuse a word before anything is written",
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: an app and its seed files on disk
      // WHEN: the operator seeds it
      // THEN: as expectSeedReadsClockText (SQLite)
      await expectSeedReadsClockText()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-021: should read a SQLite duration stored as clock text as its seconds after the next start, leaving its updatedAt, while a word reads back as stored and stays editable',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedAdmin }) => {
      // GIVEN: a recipe desk on a SQLite file that survives a restart
      const sqlitePath = join(await mkdtemp(join(tmpdir(), 'sovrium-duration-legacy-')), 'app.db')
      const boot = async () => {
        await startServerWithSchema(RECIPE_DESK, onEngine('sqlite', sqlitePath))
        await createAuthenticatedAdmin()
      }
      await boot()

      // WHEN: the value is written through this road
      // THEN: it is judged as expectLegacyTextAfterRestart asserts
      await expectLegacyTextAfterRestart(request, executeQuery, boot)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-DURATION-REGRESSION: user can complete full duration-field workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
    }) => {
      // Setup: Start server with duration fields demonstrating all configurations
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'data',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'duration', type: 'duration' },
              { id: 3, name: 'length', type: 'duration', required: true },
              { id: 4, name: 'timeout', type: 'duration', default: 1800 },
              { id: 5, name: 'video_length', type: 'duration' },
            ],
            views: [
              {
                id: 'by_video_length',
                name: 'By video length',
                sorts: [{ field: 'video_length', direction: 'desc' }],
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-001: Creates an INTEGER column holding seconds', async () => {
        // WHEN: reading the column the engine created
        const columnInfo = await executeQuery(
          "SELECT data_type, is_nullable FROM information_schema.columns WHERE table_name='data' AND column_name='duration'"
        )
        // THEN: it is a nullable integer column, not an INTERVAL
        expect(columnInfo.data_type).toBe('integer')
        expect(columnInfo.is_nullable).toBe('YES')
        // AND: two and a half hours are stored and handed back as seconds
        const stored = await executeQuery(
          'INSERT INTO data (length, duration) VALUES (60, 9000) RETURNING duration'
        )
        expect(Number(stored.duration)).toBe(9000)
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-003: Rejects NULL when required', async () => {
        // WHEN: querying NOT NULL constraint
        const notNullCheck = await executeQuery(
          "SELECT is_nullable FROM information_schema.columns WHERE table_name='data' AND column_name='length'"
        )
        // THEN: column has NOT NULL constraint
        expect(notNullCheck.is_nullable).toBe('NO')

        // WHEN: attempting to insert NULL for required duration
        // THEN: NOT NULL constraint rejects insertion
        await expect(executeQuery('INSERT INTO data (length) VALUES (NULL)')).rejects.toThrow(
          /violates not-null constraint/
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-005: The duration a view sorts on is indexed', async () => {
        // WHEN: checking for the btree index on the duration the view sorts on
        const indexExists = await executeQuery(
          "SELECT indexname FROM pg_indexes WHERE indexname = 'sovrium_data_video_length'"
        )
        // THEN: btree index exists
        expect(indexExists.indexname).toBe('sovrium_data_video_length')
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-004: Applies the default number of seconds', async () => {
        // GIVEN: the recipe book, whose resting time defaults to ten minutes (a reboot)
        await startServerWithSchema(PLAIN_RECIPES, { freshDatabase: true })
        await createAuthenticatedUser()
        // WHEN: a row is inserted without a resting time
        const inserted = await executeQuery(
          "INSERT INTO recipes (title) VALUES ('Kiosk toast') RETURNING rest_time"
        )
        // THEN: the column holds 600 seconds
        expect(Number(inserted.rest_time)).toBe(600)
        // AND: a record created through the API without one reads 600 seconds
        const created = await request.post('/api/tables/recipes/records', {
          data: { fields: { title: 'Front desk toast' } },
        })
        expect(created.status()).toBe(201)
        expect(((await created.json()) as RecordBody).fields['rest_time']).toBe(600)
        await executeQuery('DELETE FROM recipes')
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-006: Creates a record from seconds and reads it back', async () => {
        // WHEN: the cook adds a bread that takes an hour and a half
        const created = await request.post('/api/tables/recipes/records', {
          data: { fields: { title: 'Country bread', prep_time: 5400 } },
        })
        // THEN: it is created, read back and stored as 5400 seconds
        expect(created.status(), await created.text()).toBe(201)
        const record = (await created.json()) as RecordBody
        expect(record.fields['prep_time']).toBe(5400)
        const read = await request.get(`/api/tables/recipes/records/${record.id}`)
        expect(((await read.json()) as RecordBody).fields['prep_time']).toBe(5400)
        const stored = await executeQuery(
          "SELECT prep_time FROM recipes WHERE title = 'Country bread'"
        )
        expect(Number(stored.prep_time)).toBe(5400)
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-007: Updates a duration from seconds', async () => {
        // GIVEN: the bread recorded at an hour and a half
        const bread = await executeQuery("SELECT id FROM recipes WHERE title = 'Country bread'")
        // WHEN: the cook corrects it to two hours
        const updated = await request.patch(`/api/tables/recipes/records/${bread.id}`, {
          data: { fields: { prep_time: 7200 } },
        })
        // THEN: the update and a fresh read answer 7200 seconds
        expect(updated.status(), await updated.text()).toBe(200)
        expect(((await updated.json()) as RecordBody).fields['prep_time']).toBe(7200)
        const read = await request.get(`/api/tables/recipes/records/${bread.id}`)
        expect(((await read.json()) as RecordBody).fields['prep_time']).toBe(7200)
        await executeQuery('DELETE FROM recipes')
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-008: Writes seconds through batch create, upsert and import', async () => {
        // WHEN: two recipes arrive in a batch, one is upserted by title, one is imported
        const batch = await request.post('/api/tables/recipes/records/batch', {
          data: {
            records: [
              { fields: { title: 'Pancakes', prep_time: 900 } },
              { fields: { title: 'Brioche', prep_time: 10_800 } },
            ],
          },
        })
        expect(batch.status(), await batch.text()).toBe(201)
        const upsert = await request.post('/api/tables/recipes/records/upsert', {
          data: {
            records: [{ fields: { title: 'Pancakes', prep_time: 600 } }],
            matchFields: ['title'],
          },
        })
        expect(upsert.status(), await upsert.text()).toBe(200)
        const imported = await request.post('/api/tables/recipes/records/import', {
          data: { records: [{ fields: { title: 'Gazpacho', prep_time: 1200 } }] },
        })
        expect(imported.status(), await imported.text()).toBe(200)
        // THEN: every recipe reads back the seconds its last write carried
        const list = await request.get('/api/tables/recipes/records')
        expect(await byTitle(list, 'prep_time')).toEqual({
          Pancakes: 600,
          Brioche: 10_800,
          Gazpacho: 1200,
        })
        await executeQuery('DELETE FROM recipes')
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-002: Reads a day, hours and minutes back as seconds', async () => {
        // GIVEN: recipes lasting a day, three hours and three quarters of an hour
        await executeQuery([
          "INSERT INTO recipes (title, prep_time) VALUES ('Sourdough', '86400'), ('Cassoulet', '10800'), ('Quiche', '2700')",
        ])
        // WHEN: a cook lists them
        const response = await request.get('/api/tables/recipes/records')
        // THEN: each preparation time is its number of seconds
        expect(response.status()).toBe(200)
        expect(await byTitle(response, 'prep_time')).toEqual({
          Sourdough: 86_400,
          Cassoulet: 10_800,
          Quiche: 2700,
        })
        await executeQuery('DELETE FROM recipes')
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-009: Filters and sorts on seconds', async () => {
        // GIVEN: recipes taking 15 minutes, 45 minutes, 90 minutes and 3 hours
        await executeQuery([
          "INSERT INTO recipes (title, prep_time) VALUES ('Brioche', '10800'), ('Pancakes', '900'), ('Country bread', '5400'), ('Quiche', '2700')",
        ])
        // WHEN/THEN: longer than an hour, shortest first
        const longer = await request.get('/api/tables/recipes/records', {
          params: { filter: where('prep_time', 'greaterThan', 3600), sort: 'prep_time:asc' },
        })
        expect(longer.status(), await longer.text()).toBe(200)
        expect(await titlesOf(longer)).toEqual(['Country bread', 'Brioche'])
        // WHEN/THEN: exactly an hour and a half
        const exact = await request.get('/api/tables/recipes/records', {
          params: { filter: where('prep_time', 'equals', 5400) },
        })
        expect(await titlesOf(exact)).toEqual(['Country bread'])
        // WHEN/THEN: every recipe, longest first
        const sorted = await request.get('/api/tables/recipes/records', {
          params: { sort: 'prep_time:desc' },
        })
        expect(await titlesOf(sorted)).toEqual(['Brioche', 'Country bread', 'Quiche', 'Pancakes'])
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-010: Aggregates in seconds', async () => {
        // WHEN: a dashboard asks for the preparation-time figures of the same four recipes
        const response = await request.get('/api/tables/recipes/aggregate', {
          params: { aggregate: 'prep_time:sum,prep_time:avg,prep_time:min,prep_time:max' },
        })
        // THEN: every figure is present and counted in seconds
        expect(response.status()).toBe(200)
        const { aggregations } = (await response.json()) as {
          aggregations: Readonly<Record<string, unknown>>
        }
        expect(Number(aggregations['sum'])).toBe(19_800)
        expect(Number(aggregations['avg'])).toBe(4950)
        expect(Number(aggregations['min'])).toBe(900)
        expect(Number(aggregations['max'])).toBe(10_800)
        await executeQuery('DELETE FROM recipes')
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-013: Exports seconds in CSV and JSON', async () => {
        // GIVEN: a bread prepared in an hour and a half
        await executeQuery([
          "INSERT INTO recipes (title, prep_time) VALUES ('Country bread', '5400')",
        ])
        // WHEN/THEN: the JSON export holds 5400
        const json = await request.get('/api/tables/recipes/export?format=json')
        expect(json.status()).toBe(200)
        const rows = (await json.json()) as ReadonlyArray<Readonly<Record<string, unknown>>>
        expect(rows.map((row) => row['prep_time'])).toEqual([5400])
        // WHEN/THEN: the CSV export holds 5400
        const csv = await request.get('/api/tables/recipes/export')
        const [header, firstRow] = (await csv.text()).trim().split('\n')
        const column = (header ?? '').split(',').indexOf('prep_time')
        expect((firstRow ?? '').split(',')[column]).toBe('5400')
        await executeQuery('DELETE FROM recipes')
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-014: Converts a legacy interval column at boot', async () => {
        // GIVEN: the preparation-time column turned back into an INTERVAL, holding 90 minutes
        await executeQuery([
          'ALTER TABLE recipes ALTER COLUMN prep_time TYPE interval USING (prep_time::text)::interval',
          "INSERT INTO recipes (title, prep_time) VALUES ('Country bread', INTERVAL '1 hour 30 minutes')",
        ])
        // WHEN: the same config boots again on that database (a restart IS the subject)
        await startServerWithSchema(PLAIN_RECIPES)
        await createAuthenticatedUser()
        // THEN: the column is an integer column and the bread reads 5400 seconds
        const columnInfo = await executeQuery(
          "SELECT data_type FROM information_schema.columns WHERE table_name='recipes' AND column_name='prep_time'"
        )
        expect(columnInfo.data_type).toBe('integer')
        const list = await request.get('/api/tables/recipes/records')
        expect(await byTitle(list, 'prep_time')).toEqual({ 'Country bread': 5400 })
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-011: Boots a rollup and formulas over a duration', async () => {
        // GIVEN: the recipe book with its rollup and formulas (a reboot: another config)
        await startServerWithSchema(RECIPE_BOOK, { freshDatabase: true })
        await createAuthenticatedUser()
        // AND: a bread prepared in 90 minutes whose steps take 10 and 30 minutes
        await executeQuery(
          "INSERT INTO recipes (title, prep_time) VALUES ('Country bread', '5400')"
        )
        const bread = await executeQuery("SELECT id FROM recipes WHERE title = 'Country bread'")
        await executeQuery([
          `INSERT INTO steps (label, length, recipe_id) VALUES ('Knead', '600', ${bread.id}), ('Bake', '1800', ${bread.id})`,
        ])
        // WHEN: the cook opens the bread
        const response = await request.get(`/api/tables/recipes/records/${bread.id}`)
        // THEN: the steps sum to 2400 seconds, it is 90 minutes and a long recipe
        expect(response.status()).toBe(200)
        const { fields } = (await response.json()) as RecordBody
        expect(Number(fields['steps_time'])).toBe(2400)
        expect(Number(fields['prep_minutes'])).toBe(90)
        expect(fields['pace']).toBe('long')
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-012: Stores and filters seconds in automation record steps', async () => {
        // GIVEN: an intake webhook and a tagging webhook (a reboot: another config)
        await startServerWithSchema(RECIPE_INTAKE, { freshDatabase: true })
        await createAuthenticatedAdmin()
        // WHEN: two recipes arrive and the tagging automation runs
        for (const [title, seconds] of [
          ['Country bread', 5400],
          ['Pancakes', 900],
        ] as const) {
          const added = await request.post('/api/automations/add-recipe/webhook', {
            data: { title, prep_seconds: seconds },
          })
          expect(added.status()).toBe(200)
        }
        const tagged = await request.post('/api/automations/tag-long-recipes/webhook', {
          data: {},
        })
        expect(tagged.status()).toBe(200)
        // THEN: both read back their seconds, and only the long one is tagged
        const list = await request.get('/api/tables/recipes/records')
        expect(await byTitle(list, 'prep_time')).toEqual({ 'Country bread': 5400, Pancakes: 900 })
        const pace = await byTitle(await request.get('/api/tables/recipes/records'), 'pace')
        expect(pace['Country bread']).toBe('long')
        expect(pace['Pancakes'] ?? null).toBeNull()
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-015: Writes, reads, filters and aggregates seconds on SQLite', async () => {
        // GIVEN: the recipe book booted on SQLite (a reboot: another engine)
        await startServerWithSchema(RECIPE_BOOK, { databaseEngine: 'sqlite', mode: 'spawn' })
        await createAuthenticatedUser()

        // WHEN: two recipes are created from seconds
        const bread = await request.post('/api/tables/recipes/records', {
          data: { fields: { title: 'Country bread', prep_time: 5400 } },
        })
        await request.post('/api/tables/recipes/records', {
          data: { fields: { title: 'Pancakes', prep_time: 900 } },
        })

        // THEN: they read, filter and sum in seconds
        expect(bread.status()).toBe(201)
        expect(((await bread.json()) as RecordBody).fields['prep_time']).toBe(5400)
        const longer = await request.get('/api/tables/recipes/records', {
          params: { filter: where('prep_time', 'greaterThan', 3600) },
        })
        expect(await titlesOf(longer)).toEqual(['Country bread'])
        const figures = await request.get('/api/tables/recipes/aggregate', {
          params: { aggregate: 'prep_time:sum' },
        })
        const { aggregations } = (await figures.json()) as {
          aggregations: Readonly<Record<string, unknown>>
        }
        expect(Number(aggregations['sum'])).toBe(6300)
      })

      // ── Story 2: what a duration accepts, on SQLite ──
      const deskPath = join(await mkdtemp(join(tmpdir(), 'sovrium-duration-desk-')), 'app.db')
      const bootDesk = async () => {
        await startServerWithSchema(RECIPE_DESK, onEngine('sqlite', deskPath))
        await createAuthenticatedAdmin()
      }

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-REGRESSION-2: a recipe desk boots on SQLite', async () => {
        // A database of its own: the SQLite file of the steps above holds another recipes table
        await startServerWithSchema(RECIPE_DESK, {
          ...onEngine('sqlite', deskPath),
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-016: a word is refused', async () => {
        await expectWordRefused(request, executeQuery, 'sqlite')
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-017: clock text is stored as seconds', async () => {
        await expectClockTextStoredAsSeconds(request, 'sqlite')
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-018: a fraction of a second is refused', async () => {
        await expectFractionRefused(request, executeQuery, 'sqlite')
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-019: an automation step reads clock text and refuses a word', async () => {
        await expectAutomationReadsClockText(request, executeQuery, 'sqlite')
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-021: text an earlier version stored reads after a restart', async () => {
        // The restart on the same file is the subject of this step
        await expectLegacyTextAfterRestart(request, executeQuery, bootDesk)
      })

      await test.step('APP-TABLES-FIELD-TYPES-DURATION-020: a seed reads clock text and refuses a word', async () => {
        await expectSeedReadsClockText()
      })
    }
  )
})
