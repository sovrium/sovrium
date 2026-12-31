/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E specs for every machine output carrying the full map of a translatable
 * field: the JSON and CSV exports, the GDPR export, webhooks, realtime events,
 * the MCP record tools and automation templates — and for a removed language
 * leaving every one of them.
 *
 * Source story: docs/user-stories/as-developer/internationalization/record-content.md
 *   → US-I18N-RECORD-CONTENT-006
 * Schema: src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts
 *         (`TranslatableOptionSchema`)
 *
 * Named after its story, as the story-to-spec mapping expects. The criteria share one
 * PostgreSQL catalogue whose `author` field makes its rows part of a GDPR export, whose
 * webhook fires on every create and update, whose products are MCP tools, and whose
 * automation writes a label for each new product. Removing a language restarts it on the
 * same database.
 */

test.use({ serverMode: 'inprocess' })

/** English and French, English the default. */
const EN_FR = [
  { code: 'en', locale: 'en-GB', label: 'English' },
  { code: 'fr', locale: 'fr-FR', label: 'Français' },
] as const

/** English, French and German: the catalogue's languages until German is removed. */
const EN_FR_DE = [...EN_FR, { code: 'de', locale: 'de-DE', label: 'Deutsch' }] as const

/**
 * Atelier Lin's catalogue for the machine outputs: a translatable name, the
 * author who wrote the row (so it is part of her GDPR export), a webhook on
 * every create and update, the products as MCP tools, and an automation that
 * writes a shelf label for each new product from its name.
 */
const exportApp = (
  webhookUrl: string,
  supported: ReadonlyArray<{ code: string; locale: string; label: string }> = EN_FR_DE
) => ({
  name: 'atelier-lin-outputs',
  auth: MCP_AUTH,
  languages: { default: 'en', supported: [...supported] },
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'name', type: 'single-line-text' as const, translatable: true },
        { id: 3, name: 'author', type: 'created-by' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
      webhooks: [
        {
          name: 'catalogue-sync',
          url: webhookUrl,
          events: ['create' as const, 'update' as const],
          enabled: true,
        },
      ],
    },
    {
      id: 2,
      name: 'labels',
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'text', type: 'long-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  automations: [
    {
      name: 'label-new-product',
      trigger: { type: 'record' as const, table: 'products', events: ['create' as const] },
      actions: [
        {
          name: 'writeLabel',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'labels',
            data: {
              sku: '{{trigger.data.record.sku}}',
              text: 'EN: {{trigger.data.record.name}} | FR: {{trigger.data.record.name.fr}}',
            },
          },
        },
      ],
    },
  ],
})

/** The catalogue's boot options: the MCP endpoint on. */
const MCP_ON = { env: { MCP_ENABLED: 'true' } } as const

type Boot = ServerFixtures['startServerWithSchema']
type Query = ServerFixtures['executeQuery']
type MockServer = ServerFixtures['mockServer']

/** The shirt the export steps read: three languages, written by the signed-in author. */
const SHIRT = { en: 'Linen shirt', fr: 'Chemise en lin', de: 'Leinenhemd' } as const

/** Boot the catalogue, sign the author in, and create the shirt through the API. */
async function bootWithShirt(
  startServerWithSchema: Boot,
  createAuthenticatedUser: ServerFixtures['createAuthenticatedUser'],
  request: APIRequestContext,
  mockServer: MockServer
): Promise<{ readonly userId: string; readonly recordId: string }> {
  await startServerWithSchema(exportApp(mockServer.getApiUrl('catalogue-sync')), MCP_ON)
  const { user } = await createAuthenticatedUser({
    email: 'camille@atelier-lin.example',
    password: 'Atelier-Lin-2026!',
    name: 'Camille Martin',
  })
  const created = await request.post('/api/tables/products/records', {
    data: { fields: { sku: 'LIN-001', name: SHIRT } },
  })
  expect(created.status(), await created.text()).toBe(201)
  return { userId: user.id, recordId: String(((await created.json()) as { id: unknown }).id) }
}

/** API-I18N-RECORD-CONTENT-014: the JSON export carries the map, the CSV one column per language. */
async function expectExportsCarryMaps(request: APIRequestContext): Promise<void> {
  // WHEN: the table is exported as JSON, even by a French reader
  const json = (await (
    await request.get('/api/tables/products/export?format=json', {
      headers: { 'Accept-Language': 'fr' },
    })
  ).json()) as ReadonlyArray<Record<string, unknown>>
  // THEN: the name is its whole map
  expect(json.find((row) => row.sku === 'LIN-001')?.name).toEqual(SHIRT)

  // WHEN: it is exported as CSV
  const csv = await (await request.get('/api/tables/products/export')).text()
  const [header = '', ...lines] = csv.trim().split(/\r?\n/)
  const columns = header.split(',').map((cell) => cell.replace(/^"|"$/g, ''))
  const shirt = (lines.find((line) => line.includes('LIN-001')) ?? '')
    .split(',')
    .map((cell) => cell.replace(/^"|"$/g, ''))

  // THEN: the name has one column per declared language, each holding its value
  expect(columns).toEqual(expect.arrayContaining(['name.en', 'name.fr', 'name.de']))
  expect(columns).not.toContain('name')
  expect(shirt[columns.indexOf('name.en')]).toBe('Linen shirt')
  expect(shirt[columns.indexOf('name.fr')]).toBe('Chemise en lin')
  expect(shirt[columns.indexOf('name.de')]).toBe('Leinenhemd')
}

/** API-I18N-RECORD-CONTENT-015: the GDPR export carries the map, and erasure deletes the row. */
async function expectGdprExportAndErasure(
  request: APIRequestContext,
  executeQuery: Query,
  userId: string,
  expectedName: Readonly<Record<string, string>> = SHIRT
): Promise<void> {
  // WHEN: the author asks for her data
  const exportResponse = await request.get('/api/account/export', {
    headers: { 'Accept-Language': 'de' },
  })
  expect(exportResponse.status()).toBe(200)
  const exported = (await exportResponse.json()) as {
    authoredRecords: ReadonlyArray<{ tableSlug: string; fields: Record<string, unknown> }>
  }

  // THEN: the shirt she wrote is there with its whole map, whatever language she reads in
  const shirt = exported.authoredRecords.find(
    (record) => record.tableSlug === 'products' && record.fields.sku === 'LIN-001'
  )
  expect(shirt?.fields.name).toEqual(expectedName)

  // WHEN: her account is erased
  const scheduled = await request.post('/api/account/delete', { data: { confirm: true } })
  expect(scheduled.status()).toBe(202)
  await executeQuery(
    `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
    [userId]
  )
  const purged = await request.post('/api/account/purge-due', {
    headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
  })
  expect(purged.status()).toBe(200)

  // THEN: the row is gone, every language with it
  const remaining = await executeQuery(`SELECT count(*) AS total FROM products`)
  expect(Number(remaining.rows[0]?.total)).toBe(0)
}

/** API-I18N-RECORD-CONTENT-016: a webhook carries the full map, whatever language wrote it. */
async function expectWebhookCarriesMap(
  request: APIRequestContext,
  mockServer: MockServer,
  recordId: string
): Promise<void> {
  // THEN (the create): the payload carries the shirt's three languages
  const created = await mockServer.waitForApiRequest((delivery) => {
    const body = delivery.body as { event?: string; data?: { record?: { sku?: string } } }
    return body.event === 'record.create' && body.data?.record?.sku === 'LIN-001'
  })
  expect((created.body as { data: { record: { name: unknown } } }).data.record.name).toEqual(SHIRT)

  // WHEN: the German name is rewritten as a plain string with ?lang=de
  const updated = await request.patch(`/api/tables/products/records/${recordId}?lang=de`, {
    data: { fields: { name: 'Leinenhemd, gewaschen' } },
  })
  expect(updated.status(), await updated.text()).toBe(200)

  // THEN (the update): the payload carries the whole map, not the German string alone
  const update = await mockServer.waitForApiRequest((delivery) => {
    const body = delivery.body as { event?: string; data?: { record?: { sku?: string } } }
    return body.event === 'record.update' && body.data?.record?.sku === 'LIN-001'
  })
  expect((update.body as { data: { record: { name: unknown } } }).data.record.name).toEqual({
    ...SHIRT,
    de: 'Leinenhemd, gewaschen',
  })
}

/** Open the products' WebSocket subscription from the page, buffering every frame on `window`. */
async function listenToProducts(page: Page): Promise<() => Promise<string>> {
  await page.goto('/')
  await page.evaluate(async () => {
    const sink = window as unknown as { productFrames: string }
    sink.productFrames = ''
    const socket = new WebSocket(
      `${location.origin.replace(/^http/, 'ws')}/api/tables/products/subscribe`
    )
    socket.addEventListener('message', (event) => {
      sink.productFrames += `${String(event.data)}\n`
    })
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve())
      socket.addEventListener('error', () => reject(new Error('WebSocket handshake failed')))
    })
  })
  const received = (): Promise<string> =>
    page.evaluate(() => (window as unknown as { productFrames: string }).productFrames)
  await expect.poll(received).toContain('"type":"subscribed"')
  return received
}

/** One change event of the products' subscription. */
type ChangeEvent = {
  readonly type: string
  readonly record?: { readonly fields?: Readonly<Record<string, unknown>> }
}

/** The change events of a buffered stream, one JSON frame per line. */
const changeEventsOf = (frames: string): readonly ChangeEvent[] =>
  frames
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as ChangeEvent)
    .filter((event) => event.type === 'change')

/** The trousers the realtime step creates: English and French. */
const TROUSERS = { en: 'Linen trousers', fr: 'Pantalon en lin' } as const

/** API-I18N-RECORD-CONTENT-023: a realtime change event carries the full map. */
async function expectRealtimeCarriesMap(page: Page, request: APIRequestContext): Promise<void> {
  // GIVEN: the author's browser subscribed to the products
  const received = await listenToProducts(page)

  // WHEN: she creates the trousers in English and French, reading in German
  const created = await request.post('/api/tables/products/records?lang=de', {
    data: { fields: { sku: 'LIN-002', name: TROUSERS } },
  })
  expect(created.status(), await created.text()).toBe(201)

  // THEN: the change event carries the trousers' whole map, not one language
  await expect
    .poll(
      async () =>
        changeEventsOf(await received()).find((event) => event.record?.fields?.sku === 'LIN-002')
          ?.record?.fields?.name
    )
    .toEqual(TROUSERS)
}

/** The JSON a tool answered with, joined from its text parts. */
const toolJson = (result: { content: ReadonlyArray<{ type: string; text?: string }> }): unknown =>
  JSON.parse(
    result.content
      .filter((part) => part.type === 'text')
      .map((part) => part.text ?? '')
      .join('')
  )

/** Every `name` value an MCP answer holds, by the SKU beside it, however the answer nests rows. */
const namesBySku = (
  value: unknown,
  found: Record<string, unknown> = {}
): Record<string, unknown> => {
  if (Array.isArray(value)) {
    for (const item of value) namesBySku(item, found)
  } else if (typeof value === 'object' && value !== null) {
    const row = value as Record<string, unknown>
    if (typeof row.sku === 'string' && 'name' in row) found[row.sku] = row.name
    for (const child of Object.values(row)) namesBySku(child, found)
  }
  return found
}

/** API-I18N-RECORD-CONTENT-024: the MCP list, read and write tools carry the full map. */
async function expectMcpToolsCarryMaps(
  {
    request,
    createApiKey,
    mcpClient,
  }: {
    readonly request: APIRequestContext
    readonly createApiKey: ServerFixtures['createApiKey']
    readonly mcpClient: ServerFixtures['mcpClient']
  },
  recordId: string,
  shirt: Readonly<Record<string, string>> = SHIRT
): Promise<void> {
  // GIVEN: an AI client connected with the author's API key
  const key = await createApiKey({ name: 'catalogue-assistant' })
  await mcpClient.connect('http', asApiKey(key.key))
  const { tools } = await mcpClient.listTools()
  const tool = (operation: string): string => {
    const name = tools.find((candidate) => candidate.name.endsWith(`_products_${operation}`))?.name
    expect(name, `no products ${operation} tool`).toBeDefined()
    return name!
  }

  // WHEN: it lists the products, then reads the shirt
  const listed = await mcpClient.callTool(tool('list'), { limit: 10 })
  const read = await mcpClient.callTool(tool('read'), { id: recordId })
  // THEN: both carry the shirt's whole map
  expect(listed.isError).not.toBe(true)
  expect(read.isError).not.toBe(true)
  expect(namesBySku(toolJson(listed))['LIN-001']).toEqual(shirt)
  expect(namesBySku(toolJson(read))['LIN-001']).toEqual(shirt)

  // WHEN: it creates a scarf with an English and a German name
  const created = await mcpClient.callTool(tool('create'), {
    sku: 'LIN-003',
    name: { en: 'Linen scarf', de: 'Leinenschal' },
  })
  expect(created.isError, JSON.stringify(created.content)).not.toBe(true)
  const scarfId = String(
    (
      (await (await request.get('/api/tables/products/records?lang=*')).json()) as {
        records: Array<{ id: unknown; fields: Record<string, unknown> }>
      }
    ).records.find((record) => record.fields.sku === 'LIN-003')?.id
  )

  // AND: it adds the French name with an object naming French alone
  const updated = await mcpClient.callTool(tool('update'), {
    id: scarfId,
    name: { fr: 'Écharpe en lin' },
  })
  expect(updated.isError, JSON.stringify(updated.content)).not.toBe(true)

  // THEN: the scarf holds the three languages, merged as the records API merges
  const scarf = await request.get(`/api/tables/products/records/${scarfId}?lang=*`)
  expect(((await scarf.json()) as { fields: Record<string, unknown> }).fields.name).toEqual({
    en: 'Linen scarf',
    de: 'Leinenschal',
    fr: 'Écharpe en lin',
  })
}

/** API-I18N-RECORD-CONTENT-025: an automation template prints the default language, `.fr` French. */
async function expectTemplatesPrintOneLanguage(executeQuery: Query): Promise<void> {
  // WHEN: the shirt's creation runs the label automation
  // THEN: the label prints its English name whole, and its French one through `.fr`
  await expect
    .poll(async () => {
      const result = await executeQuery(`SELECT text FROM labels WHERE sku = 'LIN-001'`)
      return result.rows[0]?.text
    })
    .toBe('EN: Linen shirt | FR: Chemise en lin')
}

/**
 * API-I18N-RECORD-CONTENT-026: once German is removed from `languages`, the
 * German value stays stored but leaves every machine output.
 */
async function expectRemovedLanguageLeavesOutputs(
  {
    startServerWithSchema,
    request,
    mockServer,
    executeQuery,
  }: {
    readonly startServerWithSchema: Boot
    readonly request: APIRequestContext
    readonly mockServer: MockServer
    readonly executeQuery: Query
  },
  recordId: string
): Promise<void> {
  // WHEN: German is removed and the catalogue restarts on the same database
  await startServerWithSchema(exportApp(mockServer.getApiUrl('catalogue-sync'), EN_FR), MCP_ON)

  // THEN (control): the German value is still stored
  const stored = await executeQuery(`SELECT name->>'de' AS de FROM products WHERE sku = 'LIN-001'`)
  expect(stored.rows[0]?.de).toEqual(expect.any(String))

  // AND: the JSON export carries English and French only
  const json = (await (
    await request.get('/api/tables/products/export?format=json')
  ).json()) as ReadonlyArray<Record<string, unknown>>
  expect(Object.keys(json.find((row) => row.sku === 'LIN-001')?.name ?? {}).sort()).toEqual([
    'en',
    'fr',
  ])

  // AND: the CSV export has no German column
  const csv = await (await request.get('/api/tables/products/export')).text()
  const header = (csv.trim().split(/\r?\n/)[0] ?? '').split(',').map((c) => c.replace(/^"|"$/g, ''))
  expect(header).toEqual(expect.arrayContaining(['name.en', 'name.fr']))
  expect(header).not.toContain('name.de')

  // AND: a webhook fired by an update carries English and French only
  const updated = await request.patch(`/api/tables/products/records/${recordId}?lang=fr`, {
    data: { fields: { name: 'Chemise en lin, coupe droite' } },
  })
  expect(updated.status(), await updated.text()).toBe(200)
  const delivery = await mockServer.waitForApiRequest((candidate) => {
    const body = candidate.body as { data?: { record?: { name?: { fr?: string } } } }
    return body.data?.record?.name?.fr === 'Chemise en lin, coupe droite'
  })
  expect((delivery.body as { data: { record: { name: unknown } } }).data.record.name).toEqual({
    en: 'Linen shirt',
    fr: 'Chemise en lin, coupe droite',
  })

  // AND: the author's GDPR export carries English and French only
  const exported = (await (await request.get('/api/account/export')).json()) as {
    authoredRecords: ReadonlyArray<{ tableSlug: string; fields: Record<string, unknown> }>
  }
  const shirt = exported.authoredRecords.find(
    (record) => record.tableSlug === 'products' && record.fields.sku === 'LIN-001'
  )
  expect(shirt?.fields.name).toEqual({ en: 'Linen shirt', fr: 'Chemise en lin, coupe droite' })
}

test.describe('US-I18N-RECORD-CONTENT-006: Machine outputs carry the full map', () => {
  test(
    'API-I18N-RECORD-CONTENT-014: the JSON export carries each translatable field as its map, and the CSV export gives it one column per declared language',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, mockServer }) => {
      // GIVEN: a shirt named in English, French and German
      await bootWithShirt(startServerWithSchema, createAuthenticatedUser, request, mockServer)
      // WHEN: the table is exported as JSON and as CSV
      // THEN: JSON carries the map, CSV has name.en, name.fr and name.de columns
      await expectExportsCarryMaps(request)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-015: a GDPR export carries the full map of each translatable field she authored, and erasing her account deletes those rows',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      request,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: an author who wrote a shirt in three languages
      const { userId } = await bootWithShirt(
        startServerWithSchema,
        createAuthenticatedUser,
        request,
        mockServer
      )
      // WHEN: she exports her data, then her account is erased
      // THEN: the export carries the map, and the row is gone afterwards
      await expectGdprExportAndErasure(request, executeQuery, userId)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-016: a webhook fired by a create or an update carries the translatable field as its full map, whatever language the write was made in',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, mockServer }) => {
      // GIVEN: a catalogue with a webhook on create and update, and a shirt just created
      const { recordId } = await bootWithShirt(
        startServerWithSchema,
        createAuthenticatedUser,
        request,
        mockServer
      )
      // WHEN: the German name is rewritten with ?lang=de
      // THEN: both deliveries carry the whole map
      await expectWebhookCarriesMap(request, mockServer, recordId)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-023: a realtime change event carries a translatable field as its full map, whatever language the write was made in',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, mockServer, page }) => {
      // GIVEN: the author signed in, her browser subscribed to the products
      await bootWithShirt(startServerWithSchema, createAuthenticatedUser, request, mockServer)
      // WHEN: she creates trousers in English and French while reading in German
      // THEN: the change event carries the whole map
      await expectRealtimeCarriesMap(page, request)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-024: the MCP list and read tools return a translatable field as its full map, and the create and update tools write a map, merged by language',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      request,
      mockServer,
      createApiKey,
      mcpClient,
    }) => {
      // GIVEN: the products, which the author may use, MCP on, and an AI client holding the author's key
      const { recordId } = await bootWithShirt(
        startServerWithSchema,
        createAuthenticatedUser,
        request,
        mockServer
      )
      // WHEN: it lists and reads the shirt, creates a scarf and adds its French name
      // THEN: it reads maps, and the scarf holds its three languages
      await expectMcpToolsCarryMaps({ request, createApiKey, mcpClient }, recordId)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-025: in an automation template, a translatable field of the trigger record prints its default-language value, and naming a language prints that one',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      request,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: an automation writing a label from {{trigger.data.record.name}} and {{trigger.data.record.name.fr}}
      await bootWithShirt(startServerWithSchema, createAuthenticatedUser, request, mockServer)
      // WHEN: the shirt is created
      // THEN: the label reads "EN: Linen shirt | FR: Chemise en lin"
      await expectTemplatesPrintOneLanguage(executeQuery)
    }
  )

  test(
    'API-I18N-RECORD-CONTENT-026: once a language is removed from languages, its values leave the JSON and CSV exports, webhooks and the GDPR export, while staying stored',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      request,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: a shirt named in English, French and German
      const { recordId } = await bootWithShirt(
        startServerWithSchema,
        createAuthenticatedUser,
        request,
        mockServer
      )
      // WHEN: German is removed and the catalogue restarts
      // THEN: no export, webhook or GDPR export carries German, and it is still stored
      await expectRemovedLanguageLeavesOutputs(
        { startServerWithSchema, request, mockServer, executeQuery },
        recordId
      )
    }
  )
})

test.describe('US-I18N-RECORD-CONTENT-006: Machine outputs carry the full map — regression', () => {
  test(
    'API-I18N-RECORD-CONTENT-OUTPUTS-REGRESSION: a catalogue is exported, sent by webhook, read in realtime, by MCP and by automations, loses a language, is exported for GDPR and erased',
    { tag: ['@regression', '@domain:internationalization'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      request,
      mockServer,
      executeQuery,
      page,
      createApiKey,
      mcpClient,
    }) => {
      // One boot serves every step until German is removed, which restarts the
      // catalogue on the same database; erasure goes last, as it removes the rows.
      const { userId, recordId } = await bootWithShirt(
        startServerWithSchema,
        createAuthenticatedUser,
        request,
        mockServer
      )

      await test.step('API-I18N-RECORD-CONTENT-014: exports carry the map', async () => {
        await expectExportsCarryMaps(request)
      })

      await test.step('API-I18N-RECORD-CONTENT-016: webhooks carry the map', async () => {
        await expectWebhookCarriesMap(request, mockServer, recordId)
      })

      await test.step('API-I18N-RECORD-CONTENT-025: templates print one language', async () => {
        await expectTemplatesPrintOneLanguage(executeQuery)
      })

      await test.step('API-I18N-RECORD-CONTENT-023: realtime events carry the map', async () => {
        await expectRealtimeCarriesMap(page, request)
      })

      await test.step('API-I18N-RECORD-CONTENT-024: the MCP record tools carry the map', async () => {
        // The webhook step rewrote the German name.
        await expectMcpToolsCarryMaps({ request, createApiKey, mcpClient }, recordId, {
          ...SHIRT,
          de: 'Leinenhemd, gewaschen',
        })
      })

      await test.step('API-I18N-RECORD-CONTENT-026: a removed language leaves every output', async () => {
        await expectRemovedLanguageLeavesOutputs(
          { startServerWithSchema, request, mockServer, executeQuery },
          recordId
        )
      })

      await test.step('API-I18N-RECORD-CONTENT-015: the GDPR export carries the map, erasure deletes it', async () => {
        // German is gone, and the removal step rewrote the French name.
        await expectGdprExportAndErasure(request, executeQuery, userId, {
          en: 'Linen shirt',
          fr: 'Chemise en lin, coupe droite',
        })
      })
    }
  )
})
