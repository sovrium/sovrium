/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  CONFIG_PATH,
  INES,
  SAM,
  keyClientAs,
  recordBy,
  scaffoldNotes,
  scaffoldTemplate,
  sessionAs,
  startReceiver,
  usePostgresTemplate,
  useSeededTemplate,
} from './wrenfield'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the backend template: the API, clients and MCP (area INT)
 *
 * Source: docs/user-stories/template-apps/backend/stories.md (US-TEMPLATE-BACKEND-010)
 * Rows: docs/user-stories/template-apps/backend/stories.md, INT-01 to INT-13
 *
 * Each criterion asserts what the template does today, and the regression folds
 * it; the criteria of host rows stay `test.fixme`, out of the regression. The app boots with its
 * MCP server on, as the template's notes tell the host to.
 */

const mcpCall = (url: string, key?: string): Promise<Response> =>
  fetch(`${url}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(key === undefined ? {} : { 'x-api-key': key }),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-BACKEND-062 — INT-01 */
async function expectRestFromTheSchema(url: string): Promise<void> {
  const sam = await keyClientAs(url, SAM)
  try {
    // Create, read, update and delete over HTTP, as the tables declare
    const created = await sam.post('/api/tables/notes/records', {
      data: { fields: { title: 'Kissing gate hinge squeaks', tags: ['field'] } },
    })
    expect(created.status()).toBe(201)
    const { id } = (await created.json()) as { id: string | number }
    expect((await sam.get(`/api/tables/notes/records/${id}`)).status()).toBe(200)
    expect(
      (
        await sam.patch(`/api/tables/notes/records/${id}`, { data: { fields: { tags: ['todo'] } } })
      ).status()
    ).toBe(200)
    expect((await sam.delete(`/api/tables/notes/records/${id}`)).ok()).toBe(true)
    expect((await sam.get(`/api/tables/notes/records/${id}`)).status()).toBe(404)
  } finally {
    await sam.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-063 — INT-03 */
async function expectSelfDocumentingApi(page: Page, url: string): Promise<void> {
  // The document is the admin's: the engine serves it to an admin session
  const response = await (await sessionAs(url, INES)).get('/api/openapi.json')
  expect(response.status()).toBe(200)
  expect(JSON.stringify(await response.json())).toContain('/api/tables/notes/records')
  // The landing points the admin at the reference and the document
  const { cookies } = await (await sessionAs(url, INES)).storageState()
  await page.context().clearCookies()
  await page.context().addCookies(cookies)
  await page.goto(`${url}/`)
  await expect(page.getByRole('link', { name: 'API reference' })).toHaveAttribute(
    'href',
    '/api/scalar'
  )
  await expect(page.getByRole('link', { name: 'OpenAPI' })).toHaveAttribute(
    'href',
    '/api/openapi.json'
  )
}

/** APP-TEMPLATE-BACKEND-064 — INT-05 */
async function expectTypedClient(): Promise<void> {
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    const written = await captureCliCommand(
      'client',
      [scaffold.configPath, '--audience', 'member', '--output', join(scaffold.dir, 'client.ts')],
      { cwd: scaffold.dir, timeout: 60_000 }
    )
    expect(written.exitCode, written.stderr).toBe(0)
    const client = await readFile(join(scaffold.dir, 'client.ts'), 'utf8')
    expect(client).toContain('notes')
    expect(client).toContain('profiles')
  } finally {
    await scaffold.cleanup()
  }
}

/** APP-TEMPLATE-BACKEND-065 — INT-06 */
async function expectGeneratedTypes(): Promise<void> {
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    const written = await captureCliCommand('types', [], { cwd: scaffold.dir, timeout: 60_000 })
    expect(written.exitCode, written.stderr).toBe(0)
    expect(existsSync(join(scaffold.dir, 'sovrium.d.ts'))).toBe(true)
  } finally {
    await scaffold.cleanup()
  }
}

/** APP-TEMPLATE-BACKEND-066 — INT-08 */
async function expectMcpForAgents(url: string): Promise<void> {
  // Turned on, the MCP endpoint refuses a call with no key
  expect((await mcpCall(url)).status).toBe(401)
  // The notes declare nothing for AI: an assistant reaches them as the person
  // whose key it holds does, under the owner rule
  const notes = await readFile(join(CONFIG_PATH, '..', 'config', 'tables', 'notes.yaml'), 'utf8')
  expect(notes).toContain('name: notes')
  expect(notes).not.toContain('aiAccess')
}

/** APP-TEMPLATE-BACKEND-067 — INT-07 */
async function expectManagementApiExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toContain('/api/admin/')
}

/** APP-TEMPLATE-BACKEND-068 — INT-09 */
async function expectMigrationsExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toContain('sovrium migrate')
}

/**
 * What the warehouse was told of one note, in the order it came. A delivery is
 * `<path> <json body>`, and its note is the body's own `id`: the digits of a
 * short id also turn up inside the owner's account id, which every body carries.
 */
const changesOfNote = (deliveries: readonly string[], id: string): readonly string[] =>
  deliveries
    .map(
      (delivery) =>
        JSON.parse(delivery.slice(delivery.indexOf('{'))) as {
          readonly change: string
          readonly id: string | number
        }
    )
    .filter((body) => String(body.id) === id)
    .map(({ change }) => change)

/** APP-TEMPLATE-BACKEND-069 — INT-13 */
async function expectNotesCopiedToWarehouse(url: string): Promise<void> {
  const sam = await keyClientAs(url, SAM)
  try {
    // A note created, changed and deleted reaches the warehouse's ingest address each time
    const created = await sam.post('/api/tables/notes/records', {
      data: { fields: { title: 'Heron on the gravel bar' } },
    })
    const { id } = (await created.json()) as { id: string | number }
    await sam.patch(`/api/tables/notes/records/${id}`, {
      data: { fields: { body: 'Stood there an hour.' } },
    })
    await sam.delete(`/api/tables/notes/records/${id}`)
    await expect
      .poll(() => changesOfNote(warehouse.receiver?.received ?? [], String(id)), {
        timeout: 20_000,
      })
      .toEqual(['created', 'updated', 'deleted'])
  } finally {
    await sam.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-103 — INT-03 */
async function expectEveryTableDocumented(page: Page, url: string): Promise<void> {
  // A visitor reads, on the landing, a call to paste for each of the four tables
  await page.context().clearCookies()
  await page.goto(`${url}/`)
  const main = page.locator('main')
  for (const table of ['profiles', 'teams', 'notes', 'webhook_events']) {
    await expect(main, table).toContainText(`/api/tables/${table}/records`)
  }
  // and is never sent to a page closed to her: the reference links are drawn for an admin only
  await expect(page.getByRole('link', { name: 'API reference' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'OpenAPI' })).toHaveCount(0)
  // The admin, signed in, follows them to the generated reference of every table
  const { cookies } = await (await sessionAs(url, INES)).storageState()
  await page.context().addCookies(cookies)
  await page.goto(`${url}/`)
  await page.getByRole('link', { name: 'API reference' }).click()
  await expect(page).toHaveURL(/\/api\/scalar/u)
  const document = await (await sessionAs(url, INES)).get('/api/openapi.json')
  const paths = JSON.stringify(((await document.json()) as { paths: unknown }).paths)
  for (const table of ['profiles', 'teams', 'notes', 'webhook_events']) {
    expect(paths, table).toContain(`/api/tables/${table}/records`)
  }
}

/** APP-TEMPLATE-BACKEND-102 — INT-01 */
async function expectFunctionsViewsAndLinksOverHttp(url: string): Promise<void> {
  const ines = await sessionAs(url, INES)
  const river = await recordBy(ines, 'teams', ['name', 'River survey'])
  const admin = await keyClientAs(url, INES)
  try {
    // The admin calls the database function over HTTP, as her role allows
    const count = await admin.post('/api/database-functions/count_team_notes', {
      data: { team: Number(river.id) },
    })
    expect(count.status()).toBe(200)
    expect(Number(((await count.json()) as { result: unknown }).result)).toBe(3)
    // reads a declared view over HTTP, with each note's team nested in the same answer
    const viewed = await admin.get(
      '/api/tables/notes/records?view=todo_notes&expand=team&limit=100'
    )
    expect(viewed.status()).toBe(200)
    const { records } = (await viewed.json()) as {
      records: readonly {
        fields: Readonly<Record<string, unknown>>
        _expanded?: { team?: { fields?: Readonly<Record<string, unknown>> } | null }
      }[]
    }
    expect(records).toHaveLength(3)
    expect(
      records.find((r) => r.fields['title'] === 'Culvert under the north track is half blocked')
        ?._expanded?.team?.fields?.['name']
    ).toBe('River survey')
  } finally {
    await admin.dispose()
  }
}

const warehouse: { receiver?: Awaited<ReturnType<typeof startReceiver>> } = {}

test.beforeAll(async () => {
  warehouse.receiver = await startReceiver()
})

test.afterAll(async () => {
  await warehouse.receiver?.close()
})

test.describe('US-TEMPLATE-BACKEND-010: The API, clients and MCP', () => {
  const app = useSeededTemplate(() => ({
    MCP_ENABLED: 'true',
    NOTES_WAREHOUSE_URL: `${warehouse.receiver?.url ?? ''}/ingest/notes`,
    SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: '127.0.0.1',
  }))

  test(
    'APP-TEMPLATE-BACKEND-062: INT-01 · the notes answer a REST API made from their table: create, read, update and delete',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Sam with his key
      // WHEN: he creates, reads, updates and deletes a note
      // THEN: each call answers, and the deleted note is 404
      await expectRestFromTheSchema(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-063: INT-03 · the API documents every table to the admin, and the landing links its reference and its OpenAPI document',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the booted app
      // WHEN: Ines reads /api/openapi.json, and a visitor the landing
      // THEN: the notes paths are documented, and the landing links /api/scalar and the document
      await expectSelfDocumentingApi(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-064: INT-05 · sovrium client writes the typed TypeScript client of the template tables',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: the template scaffolded
      // WHEN: sovrium client --audience member is run
      // THEN: one TypeScript file naming the notes and the profiles
      await expectTypedClient()
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-065: INT-06 · sovrium types writes the types of the configuration into the scaffold',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: the template scaffolded
      // WHEN: sovrium types is run in it
      // THEN: sovrium.d.ts is written
      await expectGeneratedTypes()
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-066: INT-08 · turned on, the MCP server asks an AI client for a key, and the notes table declares no AI-only key, so an assistant reaches the notes as the key holder would',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the app started with MCP_ENABLED=true
      // WHEN: a client calls /mcp with no key, and the notes table file is read
      // THEN: 401, and the notes table carries no AI-only key
      await expectMcpForAgents(app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-BACKEND-067: INT-07 · the template tells, in its own notes, what the admin API reads and how to call it',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the admin API note
      // WHEN: the template part of its notes are read
      // THEN: it names /api/admin/
      await expectManagementApiExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-BACKEND-068: INT-09 · the template tells, in its own notes, how to plan and apply a schema change with sovrium migrate',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the migration note
      // WHEN: the template part of its notes are read
      // THEN: it names sovrium migrate
      await expectMigrationsExplained()
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-069: INT-13 · the template copies each note created, changed or deleted to the analytics warehouse ingest address NOTES_WAREHOUSE_URL names',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the copy-notes-to-warehouse automation on the notes, NOTES_WAREHOUSE_URL set
      // WHEN: Sam creates a note, changes it and deletes it
      // THEN: the warehouse receives a created, an updated and a deleted change for it, in that order
      await expectNotesCopiedToWarehouse(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-103: INT-03 · the landing gives a visitor a call to paste for each of the four tables and links the generated reference only for an admin, who opens it with every table in it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the landing, its reference links drawn for the admin role only
      // WHEN: a visitor reads it, then Ines reads it and follows API reference
      // THEN: the visitor sees the four calls and no link, Ines reaches the reference, and the document lists the four tables
      await expectEveryTableDocumented(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-INT-REGRESSION: the API, its clients and MCP as the template ships them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(240_000)

      await test.step('APP-TEMPLATE-BACKEND-062: REST from the schema', async () => {
        await expectRestFromTheSchema(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-063: a self-documenting API', async () => {
        await expectSelfDocumentingApi(page, app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-064: a typed client', async () => {
        await expectTypedClient()
      })

      await test.step('APP-TEMPLATE-BACKEND-065: generated types', async () => {
        await expectGeneratedTypes()
      })

      await test.step('APP-TEMPLATE-BACKEND-069: notes copied to the warehouse', async () => {
        await expectNotesCopiedToWarehouse(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-103: every table documented', async () => {
        await expectEveryTableDocumented(page, app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-066: MCP for agents', async () => {
        await expectMcpForAgents(app.url())
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-BACKEND-067, 068 (host rows)
    }
  )
})

test.describe('US-TEMPLATE-BACKEND-010: The API, clients and MCP, on PostgreSQL', () => {
  const app = usePostgresTemplate()

  test(
    'APP-TEMPLATE-BACKEND-102: INT-01 · run on PostgreSQL, the REST API calls the template database function, reads a declared view and nests each note team, all over HTTP under the caller role',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: app.postgres.yaml booted on a scratch database, Ines the admin with her key
      // WHEN: she calls count_team_notes for the River survey, and lists the todo_notes view with expand=team
      // THEN: 3, then the three todo notes of the season, the culvert note carrying River survey
      await expectFunctionsViewsAndLinksOverHttp(app.url())
    }
  )

  // REGRESSION-SPLIT: dialect — app.postgres.yaml runs only on PostgreSQL, booted on its own scratch database
  test(
    'APP-TEMPLATE-BACKEND-INT-PG-REGRESSION: the API over the PostgreSQL entry file',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      await test.step('APP-TEMPLATE-BACKEND-102: functions, views and links over HTTP', async () => {
        await expectFunctionsViewsAndLinksOverHttp(app.url())
      })
    }
  )
})
