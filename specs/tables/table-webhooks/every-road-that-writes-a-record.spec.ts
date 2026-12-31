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
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { WebhookTestHelper } from '@/specs/fixtures/webhook'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for "every road that writes a record fires its webhooks and record
 * automations" (US-TABLES-TABLE-WEBHOOKS-007).
 *
 * Source: src/domain/models/app/tables/webhooks/
 *
 * The records API's single create, update and delete fire the table's record
 * automations, then its webhooks. Every other road that writes the same row —
 * a hosted form, the AI chat, an upsert, a batch call (the CSV import's road),
 * an automation step — owes the same two side effects, exactly once per row.
 * `sovrium seed` is the one road that stays silent. Restoring a record from the
 * trash fires the additive `restore` event, once per record, on the single and
 * the batch route. A CSV import fires like the batch it replaces, unless the
 * operator declared `import: { fireEvents: false }` on the table — then the
 * import, and only the import, fires nothing.
 *
 * Every spec boots the same lead desk: a `leads` table whose `crm-sync`
 * webhook listens to create, update and delete, and three record automations
 * that each log one line per event into `lead_log`. Each spec first proves
 * the wiring with a records-API write (the positive control), so a missing
 * delivery below is the road under test, never the configuration.
 */

type RecordEvent = 'create' | 'update' | 'delete' | 'restore'

/** The word each logging automation writes into `lead_log.happened`. */
const LOGGED_AS: Readonly<Record<RecordEvent, string>> = {
  create: 'created',
  update: 'updated',
  delete: 'deleted',
  restore: 'restored',
}

/** The three record automations that log every lead event into `lead_log`. */
const leadLoggingAutomations = (['create', 'update', 'delete'] as const).map((event) => ({
  name: `log-lead-${LOGGED_AS[event]}`,
  trigger: { type: 'record' as const, table: 'leads', events: [event] },
  actions: [
    {
      name: 'logIt',
      type: 'record' as const,
      operator: 'create' as const,
      props: {
        table: 'lead_log',
        data: { lead: '{{trigger.data.record.name}}', happened: LOGGED_AS[event] },
      },
    },
  ],
}))

/** The `leads` table, its `crm-sync` webhook, and the `lead_log` it is logged into. */
const leadDeskTables = (
  receiverUrl: string,
  extraLeadWebhooks: readonly {
    readonly name: string
    readonly url: string
    readonly events: readonly RecordEvent[]
    readonly enabled: boolean
    readonly retry?: { readonly maxAttempts: number }
  }[] = []
) => [
  {
    id: 1,
    name: 'leads',
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' as const },
      { id: 2, name: 'email', type: 'email' as const, unique: true },
      {
        id: 3,
        name: 'stage',
        type: 'single-select' as const,
        options: ['draft', 'qualified', 'won'],
      },
    ],
    webhooks: [
      {
        name: 'crm-sync',
        url: receiverUrl,
        events: ['create' as const, 'update' as const, 'delete' as const],
        enabled: true,
      },
      ...extraLeadWebhooks,
    ],
  },
  {
    id: 2,
    name: 'lead_log',
    fields: [
      { id: 1, name: 'lead', type: 'single-line-text' as const },
      { id: 2, name: 'happened', type: 'single-line-text' as const },
    ],
  },
]

/** The lead desk, signed-in, with everything a road below needs. */
const leadDeskApp = (
  receiverUrl: string,
  extraLeadWebhooks?: Parameters<typeof leadDeskTables>[1]
) => ({
  name: 'lead-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: leadDeskTables(receiverUrl, extraLeadWebhooks),
  automations: leadLoggingAutomations,
})

/** The record automation that logs every restored lead, beside the three above. */
const restoreLoggingAutomation = {
  name: 'log-lead-restored',
  trigger: { type: 'record' as const, table: 'leads', events: ['restore' as const] },
  actions: [
    {
      name: 'logIt',
      type: 'record' as const,
      operator: 'create' as const,
      props: {
        table: 'lead_log',
        data: { lead: '{{trigger.data.record.name}}', happened: LOGGED_AS.restore },
      },
    },
  ],
}

/**
 * The lead desk with restore wired: a `crm-restore` webhook on the same
 * receiver listening to `restore` only, and the restore logging automation.
 */
const restoreAwareDeskApp = (receiverUrl: string) => {
  const desk = leadDeskApp(receiverUrl, [
    { name: 'crm-restore', url: receiverUrl, events: ['restore'], enabled: true },
  ])
  return { ...desk, automations: [...desk.automations, restoreLoggingAutomation] }
}

/** Delete one lead through the records API, and prove its delete side effects fired once. */
async function deleteLeadThroughRecordsApi(
  fx: {
    readonly request: APIRequestContext
    readonly webhook: WebhookTestHelper
    readonly executeQuery: ExecuteQueryFn
  },
  lead: { readonly id: string; readonly name: string }
): Promise<void> {
  const deleted = await fx.request.delete(`/api/tables/leads/records/${lead.id}`)
  expect(deleted.ok()).toBe(true)
  await expectFiredExactlyOnceFor(fx, 'delete', [lead.name])
}

/** The lead desk's grid page, where an « Import » button beside the grid opens the CSV import. */
const leadsGridPage = {
  name: 'leads-grid',
  path: '/leads',
  meta: { lang: 'en-US', title: 'Leads', description: 'Every lead the desk is working' },
  components: [
    {
      type: 'button' as const,
      content: 'Import',
      action: { action: 'openImport' as const, table: 'leads' },
    },
    {
      type: 'table' as const,
      props: { id: 'leads-table' },
      dataSource: { table: 'leads', mode: 'list' as const },
    },
  ],
}

/**
 * Import `csv` into the leads grid through the CSV import dialog, with the
 * default « create » strategy, and wait for its summary to count `rows`.
 */
async function importLeadsCsv(page: Page, csv: string, rows: number): Promise<void> {
  await page.goto('/leads')
  await page.getByRole('button', { name: /import/i }).click()
  const fileChooserPromise = page.waitForEvent('filechooser')
  await page.getByText(/upload.*csv|browse/i).click()
  const fileChooser = await fileChooserPromise
  await fileChooser.setFiles({
    name: 'trade-show-leads.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  })
  await page.getByRole('button', { name: /^(next|continue)$/i }).click()
  await page.getByRole('button', { name: /^import without/i }).click()
  await expect(page.locator('[data-import-outcome="added"]')).toHaveText(
    new RegExp(`^${String(rows)}\\s`)
  )
}

/** How many outbox deliveries the CRM webhook owes for the lead whose email is `email`. */
const outboxRowsForLead = async (executeQuery: ExecuteQueryFn, email: string): Promise<number> => {
  const result = await executeQuery(
    `SELECT COUNT(*) AS count FROM system.webhook_outbox o
       JOIN leads l ON o.record_id = CAST(l.id AS TEXT)
      WHERE o.table_name = 'leads' AND l.email = $1`,
    [email]
  )
  return Number((result.rows[0] as { count: number | string }).count)
}

/** How many deliveries of `event` the receiver got for the lead named `name`. */
const deliveriesNaming = async (
  webhook: WebhookTestHelper,
  event: RecordEvent,
  name: string
): Promise<number> =>
  (await webhook.getReceivedPayloads()).filter((payload) => {
    const body = payload.body as {
      readonly event?: string
      readonly data?: { readonly record?: { readonly name?: unknown } }
    }
    return body.event === `record.${event}` && body.data?.record?.name === name
  }).length

/** How many `lead_log` lines the `event` automation wrote for the lead named `name`. */
const logLinesNaming = async (
  executeQuery: ExecuteQueryFn,
  event: RecordEvent,
  name: string
): Promise<number> => {
  const result = await executeQuery(
    `SELECT lead FROM lead_log WHERE happened = '${LOGGED_AS[event]}'`
  )
  return (result.rows as readonly { lead: string }[]).filter((row) => row.lead === name).length
}

/**
 * For each named lead: the `crm-sync` webhook delivered `event` once, and the
 * `event` logging automation ran once — and neither fired a second time.
 */
async function expectFiredExactlyOnceFor(
  fx: { readonly webhook: WebhookTestHelper; readonly executeQuery: ExecuteQueryFn },
  event: RecordEvent,
  names: readonly string[]
): Promise<void> {
  for (const name of names) {
    await expect
      .poll(() => deliveriesNaming(fx.webhook, event, name), {
        message: `crm-sync ${event} delivery for ${name}`,
      })
      .toBe(1)
    await expect
      .poll(() => logLinesNaming(fx.executeQuery, event, name), {
        message: `log-lead-${LOGGED_AS[event]} run for ${name}`,
      })
      .toBe(1)
  }
  // Re-read once both sides have settled: a second delivery or run is a defect.
  for (const name of names) {
    expect(await deliveriesNaming(fx.webhook, event, name)).toBe(1)
    expect(await logLinesNaming(fx.executeQuery, event, name)).toBe(1)
  }
}

/**
 * POSITIVE CONTROL: the same `event` through the records API fires the webhook
 * and the automation once — so the road under test is the only variable.
 */
async function expectRecordsApiControlToFire(
  fx: {
    readonly request: APIRequestContext
    readonly webhook: WebhookTestHelper
    readonly executeQuery: ExecuteQueryFn
  },
  event: RecordEvent
): Promise<void> {
  const name = `Control lead (${event})`
  const created = await fx.request.post('/api/tables/leads/records', {
    data: { fields: { name, email: `control-${event}@lead-desk.example`, stage: 'qualified' } },
  })
  expect(created.status()).toBe(201)
  const id = ((await created.json()) as { id: number | string }).id
  if (event === 'update') {
    const patched = await fx.request.patch(`/api/tables/leads/records/${id}`, {
      data: { fields: { stage: 'won' } },
    })
    expect(patched.status()).toBe(200)
  }
  if (event === 'delete') {
    const deleted = await fx.request.delete(`/api/tables/leads/records/${id}`)
    expect(deleted.ok()).toBe(true)
  }
  await expectFiredExactlyOnceFor(fx, event, [name])
}

/** Create one lead through the records API; resolves its id. */
const createLead = async (
  request: APIRequestContext,
  fields: { readonly name: string; readonly email: string; readonly stage: string }
): Promise<string> => {
  const response = await request.post('/api/tables/leads/records', { data: { fields } })
  expect(response.status()).toBe(201)
  return String(((await response.json()) as { id: number | string }).id)
}

/**
 * The lead desk with the campaigns a lead is reached through: a lead is linked
 * to many campaigns and counts them.
 */
const campaignDeskApp = (receiverUrl: string) => {
  const desk = leadDeskApp(receiverUrl)
  return {
    ...desk,
    tables: [
      ...desk.tables.map((table) =>
        table.name === 'leads'
          ? {
              ...table,
              fields: [
                ...table.fields,
                {
                  id: 4,
                  name: 'campaigns',
                  type: 'relationship' as const,
                  relatedTable: 'campaigns',
                  relationType: 'many-to-many' as const,
                },
                {
                  id: 5,
                  name: 'campaign_count',
                  type: 'count' as const,
                  relationshipField: 'campaigns',
                },
              ],
            }
          : table
      ),
      {
        id: 3,
        name: 'campaigns',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      },
    ],
  }
}

/**
 * APP-TABLES-WEBHOOKS-080: a lead is linked to a campaign by an update naming
 * its campaigns and no other field; the update webhook and automation fire once.
 */
async function expectLinksOnlyUpdateToFire(fx: {
  readonly request: APIRequestContext
  readonly webhook: WebhookTestHelper
  readonly executeQuery: ExecuteQueryFn
}): Promise<void> {
  // GIVEN: two campaigns, and Nadia Benali, a lead reached through neither yet
  await fx.executeQuery(
    "INSERT INTO campaigns (id, name) VALUES (1, 'Spring trade fair'), (2, 'Autumn mailing')"
  )
  const nadia = await createLead(fx.request, {
    name: 'Nadia Benali',
    email: 'nadia@benali-menuiserie.example',
    stage: 'qualified',
  })

  // WHEN: the rep links her to the spring trade fair, naming no other field
  const linked = await fx.request.patch(`/api/tables/leads/records/${nadia}`, {
    data: { fields: { campaigns: [1] } },
  })
  expect(linked.status(), await linked.text()).toBe(200)

  // THEN: the change reaches the CRM once and is logged once
  await expectFiredExactlyOnceFor(fx, 'update', ['Nadia Benali'])

  // AND: the delivery carries the campaigns she counts after the change
  const delivered = (await fx.webhook.getReceivedPayloads())
    .map(
      (payload) =>
        payload.body as {
          readonly event?: string
          readonly data?: { readonly record?: Record<string, unknown> }
        }
    )
    .filter(
      (body) => body.event === 'record.update' && body.data?.record?.['name'] === 'Nadia Benali'
    )
  expect(delivered.map((body) => Number(body.data?.record?.['campaign_count']))).toEqual([1])
}

test.describe('US-TABLES-TABLE-WEBHOOKS-007: Every road that writes a record fires its webhooks and record automations', () => {
  test(
    'APP-TABLES-WEBHOOKS-043: a record created by a hosted form submission fires the table create webhook and its record-create automation once each',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, webhook, executeQuery }) => {
      // GIVEN: the lead desk, with a « contact us » form that files into leads
      await startServerWithSchema({
        ...leadDeskApp(webhook.getEndpointUrl()),
        forms: [
          {
            id: 1,
            name: 'contact-us',
            title: 'Contact us',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name' },
              { kind: 'table-field', column: 'email' },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
      await expectRecordsApiControlToFire({ request, webhook, executeQuery }, 'create')

      // WHEN: a visitor submits the form
      const submitted = await request.post('/api/forms/contact-us/submissions', {
        data: { name: 'Ines Moreau', email: 'ines@atelier-moreau.example' },
      })
      expect(submitted.status()).toBe(201)

      // THEN: the CRM receives the new lead once, and the create automation logs it once
      await expectFiredExactlyOnceFor({ webhook, executeQuery }, 'create', ['Ines Moreau'])
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-044: a record created through the AI chat fires the table create webhook and its record-create automation once each',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      request,
      ai,
      webhook,
      executeQuery,
    }) => {
      // GIVEN: the lead desk and a signed-in sales rep
      await startServerWithSchema(leadDeskApp(webhook.getEndpointUrl()))
      await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
      await expectRecordsApiControlToFire({ request, webhook, executeQuery }, 'create')
      await ai.seedResponse(
        'create lead',
        JSON.stringify({
          actions: [
            {
              type: 'create',
              table: 'leads',
              data: { name: 'Hugo Lambert', email: 'hugo@lambert-freres.example', stage: 'draft' },
            },
          ],
        })
      )

      // WHEN: she asks the assistant to create a lead
      const response = await request.post('/api/ai/chat', {
        data: {
          message: 'Create a new lead: Hugo Lambert, hugo@lambert-freres.example',
          sessionId: 'webhooks-044',
        },
      })
      expect(response.status()).toBe(200)
      expect((await response.json()).actions[0].type).toBe('create')

      // THEN: the CRM receives the lead once, and the create automation logs it once
      await expectFiredExactlyOnceFor({ webhook, executeQuery }, 'create', ['Hugo Lambert'])
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-045: a record updated through the AI chat fires the table update webhook and its record-update automation once each',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      request,
      ai,
      webhook,
      executeQuery,
    }) => {
      // GIVEN: the lead desk, a signed-in sales rep, and a draft lead
      await startServerWithSchema(leadDeskApp(webhook.getEndpointUrl()))
      await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
      await expectRecordsApiControlToFire({ request, webhook, executeQuery }, 'update')
      const id = await createLead(request, {
        name: 'Lea Rousseau',
        email: 'lea@rousseau-conseil.example',
        stage: 'draft',
      })
      await ai.seedResponse(
        'update lead',
        JSON.stringify({
          actions: [{ type: 'update', table: 'leads', recordId: id, data: { stage: 'qualified' } }],
        })
      )

      // WHEN: she asks the assistant to qualify the lead
      const response = await request.post('/api/ai/chat', {
        data: { message: `Mark lead #${id} as qualified`, sessionId: 'webhooks-045' },
      })
      expect(response.status()).toBe(200)
      expect((await response.json()).actions[0].type).toBe('update')

      // THEN: the CRM receives the change once, and the update automation logs it once
      await expectFiredExactlyOnceFor({ webhook, executeQuery }, 'update', ['Lea Rousseau'])
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-046: a record deleted through the AI chat fires the table delete webhook and its record-delete automation once each',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      request,
      ai,
      webhook,
      executeQuery,
    }) => {
      // GIVEN: the lead desk, a signed-in sales rep, and one draft lead
      await startServerWithSchema(leadDeskApp(webhook.getEndpointUrl()))
      await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
      await expectRecordsApiControlToFire({ request, webhook, executeQuery }, 'delete')
      await createLead(request, {
        name: 'Marc Dubois',
        email: 'marc@dubois-bati.example',
        stage: 'draft',
      })
      await ai.seedResponse('delete', 'Confirm deletion.')
      await ai.seedResponse('yes', 'Deleted successfully.')

      // WHEN: she asks the assistant to delete the draft leads, then confirms
      const proposal = await request.post('/api/ai/chat', {
        data: { message: 'Delete all draft leads', sessionId: 'webhooks-046' },
      })
      const confirmationToken = (await proposal.json()).pendingConfirmation?.confirmationToken
      const confirmed = await request.post('/api/ai/chat', {
        data: { message: 'yes', sessionId: 'webhooks-046', confirmationToken },
      })
      expect(confirmed.status()).toBe(200)
      expect((await confirmed.json()).actions[0].type).toBe('delete')

      // THEN: the CRM hears of the deletion once, and the delete automation logs it once
      await expectFiredExactlyOnceFor({ webhook, executeQuery }, 'delete', ['Marc Dubois'])
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-047: an upsert fires the create webhook and automation for the row it inserts and the update ones for the row it matches, once each',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, webhook, executeQuery }) => {
      // GIVEN: the lead desk, a signed-in sales rep, and one lead already filed
      await startServerWithSchema(leadDeskApp(webhook.getEndpointUrl()))
      await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
      await expectRecordsApiControlToFire({ request, webhook, executeQuery }, 'update')
      await createLead(request, {
        name: 'Nora Petit',
        email: 'nora@petit-studio.example',
        stage: 'draft',
      })

      // WHEN: she imports two rows merged on email — one known, one new
      // (the CSV import's « overwrite » strategy posts exactly this)
      const response = await request.post('/api/tables/leads/records/upsert', {
        data: {
          records: [
            { fields: { name: 'Nora Petit', email: 'nora@petit-studio.example', stage: 'won' } },
            {
              fields: { name: 'Paul Girard', email: 'paul@girard-et-fils.example', stage: 'draft' },
            },
          ],
          fieldsToMergeOn: ['email'],
        },
      })
      expect(response.status()).toBe(200)

      // THEN: the matched lead fires the update side effects once
      await expectFiredExactlyOnceFor({ webhook, executeQuery }, 'update', ['Nora Petit'])
      // AND: the inserted lead fires the create side effects once
      await expectFiredExactlyOnceFor({ webhook, executeQuery }, 'create', ['Paul Girard'])
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-048: a batch create, the road of the CSV import, fires the create webhook and automation once for every row it writes',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, webhook, executeQuery }) => {
      // GIVEN: the lead desk and a signed-in sales rep
      await startServerWithSchema(leadDeskApp(webhook.getEndpointUrl()))
      await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
      await expectRecordsApiControlToFire({ request, webhook, executeQuery }, 'create')

      // WHEN: she imports three new leads (the CSV import's « create » strategy)
      const response = await request.post('/api/tables/leads/records/batch', {
        data: {
          records: [
            { fields: { name: 'Sophie Martin', email: 'sophie@martin-ebeniste.example' } },
            { fields: { name: 'Karim Haddad', email: 'karim@haddad-logistique.example' } },
            { fields: { name: 'Elise Bernard', email: 'elise@bernard-avocats.example' } },
          ],
        },
      })
      expect(response.status()).toBe(201)

      // THEN: each imported lead reaches the CRM once and is logged once
      await expectFiredExactlyOnceFor({ webhook, executeQuery }, 'create', [
        'Sophie Martin',
        'Karim Haddad',
        'Elise Bernard',
      ])
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-049: a batch update fires the update webhook and automation once for every row it changes',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, webhook, executeQuery }) => {
      // GIVEN: the lead desk, a signed-in sales rep, and two draft leads
      await startServerWithSchema(leadDeskApp(webhook.getEndpointUrl()))
      await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
      await expectRecordsApiControlToFire({ request, webhook, executeQuery }, 'update')
      const julien = await createLead(request, {
        name: 'Julien Faure',
        email: 'julien@faure-imprimerie.example',
        stage: 'draft',
      })
      const amina = await createLead(request, {
        name: 'Amina Diallo',
        email: 'amina@diallo-traiteur.example',
        stage: 'draft',
      })

      // WHEN: she qualifies both in one batch update
      const response = await request.patch('/api/tables/leads/records/batch', {
        data: {
          records: [
            { id: julien, fields: { stage: 'qualified' } },
            { id: amina, fields: { stage: 'qualified' } },
          ],
        },
      })
      expect(response.status()).toBe(200)

      // THEN: each change reaches the CRM once and is logged once
      await expectFiredExactlyOnceFor({ webhook, executeQuery }, 'update', [
        'Julien Faure',
        'Amina Diallo',
      ])
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-050: a batch delete fires the delete webhook and automation once for every row it removes',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, webhook, executeQuery }) => {
      // GIVEN: the lead desk, a signed-in sales rep, and two stale leads
      await startServerWithSchema(leadDeskApp(webhook.getEndpointUrl()))
      await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
      await expectRecordsApiControlToFire({ request, webhook, executeQuery }, 'delete')
      const ids = [
        await createLead(request, {
          name: 'Victor Lemaire',
          email: 'victor@lemaire-garage.example',
          stage: 'draft',
        }),
        await createLead(request, {
          name: 'Chloe Garnier',
          email: 'chloe@garnier-fleurs.example',
          stage: 'draft',
        }),
      ]

      // WHEN: she deletes both in one batch
      const response = await request.post('/api/tables/leads/records/batch/delete', {
        data: { ids },
      })
      expect(response.status()).toBe(200)

      // THEN: each deletion reaches the CRM once and is logged once
      await expectFiredExactlyOnceFor({ webhook, executeQuery }, 'delete', [
        'Victor Lemaire',
        'Chloe Garnier',
      ])
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-051: a record an automation step creates fires the table create webhook and its record-create automation once each',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, webhook, executeQuery }) => {
      // GIVEN: the lead desk, plus a newsletter sign-up list whose automation
      // files every sign-up as a lead
      const app = leadDeskApp(webhook.getEndpointUrl())
      await startServerWithSchema({
        ...app,
        tables: [
          ...app.tables,
          {
            id: 3,
            name: 'signups',
            fields: [
              { id: 1, name: 'full_name', type: 'single-line-text' as const },
              { id: 2, name: 'email', type: 'email' as const },
            ],
          },
        ],
        automations: [
          ...app.automations,
          {
            name: 'file-signup-as-lead',
            trigger: { type: 'record' as const, table: 'signups', events: ['create' as const] },
            actions: [
              {
                name: 'fileLead',
                type: 'record' as const,
                operator: 'create' as const,
                props: {
                  table: 'leads',
                  data: {
                    name: '{{trigger.data.record.full_name}}',
                    email: '{{trigger.data.record.email}}',
                    stage: 'draft',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
      await expectRecordsApiControlToFire({ request, webhook, executeQuery }, 'create')

      // WHEN: someone signs up to the newsletter
      const signup = await request.post('/api/tables/signups/records', {
        data: { fields: { full_name: 'Yanis Mercier', email: 'yanis@mercier-velo.example' } },
      })
      expect(signup.status()).toBe(201)

      // THEN: the lead the step filed reaches the CRM once and is logged once
      await expectFiredExactlyOnceFor({ webhook, executeQuery }, 'create', ['Yanis Mercier'])
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-052: a record an automation step updates fires the table update webhook and its record-update automation once each',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, webhook, executeQuery }) => {
      // GIVEN: the lead desk, plus a demo calendar whose automation qualifies
      // the lead a demo is booked for
      const app = leadDeskApp(webhook.getEndpointUrl())
      await startServerWithSchema({
        ...app,
        tables: [
          ...app.tables,
          {
            id: 3,
            name: 'demos',
            fields: [{ id: 1, name: 'lead_email', type: 'email' as const }],
          },
        ],
        automations: [
          ...app.automations,
          {
            name: 'qualify-on-demo',
            trigger: { type: 'record' as const, table: 'demos', events: ['create' as const] },
            actions: [
              {
                name: 'qualify',
                type: 'record' as const,
                operator: 'update' as const,
                props: {
                  table: 'leads',
                  filter: {
                    conditions: [
                      {
                        field: 'email',
                        operator: 'equals',
                        value: '{{trigger.data.record.lead_email}}',
                      },
                    ],
                  },
                  data: { stage: 'qualified' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
      await expectRecordsApiControlToFire({ request, webhook, executeQuery }, 'update')
      await createLead(request, {
        name: 'Camille Roy',
        email: 'camille@roy-architecture.example',
        stage: 'draft',
      })

      // WHEN: a demo is booked for that lead
      const demo = await request.post('/api/tables/demos/records', {
        data: { fields: { lead_email: 'camille@roy-architecture.example' } },
      })
      expect(demo.status()).toBe(201)

      // THEN: the change the step made reaches the CRM once and is logged once
      await expectFiredExactlyOnceFor({ webhook, executeQuery }, 'update', ['Camille Roy'])
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-053: a record an automation step deletes fires the table delete webhook and its record-delete automation once each',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, webhook, executeQuery }) => {
      // GIVEN: the lead desk, plus an opt-out list whose automation deletes
      // the lead that opted out
      const app = leadDeskApp(webhook.getEndpointUrl())
      await startServerWithSchema({
        ...app,
        tables: [
          ...app.tables,
          {
            id: 3,
            name: 'opt_outs',
            fields: [{ id: 1, name: 'email', type: 'email' as const }],
          },
        ],
        automations: [
          ...app.automations,
          {
            name: 'forget-opted-out-lead',
            trigger: { type: 'record' as const, table: 'opt_outs', events: ['create' as const] },
            actions: [
              {
                name: 'forget',
                type: 'record' as const,
                operator: 'delete' as const,
                props: {
                  table: 'leads',
                  filter: {
                    conditions: [
                      {
                        field: 'email',
                        operator: 'equals',
                        value: '{{trigger.data.record.email}}',
                      },
                    ],
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
      await expectRecordsApiControlToFire({ request, webhook, executeQuery }, 'delete')
      await createLead(request, {
        name: 'Theo Vasseur',
        email: 'theo@vasseur-menuiserie.example',
        stage: 'draft',
      })

      // WHEN: the lead opts out
      const optOut = await request.post('/api/tables/opt_outs/records', {
        data: { fields: { email: 'theo@vasseur-menuiserie.example' } },
      })
      expect(optOut.status()).toBe(201)

      // THEN: the deletion the step made reaches the CRM once and is logged once
      await expectFiredExactlyOnceFor({ webhook, executeQuery }, 'delete', ['Theo Vasseur'])
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-054: a webhook receiver that is down never fails a form submission, and its failed delivery is logged',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, webhook, executeQuery }) => {
      // GIVEN: the lead desk with a second create webhook pointed at a receiver
      // that refuses every connection, with no retries
      await startServerWithSchema({
        ...leadDeskApp(webhook.getEndpointUrl(), [
          {
            name: 'audit-mirror',
            url: 'http://127.0.0.1:9/lead-audit',
            events: ['create'],
            enabled: true,
            retry: { maxAttempts: 0 },
          },
        ]),
        forms: [
          {
            id: 1,
            name: 'contact-us',
            title: 'Contact us',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name' },
              { kind: 'table-field', column: 'email' },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
      await expectRecordsApiControlToFire({ request, webhook, executeQuery }, 'create')

      // WHEN: a visitor submits the form
      const submitted = await request.post('/api/forms/contact-us/submissions', {
        data: { name: 'Lucie Fontaine', email: 'lucie@fontaine-design.example' },
      })

      // THEN: the submission succeeds and the lead is filed
      expect(submitted.status()).toBe(201)
      const filed = await executeQuery(
        "SELECT name FROM leads WHERE email = 'lucie@fontaine-design.example'"
      )
      expect(filed.rows).toHaveLength(1)
      // AND: the healthy receiver and the automation still fire once
      await expectFiredExactlyOnceFor({ webhook, executeQuery }, 'create', ['Lucie Fontaine'])
      // AND: the failed delivery to the receiver that is down is in the delivery log
      await expect
        .poll(async () => {
          const failed = await executeQuery(
            "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'audit-mirror' AND status = 'failed'"
          )
          return (failed.rows as readonly { payload: unknown }[]).filter((row) =>
            String(
              typeof row.payload === 'string' ? row.payload : JSON.stringify(row.payload)
            ).includes('Lucie Fontaine')
          ).length
        })
        .toBe(1)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-055: sovrium seed fires neither the table webhooks nor its record automations',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, webhook, executeQuery }) => {
      test.setTimeout(120_000)
      const app = leadDeskApp(webhook.getEndpointUrl())

      // POSITIVE CONTROL: the same configuration, served, fires both on a records-API create
      await startServerWithSchema(app)
      await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
      await expectRecordsApiControlToFire({ request, webhook, executeQuery }, 'create')

      // GIVEN: the same configuration on disk, with a seed file of two demo leads
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-seed-silent-'))
      try {
        const configPath = join(dir, 'app.yaml')
        // JSON is YAML: the served object and the seeded file are the same config.
        await writeFile(configPath, JSON.stringify(app, undefined, 2), 'utf-8')
        await mkdir(join(dir, 'seed'), { recursive: true })
        await writeFile(
          join(dir, 'seed', 'leads.yaml'),
          [
            'records:',
            '  - key: demo-anna',
            '    fields:',
            '      name: Anna Seeded',
            '      email: anna@demo-seed.example',
            '      stage: draft',
            '  - key: demo-bruno',
            '    fields:',
            '      name: Bruno Seeded',
            '      email: bruno@demo-seed.example',
            '      stage: qualified',
            '',
          ].join('\n'),
          'utf-8'
        )
        const dataDir = join(dir, '.sovrium')
        await mkdir(dataDir, { recursive: true })
        const dbPath = join(dataDir, 'database.db')
        const db = new SqliteTestManager(dbPath)

        // WHEN: the operator seeds the database
        const { exitCode } = await captureCliCommand('seed', [configPath], {
          env: {
            DATABASE_URL: `file:${dbPath}`,
            SOVRIUM_DATA_DIR: dataDir,
            AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
          },
        })

        // THEN: the leads are in the database
        expect(exitCode).toBe(0)
        const seeded = await db.executeQuery('SELECT name FROM leads ORDER BY name')
        expect((seeded.rows as readonly { name: string }[]).map((row) => row.name)).toEqual([
          'Anna Seeded',
          'Bruno Seeded',
        ])
        // AND: the CRM received nothing for them
        expect(await deliveriesNaming(webhook, 'create', 'Anna Seeded')).toBe(0)
        expect(await deliveriesNaming(webhook, 'create', 'Bruno Seeded')).toBe(0)
        // AND: no record automation logged them
        const logged = await db.executeQuery('SELECT lead FROM lead_log')
        expect(logged.rows).toEqual([])
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-056: restoring a deleted record fires the table restore webhook and its record-restore automation once each',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, webhook, executeQuery }) => {
      // GIVEN: the lead desk with a restore webhook and a restore automation,
      // and a lead deleted through the records API (which fires its delete once)
      await startServerWithSchema(restoreAwareDeskApp(webhook.getEndpointUrl()))
      await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
      const fx = { request, webhook, executeQuery }
      const hugo = {
        name: 'Hugo Lambert',
        id: await createLead(request, {
          name: 'Hugo Lambert',
          email: 'hugo@lambert-menuiserie.example',
          stage: 'qualified',
        }),
      }
      await deleteLeadThroughRecordsApi(fx, hugo)

      // WHEN: she brings him back from the trash
      const restored = await request.post(`/api/tables/leads/records/${hugo.id}/restore`)
      expect(restored.status()).toBe(200)

      // THEN: the CRM hears of the restore once, and the restore automation logs it once
      await expectFiredExactlyOnceFor({ webhook, executeQuery }, 'restore', ['Hugo Lambert'])
      // AND: a restored lead is not a new one — nothing re-fires its create
      expect(await deliveriesNaming(webhook, 'create', 'Hugo Lambert')).toBe(1)
      expect(await logLinesNaming(executeQuery, 'create', 'Hugo Lambert')).toBe(1)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-057: a batch restore fires the restore webhook and automation once for every record it brings back',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, webhook, executeQuery }) => {
      // GIVEN: the restore-aware lead desk and two leads deleted by mistake
      await startServerWithSchema(restoreAwareDeskApp(webhook.getEndpointUrl()))
      await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
      const fx = { request, webhook, executeQuery }
      const leads = [
        {
          name: 'Margaux Leroy',
          id: await createLead(request, {
            name: 'Margaux Leroy',
            email: 'margaux@leroy-patisserie.example',
            stage: 'qualified',
          }),
        },
        {
          name: 'Bastien Roux',
          id: await createLead(request, {
            name: 'Bastien Roux',
            email: 'bastien@roux-transport.example',
            stage: 'won',
          }),
        },
      ]
      for (const lead of leads) await deleteLeadThroughRecordsApi(fx, lead)

      // WHEN: she restores both in one batch
      const restored = await request.post('/api/tables/leads/records/batch/restore', {
        data: { ids: leads.map((lead) => lead.id) },
      })
      expect(restored.status()).toBe(200)

      // THEN: each restored lead reaches the CRM once and is logged once
      await expectFiredExactlyOnceFor({ webhook, executeQuery }, 'restore', [
        'Margaux Leroy',
        'Bastien Roux',
      ])
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-058: a CSV import fires the create webhook and automation once for every row it imports',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      page,
      request,
      webhook,
      executeQuery,
    }) => {
      // GIVEN: the lead desk with its grid page, and no import setting on the table
      await startServerWithSchema({
        ...leadDeskApp(webhook.getEndpointUrl()),
        pages: [leadsGridPage],
      })
      await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
      await expectRecordsApiControlToFire({ request, webhook, executeQuery }, 'create')

      // WHEN: she imports the leads met at a trade show from a CSV file
      await importLeadsCsv(
        page,
        [
          'name,email,stage',
          'Alice Morel,alice@morel-ceramique.example,draft',
          'Theo Blanc,theo@blanc-architectes.example,qualified',
        ].join('\n'),
        2
      )

      // THEN: each imported lead reaches the CRM once and is logged once
      await expectFiredExactlyOnceFor({ webhook, executeQuery }, 'create', [
        'Alice Morel',
        'Theo Blanc',
      ])
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-059: a CSV import into a table declaring import fireEvents false fires neither, while its other write roads still fire',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      page,
      request,
      webhook,
      executeQuery,
    }) => {
      // GIVEN: the lead desk whose operator declared imports into leads silent
      const desk = leadDeskApp(webhook.getEndpointUrl())
      await startServerWithSchema({
        ...desk,
        tables: desk.tables.map((table) =>
          table.name === 'leads' ? { ...table, import: { fireEvents: false } } : table
        ),
        pages: [leadsGridPage],
      })
      await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })

      // POSITIVE CONTROL: a records-API create still fires both, and owes its delivery in the outbox
      await expectRecordsApiControlToFire({ request, webhook, executeQuery }, 'create')
      expect(await outboxRowsForLead(executeQuery, 'control-create@lead-desk.example')).toBe(1)
      // POSITIVE CONTROL: so does a batch-API create — the switch names the import, not the batch route
      const batch = await request.post('/api/tables/leads/records/batch', {
        data: {
          records: [{ fields: { name: 'Rose Perrin', email: 'rose@perrin-conseil.example' } }],
        },
      })
      expect(batch.status()).toBe(201)
      await expectFiredExactlyOnceFor({ webhook, executeQuery }, 'create', ['Rose Perrin'])

      // WHEN: she imports last year's contacts from a CSV file
      await importLeadsCsv(
        page,
        [
          'name,email,stage',
          'Louis Mercier,louis@mercier-vins.example,won',
          'Jeanne Collet,jeanne@collet-librairie.example,won',
        ].join('\n'),
        2
      )

      // THEN: both rows are in the table
      const imported = await executeQuery(
        "SELECT name FROM leads WHERE email IN ('louis@mercier-vins.example', 'jeanne@collet-librairie.example') ORDER BY name"
      )
      expect((imported.rows as readonly { name: string }[]).map((row) => row.name)).toEqual([
        'Jeanne Collet',
        'Louis Mercier',
      ])
      // AND: no delivery was ever owed for them — the outbox is written with the rows
      expect(await outboxRowsForLead(executeQuery, 'louis@mercier-vins.example')).toBe(0)
      expect(await outboxRowsForLead(executeQuery, 'jeanne@collet-librairie.example')).toBe(0)
      // AND: a lead written after the import fires once, so anything the import
      // had started would have run by now — and nothing did
      await createLead(request, {
        name: 'Sentinel Lead',
        email: 'sentinel@lead-desk.example',
        stage: 'draft',
      })
      await expectFiredExactlyOnceFor({ webhook, executeQuery }, 'create', ['Sentinel Lead'])
      for (const name of ['Louis Mercier', 'Jeanne Collet']) {
        expect(await deliveriesNaming(webhook, 'create', name)).toBe(0)
        expect(await logLinesNaming(executeQuery, 'create', name)).toBe(0)
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE test walking every road on one lead desk: each road's leads carry their
  // own names, so "exactly once per name" holds however many roads ran before.
  // Generated from 17 @spec tests (APP-TABLES-WEBHOOKS-043 to -059); the import
  // opt-out (-059) needs a differently configured table, so it reboots last.
  // ============================================================================

  test(
    'APP-TABLES-WEBHOOKS-080: an update that changes only a record’s many-to-many links fires the table update webhook and its record-update automation once each, the delivery carrying the count computed from the links as it stands after',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, webhook, executeQuery }) => {
      // GIVEN: the lead desk with its campaigns, and a signed-in sales rep
      await startServerWithSchema(campaignDeskApp(webhook.getEndpointUrl()))
      await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
      await expectRecordsApiControlToFire({ request, webhook, executeQuery }, 'update')

      // WHEN: she links a lead to a campaign and changes nothing else
      // THEN: the update reaches the CRM once and is logged once
      await expectLinksOnlyUpdateToFire({ request, webhook, executeQuery })
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-REGRESSION-6: every road that writes a lead fires the CRM webhook and the logging automation once per row, and seeding fires neither',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      request,
      ai,
      page,
      webhook,
      executeQuery,
    }) => {
      const fx = { webhook, executeQuery }
      const desk = leadDeskApp(webhook.getEndpointUrl(), [
        {
          name: 'audit-mirror',
          url: 'http://127.0.0.1:9/lead-audit',
          events: ['create'],
          enabled: true,
          retry: { maxAttempts: 0 },
        },
        {
          name: 'crm-restore',
          url: webhook.getEndpointUrl(),
          events: ['restore'],
          enabled: true,
        },
      ])
      const app = {
        ...desk,
        tables: [
          ...desk.tables,
          {
            id: 3,
            name: 'signups',
            fields: [
              { id: 1, name: 'full_name', type: 'single-line-text' as const },
              { id: 2, name: 'email', type: 'email' as const },
            ],
          },
          {
            id: 4,
            name: 'demos',
            fields: [{ id: 1, name: 'lead_email', type: 'email' as const }],
          },
          {
            id: 5,
            name: 'opt_outs',
            fields: [{ id: 1, name: 'email', type: 'email' as const }],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact-us',
            title: 'Contact us',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field' as const, column: 'name' },
              { kind: 'table-field' as const, column: 'email' },
            ],
          },
        ],
        pages: [leadsGridPage],
        automations: [
          ...desk.automations,
          restoreLoggingAutomation,
          {
            name: 'file-signup-as-lead',
            trigger: { type: 'record' as const, table: 'signups', events: ['create' as const] },
            actions: [
              {
                name: 'fileLead',
                type: 'record' as const,
                operator: 'create' as const,
                props: {
                  table: 'leads',
                  data: {
                    name: '{{trigger.data.record.full_name}}',
                    email: '{{trigger.data.record.email}}',
                    stage: 'draft',
                  },
                },
              },
            ],
          },
          {
            name: 'qualify-on-demo',
            trigger: { type: 'record' as const, table: 'demos', events: ['create' as const] },
            actions: [
              {
                name: 'qualify',
                type: 'record' as const,
                operator: 'update' as const,
                props: {
                  table: 'leads',
                  filter: {
                    conditions: [
                      {
                        field: 'email',
                        operator: 'equals',
                        value: '{{trigger.data.record.lead_email}}',
                      },
                    ],
                  },
                  data: { stage: 'qualified' },
                },
              },
            ],
          },
          {
            name: 'forget-opted-out-lead',
            trigger: { type: 'record' as const, table: 'opt_outs', events: ['create' as const] },
            actions: [
              {
                name: 'forget',
                type: 'record' as const,
                operator: 'delete' as const,
                props: {
                  table: 'leads',
                  filter: {
                    conditions: [
                      {
                        field: 'email',
                        operator: 'equals',
                        value: '{{trigger.data.record.email}}',
                      },
                    ],
                  },
                },
              },
            ],
          },
        ],
      }

      await test.step('Setup: boot the lead desk and prove each records-API event fires both side effects', async () => {
        await startServerWithSchema(app)
        await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
        await expectRecordsApiControlToFire({ request, webhook, executeQuery }, 'create')
        await expectRecordsApiControlToFire({ request, webhook, executeQuery }, 'update')
        await expectRecordsApiControlToFire({ request, webhook, executeQuery }, 'delete')
      })

      // Runs first: « all draft leads » must name Marc alone, before the other
      // roads file their own draft leads.
      await test.step('APP-TABLES-WEBHOOKS-046: an AI chat delete fires delete side effects once', async () => {
        await createLead(request, {
          name: 'Marc Dubois',
          email: 'marc@dubois-bati.example',
          stage: 'draft',
        })
        await ai.reset()
        await ai.seedResponse('delete', 'Confirm deletion.')
        await ai.seedResponse('yes', 'Deleted successfully.')
        const proposal = await request.post('/api/ai/chat', {
          data: { message: 'Delete all draft leads', sessionId: 'webhooks-reg-046' },
        })
        const confirmationToken = (await proposal.json()).pendingConfirmation?.confirmationToken
        const confirmed = await request.post('/api/ai/chat', {
          data: { message: 'yes', sessionId: 'webhooks-reg-046', confirmationToken },
        })
        expect(confirmed.status()).toBe(200)
        await expectFiredExactlyOnceFor(fx, 'delete', ['Marc Dubois'])
      })

      await test.step('APP-TABLES-WEBHOOKS-043: a hosted form submission fires create side effects once', async () => {
        const submitted = await request.post('/api/forms/contact-us/submissions', {
          data: { name: 'Ines Moreau', email: 'ines@atelier-moreau.example' },
        })
        expect(submitted.status()).toBe(201)
        await expectFiredExactlyOnceFor(fx, 'create', ['Ines Moreau'])
      })

      await test.step('APP-TABLES-WEBHOOKS-044: an AI chat create fires create side effects once', async () => {
        await ai.reset()
        await ai.seedResponse(
          'create lead',
          JSON.stringify({
            actions: [
              {
                type: 'create',
                table: 'leads',
                data: {
                  name: 'Hugo Lambert',
                  email: 'hugo@lambert-freres.example',
                  stage: 'draft',
                },
              },
            ],
          })
        )
        const response = await request.post('/api/ai/chat', {
          data: {
            message: 'Create a new lead: Hugo Lambert, hugo@lambert-freres.example',
            sessionId: 'webhooks-reg-044',
          },
        })
        expect(response.status()).toBe(200)
        await expectFiredExactlyOnceFor(fx, 'create', ['Hugo Lambert'])
      })

      await test.step('APP-TABLES-WEBHOOKS-045: an AI chat update fires update side effects once', async () => {
        const id = await createLead(request, {
          name: 'Lea Rousseau',
          email: 'lea@rousseau-conseil.example',
          stage: 'draft',
        })
        await ai.reset()
        await ai.seedResponse(
          'update lead',
          JSON.stringify({
            actions: [
              { type: 'update', table: 'leads', recordId: id, data: { stage: 'qualified' } },
            ],
          })
        )
        const response = await request.post('/api/ai/chat', {
          data: { message: `Mark lead #${id} as qualified`, sessionId: 'webhooks-reg-045' },
        })
        expect(response.status()).toBe(200)
        await expectFiredExactlyOnceFor(fx, 'update', ['Lea Rousseau'])
      })

      await test.step('APP-TABLES-WEBHOOKS-047: an upsert fires create for the inserted row and update for the matched one', async () => {
        await createLead(request, {
          name: 'Nora Petit',
          email: 'nora@petit-studio.example',
          stage: 'draft',
        })
        const response = await request.post('/api/tables/leads/records/upsert', {
          data: {
            records: [
              { fields: { name: 'Nora Petit', email: 'nora@petit-studio.example', stage: 'won' } },
              {
                fields: {
                  name: 'Paul Girard',
                  email: 'paul@girard-et-fils.example',
                  stage: 'draft',
                },
              },
            ],
            fieldsToMergeOn: ['email'],
          },
        })
        expect(response.status()).toBe(200)
        await expectFiredExactlyOnceFor(fx, 'update', ['Nora Petit'])
        await expectFiredExactlyOnceFor(fx, 'create', ['Paul Girard'])
      })

      await test.step('APP-TABLES-WEBHOOKS-048: a batch create fires create side effects once per row', async () => {
        const response = await request.post('/api/tables/leads/records/batch', {
          data: {
            records: [
              { fields: { name: 'Sophie Martin', email: 'sophie@martin-ebeniste.example' } },
              { fields: { name: 'Karim Haddad', email: 'karim@haddad-logistique.example' } },
              { fields: { name: 'Elise Bernard', email: 'elise@bernard-avocats.example' } },
            ],
          },
        })
        expect(response.status()).toBe(201)
        await expectFiredExactlyOnceFor(fx, 'create', [
          'Sophie Martin',
          'Karim Haddad',
          'Elise Bernard',
        ])
      })

      await test.step('APP-TABLES-WEBHOOKS-049: a batch update fires update side effects once per row', async () => {
        const julien = await createLead(request, {
          name: 'Julien Faure',
          email: 'julien@faure-imprimerie.example',
          stage: 'draft',
        })
        const amina = await createLead(request, {
          name: 'Amina Diallo',
          email: 'amina@diallo-traiteur.example',
          stage: 'draft',
        })
        const response = await request.patch('/api/tables/leads/records/batch', {
          data: {
            records: [
              { id: julien, fields: { stage: 'qualified' } },
              { id: amina, fields: { stage: 'qualified' } },
            ],
          },
        })
        expect(response.status()).toBe(200)
        await expectFiredExactlyOnceFor(fx, 'update', ['Julien Faure', 'Amina Diallo'])
      })

      await test.step('APP-TABLES-WEBHOOKS-050: a batch delete fires delete side effects once per row', async () => {
        const ids = [
          await createLead(request, {
            name: 'Victor Lemaire',
            email: 'victor@lemaire-garage.example',
            stage: 'draft',
          }),
          await createLead(request, {
            name: 'Chloe Garnier',
            email: 'chloe@garnier-fleurs.example',
            stage: 'draft',
          }),
        ]
        const response = await request.post('/api/tables/leads/records/batch/delete', {
          data: { ids },
        })
        expect(response.status()).toBe(200)
        await expectFiredExactlyOnceFor(fx, 'delete', ['Victor Lemaire', 'Chloe Garnier'])
      })

      await test.step('APP-TABLES-WEBHOOKS-051: an automation step create fires create side effects once', async () => {
        const signup = await request.post('/api/tables/signups/records', {
          data: { fields: { full_name: 'Yanis Mercier', email: 'yanis@mercier-velo.example' } },
        })
        expect(signup.status()).toBe(201)
        await expectFiredExactlyOnceFor(fx, 'create', ['Yanis Mercier'])
      })

      await test.step('APP-TABLES-WEBHOOKS-052: an automation step update fires update side effects once', async () => {
        await createLead(request, {
          name: 'Camille Roy',
          email: 'camille@roy-architecture.example',
          stage: 'draft',
        })
        const demo = await request.post('/api/tables/demos/records', {
          data: { fields: { lead_email: 'camille@roy-architecture.example' } },
        })
        expect(demo.status()).toBe(201)
        await expectFiredExactlyOnceFor(fx, 'update', ['Camille Roy'])
      })

      await test.step('APP-TABLES-WEBHOOKS-053: an automation step delete fires delete side effects once', async () => {
        await createLead(request, {
          name: 'Theo Vasseur',
          email: 'theo@vasseur-menuiserie.example',
          stage: 'draft',
        })
        const optOut = await request.post('/api/tables/opt_outs/records', {
          data: { fields: { email: 'theo@vasseur-menuiserie.example' } },
        })
        expect(optOut.status()).toBe(201)
        await expectFiredExactlyOnceFor(fx, 'delete', ['Theo Vasseur'])
      })

      await test.step('APP-TABLES-WEBHOOKS-054: a receiver that is down never fails a form submission', async () => {
        const submitted = await request.post('/api/forms/contact-us/submissions', {
          data: { name: 'Lucie Fontaine', email: 'lucie@fontaine-design.example' },
        })
        expect(submitted.status()).toBe(201)
        await expectFiredExactlyOnceFor(fx, 'create', ['Lucie Fontaine'])
        await expect
          .poll(async () => {
            const failed = await executeQuery(
              "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'audit-mirror' AND status = 'failed'"
            )
            return (failed.rows as readonly { payload: unknown }[]).filter((row) =>
              String(
                typeof row.payload === 'string' ? row.payload : JSON.stringify(row.payload)
              ).includes('Lucie Fontaine')
            ).length
          })
          .toBe(1)
      })

      await test.step('APP-TABLES-WEBHOOKS-055: seeding fires neither webhooks nor record automations', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-seed-silent-reg-'))
        try {
          const configPath = join(dir, 'app.yaml')
          await writeFile(configPath, JSON.stringify(app, undefined, 2), 'utf-8')
          await mkdir(join(dir, 'seed'), { recursive: true })
          await writeFile(
            join(dir, 'seed', 'leads.yaml'),
            [
              'records:',
              '  - key: demo-anna',
              '    fields:',
              '      name: Anna Seeded',
              '      email: anna@demo-seed.example',
              '      stage: draft',
              '',
            ].join('\n'),
            'utf-8'
          )
          const dataDir = join(dir, '.sovrium')
          await mkdir(dataDir, { recursive: true })
          const dbPath = join(dataDir, 'database.db')
          const { exitCode } = await captureCliCommand('seed', [configPath], {
            env: {
              DATABASE_URL: `file:${dbPath}`,
              SOVRIUM_DATA_DIR: dataDir,
              AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
            },
          })
          expect(exitCode).toBe(0)
          expect(await deliveriesNaming(webhook, 'create', 'Anna Seeded')).toBe(0)
          const logged = await new SqliteTestManager(dbPath).executeQuery(
            'SELECT lead FROM lead_log'
          )
          expect(logged.rows).toEqual([])
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('APP-TABLES-WEBHOOKS-056: a single restore fires restore side effects once', async () => {
        // Its own name: the AI chat step above already filed a « Hugo Lambert ».
        const henri = {
          name: 'Henri Lambert',
          id: await createLead(request, {
            name: 'Henri Lambert',
            email: 'henri@lambert-menuiserie.example',
            stage: 'qualified',
          }),
        }
        await deleteLeadThroughRecordsApi({ request, webhook, executeQuery }, henri)
        const restored = await request.post(`/api/tables/leads/records/${henri.id}/restore`)
        expect(restored.status()).toBe(200)
        await expectFiredExactlyOnceFor(fx, 'restore', ['Henri Lambert'])
        expect(await deliveriesNaming(webhook, 'create', 'Henri Lambert')).toBe(1)
      })

      await test.step('APP-TABLES-WEBHOOKS-057: a batch restore fires restore side effects once per row', async () => {
        const leads = [
          {
            name: 'Margaux Leroy',
            id: await createLead(request, {
              name: 'Margaux Leroy',
              email: 'margaux@leroy-patisserie.example',
              stage: 'qualified',
            }),
          },
          {
            name: 'Bastien Roux',
            id: await createLead(request, {
              name: 'Bastien Roux',
              email: 'bastien@roux-transport.example',
              stage: 'won',
            }),
          },
        ]
        for (const lead of leads) {
          await deleteLeadThroughRecordsApi({ request, webhook, executeQuery }, lead)
        }
        const restored = await request.post('/api/tables/leads/records/batch/restore', {
          data: { ids: leads.map((lead) => lead.id) },
        })
        expect(restored.status()).toBe(200)
        await expectFiredExactlyOnceFor(fx, 'restore', ['Margaux Leroy', 'Bastien Roux'])
      })

      await test.step('APP-TABLES-WEBHOOKS-058: a CSV import fires create side effects once per imported row', async () => {
        await importLeadsCsv(
          page,
          [
            'name,email,stage',
            'Alice Morel,alice@morel-ceramique.example,draft',
            'Theo Blanc,theo@blanc-architectes.example,qualified',
          ].join('\n'),
          2
        )
        await expectFiredExactlyOnceFor(fx, 'create', ['Alice Morel', 'Theo Blanc'])
      })

      // ── Story 2: the operator declared imports into leads silent
      await test.step('APP-TABLES-WEBHOOKS-059: under import fireEvents false a CSV import fires neither, other roads still fire', async () => {
        await startServerWithSchema(
          {
            ...app,
            tables: app.tables.map((table) =>
              table.name === 'leads' ? { ...table, import: { fireEvents: false } } : table
            ),
          },
          { freshDatabase: true }
        )
        await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
        const batch = await request.post('/api/tables/leads/records/batch', {
          data: {
            records: [{ fields: { name: 'Rose Perrin', email: 'rose@perrin-conseil.example' } }],
          },
        })
        expect(batch.status()).toBe(201)
        await expectFiredExactlyOnceFor(fx, 'create', ['Rose Perrin'])
        await importLeadsCsv(
          page,
          [
            'name,email,stage',
            'Louis Mercier,louis@mercier-vins.example,won',
            'Jeanne Collet,jeanne@collet-librairie.example,won',
          ].join('\n'),
          2
        )
        expect(await outboxRowsForLead(executeQuery, 'louis@mercier-vins.example')).toBe(0)
        expect(await outboxRowsForLead(executeQuery, 'jeanne@collet-librairie.example')).toBe(0)
        await createLead(request, {
          name: 'Sentinel Lead',
          email: 'sentinel@lead-desk.example',
          stage: 'draft',
        })
        await expectFiredExactlyOnceFor(fx, 'create', ['Sentinel Lead'])
        for (const name of ['Louis Mercier', 'Jeanne Collet']) {
          expect(await deliveriesNaming(webhook, 'create', name)).toBe(0)
          expect(await logLinesNaming(executeQuery, 'create', name)).toBe(0)
        }
      })

      // Reboot: the desk whose leads are linked to campaigns (another config)
      await test.step('APP-TABLES-WEBHOOKS-080: a links-only update fires update side effects once', async () => {
        await startServerWithSchema(campaignDeskApp(webhook.getEndpointUrl()), {
          freshDatabase: true,
        })
        await createAuthenticatedUser({ email: 'clara@lead-desk.example', password: 'Pass123!' })
        await expectLinksOnlyUpdateToFire({ request, webhook, executeQuery })
      })
    }
  )
})
