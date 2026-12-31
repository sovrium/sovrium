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
import { getLatestRunByName } from '@/specs/fixtures/automations'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for business rules on every write path
 *
 * Source: docs/user-stories/as-developer/tables/business-rules/write-paths.md
 * User Story: US-TABLES-BUSINESS-RULES-WRITE-PATHS
 * Schema: src/domain/models/app/tables/rules.ts (TableRulesSchema)
 *
 * One lock, declared once on an accounting desk's `invoices` table, is asked
 * through every door a record is written by: the edit form posted without
 * scripts, the bulk form, the CSV import, the MCP update tool, the AI chat,
 * an automation started by a record trigger and one started by hand, a
 * hosted-form edit link, and the grid's fill handle. Each door must refuse the
 * same change with the rule's own message and leave the invoice as it was.
 * `sovrium seed` is the one writer the lock does not bind.
 *
 * Every refusal is asked of an ADMIN: a rule binds the top role too, so an
 * admin is the caller that proves no permission shortcut lets the write
 * through. Each refusal has a positive control on an unlocked (draft) invoice
 * through the SAME door, so a refusal cannot pass because the door is broken.
 */

const RULE = 'invoice-frozen-once-validated'
const FROZEN = 'A validated invoice can no longer be changed: issue a credit note instead.'

const billingApp = {
  name: 'billing',
  auth: MCP_AUTH,
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text' as const, unique: true },
        { id: 2, name: 'customer', type: 'single-line-text' as const },
        // A `number` field: the AI chat reads a new value only for a number,
        // a name, an email, a phone or a select option.
        { id: 3, name: 'amount', type: 'number' as const },
        {
          id: 4,
          name: 'status',
          type: 'single-select' as const,
          options: ['draft', 'validated', 'paid'],
        },
        { id: 5, name: 'note', type: 'long-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
        delete: 'authenticated' as const,
      },
      rules: [
        {
          name: RULE,
          kind: 'lock' as const,
          when: { field: 'status', operator: 'in' as const, value: ['validated', 'paid'] },
          fields: ['number', 'customer', 'amount'],
          message: FROZEN,
        },
      ],
    },
    {
      id: 2,
      name: 'corrections',
      fields: [
        { id: 1, name: 'invoice_id', type: 'integer' as const },
        { id: 2, name: 'amount', type: 'number' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
      },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'supplier-invoice',
      title: 'Send us your invoice',
      submitTo: { table: 'invoices' },
      editAfterSubmit: { window: '48h' },
      fields: [
        { kind: 'table-field' as const, column: 'number', required: true },
        { kind: 'table-field' as const, column: 'customer', required: true },
        { kind: 'table-field' as const, column: 'amount', required: true },
      ],
    },
  ],
  automations: [
    {
      name: 'apply-correction',
      trigger: { type: 'record' as const, table: 'corrections', events: ['create' as const] },
      retry: { maxAttempts: 3 },
      actions: [
        {
          name: 'setAmount',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'invoices',
            data: { amount: '{{trigger.data.record.amount}}' },
            filter: {
              conditions: [
                {
                  field: 'id',
                  operator: 'equals' as const,
                  value: '{{trigger.data.record.invoice_id}}',
                },
              ],
            },
          },
        },
      ],
    },
    {
      name: 'renumber-invoice',
      trigger: { type: 'manual' as const },
      retry: { maxAttempts: 3 },
      actions: [
        {
          name: 'setNumber',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'invoices',
            data: { number: '{{trigger.data.number}}' },
            filter: {
              conditions: [
                { field: 'id', operator: 'equals' as const, value: '{{trigger.data.invoiceId}}' },
              ],
            },
          },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'invoices',
      path: '/invoices',
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'invoices' },
          columns: [
            { field: 'number', label: 'Number', editable: true },
            { field: 'customer', label: 'Customer', editable: true },
            { field: 'amount', label: 'Amount', editable: true },
            { field: 'status', label: 'Status', editable: false },
          ],
        },
      ],
    },
  ],
}

/**
 * Invoice 101 is a draft (free), 102 is validated (locked), 103 is a draft
 * again, so a grid row range can put the locked row between two free ones.
 * The ids start above 100 so a record created during a spec, which takes the
 * table's sequence from 1, never collides with a seeded one.
 */
const seedInvoices = (executeQuery: ExecuteQueryFn) =>
  executeQuery(
    `INSERT INTO invoices (id, number, customer, amount, status) VALUES
      (101, 'INV-2026-0041', 'Brasserie Duval', 840, 'draft'),
      (102, 'INV-2026-0042', 'Maison Lefort', 1200, 'validated'),
      (103, 'INV-2026-0043', 'Atelier Nord', 460, 'draft')`
  )

/** An invoice as stored, read straight from the table: the only proof of a write. */
const storedInvoice = async (executeQuery: ExecuteQueryFn, id: number) => {
  const { rows } = await executeQuery(
    'SELECT number, customer, amount, status FROM invoices WHERE id = $1',
    [id]
  )
  const row = rows[0] as { number: string; customer: string; amount: unknown; status: string }
  return {
    number: row.number,
    customer: row.customer,
    amount: Number(row.amount),
    status: row.status,
  }
}

const LOCKED_INVOICE = {
  number: 'INV-2026-0042',
  customer: 'Maison Lefort',
  amount: 1200,
  status: 'validated',
}

/** The records API's refusal of a locked field: the rule's envelope, one error per field. */
const expectRefusedByTheLock = async (response: APIResponse, field: string) => {
  expect(response.status(), await response.text()).toBe(400)
  expect(await response.json()).toMatchObject({
    success: false,
    code: 'VALIDATION_ERROR',
    message: FROZEN,
    field,
    rule: RULE,
    errors: [{ rule: RULE, field, message: FROZEN }],
  })
}

/** The runs API's view of an automation's latest run: status, attempt, error. */
const latestRunOf = async (request: APIRequestContext, automation: string) => {
  const res = await request.get(`/api/automations/runs?automationName=${automation}`)
  expect(res.status()).toBe(200)
  const body = (await res.json()) as {
    runs: { status: string; attempt?: number; error?: string | null }[]
  }
  return body.runs[0]
}

/** Wait until an automation's latest run has stopped moving, then return it. */
const settledRunOf = async (request: APIRequestContext, automation: string) => {
  await expect
    .poll(async () => (await latestRunOf(request, automation))?.status, { timeout: 20_000 })
    .toMatch(/^(completed|failed|exhausted|completed-with-errors)$/)
  return latestRunOf(request, automation)
}

/** The failed run of a rule-refused automation step: failed once, never retried. */
const expectRunFailedOnTheLock = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  automation: string
) => {
  const run = await settledRunOf(request, automation)
  expect(run?.status).toBe('failed')
  expect(run?.attempt ?? 1).toBe(1)
  expect((await getLatestRunByName(executeQuery, automation)).error).toContain(FROZEN)
}

const cellAt = (page: Page, row: number, field: string) =>
  page.locator('tbody tr').nth(row).locator(`td[data-field="${field}"]`)

/**
 * A `sovrium seed` workspace: the same lock written in YAML, an isolated
 * SQLite file, and a seed directory the spec rewrites between two runs.
 */
const SEED_APP_YAML = `name: billing-seed
tables:
  - id: 1
    name: invoices
    fields:
      - id: 1
        name: number
        type: single-line-text
        unique: true
      - id: 2
        name: amount
        type: decimal
      - id: 3
        name: status
        type: single-select
        options: [draft, validated, paid]
    rules:
      - name: ${RULE}
        kind: lock
        when: { field: status, operator: in, value: [validated, paid] }
        fields: [number, amount]
        message: "${FROZEN}"
`

const seedFileWithAmount = (amount: number) => `mergeOn: [number]
records:
  - key: lefort
    fields:
      number: INV-2026-0042
      amount: ${amount}
      status: validated
`

const makeSeedWorkspace = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-rules-seed-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, SEED_APP_YAML, 'utf-8')
  const seedDir = join(dir, 'seed')
  await mkdir(seedDir, { recursive: true })
  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const dbPath = join(dataDir, 'database.db')
  return {
    dir,
    configPath,
    seedFile: join(seedDir, 'invoices.yaml'),
    db: new SqliteTestManager(dbPath),
    env: {
      DATABASE_URL: `file:${dbPath}`,
      SOVRIUM_DATA_DIR: dataDir,
      AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
    },
  }
}

/** A single-select field still carrying the removed `conditions` lock. */
const legacyConditionsApp = {
  name: 'billing-legacy',
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'amount', type: 'decimal' },
        {
          id: 2,
          name: 'status',
          type: 'single-select',
          options: ['draft', 'validated'],
          conditions: [{ when: 'validated', then: { readOnly: true } }],
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/** What the lock says to a French reader of {@link bilingualBillingApp}. */
const FROZEN_FR = 'Une facture validée ne change plus : émettez un avoir.'

/** The billing desk in English and French, its lock's message a translated key. */
const bilingualBillingApp = {
  ...billingApp,
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: { 'rules.frozen': FROZEN },
      fr: { 'rules.frozen': FROZEN_FR },
    },
  },
  tables: billingApp.tables.map((table) =>
    'rules' in table && table.rules !== undefined
      ? { ...table, rules: table.rules.map((rule) => ({ ...rule, message: '$t:rules.frozen' })) }
      : table
  ),
}

/** What an open page reads back from the API, sent as its own scripts send it. */
const askFromPage = (
  page: Page,
  path: string,
  write?: { readonly method: 'PATCH'; readonly data: unknown }
): Promise<{ readonly status: number; readonly body: unknown }> =>
  page.evaluate(
    async ([url, sent]) => {
      const answer = await fetch(url, {
        method: sent?.method ?? 'GET',
        ...(sent === undefined
          ? {}
          : {
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(sent.data),
            }),
      })
      return { status: answer.status, body: await answer.json() }
    },
    [path, write] as const
  )

test.describe('US-TABLES-BUSINESS-RULES-WRITE-PATHS: One Answer Whichever Way a Record Is Written', () => {
  // ============================================================================
  // @spec tests — one per acceptance criterion
  // ============================================================================

  test(
    'APP-TABLES-RULES-022: saving an edit form without scripts on a locked record is refused with the rule’s message, and the record keeps its values',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a draft invoice and a validated one, and the accountant signed in as admin
      await startServerWithSchema(billingApp)
      await seedInvoices(executeQuery)
      await createAuthenticatedAdmin({ email: 'claire@compta-duval.example' })

      // CONTROL: the draft invoice's amount is saved through the same form
      const saved = await request.post('/api/tables/invoices/records/101/update', {
        form: { number: 'INV-2026-0041', amount: '870', _redirect: '/invoices' },
        maxRedirects: 0,
      })
      expect(saved.status()).toBe(302)
      expect((await storedInvoice(executeQuery, 101)).amount).toBe(870)

      // WHEN: the edit form of the validated invoice is posted natively, resending
      // its number unchanged (as a form does) and a new amount
      const refused = await request.post('/api/tables/invoices/records/102/update', {
        form: { number: 'INV-2026-0042', amount: '1350', _redirect: '/invoices' },
        maxRedirects: 0,
      })

      // THEN: refused with the rule's message, naming the amount and not the
      // number it resent unchanged
      await expectRefusedByTheLock(refused, 'amount')

      // AND: the invoice keeps its values
      expect(await storedInvoice(executeQuery, 102)).toEqual(LOCKED_INVOICE)
    }
  )

  test(
    'APP-TABLES-RULES-023: a bulk form update touching one locked record writes no record and names the refused one',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: two drafts around a validated invoice
      await startServerWithSchema(billingApp)
      await seedInvoices(executeQuery)
      await createAuthenticatedAdmin({ email: 'claire@compta-duval.example' })

      // WHEN: the three are moved to another customer from the grid's selection toolbar
      const bulk = await request.post('/api/tables/invoices/records/bulk-update', {
        form: {
          _ids: JSON.stringify([101, 102, 103]),
          _data: JSON.stringify({ customer: 'Groupe Duval' }),
        },
      })

      // THEN: the whole update is refused, naming the validated invoice at its position
      expect(bulk.status(), await bulk.text()).toBe(400)
      const body = (await bulk.json()) as { code: string; message: string; errors: unknown[] }
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.message).toBe(FROZEN)
      expect(body.errors).toEqual([
        { index: 1, recordId: '102', rule: RULE, field: 'customer', message: FROZEN },
      ])

      // AND: no invoice changed customer, the drafts included
      const { rows } = await executeQuery('SELECT customer FROM invoices ORDER BY id')
      expect(rows.map((row) => row.customer)).toEqual([
        'Brasserie Duval',
        'Maison Lefort',
        'Atelier Nord',
      ])
    }
  )

  test(
    'APP-TABLES-RULES-024: a CSV import overwriting a locked record reports that row as refused with the rule’s message and leaves the record as it was',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the accounting export, matched on the invoice number
      await startServerWithSchema(billingApp)
      await seedInvoices(executeQuery)
      await createAuthenticatedAdmin({ email: 'claire@compta-duval.example' })
      const importRows = (records: readonly Record<string, unknown>[]) =>
        request.post('/api/tables/invoices/records/import', {
          data: {
            records: records.map((fields) => ({ fields })),
            strategy: 'overwrite',
            mergeOn: 'number',
          },
        })

      // CONTROL: a row overwriting the draft invoice is imported
      const control = await importRows([{ number: 'INV-2026-0041', amount: 910 }])
      expect(control.status(), await control.text()).toBe(200)
      expect(await control.json()).toEqual({ created: 0, updated: 1, skipped: 0 })

      // WHEN: the next chunk overwrites the validated invoice's amount
      const refused = await importRows([{ number: 'INV-2026-0042', amount: 1350 }])

      // THEN: that row is reported refused, with the rule's message, at its position
      expect(refused.status(), await refused.text()).toBe(400)
      expect(await refused.json()).toMatchObject({
        code: 'VALIDATION_ERROR',
        message: FROZEN,
        errors: [{ index: 0, recordId: '102', rule: RULE, field: 'amount', message: FROZEN }],
      })

      // AND: the invoice is as it was
      expect(await storedInvoice(executeQuery, 102)).toEqual(LOCKED_INVOICE)
    }
  )

  test(
    'APP-TABLES-RULES-025: the MCP update tool refuses a change to a locked field with an invalid-params error carrying the rule’s message',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: the accountant's assistant connected to the MCP server with an admin key
      await startServerWithSchema(billingApp, { env: { MCP_ENABLED: 'true' } })
      await seedInvoices(executeQuery)
      await createAuthenticatedAdmin({ email: 'claire@compta-duval.example' })
      const adminKey = await createApiKey({ name: 'compta-assistant' })
      await mcpClient.connect('http', asApiKey(adminKey.key))

      // CONTROL: the draft invoice's amount is changed through the same tool
      await mcpClient.callTool('billing_invoices_update', { id: 101, amount: 880 })
      expect((await storedInvoice(executeQuery, 101)).amount).toBe(880)

      // WHEN: the tool is asked to change the validated invoice's amount
      const refused = await mcpClient.callToolRaw('billing_invoices_update', {
        id: 102,
        amount: 1350,
      })

      // THEN: invalid params, the rule's message, and the rule and field in its data
      const error = mcpClient.expectJsonRpcError(refused, -32_602)
      expect(error.error.message).toBe(FROZEN)
      expect(error.error.data).toMatchObject({
        field: 'amount',
        rule: RULE,
        errors: [{ rule: RULE, field: 'amount', message: FROZEN }],
      })

      // AND: the invoice keeps its amount
      expect(await storedInvoice(executeQuery, 102)).toEqual(LOCKED_INVOICE)
    }
  )

  test(
    'APP-TABLES-RULES-026: an AI chat asked to change a locked field reports the rule’s message and the record keeps its value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin, ai }) => {
      // GIVEN: the accountant chatting with the assistant, signed in as admin
      await startServerWithSchema(billingApp)
      await seedInvoices(executeQuery)
      await createAuthenticatedAdmin({ email: 'claire@compta-duval.example' })
      await ai.seedResponse('update', 'Done.')

      // CONTROL: the assistant changes the draft invoice's amount
      const control = await request.post('/api/ai/chat', {
        data: { message: 'Update invoices #101 amount to 990', sessionId: 'rules-026-control' },
      })
      expect(control.status()).toBe(200)
      expect((await storedInvoice(executeQuery, 101)).amount).toBe(990)

      // WHEN: she asks it to change the validated invoice's amount
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Update invoices #102 amount to 990', sessionId: 'rules-026' },
      })

      // THEN: the assistant's answer carries the rule's message
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { reply: string }
      expect(body.reply).toContain(FROZEN)

      // AND: the invoice keeps its amount
      expect(await storedInvoice(executeQuery, 102)).toEqual(LOCKED_INVOICE)
    }
  )

  test(
    'APP-TABLES-RULES-027: an automation step updating a locked record, started by a record trigger, fails with the rule’s message, is not retried, and the record keeps its value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an automation that applies each new correction to its invoice,
      // retried up to three times on failure
      await startServerWithSchema(billingApp)
      await seedInvoices(executeQuery)
      await createAuthenticatedAdmin({ email: 'claire@compta-duval.example' })

      // CONTROL: a correction of the draft invoice is applied
      const draftCorrection = await request.post('/api/tables/corrections/records', {
        data: { fields: { invoice_id: 101, amount: 815 } },
      })
      expect(draftCorrection.status()).toBe(201)
      expect((await settledRunOf(request, 'apply-correction'))?.status).toBe('completed')
      expect((await storedInvoice(executeQuery, 101)).amount).toBe(815)

      // WHEN: a correction of the validated invoice is filed
      const lockedCorrection = await request.post('/api/tables/corrections/records', {
        data: { fields: { invoice_id: 102, amount: 1350 } },
      })
      expect(lockedCorrection.status()).toBe(201)

      // THEN: its run fails once, with the rule's message, and is not retried
      await expect
        .poll(async () => (await latestRunOf(request, 'apply-correction'))?.status)
        .not.toBe('completed')
      await expectRunFailedOnTheLock(request, executeQuery, 'apply-correction')

      // AND: the invoice keeps its amount
      expect(await storedInvoice(executeQuery, 102)).toEqual(LOCKED_INVOICE)
    }
  )

  test(
    'APP-TABLES-RULES-028: a manually started automation updating a locked record fails the same way',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an automation the accountant starts by hand to renumber an invoice
      await startServerWithSchema(billingApp)
      await seedInvoices(executeQuery)
      await createAuthenticatedAdmin({ email: 'claire@compta-duval.example' })

      // CONTROL: renumbering the draft invoice completes
      const control = await request.post('/api/automations/renumber-invoice/trigger', {
        data: { invoiceId: 101, number: 'INV-2026-0141' },
      })
      expect(control.ok(), await control.text()).toBe(true)
      expect((await settledRunOf(request, 'renumber-invoice'))?.status).toBe('completed')
      expect((await storedInvoice(executeQuery, 101)).number).toBe('INV-2026-0141')

      // WHEN: she starts it on the validated invoice
      await request.post('/api/automations/renumber-invoice/trigger', {
        data: { invoiceId: 102, number: 'INV-2026-0142' },
      })

      // THEN: the run fails once with the rule's message, and is not retried
      await expect
        .poll(async () => (await latestRunOf(request, 'renumber-invoice'))?.status)
        .not.toBe('completed')
      await expectRunFailedOnTheLock(request, executeQuery, 'renumber-invoice')

      // AND: the invoice keeps its number
      expect(await storedInvoice(executeQuery, 102)).toEqual(LOCKED_INVOICE)
    }
  )

  test(
    'APP-TABLES-RULES-029: editing a hosted-form submission whose record is locked is refused with the rule’s message in the form',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a supplier who sent an invoice through the hosted form, which the
      // accountant has since validated
      await startServerWithSchema(billingApp)
      const submitted = await request.post('/api/forms/supplier-invoice/submissions', {
        data: { number: 'FAC-7731', customer: 'Atelier Nord', amount: 2400 },
      })
      expect(submitted.status(), await submitted.text()).toBe(201)
      const { editUrl } = (await submitted.json()) as { editUrl: string }
      const token = editUrl.split('/').at(-1)
      await executeQuery("UPDATE invoices SET status = 'validated' WHERE number = 'FAC-7731'")

      // WHEN: the supplier corrects the amount through the edit link
      const edited = await request.put(`/api/forms/supplier-invoice/submissions/edit/${token}`, {
        data: { number: 'FAC-7731', customer: 'Atelier Nord', amount: 2600 },
      })

      // THEN: the edit is refused with the rule's message
      expect(edited.status(), await edited.text()).toBe(400)
      expect(((await edited.json()) as { message: string }).message).toBe(FROZEN)

      // AND: the form itself shows that message when the supplier saves it there
      await page.context().clearCookies()
      await page.goto(editUrl)
      await page.locator('input[name="amount"]').fill('2600')
      await page.locator('button[type="submit"]').click()
      // (the refused field carries it inline, and the page's notice repeats it)
      await expect(page.locator('[data-field-error="amount"]')).toHaveText(FROZEN)

      // AND: the invoice keeps its amount
      const { rows } = await executeQuery("SELECT amount FROM invoices WHERE number = 'FAC-7731'")
      expect(Number(rows[0]?.amount)).toBe(2400)
    }
  )

  test(
    'APP-TABLES-RULES-030: dragging the fill handle over a locked cell of a grid saves nothing and shows the rule’s message',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the invoices grid, a draft on the first row and the validated
      // invoice on the second
      await startServerWithSchema(billingApp)
      await seedInvoices(executeQuery)
      await createAuthenticatedAdmin({ email: 'claire@compta-duval.example' })
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="table"]')

      // WHEN: the first row's amount is dragged down onto the validated invoice
      await cellAt(page, 0, 'amount').click()
      const handle = page.locator('[data-fill-handle]')
      await expect(handle).toBeVisible()
      await handle.hover()
      await page.mouse.down()
      await cellAt(page, 1, 'amount').hover()
      await page.mouse.up()

      // THEN: the grid shows the rule's message
      await expect(page.getByText(FROZEN)).toBeVisible()

      // AND: the validated invoice saved nothing
      expect(await storedInvoice(executeQuery, 102)).toEqual(LOCKED_INVOICE)
    }
  )

  test(
    'APP-TABLES-RULES-031: the config is refused when a single-select field declares `conditions`, with a message naming the table `rules` lock that replaces it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an app written for an earlier release, whose status field still
      // locks the invoice with `conditions`

      // WHEN: the app is started
      // THEN: it is refused, the message saying `conditions` has been removed and
      // showing the `rules` lock that replaces it
      await expect(startServerWithSchema(legacyConditionsApp as never)).rejects.toThrow(
        /`conditions` has been removed[\s\S]*rules: \[\{[\s\S]*kind: lock/
      )
    }
  )

  test(
    'APP-TABLES-RULES-032: `sovrium seed` writes a row a rule would refuse on any other door',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a validated invoice seeded into an app whose lock freezes its amount
      const ws = await makeSeedWorkspace()
      try {
        await writeFile(ws.seedFile, seedFileWithAmount(1200), 'utf-8')
        const first = await captureCliCommand('seed', [ws.configPath, '--mode', 'upsert'], {
          env: ws.env,
        })
        expect(first.exitCode, first.stderr).toBe(0)

        // WHEN: the seed file is corrected and seeded again over the locked invoice
        await writeFile(ws.seedFile, seedFileWithAmount(1350), 'utf-8')
        const second = await captureCliCommand('seed', [ws.configPath, '--mode', 'upsert'], {
          env: ws.env,
        })

        // THEN: the seed succeeds and the invoice carries the corrected amount
        expect(second.exitCode, second.stderr).toBe(0)
        const { rows } = await ws.db.executeQuery(
          "SELECT amount, status FROM invoices WHERE number = 'INV-2026-0042'"
        )
        expect(rows.map((row) => ({ ...row, amount: Number(row.amount) }))).toEqual([
          { amount: 1350, status: 'validated' },
        ])
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-TABLES-RULES-059: a rule whose message is a translated key refuses, and says why a field is locked, in the language of the page the person writes from; an automation keeps the default language',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the billing desk in English and French, the message of its lock in both
      await startServerWithSchema(bilingualBillingApp)
      await seedInvoices(executeQuery)
      await createAuthenticatedAdmin({ email: 'claire@compta-duval.example' })

      // CONTROL: on the English page, the change of the validated invoice is refused in English
      const locked = '/api/tables/invoices/records/102'
      const change = { method: 'PATCH', data: { fields: { amount: 1350 } } } as const
      await page.goto('/invoices')
      expect(await askFromPage(page, locked, change)).toMatchObject({
        status: 400,
        body: { message: FROZEN, errors: [{ rule: RULE, field: 'amount', message: FROZEN }] },
      })

      // WHEN: she makes the same change from the French page
      await page.goto('/fr/invoices')
      const refused = await askFromPage(page, locked, change)

      // THEN: it is refused in French, in the message and in the field's own error
      expect(refused).toMatchObject({
        status: 400,
        body: { message: FROZEN_FR, errors: [{ rule: RULE, field: 'amount', message: FROZEN_FR }] },
      })

      // AND: the record she reads there says in French why its amount is locked
      expect(await askFromPage(page, locked)).toMatchObject({
        status: 200,
        body: { _locks: { reasons: { amount: FROZEN_FR } } },
      })

      // AND: her grid shows the French sentence when she drags over the locked cell
      await waitForIslandReady(page, '[data-island="table"]')
      await cellAt(page, 0, 'amount').click()
      await page.locator('[data-fill-handle]').hover()
      await page.mouse.down()
      await cellAt(page, 1, 'amount').hover()
      await page.mouse.up()
      await expect(page.getByText(FROZEN_FR)).toBeVisible()

      // WHEN: an automation she starts from that page breaks the same rule
      await page.request.post('/api/automations/renumber-invoice/trigger', {
        data: { invoiceId: 102, number: 'INV-2026-0142' },
        headers: { Referer: page.url() },
      })

      // THEN: its run, which no page is waiting for, keeps the app's default language
      await expectRunFailedOnTheLock(page.request, executeQuery, 'renumber-invoice')
      expect(await storedInvoice(executeQuery, 102)).toEqual(LOCKED_INVOICE)
    }
  )

  // ============================================================================
  // @regression test — every door asked in turn on ONE boot of the billing desk
  // ============================================================================

  test(
    'APP-TABLES-RULES-WRITE-PATHS-REGRESSION: one lock refuses the same change on every door, and the seed still writes',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      createApiKey,
      mcpClient,
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      ai,
    }) => {
      test.setTimeout(180_000)

      // GIVEN: the billing desk, booted ONCE with the MCP server on, and the
      // accountant signed in as admin
      await startServerWithSchema(billingApp, { env: { MCP_ENABLED: 'true' } })
      await seedInvoices(executeQuery)
      await createAuthenticatedAdmin({ email: 'claire@compta-duval.example' })

      await test.step('APP-TABLES-RULES-022: the edit form posted without scripts is refused on the validated invoice', async () => {
        const refused = await request.post('/api/tables/invoices/records/102/update', {
          form: { number: 'INV-2026-0042', amount: '1350', _redirect: '/invoices' },
          maxRedirects: 0,
        })
        await expectRefusedByTheLock(refused, 'amount')
        expect(await storedInvoice(executeQuery, 102)).toEqual(LOCKED_INVOICE)
      })

      await test.step('APP-TABLES-RULES-023: the bulk form writes no invoice and names the validated one', async () => {
        const bulk = await request.post('/api/tables/invoices/records/bulk-update', {
          form: {
            _ids: JSON.stringify([101, 102, 103]),
            _data: JSON.stringify({ customer: 'Groupe Duval' }),
          },
        })
        expect(bulk.status()).toBe(400)
        expect(((await bulk.json()) as { errors: unknown[] }).errors).toEqual([
          { index: 1, recordId: '102', rule: RULE, field: 'customer', message: FROZEN },
        ])
        const { rows } = await executeQuery('SELECT customer FROM invoices ORDER BY id')
        expect(rows.map((row) => row.customer)).toEqual([
          'Brasserie Duval',
          'Maison Lefort',
          'Atelier Nord',
        ])
      })

      await test.step('APP-TABLES-RULES-024: the CSV import reports the validated invoice refused', async () => {
        const refused = await request.post('/api/tables/invoices/records/import', {
          data: {
            records: [{ fields: { number: 'INV-2026-0042', amount: 1350 } }],
            strategy: 'overwrite',
            mergeOn: 'number',
          },
        })
        expect(refused.status()).toBe(400)
        expect(await refused.json()).toMatchObject({
          message: FROZEN,
          errors: [{ index: 0, recordId: '102', rule: RULE, field: 'amount', message: FROZEN }],
        })
        expect(await storedInvoice(executeQuery, 102)).toEqual(LOCKED_INVOICE)
      })

      await test.step('APP-TABLES-RULES-025: the MCP update tool answers invalid params with the rule’s message', async () => {
        const adminKey = await createApiKey({ name: 'compta-assistant' })
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const refused = await mcpClient.callToolRaw('billing_invoices_update', {
          id: 102,
          amount: 1350,
        })
        const error = mcpClient.expectJsonRpcError(refused, -32_602)
        expect(error.error.message).toBe(FROZEN)
        expect(error.error.data).toMatchObject({ field: 'amount', rule: RULE })
        expect(await storedInvoice(executeQuery, 102)).toEqual(LOCKED_INVOICE)
      })

      await test.step('APP-TABLES-RULES-026: the AI chat reports the rule’s message', async () => {
        await ai.seedResponse('update', 'Done.')
        const response = await request.post('/api/ai/chat', {
          data: { message: 'Update invoices #102 amount to 990', sessionId: 'rules-regression' },
        })
        expect(response.status()).toBe(200)
        expect(((await response.json()) as { reply: string }).reply).toContain(FROZEN)
        expect(await storedInvoice(executeQuery, 102)).toEqual(LOCKED_INVOICE)
      })

      await test.step('APP-TABLES-RULES-027: a record-triggered automation fails once on the lock', async () => {
        const correction = await request.post('/api/tables/corrections/records', {
          data: { fields: { invoice_id: 102, amount: 1350 } },
        })
        expect(correction.status()).toBe(201)
        await expectRunFailedOnTheLock(request, executeQuery, 'apply-correction')
        expect(await storedInvoice(executeQuery, 102)).toEqual(LOCKED_INVOICE)
      })

      await test.step('APP-TABLES-RULES-028: a manually started automation fails once on the lock', async () => {
        await request.post('/api/automations/renumber-invoice/trigger', {
          data: { invoiceId: 102, number: 'INV-2026-0142' },
        })
        await expectRunFailedOnTheLock(request, executeQuery, 'renumber-invoice')
        expect(await storedInvoice(executeQuery, 102)).toEqual(LOCKED_INVOICE)
      })

      await test.step('APP-TABLES-RULES-030: the fill handle saves nothing over the validated invoice', async () => {
        await page.goto('/invoices')
        await waitForIslandReady(page, '[data-island="table"]')
        await cellAt(page, 0, 'amount').click()
        await page.locator('[data-fill-handle]').hover()
        await page.mouse.down()
        await cellAt(page, 1, 'amount').hover()
        await page.mouse.up()
        await expect(page.getByText(FROZEN)).toBeVisible()
        expect(await storedInvoice(executeQuery, 102)).toEqual(LOCKED_INVOICE)
      })

      // Runs after every signed-in step: it clears the session to act as the
      // anonymous supplier.
      await test.step('APP-TABLES-RULES-029: the hosted-form edit link is refused once the invoice is validated', async () => {
        const submitted = await request.post('/api/forms/supplier-invoice/submissions', {
          data: { number: 'FAC-7731', customer: 'Atelier Nord', amount: 2400 },
        })
        expect(submitted.status()).toBe(201)
        const { editUrl } = (await submitted.json()) as { editUrl: string }
        await executeQuery("UPDATE invoices SET status = 'validated' WHERE number = 'FAC-7731'")
        await page.context().clearCookies()
        const edited = await request.put(
          `/api/forms/supplier-invoice/submissions/edit/${editUrl.split('/').at(-1)}`,
          { data: { number: 'FAC-7731', customer: 'Atelier Nord', amount: 2600 } }
        )
        expect(edited.status()).toBe(400)
        expect(((await edited.json()) as { message: string }).message).toBe(FROZEN)
        const { rows } = await executeQuery("SELECT amount FROM invoices WHERE number = 'FAC-7731'")
        expect(Number(rows[0]?.amount)).toBe(2400)
      })

      await test.step('APP-TABLES-RULES-031: a single-select `conditions` lock is refused, naming `rules`', async () => {
        await expect(startServerWithSchema(legacyConditionsApp as never)).rejects.toThrow(
          /`conditions` has been removed[\s\S]*rules: \[\{[\s\S]*kind: lock/
        )
      })

      await test.step('APP-TABLES-RULES-032: `sovrium seed` overwrites the locked invoice', async () => {
        const ws = await makeSeedWorkspace()
        try {
          await writeFile(ws.seedFile, seedFileWithAmount(1200), 'utf-8')
          const first = await captureCliCommand('seed', [ws.configPath, '--mode', 'upsert'], {
            env: ws.env,
          })
          expect(first.exitCode, first.stderr).toBe(0)
          await writeFile(ws.seedFile, seedFileWithAmount(1350), 'utf-8')
          const second = await captureCliCommand('seed', [ws.configPath, '--mode', 'upsert'], {
            env: ws.env,
          })
          expect(second.exitCode, second.stderr).toBe(0)
          const { rows } = await ws.db.executeQuery(
            "SELECT amount FROM invoices WHERE number = 'INV-2026-0042'"
          )
          expect(Number(rows[0]?.amount)).toBe(1350)
        } finally {
          await rm(ws.dir, { recursive: true, force: true })
        }
      })

      await test.step('APP-TABLES-RULES-059: a translated message refuses in the language of the page she writes from, and an automation keeps the default', async () => {
        await startServerWithSchema(bilingualBillingApp, { freshDatabase: true })
        await seedInvoices(executeQuery)
        await createAuthenticatedAdmin({ email: 'claire@compta-duval.example' })

        // CONTROL: on the English page, the change of the validated invoice is refused in English
        const locked = '/api/tables/invoices/records/102'
        const change = { method: 'PATCH', data: { fields: { amount: 1350 } } } as const
        await page.goto('/invoices')
        expect(await askFromPage(page, locked, change)).toMatchObject({
          status: 400,
          body: { message: FROZEN, errors: [{ rule: RULE, field: 'amount', message: FROZEN }] },
        })

        // WHEN: she makes the same change from the French page
        await page.goto('/fr/invoices')
        const refused = await askFromPage(page, locked, change)

        // THEN: it is refused in French, in the message and in the field's own error
        expect(refused).toMatchObject({
          status: 400,
          body: {
            message: FROZEN_FR,
            errors: [{ rule: RULE, field: 'amount', message: FROZEN_FR }],
          },
        })

        // AND: the record she reads there says in French why its amount is locked
        expect(await askFromPage(page, locked)).toMatchObject({
          status: 200,
          body: { _locks: { reasons: { amount: FROZEN_FR } } },
        })

        // AND: her grid shows the French sentence when she drags over the locked cell
        await waitForIslandReady(page, '[data-island="table"]')
        await cellAt(page, 0, 'amount').click()
        await page.locator('[data-fill-handle]').hover()
        await page.mouse.down()
        await cellAt(page, 1, 'amount').hover()
        await page.mouse.up()
        await expect(page.getByText(FROZEN_FR)).toBeVisible()

        // WHEN: an automation she starts from that page breaks the same rule
        await page.request.post('/api/automations/renumber-invoice/trigger', {
          data: { invoiceId: 102, number: 'INV-2026-0142' },
          headers: { Referer: page.url() },
        })

        // THEN: its run, which no page is waiting for, keeps the app's default language
        await expectRunFailedOnTheLock(page.request, executeQuery, 'renumber-invoice')
        expect(await storedInvoice(executeQuery, 102)).toEqual(LOCKED_INVOICE)
      })
    }
  )
})
