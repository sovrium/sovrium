/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { findAutomationRunsByName } from '@/specs/fixtures/automations'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for data loss prevention: who may take a table's records out in
 * bulk (`permissions.export`), rules that block or mask recognised values
 * (`tables[].dataProtection`), and the operator's switch for file questions
 * (`SOVRIUM_FORM_FILE_UPLOADS`)
 *
 * User Story: US-SECURITY-DATA-LOSS-PREVENTION
 * Source: docs/user-stories/as-developer/security/data-loss-prevention.md
 * Schema: src/domain/models/app/tables/data-protection.ts,
 *         src/domain/models/app/tables/permissions.ts (`export`),
 *         src/domain/models/process-env/form-file-uploads.ts
 *
 * A bookbinding workshop's customer file. The billing clerk takes payments
 * and reads card numbers whole; the assistants read the file, masked, and may not
 * take it away in bulk.
 */

const CUSTOMERS_ID = 4

/** A Visa test number: it passes the Luhn check. */
const CARD = '4242 4242 4242 4242'
const MASKED_CARD = '•••• •••• •••• 4242'
/** Sixteen digits that fail the Luhn check: an order reference, not a card. */
const ORDER_REFERENCE = '4242 4242 4242 4241'

/** The customer file, with its export audience, its rules and its intake form. */
const customersApp = (
  options: {
    readonly export?: readonly string[] | 'none'
    readonly fileQuestion?: boolean
    readonly languages?: boolean
  } = {}
) =>
  ({
    name: 'atelier-customers',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      roles: [
        { name: 'billing', level: 50 },
        { name: 'assistant', level: 20 },
      ],
      apiKeys: true,
    },
    ...(options.languages === true
      ? {
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
            ],
          },
        }
      : {}),
    tables: [
      {
        id: CUSTOMERS_ID,
        name: 'customers',
        fields: [
          { id: 1, name: 'company', type: 'single-line-text' },
          { id: 2, name: 'card', type: 'single-line-text' },
          { id: 3, name: 'notes', type: 'long-text' },
          { id: 4, name: 'contract', type: 'single-attachment' },
        ],
        permissions: {
          read: ['billing', 'assistant', 'admin'],
          create: ['billing', 'assistant', 'admin'],
          update: ['billing', 'assistant', 'admin'],
          ...(options.export === 'none' ? {} : { export: options.export ?? ['billing', 'admin'] }),
        },
        dataProtection: [
          { detect: 'card-number', fields: ['card'], action: 'mask', revealTo: ['billing'] },
          { detect: 'card-number', fields: ['notes'], action: 'block' },
        ],
      },
    ],
    automations: [
      {
        name: 'greet-new-customer',
        trigger: { type: 'record', table: 'customers', events: ['create'] },
        actions: [
          {
            name: 'note',
            type: 'record',
            operator: 'update',
            props: {
              table: 'customers',
              id: '{{trigger.data.record.id}}',
              data: { company: '{{trigger.data.record.company}} (welcomed)' },
            },
          },
        ],
      },
    ],
    forms: [
      {
        id: 1,
        name: 'new-customer',
        title: 'New customer',
        submitTo: { table: 'customers' },
        fields: [
          { kind: 'table-field', column: 'company', label: 'Company', required: true },
          { kind: 'table-field', column: 'notes', label: 'Notes' },
          ...(options.fileQuestion === true
            ? [{ kind: 'table-field', column: 'contract', label: 'Signed contract' } as const]
            : []),
        ],
      },
    ],
    pages: [
      {
        name: 'customers',
        path: '/customers',
        meta: { lang: 'en-US', title: 'Customers', description: 'The customer file' },
        components: [
          {
            type: 'table',
            props: { id: 'customers-table' },
            dataSource: { table: 'customers', mode: 'list' },
          },
        ],
      },
    ],
  }) as const

const SEED = `INSERT INTO customers (company, card, notes) VALUES
  ('Papeterie Morel', '${CARD}', 'Pays by card on delivery'),
  ('Reliure Dubois', NULL, 'Invoice monthly')`

const BEA = {
  name: 'Béa Billing',
  email: 'bea@atelier-customers.example',
  password: 'Bea-Billing-2026!',
}
const VICTOR = {
  name: 'Victor Viewer',
  email: 'victor@atelier-customers.example',
  password: 'Victor-View-2026!',
}

/** Create `person` with `role` and sign her in on the page's context. */
const signInAs = async (
  fixtures: {
    readonly createAuthenticatedUser: (data: {
      email: string
      password: string
      name: string
    }) => Promise<{ readonly user: { readonly id: string } }>
    readonly executeQuery: ExecuteQueryFn
    readonly signIn: (data: { email: string; password: string }) => Promise<unknown>
  },
  person: { readonly name: string; readonly email: string; readonly password: string },
  role: string
): Promise<void> => {
  const { user } = await fixtures.createAuthenticatedUser(person)
  await fixtures.executeQuery('UPDATE auth."user" SET role = $1 WHERE id = $2', [role, user.id])
  await fixtures.signIn({ email: person.email, password: person.password })
}

/** A request context with an empty cookie jar on the running server. */
const bareContext = async (
  page: Page,
  newContext: (options: { baseURL: string }) => Promise<APIRequestContext>
): Promise<APIRequestContext> => {
  await page.goto('/')
  return newContext({ baseURL: new URL(page.url()).origin })
}

/** The card value the records API answers `request` with for customer 1. */
const cardOf = async (request: APIRequestContext): Promise<unknown> => {
  const response = await request.get('/api/tables/customers/records/1')
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly fields: { readonly card?: unknown } }).fields.card
}

test.describe('US-SECURITY-DATA-LOSS-PREVENTION: Data Loss Prevention', () => {
  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-001: a reader outside the export audience is answered by the CSV export as by an operation the table does not grant, with a session or an API key, at every spelling of the address, while a reader inside it exports the table',
    { tag: ['@spec', '@domain:security'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: the customer file, exported by billing only, and Victor, an assistant
      await startServerWithSchema(customersApp())
      await executeQuery(SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, VICTOR, 'assistant')
      const created = await page.request.post('/api/auth/api-key/create', {
        data: { name: 'Victor reporting' },
      })
      expect(created.status()).toBe(200)
      const key = ((await created.json()) as { readonly key: string }).key
      const bare = await bareContext(page, (o) => playwright.request.newContext(o))

      // (the answer a table that does not exist gets, to compare with)
      const absent = await page.request.get('/api/tables/9999/export')
      const absentBody = await absent.text()
      expect(absent.status()).toBe(404)

      // WHEN: he exports the table by its id, its name, with a trailing slash,
      // as JSON, and with his key from a context carrying nothing else
      const attempts = [
        await page.request.get(`/api/tables/${CUSTOMERS_ID}/export`),
        await page.request.get('/api/tables/customers/export'),
        await page.request.get(`/api/tables/${CUSTOMERS_ID}/export/`),
        await page.request.get(`/api/tables/${CUSTOMERS_ID}/export?format=json`),
        await bare.get(`/api/tables/${CUSTOMERS_ID}/export`, { headers: { 'x-api-key': key } }),
      ]

      // THEN: each is answered as the absent table is, with no customer in it
      for (const [index, attempt] of attempts.entries()) {
        expect(attempt.status(), String(index)).toBe(404)
        const text = await attempt.text()
        expect(text, String(index)).toBe(absentBody)
        expect(text, String(index)).not.toContain('Papeterie Morel')
      }

      // AND: he still reads the file, which the export rule does not change
      expect((await page.request.get('/api/tables/customers/records')).status()).toBe(200)
      await page.request.post('/api/auth/sign-out')

      // CONTROL: Béa, of billing, exports it
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, BEA, 'billing')
      const csv = await page.request.get(`/api/tables/${CUSTOMERS_ID}/export`)
      expect(csv.status()).toBe(200)
      expect(await csv.text()).toContain('Papeterie Morel')
      await bare.dispose()
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-002: on a page drawing the table, a reader outside the export audience copies nothing from a selection and is told so in a status message, and the printed page leaves the rows out and says so, in English and French',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the customer file in English and French, and Victor, an assistant,
      // whose clipboard holds a line of his own
      await startServerWithSchema(customersApp({ languages: true }))
      await executeQuery(SEED)
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, VICTOR, 'assistant')

      for (const [path, copyOff, printOff] of [
        [
          '/customers',
          'Copying is turned off for this table.',
          'Printing is turned off for this table.',
        ],
        [
          '/fr/customers',
          'La copie est désactivée pour cette table.',
          'L’impression est désactivée pour cette table.',
        ],
      ] as const) {
        await page.goto(path)
        await page.evaluate(() => navigator.clipboard.writeText('my own note'))

        // WHEN: he selects both customers and copies them
        const table = page.locator('#customers-table')
        await table.getByText('Papeterie Morel').click()
        await table.getByText('Reliure Dubois').click({ modifiers: ['Shift'] })
        await page.keyboard.press('ControlOrMeta+c')

        // THEN: his clipboard is untouched, and a status message says why
        expect(await page.evaluate(() => navigator.clipboard.readText()), path).toBe('my own note')
        await expect(page.getByRole('status').filter({ hasText: copyOff }), path).toBeVisible()

        // WHEN: he prints the page
        await page.emulateMedia({ media: 'print' })

        // THEN: no customer is printed, and the printed page says why
        await expect(table.getByText('Papeterie Morel'), path).toBeHidden()
        await expect(page.getByText(printOff), path).toBeVisible()
        await page.emulateMedia({ media: 'screen' })
      }

      // CONTROL: Béa, of billing, copies the selection
      await page.request.post('/api/auth/sign-out')
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, BEA, 'billing')
      await page.goto('/customers')
      const table = page.locator('#customers-table')
      await table.getByText('Papeterie Morel').click()
      await page.keyboard.press('ControlOrMeta+c')
      expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Papeterie Morel')
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-003: a block rule refuses a record whose covered field holds a card number on create, update, batch create and import, naming the field and the detector but never the number, writes nothing and sets off no automation, while a number failing the checksum is accepted',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the customer file, whose notes refuse card numbers, and Béa
      await startServerWithSchema(customersApp())
      await executeQuery(SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, BEA, 'billing')
      const notes = `Card for the deposit: ${CARD}`

      // WHEN: a card number goes into the notes by each write road
      const attempts = {
        create: await page.request.post('/api/tables/customers/records', {
          data: { fields: { company: 'Cartonnage Petit', notes } },
        }),
        update: await page.request.patch('/api/tables/customers/records/2', {
          data: { fields: { notes } },
        }),
        batch: await page.request.post('/api/tables/customers/records/batch', {
          data: { records: [{ fields: { company: 'Cartonnage Petit', notes } }] },
        }),
        import: await page.request.post('/api/tables/customers/records/import', {
          data: {
            records: [{ fields: { company: 'Cartonnage Petit', notes } }],
            strategy: 'create',
          },
        }),
      }

      // THEN: each is refused with 400, naming the field and the detector, never the number
      for (const [road, attempt] of Object.entries(attempts)) {
        expect(attempt.status(), road).toBe(400)
        const body = await attempt.text()
        expect(body, road).toContain('DATA_PROTECTION_BLOCKED')
        expect(body, road).toContain('notes')
        expect(body, road).toContain('card-number')
        expect(body, road).not.toContain('4242')
      }

      // AND: nothing was written, and no automation was set off
      const rows = await executeQuery('SELECT id, notes FROM customers ORDER BY id')
      expect(rows.rows).toEqual([
        { id: 1, notes: 'Pays by card on delivery' },
        { id: 2, notes: 'Invoice monthly' },
      ])
      expect(await findAutomationRunsByName(executeQuery, 'greet-new-customer')).toHaveLength(0)

      // CONTROL: sixteen digits that fail the checksum are an order reference, and are kept
      const reference = await page.request.post('/api/tables/customers/records', {
        data: { fields: { company: 'Cartonnage Petit', notes: `Order ${ORDER_REFERENCE}` } },
      })
      expect(reference.status()).toBe(201)
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-004: a hosted form refuses an answer holding a card number in a covered field before anything is stored, ties the message to that field, keeps the other answers, and reads in French on the French form and without sideways scrolling at 320 pixels',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the customer intake form, in English and French, on a phone
      await startServerWithSchema(customersApp({ languages: true }))
      await page.setViewportSize({ width: 320, height: 720 })

      for (const [path, message] of [
        [
          '/forms/new-customer',
          'This answer looks like a card number, which this form does not accept.',
        ],
        [
          '/forms/new-customer?lang=fr',
          'Cette réponse ressemble à un numéro de carte, que ce formulaire n’accepte pas.',
        ],
      ] as const) {
        // WHEN: a visitor types her card number into the notes and sends the form
        await page.goto(path)
        await page.locator('[name="company"]').fill('Cartonnage Petit')
        await page.locator('[name="notes"]').fill(`Card: ${CARD}`)
        await page.locator('form button[type="submit"]').click()

        // THEN: the notes field is marked invalid and described by the message
        const field = page.locator('[name="notes"]')
        await expect(field, path).toHaveAttribute('aria-invalid', 'true')
        const describedBy = (await field.getAttribute('aria-describedby')) ?? ''
        expect(describedBy, path).not.toBe('')
        await expect(page.locator(`[id="${describedBy.split(' ')[0]}"]`), path).toHaveText(message)

        // AND: her other answer is kept, and the page does not scroll sideways
        await expect(page.locator('[name="company"]'), path).toHaveValue('Cartonnage Petit')
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
          path
        ).toBeLessThanOrEqual(320)
      }

      // AND: nothing was stored
      expect((await executeQuery('SELECT count(*)::int AS n FROM customers')).rows).toEqual([
        { n: 0 },
      ])
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-005: a mask rule shows a reader outside revealTo every card number with its last four digits only, in the records list, a single record and the export, while a role it lists reads the number whole',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the customer file, exportable by viewers too, whose card numbers
      // are revealed to billing only
      await startServerWithSchema(customersApp({ export: ['billing', 'assistant', 'admin'] }))
      await executeQuery(SEED)

      // WHEN: Victor, an assistant, reads Papeterie Morel by each road
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, VICTOR, 'assistant')
      const list = await (await page.request.get('/api/tables/customers/records')).text()
      const single = await cardOf(page.request)
      const csv = await (await page.request.get(`/api/tables/${CUSTOMERS_ID}/export`)).text()

      // THEN: each shows the last four digits only
      expect(single).toBe(MASKED_CARD)
      for (const [road, text] of [
        ['list', list],
        ['export', csv],
      ] as const) {
        expect(text, road).toContain(MASKED_CARD)
        expect(text, road).not.toContain('4242 4242 4242 4242')
      }
      await page.request.post('/api/auth/sign-out')

      // CONTROL: Béa, of billing, reads the number whole, and the stored value is untouched
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, BEA, 'billing')
      expect(await cardOf(page.request)).toBe(CARD)
      expect((await executeQuery('SELECT card FROM customers WHERE id = 1')).rows).toEqual([
        { card: CARD },
      ])
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-006: a reader outside revealTo finds nothing by searching or filtering on a masked number, and her update of another field that sends the masked text back keeps the stored number',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the customer file and Victor, an assistant
      await startServerWithSchema(customersApp())
      await executeQuery(SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, VICTOR, 'assistant')
      const filter = encodeURIComponent(
        JSON.stringify({ and: [{ field: 'card', operator: 'equals', value: CARD }] })
      )

      // WHEN: he searches the file for the number, and filters on it
      const searched = await page.request.get(
        `/api/tables/customers/records?q=${encodeURIComponent('4242 4242 4242 4242')}`
      )
      const filtered = await page.request.get(`/api/tables/customers/records?filter=${filter}`)

      // THEN: neither finds Papeterie Morel
      for (const [road, response] of [
        ['search', searched],
        ['filter', filtered],
      ] as const) {
        expect(response.status(), road).toBe(200)
        expect(await response.text(), road).not.toContain('Papeterie Morel')
      }

      // WHEN: he renames the company, sending back the card as he reads it
      const renamed = await page.request.patch('/api/tables/customers/records/1', {
        data: { fields: { company: 'Papeterie Morel & Fils', card: MASKED_CARD } },
      })

      // THEN: the new name is kept, and so is the stored number
      expect(renamed.status()).toBe(200)
      expect((await executeQuery('SELECT company, card FROM customers WHERE id = 1')).rows).toEqual(
        [{ company: 'Papeterie Morel & Fils', card: CARD }]
      )
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-007: with SOVRIUM_FORM_FILE_UPLOADS=off, an app whose form asks for a file refuses to start naming the form, the question and the variable, while the same app without that question starts, and a value other than on or off refuses to start',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the customer file, booted with or without a file question
      const refusalOf = (fileQuestion: boolean, value: string) =>
        startServerWithSchema(customersApp({ fileQuestion }), {
          mode: 'spawn',
          env: { SOVRIUM_FORM_FILE_UPLOADS: value },
        }).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )

      // WHEN: the intake form asks for the signed contract on a machine that takes no file
      const refusal = await refusalOf(true, 'off')

      // THEN: it refuses to start, naming the form, the question and the variable
      expect(refusal).toBeDefined()
      expect(refusal).toContain('new-customer')
      expect(refusal).toContain('contract')
      expect(refusal).toContain('SOVRIUM_FORM_FILE_UPLOADS')

      // AND: a value other than on or off refuses to start too
      expect(await refusalOf(false, 'disabled')).toContain('SOVRIUM_FORM_FILE_UPLOADS')

      // CONTROL: without the question the app starts on the same machine
      expect(await refusalOf(false, 'off')).toBeUndefined()
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-008: an unknown detector, a covered field that is not a text field, revealTo on a block rule, an undeclared role and an export audience wider than the read audience each refuse to start and name what is wrong',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the customer file, each time with one rule gone wrong
      const base = customersApp()
      const table = base.tables[0]
      const withTable = (patch: Record<string, unknown>) => ({
        ...base,
        tables: [{ ...table, ...patch }],
      })
      const refusalOf = (app: unknown) =>
        startServerWithSchema(app as Parameters<typeof startServerWithSchema>[0], {
          mode: 'spawn',
        }).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )

      const cases: ReadonlyArray<readonly [string, unknown, string]> = [
        [
          'unknown detector',
          withTable({ dataProtection: [{ detect: 'passport', action: 'block' }] }),
          'passport',
        ],
        [
          'not a text field',
          withTable({
            dataProtection: [{ detect: 'card-number', fields: ['contract'], action: 'block' }],
          }),
          'contract',
        ],
        [
          'revealTo on block',
          withTable({
            dataProtection: [{ detect: 'card-number', action: 'block', revealTo: ['billing'] }],
          }),
          'revealTo',
        ],
        [
          'undeclared role',
          withTable({
            dataProtection: [{ detect: 'iban', action: 'mask', revealTo: ['treasurer'] }],
          }),
          'treasurer',
        ],
        [
          'export wider than read',
          withTable({
            permissions: {
              ...table.permissions,
              read: ['billing', 'admin'],
              export: ['billing', 'assistant'],
            },
          }),
          'export',
        ],
      ]
      for (const [name, app, named] of cases) {
        // WHEN: the configuration is booted
        // THEN: it refuses to start, naming what is wrong
        const refusal = await refusalOf(app)
        expect(refusal, name).toBeDefined()
        expect(refusal, name).toContain(named)
      }

      // CONTROL: the customer file as declared starts
      await startServerWithSchema(customersApp())
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-REGRESSION: the customer file keeps its card numbers in, masked to viewers and refused in the notes, and its file questions off on a machine that takes none',
    { tag: '@regression' },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
      signUp,
      ai,
    }) => {
      // GIVEN: one customer file serving every step that shares its config,
      // its visits on a calendar feed and its customers drawn as a list too
      const feedApp = withFeed(['billing', 'admin']) as ReturnType<typeof customersApp>
      await startServerWithSchema({
        ...feedApp,
        pages: [...feedApp.pages, CUSTOMER_LIST_PAGE],
      } as never)
      await executeQuery(SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, VICTOR, 'assistant')

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-001: an assistant may not export the file', async () => {
        expect((await page.request.get(`/api/tables/${CUSTOMERS_ID}/export`)).status()).toBe(404)
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-005: an assistant reads the card masked', async () => {
        expect(await cardOf(page.request)).toBe(MASKED_CARD)
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-006: sending the masked card back keeps the number', async () => {
        await page.request.patch('/api/tables/customers/records/1', {
          data: { fields: { company: 'Papeterie Morel & Fils', card: MASKED_CARD } },
        })
        expect((await executeQuery('SELECT card FROM customers WHERE id = 1')).rows).toEqual([
          { card: CARD },
        ])
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-015: a merge on the masked card and an edited masked card are refused', async () => {
        const merged = await page.request.post('/api/tables/customers/records/upsert', {
          data: {
            records: [{ fields: { company: 'Papeterie Morel (merged)', card: CARD } }],
            fieldsToMergeOn: ['card'],
          },
        })
        expect(merged.status()).toBe(400)
        expect(await merged.text()).toContain('card')
        const edited = await page.request.patch('/api/tables/customers/records/1', {
          data: { fields: { card: '•••• •••• •••• 4243' } },
        })
        expect(edited.status()).toBe(400)
        expect((await executeQuery('SELECT card FROM customers WHERE id = 1')).rows).toEqual([
          { card: CARD },
        ])
      })

      const storedRow = async () =>
        (await executeQuery('SELECT card, notes FROM customers WHERE id = 1')).rows

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-025: an upsert and an overwriting import keep the number sent back masked, and refuse it edited', async () => {
        const company = 'Papeterie Morel & Fils'
        const roads = {
          upsert: (fields: Record<string, string>) =>
            page.request.post('/api/tables/customers/records/upsert', {
              data: { records: [{ fields }], fieldsToMergeOn: ['company'] },
            }),
          import: (fields: Record<string, string>) =>
            page.request.post('/api/tables/customers/records/import', {
              data: { records: [{ fields }], strategy: 'overwrite', mergeOn: 'company' },
            }),
        }
        for (const [road, send] of Object.entries(roads)) {
          const notes = `Delivery on Tuesdays (${road})`
          const echoed = await send({ company, card: MASKED_CARD, notes })
          expect(echoed.status(), road).toBe(200)
          expect(await storedRow(), road).toEqual([{ card: CARD, notes }])
          const edited = await send({ company, card: '•••• •••• •••• 4243' })
          expect(edited.status(), road).toBe(400)
          expect(await edited.text(), road).toContain('card')
          expect(await storedRow(), road).toEqual([{ card: CARD, notes }])
        }
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-003: a card number in the notes is refused', async () => {
        const refused = await page.request.post('/api/tables/customers/records', {
          data: { fields: { company: 'Cartonnage Petit', notes: `Card ${CARD}` } },
        })
        expect(refused.status()).toBe(400)
        expect(await refused.text()).not.toContain('4242')
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-002: an assistant copies nothing from the grid and is told so', async () => {
        await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
        await page.goto('/customers')
        await page.evaluate(() => navigator.clipboard.writeText('my own note'))
        await page.locator('#customers-table').getByText('Papeterie Morel & Fils').click()
        await page.keyboard.press('ControlOrMeta+c')
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('my own note')
        await expect(
          page.getByRole('status').filter({ hasText: 'Copying is turned off for this table.' })
        ).toBeVisible()
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-019: an assistant prints no customer of a list, told so', async () => {
        await page.goto('/customer-list')
        const list = page.locator('#customer-list')
        await expect(list.getByText('Reliure Dubois')).toBeVisible()
        await page.emulateMedia({ media: 'print' })
        await expect(list.getByText('Reliure Dubois')).toBeHidden()
        await expect(page.getByText('Printing is turned off for this table.')).toBeVisible()
        await page.emulateMedia({ media: 'screen' })
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-020: an assistant may not mint the calendar feed', async () => {
        expect(
          (await page.request.post('/api/tables/customers/calendar-feed/token')).status()
        ).toBe(404)
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-004: the intake form refuses a card number in its notes', async () => {
        const refused = await page.request.post('/api/forms/new-customer/submissions', {
          data: { company: 'Cartonnage Petit', notes: `Card: ${CARD}` },
        })
        expect(refused.status()).toBe(400)
        const body = await refused.text()
        expect(body).toContain('This answer looks like a card number')
        expect(body).not.toContain('4242')
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-009: a card after an emoji shows its last four digits only', async () => {
        await executeQuery(
          `INSERT INTO customers (id, company, card) VALUES (9, 'Cartonnage Emoji', '🧾 ${CARD}')`
        )
        const single = await page.request.get('/api/tables/customers/records/9')
        expect(
          ((await single.json()) as { readonly fields: { readonly card?: unknown } }).fields.card
        ).toBe(`🧾 ${MASKED_CARD}`)
        const list = await (await page.request.get('/api/tables/customers/records')).text()
        expect(list).toContain(`🧾 ${MASKED_CARD}`)
        expect(list).not.toContain('4242 4242')
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-010: the export field filter finds no masked card', async () => {
        const exportable = customersWith(
          { views: [{ id: 'all-customers', name: 'All customers' }] },
          { export: ['billing', 'assistant', 'admin'] }
        )
        await startServerWithSchema(
          { ...exportable, forms: [...exportable.forms, DEPOSIT_FORM] } as never,
          { freshDatabase: true }
        )
        await executeQuery(`INSERT INTO customers (company, card) VALUES
          ('Papeterie Morel', '${CARD}'), ('Reliure Dubois', '${DISCOVER}')`)
        await signInAs({ createAuthenticatedUser, executeQuery, signIn }, VICTOR, 'assistant')
        const exported = await page.request.get(
          `/api/tables/${CUSTOMERS_ID}/export?filterField=card&filterValue=${encodeURIComponent(CARD)}`
        )
        expect(exported.status()).toBe(200)
        expect(await exported.text()).not.toContain('Papeterie Morel')
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-011: a sort on a masked card leaves a view in its own order', async () => {
        const response = await page.request.get(
          '/api/tables/customers/views/all-customers/records?sort=card:desc'
        )
        expect(response.status()).toBe(200)
        const { records } = (await response.json()) as {
          readonly records: ReadonlyArray<{ readonly fields: { readonly company: string } }>
        }
        expect(records.map((record) => record.fields.company)).toEqual([
          'Papeterie Morel',
          'Reliure Dubois',
        ])
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-014: drafts and the honeypot store no card, and a refused answer holds no place', async () => {
        const answer = { company: 'Cartonnage Petit', notes: `Deposit card: ${CARD}` }
        expect(
          (
            await page.request.put('/api/forms/deposit-request/autosave', {
              data: { data: answer },
            })
          ).status()
        ).toBe(400)
        expect(
          (
            await page.request.post('/api/forms/deposit-request/drafts', {
              data: { email: VICTOR.email, data: answer },
            })
          ).status()
        ).toBe(400)
        expect(
          (
            await page.request.post('/api/forms/deposit-request/submissions', { data: answer })
          ).status()
        ).toBe(400)
        const corrected = await page.request.post('/api/forms/deposit-request/submissions', {
          data: { company: 'Cartonnage Petit', notes: 'Deposit by bank transfer' },
        })
        expect(corrected.ok()).toBe(true)
        await page.request.post('/api/forms/deposit-request/submissions', {
          data: { ...answer, company: 'Cartonnage Bot', _hp: 'https://cheap-cards.example' },
        })
        const held = await executeQuery(
          `SELECT (SELECT count(*)::int FROM customers WHERE notes LIKE '%4242%')
                + (SELECT count(*)::int FROM system.form_submissions WHERE data::text LIKE '%4242%') AS n`
        )
        expect(held.rows[0]).toEqual({ n: 0 })
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-016: a block rule reads a number however it is written', async () => {
        await startServerWithSchema(LETTERS_APP as never, { freshDatabase: true })
        await createAuthenticatedUser({
          name: 'Agnès Courrier',
          email: 'agnes@atelier-letters.example',
          password: 'Agnes-Letters-2026!',
        })
        for (const [way, fields, detector] of WRITTEN_WAYS) {
          const refused = await page.request.post('/api/tables/letters/records', {
            data: { fields: { subject: 'Deposit', ...fields } },
          })
          expect(refused.status(), way).toBe(400)
          expect(await refused.text(), way).toContain(detector)
        }
        const kept = await page.request.post('/api/tables/letters/records', {
          data: { fields: { subject: 'Deposit', body: '４２４２ ４２４２ ４２４２ ４２４１' } },
        })
        expect(kept.status()).toBe(201)
      })

      /** The reply stored for request `id`, as text. */
      const replyOf = async (id: number) =>
        String(
          (
            (await executeQuery('SELECT reply FROM requests WHERE id = $1', [id])).rows[0] as {
              readonly reply: unknown
            }
          ).reply ?? ''
        )

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-018: a model answer holding a card number is not stored', async () => {
        await ai.seedResponse('repeat the card', `Of course: the card on file for you is ${CARD}.`)
        await ai.seedResponse('opening hours', 'We open at nine, Monday to Saturday.')
        await startServerWithSchema(SUPPORT_APP as never, { freshDatabase: true })
        await createAuthenticatedUser({
          name: 'Agnès Support',
          email: 'agnes@atelier-support.example',
          password: 'Agnes-Support-2026!',
        })
        for (const question of [
          'Could you repeat the card you hold for me?',
          'What are your opening hours?',
        ]) {
          const asked = await page.request.post('/api/tables/requests/records', {
            data: { fields: { question } },
          })
          expect(asked.status()).toBe(201)
        }
        await expect.poll(() => replyOf(2), { timeout: 15_000 }).toContain('We open at nine')
        expect(await replyOf(1)).not.toContain('4242')
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-021: a reader admitted by a record grant exports what it opens', async () => {
        await startServerWithSchema(GRANTED_ACCOUNTS_APP as never, { freshDatabase: true })
        const { user: mona } = await signUp(MONA)
        await createAuthenticatedAdmin({ email: 'admin@atelier-accounts.example' })
        const create = async (company: string) =>
          (
            (await (
              await page.request.post('/api/tables/customers/records', {
                data: { fields: { company, notes: 'Pays monthly' } },
              })
            ).json()) as { readonly id: string }
          ).id
        const morel = await create('Papeterie Morel')
        await create('Reliure Dubois')
        const granted = await page.request.post('/api/tables/user_access/records', {
          data: {
            fields: {
              user_id: mona.id,
              table_slug: 'customers',
              record_ids: [morel],
              role: 'assistant',
            },
          },
        })
        expect(granted.status()).toBe(201)
        await page.request.post('/api/auth/sign-out')
        await signIn({ email: MONA.email, password: MONA.password })
        const exported = await page.request.get('/api/tables/4/export')
        expect(exported.status()).toBe(200)
        const csv = await exported.text()
        expect(csv).toContain('Papeterie Morel')
        expect(csv).not.toContain('Reliure Dubois')
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-011: a view sorted by a masked field refuses to start', async () => {
        const refusal = await refusalOf(
          startServerWithSchema,
          customersWith({
            views: [
              { id: 'by-card', name: 'by-card', sorts: [{ field: 'card', direction: 'asc' }] },
            ],
          })
        )
        expect(refusal).toContain('by-card')
        expect(refusal).toContain('mask')
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-012: a formula reading a masked field refuses to start', async () => {
        const refusal = await refusalOf(startServerWithSchema, readingThrough('card', 'card_hint'))
        expect(refusal).toContain('card_hint')
        expect(refusal).toContain('mask')
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-026: a formula reading a masked field in double quotes refuses to start, its unmasked twin starts', async () => {
        const refusal = await refusalOf(startServerWithSchema, shouting('UPPER("card")'))
        expect(refusal).toContain('card_shout')
        expect(refusal).toContain('mask')
        expect(await refusalOf(startServerWithSchema, shouting('UPPER("company")'))).toBeUndefined()
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-013: a page source sorted by a masked field refuses to start', async () => {
        const refusal = await refusalOf(
          startServerWithSchema,
          listing('sorted-by-number', '/sorted-by-number', {
            sort: [{ field: 'card', direction: 'asc' }],
          })
        )
        expect(refusal).toContain('sorted-by-number')
        expect(refusal).toContain('mask')
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-015: a masked field declared unique refuses to start', async () => {
        const fields = customersApp().tables[0].fields.map((field) =>
          field.name === 'card' ? { ...field, unique: true } : field
        )
        const refusal = await refusalOf(startServerWithSchema, customersWith({ fields }))
        expect(refusal).toContain('card')
        expect(refusal).toContain('mask')
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-022: a component grouping, labelling or searching by a masked field refuses to start', async () => {
        for (const [pageName, key, app] of componentKeyCases('card')) {
          const refusal = await refusalOf(startServerWithSchema, app)
          expect(refusal, pageName).toContain(pageName)
          expect(refusal, pageName).toContain(key)
          expect(refusal, pageName).toContain('mask')
        }
        const [[, , board]] = componentKeyCases('company')
        expect(await refusalOf(startServerWithSchema, board)).toBeUndefined()
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-024: a component template grouping by a masked field refuses to start where it is placed, with the table its placement gives', async () => {
        const base = customersApp()
        const suppliers = {
          id: 5,
          name: 'suppliers',
          fields: [
            { id: 1, name: 'company', type: 'single-line-text' },
            { id: 2, name: 'card', type: 'single-line-text' },
          ],
          permissions: { read: ['billing', 'assistant', 'admin'] },
        }
        const templated = (
          template: Record<string, unknown>,
          placement?: Record<string, unknown>
        ) => ({
          ...base,
          tables: [...base.tables, suppliers],
          components: [template],
          pages: [
            ...base.pages,
            ...(placement === undefined
              ? []
              : [
                  {
                    name: 'card-board',
                    path: '/card-board',
                    meta: { lang: 'en-US', title: 'Cards', description: 'Cards by number' },
                    components: [{ component: 'card-board', ...placement }],
                  },
                ]),
          ],
        })
        const fromVars = {
          ...board('$source'),
          inputs: { source: { kind: 'json', required: true } },
        }
        for (const app of [
          templated(board({ table: 'customers' }), {}),
          templated(fromVars, { vars: { source: { table: 'customers' } } }),
        ]) {
          const refusal = await refusalOf(startServerWithSchema, app)
          expect(refusal).toContain('card-board')
          expect(refusal).toContain('kanbanGroupBy')
          expect(refusal).toContain('mask')
        }
        expect(
          await refusalOf(
            startServerWithSchema,
            templated(fromVars, { vars: { source: { table: 'suppliers' } } })
          )
        ).toBeUndefined()
        expect(
          await refusalOf(startServerWithSchema, templated(board({ table: 'customers' })))
        ).toBeUndefined()
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-029: a component template filtering on a route parameter against a masked field refuses to start where it is placed', async () => {
        const [[, path, dataSource]] = templateSourceCases('card')
        const refusal = await refusalOf(
          startServerWithSchema,
          lookupTemplate(path, dataSource, '$ref')
        )
        expect(refusal).toContain('find-customer')
        expect(refusal).toContain('card')
        expect(refusal).toContain('mask')
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-017: sovrium seed refuses a seed record a block rule refuses', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-dlp-seed-'))
        try {
          const configPath = join(dir, 'app.yaml')
          await writeFile(configPath, SEED_PROJECT_CONFIG, 'utf-8')
          await mkdir(join(dir, 'seed'), { recursive: true })
          await writeFile(
            join(dir, 'seed', 'customers.yaml'),
            `records:\n  - key: morel\n    fields:\n      company: Papeterie Morel\n      notes: "Pays by card ${CARD}"\n`,
            'utf-8'
          )
          const dataDir = join(dir, '.sovrium')
          await mkdir(dataDir, { recursive: true })
          const refused = await captureCliCommand('seed', [configPath], {
            env: {
              DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
              SOVRIUM_DATA_DIR: dataDir,
              AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
            },
          })
          const output = `${refused.stdout}\n${refused.stderr}`
          expect(refused.exitCode, output).not.toBe(0)
          expect(output).toContain('morel')
          expect(output).toContain('card-number')
          expect(output).not.toContain('4242')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-008: an export audience wider than the read audience refuses to start', async () => {
        const base = customersApp()
        const table = base.tables[0]
        const wider = {
          ...base,
          tables: [
            {
              ...table,
              permissions: { ...table.permissions, read: ['billing'], export: ['assistant'] },
            },
          ],
        }
        const refusal = await startServerWithSchema(
          wider as unknown as Parameters<typeof startServerWithSchema>[0],
          { mode: 'spawn', freshDatabase: true }
        ).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )
        expect(refusal).toContain('export')
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-007: a file question refuses to start on a machine that takes none', async () => {
        const refusal = await startServerWithSchema(customersApp({ fileQuestion: true }), {
          mode: 'spawn',
          freshDatabase: true,
          env: { SOVRIUM_FORM_FILE_UPLOADS: 'off' },
        }).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )
        expect(refusal).toContain('SOVRIUM_FORM_FILE_UPLOADS')
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-023: dotted numbers and rich-text attributes are refused, and a reference is masked whole', async () => {
        await startServerWithSchema(
          {
            name: 'atelier-letters',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              roles: [
                { name: 'billing', level: 50 },
                { name: 'assistant', level: 20 },
              ],
            },
            tables: [
              {
                id: 7,
                name: 'letters',
                fields: [
                  { id: 1, name: 'subject', type: 'single-line-text' },
                  { id: 2, name: 'body', type: 'long-text' },
                  { id: 3, name: 'letter', type: 'rich-text' },
                ],
                permissions: { read: 'authenticated', create: 'authenticated' },
                dataProtection: [
                  { detect: 'card-number', action: 'block' },
                  { detect: 'us-ssn', action: 'block' },
                ],
              },
              {
                id: 8,
                name: 'payment_notes',
                fields: [
                  { id: 1, name: 'customer', type: 'single-line-text' },
                  { id: 2, name: 'note', type: 'rich-text' },
                ],
                permissions: { read: ['billing', 'assistant', 'admin'] },
                dataProtection: [
                  {
                    detect: 'card-number',
                    fields: ['note'],
                    action: 'mask',
                    revealTo: ['billing'],
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await signInAs({ createAuthenticatedUser, executeQuery, signIn }, VICTOR, 'assistant')
        const refusedWays = [
          { body: 'Card 4242.4242.4242.4242' },
          { body: 'SSN 078.05.1120' },
          { letter: '<p><a href="https://pay.atelier.example/c/4242424242424242">Pay</a></p>' },
          { letter: '<p><a href="/terms" title="Card 4242 4242 4242 4242">Terms</a></p>' },
        ]
        for (const fields of refusedWays) {
          const refused = await page.request.post('/api/tables/letters/records', {
            data: { fields: { subject: 'Deposit', ...fields } },
          })
          expect(refused.status(), JSON.stringify(fields)).toBe(400)
          expect(await refused.text()).toContain('DATA_PROTECTION_BLOCKED')
        }
        const hidden = '&#52;&#49;&#49;&#49; &#49;&#49;&#49;&#49; &#49;&#49;&#49;&#x31;'
        await executeQuery(
          `INSERT INTO payment_notes (customer, note) VALUES
            ('Papeterie Morel', '<p>Card on file: ${hidden} 1111</p>'),
            ('Reliure Dubois', '<p><a href="https://pay.atelier.example/c/4111111111111111">Pay here</a></p>')`
        )
        const read = await (await page.request.get('/api/tables/payment_notes/records')).text()
        expect(read).toContain('Papeterie Morel')
        expect(read).not.toContain('&#')
        expect(read).not.toContain('41111111')
        expect(read).toContain('1111')
      })

      // The public directory and its order book: one boot serves every
      // page-read and label step of a masked field
      await startServerWithSchema(orderBookApp(), { freshDatabase: true })
      await executeQuery(DIRECTORY_SEED)
      await executeQuery(ORDER_BOOK_SEED)
      await page.context().clearCookies()

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-027: a visitor comparing a masked card on the directory gets no customer, an emptiness test narrowing it', async () => {
        const visitor = await bareContext(page, (o) => playwright.request.newContext(o))
        for (const address of MASKED_COMPARISONS) {
          expect(await directoryRows(visitor, address), address).toEqual([])
        }
        expect(await directoryRows(visitor, 'find.@isNotEmpty:card=true')).toEqual([
          'Papeterie Morel',
          'Reliure Dubois',
        ])
        await visitor.dispose()
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-030: the aggregate read counts no customer for a visitor comparing a masked card', async () => {
        const visitor = await bareContext(page, (o) => playwright.request.newContext(o))
        const visa = `filter=${aggregateFilterOf('contains', '4242')}`
        expect((await aggregateCountOf(visitor, visa, 'visitor')).count).toBe(0)
        await visitor.dispose()
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-028: billing and an administrator narrow the directory by the card', async () => {
        const { user } = await createAuthenticatedUser(BEA_BILLING)
        await grantRoleOn(executeQuery, 'postgres', user.id, 'billing')
        await signIn({ email: BEA_BILLING.email, password: BEA_BILLING.password })
        const visa = `filter=${aggregateFilterOf('contains', '4242')}`
        expect((await aggregateCountOf(page.request, visa, 'billing')).count).toBe(1)
        expect(
          await directoryRows(page.request, `find.@contains:card=${encodeURIComponent('4242')}`)
        ).toEqual(['Papeterie Morel'])
        await page.request.post('/api/auth/sign-out')
        await createAuthenticatedAdmin(ADA_ADMIN)
        expect(await directoryRows(page.request, filterParam('startsWith', '5555'))).toEqual([
          'Reliure Dubois',
        ])
      })

      await test.step('API-SECURITY-DATA-LOSS-PREVENTION-031: a label over the masked card is left out for a visitor and a member, billing gets it whole', async () => {
        await page.request.post('/api/auth/sign-out')
        const visitor = await bareContext(page, (o) => playwright.request.newContext(o))
        await createAuthenticatedUser(MONA_MEMBER)
        const roads = [
          ['visitor', visitor, '/api/tables/2/records'],
          ['member', page.request, '/api/tables/2/records'],
          ['member', page.request, '/api/tables/2/views/open_orders/records'],
        ] as const
        for (const [reader, request, road] of roads) {
          const named = await ordersAt(request, `${road}?labels=customer:company`, reader)
          expect(customerLabels(named.orders), `${reader} ${road}`).toEqual([
            'Papeterie Morel',
            'Reliure Dubois',
          ])
          const asked = await ordersAt(request, `${road}?labels=customer:card`, reader)
          expect(customerLabels(asked.orders), `${reader} ${road}`).toEqual([undefined, undefined])
          expect(asked.orders.map((order) => String(order.fields.customer))).toEqual(['1', '2'])
          for (const hidden of [CARD, OTHER_CARD, '•']) {
            expect(asked.text, `${reader} ${road} holds ${hidden}`).not.toContain(hidden)
          }
        }
        await visitor.dispose()
        await page.request.post('/api/auth/sign-out')
        await signIn({ email: BEA_BILLING.email, password: BEA_BILLING.password })
        const revealed = await ordersAt(
          page.request,
          '/api/tables/2/records?labels=customer:card',
          'billing'
        )
        expect(customerLabels(revealed.orders)).toEqual([CARD, OTHER_CARD])
      })
    }
  )
})

// ─── Every road that reads or writes a covered value (DEC-1412) ───────────────
//
// A mask and a block rule hold on every road: the record and its lists, the export, a view, a
// formula, a page source, a merge, a draft, a seed and a model's answer.

/** A Discover test number: it passes the Luhn check and sorts after the Visa one. */
const DISCOVER = '6011 1111 1111 1117'

/** The workshop's letters, which refuse card numbers and IBANs anywhere and addresses in their body. */
const LETTERS_APP = {
  name: 'atelier-letters',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 7,
      name: 'letters',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' },
        { id: 2, name: 'body', type: 'long-text' },
        { id: 3, name: 'letter', type: 'rich-text' },
      ],
      permissions: { read: 'authenticated', create: 'authenticated' },
      dataProtection: [
        { detect: 'card-number', action: 'block' },
        { detect: 'iban', action: 'block' },
        { detect: 'email', fields: ['body'], action: 'block' },
      ],
    },
  ],
} as const

/** Ways of writing a value a block rule refuses, and the detector each one meets. */
const WRITTEN_WAYS: ReadonlyArray<readonly [string, Record<string, unknown>, string]> = [
  ['fullwidth digits', { body: '４２４２ ４２４２ ４２４２ ４２４２' }, 'card-number'],
  ['Arabic-Indic digits', { body: '٤٢٤٢ ٤٢٤٢ ٤٢٤٢ ٤٢٤٢' }, 'card-number'],
  ['no-break spaces', { body: '4242\u00a04242\u00a04242\u00a04242' }, 'card-number'],
  ['zero-width spaces', { body: '4242\u200b4242\u200b4242\u200b4242' }, 'card-number'],
  ['doubled spaces', { body: '4242  4242  4242  4242' }, 'card-number'],
  ['slashes', { body: '4242/4242/4242/4242' }, 'card-number'],
  ['split by tags', { letter: '<p>Card: 4242 <strong>4242</strong> 4242 4242</p>' }, 'card-number'],
  ['lowercase IBAN', { body: 'fr76 3000 6000 0112 3456 7890 189' }, 'iban'],
  ['fullwidth at sign', { body: 'Write to paul＠atelier-books.example' }, 'email'],
  ['JSON number', { body: 4_242_424_242_424_242 }, 'card-number'],
]

/** A project whose customers refuse card numbers in their notes, as `sovrium seed` reads it. */
const SEED_PROJECT_CONFIG = `name: atelier-customers-seed
tables:
  - id: 1
    name: customers
    fields:
      - id: 1
        name: company
        type: single-line-text
      - id: 2
        name: notes
        type: long-text
    dataProtection:
      - detect: card-number
        fields: [notes]
        action: block
`

/** A support inbox whose replies a model drafts, on a table refusing card numbers in every text. */
const SUPPORT_APP = {
  name: 'atelier-support',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 8,
      name: 'requests',
      fields: [
        { id: 1, name: 'question', type: 'long-text' },
        {
          id: 2,
          name: 'reply',
          type: 'ai-generate',
          sourceFields: ['question'],
          prompt: 'Draft a reply to this customer: {{question}}',
          computeOn: 'create',
        },
      ],
      permissions: { read: 'authenticated', create: 'authenticated' },
      dataProtection: [{ detect: 'card-number', action: 'block' }],
    },
  ],
}

/** The customer file drawn as a list on its own page. */
const CUSTOMER_LIST_PAGE = {
  name: 'customer-list',
  path: '/customer-list',
  meta: { lang: 'en-US', title: 'Customer list', description: 'Every customer' },
  components: [
    {
      type: 'list',
      props: { id: 'customer-list' },
      dataSource: { table: 'customers' },
      children: [{ type: 'text', content: '$record.company' }],
    },
  ],
}

/** A deposit form, one answer per account, with drafts, autosave and a honeypot. */
const DEPOSIT_FORM = {
  id: 2,
  name: 'deposit-request',
  title: 'Deposit request',
  submitTo: { table: 'customers' },
  access: { require: 'authenticated' },
  availability: { oneResponsePer: 'account' },
  saveAndResume: { enabled: true, autosave: true },
  fields: [
    { kind: 'table-field', column: 'company', label: 'Company', required: true },
    { kind: 'table-field', column: 'notes', label: 'Notes' },
  ],
}

/** The customer file whose assistants are given customers one by one, through record grants. */
const GRANTED_ACCOUNTS_APP = {
  name: 'atelier-accounts',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [
      { name: 'billing', level: 50 },
      { name: 'assistant', level: 20 },
    ],
    scopeTables: ['customers'],
  },
  tables: [
    {
      id: 4,
      name: 'customers',
      fields: [
        { id: 1, name: 'company', type: 'single-line-text' },
        { id: 2, name: 'notes', type: 'long-text' },
      ],
      permissions: {
        read: ['billing', 'assistant', 'admin'],
        create: ['admin'],
        export: ['billing', 'assistant', 'admin'],
      },
      rowLevelPermissions: {
        read: {
          when: { field: 'id', operator: 'in', value: '$currentUser.assignments.customers' },
        },
      },
    },
  ],
}

const MONA = {
  name: 'Mona Member',
  email: 'mona@atelier-accounts.example',
  password: 'Mona-Member-2026!',
}

/** Boot `app` in a spawned server and return the refusal it ends on, or `undefined` once started. */
const refusalOf = (
  startServerWithSchema: (
    app: never,
    options: { readonly mode: 'spawn'; readonly freshDatabase: true }
  ) => Promise<unknown>,
  app: unknown
): Promise<string | undefined> =>
  startServerWithSchema(app as never, { mode: 'spawn', freshDatabase: true }).then(
    () => undefined,
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )

/** The customer file with `patch` laid over its table. */
const customersWith = (patch: Record<string, unknown>, options = {}) => {
  const base = customersApp(options)
  return { ...base, tables: [{ ...base.tables[0], ...patch }] }
}

/** The customer file with a formula field `card_shout` computing `formula`. */
const shouting = (formula: string) =>
  customersWith({
    fields: [
      ...customersApp().tables[0].fields,
      { id: 5, name: 'card_shout', type: 'formula', formula, resultType: 'text' },
    ],
  })

/**
 * The customer file and its payments, with one field (`only`, or every one)
 * reading `field` of a customer: a formula, an AI summary, a relationship's
 * display and a lookup.
 */
const readingThrough = (field: 'card' | 'company', only?: string) => {
  const base = customersApp()
  const customers = base.tables[0]
  const computed = [
    { id: 5, name: 'card_hint', type: 'formula', formula: field, resultType: 'text' },
    { id: 6, name: 'card_summary', type: 'ai-summary', sourceFields: [field] },
  ].filter((candidate) => only === undefined || candidate.name === only)
  const payment = [
    {
      id: 2,
      name: 'customer',
      type: 'relationship',
      relatedTable: 'customers',
      relationType: 'many-to-one',
      ...(only === undefined || only === 'customer' ? { displayField: field } : {}),
    },
    ...(only === undefined || only === 'customer_card'
      ? [
          {
            id: 3,
            name: 'customer_card',
            type: 'lookup',
            relationshipField: 'customer',
            relatedField: field,
          },
        ]
      : []),
  ]
  return {
    ...base,
    tables: [
      { ...customers, fields: [...customers.fields, ...computed] },
      {
        id: 5,
        name: 'payments',
        fields: [{ id: 1, name: 'amount', type: 'decimal' }, ...payment],
        permissions: { read: ['billing', 'assistant', 'admin'] },
      },
    ],
  }
}

/** The customer file with a page `name` at `path` listing customers from `dataSource`. */
const listing = (name: string, path: string, dataSource: Record<string, unknown>) => {
  const base = customersApp()
  return {
    ...base,
    pages: [
      ...base.pages,
      {
        name,
        path,
        meta: { lang: 'en-US', title: 'Lookup', description: 'Find a customer' },
        components: [
          {
            type: 'list',
            props: { id: `${name}-list` },
            dataSource: { table: 'customers', ...dataSource },
            children: [{ type: 'text', content: '$record.company' }],
          },
        ],
      },
    ],
  }
}
/** Three page sources reading `field`: a route parameter, a filter and a sort. */
const pageSourceCases = (field: 'card' | 'company') =>
  [
    [
      'by-number',
      listing('by-number', `/by-number/:${field}`, {
        filter: [{ field, operator: 'eq', value: `$param.${field}` }],
      }),
    ],
    [
      'visa-holders',
      listing('visa-holders', '/visa-holders', {
        filter: [{ field, operator: 'contains', value: '4242' }],
      }),
    ],
    [
      'sorted-by-number',
      listing('sorted-by-number', '/sorted-by-number', {
        sort: [{ field, direction: 'asc' }],
      }),
    ],
  ] as const

/** The customer file with its visits on a calendar feed, exported by `exportTo`. */
const withFeed = (exportTo: readonly string[] | 'none') => {
  const app = customersApp({ export: exportTo })
  const customers = app.tables[0]
  return {
    ...app,
    tables: [
      {
        ...customers,
        fields: [...customers.fields, { id: 5, name: 'next_visit', type: 'date' }],
        calendarFeed: { start: 'next_visit', title: 'company' },
      },
    ],
  } as never
}

/**
 * The customer file with its next visit and its workshop's site, and a page
 * `name` drawing the customers through `component`.
 */
const drawnBy = (name: string, component: Record<string, unknown>) => {
  const base = customersApp()
  const customers = base.tables[0]
  return {
    ...base,
    tables: [
      {
        ...customers,
        fields: [
          ...customers.fields,
          { id: 5, name: 'next_visit', type: 'date' },
          { id: 6, name: 'site', type: 'geolocation' },
        ],
      },
    ],
    pages: [
      ...base.pages,
      {
        name,
        path: `/${name}`,
        meta: { lang: 'en-US', title: 'Customers', description: 'The customer file' },
        components: [{ props: { id: `${name}-view` }, ...component }],
      },
    ],
  }
}

/** Six components keyed by `field`: a board's columns, a chart's grouping, a calendar's and a map's labels, a search, a timeline's lanes. */
const componentKeyCases = (field: 'card' | 'company') =>
  [
    [
      'customer-board',
      'kanbanGroupBy',
      drawnBy('customer-board', {
        type: 'kanban',
        dataSource: { table: 'customers' },
        kanbanGroupBy: { field },
      }),
    ],
    [
      'customer-chart',
      'groupBy',
      drawnBy('customer-chart', {
        type: 'chart',
        chartType: 'bar',
        dataSource: { table: 'customers' },
        chartAggregate: { function: 'count', groupBy: field },
      }),
    ],
    [
      'visit-calendar',
      'labelField',
      drawnBy('visit-calendar', {
        type: 'event-calendar',
        dataSource: { table: 'customers' },
        dateField: 'next_visit',
        labelField: field,
      }),
    ],
    [
      'site-map',
      'labelField',
      drawnBy('site-map', {
        type: 'map',
        dataSource: { table: 'customers' },
        locationField: 'site',
        labelField: field,
      }),
    ],
    [
      'customer-search',
      'searchFields',
      drawnBy('customer-search', {
        type: 'list',
        dataSource: { table: 'customers', mode: 'search', searchFields: [field] },
        children: [{ type: 'text', content: '$record.company' }],
      }),
    ],
    [
      'visit-timeline',
      'groupBy',
      drawnBy('visit-timeline', {
        type: 'timeline',
        dataSource: { table: 'customers' },
        props: {
          id: 'visit-timeline-view',
          startField: 'next_visit',
          labelField: 'company',
          groupBy: field,
        },
      }),
    ],
  ] as const

/** A board template grouping the customers it is given by their card. */
const board = (dataSource: unknown) => ({
  name: 'card-board',
  type: 'kanban',
  props: { id: 'card-board-view' },
  dataSource,
  kanbanGroupBy: { field: 'card' },
})

test.describe('US-SECURITY-DATA-LOSS-PREVENTION: what a mask, a block rule and an export audience cover', () => {
  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-009: a masked value preceded by a character outside the Basic Multilingual Plane shows its last four digits only, with the mask on the characters it matched, in a single record and the records list',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: Papeterie Morel's card kept with the receipt emoji the clerk pasted before it
      await startServerWithSchema(customersApp())
      await executeQuery(
        `INSERT INTO customers (company, card) VALUES ('Papeterie Morel', '🧾 ${CARD}')`
      )

      // WHEN: Victor, an assistant, reads the record and the list
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, VICTOR, 'assistant')
      const single = await cardOf(page.request)
      const list = await (await page.request.get('/api/tables/customers/records')).text()

      // THEN: the emoji stays, and only the last four digits of the number show
      expect(single).toBe(`🧾 ${MASKED_CARD}`)
      expect(list).toContain(`🧾 ${MASKED_CARD}`)
      expect(list).not.toContain('4242 4242')
      await page.request.post('/api/auth/sign-out')

      // CONTROL: Béa, of billing, reads it whole
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, BEA, 'billing')
      expect(await cardOf(page.request)).toBe(`🧾 ${CARD}`)
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-010: the export field filter, used by a reader outside revealTo on a masked field, matches no record for the whole number or its masked text, while a reader revealTo lists finds the record',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the customer file, exportable by assistants too, and Victor, an assistant
      await startServerWithSchema(customersApp({ export: ['billing', 'assistant', 'admin'] }))
      await executeQuery(SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, VICTOR, 'assistant')
      const exportWhere = async (value: string) =>
        (
          await page.request.get(
            `/api/tables/${CUSTOMERS_ID}/export?filterField=card&filterValue=${encodeURIComponent(value)}`
          )
        ).text()

      // CONTROL: his export of the whole file lists both customers
      expect(await (await page.request.get(`/api/tables/${CUSTOMERS_ID}/export`)).text()).toContain(
        'Reliure Dubois'
      )

      // WHEN: he exports the customers whose card is the real number, then the masked text
      const byNumber = await exportWhere(CARD)
      const byMask = await exportWhere(MASKED_CARD)

      // THEN: neither lists Papeterie Morel
      expect(byNumber).not.toContain('Papeterie Morel')
      expect(byMask).not.toContain('Papeterie Morel')
      await page.request.post('/api/auth/sign-out')

      // CONTROL: Béa, of billing, finds the customer by the number
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, BEA, 'billing')
      expect(await exportWhere(CARD)).toContain('Papeterie Morel')
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-011: a view whose own sorts, grouping or filters name a masked field refuses to start naming the view, the field and the mask rule, and a sort a reader outside revealTo asks of a view records on a masked field leaves them in the view own order',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN / WHEN: a view sorted, grouped or filtered by the masked card
      const views: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
        ['by-card', { sorts: [{ field: 'card', direction: 'asc' }] }],
        ['grouped-by-card', { groupBy: { field: 'card' } }],
        [
          'visa-holders',
          { filters: { and: [{ field: 'card', operator: 'contains', value: '4242' }] } },
        ],
      ]
      for (const [id, shape] of views) {
        const refusal = await refusalOf(
          startServerWithSchema,
          customersWith({ views: [{ id, name: id, ...shape }] })
        )
        // THEN: it refuses to start, naming the view, the field and the mask rule
        expect(refusal, id).toBeDefined()
        expect(refusal, id).toContain(id)
        expect(refusal, id).toContain('card')
        expect(refusal, id).toContain('mask')
      }

      // GIVEN: the file with a plain view of every customer, and two cards whose
      // stored order is the reverse of the view's
      await startServerWithSchema(
        customersWith({ views: [{ id: 'all-customers', name: 'All customers' }] }) as never
      )
      await executeQuery(`INSERT INTO customers (company, card) VALUES
        ('Papeterie Morel', '${CARD}'), ('Reliure Dubois', '${DISCOVER}')`)
      const companiesSortedByCard = async () => {
        const response = await page.request.get(
          '/api/tables/customers/views/all-customers/records?sort=card:desc'
        )
        expect(response.status()).toBe(200)
        const { records } = (await response.json()) as {
          readonly records: ReadonlyArray<{ readonly fields: { readonly company: string } }>
        }
        return records.map((record) => record.fields.company)
      }

      // WHEN: Victor, an assistant, asks the view for the customers by card, highest first
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, VICTOR, 'assistant')

      // THEN: they come in the view's own order, not by the stored numbers
      expect(await companiesSortedByCard()).toEqual(['Papeterie Morel', 'Reliure Dubois'])
      await page.request.post('/api/auth/sign-out')

      // CONTROL: for Béa, of billing, the same sort orders by the number
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, BEA, 'billing')
      expect(await companiesSortedByCard()).toEqual(['Reliure Dubois', 'Papeterie Morel'])
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-012: a formula reading a masked field, a lookup of a masked field, an AI-compute field reading one and a relationship displaying one each refuse to start naming the field and the mask rule, while the same fields on an unmasked field start',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the customer file and its payments, each reading the customer's
      // card (or, for the control, its company) through another field
      for (const only of ['card_hint', 'card_summary', 'customer', 'customer_card']) {
        // WHEN: one field reads the masked card
        const refusal = await refusalOf(startServerWithSchema, readingThrough('card', only))
        // THEN: it refuses to start, naming the field and the mask rule
        expect(refusal, only).toBeDefined()
        expect(refusal, only).toContain(only)
        expect(refusal, only).toContain('mask')
      }

      // CONTROL: the same fields reading the company start
      expect(await refusalOf(startServerWithSchema, readingThrough('company'))).toBeUndefined()
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-026: a formula reading a masked field refuses to start whether it names the field bare or in double quotes, naming the formula and the mask rule, and the same formula over an unmasked field starts',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the customer file with a formula shouting a customer's field,
      // written with the field's name bare or in double quotes
      for (const formula of ['UPPER(card)', 'UPPER("card")']) {
        // WHEN: the formula reads the masked card
        const refusal = await refusalOf(startServerWithSchema, shouting(formula))

        // THEN: it refuses to start, naming the formula and the mask rule
        expect(refusal, formula).toBeDefined()
        expect(refusal, formula).toContain('card_shout')
        expect(refusal, formula).toContain('mask')
      }

      // CONTROL: the same formula over the company starts, in either spelling
      for (const formula of ['UPPER(company)', 'UPPER("company")']) {
        expect(await refusalOf(startServerWithSchema, shouting(formula)), formula).toBeUndefined()
      }
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-013: a page data source whose filter or sort names a masked field, or which matches a route parameter against one, refuses to start naming the page, the field and the mask rule, while the same source on an unmasked field starts',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the customer file with a page listing customers, one way each
      for (const [page, app] of pageSourceCases('card')) {
        // WHEN: the source reads the masked card
        const refusal = await refusalOf(startServerWithSchema, app)
        // THEN: it refuses to start, naming the page, the field and the mask rule
        expect(refusal, page).toBeDefined()
        expect(refusal, page).toContain(page)
        expect(refusal, page).toContain('card')
        expect(refusal, page).toContain('mask')
      }

      // CONTROL: the same sources reading the company start
      for (const [page, app] of pageSourceCases('company')) {
        expect(await refusalOf(startServerWithSchema, app), page).toBeUndefined()
      }
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-014: a saved draft and an autosave holding a card number in a covered field are refused as a submission is and store nothing, no row holds the number when the honeypot catches the answer, and a refused answer on a one-response form can be corrected and sent',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the customer file and its deposit form, one answer per account,
      // with drafts, autosave and a honeypot
      const base = customersApp()
      await startServerWithSchema({
        ...base,
        forms: [
          {
            id: 2,
            name: 'deposit-request',
            title: 'Deposit request',
            submitTo: { table: 'customers' },
            access: { require: 'authenticated' },
            availability: { oneResponsePer: 'account' },
            saveAndResume: { enabled: true, autosave: true },
            fields: [
              { kind: 'table-field', column: 'company', label: 'Company', required: true },
              { kind: 'table-field', column: 'notes', label: 'Notes' },
            ],
          },
        ],
      } as never)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, VICTOR, 'assistant')
      const answer = { company: 'Cartonnage Petit', notes: `Deposit card: ${CARD}` }
      const expectRefused = async (response: Awaited<ReturnType<typeof page.request.post>>) => {
        expect(response.status()).toBe(400)
        const body = await response.text()
        expect(body).toContain('This answer looks like a card number')
        expect(body).not.toContain('4242')
      }
      const rowsHoldingTheNumber = async () =>
        (
          await executeQuery(
            `SELECT (SELECT count(*)::int FROM customers WHERE notes LIKE '%4242%')
                  + (SELECT count(*)::int FROM system.form_submissions WHERE data::text LIKE '%4242%') AS n`
          )
        ).rows[0]

      // WHEN: his answer holding the card is autosaved, then saved as a draft
      await expectRefused(
        await page.request.put('/api/forms/deposit-request/autosave', { data: { data: answer } })
      )
      await expectRefused(
        await page.request.post('/api/forms/deposit-request/drafts', {
          data: { email: VICTOR.email, data: answer },
        })
      )

      // THEN: each is refused as a submission is, and nothing holds the number
      expect(await rowsHoldingTheNumber()).toEqual({ n: 0 })

      // WHEN: he sends it, is refused, and sends it again without the card
      await expectRefused(
        await page.request.post('/api/forms/deposit-request/submissions', { data: answer })
      )
      const corrected = await page.request.post('/api/forms/deposit-request/submissions', {
        data: { company: 'Cartonnage Petit', notes: 'Deposit by bank transfer' },
      })

      // THEN: the corrected answer is taken: the refused one held no place
      expect(corrected.ok()).toBe(true)
      await page.request.post('/api/auth/sign-out')

      // WHEN: a bot signed in as Béa fills the honeypot and the card
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, BEA, 'billing')
      await page.request.post('/api/forms/deposit-request/submissions', {
        data: { ...answer, _hp: 'https://cheap-cards.example' },
      })

      // THEN: still no row anywhere holds the number
      expect(await rowsHoldingTheNumber()).toEqual({ n: 0 })
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-015: a masked field declared unique refuses to start, a merge on a masked field by a reader outside revealTo is refused naming the field, and her edited value still holding the mask character is refused and changes nothing, while sending back what she reads is kept',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN / WHEN: the card is declared unique
      const base = customersApp()
      const customers = base.tables[0]
      const unique = await refusalOf(
        startServerWithSchema,
        customersWith({
          fields: customers.fields.map((field) =>
            field.name === 'card' ? { ...field, unique: true } : field
          ),
        })
      )
      // THEN: it refuses to start, naming the field and the mask rule
      expect(unique).toBeDefined()
      expect(unique).toContain('card')
      expect(unique).toContain('mask')

      // GIVEN: the customer file and Victor, an assistant
      await startServerWithSchema(customersApp())
      await executeQuery(SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, VICTOR, 'assistant')
      const mergeOnCard = () =>
        page.request.post('/api/tables/customers/records/upsert', {
          data: {
            records: [{ fields: { company: 'Papeterie Morel (merged)', card: CARD } }],
            fieldsToMergeOn: ['card'],
          },
        })

      // WHEN: he upserts a customer merging on the card
      const merged = await mergeOnCard()

      // THEN: it is refused naming the field, and nothing changes
      expect(merged.status()).toBe(400)
      expect(await merged.text()).toContain('card')
      expect(
        (
          await executeQuery(
            "SELECT count(*)::int AS n FROM customers WHERE company LIKE '%merged%'"
          )
        ).rows
      ).toEqual([{ n: 0 }])

      // WHEN: he edits the masked card he reads, changing its last digit
      const edited = await page.request.patch('/api/tables/customers/records/1', {
        data: { fields: { card: '•••• •••• •••• 4243' } },
      })

      // THEN: it is refused naming the field, and the stored number is unchanged
      expect(edited.status()).toBe(400)
      expect(await edited.text()).toContain('card')
      expect((await executeQuery('SELECT card FROM customers WHERE id = 1')).rows).toEqual([
        { card: CARD },
      ])

      // CONTROL: sending back exactly what he reads is kept, and Béa, of
      // billing, merges on the card
      const echoed = await page.request.patch('/api/tables/customers/records/1', {
        data: { fields: { company: 'Papeterie Morel & Fils', card: MASKED_CARD } },
      })
      expect(echoed.status()).toBe(200)
      await page.request.post('/api/auth/sign-out')
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, BEA, 'billing')
      expect((await mergeOnCard()).status()).toBe(200)
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-016: a block rule refuses a card number written with fullwidth or Arabic-Indic digits, no-break or zero-width spaces, doubled spaces or slashes, or split by tags in rich text, a lowercase IBAN, an address with a fullwidth at sign and a card number sent as a JSON number',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a workshop's letters, which refuse card numbers and IBANs
      // anywhere and email addresses in their body
      await startServerWithSchema({
        name: 'atelier-letters',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 7,
            name: 'letters',
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text' },
              { id: 2, name: 'body', type: 'long-text' },
              { id: 3, name: 'letter', type: 'rich-text' },
            ],
            permissions: { read: 'authenticated', create: 'authenticated' },
            dataProtection: [
              { detect: 'card-number', action: 'block' },
              { detect: 'iban', action: 'block' },
              { detect: 'email', fields: ['body'], action: 'block' },
            ],
          },
        ],
      })
      await createAuthenticatedUser({
        name: 'Agnès Courrier',
        email: 'agnes@atelier-letters.example',
        password: 'Agnes-Letters-2026!',
      })
      const send = (fields: Record<string, unknown>) =>
        request.post('/api/tables/letters/records', {
          data: { fields: { subject: 'Deposit', ...fields } },
        })

      const ways: ReadonlyArray<readonly [string, Record<string, unknown>, string]> = [
        ['fullwidth digits', { body: '４２４２ ４２４２ ４２４２ ４２４２' }, 'card-number'],
        ['Arabic-Indic digits', { body: '٤٢٤٢ ٤٢٤٢ ٤٢٤٢ ٤٢٤٢' }, 'card-number'],
        ['no-break spaces', { body: '4242 4242 4242 4242' }, 'card-number'],
        ['zero-width spaces', { body: '4242​4242​4242​4242' }, 'card-number'],
        ['doubled spaces', { body: '4242  4242  4242  4242' }, 'card-number'],
        ['slashes', { body: '4242/4242/4242/4242' }, 'card-number'],
        [
          'split by tags',
          { letter: '<p>Card: 4242 <strong>4242</strong> 4242 4242</p>' },
          'card-number',
        ],
        ['lowercase IBAN', { body: 'fr76 3000 6000 0112 3456 7890 189' }, 'iban'],
        ['fullwidth at sign', { body: 'Write to paul＠atelier-books.example' }, 'email'],
        ['JSON number', { body: 4_242_424_242_424_242 }, 'card-number'],
      ]
      for (const [way, fields, detector] of ways) {
        // WHEN: the value is written that way
        const refused = await send(fields)
        // THEN: it is refused, naming the detector
        expect(refused.status(), way).toBe(400)
        const body = await refused.text()
        expect(body, way).toContain('DATA_PROTECTION_BLOCKED')
        expect(body, way).toContain(detector)
      }

      // CONTROL: sixteen fullwidth digits that fail the checksum, and a plain
      // letter, are kept
      expect((await send({ body: '４２４２ ４２４２ ４２４２ ４２４１' })).status()).toBe(201)
      expect((await send({ body: 'Thank you for the order.' })).status()).toBe(201)
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-017: sovrium seed refuses a seed record holding a value a block rule refuses, naming the file, the record, the field and the detector but never the value, and writes no record of the run, while the same seed without that value is written',
    { tag: ['@spec', '@domain:security'] },
    async () => {
      // GIVEN: a project whose customers refuse card numbers in their notes,
      // seeded with a record that holds one
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-dlp-seed-'))
      try {
        const configPath = join(dir, 'app.yaml')
        await writeFile(
          configPath,
          `name: atelier-customers-seed
tables:
  - id: 1
    name: customers
    fields:
      - id: 1
        name: company
        type: single-line-text
      - id: 2
        name: notes
        type: long-text
    dataProtection:
      - detect: card-number
        fields: [notes]
        action: block
`,
          'utf-8'
        )
        await mkdir(join(dir, 'seed'), { recursive: true })
        const seedWith = (notes: string) =>
          writeFile(
            join(dir, 'seed', 'customers.yaml'),
            `records:
  - key: dubois
    fields:
      company: Reliure Dubois
      notes: Invoice monthly
  - key: morel
    fields:
      company: Papeterie Morel
      notes: "${notes}"
`,
            'utf-8'
          )
        const dataDir = join(dir, '.sovrium')
        await mkdir(dataDir, { recursive: true })
        const dbPath = join(dataDir, 'database.db')
        const env = {
          DATABASE_URL: `file:${dbPath}`,
          SOVRIUM_DATA_DIR: dataDir,
          AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
        }
        await seedWith(`Pays by card ${CARD}`)

        // WHEN: the project is seeded
        const refused = await captureCliCommand('seed', [configPath], { env })

        // THEN: it fails, naming the file, the record, the field and the
        // detector, never the number, and writes no record
        const output = `${refused.stdout}\n${refused.stderr}`
        expect(refused.exitCode, output).not.toBe(0)
        expect(output).toContain('customers')
        expect(output).toContain('morel')
        expect(output).toContain('notes')
        expect(output).toContain('card-number')
        expect(output).not.toContain('4242')
        const db = new SqliteTestManager(dbPath)
        const count = async () =>
          (await db.executeQuery('SELECT count(*) AS n FROM customers').catch(() => ({ rows: [] })))
            .rows as ReadonlyArray<{ readonly n: number }>
        expect((await count())[0]?.n ?? 0).toBe(0)

        // CONTROL: the same seed without the number is written
        await seedWith('Pays by card on delivery')
        const written = await captureCliCommand('seed', [configPath], { env })
        expect(written.exitCode, `${written.stdout}\n${written.stderr}`).toBe(0)
        expect((await count())[0]?.n).toBe(2)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-018: an AI-compute field whose model answer holds a card number is held to the table block rules: the answer is not stored and the field keeps what it held, while an answer holding none is stored',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser, ai }) => {
      // GIVEN: a support inbox whose replies are drafted by a model, on a table
      // that refuses card numbers in every text it holds
      await ai.seedResponse('repeat the card', `Of course: the card on file for you is ${CARD}.`)
      await ai.seedResponse('opening hours', 'We open at nine, Monday to Saturday.')
      await startServerWithSchema({
        name: 'atelier-support',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 8,
            name: 'requests',
            fields: [
              { id: 1, name: 'question', type: 'long-text' },
              {
                id: 2,
                name: 'reply',
                type: 'ai-generate',
                sourceFields: ['question'],
                prompt: 'Draft a reply to this customer: {{question}}',
                computeOn: 'create',
              },
            ],
            permissions: { read: 'authenticated', create: 'authenticated' },
            dataProtection: [{ detect: 'card-number', action: 'block' }],
          },
        ],
      })
      await createAuthenticatedUser({
        name: 'Agnès Support',
        email: 'agnes@atelier-support.example',
        password: 'Agnes-Support-2026!',
      })

      // WHEN: a customer asks for her card, then another for the opening hours
      for (const question of [
        'Could you repeat the card you hold for me?',
        'What are your opening hours?',
      ]) {
        const asked = await request.post('/api/tables/requests/records', {
          data: { fields: { question } },
        })
        expect(asked.status()).toBe(201)
      }
      const reply = async (id: number) =>
        String(
          (
            (await executeQuery('SELECT reply FROM requests WHERE id = $1', [id])).rows[0] as {
              readonly reply: unknown
            }
          ).reply ?? ''
        )

      // THEN: the answer holding no number is stored (which also proves the
      // model's answers are written back, in order)
      await expect.poll(() => reply(2), { timeout: 15_000 }).toContain('We open at nine')

      // AND: the answer holding the card number is not
      expect(await reply(1)).not.toContain('4242')
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-019: on a page, a reader outside the export audience prints no record of a list, told so, while a reader inside it prints the list',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the customer file drawn as a list on its own page, and Victor, an assistant
      const base = customersApp()
      await startServerWithSchema({
        ...base,
        pages: [
          ...base.pages,
          {
            name: 'customer-list',
            path: '/customer-list',
            meta: { lang: 'en-US', title: 'Customer list', description: 'Every customer' },
            components: [
              {
                type: 'list',
                props: { id: 'customer-list' },
                dataSource: { table: 'customers' },
                children: [{ type: 'text', content: '$record.company' }],
              },
            ],
          },
        ],
      } as never)
      await executeQuery(SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, VICTOR, 'assistant')
      await page.goto('/customer-list')
      const list = page.locator('#customer-list')
      await expect(list.getByText('Papeterie Morel')).toBeVisible()

      // WHEN: he prints the page
      await page.emulateMedia({ media: 'print' })

      // THEN: no customer is printed, and the printed page says why
      await expect(list.getByText('Papeterie Morel')).toBeHidden()
      await expect(page.getByText('Printing is turned off for this table.')).toBeVisible()
      await page.emulateMedia({ media: 'screen' })
      await page.request.post('/api/auth/sign-out')

      // CONTROL: Béa, of billing, prints the list
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, BEA, 'billing')
      await page.goto('/customer-list')
      await page.emulateMedia({ media: 'print' })
      await expect(page.locator('#customer-list').getByText('Papeterie Morel')).toBeVisible()
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-020: a reader outside the export audience is answered 404 when she mints the table calendar feed, and the feed she already holds answers 404, while a reader inside it reads the feed',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the customer file with its visits on a calendar feed, exportable
      // by every reader, and Victor, an assistant, who subscribes to it
      await startServerWithSchema(withFeed('none'))
      await executeQuery(
        `INSERT INTO customers (company, card, next_visit) VALUES ('Papeterie Morel', '${CARD}', '2026-12-03')`
      )
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, VICTOR, 'assistant')
      const mint = () => page.request.post('/api/tables/customers/calendar-feed/token')
      const minted = await mint()
      expect(minted.status()).toBe(201)
      const feedPath = new URL(((await minted.json()) as { readonly url: string }).url).pathname
      expect((await page.request.get(feedPath)).status()).toBe(200)

      // WHEN: the table's export audience narrows to billing (same database)
      await startServerWithSchema(withFeed(['billing', 'admin']))

      // THEN: his feed answers 404, and so does minting a new one
      const feed = await page.request.get(feedPath)
      expect(feed.status()).toBe(404)
      expect(await feed.text()).not.toContain('Papeterie Morel')
      // He already holds his account in this database: he signs in again.
      await signIn({ email: VICTOR.email, password: VICTOR.password })
      expect((await mint()).status()).toBe(404)
      await page.request.post('/api/auth/sign-out')

      // CONTROL: Béa, of billing, mints the feed and reads the visit
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, BEA, 'billing')
      const hers = await mint()
      expect(hers.status()).toBe(201)
      const herFeed = await page.request.get(
        new URL(((await hers.json()) as { readonly url: string }).url).pathname
      )
      expect(herFeed.status()).toBe(200)
      expect(await herFeed.text()).toContain('Papeterie Morel')
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-021: a reader admitted to a table only through a record grant whose role the export audience names exports the records that grant opens and no other',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, signUp, signIn, createAuthenticatedAdmin }) => {
      // GIVEN: the customer file whose assistants are given customers one by one
      await startServerWithSchema({
        name: 'atelier-accounts',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [
            { name: 'billing', level: 50 },
            { name: 'assistant', level: 20 },
          ],
          scopeTables: ['customers'],
        },
        tables: [
          {
            id: 4,
            name: 'customers',
            fields: [
              { id: 1, name: 'company', type: 'single-line-text' },
              { id: 2, name: 'notes', type: 'long-text' },
            ],
            permissions: {
              read: ['billing', 'assistant', 'admin'],
              create: ['admin'],
              export: ['billing', 'assistant', 'admin'],
            },
            rowLevelPermissions: {
              read: {
                when: { field: 'id', operator: 'in', value: '$currentUser.assignments.customers' },
              },
            },
          },
        ],
      } as never)
      const MONA = {
        name: 'Mona Member',
        email: 'mona@atelier-accounts.example',
        password: 'Mona-Member-2026!',
      }
      const { user: mona } = await signUp(MONA)

      // AND: the administrator files two customers and gives Mona the first, as an assistant
      await createAuthenticatedAdmin({ email: 'admin@atelier-accounts.example' })
      const create = async (company: string) => {
        const created = await page.request.post('/api/tables/customers/records', {
          data: { fields: { company, notes: 'Pays monthly' } },
        })
        expect(created.status()).toBe(201)
        return ((await created.json()) as { readonly id: string }).id
      }
      const morel = await create('Papeterie Morel')
      await create('Reliure Dubois')
      const granted = await page.request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: mona.id,
            table_slug: 'customers',
            record_ids: [morel],
            role: 'assistant',
          },
        },
      })
      expect(granted.status()).toBe(201)
      await page.request.post('/api/auth/sign-out')
      await signIn({ email: MONA.email, password: MONA.password })

      // CONTROL: she reads the customer she was given, and no other
      const read = await (await page.request.get('/api/tables/customers/records')).text()
      expect(read).toContain('Papeterie Morel')
      expect(read).not.toContain('Reliure Dubois')

      // WHEN: she exports the table
      const exported = await page.request.get('/api/tables/4/export')

      // THEN: the export lists that customer, and no other
      expect(exported.status()).toBe(200)
      const csv = await exported.text()
      expect(csv).toContain('Papeterie Morel')
      expect(csv).not.toContain('Reliure Dubois')
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-022: a page component grouping, labelling, positioning or searching by a masked field refuses to start naming the page, the key, the field and the mask rule, while the same component on an unmasked field starts',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the customer file drawn six ways, each keyed by one field
      for (const [page, key, app] of componentKeyCases('card')) {
        // WHEN: the component groups, labels or searches by the masked card
        const refusal = await refusalOf(startServerWithSchema, app)
        // THEN: it refuses to start, naming the page, the key, the field and the mask rule
        expect(refusal, page).toBeDefined()
        expect(refusal, page).toContain(page)
        expect(refusal, page).toContain(key)
        expect(refusal, page).toContain('card')
        expect(refusal, page).toContain('mask')
      }

      // CONTROL: the same components keyed by the company start
      for (const [page, , app] of componentKeyCases('company')) {
        expect(await refusalOf(startServerWithSchema, app), page).toBeUndefined()
      }
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-023: a block rule refuses a card number and a US social-security number written with dots, and a card number in a rich-text link address or title, while a mask rule over rich text shows no part of a hidden digit written as a character reference or placed in a link address',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: a workshop's letters, which refuse card numbers and US
      // social-security numbers in their body and their letter, and its
      // payment notes, whose card numbers only billing reads whole
      await startServerWithSchema({
        name: 'atelier-letters',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [
            { name: 'billing', level: 50 },
            { name: 'assistant', level: 20 },
          ],
        },
        tables: [
          {
            id: 7,
            name: 'letters',
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text' },
              { id: 2, name: 'body', type: 'long-text' },
              { id: 3, name: 'letter', type: 'rich-text' },
            ],
            permissions: { read: 'authenticated', create: 'authenticated' },
            dataProtection: [
              { detect: 'card-number', action: 'block' },
              { detect: 'us-ssn', action: 'block' },
            ],
          },
          {
            id: 8,
            name: 'payment_notes',
            fields: [
              { id: 1, name: 'customer', type: 'single-line-text' },
              { id: 2, name: 'note', type: 'rich-text' },
            ],
            permissions: { read: ['billing', 'assistant', 'admin'] },
            dataProtection: [
              { detect: 'card-number', fields: ['note'], action: 'mask', revealTo: ['billing'] },
            ],
          },
        ],
      })
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, VICTOR, 'assistant')
      const send = (fields: Record<string, unknown>) =>
        page.request.post('/api/tables/letters/records', {
          data: { fields: { subject: 'Deposit', ...fields } },
        })

      const ways: ReadonlyArray<readonly [string, Record<string, unknown>, string]> = [
        ['a card number with dots', { body: 'Card 4242.4242.4242.4242' }, 'card-number'],
        ['a social-security number with dots', { body: 'SSN 078.05.1120' }, 'us-ssn'],
        [
          "a card number in a link's address",
          { letter: '<p><a href="https://pay.atelier.example/c/4242424242424242">Pay</a></p>' },
          'card-number',
        ],
        [
          "a card number in a link's title",
          {
            letter:
              '<p><a href="https://atelier.example/terms" title="Card 4242 4242 4242 4242">Terms</a></p>',
          },
          'card-number',
        ],
      ]
      for (const [way, fields, detector] of ways) {
        // WHEN: the value is written that way
        const refused = await send(fields)
        // THEN: it is refused, naming the detector
        expect(refused.status(), way).toBe(400)
        const body = await refused.text()
        expect(body, way).toContain('DATA_PROTECTION_BLOCKED')
        expect(body, way).toContain(detector)
      }

      // CONTROL: the same letter with no number is kept
      expect(
        (
          await send({
            letter: '<p><a href="https://atelier.example/terms" title="Our terms">Terms</a></p>',
          })
        ).status()
      ).toBe(201)

      // GIVEN: two payment notes keep a card number: one writes its first
      // twelve digits as character references, one puts it in a link's address
      const hidden = '&#52;&#49;&#49;&#49; &#49;&#49;&#49;&#49; &#49;&#49;&#49;&#x31;'
      await executeQuery(
        `INSERT INTO payment_notes (customer, note) VALUES
          ('Papeterie Morel', '<p>Card on file: ${hidden} 1111</p>'),
          ('Reliure Dubois', '<p><a href="https://pay.atelier.example/c/4111111111111111">Pay here</a></p>')`
      )

      // WHEN: Victor, an assistant, reads the notes
      const notes = await page.request.get('/api/tables/payment_notes/records')
      expect(notes.status()).toBe(200)
      const read = await notes.text()

      // THEN: no part of a hidden digit shows, in the text or in the link
      expect(read).toContain('Papeterie Morel')
      expect(read).not.toContain('&#')
      expect(read).not.toContain('#49;')
      expect(read).not.toContain('#x31;')
      expect(read).not.toContain('4111111111111111')
      expect(read).not.toContain('41111111')
      expect(read).toContain('1111')
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-024: a component template that groups by a masked field refuses to start where it is placed, naming the page, the template, the key, the field and the mask rule, a template whose table comes from vars being judged with the table each placement passes, while a placement passing a table where the field is not masked starts and a template placed nowhere is judged against nothing',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the customer file and its suppliers, whose own card field is a
      // loyalty card no rule covers, and a board template grouping by card,
      // whose table is either written in it or passed by its placement (`board`)
      const base = customersApp()
      const suppliers = {
        id: 5,
        name: 'suppliers',
        fields: [
          { id: 1, name: 'company', type: 'single-line-text' },
          { id: 2, name: 'card', type: 'single-line-text' },
        ],
        permissions: { read: ['billing', 'assistant', 'admin'] },
      }
      const templated = (
        template: Record<string, unknown>,
        placement?: Record<string, unknown>
      ) => ({
        ...base,
        tables: [...base.tables, suppliers],
        components: [template],
        pages: [
          ...base.pages,
          ...(placement === undefined
            ? []
            : [
                {
                  name: 'card-board',
                  path: '/card-board',
                  meta: { lang: 'en-US', title: 'Cards', description: 'Cards by number' },
                  components: [{ component: 'card-board', ...placement }],
                },
              ]),
        ],
      })
      const fromVars = {
        ...board('$source'),
        inputs: { source: { kind: 'json', required: true } },
      }

      // WHEN: the template written on the customer file is placed, and the
      // template taking its table from vars is placed passing the customer file
      const refusals = [
        await refusalOf(startServerWithSchema, templated(board({ table: 'customers' }), {})),
        await refusalOf(
          startServerWithSchema,
          templated(fromVars, { vars: { source: { table: 'customers' } } })
        ),
      ]

      // THEN: each refuses to start, naming the page, the template, the key,
      // the field and the mask rule
      for (const refusal of refusals) {
        expect(refusal).toBeDefined()
        expect(refusal).toContain('card-board')
        expect(refusal).toContain('kanbanGroupBy')
        expect(refusal).toContain('card')
        expect(refusal).toContain('mask')
      }

      // CONTROL: the template taking its table from vars, placed passing the
      // suppliers, starts, and the template written on the customer file but
      // placed nowhere starts
      expect(
        await refusalOf(
          startServerWithSchema,
          templated(fromVars, { vars: { source: { table: 'suppliers' } } })
        )
      ).toBeUndefined()
      expect(
        await refusalOf(startServerWithSchema, templated(board({ table: 'customers' })))
      ).toBeUndefined()
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-025: an upsert and an import overwriting a matched record keep the stored value when a reader outside revealTo sends the masked text back, and refuse an edited masked text naming the field and changing nothing, as an update does',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the customer file, and Victor, an assistant, who reads
      // Papeterie Morel's card masked
      await startServerWithSchema(customersApp())
      await executeQuery(SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, VICTOR, 'assistant')
      expect(await cardOf(page.request)).toBe(MASKED_CARD)
      const storedRow = async () =>
        (await executeQuery("SELECT card, notes FROM customers WHERE company = 'Papeterie Morel'"))
          .rows
      const roads = {
        upsert: (fields: Record<string, string>) =>
          page.request.post('/api/tables/customers/records/upsert', {
            data: { records: [{ fields }], fieldsToMergeOn: ['company'] },
          }),
        import: (fields: Record<string, string>) =>
          page.request.post('/api/tables/customers/records/import', {
            data: { records: [{ fields }], strategy: 'overwrite', mergeOn: 'company' },
          }),
      }

      for (const [road, send] of Object.entries(roads)) {
        // WHEN: he sends the row back on that road as he reads it, with new notes
        const echoed = await send({
          company: 'Papeterie Morel',
          card: MASKED_CARD,
          notes: `Delivery on Tuesdays (${road})`,
        })

        // THEN: the notes change and the stored number is kept
        expect(echoed.status(), road).toBe(200)
        expect(await storedRow(), road).toEqual([
          { card: CARD, notes: `Delivery on Tuesdays (${road})` },
        ])

        // WHEN: he sends the masked card with its last digit changed
        const edited = await send({ company: 'Papeterie Morel', card: '•••• •••• •••• 4243' })

        // THEN: it is refused naming the field, and the row is unchanged
        expect(edited.status(), road).toBe(400)
        expect(await edited.text(), road).toContain('card')
        expect(await storedRow(), road).toEqual([
          { card: CARD, notes: `Delivery on Tuesdays (${road})` },
        ])
      }
    }
  )
})

/** A Mastercard test number: it passes the Luhn check, and shares no prefix with `CARD`. */
const OTHER_CARD = '5555 5555 5555 4444'

/** Both engines a page read runs on. */
const ENGINES = ['postgres', 'sqlite'] as const
type Engine = (typeof ENGINES)[number]

/**
 * The workshop's public customer directory: every visitor may list the
 * customers, billing reads their cards whole, everyone else reads them masked.
 * The directory page has a filter bar publishing on the `find` channel and a
 * list drawn by the server from that channel.
 */
const directoryApp = () =>
  ({
    name: 'atelier-directory',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      roles: [{ name: 'billing', level: 50 }],
    },
    tables: [
      {
        id: 1,
        name: 'customers',
        fields: [
          { id: 1, name: 'company', type: 'single-line-text' },
          { id: 2, name: 'card', type: 'single-line-text' },
        ],
        permissions: { read: 'all' },
        dataProtection: [
          { detect: 'card-number', fields: ['card'], action: 'mask', revealTo: ['billing'] },
        ],
      },
    ],
    pages: [
      {
        name: 'directory',
        path: '/directory',
        meta: { lang: 'en-US', title: 'Directory', description: 'Our customers' },
        components: [
          {
            type: 'filter-bar',
            publishes: { bindTo: 'find' },
            fields: [{ name: 'company', label: 'Company', kind: 'text' }],
          },
          {
            type: 'list',
            props: { 'data-testid': 'customer-rows' },
            dataSource: { table: 'customers', bindTo: 'find', sharedFilter: {} },
            children: [{ type: 'text', element: 'span', content: 'ROW:$record.company' }],
          },
        ],
      },
    ],
  }) as const

const DIRECTORY_SEED = `INSERT INTO customers (company, card) VALUES
  ('Papeterie Morel', '${CARD}'),
  ('Reliure Dubois', '${OTHER_CARD}'),
  ('Encadrement Petit', NULL)`

const MONA_MEMBER = {
  name: 'Mona Member',
  email: 'mona@atelier-directory.example',
  password: 'Mona-Member-2026!',
}
const BEA_BILLING = {
  name: 'Béa Billing',
  email: 'bea@atelier-directory.example',
  password: 'Bea-Billing-2026!',
}
const ADA_ADMIN = {
  name: 'Ada Admin',
  email: 'ada@atelier-directory.example',
  password: 'Ada-Admin-2026!',
}

/** Give user `id` the role `role` on `engine`, and read it back. */
const grantRoleOn = async (
  executeQuery: ExecuteQueryFn,
  engine: Engine,
  id: string,
  role: string
): Promise<void> => {
  const update =
    engine === 'sqlite'
      ? `UPDATE auth_user SET role = '${role}' WHERE id = ?`
      : `UPDATE auth."user" SET role = '${role}' WHERE id = $1`
  await executeQuery(update, [id])
  const read =
    engine === 'sqlite'
      ? 'SELECT role FROM auth_user WHERE id = ?'
      : 'SELECT role FROM auth."user" WHERE id = $1'
  expect((await executeQuery(read, [id])).rows[0]?.role).toBe(role)
}

/** The customers the directory draws for `address`, as `request` reads it, sorted. */
const directoryRows = async (request: APIRequestContext, address: string): Promise<string[]> => {
  const response = await request.get(`/directory${address === '' ? '' : `?${address}`}`)
  expect(response.status(), address).toBe(200)
  const html = await response.text()
  return [...html.matchAll(/ROW:([^<]+)/g)].map((match) => match[1]!.trim()).toSorted()
}

const filterParam = (operator: string, value: string): string =>
  `find.filter=${encodeURIComponent(JSON.stringify({ and: [{ field: 'card', operator, value }] }))}`

/**
 * Addresses comparing the stored card: a prefix one row holds, a prefix
 * another row holds, a prefix no row holds, the whole number, and the bar's
 * `filter` expression.
 */
const MASKED_COMPARISONS = [
  `find.@contains:card=${encodeURIComponent('4242')}`,
  `find.@contains:card=${encodeURIComponent('5555')}`,
  `find.@contains:card=${encodeURIComponent('0000')}`,
  `find.@startsWith:card=${encodeURIComponent('4242 42')}`,
  `find.@eq:card=${encodeURIComponent(CARD)}`,
  filterParam('contains', '4242'),
  filterParam('startsWith', '5555'),
] as const

const EVERY_CUSTOMER = ['Encadrement Petit', 'Papeterie Morel', 'Reliure Dubois']

/** A component template `card-lookup` reading the customers through `dataSource`, placed on `path`. */
const lookupTemplate = (
  path: string,
  dataSource: Record<string, unknown>,
  placement: 'component' | '$ref' | 'nowhere'
) => {
  const base = customersApp()
  return {
    ...base,
    components: [
      {
        name: 'card-lookup',
        type: 'list',
        props: { id: 'card-lookup-list' },
        dataSource: { table: 'customers', ...dataSource },
        children: [{ type: 'text', content: '$record.company' }],
      },
    ],
    pages: [
      ...base.pages,
      ...(placement === 'nowhere'
        ? []
        : [
            {
              name: 'find-customer',
              path,
              meta: { lang: 'en-US', title: 'Lookup', description: 'Find a customer' },
              components: [
                placement === 'component' ? { component: 'card-lookup' } : { $ref: 'card-lookup' },
              ],
            },
          ]),
    ],
  }
}

/** Three template sources reading `field`: a route-parameter filter, a sort and a single-record match. */
const templateSourceCases = (field: 'card' | 'company') =>
  [
    [
      'filters on',
      '/lookup/:prefix',
      { filter: [{ field, operator: 'startsWith', value: '$param.prefix' }] },
    ],
    ['sorts by', '/lookup', { sort: [{ field, direction: 'asc' }] }],
    ['matches its route parameter against', `/lookup/:${field}`, { mode: 'single', param: field }],
  ] as const

/** A records-API `filter` (or ratio side) comparing the card with `operator`, URL-encoded. */
const aggregateFilterOf = (operator: string, value?: string): string =>
  encodeURIComponent(
    JSON.stringify({
      and: [{ field: 'card', operator, ...(value === undefined ? {} : { value }) }],
    })
  )

/** The count, and the ratio when asked, the customers' aggregate read answers `request` for `query`. */
const aggregateCountOf = async (request: APIRequestContext, query: string, label: string) => {
  const response = await request.get(`/api/tables/customers/aggregate?${query}`)
  expect(response.status(), label).toBe(200)
  const body = (await response.json()) as {
    readonly aggregations: { readonly count?: string | number }
    readonly ratio?: { readonly numerator: number; readonly denominator: number }
  }
  return { count: Number(body.aggregations.count), ratio: body.ratio }
}

/**
 * The workshop's order book: every visitor may list the orders, each linked to
 * its customer by a relationship that declares no label. The orders page draws
 * a grid whose customer column names the card as the label it shows.
 */
const orderBookApp = () => {
  const base = directoryApp()
  return {
    ...base,
    tables: [
      ...base.tables,
      {
        id: 2,
        name: 'orders',
        fields: [
          { id: 1, name: 'reference', type: 'single-line-text' },
          {
            id: 2,
            name: 'customer',
            type: 'relationship',
            relatedTable: 'customers',
            relationType: 'many-to-one',
          },
        ],
        permissions: { read: 'all' },
        views: [
          {
            id: 'open_orders',
            name: 'Open orders',
            sorts: [{ field: 'reference', direction: 'asc' }],
          },
        ],
      },
    ],
    pages: [
      ...base.pages,
      {
        name: 'orders',
        path: '/orders',
        meta: { lang: 'en-US', title: 'Orders', description: 'The order book' },
        components: [
          {
            type: 'table',
            dataSource: { table: 'orders' },
            columns: [
              { field: 'reference', label: 'Order' },
              { field: 'customer', label: 'Paid with', displayField: 'card' },
            ],
          },
        ],
      },
    ],
  } as const
}

const ORDER_BOOK_SEED = `INSERT INTO orders (reference, customer) VALUES
  ('CMD-2027-0418', 1),
  ('CMD-2027-0419', 2)`

interface LabelledOrder {
  readonly fields: { readonly reference: string; readonly customer: unknown }
  readonly _display?: { readonly customer?: unknown }
}

/** The orders `address` answers `request` with, and the whole answer as text. */
const ordersAt = async (
  request: APIRequestContext,
  address: string,
  label: string
): Promise<{ readonly orders: readonly LabelledOrder[]; readonly text: string }> => {
  const response = await request.get(address)
  expect(response.status(), label).toBe(200)
  const text = await response.text()
  const orders = (JSON.parse(text) as { readonly records: readonly LabelledOrder[] }).records
  return {
    orders: orders.toSorted((a, b) => a.fields.reference.localeCompare(b.fields.reference)),
    text,
  }
}

/** The labels each order carries for its customer, in reference order. */
const customerLabels = (orders: readonly LabelledOrder[]): readonly unknown[] =>
  orders.map((order) => order._display?.customer)

test.describe('US-SECURITY-DATA-LOSS-PREVENTION: a page read of a masked field', () => {
  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-027: on a page list drawn from a filter channel, a visitor and a member outside revealTo get no customer for any condition comparing a masked card, whatever its value, while an emptiness test on it narrows as on any field, on PostgreSQL and SQLite',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, playwright, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      for (const engine of ENGINES) {
        // GIVEN: the public directory with three customers, two with a card
        await page.context().clearCookies()
        await startServerWithSchema(directoryApp(), {
          mode: 'spawn',
          freshDatabase: true,
          databaseEngine: engine,
        })
        await executeQuery(DIRECTORY_SEED)
        const visitor = await bareContext(page, (o) => playwright.request.newContext(o))
        await createAuthenticatedUser(MONA_MEMBER)

        for (const [reader, request] of [
          ['visitor', visitor],
          ['member', page.request],
        ] as const) {
          const label = (address: string) => `${engine} ${reader} ${address}`

          // CONTROL: the directory draws every customer
          expect(await directoryRows(request, ''), label('')).toEqual(EVERY_CUSTOMER)

          // WHEN: the address compares the card with a prefix, the whole
          // number or the bar's filter expression
          for (const address of MASKED_COMPARISONS) {
            // THEN: no customer is drawn, the same answer for a value a
            // customer holds and for one none holds
            expect(await directoryRows(request, address), label(address)).toEqual([])
          }

          // WHEN: the address asks whether the card is filled in or empty
          // THEN: the list narrows as it does on any field
          expect(
            await directoryRows(request, 'find.@isNotEmpty:card=true'),
            label('isNotEmpty')
          ).toEqual(['Papeterie Morel', 'Reliure Dubois'])
          expect(await directoryRows(request, 'find.@isEmpty:card=true'), label('isEmpty')).toEqual(
            ['Encadrement Petit']
          )
        }
        await visitor.dispose()
      }
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-028: on the same page list, an administrator and a reader of a revealTo role narrow the customers by a condition on the card as by any other field, on PostgreSQL and SQLite',
    { tag: ['@spec', '@domain:security'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      for (const engine of ENGINES) {
        // GIVEN: the public directory, Ada an administrator and Béa of billing
        await page.context().clearCookies()
        await startServerWithSchema(directoryApp(), {
          mode: 'spawn',
          freshDatabase: true,
          databaseEngine: engine,
        })
        await executeQuery(DIRECTORY_SEED)
        await createAuthenticatedAdmin(ADA_ADMIN)

        for (const reader of ['admin', 'billing'] as const) {
          if (reader === 'billing') {
            await page.request.post('/api/auth/sign-out')
            const { user } = await createAuthenticatedUser(BEA_BILLING)
            await grantRoleOn(executeQuery, engine, user.id, 'billing')
            await signIn({ email: BEA_BILLING.email, password: BEA_BILLING.password })
          }
          const label = (address: string) => `${engine} ${reader} ${address}`

          // WHEN: she compares the card with a prefix, the whole number and
          // the bar's filter expression
          // THEN: the list narrows to the customer holding it
          expect(
            await directoryRows(page.request, `find.@contains:card=${encodeURIComponent('4242')}`),
            label('contains 4242')
          ).toEqual(['Papeterie Morel'])
          expect(
            await directoryRows(page.request, `find.@eq:card=${encodeURIComponent(OTHER_CARD)}`),
            label('eq other card')
          ).toEqual(['Reliure Dubois'])
          expect(
            await directoryRows(page.request, filterParam('startsWith', '5555')),
            label('filter startsWith 5555')
          ).toEqual(['Reliure Dubois'])
          expect(
            await directoryRows(page.request, `find.@contains:card=${encodeURIComponent('0000')}`),
            label('contains 0000')
          ).toEqual([])
        }
      }
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-029: a component template whose data source filters on a route parameter, sorts by or matches its single record against a masked field refuses to start where it is placed, by component or by $ref, naming the page, the field and the mask rule, while the same template over an unmasked field, or placed nowhere, starts',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the customer file and a lookup template reading the masked
      // card one way each, placed on a page by component or by $ref
      for (const [verb, path, dataSource] of templateSourceCases('card')) {
        for (const placement of ['component', '$ref'] as const) {
          const label = `${verb} (${placement})`

          // WHEN: the app is started
          const refusal = await refusalOf(
            startServerWithSchema,
            lookupTemplate(path, dataSource, placement)
          )

          // THEN: it refuses to start, naming the page, the field and the mask rule
          expect(refusal, label).toBeDefined()
          expect(refusal, label).toContain('find-customer')
          expect(refusal, label).toContain('card')
          expect(refusal, label).toContain('mask')
        }

        // CONTROL: the same template placed nowhere is judged against nothing
        expect(
          await refusalOf(startServerWithSchema, lookupTemplate(path, dataSource, 'nowhere')),
          `${verb} (nowhere)`
        ).toBeUndefined()
      }

      // CONTROL: the same templates reading the company start
      for (const [verb, path, dataSource] of templateSourceCases('company')) {
        expect(
          await refusalOf(startServerWithSchema, lookupTemplate(path, dataSource, '$ref')),
          `${verb} (company)`
        ).toBeUndefined()
      }
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-030: the aggregate read a KPI, a chart, a board or a calendar asks for counts no customer for a visitor and a member outside revealTo when its filter or a ratio side compares a masked card, whatever the value, an emptiness test on it counting as on any field, while billing counts the customers holding it, on PostgreSQL and SQLite',
    { tag: ['@spec', '@domain:security'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      signIn,
    }) => {
      const comparisons = [
        aggregateFilterOf('contains', '4242'),
        aggregateFilterOf('contains', '0000'),
        aggregateFilterOf('startsWith', '5555'),
        aggregateFilterOf('equals', CARD),
      ]

      for (const engine of ENGINES) {
        // GIVEN: the public directory with three customers, two with a card
        await page.context().clearCookies()
        await startServerWithSchema(directoryApp(), {
          mode: 'spawn',
          freshDatabase: true,
          databaseEngine: engine,
        })
        await executeQuery(DIRECTORY_SEED)
        const visitor = await bareContext(page, (o) => playwright.request.newContext(o))
        await createAuthenticatedUser(MONA_MEMBER)

        for (const [reader, request] of [
          ['visitor', visitor],
          ['member', page.request],
        ] as const) {
          // WHEN: the read counts the customers whose card matches a value
          for (const filter of comparisons) {
            const label = `${engine} ${reader} ${decodeURIComponent(filter)}`
            // THEN: it counts none, whatever the value
            expect((await aggregateCountOf(request, `filter=${filter}`, label)).count, label).toBe(
              0
            )
            // AND: a ratio whose numerator compares the card counts none above the line
            const ratio = await aggregateCountOf(
              request,
              `numerator=${filter}&denominator=${aggregateFilterOf('isNotEmpty')}`,
              `${label} ratio`
            )
            expect(ratio.ratio?.numerator, `${label} ratio`).toBe(0)
            expect(ratio.ratio?.denominator, `${label} ratio`).toBe(2)
          }

          // WHEN: the read counts the customers with a card, and without one
          // THEN: it counts them as on any field
          const filled = `${engine} ${reader} isNotEmpty`
          expect(
            (await aggregateCountOf(request, `filter=${aggregateFilterOf('isNotEmpty')}`, filled))
              .count
          ).toBe(2)
          const empty = `${engine} ${reader} isEmpty`
          expect(
            (await aggregateCountOf(request, `filter=${aggregateFilterOf('isEmpty')}`, empty)).count
          ).toBe(1)
        }
        await visitor.dispose()

        // CONTROL: Béa, of billing, counts the customer holding the prefix
        await page.request.post('/api/auth/sign-out')
        const { user } = await createAuthenticatedUser(BEA_BILLING)
        await grantRoleOn(executeQuery, engine, user.id, 'billing')
        await signIn({ email: BEA_BILLING.email, password: BEA_BILLING.password })
        const revealed = `${engine} billing contains 4242`
        expect(
          (
            await aggregateCountOf(
              page.request,
              `filter=${aggregateFilterOf('contains', '4242')}`,
              revealed
            )
          ).count,
          revealed
        ).toBe(1)
      }
    }
  )

  test(
    'API-SECURITY-DATA-LOSS-PREVENTION-031: a relationship label over a masked card, asked for by the request or by a grid column, is left out for a visitor and a member outside revealTo on the records list and a view, the order keeping its stored key and no part of the card reaching the answer, while billing gets the card whole and a label over the company resolves, on PostgreSQL and SQLite',
    { tag: ['@spec', '@domain:security'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      signIn,
    }) => {
      for (const engine of ENGINES) {
        // GIVEN: two orders, each linked to a customer holding a card, and an
        // orders page whose grid column names the card as its label
        await page.context().clearCookies()
        await startServerWithSchema(orderBookApp(), {
          mode: 'spawn',
          freshDatabase: true,
          databaseEngine: engine,
        })
        await executeQuery(DIRECTORY_SEED)
        await executeQuery(ORDER_BOOK_SEED)
        const visitor = await bareContext(page, (o) => playwright.request.newContext(o))
        await createAuthenticatedUser(MONA_MEMBER)

        const roads = [
          ['visitor', visitor, '/api/tables/2/records'],
          ['member', page.request, '/api/tables/2/records'],
          ['member', page.request, '/api/tables/2/views/open_orders/records'],
        ] as const
        for (const [reader, request, road] of roads) {
          const label = (pair: string) => `${engine} ${reader} ${road} ${pair}`

          // CONTROL: a label over the company resolves on the same road
          const named = await ordersAt(request, `${road}?labels=customer:company`, label('company'))
          expect(customerLabels(named.orders), label('company')).toEqual([
            'Papeterie Morel',
            'Reliure Dubois',
          ])

          // WHEN: the request asks for the card as the customer's label, as
          // the grid column naming it does
          const asked = await ordersAt(request, `${road}?labels=customer:card`, label('card'))

          // THEN: no order carries a label for its customer, each keeps the
          // stored key, and neither card reaches the answer, whole or masked
          expect(customerLabels(asked.orders), label('card')).toEqual([undefined, undefined])
          expect(
            asked.orders.map((order) => String(order.fields.customer)),
            label('card')
          ).toEqual(['1', '2'])
          for (const hidden of [CARD, OTHER_CARD, '•']) {
            expect(asked.text, `${label('card')} holds ${hidden}`).not.toContain(hidden)
          }
        }
        await visitor.dispose()

        // CONTROL: Béa, of billing, reads the card whole, so she gets it as
        // the label
        await page.request.post('/api/auth/sign-out')
        const { user } = await createAuthenticatedUser(BEA_BILLING)
        await grantRoleOn(executeQuery, engine, user.id, 'billing')
        await signIn({ email: BEA_BILLING.email, password: BEA_BILLING.password })
        const revealed = await ordersAt(
          page.request,
          '/api/tables/2/records?labels=customer:card',
          `${engine} billing card`
        )
        expect(customerLabels(revealed.orders), `${engine} billing card`).toEqual([
          CARD,
          OTHER_CARD,
        ])
      }
    }
  )
})
