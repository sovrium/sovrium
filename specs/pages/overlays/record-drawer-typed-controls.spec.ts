/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import AxeBuilder from '@axe-core/playwright'
import { test, expect, emptyAppTables } from '@/specs/fixtures'
import { instantOf } from '@/specs/fixtures/settled-values'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Locator, Page, Request } from '@playwright/test'

// Stays on the spawned server: its regression fails in-process (a rendered or rate-limited result differs from the spawned server).

/**
 * E2E specs for the generic record drawer's controls: a sheet bound to a table
 * that declares no `recordFields`, so it derives one entry per field.
 *
 * User Story: US-PAGES-OVERLAYS-RECORD-DRAWER-TYPED-CONTROLS
 * Source: src/domain/models/app/pages/components/component-types/overlays/drawer.ts → dataSource
 *
 * Each criterion below draws the control the create form draws for that type, and saves the stored
 * value the records API answers.
 *
 * Every drawer here derives its entries — no `recordFields`, no `title` — and
 * is opened by its address (`?record=<id>`), so each spec reaches the drawer
 * the console and any `$param.table` page reach.
 */

/**
 * Waits for every open dialog to finish its entrance. The sheet fades in, and
 * axe blends an ancestor's opacity into the colours it measures, so a colour
 * audit taken mid-fade reads contrast the sheet never has at rest.
 */
async function waitForSheetAtRest(page: Page): Promise<void> {
  await page.locator('[role="dialog"]').evaluateAll(async (dialogs) => {
    // The transition starts only once the starting style is removed
    while (dialogs.some((dialog) => dialog.hasAttribute('data-starting-style')))
      await new Promise((resolve) => requestAnimationFrame(resolve))
    await Promise.all(
      dialogs.flatMap((dialog) =>
        dialog.getAnimations({ subtree: true }).map((animation) => animation.finished)
      )
    )
  })
}

/**
 * The open sheet passes axe at WCAG 2.1 level A and AA, by TAGS: a scan of
 * named rules sees nothing outside its list, so a criterion that accepts a
 * surface as accessible scans by tags, level A of 2.1 included.
 */
async function expectSheetPassesWcag(page: Page): Promise<void> {
  await waitForSheetAtRest(page)
  const audit = await new AxeBuilder({ page })
    .include('[role="dialog"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(
    audit.violations.map(
      (violation) =>
        `${violation.id} at ${violation.nodes.map((node) => String(node.target)).join(', ')}`
    )
  ).toEqual([])
}

const ADMIN = {
  email: 'camille@atelier-nord.example',
  password: 'CamilleNord1!',
  name: 'Camille Martin',
}
const FITTER = {
  email: 'hugo@atelier-nord.example',
  password: 'HugoNord1234!',
  name: 'Hugo Renard',
}

/** Kitchen fit-out jobs, one field per editable type the derived drawer draws a control for. */
const fitOutApp = {
  name: 'atelier-nord-jobs',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'jobs',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, label: 'Title', required: true },
        { id: 2, name: 'stars', type: 'rating' as const, label: 'Client rating', max: 5 },
        {
          id: 3,
          name: 'trades',
          type: 'multi-select' as const,
          label: 'Trades',
          options: ['Carpentry', 'Plumbing', 'Electrical'],
        },
        { id: 4, name: 'owner', type: 'user' as const, label: 'Owner' },
        {
          id: 5,
          name: 'starts_at',
          type: 'datetime' as const,
          label: 'Starts at',
          timeZone: 'Europe/Paris',
        },
        { id: 6, name: 'brief', type: 'rich-text' as const, label: 'Brief' },
        { id: 7, name: 'cut_list', type: 'code' as const, label: 'Cut list', language: 'yaml' },
        { id: 8, name: 'site_data', type: 'json' as const, label: 'Site data' },
        { id: 9, name: 'worktop', type: 'color' as const, label: 'Worktop colour' },
        {
          id: 10,
          name: 'effort',
          type: 'duration' as const,
          label: 'Effort',
          displayFormat: 'h:mm' as const,
        },
        {
          id: 11,
          name: 'crews',
          type: 'relationship' as const,
          label: 'Crews',
          relatedTable: 'crews',
          relationType: 'many-to-many' as const,
          reciprocalField: 'jobs',
          displayField: 'name',
          allowMultiple: true,
        },
      ],
    },
    {
      id: 2,
      name: 'crews',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, label: 'Name', required: true },
        {
          id: 2,
          name: 'jobs',
          type: 'relationship' as const,
          relatedTable: 'jobs',
          relationType: 'many-to-many' as const,
          reciprocalField: 'crews',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'jobs',
      path: '/jobs',
      meta: { lang: 'en-GB', title: 'Jobs', description: 'Kitchen fit-out jobs' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'jobs' },
          columns: [{ field: 'title', label: 'Title' }],
          onRowClick: { action: 'openSheet' as const, component: 'job-drawer' },
        },
        { type: 'sheet' as const, id: 'job-drawer', dataSource: { table: 'jobs' } },
      ],
    },
  ],
}

type Fixtures = {
  readonly page: Page
  readonly startServerWithSchema: (app: typeof fitOutApp) => Promise<unknown>
  readonly signUp: (data: typeof FITTER) => Promise<{ readonly user: { readonly id: string } }>
  readonly createAuthenticatedAdmin: (
    data: typeof ADMIN
  ) => Promise<{ readonly user: { readonly id: string } }>
}

type Booted = {
  readonly drawer: Locator
  readonly jobId: string
  readonly camilleId: string
  readonly hugoId: string
  /** Menuiserie Duval, Plomberie Morel, Électricité Caron — the first two linked. */
  readonly crewIds: readonly string[]
}

/**
 * Boot the jobs app, create the Lefèvre kitchen job through the records API as
 * Camille (an admin), and open its derived drawer by address. Resolves once
 * the record has landed in the drawer, so every assertion reads a loaded record.
 */
async function openKitchenJob({
  page,
  startServerWithSchema,
  signUp,
  createAuthenticatedAdmin,
}: Fixtures): Promise<Booted> {
  await startServerWithSchema(fitOutApp)
  const { user: hugo } = await signUp(FITTER)
  const { user: camille } = await createAuthenticatedAdmin(ADMIN)
  const crewIds: string[] = []
  for (const name of ['Menuiserie Duval', 'Plomberie Morel', 'Électricité Caron']) {
    const crew = await page.request.post('/api/tables/crews/records', {
      data: { fields: { name } },
    })
    expect(crew.status()).toBe(201)
    crewIds.push(String(((await crew.json()) as { id: string | number }).id))
  }
  const created = await page.request.post('/api/tables/jobs/records', {
    data: {
      fields: {
        title: 'Lefèvre kitchen, rue Nationale',
        stars: 3,
        trades: ['Carpentry', 'Plumbing'],
        owner: camille.id,
        starts_at: '2026-10-21T07:30:00.000Z',
        brief: '<p>Client wants the island <strong>10 cm</strong> lower.</p>',
        cut_list: 'worktop:\n  length: 3200\n  depth: 650',
        site_data: { floor: 'oak', access: 'stairs' },
        worktop: '#1d4ed8',
        // 5400 seconds, sent as numeric text; the records API takes a JSON
        // number (5400) as well, on both engines.
        effort: '5400',
        crews: [crewIds[0], crewIds[1]],
      },
    },
  })
  expect(created.status(), await created.text()).toBe(201)
  const jobId = String(((await created.json()) as { id: string | number }).id)

  await page.goto(`/jobs?record=${jobId}`)
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
    'Lefèvre kitchen, rue Nationale'
  )
  return { drawer, jobId, camilleId: camille.id, hugoId: hugo.id, crewIds }
}

/**
 * How the records API prints the job's effort for a reader (`?format=display`),
 * which reads the same whichever engine stores the duration.
 */
async function effortShown(page: Page): Promise<string> {
  const listed = await page.request.get('/api/tables/jobs/records?format=display')
  const { records } = (await listed.json()) as {
    records: ReadonlyArray<{ fields: { effort: { displayValue: string } } }>
  }
  return records[0]?.fields.effort.displayValue ?? ''
}

/**
 * The job's Owner control, by role and a name starting with "Owner": the
 * combobox named by its label, or the button named by its label and its
 * person (DEC-1771). Only one of them is drawn closed.
 */
const ownerControl = (drawer: Locator): Locator =>
  drawer
    .getByRole('combobox', { name: 'Owner' })
    .or(drawer.getByRole('button', { name: /^Owner, / }))

/** Save the open drawer and resolve the job as the records API then answers it. */
async function saveAndRead(
  page: Page,
  drawer: Locator,
  jobId: string
): Promise<Readonly<Record<string, unknown>>> {
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' &&
      response.url().includes(`/api/tables/jobs/records/${jobId}`)
  )
  await drawer.getByRole('button', { name: 'Save' }).click()
  expect((await saved).status()).toBe(200)
  // The drawer closes once the save's one write has landed: a link list it
  // sends replaces the job's links, so a link taken off goes in the same write.
  await expect(drawer).toBeHidden()
  const read = await page.request.get(`/api/tables/jobs/records/${jobId}`)
  return ((await read.json()) as { fields: Readonly<Record<string, unknown>> }).fields
}

/**
 * Twenty colleagues and Zoé Vasseur join the workshop's directory (CONTROL-034),
 * Zoé sorting last: 23 accounts with Camille and Hugo. Resolves Zoé's id.
 */
async function seedAtelierNordPeople(executeQuery: ExecuteQueryFn): Promise<string> {
  const colleagues = [
    'Adèle Aubert',
    'Bastien Barre',
    'Chloé Collin',
    'Damien Dumas',
    'Elsa Etienne',
    'Fabien Faure',
    'Gaëlle Gautier',
    'Inès Imbert',
    'Jules Joly',
    'Karim Klein',
    'Léa Lemoine',
    'Mathis Marchand',
    'Nina Noël',
    'Océane Olivier',
    'Paul Perrin',
    'Quentin Quéré',
    'Rose Renaud',
    'Simon Schmitt',
    'Thaïs Texier',
    'Ugo Usseglio',
  ]
  const people = [...colleagues, 'Zoé Vasseur']
  await executeQuery(
    `INSERT INTO auth."user" (id, name, email, email_verified, role, created_at, updated_at) VALUES ${people
      .map(
        (name, index) =>
          `('atelier-nord-${String(index + 1)}', '${name}', 'colleague${String(index + 1)}@atelier-nord.example', true, 'member', NOW(), NOW())`
      )
      .join(', ')}`
  )
  return `atelier-nord-${String(people.length)}`
}

/**
 * Quotes whose reference is numbered, whose VAT is computed, whose summary an
 * AI field writes, and whose creation and last change the engine stamps — the
 * three read-only families: computed, AI and system-stamped.
 */
const quotesApp = {
  name: 'atelier-nord-quotes',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'autonumber' as const, label: 'Reference' },
        {
          id: 2,
          name: 'client',
          type: 'single-line-text' as const,
          label: 'Client',
          required: true,
        },
        { id: 3, name: 'amount', type: 'integer' as const, label: 'Amount' },
        {
          id: 4,
          name: 'vat',
          type: 'formula' as const,
          label: 'VAT',
          formula: 'amount * 0.2',
          resultType: 'number' as const,
        },
        { id: 5, name: 'notes', type: 'long-text' as const, label: 'Notes' },
        {
          id: 6,
          name: 'summary',
          type: 'ai-summary' as const,
          label: 'Summary',
          sourceFields: ['notes'],
        },
        { id: 7, name: 'created_at', type: 'created-at' as const, label: 'Created' },
        { id: 8, name: 'updated_at', type: 'updated-at' as const, label: 'Last changed' },
        { id: 9, name: 'updated_by', type: 'updated-by' as const, label: 'Changed by' },
      ],
    },
  ],
  pages: [
    {
      name: 'quotes',
      path: '/quotes',
      meta: { lang: 'en-GB', title: 'Quotes', description: 'Kitchen quotes' },
      components: [{ type: 'sheet' as const, id: 'quote-drawer', dataSource: { table: 'quotes' } }],
    },
  ],
}

const QUOTE_SUMMARY = 'Oak kitchen with a lowered island; visit planned on 21 October.'

/**
 * Every field type the engine ships, on one table and its two neighbours. The opened table holds
 * the editable types, a many-to-one link and its lookup, a one-to-many link with its count and
 * rollup, a formula, the seven AI types and the system stamps; the autonumber is read on the quotes
 * table.
 */
const everyTypeApp = {
  name: 'atelier-nord-specimens',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'specimens',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'notes', type: 'long-text' as const },
        { id: 3, name: 'body', type: 'rich-text' as const },
        { id: 4, name: 'contact_email', type: 'email' as const },
        { id: 5, name: 'phone', type: 'phone-number' as const },
        { id: 6, name: 'website', type: 'url' as const },
        { id: 7, name: 'quantity', type: 'integer' as const, min: 0, max: 1000 },
        { id: 8, name: 'weight', type: 'decimal' as const },
        { id: 9, name: 'score', type: 'number' as const },
        { id: 10, name: 'price', type: 'currency' as const, currency: 'EUR' },
        { id: 11, name: 'discount', type: 'percentage' as const },
        { id: 12, name: 'completion', type: 'progress' as const },
        { id: 13, name: 'stars', type: 'rating' as const, max: 5 },
        { id: 14, name: 'due_on', type: 'date' as const },
        { id: 15, name: 'starts_at', type: 'datetime' as const },
        { id: 16, name: 'opens_at', type: 'time' as const },
        { id: 17, name: 'effort', type: 'duration' as const },
        { id: 18, name: 'active', type: 'checkbox' as const },
        {
          id: 19,
          name: 'tags',
          type: 'multi-select' as const,
          options: ['Alpha', 'Beta', 'Gamma'],
        },
        {
          id: 20,
          name: 'priority',
          type: 'single-select' as const,
          options: ['Low', 'Medium', 'High'],
        },
        {
          id: 21,
          name: 'stage',
          type: 'status' as const,
          options: [{ value: 'Draft' }, { value: 'Review' }, { value: 'Done' }],
        },
        { id: 22, name: 'sku', type: 'barcode' as const },
        { id: 23, name: 'cover', type: 'single-attachment' as const },
        { id: 24, name: 'documents', type: 'multiple-attachments' as const },
        { id: 25, name: 'approval', type: 'signature' as const },
        { id: 26, name: 'owner', type: 'user' as const },
        { id: 27, name: 'aliases', type: 'array' as const, itemType: 'text' },
        { id: 28, name: 'snippet', type: 'code' as const, language: 'json' },
        { id: 29, name: 'swatch', type: 'color' as const },
        {
          id: 30,
          name: 'line_total',
          type: 'formula' as const,
          formula: 'quantity * price',
          resultType: 'number' as const,
        },
        { id: 31, name: 'location', type: 'geolocation' as const },
        { id: 32, name: 'payload', type: 'json' as const },
        {
          id: 33,
          name: 'brochure',
          type: 'button' as const,
          label: 'Open brochure',
          action: 'url' as const,
          url: 'https://atelier-nord.example/brochure',
        },
        // No autonumber here: it is read on the quotes table (CONTROL-011),
        // because a table holding an autonumber and a relationship refuses a create ("A required
        // value is missing").
        {
          id: 35,
          name: 'site',
          type: 'relationship' as const,
          relatedTable: 'sites',
          relationType: 'many-to-one' as const,
          displayField: 'city',
        },
        {
          id: 36,
          name: 'site_city',
          type: 'lookup' as const,
          relationshipField: 'site',
          relatedField: 'city',
        },
        {
          id: 37,
          name: 'visits',
          type: 'relationship' as const,
          relatedTable: 'visits',
          relationType: 'one-to-many' as const,
          reciprocalField: 'specimen',
        },
        { id: 38, name: 'visit_count', type: 'count' as const, relationshipField: 'visits' },
        {
          id: 39,
          name: 'visit_hours',
          type: 'rollup' as const,
          relationshipField: 'visits',
          relatedField: 'hours',
          aggregation: 'SUM' as const,
        },
        {
          id: 40,
          name: 'category',
          type: 'ai-categorize' as const,
          sourceFields: ['notes'],
          computeOn: 'create' as const,
          categories: ['Question', 'Complaint', 'Praise'],
        },
        {
          id: 41,
          name: 'extracted',
          type: 'ai-extract' as const,
          sourceFields: ['notes'],
          computeOn: 'create' as const,
          schema: { type: 'object', properties: { product: { type: 'string' } } },
        },
        {
          id: 42,
          name: 'reply',
          type: 'ai-generate' as const,
          sourceFields: ['notes'],
          prompt: 'Draft a two-sentence reply.',
        },
        { id: 43, name: 'mood', type: 'ai-sentiment' as const, sourceFields: ['notes'] },
        { id: 44, name: 'gist', type: 'ai-summary' as const, sourceFields: ['notes'] },
        {
          id: 45,
          name: 'labels',
          type: 'ai-tag' as const,
          sourceFields: ['notes'],
          computeOn: 'create' as const,
          tags: ['billing', 'shipping', 'product'],
        },
        {
          id: 46,
          name: 'in_french',
          type: 'ai-translate' as const,
          sourceFields: ['notes'],
          computeOn: 'create' as const,
          targetLanguage: 'fr',
        },
        { id: 47, name: 'created_at', type: 'created-at' as const },
        { id: 48, name: 'updated_at', type: 'updated-at' as const },
        { id: 49, name: 'created_by', type: 'created-by' as const },
        { id: 50, name: 'updated_by', type: 'updated-by' as const },
      ],
    },
    {
      id: 2,
      name: 'sites',
      fields: [{ id: 1, name: 'city', type: 'single-line-text' as const, required: true }],
    },
    {
      id: 3,
      name: 'visits',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'hours', type: 'decimal' as const },
        {
          id: 3,
          name: 'specimen',
          type: 'relationship' as const,
          relatedTable: 'specimens',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'specimens',
      path: '/specimens',
      meta: { lang: 'en-GB', title: 'Specimens', description: 'One column of every field type' },
      components: [
        { type: 'sheet' as const, id: 'specimen-drawer', dataSource: { table: 'specimens' } },
      ],
    },
  ],
}

/** An app whose table ids start after `shift`, booted after another app on one database. */
const withTableIdsFrom = <A extends { readonly tables: ReadonlyArray<{ readonly id: number }> }>(
  app: A,
  shift: number
): A => ({ ...app, tables: app.tables.map((table) => ({ ...table, id: table.id + shift })) })

/** Whether a request goes to the app's API. */
const isApi = (url: string): boolean => new URL(url).pathname.startsWith('/api/')

/**
 * Watch every API request the page makes from now on: the ones refused (4xx
 * or 5xx), and whether any is still on its way. `settled()` waits until none
 * is, so an absence asserted after it covers every request the drawer made.
 */
function watchApiRequests(page: Page): {
  readonly refused: () => readonly string[]
  readonly settled: () => Promise<void>
} {
  const refused: string[] = []
  const pending = new Set<Request>()
  page.on('request', (request) => {
    if (isApi(request.url())) pending.add(request)
  })
  page.on('requestfinished', (request) => pending.delete(request))
  page.on('requestfailed', (request) => pending.delete(request))
  page.on('response', (response) => {
    if (isApi(response.url()) && response.status() >= 400) {
      refused.push(`${response.status()} ${response.request().method()} ${response.url()}`)
    }
  })
  return {
    refused: () => [...refused],
    settled: async () => {
      // Twice, a beat apart: a request one response sets off must be caught too.
      await expect.poll(() => pending.size).toBe(0)
      await expect.poll(() => pending.size, { intervals: [500] }).toBe(0)
    },
  }
}

/**
 * A quote and the site visits that point at it (APP-PAGES-RECORD-DRAWER-CONTROL-013).
 * The quote's `site_visits` is a one-to-many relationship: it stores nothing on
 * the quote, its links are the visits whose `quote` names it.
 */
const quoteVisitsApp = {
  name: 'record-drawer-one-to-many',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', label: 'Reference', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'site_visits',
          label: 'Site visits',
          type: 'relationship' as const,
          relatedTable: 'site_visits',
          relationType: 'one-to-many' as const,
          reciprocalField: 'quote',
          displayField: 'title',
        },
      ],
    },
    {
      id: 2,
      name: 'site_visits',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'quote',
          type: 'relationship' as const,
          relatedTable: 'quotes',
          relationType: 'many-to-one' as const,
          displayField: 'reference',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'quotes',
      path: '/quotes',
      meta: { lang: 'en-GB', title: 'Quotes', description: 'Quotes and their site visits' },
      components: [{ type: 'sheet' as const, id: 'quote-drawer', dataSource: { table: 'quotes' } }],
    },
  ],
}

/**
 * A quote's amount in euros and its documents, kept in a bucket that takes
 * PDF and images up to 20 MB — a money control and a file control of the engine's own, never a bare
 * number box or the browser's own file input.
 */
const quoteDocumentsApp = (lang: 'en-GB' | 'fr-FR') => ({
  name: 'atelier-nord-quote-documents',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [
    {
      name: 'quote-documents',
      maxFileSize: 20_971_520,
      allowedMimeTypes: ['application/pdf', 'image/*'],
    },
  ],
  tables: [
    {
      id: 2,
      name: 'clients',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, label: 'Name' }],
    },
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'quote', type: 'single-line-text' as const, label: 'Quote' },
        {
          id: 4,
          name: 'client',
          type: 'relationship' as const,
          label: 'Client',
          relatedTable: 'clients',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
        { id: 5, name: 'sent', type: 'date' as const, label: 'Sent' },
        {
          id: 2,
          name: 'amount',
          type: 'currency' as const,
          label: 'Amount',
          currency: 'EUR',
        },
        {
          id: 3,
          name: 'files',
          type: 'multiple-attachments' as const,
          label: 'Files',
          bucket: 'quote-documents',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'quotes',
      path: '/quotes',
      meta: { lang, title: 'Quotes', description: 'Workshop quotes' },
      components: [{ type: 'sheet' as const, id: 'quote-drawer', dataSource: { table: 'quotes' } }],
    },
  ],
})

/** Create quote DV-2026-0142 at 12 480 € and open its derived drawer by address. */
async function openQuote(page: Page): Promise<{ readonly drawer: Locator; readonly id: string }> {
  const created = await page.request.post('/api/tables/quotes/records', {
    data: { fields: { quote: 'DV-2026-0142', amount: 12_480 } },
  })
  expect(created.status(), await created.text()).toBe(201)
  const id = String(((await created.json()) as { id: string | number }).id)
  await page.goto(`/quotes?record=${id}`)
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByRole('textbox', { name: 'Quote', exact: true })).toHaveValue(
    'DV-2026-0142'
  )
  return { drawer, id }
}

test.describe('US-PAGES-OVERLAYS-RECORD-DRAWER-TYPED-CONTROLS: the generic record drawer draws a control per field type', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-001: a rating is the rating scale the form draws, and choosing a rank saves it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin }) => {
      // GIVEN: the Lefèvre kitchen job, rated 3 of 5, open in its derived drawer
      const { drawer, jobId } = await openKitchenJob({
        page,
        startServerWithSchema,
        signUp,
        createAuthenticatedAdmin,
      })

      // THEN: the rating is a radio group named by the field, holding rank 3 —
      // not a number box
      const rating = drawer.getByRole('radiogroup', { name: 'Client rating' })
      await expect(rating).toBeVisible()
      await expect(rating.getByRole('radio', { name: '3 of 5' })).toHaveAttribute(
        'aria-checked',
        'true'
      )
      await expect(drawer.locator('input[name="stars"]')).toHaveCount(0)

      // WHEN: Camille raises it to 4 and saves
      await rating.getByRole('radio', { name: '4 of 5' }).click()
      const job = await saveAndRead(page, drawer, jobId)

      // THEN: the job is rated 4
      expect(job['stars']).toBe(4)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-002: a multi-select is one checkbox per option, and the ticked options save as a list',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin }) => {
      // GIVEN: a job needing carpentry and plumbing, open in its drawer
      const { drawer, jobId } = await openKitchenJob({
        page,
        startServerWithSchema,
        signUp,
        createAuthenticatedAdmin,
      })

      // THEN: the trades are a group named by the field, one checkbox per option
      const trades = drawer.getByRole('group', { name: 'Trades' })
      await expect(trades.getByRole('checkbox', { name: 'Carpentry' })).toBeChecked()
      await expect(trades.getByRole('checkbox', { name: 'Plumbing' })).toBeChecked()
      await expect(trades.getByRole('checkbox', { name: 'Electrical' })).not.toBeChecked()

      // WHEN: Camille adds electrical work and drops plumbing, then saves
      await trades.getByRole('checkbox', { name: 'Electrical' }).check()
      await trades.getByRole('checkbox', { name: 'Plumbing' }).uncheck()
      const job = await saveAndRead(page, drawer, jobId)

      // THEN: the job stores exactly the two ticked trades
      expect([...(job['trades'] as readonly string[])].toSorted()).toEqual([
        'Carpentry',
        'Electrical',
      ])
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-003: a user is a choice of accounts named, and choosing another saves that account',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin }) => {
      // GIVEN: a job owned by Camille, open in its drawer; Hugo also has an account
      const { drawer, jobId, camilleId, hugoId } = await openKitchenJob({
        page,
        startServerWithSchema,
        signUp,
        createAuthenticatedAdmin,
      })

      // THEN: the owner is a choice named by the field, offering accounts by
      // name, holding Camille — never her account id in a text box
      const owner = ownerControl(drawer)
      await expect(drawer.locator('input[name="owner"]')).toHaveValue(camilleId)
      await owner.click()
      await expect(
        page.getByRole('listbox').getByRole('option', { name: 'Hugo Renard' })
      ).toHaveCount(1)
      await expect(drawer.getByRole('textbox', { name: 'Owner' })).toHaveCount(0)

      // WHEN: Camille hands the job to Hugo and saves
      await page.getByRole('listbox').getByRole('option', { name: 'Hugo Renard' }).click()
      const job = await saveAndRead(page, drawer, jobId)

      // THEN: Hugo owns the job
      expect(job['owner']).toBe(hugoId)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-034: a user field finds an account past the first twenty by the name typed into it, and choosing it saves that account',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a job owned by Camille, open in its drawer, in a workshop of 23
      // accounts: Camille, Hugo, twenty colleagues, and Zoé Vasseur, whose name
      // sorts last in the directory
      const { jobId } = await openKitchenJob({
        page,
        startServerWithSchema,
        signUp,
        createAuthenticatedAdmin,
      })
      const zoeId = await seedAtelierNordPeople(executeQuery)
      // Positive control: the directory knows Zoé by her name
      const found = await page.request.get('/api/users/directory?q=Vasseur')
      expect(found.status()).toBe(200)
      expect(((await found.json()) as { users: readonly { id: string }[] }).users).toEqual([
        expect.objectContaining({ id: zoeId }),
      ])
      // The drawer is opened again, so it reads the directory as it now stands
      await page.reload()
      const drawer = page.getByRole('dialog')
      await expect(drawer.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
        'Lefèvre kitchen, rue Nationale'
      )

      // WHEN: Camille opens the Owner choice and types Zoé's family name
      await ownerControl(drawer).click()
      await page.keyboard.type('Vasseur')

      // THEN: Zoé Vasseur is offered, though twenty-two names sort before hers
      const zoe = page.getByRole('option', { name: 'Zoé Vasseur' })
      await expect(zoe).toBeVisible()

      // WHEN: she chooses her and saves
      await zoe.click()
      const job = await saveAndRead(page, drawer, jobId)

      // THEN: Zoé owns the job
      expect(job['owner']).toBe(zoeId)
    }
  )

  // Every people picker follows one pattern (DEC-1771): a button named by its
  // field and its person opens a search that takes the focus; picking a person
  // closes it and returns the focus to the button, now naming her; Escape
  // closes it and changes nothing. Driven from the keyboard alone.
  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-035: a one-person field is a button named by its field and its person, or nobody, that opens from the keyboard a search keeping the focus; a pick closes it and returns the focus to the button naming the new person, and Escape changes nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin }) => {
      // GIVEN: a job owned by Camille, open in its drawer; Hugo also has an account
      const { drawer, jobId, hugoId } = await openKitchenJob({
        page,
        startServerWithSchema,
        signUp,
        createAuthenticatedAdmin,
      })

      // THEN: the Owner trigger is a button naming the field, then Camille,
      // which opens a dialog it controls, closed for now
      const trigger = drawer.getByRole('button', { name: 'Owner, Camille Martin', exact: true })
      await expect(trigger).toHaveAttribute('aria-haspopup', 'dialog')
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      await expect(trigger).toHaveAttribute('aria-controls', /\S/)
      const popupId = (await trigger.getAttribute('aria-controls')) ?? ''

      // WHEN: Camille reaches the button and opens it with the keyboard
      await trigger.focus()
      await page.keyboard.press('Enter')

      // THEN: the popup is open and the focus is in its search, which controls
      // a list whose options say which one is chosen
      await expect(trigger).toHaveAttribute('aria-expanded', 'true')
      await expect(page.locator(`[id="${popupId}"]`)).toBeVisible()
      // The popup's own search: the job's Crews picker is a combobox too
      const search = page.locator(`[id="${popupId}"]`).getByRole('combobox')
      await expect(search).toBeFocused()
      await expect(search).toHaveAttribute('aria-controls', /\S/)
      const listId = (await search.getAttribute('aria-controls')) ?? ''
      const list = page.locator(`[id="${listId}"]`)
      await expect(list).toHaveAttribute('role', 'listbox')
      await expect(list.getByRole('option', { name: 'Camille Martin' })).toHaveAttribute(
        'aria-selected',
        'true'
      )

      // WHEN: she closes it with Escape
      await page.keyboard.press('Escape')

      // THEN: the focus is back on the button, closed, and Camille still owns the job
      await expect(trigger).toBeFocused()
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')

      // WHEN: she opens it again, types Hugo's name, moves to him and picks him
      await page.keyboard.press('Enter')
      await expect(search).toBeFocused()
      await page.keyboard.type('Hugo')
      const hugoOption = list.getByRole('option', { name: 'Hugo Renard' })
      await expect(hugoOption).toBeVisible()
      await page.keyboard.press('ArrowDown')
      const hugoOptionId = await hugoOption.getAttribute('id')
      await expect(search).toHaveAttribute('aria-activedescendant', String(hugoOptionId))
      await page.keyboard.press('Enter')

      // THEN: the popup closes and the focus returns to the button, now naming Hugo
      const handedOver = drawer.getByRole('button', { name: 'Owner, Hugo Renard', exact: true })
      await expect(handedOver).toBeFocused()
      await expect(handedOver).toHaveAttribute('aria-expanded', 'false')
      await expect(page.locator(`[id="${popupId}"]`)).toBeHidden()

      // WHEN: she saves the job
      const job = await saveAndRead(page, drawer, jobId)

      // THEN: Hugo owns it
      expect(job['owner']).toBe(hugoId)

      // GIVEN: a second job with no owner yet
      const created = await page.request.post('/api/tables/jobs/records', {
        data: { fields: { title: 'Moreau bathroom, quai Gambetta' } },
      })
      expect(created.status(), await created.text()).toBe(201)
      const unownedId = String(((await created.json()) as { id: string | number }).id)

      // WHEN: she opens it in its drawer
      await page.goto(`/jobs?record=${unownedId}`)
      const unowned = page.getByRole('dialog')
      await expect(unowned.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
        'Moreau bathroom, quai Gambetta'
      )

      // THEN: the Owner button says there is nobody
      await expect(
        unowned.getByRole('button', { name: 'Owner, nobody', exact: true })
      ).toHaveAttribute('aria-haspopup', 'dialog')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-004: a date-time is a date-and-time input reading the field’s zone, and saving stores the instant',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin }) => {
      // GIVEN: a job starting 2026-10-21 07:30 UTC — 09:30 in Paris, the field's zone
      const { drawer, jobId } = await openKitchenJob({
        page,
        startServerWithSchema,
        signUp,
        createAuthenticatedAdmin,
      })

      // THEN: the start is a date-and-time control showing Paris wall-clock time,
      // not a text box holding the stored instant
      const startsAt = drawer.getByLabel('Starts at', { exact: true })
      await expect(startsAt).toHaveAttribute('type', 'datetime-local')
      await expect(startsAt).toHaveValue('2026-10-21T09:30')

      // WHEN: Camille moves the start to 14:00 Paris time and saves
      await startsAt.fill('2026-10-21T14:00')
      const job = await saveAndRead(page, drawer, jobId)

      // THEN: the stored instant is 12:00 UTC
      expect(instantOf(job['starts_at']).toISOString()).toBe('2026-10-21T12:00:00.000Z')
    }
  )

  test(
    "APP-PAGES-RECORD-DRAWER-CONTROL-022: a rich-text field's editor in the record sheet is one text box named by the field's label, and that text box is the editable body itself",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin }) => {
      // GIVEN: a job whose brief holds formatted text, open in its sheet
      const { drawer } = await openKitchenJob({
        page,
        startServerWithSchema,
        signUp,
        createAuthenticatedAdmin,
      })
      await expect(drawer.locator('[data-rich-text-field="brief"] .ProseMirror')).toBeVisible()

      // WHEN: the sheet is read by its roles and names
      const brief = drawer.getByRole('textbox', { name: 'Brief', exact: true })

      // THEN: exactly one text box is named Brief, and it is the body that takes the text
      await expect(brief).toHaveCount(1)
      await expect(brief).toHaveAttribute('contenteditable', 'true')
      await expect(brief).toHaveText('Client wants the island 10 cm lower.')

      // AND: no unnamed text box is left inside the field
      const field = drawer.locator('[data-rich-text-field="brief"]')
      for (const box of await field.getByRole('textbox').all()) {
        await expect(box).toHaveAccessibleName('Brief')
      }
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-005: a rich-text value opens in the rich-text editor the form mounts, never as HTML in a box',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin }) => {
      // GIVEN: a job whose brief holds formatted text
      const { drawer, jobId } = await openKitchenJob({
        page,
        startServerWithSchema,
        signUp,
        createAuthenticatedAdmin,
      })

      // THEN: the brief is the rich-text editor, rendering the text with its bold
      const editor = drawer.locator('[data-rich-text-field="brief"] .ProseMirror')
      await expect(editor).toBeVisible()
      await expect(editor).toHaveText('Client wants the island 10 cm lower.')
      await expect(editor.locator('strong')).toHaveText('10 cm')

      // AND: no box a reader can type in holds the markup itself
      for (const control of await drawer.locator('input:not([type="hidden"]), textarea').all()) {
        expect(await control.inputValue()).not.toContain('<p>')
      }

      // WHEN: Camille adds a sentence and saves
      await editor.click()
      await page.keyboard.press('End')
      await page.keyboard.type(' Visit planned Oct 21.')
      const job = await saveAndRead(page, drawer, jobId)

      // THEN: the stored brief is still markup, carrying both the bold and the new sentence
      expect(String(job['brief'])).toContain('<strong>10 cm</strong>')
      expect(String(job['brief'])).toContain('Visit planned Oct 21.')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-006: a code value opens in the code editor, keeping its lines',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin }) => {
      // GIVEN: a job whose cut list is three lines of YAML
      // WHEN: Camille opens it in its derived drawer
      const { drawer } = await openKitchenJob({
        page,
        startServerWithSchema,
        signUp,
        createAuthenticatedAdmin,
      })

      // THEN: the cut list is the code editor the form mounts, one line per line
      const cutList = drawer.locator('label').filter({ hasText: 'Cut list' }).locator('.cm-editor')
      await expect(cutList).toBeVisible()
      await expect(cutList.locator('.cm-line')).toHaveCount(3)
      await expect(cutList.locator('.cm-line').nth(1)).toHaveText('  length: 3200')

      // AND: it is not a one-line text box holding the YAML
      await expect(drawer.locator('input[name="cut_list"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-007: a JSON value is a text area that refuses invalid JSON before anything is saved',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin }) => {
      // GIVEN: a job whose site data is a JSON object
      const { drawer, jobId } = await openKitchenJob({
        page,
        startServerWithSchema,
        signUp,
        createAuthenticatedAdmin,
      })

      // THEN: the site data is a multi-line box holding the object as JSON
      const siteData = drawer.getByRole('textbox', { name: 'Site data' })
      await expect(siteData).toHaveJSProperty('tagName', 'TEXTAREA')
      expect(JSON.parse(await siteData.inputValue())).toEqual({ floor: 'oak', access: 'stairs' })

      // WHEN: Camille breaks the JSON and presses Save
      const patches: string[] = []
      page.on('request', (request) => {
        if (request.method() === 'PATCH') patches.push(request.url())
      })
      await siteData.fill('{ "floor": "oak", "access": ')
      await drawer.getByRole('button', { name: 'Save' }).click()

      // THEN: the box is marked invalid, says why, and nothing was sent
      await expect(siteData).toHaveAttribute('aria-invalid', 'true')
      await expect(siteData).toHaveAccessibleDescription(/valid JSON/i)
      await expect(drawer).toBeVisible()
      expect(patches).toEqual([])

      // WHEN: she writes valid JSON and saves
      await siteData.fill('{ "floor": "tiles", "access": "lift" }')
      const job = await saveAndRead(page, drawer, jobId)

      // THEN: the object is stored, not a string of it
      expect(job['site_data']).toEqual({ floor: 'tiles', access: 'lift' })
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-008: a colour is a colour input, and the chosen colour saves as its hex value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin }) => {
      // GIVEN: a job with a blue worktop
      const { drawer, jobId } = await openKitchenJob({
        page,
        startServerWithSchema,
        signUp,
        createAuthenticatedAdmin,
      })

      // THEN: the worktop colour is a colour input holding the stored hex
      const worktop = drawer.getByLabel('Worktop colour', { exact: true })
      await expect(worktop).toHaveAttribute('type', 'color')
      await expect(worktop).toHaveValue('#1d4ed8')

      // WHEN: Camille picks green and saves
      await worktop.fill('#16a34a')
      const job = await saveAndRead(page, drawer, jobId)

      // THEN: the job stores the green
      expect(job['worktop']).toBe('#16a34a')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-009: a duration reads and writes as hours and minutes, and saves as seconds',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin }) => {
      // GIVEN: a job estimated at 5400 seconds
      const { drawer, jobId } = await openKitchenJob({
        page,
        startServerWithSchema,
        signUp,
        createAuthenticatedAdmin,
      })

      // THEN: the effort reads 1:30, not 5400
      const effort = drawer.getByRole('textbox', { name: 'Effort' })
      await expect(effort).toHaveValue('1:30')

      // WHEN: Camille types 2:15 and saves
      await effort.fill('2:15')
      await saveAndRead(page, drawer, jobId)

      // THEN: the job holds two hours and a quarter — 8100 seconds
      expect(await effortShown(page)).toBe('2:15')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-010: a multi-valued relationship is chips of the linked records and a picker that adds and removes links',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin }) => {
      // GIVEN: a job linked to the carpentry and plumbing crews
      const { drawer, jobId, crewIds } = await openKitchenJob({
        page,
        startServerWithSchema,
        signUp,
        createAuthenticatedAdmin,
      })

      // THEN: each linked crew is a chip named by its display field, with its
      // own remove control, beside a picker named by the field
      await expect(drawer.getByRole('button', { name: 'Remove Menuiserie Duval' })).toBeVisible()
      await expect(drawer.getByRole('button', { name: 'Remove Plomberie Morel' })).toBeVisible()
      const picker = drawer.getByRole('combobox', { name: 'Crews' })
      await expect(picker).toBeVisible()

      // WHEN: Camille adds the electricians and removes the plumbers, then saves
      await picker.click()
      await picker.fill('Élec')
      await page.getByRole('option', { name: 'Électricité Caron' }).click()
      await drawer.getByRole('button', { name: 'Remove Plomberie Morel' }).click()
      const job = await saveAndRead(page, drawer, jobId)

      // THEN: the job is linked to exactly the carpenters and the electricians
      expect([...(job['crews'] as readonly string[])].toSorted()).toEqual(
        [crewIds[0], crewIds[2]].toSorted()
      )
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-011: computed, AI and system-stamped fields read as values with no control, an AI value carries the AI mark, and Save never sends them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a numbered quote whose VAT is computed, whose summary an AI field
      // wrote, and whose creation and last change are stamped by the engine
      await startServerWithSchema(quotesApp, { useAi: false })
      await createAuthenticatedAdmin(ADMIN)
      const created = await page.request.post('/api/tables/quotes/records', {
        data: { fields: { client: 'Lefèvre, Julien', amount: 12_480, notes: 'Oak kitchen.' } },
      })
      expect(created.status()).toBe(201)
      const quoteId = String(((await created.json()) as { id: string | number }).id)
      await executeQuery(`UPDATE quotes SET summary = '${QUOTE_SUMMARY}' WHERE id = ${quoteId}`)

      // WHEN: Camille opens the quote in its derived drawer
      await page.goto(`/quotes?record=${quoteId}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer.getByRole('textbox', { name: 'Client', exact: true })).toHaveValue(
        'Lefèvre, Julien'
      )

      // THEN: none of the read-only fields has a control a reader could type in
      for (const name of [
        'reference',
        'vat',
        'summary',
        'created_at',
        'updated_at',
        'updated_by',
      ]) {
        await expect(drawer.locator(`[name="${name}"]`)).toHaveCount(0)
      }

      // AND: each still reads as its value — the VAT computed from the amount,
      // the AI summary in full
      await expect(drawer).toContainText(/2[,\u202f ]?496/)
      await expect(drawer).toContainText(QUOTE_SUMMARY)

      // AND: the AI value, and only it, carries a visible "AI" mark, as text a
      // reader and a screen reader both meet — not an image
      await expect(drawer.getByText('AI', { exact: true })).toHaveCount(1)

      // WHEN: Camille edits the notes and saves
      await drawer.getByRole('textbox', { name: 'Notes' }).fill('Oak kitchen, island lowered.')
      const patch = page.waitForRequest((request) => request.method() === 'PATCH')
      await drawer.getByRole('button', { name: 'Save' }).click()
      const sent = (await patch).postDataJSON() as Readonly<Record<string, unknown>>
      const fields = (sent['fields'] as Readonly<Record<string, unknown>> | undefined) ?? sent

      // THEN: the save carries the notes and none of the read-only fields
      expect(fields['notes']).toBe('Oak kitchen, island lowered.')
      for (const name of [
        'reference',
        'vat',
        'summary',
        'created_at',
        'updated_at',
        'updated_by',
      ]) {
        expect(Object.keys(fields)).not.toContain(name)
      }
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-012: opening a record on a table carrying every field type and saving it with only its title changed fires no refused request and keeps every other value, and its rich text is never markup in a box',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: one specimen on the every-type table, linked to a site and two visits
      await startServerWithSchema(everyTypeApp, { useAi: false })
      await createAuthenticatedAdmin(ADMIN)
      const site = await page.request.post('/api/tables/sites/records', {
        data: { fields: { city: 'Roubaix' } },
      })
      expect(site.status()).toBe(201)
      const siteId = ((await site.json()) as { id: string | number }).id
      const specimen = await page.request.post('/api/tables/specimens/records', {
        data: {
          fields: {
            title: 'Oak worktop sample',
            notes: 'Customer asked whether oil or varnish lasts longer.',
            body: '<p>Sanded to <em>240 grit</em>.</p>',
            quantity: 3,
            price: 89,
            stars: 4,
            tags: ['Alpha'],
            priority: 'Medium',
            stage: 'Review',
            effort: '3600',
            swatch: '#a16207',
            payload: { finish: 'oil' },
            snippet: '{ "finish": "oil" }',
            site: siteId,
          },
        },
      })
      expect(specimen.status(), await specimen.text()).toBe(201)
      const specimenId = ((await specimen.json()) as { id: string | number }).id
      for (const [label, hours] of [
        ['Measure', 1.5],
        ['Fit', 4],
      ] as const) {
        const visit = await page.request.post('/api/tables/visits/records', {
          data: { fields: { label, hours, specimen: specimenId } },
        })
        expect(visit.status()).toBe(201)
      }

      // WHEN: Camille opens the specimen in its derived drawer, every request
      // the page makes being watched
      const api = watchApiRequests(page)
      await page.goto(`/specimens?record=${specimenId}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer.getByRole('textbox', { name: 'title' })).toHaveValue('Oak worktop sample')
      await api.settled()

      // THEN: no request the drawer made was refused
      expect(api.refused()).toEqual([])

      // AND: the rich text is in the rich-text editor, and no box a reader can
      // type in holds its markup
      await expect(drawer.locator('[data-rich-text-field="body"] .ProseMirror')).toHaveText(
        'Sanded to 240 grit.'
      )
      for (const control of await drawer.locator('input:not([type="hidden"]), textarea').all()) {
        expect(await control.inputValue()).not.toContain('<p>')
      }

      // WHEN: Camille changes only the title and saves — every other control
      // goes back as the drawer loaded it (Save stays off until something changes)
      await drawer.getByRole('textbox', { name: 'title' }).fill('Oak worktop sample, oiled')
      const saved = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          response.url().includes(`/api/tables/specimens/records/${specimenId}`)
      )
      await drawer.getByRole('button', { name: 'Save' }).click()

      // THEN: the write is accepted, the drawer closes, and still nothing was refused
      const answer = await saved
      expect(answer.status(), await answer.text()).toBe(200)
      await expect(drawer).toBeHidden()
      await api.settled()
      expect(api.refused()).toEqual([])

      // AND: the stored specimen holds the new title and kept every other value,
      // its site link included
      const read = await page.request.get(`/api/tables/specimens/records/${specimenId}`)
      const stored = ((await read.json()) as { fields: Readonly<Record<string, unknown>> }).fields
      expect(stored).toMatchObject({
        title: 'Oak worktop sample, oiled',
        quantity: 3,
        stars: 4,
        tags: ['Alpha'],
        priority: 'Medium',
        stage: 'Review',
      })
      expect(String(stored['site'])).toBe(String(siteId))
    }
  )

  // The drawer of a quote two site visits point at lists both under Site visits.
  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-013: a one-to-many field reads as the records pointing back at the record, named by their labels, with no control',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: quote DV-2026-0142 with two site visits pointing at it, and
      // quote DV-2026-0143 with a visit of its own
      await startServerWithSchema(quoteVisitsApp)
      await createAuthenticatedAdmin(ADMIN)
      const ids: string[] = []
      for (const reference of ['DV-2026-0142', 'DV-2026-0143']) {
        const quote = await page.request.post('/api/tables/quotes/records', {
          data: { fields: { reference } },
        })
        expect(quote.status()).toBe(201)
        ids.push(String(((await quote.json()) as { id: string | number }).id))
      }
      const [visitedId, otherId] = ids
      for (const [title, quote] of [
        ['Kitchen survey, 14 Oct', visitedId],
        ['Worktop template, 22 Oct', visitedId],
        ['Façade survey, 20 Oct', otherId],
      ] as const) {
        const visit = await page.request.post('/api/tables/site_visits/records', {
          data: { fields: { title, quote: Number(quote) } },
        })
        expect(visit.status()).toBe(201)
      }

      // WHEN: Camille opens DV-2026-0142 in its derived drawer
      await page.goto(`/quotes?record=${String(visitedId)}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer.getByRole('textbox', { name: 'Reference', exact: true })).toHaveValue(
        'DV-2026-0142'
      )

      // THEN: the Site visits field itself — not only the "Linked from" list
      // the drawer draws beneath it — names both visits of this quote
      await expect(drawer).toContainText('Site visits')
      const field = drawer.locator('[data-field="site_visits"]')
      await expect(field).toContainText('Kitchen survey, 14 Oct')
      await expect(field).toContainText('Worktop template, 22 Oct')

      // AND: not the visit of the other quote
      await expect(field).not.toContainText('Façade survey, 20 Oct')

      // AND: it is read-only — the links live on the visits, so the drawer
      // offers no control that would write them from the quote
      await expect(drawer.locator('[name="site_visits"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-014: a currency amount reads with its currency symbol and the page’s digit grouping, and saves as a plain number',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: quote DV-2026-0142 at 12 480 euros, on an English (UK) page
      await startServerWithSchema(quoteDocumentsApp('en-GB'))
      await createAuthenticatedAdmin(ADMIN)
      const { drawer, id } = await openQuote(page)

      // THEN: the amount is a text box flanked by the euro sign, grouped as the page reads numbers
      const field = drawer.locator('[data-field="amount"]')
      await expect(field.locator('[data-slot="input-group-addon"]')).toHaveText('€')
      const amount = field.getByRole('textbox', { name: 'Amount' })
      await expect(amount).toHaveValue('12,480')
      await expect(amount).toHaveAttribute('inputmode', 'decimal')

      // WHEN: Camille types the revised amount, grouped as she reads it, and saves
      await amount.fill('9,450.50')
      const saved = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          response.url().includes(`/api/tables/quotes/records/${id}`)
      )
      await drawer.getByRole('button', { name: 'Save' }).click()
      expect((await saved).status()).toBe(200)

      // THEN: the records API stores the number, not the grouped text
      const read = await page.request.get(`/api/tables/quotes/records/${id}`)
      const { fields } = (await read.json()) as { fields: { amount: number } }
      expect(fields.amount).toBe(9450.5)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-015: an attachment is a drop zone naming what its bucket accepts, never the browser’s bare file input, and a file chosen through it is stored on the record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: quote DV-2026-0142 with no documents, its bucket taking PDF and images up to 20 MB
      await startServerWithSchema(quoteDocumentsApp('en-GB'))
      await createAuthenticatedAdmin(ADMIN)
      const { drawer, id } = await openQuote(page)
      const field = drawer.locator('[data-field="files"]')

      // THEN: the field is a drop zone that says what it takes, in words a reader knows
      const zone = field.locator('[data-slot="file-drop-zone"]')
      await expect(zone).toBeVisible()
      await expect(zone).toContainText('Drop files or browse')
      await expect(zone).toContainText('PDF')
      await expect(zone).toContainText('20 MB')
      await expect(zone).not.toContainText('application/pdf')

      // AND: the browser's own file input is not what the reader sees
      await expect(field.locator('input[type="file"]')).toBeHidden()

      // WHEN: Camille browses for the signed quote and saves
      const chooser = page.waitForEvent('filechooser')
      await zone.getByRole('button', { name: 'browse' }).click()
      await (
        await chooser
      ).setFiles({
        name: 'DV-2026-0142-signe.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n'),
      })
      await expect(field).toContainText('DV-2026-0142-signe.pdf')
      const saved = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          response.url().includes(`/api/tables/quotes/records/${id}`)
      )
      await drawer.getByRole('button', { name: 'Save' }).click()
      expect((await saved).status()).toBe(200)

      // THEN: the quote holds the document
      const read = await page.request.get(`/api/tables/quotes/records/${id}`)
      expect(await read.text()).toContain('DV-2026-0142-signe.pdf')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-016: a many-to-one link is drawn as a picker — its box holds the linked record’s name beside a button that lists the records — and the record chosen is saved',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: two clients, and quote DV-2026-0142 made out to the first
      await startServerWithSchema(quoteDocumentsApp('en-GB'))
      await createAuthenticatedAdmin(ADMIN)
      const ids: string[] = []
      for (const name of ['Lefèvre, Julien', 'SCI Les Tilleuls']) {
        const client = await page.request.post('/api/tables/clients/records', {
          data: { fields: { name } },
        })
        expect(client.status()).toBe(201)
        ids.push(String(((await client.json()) as { id: string | number }).id))
      }
      const [lefevre, tilleuls] = ids
      const created = await page.request.post('/api/tables/quotes/records', {
        data: { fields: { quote: 'DV-2026-0142', amount: 12_480, client: Number(lefevre) } },
      })
      const id = String(((await created.json()) as { id: string | number }).id)
      await page.goto(`/quotes?record=${id}`)
      const drawer = page.getByRole('dialog')

      // THEN: the client is a picker holding the linked client's name, not a bare text box
      const picker = drawer.getByRole('combobox', { name: 'Client' })
      await expect(picker).toHaveValue('Lefèvre, Julien')
      await expect(picker.locator('xpath=ancestor::*[@data-slot="input-group"][1]')).toBeVisible()

      // WHEN: Camille opens the list from the picker's own button, without typing
      await drawer.getByRole('button', { name: 'Show Client options' }).click()

      // THEN: the clients are listed, and she picks the other one
      await expect(page.getByRole('option', { name: 'Lefèvre, Julien' })).toBeVisible()
      await page.getByRole('option', { name: 'SCI Les Tilleuls' }).click()
      await expect(picker).toHaveValue('SCI Les Tilleuls')

      // WHEN: she saves
      const saved = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          response.url().includes(`/api/tables/quotes/records/${id}`)
      )
      await drawer.getByRole('button', { name: 'Save' }).click()
      expect((await saved).status()).toBe(200)

      // THEN: the quote links the chosen client
      const read = await page.request.get(`/api/tables/quotes/records/${id}`)
      const { fields } = (await read.json()) as { fields: { client: unknown } }
      expect(JSON.stringify(fields.client)).toContain(String(tilleuls))
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-017: a date reads and is typed in the page’s own date format, and saves as the calendar day',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: quote DV-2026-0142 sent on 14 October 2026, on an English (UK) page
      await startServerWithSchema(quoteDocumentsApp('en-GB'))
      await createAuthenticatedAdmin(ADMIN)
      const created = await page.request.post('/api/tables/quotes/records', {
        data: { fields: { quote: 'DV-2026-0142', sent: '2026-10-14' } },
      })
      const id = String(((await created.json()) as { id: string | number }).id)
      await page.goto(`/quotes?record=${id}`)
      const drawer = page.getByRole('dialog')

      // THEN: the day reads day first, as the page writes dates — never month first
      const sent = drawer.getByRole('textbox', { name: 'Sent', exact: true })
      await expect(sent).toHaveValue('14/10/2026')

      // WHEN: Camille types the day she actually sent it, the way she reads dates, and saves
      await sent.fill('21/10/2026')
      const saved = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          response.url().includes(`/api/tables/quotes/records/${id}`)
      )
      await drawer.getByRole('button', { name: 'Save' }).click()
      expect((await saved).status()).toBe(200)

      // THEN: the quote holds 21 October, not 10 September of a twenty-first month
      const read = await page.request.get(`/api/tables/quotes/records/${id}`)
      const { fields } = (await read.json()) as { fields: { sent: string } }
      expect(fields.sent.slice(0, 10)).toBe('2026-10-21')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-018: a record’s stored files are listed in its sheet and kept when another field is saved',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: quote DV-2026-0142 holding its signed PDF, uploaded through the files API
      await startServerWithSchema(quoteDocumentsApp('en-GB'))
      await createAuthenticatedAdmin(ADMIN)
      const { drawer, id } = await openQuote(page)
      const field = drawer.locator('[data-field="files"]')
      const chooser = page.waitForEvent('filechooser')
      await field.getByRole('button', { name: 'browse' }).click()
      await (
        await chooser
      ).setFiles({
        name: 'DV-2026-0142-signe.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\n%%EOF\n'),
      })
      await drawer.getByRole('button', { name: 'Save' }).click()
      await expect(drawer).toBeHidden()

      // WHEN: Camille opens the quote again
      await page.goto(`/quotes?record=${id}`)
      const reopened = page.getByRole('dialog').locator('[data-field="files"]')

      // THEN: the stored file is listed in the sheet
      await expect(reopened).toContainText('DV-2026-0142-signe.pdf')

      // WHEN: she changes only the amount and saves
      await page.getByRole('dialog').getByRole('textbox', { name: 'Amount' }).fill('9,450')
      const saved = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          response.url().includes(`/api/tables/quotes/records/${id}`)
      )
      await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
      expect((await saved).status()).toBe(200)

      // THEN: the quote still holds the document
      const read = await page.request.get(`/api/tables/quotes/records/${id}`)
      expect(await read.text()).toContain('DV-2026-0142-signe.pdf')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-019: a save the records API refuses as not found says the record cannot be changed, never that the reader is offline',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: quote DV-2026-0142 open in its sheet
      await startServerWithSchema(quoteDocumentsApp('en-GB'))
      await createAuthenticatedAdmin(ADMIN)
      const { drawer, id } = await openQuote(page)

      // AND: the records API refuses her save as it refuses a record she may not change:
      // not found — whether her role lost the right or the record is gone meanwhile
      await page.route(`**/api/tables/quotes/records/${id}`, (route) =>
        route.request().method() === 'PATCH'
          ? route.fulfill({
              status: 404,
              contentType: 'application/json',
              body: JSON.stringify({
                success: false,
                error: 'Not Found',
                message: 'Resource not found',
                code: 'NOT_FOUND',
              }),
            })
          : route.continue()
      )

      // WHEN: Camille edits the amount and saves
      await drawer.getByRole('textbox', { name: 'Amount' }).fill('9,450')
      const refused = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          response.url().includes(`/api/tables/quotes/records/${id}`)
      )
      await drawer.getByRole('button', { name: 'Save' }).click()
      expect((await refused).status()).toBe(404)

      // THEN: the sheet says the record cannot be changed, and stays open
      await expect(
        page.getByText('You can’t change this record, or it no longer exists.')
      ).toBeVisible()
      await expect(drawer).toBeVisible()

      // AND: nothing claims a lost connection or a bare failure
      await expect(page.getByText(/offline/i)).toHaveCount(0)
      await expect(page.getByText('Operation failed', { exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-039: a save whose connection is lost keeps the sheet open with what was typed, says in view of its Save that the change was not saved, and goes through when saved again',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin }) => {
      // GIVEN: the Lefèvre kitchen job in its sheet, retitled, then read down to
      // its last fields, so that its first ones are out of sight
      const { drawer, jobId } = await openKitchenJob({
        page,
        startServerWithSchema,
        signUp,
        createAuthenticatedAdmin,
      })
      const title = drawer.getByRole('textbox', { name: 'Title', exact: true })
      await title.fill('Lefèvre kitchen, rue Voltaire')
      await drawer.getByRole('button', { name: 'Remove Plomberie Morel' }).scrollIntoViewIfNeeded()
      await expect(title).not.toBeInViewport()

      // WHEN: the connection is lost, and Camille saves
      await page.context().setOffline(true)
      const save = drawer.getByRole('button', { name: 'Save', exact: true })
      await save.click()

      // THEN: the sheet says so where she is looking, once
      const said = drawer.getByRole('alert')
      await expect(said).toHaveText('Your change was not saved: the connection was lost.')
      await expect(said).toBeInViewport()

      // AND: it is still open, with what she typed
      await expect(title).toHaveValue('Lefèvre kitchen, rue Voltaire')

      // WHEN: the connection is back, and she saves again
      await page.context().setOffline(false)
      const job = await saveAndRead(page, drawer, jobId)

      // THEN: the job has its new title
      expect(job['title']).toBe('Lefèvre kitchen, rue Voltaire')
    }
  )

  // Each link list a save sends REPLACES the record's links. Sent whole, an untouched list would
  // rewrite the links the drawer had loaded, so a link made from the other side meanwhile — which
  // leaves the job's own row as it was — would be taken off by a save that never touched the list.

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-020: a save leaves a link list the reader did not touch out of the write, so a link made meanwhile from the linked record’s side survives it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin }) => {
      // GIVEN: the Lefèvre kitchen job open in its drawer, linked to the
      // carpentry and plumbing crews
      const { drawer, jobId, crewIds } = await openKitchenJob({
        page,
        startServerWithSchema,
        signUp,
        createAuthenticatedAdmin,
      })
      await expect(drawer.getByRole('button', { name: 'Remove Plomberie Morel' })).toBeVisible()

      // AND: while the drawer is open, the electricians' crew record is linked
      // to the job from its own side — the job's row is not written
      const fromCrewSide = await page.request.patch(`/api/tables/crews/records/${crewIds[2]}`, {
        data: { fields: { jobs: [jobId] } },
      })
      expect(fromCrewSide.ok(), await fromCrewSide.text()).toBe(true)
      const linkedMeanwhile = await page.request.get(`/api/tables/jobs/records/${jobId}`)
      const before = (await linkedMeanwhile.json()) as { fields: { crews: readonly string[] } }
      expect([...before.fields.crews].map(String).toSorted()).toEqual([...crewIds].toSorted())

      // WHEN: Camille changes only the title and saves
      await drawer
        .getByRole('textbox', { name: 'Title', exact: true })
        .fill('Lefèvre kitchen, rue Nationale — phase 2')
      const sent = page.waitForRequest(
        (request) =>
          request.method() === 'PATCH' &&
          request.url().includes(`/api/tables/jobs/records/${jobId}`)
      )
      const job = await saveAndRead(page, drawer, jobId)

      // THEN: the save sends the title and leaves the crews out
      const body = (await sent).postDataJSON() as Readonly<Record<string, unknown>> & {
        readonly fields?: Readonly<Record<string, unknown>>
      }
      const fields = body.fields ?? body
      expect(fields['title']).toBe('Lefèvre kitchen, rue Nationale — phase 2')
      expect(fields).not.toHaveProperty('crews')

      // AND: the job keeps all three crews, the electricians linked meanwhile included
      expect(job['title']).toBe('Lefèvre kitchen, rue Nationale — phase 2')
      expect([...(job['crews'] as readonly string[])].map(String).toSorted()).toEqual(
        [...crewIds].toSorted()
      )
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-021: a link list the reader did change is still sent as the whole set the drawer keeps, so the link taken off is removed by the same write',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin }) => {
      // GIVEN: the Lefèvre kitchen job open in its drawer, linked to the
      // carpentry and plumbing crews
      const { drawer, jobId, crewIds } = await openKitchenJob({
        page,
        startServerWithSchema,
        signUp,
        createAuthenticatedAdmin,
      })

      // WHEN: Camille removes the plumbers and saves
      await drawer.getByRole('button', { name: 'Remove Plomberie Morel' }).click()
      await expect(drawer.getByRole('button', { name: 'Remove Plomberie Morel' })).toHaveCount(0)
      const sent = page.waitForRequest(
        (request) =>
          request.method() === 'PATCH' &&
          request.url().includes(`/api/tables/jobs/records/${jobId}`)
      )
      const job = await saveAndRead(page, drawer, jobId)

      // THEN: the save sends the crews as the whole set kept, replacing the job's crews
      const body = (await sent).postDataJSON() as Readonly<Record<string, unknown>> & {
        readonly fields?: Readonly<Record<string, unknown>>
      }
      const fields = body.fields ?? body
      expect(body['linkLists']).toBe('replace')
      expect((fields['crews'] as readonly unknown[]).map(String)).toEqual([crewIds[0]])

      // AND: the job is linked to the carpenters alone
      expect([...(job['crews'] as readonly string[])].map(String)).toEqual([crewIds[0]])
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-REGRESSION: a planner opens a kitchen job and edits each of its fields with the control its type calls for',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      signUp,
      signIn,
      createAuthenticatedAdmin,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedMember,
    }) => {
      let opened: Booted | undefined
      const job = (): Booted => {
        if (opened === undefined) throw new Error('the kitchen job is not open')
        return opened
      }

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-001: the rating is the rating scale', async () => {
        opened = await openKitchenJob({
          page,
          startServerWithSchema,
          signUp,
          createAuthenticatedAdmin,
        })
        const rating = job().drawer.getByRole('radiogroup', { name: 'Client rating' })
        await expect(rating.getByRole('radio', { name: '3 of 5' })).toHaveAttribute(
          'aria-checked',
          'true'
        )
        await rating.getByRole('radio', { name: '4 of 5' }).click()
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-002: the multi-select is a checkbox per option', async () => {
        const trades = job().drawer.getByRole('group', { name: 'Trades' })
        await expect(trades.getByRole('checkbox', { name: 'Carpentry' })).toBeChecked()
        await trades.getByRole('checkbox', { name: 'Electrical' }).check()
        await trades.getByRole('checkbox', { name: 'Plumbing' }).uncheck()
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-003: the user is a choice of accounts named', async () => {
        const owner = ownerControl(job().drawer)
        await expect(job().drawer.locator('input[name="owner"]')).toHaveValue(job().camilleId)
        await owner.click()
        await owner.page().getByRole('listbox').getByRole('option', { name: 'Hugo Renard' }).click()
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-004: the date-time reads the field’s zone', async () => {
        const startsAt = job().drawer.getByLabel('Starts at', { exact: true })
        await expect(startsAt).toHaveAttribute('type', 'datetime-local')
        await expect(startsAt).toHaveValue('2026-10-21T09:30')
        await startsAt.fill('2026-10-21T14:00')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-005: the rich text is the rich-text editor', async () => {
        const editor = job().drawer.locator('[data-rich-text-field="brief"] .ProseMirror')
        await expect(editor.locator('strong')).toHaveText('10 cm')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-022: the rich-text body is the one text box, named by its label', async () => {
        const brief = job().drawer.getByRole('textbox', { name: 'Brief', exact: true })
        await expect(brief).toHaveCount(1)
        await expect(brief).toHaveAttribute('contenteditable', 'true')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-006: the code value is the code editor', async () => {
        const cutList = job()
          .drawer.locator('label')
          .filter({ hasText: 'Cut list' })
          .locator('.cm-editor')
        await expect(cutList.locator('.cm-line')).toHaveCount(3)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-028: the code editor is a text box named by its label, and axe finds no unnamed input', async () => {
        const cutList = job().drawer.getByRole('textbox', { name: 'Cut list' })
        await expect(cutList).toBeVisible()
        await expect(cutList).toContainText('length: 3200')
        const audit = await new AxeBuilder({ page })
          .include('[role="dialog"]')
          .withRules(['aria-input-field-name'])
          .analyze()
        expect(
          audit.violations.map(
            (violation) =>
              `${violation.id} at ${violation.nodes.map((node) => String(node.target)).join(', ')}`
          )
        ).toEqual([])
        await expectSheetPassesWcag(page)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-007: invalid JSON is refused before saving', async () => {
        const siteData = job().drawer.getByRole('textbox', { name: 'Site data' })
        await siteData.fill('{ "floor": ')
        await job().drawer.getByRole('button', { name: 'Save' }).click()
        await expect(siteData).toHaveAttribute('aria-invalid', 'true')
        await siteData.fill('{ "floor": "tiles", "access": "lift" }')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-008: the colour is a colour input', async () => {
        const worktop = job().drawer.getByLabel('Worktop colour', { exact: true })
        await expect(worktop).toHaveAttribute('type', 'color')
        await worktop.fill('#16a34a')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-009: the duration reads hours and minutes', async () => {
        const effort = job().drawer.getByRole('textbox', { name: 'Effort' })
        await expect(effort).toHaveValue('1:30')
        await effort.fill('2:15')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-010: the crews are chips and a picker', async () => {
        await job().drawer.getByRole('button', { name: 'Remove Plomberie Morel' }).click()
        const picker = job().drawer.getByRole('combobox', { name: 'Crews' })
        await picker.click()
        await picker.fill('Élec')
        await page.getByRole('option', { name: 'Électricité Caron' }).click()
        const saved = await saveAndRead(page, job().drawer, job().jobId)
        expect(saved).toMatchObject({
          stars: 4,
          owner: job().hugoId,
          site_data: { floor: 'tiles', access: 'lift' },
          worktop: '#16a34a',
        })
        expect([...(saved['crews'] as readonly string[])].toSorted()).toEqual(
          [job().crewIds[0], job().crewIds[2]].toSorted()
        )
        expect(await effortShown(page)).toBe('2:15')
        expect([...(saved['trades'] as readonly string[])].toSorted()).toEqual([
          'Carpentry',
          'Electrical',
        ])
        expect(instantOf(saved['starts_at']).toISOString()).toBe('2026-10-21T12:00:00.000Z')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-021: a changed crew list is sent as the whole set kept', async () => {
        await page.goto(`/jobs?record=${job().jobId}`)
        const drawer = page.getByRole('dialog')
        await drawer.getByRole('button', { name: 'Remove Électricité Caron' }).click()
        const sent = page.waitForRequest(
          (request) =>
            request.method() === 'PATCH' &&
            request.url().includes(`/api/tables/jobs/records/${job().jobId}`)
        )
        const saved = await saveAndRead(page, drawer, job().jobId)
        const body = (await sent).postDataJSON() as Readonly<Record<string, unknown>>
        expect(body['linkLists']).toBe('replace')
        expect((body['crews'] as readonly unknown[]).map(String)).toEqual([job().crewIds[0]])
        expect([...(saved['crews'] as readonly string[])].map(String)).toEqual([job().crewIds[0]])
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-039: a save whose connection is lost is said in view of the Save, keeps what was typed, and goes through when saved again', async () => {
        await page.goto(`/jobs?record=${job().jobId}`)
        const drawer = page.getByRole('dialog')
        const title = drawer.getByRole('textbox', { name: 'Title', exact: true })
        await title.fill('Lefèvre kitchen, rue Voltaire')
        await drawer
          .getByRole('button', { name: 'Remove Menuiserie Duval' })
          .scrollIntoViewIfNeeded()
        await expect(title).not.toBeInViewport()
        await page.context().setOffline(true)
        await drawer.getByRole('button', { name: 'Save', exact: true }).click()
        const said = drawer.getByRole('alert')
        await expect(said).toHaveText('Your change was not saved: the connection was lost.')
        await expect(said).toBeInViewport()
        await expect(title).toHaveValue('Lefèvre kitchen, rue Voltaire')
        await page.context().setOffline(false)
        const saved = await saveAndRead(page, drawer, job().jobId)
        expect(saved['title']).toBe('Lefèvre kitchen, rue Voltaire')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-020: an untouched crew list is left out, so a crew linked meanwhile survives', async () => {
        await page.goto(`/jobs?record=${job().jobId}`)
        const drawer = page.getByRole('dialog')
        await expect(drawer.getByRole('button', { name: 'Remove Menuiserie Duval' })).toBeVisible()
        const fromCrewSide = await page.request.patch(
          `/api/tables/crews/records/${job().crewIds[2]}`,
          { data: { fields: { jobs: [job().jobId] } } }
        )
        expect(fromCrewSide.ok(), await fromCrewSide.text()).toBe(true)
        await drawer
          .getByRole('textbox', { name: 'Title', exact: true })
          .fill('Lefèvre kitchen, rue Nationale — phase 2')
        const sent = page.waitForRequest(
          (request) =>
            request.method() === 'PATCH' &&
            request.url().includes(`/api/tables/jobs/records/${job().jobId}`)
        )
        const saved = await saveAndRead(page, drawer, job().jobId)
        const body = (await sent).postDataJSON() as Readonly<Record<string, unknown>>
        expect(body['title']).toBe('Lefèvre kitchen, rue Nationale — phase 2')
        expect(body).not.toHaveProperty('crews')
        expect([...(saved['crews'] as readonly string[])].map(String).toSorted()).toEqual(
          [job().crewIds[0], job().crewIds[2]].toSorted()
        )
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-034: a user field finds an account past the first twenty by the name typed, and saves it', async () => {
        const zoeId = await seedAtelierNordPeople(executeQuery)
        await page.goto(`/jobs?record=${job().jobId}`)
        const drawer = page.getByRole('dialog')
        await expect(drawer.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
          'Lefèvre kitchen, rue Nationale — phase 2'
        )
        await ownerControl(drawer).click()
        await page.keyboard.type('Vasseur')
        const zoe = page.getByRole('option', { name: 'Zoé Vasseur' })
        await expect(zoe).toBeVisible()
        await zoe.click()
        const saved = await saveAndRead(page, drawer, job().jobId)
        expect(saved['owner']).toBe(zoeId)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-035: a one-person field is a button named by its field and its person, opened, searched and picked from the keyboard, or nobody', async () => {
        await page.goto(`/jobs?record=${job().jobId}`)
        const drawer = page.getByRole('dialog')
        await expect(drawer.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
          'Lefèvre kitchen, rue Nationale — phase 2'
        )
        const trigger = drawer.getByRole('button', { name: 'Owner, Zoé Vasseur', exact: true })
        await expect(trigger).toHaveAttribute('aria-haspopup', 'dialog')
        await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        await expect(trigger).toHaveAttribute('aria-controls', /\S/)
        const popupId = (await trigger.getAttribute('aria-controls')) ?? ''
        await trigger.focus()
        await page.keyboard.press('Enter')
        await expect(trigger).toHaveAttribute('aria-expanded', 'true')
        const search = page.locator(`[id="${popupId}"]`).getByRole('combobox')
        await expect(search).toBeFocused()
        const list = page.locator(`[id="${(await search.getAttribute('aria-controls')) ?? ''}"]`)
        await expect(list).toHaveAttribute('role', 'listbox')
        // Zoé sorts past the first twenty: her name finds her
        await page.keyboard.type('Vasseur')
        await expect(list.getByRole('option', { name: 'Zoé Vasseur' })).toHaveAttribute(
          'aria-selected',
          'true'
        )
        await page.keyboard.press('Escape')
        await expect(trigger).toBeFocused()
        await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        await page.keyboard.press('Enter')
        await expect(search).toBeFocused()
        await page.keyboard.type('Hugo')
        const hugoOption = list.getByRole('option', { name: 'Hugo Renard' })
        await expect(hugoOption).toBeVisible()
        await page.keyboard.press('ArrowDown')
        const hugoOptionId = await hugoOption.getAttribute('id')
        await expect(search).toHaveAttribute('aria-activedescendant', String(hugoOptionId))
        await page.keyboard.press('Enter')
        const handedOver = drawer.getByRole('button', { name: 'Owner, Hugo Renard', exact: true })
        await expect(handedOver).toBeFocused()
        await expect(page.locator(`[id="${popupId}"]`)).toBeHidden()
        const saved = await saveAndRead(page, drawer, job().jobId)
        expect(saved['owner']).toBe(job().hugoId)
        const created = await page.request.post('/api/tables/jobs/records', {
          data: { fields: { title: 'Moreau bathroom, quai Gambetta' } },
        })
        expect(created.status(), await created.text()).toBe(201)
        const unownedId = String(((await created.json()) as { id: string | number }).id)
        await page.goto(`/jobs?record=${unownedId}`)
        const unowned = page.getByRole('dialog')
        await expect(unowned.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
          'Moreau bathroom, quai Gambetta'
        )
        await expect(
          unowned.getByRole('button', { name: 'Owner, nobody', exact: true })
        ).toHaveAttribute('aria-haspopup', 'dialog')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-011: read-only fields have no control and the AI value is marked', async () => {
        // Another app on the same database: its rows go first (populated-drop gate).
        await emptyAppTables(executeQuery)
        // Its own table ids, so no table is read as a rename of the last app's.
        await startServerWithSchema(withTableIdsFrom(quotesApp, 10), { useAi: false })
        await createAuthenticatedAdmin({ ...ADMIN, email: 'camille.quotes@atelier-nord.example' })
        const created = await page.request.post('/api/tables/quotes/records', {
          data: { fields: { client: 'Lefèvre, Julien', amount: 12_480, notes: 'Oak kitchen.' } },
        })
        const quoteId = String(((await created.json()) as { id: string | number }).id)
        await executeQuery(`UPDATE quotes SET summary = '${QUOTE_SUMMARY}' WHERE id = ${quoteId}`)
        await page.goto(`/quotes?record=${quoteId}`)
        const drawer = page.getByRole('dialog')
        await expect(drawer).toContainText(QUOTE_SUMMARY)
        await expect(
          drawer.locator('[name="vat"], [name="summary"], [name="created_at"]')
        ).toHaveCount(0)
        await expect(drawer.getByText('AI', { exact: true })).toHaveCount(1)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-012: the every-type table opens and saves with only its title changed, with no refused request', async () => {
        // Another app on the same database: its rows go first (populated-drop gate).
        await emptyAppTables(executeQuery)
        // Its own table ids, so no table is read as a rename of the last app's.
        await startServerWithSchema(withTableIdsFrom(everyTypeApp, 20), { useAi: false })
        await createAuthenticatedAdmin({
          ...ADMIN,
          email: 'camille.specimens@atelier-nord.example',
        })
        const specimen = await page.request.post('/api/tables/specimens/records', {
          data: {
            fields: { title: 'Oak worktop sample', body: '<p>Sanded to <em>240 grit</em>.</p>' },
          },
        })
        const specimenId = ((await specimen.json()) as { id: string | number }).id
        const api = watchApiRequests(page)
        await page.goto(`/specimens?record=${specimenId}`)
        const drawer = page.getByRole('dialog')
        await expect(drawer.locator('[data-rich-text-field="body"] .ProseMirror')).toHaveText(
          'Sanded to 240 grit.'
        )
        await api.settled()
        expect(api.refused()).toEqual([])
        await drawer.getByRole('textbox', { name: 'title' }).fill('Oak worktop sample, oiled')
        const saved = page.waitForResponse(
          (response) =>
            response.request().method() === 'PATCH' &&
            response.url().includes(`/api/tables/specimens/records/${specimenId}`)
        )
        await drawer.getByRole('button', { name: 'Save' }).click()
        const answer = await saved
        expect(answer.status(), await answer.text()).toBe(200)
        await expect(drawer).toBeHidden()
        await api.settled()
        expect(api.refused()).toEqual([])
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-013: a one-to-many field reads as the records pointing back, named by their labels, with no control', async () => {
        // Another app on the same database: its rows go first (populated-drop gate).
        await emptyAppTables(executeQuery)
        // Its own table ids, so no table is read as a rename of the last app's.
        await startServerWithSchema(withTableIdsFrom(quoteVisitsApp, 40))
        await createAuthenticatedAdmin({ ...ADMIN, email: 'camille.visits@atelier-nord.example' })
        const ids: string[] = []
        for (const reference of ['DV-2026-0142', 'DV-2026-0143']) {
          const quote = await page.request.post('/api/tables/quotes/records', {
            data: { fields: { reference } },
          })
          expect(quote.status()).toBe(201)
          ids.push(String(((await quote.json()) as { id: string | number }).id))
        }
        const [visitedId, otherId] = ids
        for (const [title, quote] of [
          ['Kitchen survey, 14 Oct', visitedId],
          ['Worktop template, 22 Oct', visitedId],
          ['Façade survey, 20 Oct', otherId],
        ] as const) {
          const visit = await page.request.post('/api/tables/site_visits/records', {
            data: { fields: { title, quote: Number(quote) } },
          })
          expect(visit.status()).toBe(201)
        }
        await page.goto(`/quotes?record=${String(visitedId)}`)
        const drawer = page.getByRole('dialog')
        await expect(drawer.getByRole('textbox', { name: 'Reference', exact: true })).toHaveValue(
          'DV-2026-0142'
        )
        const field = drawer.locator('[data-field="site_visits"]')
        await expect(field).toContainText('Kitchen survey, 14 Oct')
        await expect(field).toContainText('Worktop template, 22 Oct')
        await expect(field).not.toContainText('Façade survey, 20 Oct')
        await expect(drawer.locator('[name="site_visits"]')).toHaveCount(0)
      })

      let quoteId = ''

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-014: the amount reads with its sign and grouping, and saves as a number', async () => {
        // Another quotes table than the last app's: a database of its own.
        await startServerWithSchema(quoteDocumentsApp('en-GB'), { freshDatabase: true })
        await createAuthenticatedAdmin({
          ...ADMIN,
          email: 'camille.documents@atelier-nord.example',
        })
        const { drawer, id } = await openQuote(page)
        quoteId = id
        const field = drawer.locator('[data-field="amount"]')
        await expect(field.locator('[data-slot="input-group-addon"]')).toHaveText('€')
        const amount = field.getByRole('textbox', { name: 'Amount' })
        await expect(amount).toHaveValue('12,480')
        await amount.fill('9,450.50')
        const saved = page.waitForResponse(
          (response) =>
            response.request().method() === 'PATCH' &&
            response.url().includes(`/api/tables/quotes/records/${id}`)
        )
        await drawer.getByRole('button', { name: 'Save' }).click()
        expect((await saved).status()).toBe(200)
        const read = await page.request.get(`/api/tables/quotes/records/${id}`)
        expect(((await read.json()) as { fields: { amount: number } }).fields.amount).toBe(9450.5)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-015: the attachment is a drop zone in words, and a chosen file is stored', async () => {
        await page.goto(`/quotes?record=${quoteId}`)
        const drawer = page.getByRole('dialog')
        const field = drawer.locator('[data-field="files"]')
        const zone = field.locator('[data-slot="file-drop-zone"]')
        await expect(zone).toContainText('Drop files or browse')
        await expect(zone).toContainText('20 MB')
        await expect(zone).not.toContainText('application/pdf')
        await expect(field.locator('input[type="file"]')).toBeHidden()
        const chooser = page.waitForEvent('filechooser')
        await zone.getByRole('button', { name: 'browse' }).click()
        await (
          await chooser
        ).setFiles({
          name: 'DV-2026-0142-signe.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n'),
        })
        await expect(field).toContainText('DV-2026-0142-signe.pdf')
        const saved = page.waitForResponse(
          (response) =>
            response.request().method() === 'PATCH' &&
            response.url().includes(`/api/tables/quotes/records/${quoteId}`)
        )
        await drawer.getByRole('button', { name: 'Save' }).click()
        expect((await saved).status()).toBe(200)
        const read = await page.request.get(`/api/tables/quotes/records/${quoteId}`)
        expect(await read.text()).toContain('DV-2026-0142-signe.pdf')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-018: the stored file is listed on reopen and kept by another save', async () => {
        await page.goto(`/quotes?record=${quoteId}`)
        const drawer = page.getByRole('dialog')
        await expect(drawer.locator('[data-field="files"]')).toContainText('DV-2026-0142-signe.pdf')
        await drawer.getByRole('textbox', { name: 'Amount' }).fill('9,450')
        const saved = page.waitForResponse(
          (response) =>
            response.request().method() === 'PATCH' &&
            response.url().includes(`/api/tables/quotes/records/${quoteId}`)
        )
        await drawer.getByRole('button', { name: 'Save' }).click()
        expect((await saved).status()).toBe(200)
        const read = await page.request.get(`/api/tables/quotes/records/${quoteId}`)
        expect(await read.text()).toContain('DV-2026-0142-signe.pdf')
      })

      let tilleuls = ''

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-016: the link picker lists the records from its own button', async () => {
        const clientIds: string[] = []
        for (const name of ['Lefèvre, Julien', 'SCI Les Tilleuls']) {
          const client = await page.request.post('/api/tables/clients/records', {
            data: { fields: { name } },
          })
          expect(client.status()).toBe(201)
          clientIds.push(String(((await client.json()) as { id: string | number }).id))
        }
        tilleuls = String(clientIds[1])
        const linked = await page.request.patch(`/api/tables/quotes/records/${quoteId}`, {
          data: { client: Number(clientIds[0]), sent: '2026-10-14' },
        })
        expect(linked.status(), await linked.text()).toBe(200)
        await page.goto(`/quotes?record=${quoteId}`)
        const drawer = page.getByRole('dialog')
        const picker = drawer.getByRole('combobox', { name: 'Client' })
        await expect(picker).toHaveValue('Lefèvre, Julien')
        await drawer.getByRole('button', { name: 'Show Client options' }).click()
        await page.getByRole('option', { name: 'SCI Les Tilleuls' }).click()
        await expect(picker).toHaveValue('SCI Les Tilleuls')
        const saved = page.waitForResponse(
          (response) =>
            response.request().method() === 'PATCH' &&
            response.url().includes(`/api/tables/quotes/records/${quoteId}`)
        )
        await drawer.getByRole('button', { name: 'Save' }).click()
        expect((await saved).status()).toBe(200)
        const read = await page.request.get(`/api/tables/quotes/records/${quoteId}`)
        const { fields } = (await read.json()) as { fields: { client: unknown } }
        expect(JSON.stringify(fields.client)).toContain(tilleuls)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-017: the date reads and is typed in the page’s format', async () => {
        await page.goto(`/quotes?record=${quoteId}`)
        const drawer = page.getByRole('dialog')
        const sent = drawer.getByRole('textbox', { name: 'Sent', exact: true })
        await expect(sent).toHaveValue('14/10/2026')
        await sent.fill('21/10/2026')
        const saved = page.waitForResponse(
          (response) =>
            response.request().method() === 'PATCH' &&
            response.url().includes(`/api/tables/quotes/records/${quoteId}`)
        )
        await drawer.getByRole('button', { name: 'Save' }).click()
        expect((await saved).status()).toBe(200)
        const read = await page.request.get(`/api/tables/quotes/records/${quoteId}`)
        const { fields } = (await read.json()) as { fields: { sent: string } }
        expect(fields.sent.slice(0, 10)).toBe('2026-10-21')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-019: a save refused as not found says the record cannot be changed', async () => {
        await page.goto(`/quotes?record=${quoteId}`)
        const drawer = page.getByRole('dialog')
        await page.route(`**/api/tables/quotes/records/${quoteId}`, (route) =>
          route.request().method() === 'PATCH'
            ? route.fulfill({
                status: 404,
                contentType: 'application/json',
                body: JSON.stringify({ success: false, error: 'Not Found', code: 'NOT_FOUND' }),
              })
            : route.continue()
        )
        await drawer.getByRole('textbox', { name: 'Amount' }).fill('9,500')
        await drawer.getByRole('button', { name: 'Save' }).click()
        await expect(
          page.getByText('You can’t change this record, or it no longer exists.')
        ).toBeVisible()
        await expect(drawer).toBeVisible()
        await page.unroute(`**/api/tables/quotes/records/${quoteId}`)
      })

      let weeklySync: Awaited<ReturnType<typeof fileWeeklySync>> | undefined

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-023: a sheet shows the people a field holds by name, and saving the title sends nothing for them and keeps them', async () => {
        weeklySync = await fileWeeklySync({
          page,
          startServerWithSchema,
          createAuthenticatedUser,
          createAuthenticatedAdmin,
          fresh: true,
        })
        await expectPeopleNamedAndOnlyTheTitleSent(page, weeklySync)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-033: the people picker is named by the people it shows, and the open sheet passes axe at WCAG 2.1 A and AA', async () => {
        if (weeklySync === undefined) throw new Error('CONTROL-023 filed no weekly sync')
        await expectPickerNamedByItsPeople(page, weeklySync.noteId)
      })

      await test.step("APP-PAGES-RECORD-DRAWER-CONTROL-037: a several-people field's button names its field, then each of its people separated by a comma", async () => {
        if (weeklySync === undefined) throw new Error('CONTROL-023 filed no weekly sync')
        await page.goto(`/notes?record=${weeklySync.noteId}`)
        // The title was renamed by CONTROL-023's save; the people were kept.
        const picker = page.getByRole('dialog').getByRole('button', { name: /^Attendees, / })
        await expect(picker).toHaveAccessibleName('Attendees, Inès Moreau, Malo Garnier')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-024: a person is added and another taken off with the grid’s people picker, and the list is stored as ids', async () => {
        if (weeklySync === undefined) throw new Error('CONTROL-023 filed no weekly sync')
        await expectPeoplePickedThroughTheSheet(page, weeklySync)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-036: a several-people field is a button named by its field and its people, searched over a multi-selectable list from the keyboard, staying open on a pick', async () => {
        if (weeklySync === undefined) throw new Error('CONTROL-023 filed no weekly sync')
        await expectPeopleAddedFromTheKeyboard(page, weeklySync)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-025: a reader who may not change who attended sees them by name and keeps them on save', async () => {
        const filed = await fileWeeklySync({
          page,
          startServerWithSchema,
          createAuthenticatedUser,
          createAuthenticatedAdmin,
          fresh: true,
        })
        await createAuthenticatedMember(FITTER)
        await expectPeopleKeptForAReaderWhoMayNotChangeThem(page, filed)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-027: a read-only sheet lists a write-only field as a term and its detail, and passes the definition-list rule', async () => {
        await startServerWithSchema(suppliersApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const created = await page.request.post('/api/tables/suppliers/records', {
          data: { fields: { name: 'Bois du Nord', portal_password: 'oak-and-ash-2026' } },
        })
        expect(created.status(), await created.text()).toBe(201)
        const supplierId = String(((await created.json()) as { id: string | number }).id)
        await page.goto(`/suppliers?record=${supplierId}`)
        const sheet = page.getByRole('dialog')
        const details = sheet.locator('dl[data-component-type="description-list"]')
        await expect(details.getByRole('term').first()).toBeVisible()
        const strays = await details.evaluate((list) =>
          [...list.children]
            .filter((child) => {
              if (child.tagName === 'DT' || child.tagName === 'DD') return false
              if (child.tagName !== 'DIV') return true
              return [...child.children].some(
                (inner) => inner.tagName !== 'DT' && inner.tagName !== 'DD'
              )
            })
            .map((child) => child.outerHTML.slice(0, 120))
        )
        expect(strays).toEqual([])
        await expect(details.getByRole('term')).toHaveText(['Supplier', 'Portal password'])
        const password = details
          .getByRole('term')
          .filter({ hasText: /^Portal password$/ })
          .locator('xpath=following-sibling::dd[1]')
        await expect(password).toHaveText('Set')
        await expect(sheet).not.toContainText('oak-and-ash-2026')
        const audit = await new AxeBuilder({ page })
          .include('[role="dialog"]')
          .withRules(['definition-list', 'dlitem'])
          .analyze()
        expect(audit.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual(
          []
        )
        await expectSheetPassesWcag(page)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-031: a button run from the open sheet shows the new value without reopening it', async () => {
        await startServerWithSchema(closingApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const created = await page.request.post('/api/tables/jobs/records', {
          data: { fields: { title: 'Lefèvre kitchen, rue Nationale', status: 'Open' } },
        })
        expect(created.status(), await created.text()).toBe(201)
        const jobId = String(((await created.json()) as { id: string | number }).id)
        await page.goto(`/jobs?record=${jobId}`)
        const sheet = page.getByRole('dialog')
        await expect(sheet).toContainText('Open')
        const ran = page.waitForResponse(
          (response) =>
            response.request().method() === 'POST' &&
            response.url().includes(`/api/tables/jobs/records/${jobId}/buttons/close_job`)
        )
        await sheet.getByRole('button', { name: 'Close the job' }).click()
        expect((await ran).status()).toBe(200)
        await expect(sheet).toBeVisible()
        await expect(sheet).toContainText('Closed')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-032: an array and a geolocation read as text, and saving sends neither', async () => {
        await startServerWithSchema(sitesApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const created = await page.request.post('/api/tables/sites/records', {
          data: { fields: { city: 'Roubaix', aliases: ['Atelier Nord', 'Roubaix workshop'] } },
        })
        expect(created.status(), await created.text()).toBe(201)
        const siteId = String(((await created.json()) as { id: string | number }).id)
        await executeQuery(`UPDATE sites SET location = POINT(50.69, 3.17) WHERE id = ${siteId}`)
        await page.goto(`/sites?record=${siteId}`)
        const sheet = page.getByRole('dialog')
        const city = sheet.getByRole('textbox', { name: 'City', exact: true })
        await expect(city).toHaveValue('Roubaix')
        await expect(sheet.getByRole('listitem').filter({ hasText: 'Atelier Nord' })).toBeVisible()
        await expect(
          sheet.getByRole('listitem').filter({ hasText: 'Roubaix workshop' })
        ).toBeVisible()
        await expect(sheet).toContainText('50.69')
        await expect(sheet).toContainText('3.17')
        await expect(sheet.getByRole('textbox', { name: 'Aliases' })).toHaveCount(0)
        await expect(sheet.getByRole('textbox', { name: 'Location' })).toHaveCount(0)
        const patches: Record<string, unknown>[] = []
        const collect = (request: Request): void => {
          if (
            request.method() === 'PATCH' &&
            request.url().includes(`/api/tables/sites/records/${siteId}`)
          )
            patches.push(request.postDataJSON() as Record<string, unknown>)
        }
        page.on('request', collect)
        await city.fill('Roubaix, Saint-Sauveur')
        await sheet.getByRole('button', { name: 'Save', exact: true }).click()
        await expect.poll(() => patches.length).toBe(1)
        page.off('request', collect)
        const sent = (patches[0]?.['fields'] ?? patches[0]) as Record<string, unknown>
        expect(sent['city']).toBe('Roubaix, Saint-Sauveur')
        expect(sent).not.toHaveProperty('aliases')
        expect(sent).not.toHaveProperty('location')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-029: a form-stored file is a link by its name, and a reader who may not change it gets no drop zone', async () => {
        await startServerWithSchema(catalogueApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const filed = await page.request.post('/api/forms/new-product/submissions', {
          multipart: {
            name: 'Oak worktop',
            photo: { name: 'oak.png', mimeType: 'image/png', buffer: Buffer.from('oak-png-bytes') },
          },
        })
        expect(filed.status(), await filed.text()).toBe(201)
        const listed = await page.request.get('/api/tables/products/records')
        const productId = String(
          ((await listed.json()) as { records: { id: string | number }[] }).records[0]?.id
        )
        await page.goto(`/products?record=${productId}`)
        const sheet = page.getByRole('dialog')
        await expect(sheet.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
          'Oak worktop'
        )
        await expect(sheet.getByRole('link', { name: /oak\.png/ })).toBeVisible()
        await expect(sheet).not.toContainText('[object Object]')
        await createAuthenticatedMember({ email: 'hugo@atelier-nord.example', name: 'Hugo Renard' })
        await page.goto(`/products?record=${productId}`)
        await expect(sheet.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
          'Oak worktop'
        )
        await expect(sheet.getByRole('link', { name: /oak\.png/ })).toBeVisible()
        await expect(sheet).not.toContainText('[object Object]')
        await expect(sheet).not.toContainText(/drop files/i)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-038: a private bucket’s stored file opens from the sheet by its signed download link, for a reader who may change it and one who may only read it', async () => {
        await signIn(ADMIN)
        const filed = await page.request.post('/api/forms/new-product/submissions', {
          multipart: {
            name: 'Walnut shelf',
            photo: {
              name: 'walnut-shelf.png',
              mimeType: 'image/png',
              buffer: Buffer.from('walnut-shelf-png-bytes'),
            },
          },
        })
        expect(filed.status(), await filed.text()).toBe(201)
        const listed = await page.request.get('/api/tables/products/records')
        const product = (
          (await listed.json()) as {
            records: {
              id: string | number
              fields: { name?: string; photo?: { signedUrl?: string } }
            }[]
          }
        ).records.find((record) => record.fields.name === 'Walnut shelf')
        const answered = new URL(String(product?.fields.photo?.signedUrl), 'http://localhost')
        expect(answered.pathname).toBe('/api/buckets/uploads/signed')
        const key = String(answered.searchParams.get('path'))
        await page.goto(`/products?record=${String(product?.id)}`)
        const sheet = page.getByRole('dialog')
        await expect(sheet.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
          'Walnut shelf'
        )
        await expectSignedPhotoLink(page, sheet, key)
        await createAuthenticatedMember({ email: 'ines@atelier-nord.example', name: 'Inès Morel' })
        await page.goto(`/products?record=${String(product?.id)}`)
        await expect(sheet.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
          'Walnut shelf'
        )
        await expectSignedPhotoLink(page, sheet, key)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CONTROL-030: a JSON value a reader may not change reads as its JSON text', async () => {
        await startServerWithSchema(surveysApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const created = await page.request.post('/api/tables/surveys/records', {
          data: {
            fields: {
              title: 'Lefèvre kitchen survey',
              site_data: { floor: 'oak', access: 'stairs' },
            },
          },
        })
        expect(created.status(), await created.text()).toBe(201)
        const surveyId = String(((await created.json()) as { id: string | number }).id)
        await createAuthenticatedMember({ email: 'hugo@atelier-nord.example', name: 'Hugo Renard' })
        await page.goto(`/surveys?record=${surveyId}`)
        const sheet = page.getByRole('dialog')
        await expect(sheet.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
          'Lefèvre kitchen survey'
        )
        await expect(sheet).toContainText('"floor"')
        await expect(sheet).toContainText('"oak"')
        await expect(sheet).toContainText('"access"')
        await expect(sheet).not.toContainText('[object Object]')
      })
    }
  )
})

// ── A field holding several people ───────────────────────────────────────────
//
// A `user` field with `allowMultiple: true` holds a list of accounts. The sheet
// draws it with the people picker the grid's cell editor uses, shows the
// people by name, and sends their ids as a list; a save sends only the fields
// the person changed, so a field she did not touch is never sent back.

const MEETING_PEOPLE = {
  ines: { email: 'ines@atelier-nord.example', password: 'InesNord1234!', name: 'Inès Moreau' },
  malo: { email: 'malo@atelier-nord.example', password: 'MaloNord1234!', name: 'Malo Garnier' },
  ada: { email: 'ada@atelier-nord.example', password: 'AdaNord12345!', name: 'Ada Lefort' },
} as const

/** Meeting notes, each with the people who attended; only an admin may change who attended. */
const meetingNotesApp = {
  name: 'atelier-nord-meetings',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'meeting_notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, label: 'Title', required: true },
        {
          id: 2,
          name: 'attendees',
          type: 'user' as const,
          label: 'Attendees',
          allowMultiple: true,
        },
      ],
      permissions: {
        read: 'authenticated',
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        fields: [{ field: 'attendees', write: ['admin'] }],
      },
    },
  ],
  pages: [
    {
      name: 'notes',
      path: '/notes',
      meta: { lang: 'en-GB', title: 'Meeting notes', description: 'The workshop meeting notes' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'meeting_notes' },
          columns: [{ field: 'title', label: 'Title' }],
          onRowClick: { action: 'openSheet' as const, component: 'note-sheet' },
        },
        { type: 'sheet' as const, id: 'note-sheet', dataSource: { table: 'meeting_notes' } },
      ],
    },
  ],
} as const

type MeetingFixtures = {
  readonly page: Page
  readonly startServerWithSchema: (
    app: typeof meetingNotesApp,
    options?: { readonly freshDatabase?: boolean }
  ) => Promise<unknown>
  readonly createAuthenticatedUser: (data: {
    readonly email: string
    readonly password: string
    readonly name: string
  }) => Promise<{ readonly user: { readonly id: string } }>
  readonly createAuthenticatedAdmin: (
    data: typeof ADMIN
  ) => Promise<{ readonly user: { readonly id: string } }>
}

/** The three people's ids, and the weekly sync filed by Camille with Inès and Malo attending. */
async function fileWeeklySync({
  page,
  startServerWithSchema,
  createAuthenticatedUser,
  createAuthenticatedAdmin,
  fresh = false,
}: MeetingFixtures & { readonly fresh?: boolean }): Promise<{
  readonly noteId: string
  readonly ines: string
  readonly malo: string
  readonly ada: string
}> {
  await startServerWithSchema(meetingNotesApp, { freshDatabase: fresh })
  const ines = (await createAuthenticatedUser(MEETING_PEOPLE.ines)).user.id
  const malo = (await createAuthenticatedUser(MEETING_PEOPLE.malo)).user.id
  const ada = (await createAuthenticatedUser(MEETING_PEOPLE.ada)).user.id
  await createAuthenticatedAdmin(ADMIN)
  const created = await page.request.post('/api/tables/meeting_notes/records', {
    data: { fields: { title: 'Weekly sync', attendees: [ines, malo] } },
  })
  expect(created.status(), await created.text()).toBe(201)
  return {
    noteId: String(((await created.json()) as { id: string | number }).id),
    ines,
    malo,
    ada,
  }
}

/** The people a note holds, as the records API reads them, in no particular order. */
async function storedAttendees(page: Page, noteId: string): Promise<readonly string[]> {
  const read = await page.request.get(`/api/tables/meeting_notes/records/${noteId}`)
  const { fields } = (await read.json()) as { fields: Record<string, unknown> }
  return [...((fields['attendees'] ?? []) as readonly string[])].toSorted()
}

/** The PATCH bodies the sheet sends for a note. */
function patchBodiesOf(page: Page, noteId: string): Record<string, unknown>[] {
  const bodies: Record<string, unknown>[] = []
  page.on('request', (request: Request) => {
    if (request.method() !== 'PATCH') return
    if (!request.url().endsWith(`/api/tables/meeting_notes/records/${noteId}`)) return
    bodies.push((request.postDataJSON() ?? {}) as Record<string, unknown>)
  })
  return bodies
}

/**
 * The words a picker shows, as a pattern its accessible name must contain in
 * that order: the punctuation and spacing between them are free, since a
 * speech-input user says no comma (WCAG 2.5.3; axe's `label-content-name-mismatch`
 * ignores punctuation too), so a name that separates people by commas still
 * contains the text the chips show.
 */
function wordsShownPattern(shown: string): RegExp {
  const words = shown.split(/[\s\p{P}]+/u).filter((word) => word !== '')
  const escaped = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return new RegExp(escaped.join('[\\s\\p{P}]+'), 'u')
}

/** CONTROL-033: the picker's name contains the text it shows, and the open sheet passes axe. */
async function expectPickerNamedByItsPeople(page: Page, noteId: string): Promise<void> {
  await page.goto(`/notes?record=${noteId}`)
  const sheet = page.getByRole('dialog')
  const picker = sheet.getByRole('button', { name: /^Attendees, / })
  await expect(picker).toContainText('Inès Moreau')
  await expect(picker).toHaveAccessibleName(wordsShownPattern(await picker.innerText()))
  await waitForSheetAtRest(page)
  const audit = await new AxeBuilder({ page })
    .include('[role="dialog"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(
    audit.violations.map(
      (violation) =>
        `${violation.id} at ${violation.nodes.map((node) => String(node.target)).join(', ')}`
    )
  ).toEqual([])
}

/** CONTROL-025: a reader who may not change the attendees sees them by name and keeps them on save. */
async function expectPeopleKeptForAReaderWhoMayNotChangeThem(
  page: Page,
  { noteId, ines, malo }: { readonly noteId: string; readonly ines: string; readonly malo: string }
): Promise<void> {
  await page.goto(`/notes?record=${noteId}`)
  const sheet = page.getByRole('dialog')
  const title = sheet.getByRole('textbox', { name: 'Title', exact: true })
  await expect(title).toHaveValue('Weekly sync')
  await expect(sheet).toContainText('Inès Moreau')
  await expect(sheet).toContainText('Malo Garnier')
  await expect(sheet).not.toContainText(ines)
  await expect(sheet.getByRole('button', { name: /Attendees/ })).toHaveCount(0)
  await title.fill('Weekly sync, glaze tests')
  await sheet.getByRole('button', { name: 'Save', exact: true }).click()
  await expect
    .poll(async () => {
      const read = await page.request.get(`/api/tables/meeting_notes/records/${noteId}`)
      return ((await read.json()) as { fields: Record<string, unknown> }).fields['title']
    })
    .toBe('Weekly sync, glaze tests')
  expect(await storedAttendees(page, noteId)).toEqual([ines, malo].toSorted())
}

/** CONTROL-023: the people are named, and a title change is sent alone and keeps them. */
async function expectPeopleNamedAndOnlyTheTitleSent(
  page: Page,
  { noteId, ines, malo }: { readonly noteId: string; readonly ines: string; readonly malo: string }
): Promise<void> {
  await page.goto(`/notes?record=${noteId}`)
  const sheet = page.getByRole('dialog')
  const title = sheet.getByRole('textbox', { name: 'Title', exact: true })
  await expect(title).toHaveValue('Weekly sync')
  await expect(sheet).toContainText('Inès Moreau')
  await expect(sheet).toContainText('Malo Garnier')
  await expect(sheet).not.toContainText(ines)
  await expect(sheet).not.toContainText(malo)
  const patches = patchBodiesOf(page, noteId)
  await title.fill('Weekly sync, kiln week')
  await sheet.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(() => patches.length).toBe(1)
  await expect
    .poll(async () => {
      const read = await page.request.get(`/api/tables/meeting_notes/records/${noteId}`)
      return ((await read.json()) as { fields: Record<string, unknown> }).fields['title']
    })
    .toBe('Weekly sync, kiln week')
  expect(await storedAttendees(page, noteId)).toEqual([ines, malo].toSorted())
  const sent = (patches[0]?.['fields'] ?? patches[0]) as Record<string, unknown>
  expect(sent['title']).toBe('Weekly sync, kiln week')
  expect(sent).not.toHaveProperty('attendees')
}

/** CONTROL-024: Ada is added and Inès taken off through the picker, and stored as ids. */
async function expectPeoplePickedThroughTheSheet(
  page: Page,
  {
    noteId,
    ines,
    malo,
    ada,
  }: {
    readonly noteId: string
    readonly ines: string
    readonly malo: string
    readonly ada: string
  }
): Promise<void> {
  await page.goto(`/notes?record=${noteId}`)
  const sheet = page.getByRole('dialog')
  await expect(sheet).toContainText('Malo Garnier')
  await sheet.getByRole('button', { name: /Attendees/ }).click()
  const people = page.getByRole('listbox')
  await expect(people.getByRole('option', { name: 'Inès Moreau' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  await people.getByRole('option', { name: 'Ada Lefort' }).click()
  await people.getByRole('option', { name: 'Inès Moreau' }).click()
  await page.keyboard.press('Escape')
  await expect(sheet).toContainText('Ada Lefort')
  await expect(sheet).not.toContainText('Inès Moreau')
  await sheet.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(() => storedAttendees(page, noteId)).toEqual([malo, ada].toSorted())
  expect(await storedAttendees(page, noteId)).not.toContain(ines)
}

/** CONTROL-036: Inès is added back from the keyboard alone, the picker staying open on the pick. */
async function expectPeopleAddedFromTheKeyboard(
  page: Page,
  {
    noteId,
    ines,
    malo,
    ada,
  }: {
    readonly noteId: string
    readonly ines: string
    readonly malo: string
    readonly ada: string
  }
): Promise<void> {
  await page.goto(`/notes?record=${noteId}`)
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('textbox', { name: 'Title', exact: true })).toBeVisible()
  const trigger = sheet.getByRole('button', { name: /^Attendees, / })
  await expect(trigger).toHaveAccessibleName(/Malo Garnier/)
  await expect(trigger).toHaveAttribute('aria-haspopup', 'dialog')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  const popupId = (await trigger.getAttribute('aria-controls')) ?? ''
  await trigger.focus()
  await page.keyboard.press('Enter')
  const search = page.locator(`[id="${popupId}"]`).getByRole('combobox')
  await expect(search).toBeFocused()
  const list = page.locator(`[id="${(await search.getAttribute('aria-controls')) ?? ''}"]`)
  await expect(list).toHaveAttribute('aria-multiselectable', 'true')
  await page.keyboard.type('Inès')
  const inesOption = list.getByRole('option', { name: 'Inès Moreau' })
  await expect(inesOption).toHaveAttribute('aria-selected', 'false')
  await page.keyboard.press('ArrowDown')
  await expect(search).toHaveAttribute(
    'aria-activedescendant',
    String(await inesOption.getAttribute('id'))
  )
  await page.keyboard.press('Enter')
  await expect(inesOption).toHaveAttribute('aria-selected', 'true')
  await expect(search).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  for (const name of ['Ada Lefort', 'Inès Moreau', 'Malo Garnier']) {
    await expect(trigger).toHaveAccessibleName(new RegExp(name))
  }
  await sheet.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(() => storedAttendees(page, noteId)).toEqual([ines, malo, ada].toSorted())
}

test.describe('US-PAGES-OVERLAYS-RECORD-DRAWER-TYPED-CONTROLS: a field holding several people', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-023: a sheet over a record whose field holds two people shows them by name, and saving another field stores it, keeps both people, and sends nothing for the field left untouched',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, createAuthenticatedAdmin }) => {
      // GIVEN: the weekly sync, attended by Inès and Malo, open in its sheet
      const { noteId, ines, malo } = await fileWeeklySync({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        createAuthenticatedAdmin,
      })
      await page.goto(`/notes?record=${noteId}`)
      const sheet = page.getByRole('dialog')
      const title = sheet.getByRole('textbox', { name: 'Title', exact: true })
      await expect(title).toHaveValue('Weekly sync')

      // THEN: the attendees are shown by name, never by account id
      await expect(sheet).toContainText('Inès Moreau')
      await expect(sheet).toContainText('Malo Garnier')
      await expect(sheet).not.toContainText(ines)
      await expect(sheet).not.toContainText(malo)

      // WHEN: she renames the note and saves
      const patches = patchBodiesOf(page, noteId)
      await title.fill('Weekly sync, kiln week')
      await sheet.getByRole('button', { name: 'Save', exact: true }).click()

      // THEN: the save is taken, and the new title and both people are stored
      await expect.poll(() => patches.length).toBe(1)
      await expect
        .poll(async () => {
          const read = await page.request.get(`/api/tables/meeting_notes/records/${noteId}`)
          return ((await read.json()) as { fields: Record<string, unknown> }).fields['title']
        })
        .toBe('Weekly sync, kiln week')
      expect(await storedAttendees(page, noteId)).toEqual([ines, malo].toSorted())

      // THEN: the save sent the title alone, nothing for the attendees she did not touch
      const sent = (patches[0]?.['fields'] ?? patches[0]) as Record<string, unknown>
      expect(sent['title']).toBe('Weekly sync, kiln week')
      expect(sent).not.toHaveProperty('attendees')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-024: through the sheet a person is added to and taken off a field holding several people, with the picker the grid uses, and the list is stored as ids',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, createAuthenticatedAdmin }) => {
      // GIVEN: the weekly sync, attended by Inès and Malo, open in its sheet
      const { noteId, ines, malo, ada } = await fileWeeklySync({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        createAuthenticatedAdmin,
      })
      await page.goto(`/notes?record=${noteId}`)
      const sheet = page.getByRole('dialog')
      await expect(sheet.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
        'Weekly sync'
      )

      // WHEN: she opens the attendees' picker, adds Ada and takes Inès off
      await sheet.getByRole('button', { name: /Attendees/ }).click()
      const people = page.getByRole('listbox')
      await expect(people.getByRole('option', { name: 'Inès Moreau' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(people.getByRole('option', { name: 'Malo Garnier' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await people.getByRole('option', { name: 'Ada Lefort' }).click()
      await people.getByRole('option', { name: 'Inès Moreau' }).click()
      await page.keyboard.press('Escape')

      // THEN: the sheet shows Malo and Ada by name, Inès no longer
      await expect(sheet).toContainText('Malo Garnier')
      await expect(sheet).toContainText('Ada Lefort')
      await expect(sheet).not.toContainText('Inès Moreau')

      // WHEN: she saves
      await sheet.getByRole('button', { name: 'Save', exact: true }).click()

      // THEN: the note holds Malo and Ada, stored as their account ids
      await expect.poll(() => storedAttendees(page, noteId)).toEqual([malo, ada].toSorted())
      expect(await storedAttendees(page, noteId)).not.toContain(ines)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-025: a reader who may not change who attended sees the people by name, and saving the title she may change stores it and keeps them',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // A GUARD: a field the reader may not write is drawn as its value and never sent back.
      // GIVEN: the weekly sync, attended by Inès and Malo; Hugo, a member, may change its title only
      // WHEN: Hugo opens its sheet and renames it
      // THEN: he sees the people by name, with no control, and both are kept
      const filed = await fileWeeklySync({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        createAuthenticatedAdmin,
      })
      await createAuthenticatedMember(FITTER)
      await expectPeopleKeptForAReaderWhoMayNotChangeThem(page, filed)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-033: the people picker in a sheet is named by its field and the people it shows, so its accessible name contains its visible text, and the open sheet passes axe at WCAG 2.1 level A and AA',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, createAuthenticatedAdmin }) => {
      // GIVEN: the weekly sync, attended by Inès and Malo
      const { noteId } = await fileWeeklySync({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        createAuthenticatedAdmin,
      })

      // WHEN: Camille, who may change who attended, opens it in its sheet
      await page.goto(`/notes?record=${noteId}`)
      const sheet = page.getByRole('dialog')
      await expect(sheet.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
        'Weekly sync'
      )
      const picker = sheet.getByRole('button', { name: /^Attendees, / })
      await expect(picker).toContainText('Inès Moreau')

      // THEN: what a speech-input user reads on the picker is how she can name it:
      // its accessible name contains the words it shows, in order, whatever
      // punctuation separates them
      await expect(picker).toHaveAccessibleName(wordsShownPattern(await picker.innerText()))

      // AND: the open sheet passes axe at WCAG 2.1 level A and AA, level A of 2.1 included
      await waitForSheetAtRest(page)
      const audit = await new AxeBuilder({ page })
        .include('[role="dialog"]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze()
      expect(
        audit.violations.map(
          (violation) =>
            `${violation.id} at ${violation.nodes.map((node) => String(node.target)).join(', ')}`
        )
      ).toEqual([])
    }
  )

  // The several-people picker follows the one pattern every people picker
  // follows (DEC-1771): a button named by its field and its people opens a
  // search that keeps the focus; the list says several may be chosen, a pick
  // toggles a person and leaves the search open, and Escape returns to the
  // button, which names everyone now chosen. Driven from the keyboard alone.
  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-036: a several-people field is a button named by its field and its people that opens, from the keyboard, a search over a multi-selectable list; a pick toggles a person and keeps it open, and Escape returns the focus to the button naming them all',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, createAuthenticatedAdmin }) => {
      // GIVEN: the weekly sync, attended by Inès and Malo, open in its sheet
      // for Camille, who may change who attended; Ada also has an account
      const { noteId, ines, malo, ada } = await fileWeeklySync({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        createAuthenticatedAdmin,
      })
      await page.goto(`/notes?record=${noteId}`)
      const sheet = page.getByRole('dialog')
      await expect(sheet.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
        'Weekly sync'
      )

      // THEN: the trigger is a button that names the field, then its people,
      // and says it opens a dialog it controls, closed for now
      const trigger = sheet.getByRole('button', { name: /^Attendees, / })
      await expect(trigger).toHaveAccessibleName(/^Attendees, .*Inès Moreau/)
      await expect(trigger).toHaveAccessibleName(/Malo Garnier/)
      await expect(trigger).toHaveAttribute('aria-haspopup', 'dialog')
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      await expect(trigger).toHaveAttribute('aria-controls', /\S/)
      const popupId = (await trigger.getAttribute('aria-controls')) ?? ''

      // WHEN: Camille reaches the button and opens it with the keyboard
      await trigger.focus()
      await page.keyboard.press('Enter')

      // THEN: the popup is open, and the focus is in its search, which
      // controls a list that says several people may be chosen
      await expect(trigger).toHaveAttribute('aria-expanded', 'true')
      await expect(page.locator(`[id="${popupId}"]`)).toBeVisible()
      const search = page.getByRole('combobox')
      await expect(search).toBeFocused()
      await expect(search).toHaveAttribute('aria-controls', /\S/)
      const listId = (await search.getAttribute('aria-controls')) ?? ''
      const list = page.locator(`[id="${listId}"]`)
      await expect(list).toHaveAttribute('role', 'listbox')
      await expect(list).toHaveAttribute('aria-multiselectable', 'true')
      await expect(list.getByRole('option', { name: 'Inès Moreau' })).toHaveAttribute(
        'aria-selected',
        'true'
      )

      // WHEN: she types Ada's name, moves to her with the arrow key and picks her
      await page.keyboard.type('Ada')
      const adaOption = list.getByRole('option', { name: 'Ada Lefort' })
      await expect(adaOption).toHaveAttribute('aria-selected', 'false')
      await page.keyboard.press('ArrowDown')
      const adaOptionId = await adaOption.getAttribute('id')
      await expect(search).toHaveAttribute('aria-activedescendant', String(adaOptionId))
      await page.keyboard.press('Enter')

      // THEN: Ada is chosen, and the search stays open with the focus in it
      await expect(adaOption).toHaveAttribute('aria-selected', 'true')
      await expect(search).toBeFocused()
      await expect(trigger).toHaveAttribute('aria-expanded', 'true')

      // WHEN: she closes the popup with Escape
      await page.keyboard.press('Escape')

      // THEN: the focus is back on the button, closed, which names all three
      await expect(trigger).toBeFocused()
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      await expect(trigger).toHaveAccessibleName(/^Attendees, /)
      for (const name of ['Ada Lefort', 'Inès Moreau', 'Malo Garnier']) {
        await expect(trigger).toHaveAccessibleName(new RegExp(name))
      }

      // WHEN: she saves the note
      await sheet.getByRole('button', { name: 'Save', exact: true }).click()

      // THEN: the three people are stored
      await expect.poll(() => storedAttendees(page, noteId)).toEqual([ines, malo, ada].toSorted())
    }
  )

  // A screen reader reads a several-people button's name in one breath: with
  // no separator, "Inès Moreau Malo Garnier" does not say where one person
  // ends. A comma between people is a pause, and costs a speech-input user
  // nothing, since no one says the comma (CONTROL-033 still holds).
  test(
    "APP-PAGES-RECORD-DRAWER-CONTROL-037: a several-people field's button names its field, then each of its people separated by a comma",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, createAuthenticatedAdmin }) => {
      // GIVEN: the weekly sync, attended by Inès and Malo
      const { noteId } = await fileWeeklySync({
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        createAuthenticatedAdmin,
      })

      // WHEN: Camille opens it in its sheet
      await page.goto(`/notes?record=${noteId}`)
      const sheet = page.getByRole('dialog')
      await expect(sheet.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
        'Weekly sync'
      )

      // THEN: the people button reads the field, then each person, a comma between
      const picker = sheet.getByRole('button', { name: /^Attendees, / })
      await expect(picker).toHaveAccessibleName('Attendees, Inès Moreau, Malo Garnier')
    }
  )
})

// ── Every field type, shown and kept, for every reader ───────────────────────
//
// One table holding one field of each type the schema ships, each with a
// stored value, opened in the generic record sheet by an admin, by a member who
// reads everything and writes some, and by a viewer for whom one field is
// hidden; a write-only field says only whether it is set. For each field the sheet shows
// the value in a human form, the open sheet passes axe, and a save of another
// field keeps the value exactly.

/** The every-type table, readable by any account, its attachment fields on a bucket, filed by a form. */
type EveryTypeTable = (typeof everyTypeApp.tables)[number]
const [specimensTable, sitesTable, visitsTable] = everyTypeApp.tables as unknown as readonly [
  EveryTypeTable,
  EveryTypeTable,
  EveryTypeTable,
]
const allTypesApp = {
  name: 'atelier-nord-all-types',
  auth: everyTypeApp.auth,
  pages: everyTypeApp.pages,
  buckets: [{ name: 'uploads' as const }],
  tables: [
    {
      id: specimensTable.id,
      name: specimensTable.name,
      fields: [
        ...specimensTable.fields.filter(
          (field) => field.name !== 'cover' && field.name !== 'documents'
        ),
        { id: 23, name: 'cover', type: 'single-attachment' as const, bucket: 'uploads' },
        { id: 24, name: 'documents', type: 'multiple-attachments' as const, bucket: 'uploads' },
        { id: 51, name: 'portal_password', type: 'single-line-text' as const, writeOnly: true },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin', 'member'],
        update: ['admin', 'member', 'viewer'],
        fields: [
          { field: 'payload', read: ['admin', 'member'], write: ['admin'] },
          { field: 'price', read: 'all' as const, write: ['admin'] },
          { field: 'title', read: 'all' as const, write: ['admin', 'member', 'viewer'] },
        ],
      },
    },
    { ...sitesTable, permissions: { read: 'authenticated' as const, create: ['admin'] } },
    { ...visitsTable, permissions: { read: 'authenticated' as const, create: ['admin'] } },
  ],
  forms: [
    {
      id: 1,
      name: 'new-specimen',
      title: 'New specimen',
      submitTo: { table: 'specimens' },
      fields: [
        { kind: 'table-field' as const, column: 'title', required: true },
        { kind: 'table-field' as const, column: 'cover' },
      ],
    },
  ],
} as const

/** What every stored value is, set once and read back unchanged after each save. */
const SPECIMEN_VALUES = {
  notes: 'Customer asked whether oil or varnish lasts longer.',
  body: '<p>Sanded to <em>240 grit</em>.</p>',
  contact_email: 'workshop@atelier-nord.example',
  phone: '+33 3 53 01 00 00',
  website: 'https://atelier-nord.example/oak',
  quantity: 3,
  weight: 12.5,
  score: 7,
  price: 89,
  discount: 15,
  completion: 40,
  stars: 4,
  due_on: '2026-10-21',
  starts_at: '2026-10-21T07:30:00.000Z',
  opens_at: '08:30',
  effort: '3600',
  active: true,
  tags: ['Alpha', 'Gamma'],
  priority: 'Medium',
  stage: 'Review',
  sku: '3760001234567',
  aliases: ['oak', 'chêne'],
  snippet: '{ "finish": "oil" }',
  swatch: '#a16207',
  payload: { finish: 'oil' },
  portal_password: 'oak-and-ash-2026',
} as const

/** The fields no reader writes: computed, stamped, AI, a button; their value is kept by the server. */
const NEVER_SENT = new Set([
  'line_total',
  'site_city',
  'visit_count',
  'visit_hours',
  'brochure',
  'category',
  'extracted',
  'reply',
  'mood',
  'gist',
  'labels',
  'in_french',
  'created_at',
  'updated_at',
  'created_by',
  'updated_by',
])

type Seeded = {
  readonly specimenId: string
  readonly siteId: string
  readonly camilleId: string
}

/** Files the specimen through the form with its cover, then sets every other value as Camille. */
async function seedAllTypes(page: Page, camilleId: string): Promise<Seeded> {
  const filed = await page.request.post('/api/forms/new-specimen/submissions', {
    multipart: {
      title: 'Oak worktop sample',
      cover: { name: 'oak.png', mimeType: 'image/png', buffer: Buffer.from('oak-png-bytes') },
    },
  })
  expect(filed.status(), await filed.text()).toBe(201)
  const site = await page.request.post('/api/tables/sites/records', {
    data: { fields: { city: 'Roubaix' } },
  })
  const siteId = String(((await site.json()) as { id: string | number }).id)
  const list = await page.request.get('/api/tables/specimens/records')
  const [record] = ((await list.json()) as { records: { id: string | number }[] }).records
  const specimenId = String(record?.id)
  const set = await page.request.patch(`/api/tables/specimens/records/${specimenId}`, {
    data: {
      fields: {
        ...SPECIMEN_VALUES,
        owner: camilleId,
        site: siteId,
      },
    },
  })
  expect(set.status(), await set.text()).toBe(200)
  for (const [label, hours] of [
    ['Measure', 1.5],
    ['Fit', 4],
  ] as const) {
    const visit = await page.request.post('/api/tables/visits/records', {
      data: { fields: { label, hours, specimen: specimenId } },
    })
    expect(visit.status()).toBe(201)
  }
  return { specimenId, siteId, camilleId }
}

/**
 * The text a reader is shown for a field: the visible text of its sheet entry
 * (`data-entry-field`), its heading left out. Empty when the sheet draws no
 * entry for it. Text inside a box is what a box shows, so a box's value is read
 * as its visible text too: a control that shows its value only as an input
 * value is read through that value.
 */
async function shownValueOf(drawer: Locator, name: string): Promise<string> {
  const entry = drawer.locator(`[data-entry-field="${name}"]`)
  if ((await entry.count()) === 0) return ''
  return await entry.first().evaluate((node, heading) => {
    // A rating is a group of stars: a person reads which one is checked
    const checked = node.querySelector('[role="radiogroup"] [role="radio"][aria-checked="true"]')
    if (checked !== null) return checked.getAttribute('aria-label') ?? ''
    // A control's own form input that a person never sees (aria-hidden) is not read
    const boxes = [...node.querySelectorAll('input:not([type="hidden"]), textarea')]
      .filter((control) => (control as HTMLElement).offsetParent !== null)
      .filter((control) => control.getAttribute('aria-hidden') !== 'true')
      .map((control) => (control as HTMLInputElement).value)
    // A layout-neutral wrapper (display: contents) has no box of its own, so its
    // children's visible text is read rather than its text content
    const boxed = getComputedStyle(node).display === 'contents' ? [...node.children] : [node]
    const text = boxed
      .map((part) => (part as HTMLElement).innerText)
      .join(' ')
      .replace(heading, '')
      .trim()
    return [text, ...boxes].filter((part) => part !== '').join(' | ')
  }, name)
}

/** Every value the records API holds for the specimen, read as Camille. */
async function storedValues(page: Page, specimenId: string): Promise<Record<string, unknown>> {
  const read = await page.request.get(`/api/tables/specimens/records/${specimenId}`)
  return ((await read.json()) as { fields: Record<string, unknown> }).fields
}

/**
 * CONTROL-026, for one reader: each field shows a human value, the open sheet
 * passes axe, and saving the title keeps every other stored value.
 */
async function expectEveryTypeShownAndKept(
  page: Page,
  seeded: Seeded,
  stored: Record<string, unknown>,
  reader: {
    readonly role: string
    readonly hidden: readonly string[]
    readonly writeOnly: readonly string[]
    /** Read through a link this reader's role does not receive, so left out of her record by design */
    readonly linkedOut?: readonly string[]
  }
): Promise<void> {
  await page.goto(`/specimens?record=${seeded.specimenId}`)
  const drawer = page.getByRole('dialog')
  // The title starts as seeded, or as the reader before this one saved it
  await expect(drawer.getByLabel('title', { exact: true })).toHaveValue(/^Oak worktop sample/)

  // Each field is shown in a human form: never an object, a raw id, a list's
  // machine form, or a blank where a value is stored
  const machine = [seeded.camilleId, '[object Object]', '["', '{"']
  for (const field of allTypesApp.tables[0]?.fields ?? []) {
    const shown = await shownValueOf(drawer, field.name)
    const label = `${reader.role} sees ${field.type} '${field.name}' as ${JSON.stringify(shown)}`
    if (reader.hidden.includes(field.name) || (reader.linkedOut ?? []).includes(field.name)) {
      expect.soft(shown, label).toBe('')
      continue
    }
    if (field.type === 'button' || field.type === 'checkbox') continue
    if (reader.writeOnly.includes(field.name)) {
      expect.soft(shown, label).toBe('Set')
      continue
    }
    if (
      stored[field.name] !== null &&
      stored[field.name] !== undefined &&
      stored[field.name] !== ''
    )
      expect.soft(shown.length, label).toBeGreaterThan(0)
    expect.soft(shown, label).not.toBe(seeded.siteId)
    for (const token of machine) expect.soft(shown, label).not.toContain(token)
  }

  // The open sheet passes axe
  await waitForSheetAtRest(page)
  const audit = await new AxeBuilder({ page })
    .include('[role="dialog"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect
    .soft(
      audit.violations.map(
        (violation) =>
          `${violation.id}: ${violation.help} at ${violation.nodes.map((node) => String(node.target)).join(', ')}`
      ),
      `${reader.role}: axe on the open sheet`
    )
    .toEqual([])

  // Saving another field keeps every value this reader did not change
  await drawer.getByLabel('title', { exact: true }).fill(`Oak worktop sample, ${reader.role}`)
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' &&
      response.url().includes(`/api/tables/specimens/records/${seeded.specimenId}`)
  )
  await drawer.getByRole('button', { name: 'Save', exact: true }).click()
  expect.soft((await saved).status(), `${reader.role}: the save is taken`).toBe(200)
}

test.describe('US-PAGES-OVERLAYS-RECORD-DRAWER-TYPED-CONTROLS: every field type, shown and kept', () => {
  test.fixme(
    'APP-PAGES-RECORD-DRAWER-CONTROL-026: a sheet over one field of every type shows each value in a human form to an admin, a member and a viewer, passes axe, and a save of another field keeps every stored value',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the every-type specimen, its cover uploaded through a form, every other value set
      await startServerWithSchema(allTypesApp, { useAi: false })
      const camille = await createAuthenticatedAdmin(ADMIN)
      const seeded = await seedAllTypes(page, camille.user.id)
      await executeQuery(
        `UPDATE specimens SET location = POINT(50.69, 3.17) WHERE id = ${seeded.specimenId}`
      )
      const before = await storedValues(page, seeded.specimenId)
      const kept = (after: Record<string, unknown>, writer: string) => {
        for (const [name, value] of Object.entries(before)) {
          if (name === 'title' || name === 'portal_password' || NEVER_SENT.has(name)) continue
          expect.soft(after[name], `${writer}'s save keeps '${name}'`).toEqual(value)
        }
      }

      // WHEN/THEN: Camille, an admin, opens it, reads every value, and saves the title
      await expectEveryTypeShownAndKept(page, seeded, before, {
        role: 'admin',
        hidden: [],
        writeOnly: ['portal_password'],
      })
      await expect
        .poll(async () => (await storedValues(page, seeded.specimenId))['title'])
        .toBe('Oak worktop sample, admin')
      kept(await storedValues(page, seeded.specimenId), 'admin')

      // WHEN/THEN: a member, who reads everything and writes some, does the same
      await createAuthenticatedMember({ email: 'hugo@atelier-nord.example', name: 'Hugo Renard' })
      await expectEveryTypeShownAndKept(page, seeded, before, {
        role: 'member',
        hidden: [],
        writeOnly: ['portal_password'],
      })
      await signIn(ADMIN)
      kept(await storedValues(page, seeded.specimenId), 'member')

      // WHEN/THEN: a viewer, for whom the payload is hidden; the portal password is write-only for every reader;
      // the built-in viewer role does not receive a link, so a lookup or rollup read through one is left out of her record
      await createAuthenticatedViewer({ email: 'ines@atelier-nord.example', name: 'Inès Moreau' })
      await expectEveryTypeShownAndKept(page, seeded, before, {
        role: 'viewer',
        hidden: ['payload'],
        writeOnly: ['portal_password'],
        linkedOut: ['site_city', 'visit_hours'],
      })
      await signIn(ADMIN)
      kept(await storedValues(page, seeded.specimenId), 'viewer')
    }
  )
})

/** Suppliers whose portal password nobody reads back, listed in a sheet that edits nothing. */
const suppliersApp = {
  name: 'atelier-nord-suppliers',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'suppliers',
      fields: [
        {
          id: 1,
          name: 'name',
          type: 'single-line-text' as const,
          label: 'Supplier',
          required: true,
        },
        {
          id: 2,
          name: 'portal_password',
          type: 'single-line-text' as const,
          label: 'Portal password',
          writeOnly: true,
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
  ],
  pages: [
    {
      name: 'suppliers',
      path: '/suppliers',
      meta: { lang: 'en-GB', title: 'Suppliers', description: 'The workshop suppliers' },
      components: [
        {
          type: 'sheet' as const,
          id: 'supplier-sheet',
          dataSource: { table: 'suppliers' },
          canEdit: false,
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-OVERLAYS-RECORD-DRAWER-TYPED-CONTROLS: a write-only field in a read-only sheet', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-027: a read-only sheet lists a write-only field as a term and its detail, saying whether it is set, like its siblings, and passes the definition-list rule',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a supplier whose portal password is stored, in a sheet that edits nothing
      await startServerWithSchema(suppliersApp)
      await createAuthenticatedAdmin(ADMIN)
      const created = await page.request.post('/api/tables/suppliers/records', {
        data: { fields: { name: 'Bois du Nord', portal_password: 'oak-and-ash-2026' } },
      })
      expect(created.status(), await created.text()).toBe(201)
      const supplierId = String(((await created.json()) as { id: string | number }).id)

      // WHEN: Camille, an admin, opens the supplier's sheet
      await page.goto(`/suppliers?record=${supplierId}`)
      const sheet = page.getByRole('dialog')
      const details = sheet.locator('dl[data-component-type="description-list"]')
      await expect(details.getByRole('term').first()).toBeVisible()

      // THEN: the list holds only terms and details (each pair may sit in a div of its own)
      const strays = await details.evaluate((list) =>
        [...list.children]
          .filter((child) => {
            if (child.tagName === 'DT' || child.tagName === 'DD') return false
            if (child.tagName !== 'DIV') return true
            return [...child.children].some(
              (inner) => inner.tagName !== 'DT' && inner.tagName !== 'DD'
            )
          })
          .map((child) => child.outerHTML.slice(0, 120))
      )
      expect(strays).toEqual([])

      // THEN: the password is a term whose detail says it is set, and its value is never shown
      await expect(details.getByRole('term')).toHaveText(['Supplier', 'Portal password'])
      const password = details
        .getByRole('term')
        .filter({ hasText: /^Portal password$/ })
        .locator('xpath=following-sibling::dd[1]')
      await expect(password).toHaveText('Set')
      await expect(sheet).not.toContainText('oak-and-ash-2026')

      // THEN: the open sheet passes axe's definition-list rules
      const audit = await new AxeBuilder({ page })
        .include('[role="dialog"]')
        .withRules(['definition-list', 'dlitem'])
        .analyze()
      expect(audit.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([])

      // AND: the whole sheet passes axe at WCAG 2.1 level A and AA
      await expectSheetPassesWcag(page)
    }
  )
})

// ── The every-type sheet, one criterion per control ──────────────────────
//
// Each criterion below is one line of the pass (CONTROL-026) read as a person
// meets it: by role and name, by the text on screen, by what axe reports.

/** A product catalogue whose photo only an admin may change, filled through a form. */
const catalogueApp = {
  name: 'atelier-nord-catalogue',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [{ name: 'uploads' as const }],
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, label: 'Name', required: true },
        {
          id: 2,
          name: 'photo',
          type: 'single-attachment' as const,
          label: 'Photo',
          bucket: 'uploads',
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        fields: [{ field: 'photo', write: ['admin'] }],
      },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'new-product',
      title: 'New product',
      submitTo: { table: 'products' },
      fields: [
        { kind: 'table-field' as const, column: 'name', required: true },
        { kind: 'table-field' as const, column: 'photo' },
      ],
    },
  ],
  pages: [
    {
      name: 'products',
      path: '/products',
      meta: { lang: 'en-GB', title: 'Products', description: 'The workshop catalogue' },
      components: [
        { type: 'sheet' as const, id: 'product-sheet', dataSource: { table: 'products' } },
      ],
    },
  ],
} as const

/**
 * APP-PAGES-RECORD-DRAWER-CONTROL-038: the open sheet's photo link is the signed download link
 * of the stored file `key` (the uploads bucket's signed route, a download, the same path), and
 * following it serves the photo.
 */
async function expectSignedPhotoLink(page: Page, sheet: Locator, key: string): Promise<void> {
  const link = sheet.getByRole('link', { name: /walnut-shelf\.png/ })
  await expect(link).toBeVisible()
  const href = new URL(String(await link.getAttribute('href')), page.url())
  expect(href.pathname).toBe('/api/buckets/uploads/signed')
  expect(href.searchParams.get('op')).toBe('download')
  expect(href.searchParams.get('path')).toBe(key)
  expect(href.searchParams.get('token')).toBeTruthy()
  const opened = await page.request.get(href.toString())
  expect(opened.status()).toBe(200)
  expect(await opened.text()).toBe('walnut-shelf-png-bytes')
}

/** Site surveys whose site data only an admin may change. */
const surveysApp = {
  name: 'atelier-nord-surveys',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'surveys',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, label: 'Title', required: true },
        { id: 2, name: 'site_data', type: 'json' as const, label: 'Site data' },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        update: ['admin', 'member'],
        fields: [{ field: 'site_data', write: ['admin'] }],
      },
    },
  ],
  pages: [
    {
      name: 'surveys',
      path: '/surveys',
      meta: { lang: 'en-GB', title: 'Surveys', description: 'The site surveys' },
      components: [
        { type: 'sheet' as const, id: 'survey-sheet', dataSource: { table: 'surveys' } },
      ],
    },
  ],
} as const

/** Kitchen jobs closed by a button that runs an automation on the job. */
const closingApp = {
  name: 'atelier-nord-closing',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'jobs',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, label: 'Title', required: true },
        {
          id: 2,
          name: 'status',
          type: 'single-select' as const,
          label: 'Status',
          options: ['Open', 'Closed'],
        },
        {
          id: 3,
          name: 'close_job',
          type: 'button' as const,
          label: 'Close the job',
          action: 'automation' as const,
          automation: 'close-job',
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        update: ['admin'],
      },
    },
  ],
  automations: [
    {
      name: 'close-job',
      trigger: { type: 'manual' as const, requiredRole: 'admin' },
      actions: [
        {
          name: 'close',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'jobs',
            id: '{{trigger.data.input.recordId}}',
            data: { status: 'Closed' },
          },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'jobs',
      path: '/jobs',
      meta: { lang: 'en-GB', title: 'Jobs', description: 'The kitchen jobs' },
      components: [{ type: 'sheet' as const, id: 'job-sheet', dataSource: { table: 'jobs' } }],
    },
  ],
} as const

/** Sites with their aliases and location, which a sheet shows and never sends. */
const sitesApp = {
  name: 'atelier-nord-sites',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'sites',
      fields: [
        { id: 1, name: 'city', type: 'single-line-text' as const, label: 'City', required: true },
        { id: 2, name: 'aliases', type: 'array' as const, label: 'Aliases', itemType: 'text' },
        { id: 3, name: 'location', type: 'geolocation' as const, label: 'Location' },
      ],
      permissions: { read: 'authenticated' as const, create: ['admin'], update: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'sites',
      path: '/sites',
      meta: { lang: 'en-GB', title: 'Sites', description: 'The workshop sites' },
      components: [{ type: 'sheet' as const, id: 'site-sheet', dataSource: { table: 'sites' } }],
    },
  ],
} as const

test.describe('US-PAGES-OVERLAYS-RECORD-DRAWER-TYPED-CONTROLS: what the every-type pass found', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-028: the code editor in a sheet is a text box named by its field label, and the open sheet raises no unnamed input field in axe',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin }) => {
      // GIVEN: a kitchen job whose cut list is YAML
      // WHEN: Camille, an admin, opens it in its sheet
      const { drawer } = await openKitchenJob({
        page,
        startServerWithSchema,
        signUp,
        createAuthenticatedAdmin,
      })

      // THEN: a screen reader reaches the editor by the field's label, and it holds the cut list
      const cutList = drawer.getByRole('textbox', { name: 'Cut list' })
      await expect(cutList).toBeVisible()
      await expect(cutList).toContainText('length: 3200')

      // AND: axe finds no input field without a name in the open sheet
      const audit = await new AxeBuilder({ page })
        .include('[role="dialog"]')
        .withRules(['aria-input-field-name'])
        .analyze()
      expect(
        audit.violations.map(
          (violation) =>
            `${violation.id} at ${violation.nodes.map((node) => String(node.target)).join(', ')}`
        )
      ).toEqual([])

      // AND: the whole sheet passes axe at WCAG 2.1 level A and AA
      await expectSheetPassesWcag(page)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-029: a file a form stored is shown in the sheet by its name, as a link that opens it; a reader who may not change it gets no drop zone, and no reader sees [object Object]',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a product filed through the catalogue form, its photo uploaded with it
      await startServerWithSchema(catalogueApp)
      await createAuthenticatedAdmin(ADMIN)
      const filed = await page.request.post('/api/forms/new-product/submissions', {
        multipart: {
          name: 'Oak worktop',
          photo: { name: 'oak.png', mimeType: 'image/png', buffer: Buffer.from('oak-png-bytes') },
        },
      })
      expect(filed.status(), await filed.text()).toBe(201)
      const listed = await page.request.get('/api/tables/products/records')
      const productId = String(
        ((await listed.json()) as { records: { id: string | number }[] }).records[0]?.id
      )

      // WHEN: Camille, who may change the photo, opens the product
      await page.goto(`/products?record=${productId}`)
      const sheet = page.getByRole('dialog')
      await expect(sheet.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
        'Oak worktop'
      )

      // THEN: the photo is named on screen and opens from a link, never as an object
      await expect(sheet.getByRole('link', { name: /oak\.png/ })).toBeVisible()
      await expect(sheet).not.toContainText('[object Object]')

      // WHEN: Hugo, a member who may read the photo but not change it, opens it
      await createAuthenticatedMember({ email: 'hugo@atelier-nord.example', name: 'Hugo Renard' })
      await page.goto(`/products?record=${productId}`)
      await expect(sheet.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
        'Oak worktop'
      )

      // THEN: he sees the same link, and nothing that invites him to drop a file
      await expect(sheet.getByRole('link', { name: /oak\.png/ })).toBeVisible()
      await expect(sheet).not.toContainText('[object Object]')
      await expect(sheet).not.toContainText(/drop files/i)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-038: a stored file of a private bucket opens from the sheet through the signed download link the records API answers for its reader, never the bucket’s plain files address, for a reader who may change it and one who may only read it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a product filed through the catalogue form, its photo stored in the private
      // uploads bucket, and the records API answering a signed download link for it
      await startServerWithSchema(catalogueApp)
      await createAuthenticatedAdmin(ADMIN)
      const filed = await page.request.post('/api/forms/new-product/submissions', {
        multipart: {
          name: 'Walnut shelf',
          photo: {
            name: 'walnut-shelf.png',
            mimeType: 'image/png',
            buffer: Buffer.from('walnut-shelf-png-bytes'),
          },
        },
      })
      expect(filed.status(), await filed.text()).toBe(201)
      const listed = await page.request.get('/api/tables/products/records')
      const product = (
        (await listed.json()) as {
          records: { id: string | number; fields: { photo?: { signedUrl?: string } } }[]
        }
      ).records[0]
      const productId = String(product?.id)
      const answered = new URL(String(product?.fields.photo?.signedUrl), 'http://localhost')
      expect(answered.pathname).toBe('/api/buckets/uploads/signed')
      const key = String(answered.searchParams.get('path'))
      expect(key).toMatch(/walnut-shelf\.png$/)

      // WHEN: Camille, who may change the photo, opens the product's sheet
      await page.goto(`/products?record=${productId}`)
      const sheet = page.getByRole('dialog')
      await expect(sheet.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
        'Walnut shelf'
      )

      // THEN: the photo's link is the signed download link of the same stored file, and it opens
      await expectSignedPhotoLink(page, sheet, key)

      // WHEN: Hugo, a member who may read the photo but not change it, opens the same sheet
      await createAuthenticatedMember({ email: 'hugo@atelier-nord.example', name: 'Hugo Renard' })
      await page.goto(`/products?record=${productId}`)
      await expect(sheet.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
        'Walnut shelf'
      )

      // THEN: his link is signed the same way, and the photo opens for him
      await expectSignedPhotoLink(page, sheet, key)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-030: a JSON value a reader may not change is shown in the sheet as its JSON text, never as [object Object]',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a site survey whose site data only an admin may change
      await startServerWithSchema(surveysApp)
      await createAuthenticatedAdmin(ADMIN)
      const created = await page.request.post('/api/tables/surveys/records', {
        data: {
          fields: {
            title: 'Lefèvre kitchen survey',
            site_data: { floor: 'oak', access: 'stairs' },
          },
        },
      })
      expect(created.status(), await created.text()).toBe(201)
      const surveyId = String(((await created.json()) as { id: string | number }).id)

      // WHEN: Hugo, a member who may read the site data but not change it, opens the survey
      await createAuthenticatedMember({ email: 'hugo@atelier-nord.example', name: 'Hugo Renard' })
      await page.goto(`/surveys?record=${surveyId}`)
      const sheet = page.getByRole('dialog')
      await expect(sheet.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
        'Lefèvre kitchen survey'
      )

      // THEN: the site data reads as its JSON, each key and value on screen
      await expect(sheet).toContainText('"floor"')
      await expect(sheet).toContainText('"oak"')
      await expect(sheet).toContainText('"access"')
      await expect(sheet).not.toContainText('[object Object]')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-031: when a button field run from an open sheet changes the record, the sheet shows the new value without being closed and reopened',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an open kitchen job, closed by a button that runs an automation on it
      await startServerWithSchema(closingApp)
      await createAuthenticatedAdmin(ADMIN)
      const created = await page.request.post('/api/tables/jobs/records', {
        data: { fields: { title: 'Lefèvre kitchen, rue Nationale', status: 'Open' } },
      })
      expect(created.status(), await created.text()).toBe(201)
      const jobId = String(((await created.json()) as { id: string | number }).id)
      await page.goto(`/jobs?record=${jobId}`)
      const sheet = page.getByRole('dialog')
      await expect(sheet).toContainText('Open')

      // WHEN: Camille presses Close the job in the open sheet
      const ran = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          response.url().includes(`/api/tables/jobs/records/${jobId}/buttons/close_job`)
      )
      await sheet.getByRole('button', { name: 'Close the job' }).click()
      expect((await ran).status()).toBe(200)

      // THEN: the sheet, still open, shows the job closed
      await expect(sheet).toBeVisible()
      await expect(sheet).toContainText('Closed')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CONTROL-032: an array is shown in the sheet as its items and a geolocation as its latitude and longitude, as text, and saving the sheet sends neither',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a workshop site with two aliases and a location
      await startServerWithSchema(sitesApp)
      await createAuthenticatedAdmin(ADMIN)
      const created = await page.request.post('/api/tables/sites/records', {
        data: { fields: { city: 'Roubaix', aliases: ['Atelier Nord', 'Roubaix workshop'] } },
      })
      expect(created.status(), await created.text()).toBe(201)
      const siteId = String(((await created.json()) as { id: string | number }).id)
      await executeQuery(`UPDATE sites SET location = POINT(50.69, 3.17) WHERE id = ${siteId}`)

      // WHEN: Camille opens the site
      await page.goto(`/sites?record=${siteId}`)
      const sheet = page.getByRole('dialog')
      const city = sheet.getByRole('textbox', { name: 'City', exact: true })
      await expect(city).toHaveValue('Roubaix')

      // THEN: the aliases are listed one by one, and the location reads as its coordinates
      await expect(sheet.getByRole('listitem').filter({ hasText: 'Atelier Nord' })).toBeVisible()
      await expect(
        sheet.getByRole('listitem').filter({ hasText: 'Roubaix workshop' })
      ).toBeVisible()
      await expect(sheet).toContainText('50.69')
      await expect(sheet).toContainText('3.17')

      // AND: neither is a text box holding a machine form
      await expect(sheet.getByRole('textbox', { name: 'Aliases' })).toHaveCount(0)
      await expect(sheet.getByRole('textbox', { name: 'Location' })).toHaveCount(0)

      // WHEN: she renames the city and saves
      const patches: Record<string, unknown>[] = []
      page.on('request', (request) => {
        if (
          request.method() === 'PATCH' &&
          request.url().includes(`/api/tables/sites/records/${siteId}`)
        )
          patches.push(request.postDataJSON() as Record<string, unknown>)
      })
      await city.fill('Roubaix, Saint-Sauveur')
      await sheet.getByRole('button', { name: 'Save', exact: true }).click()

      // THEN: the save sends the city alone
      await expect.poll(() => patches.length).toBe(1)
      const sent = (patches[0]?.['fields'] ?? patches[0]) as Record<string, unknown>
      expect(sent['city']).toBe('Roubaix, Saint-Sauveur')
      expect(sent).not.toHaveProperty('aliases')
      expect(sent).not.toHaveProperty('location')
    }
  )
})
