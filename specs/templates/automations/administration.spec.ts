/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateKeyPairSync } from 'node:crypto'
import { expect, test } from '@/specs/fixtures/hermetic'
import { selfSignedCertificatePem } from '@/specs/fixtures/sso-saml-idp'
import {
  ARI,
  LOU,
  apiAs,
  listRecords,
  listWorkflows,
  recordBy,
  removeOrders,
  scaffoldFile,
  scaffoldNotes,
  sendSale,
  signIn,
  useSeededTemplate,
} from './birch'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the automations template: administration (area ADM)
 *
 * Source: docs/user-stories/template-apps/automations/stories.md (US-TEMPLATE-AUTOMATIONS-010)
 * Rows: docs/user-stories/template-apps/automations/stories.md, ADM-01 to ADM-12
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 *
 * The app boots with a SCIM token, the internal scheduler token and the company identity
 * provider's certificate, so the provisioning, retention and single sign-on criteria can call in.
 */

const SCIM_TOKEN = 'birch-scim-token-0123456789abcdef'
const SCHEDULER_TOKEN = 'birch-scheduler-token-0123456789'

/**
 * The company identity provider's signing certificate, as the operator puts it in
 * SSO_SAML_CERT: a single sign-on provider whose environment is unset is off, so
 * the company account button is drawn only once it is set.
 */
const COMPANY_IDP_KEYS = generateKeyPairSync('rsa', { modulusLength: 2048 })
const SSO_SAML_CERT = selfSignedCertificatePem(
  COMPANY_IDP_KEYS.privateKey,
  COMPANY_IDP_KEYS.publicKey,
  'idp.birchandco.example'
)

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-AUTOMATIONS-067 — ADM-03 */
async function expectActivityNamesWhoChanged(page: Page, url: string): Promise<void> {
  // Ari, a member, notes an order
  const ari = await apiAs(url, ARI)
  const order = await recordBy(ari, url, 'orders', ['order_ref', 'BC-1043'])
  try {
    expect(
      (
        await ari.patch(`/api/tables/orders/records/${order.id}`, {
          data: { fields: { notes: 'Two notebooks out of stock, call the buyer.' } },
        })
      ).status()
    ).toBe(200)
  } finally {
    await ari.patch(`/api/tables/orders/records/${order.id}`, {
      data: { fields: { notes: order.fields['notes'] ?? null } },
    })
    await ari.dispose()
  }

  // The activity log tells the admin it was Ari, on that order
  await expect
    .poll(async () => {
      const response = await page.request.get(
        `${url}/api/activity?tableName=orders&action=update&pageSize=100`
      )
      const body = (await response.json()) as {
        activities: readonly { recordId: string | number; user?: { name?: string } | null }[]
      }
      return body.activities.some(
        (a) => String(a.recordId) === String(order.id) && a.user?.name === 'Ari Cohen'
      )
    })
    .toBe(true)
}

/** APP-TEMPLATE-AUTOMATIONS-068 — ADM-04 */
async function expectConsoleListsThePeople(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/_admin/users`)
  await expect(page.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible()
  await expect(page.getByText(LOU).first()).toBeVisible()
  await expect(page.getByText(ARI).first()).toBeVisible()

  const users = (await (await page.request.get(`${url}/api/admin/users`)).json()) as {
    users: readonly { email: string; role: string }[]
  }
  expect(users.users.map((u) => [u.email, u.role])).toEqual(
    expect.arrayContaining([
      [ARI, 'member'],
      [LOU, 'admin'],
    ])
  )

  // A member is kept out of it
  const ari = await apiAs(url, ARI)
  try {
    expect((await ari.get('/api/admin/users')).status()).toBe(404)
  } finally {
    await ari.dispose()
  }
}

/** APP-TEMPLATE-AUTOMATIONS-069 — ADM-09 */
async function expectUsageFigures(page: Page, url: string): Promise<void> {
  const overview = async (): Promise<{
    totals: { automations: number; runs_24h: number }
  }> =>
    (await (await page.request.get(`${url}/api/admin/automations/overview`)).json()) as {
      totals: { automations: number; runs_24h: number }
    }
  const before = await overview()
  // Every workflow the app lists is counted, however many the template ships
  const workflows = await listWorkflows(page.request, url)
  expect(workflows.map((w) => w.name)).toContain('capture-order')
  expect(before.totals.automations).toBe(workflows.length)

  // A sale is counted among the runs of the last day
  await sendSale(url, {
    ref: 'BC-7401',
    email: 'tess.olsen@example.com',
    total: 16,
    items: 1,
    channel: 'Web shop',
  })
  try {
    await expect
      .poll(async () => (await overview()).totals.runs_24h)
      .toBeGreaterThan(before.totals.runs_24h)

    // The records each table holds are counted too
    const tables = (await (await page.request.get(`${url}/api/admin/tables/overview`)).json()) as {
      by_table: readonly { name: string; rowCount: number }[]
    }
    expect(tables.by_table.find((t) => t.name === 'digests')?.rowCount).toBe(5)
    expect(tables.by_table.find((t) => t.name === 'failures')?.rowCount).toBe(2)
  } finally {
    await removeOrders(page.request, url, 'BC-7401')
  }

  // A member is kept out of the figures
  const ari = await apiAs(url, ARI)
  try {
    expect((await ari.get('/api/admin/automations/overview')).status()).toBe(404)
  } finally {
    await ari.dispose()
  }
}

/** APP-TEMPLATE-AUTOMATIONS-070 — ADM-01 */
async function expectCompanySignIn(page: Page, url: string): Promise<void> {
  // The app publishes the metadata of its `company` provider, and the sign-in page offers it
  const metadata = await page.request.get(
    `${url}/api/auth/sso/saml2/sp/metadata?providerId=company`
  )
  expect(metadata.status()).toBe(200)
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await expect(page.getByRole('button', { name: /company account/i })).toBeVisible()
}

/** APP-TEMPLATE-AUTOMATIONS-071 — ADM-02 */
async function expectScimListsThePeople(url: string): Promise<void> {
  const response = await fetch(`${url}/api/scim/v2/Users`, {
    headers: { authorization: `Bearer ${SCIM_TOKEN}` },
  })
  expect(response.status).toBe(200)
  expect(await response.text()).toContain(ARI)
}

/** APP-TEMPLATE-AUTOMATIONS-072 — ADM-06 */
async function expectReachableAddressesExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS')
  expect(notes).toContain('WAREHOUSE_WEBHOOK_URL')
}

/** APP-TEMPLATE-AUTOMATIONS-073 — ADM-07 */
async function expectOldFailureSwept(page: Page, url: string): Promise<void> {
  // A failure from more than a year ago, and one from today: the seed holds
  // neither, so the seeded counts other criteria read stay as they are
  const written: (string | number)[] = []
  for (const [error, failedAt] of [
    ['HTTP 502 from the warehouse: Bad Gateway (last year)', '2024-10-02T09:15:00Z'],
    ['HTTP 502 from the warehouse: Bad Gateway (today)', new Date().toISOString()],
  ] as const) {
    const created = await page.request.post(`${url}/api/tables/failures/records`, {
      data: {
        fields: {
          workflow: 'notify-warehouse',
          error,
          attempts: 3,
          failed_at: failedAt,
          status: 'Resolved',
        },
      },
    })
    expect(created.status()).toBe(201)
    written.push(((await created.json()) as { id: string | number }).id)
  }
  const errors = async (): Promise<readonly string[]> =>
    (await listRecords(page.request, url, 'failures', '&view=all_failures')).map((r) =>
      String(r.fields['error'])
    )
  try {
    // The daily sweep removes the failure a year after it happened, and only that one
    const swept = await page.request.post(`${url}/api/internal/tables/retention-due`, {
      headers: { 'X-Internal-Scheduler-Token': SCHEDULER_TOKEN },
    })
    expect(swept.status()).toBeLessThan(300)
    await expect.poll(errors).not.toContain('HTTP 502 from the warehouse: Bad Gateway (last year)')
    expect(await errors()).toContain('HTTP 502 from the warehouse: Bad Gateway (today)')
  } finally {
    for (const id of written) await page.request.delete(`${url}/api/tables/failures/records/${id}`)
  }
}

/** APP-TEMPLATE-AUTOMATIONS-074 — ADM-08 */
async function expectLogStreamExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('OTEL_EXPORTER_OTLP_ENDPOINT')
  expect(notes).toContain('/api/admin/automations/runs')
}

/** APP-TEMPLATE-AUTOMATIONS-075 — ADM-10 */
async function expectWarehouseKeyIsAVariable(): Promise<void> {
  const env = await scaffoldFile('.env.example')
  expect(env).toContain('WAREHOUSE_API_KEY=')
}

/** APP-TEMPLATE-AUTOMATIONS-076 — ADM-12 */
async function expectModelChoiceExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('AI_PROVIDER')
  expect(notes).toMatch(/outbound address/i)
}

/** APP-TEMPLATE-AUTOMATIONS-089 — ADM-05 */
async function expectCompanyDomainClaimed(url: string): Promise<void> {
  const signUp = (email: string, name: string) =>
    fetch(`${url}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, name, password: 'Colleague-Pass-2026' }),
    })
  // A colleague with a company address signs up although sign-up is closed, and is sent an email
  const colleague = await signUp('noor.haddad@birchandco.example', 'Noor Haddad')
  expect(colleague.status).toBe(200)
  expect(((await colleague.json()) as { token?: string | null }).token ?? null).toBeNull()
  // Anyone else is still refused
  expect((await signUp('sam.reed@elsewhere.example', 'Sam Reed')).status).toBe(400)
}

test.describe('US-TEMPLATE-AUTOMATIONS-010: Administration', () => {
  const app = useSeededTemplate({
    SCIM_TOKEN,
    INTERNAL_SCHEDULER_TOKEN: SCHEDULER_TOKEN,
    SSO_SAML_CERT,
  })

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), LOU)
  })

  test(
    'APP-TEMPLATE-AUTOMATIONS-067: ADM-03 · the activity log tells the admin who changed which order',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ari, a member, and the order BC-1043
      // WHEN: he writes a note on it and Lou reads the activity log
      // THEN: an update of that order is listed in Ari's name
      await expectActivityNamesWhoChanged(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-068: ADM-04 · the admin finds both people and their roles in the console, which a member cannot open',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Lou, the admin, and Ari, a member
      // WHEN: Lou opens the console users, and Ari asks for them
      // THEN: both accounts are listed with their roles, and Ari gets a 404
      await expectConsoleListsThePeople(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-069: ADM-09 · the admin reads how many workflows ran in the last day and how many records each table holds, figures a member cannot read',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the four workflows and the seeded tables
      // WHEN: a sale is sent and Lou reads the usage figures
      // THEN: the runs of the last day count it, the tables are counted, and Ari gets a 404
      await expectUsageFigures(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-070: ADM-01 · the template declares single sign-on, so the sign-in page offers to sign in with a company account',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where auth.sso declares a SAML provider read from the environment
      // WHEN: the metadata and the sign-in page are requested
      // THEN: the metadata answers and the page offers a company account button
      await expectCompanySignIn(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-071: ADM-02 · the template turns on provisioning, so an identity provider lists the people with a SCIM token',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where auth.scim reads its token from SCIM_TOKEN
      // WHEN: an identity provider lists the users with that token
      // THEN: the people of the app are listed
      await expectScimListsThePeople(app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-AUTOMATIONS-072: ADM-06 · the template tells, in the scaffold notes, which outside addresses its workflows reach and how to allow a private one',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the outbound note
      // WHEN: its notes are read
      // THEN: it names WAREHOUSE_WEBHOOK_URL and SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS
      await expectReachableAddressesExplained()
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-073: ADM-07 · the template removes a failure a year after it happened, and keeps one from today',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where failures declare a retention of a year on failed_at
      // WHEN: a failure from 2024 and one from today are written, and the daily sweep runs
      // THEN: the 2024 failure is gone and today's stays
      await expectOldFailureSwept(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-AUTOMATIONS-074: ADM-08 · the template tells, in the scaffold notes, how to stream the logs with OTEL_EXPORTER_OTLP_ENDPOINT and read the runs from the API',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the observability note
      // WHEN: its notes are read
      // THEN: it names OTEL_EXPORTER_OTLP_ENDPOINT and the runs API
      await expectLogStreamExplained()
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-075: ADM-10 · the template keeps the warehouse credential in a variable of its own, WAREHOUSE_API_KEY, listed in the scaffold',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, where the warehouse connection reads its key from the environment
      // WHEN: its .env.example is read
      // THEN: WAREHOUSE_API_KEY is listed
      await expectWarehouseKeyIsAVariable()
    }
  )

  test.fixme(
    'APP-TEMPLATE-AUTOMATIONS-076: ADM-12 · the template tells, in the scaffold notes, how to choose the AI model with AI_PROVIDER and that the outbound address is the host one',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the AI and network note
      // WHEN: its notes are read
      // THEN: it names AI_PROVIDER and the outbound address
      await expectModelChoiceExplained()
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-ADM-REGRESSION: the console and the figures an admin keeps an eye on',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-AUTOMATIONS-073: removes a failure a year after it happened, and keeps one from today', async () => {
        await expectOldFailureSwept(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-075: keeps the warehouse credential in a variable of its own, WAREHOUSE_API_KEY, listed in the scaffold', async () => {
        await expectWarehouseKeyIsAVariable()
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-089: claims the company domain birchandco.example: a colleague who signs up with it is let in as a member once she chooses her password from the email, anyone else stays refused', async () => {
        await expectCompanyDomainClaimed(url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-071: turns on provisioning, so an identity provider lists the people with a SCIM token', async () => {
        await expectScimListsThePeople(url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-067: who changed which order', async () => {
        await expectActivityNamesWhoChanged(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-068: the people in the console', async () => {
        await expectConsoleListsThePeople(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-069: the usage figures', async () => {
        await expectUsageFigures(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-070: declares single sign-on, so the sign-in page offers to sign in with a company account', async () => {
        await expectCompanySignIn(page, url)
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-AUTOMATIONS-072, 074, 076
    }
  )
})

test.describe('US-TEMPLATE-AUTOMATIONS-010: Administration, the company domain', () => {
  // A sign-up adds an account, so this criterion boots a copy of its own
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-AUTOMATIONS-089: ADM-05 · the template claims the company domain birchandco.example: a colleague who signs up with it is let in as a member once she chooses her password from the email, anyone else stays refused',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where auth.domains claims birchandco.example with the member role
      // WHEN: a colleague of that domain signs up, and someone of another domain tries
      // THEN: the colleague is answered 200 with no session, the other 400
      await expectCompanyDomainClaimed(app.url())
    }
  )
})
