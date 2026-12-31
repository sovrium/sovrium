/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { waitForIslandReady } from '@/specs/fixtures/island'
import {
  INES,
  INTAKE,
  TOMAS,
  apiAs,
  createRecord,
  intakeFields,
  listRecords,
  removeIntakesOf,
  signIn,
  startReceiver,
  useSeededTemplate,
} from './brightwell'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the client-intake template: integrations and the API (area INT)
 *
 * Source: docs/user-stories/template-apps/client-intake/stories.md (US-TEMPLATE-CLIENT-INTAKE-011)
 * Rows: docs/user-stories/template-apps/client-intake/stories.md, INT-01 to INT-07
 *
 * Every criterion asserts what the template does, and the regression replays them all. INT-01 and
 * INT-02 (the ready-made connector catalogue) are out of scope by product design. The app boots
 * with CLINIC_WEBHOOK_URL pointing at a local receiver.
 */

const hook: { receiver: Awaited<ReturnType<typeof startReceiver>> | undefined } = {
  receiver: undefined,
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-CLIENT-INTAKE-087 — INT-04 */
async function expectRecordsApi(url: string): Promise<void> {
  const tomas = await apiAs(url, TOMAS)
  try {
    const intakes = await listRecords(tomas, url, 'patient_intake_responses')
    expect(intakes).toHaveLength(6)
    const ana = intakes.find((i) => i.fields['full_name'] === 'Ana Costa')
    expect(ana?.fields['reason']).toBe('Sports injury')
  } finally {
    await tomas.dispose()
  }
  const anonymous = await fetch(`${url}/api/tables/patient_intake_responses/records`)
  expect(anonymous.status).not.toBe(200)
}

/** APP-TEMPLATE-CLIENT-INTAKE-111 — INT-04 */
async function expectMemberMakesHisOwnKey(browser: Browser, url: string): Promise<void> {
  // Tomas, a practitioner, makes his own API key on the Account page, named Practice reports
  const context = await browser.newContext()
  const made: { key: string } = { key: '' }
  try {
    const page = await context.newPage()
    await signIn(page, url, TOMAS)
    await page.goto(`${url}/account`)
    await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible()
    const keys = page.getByRole('region', { name: 'API keys' })
    await waitForIslandReady(page, '[aria-label="API keys"] [data-island="auth-form"]')
    await keys.getByLabel('Name', { exact: true }).fill('Practice reports')
    await keys.getByRole('button', { name: 'Make an API key' }).click()
    // The key is shown to him once, on the screen
    const secret = page.getByTestId('api-key-secret')
    await expect(secret).toBeVisible()
    made.key = (await secret.innerText()).trim()
    expect(made.key.length).toBeGreaterThan(20)
    await page.getByRole('checkbox', { name: 'I have copied this key' }).check()
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await page.goto(`${url}/account`)
    await expect(page.getByTestId('api-key-secret')).toHaveCount(0)
  } finally {
    await context.close()
  }
  // That key, in x-api-key, reads the six intakes with his role
  const read = await fetch(`${url}/api/tables/patient_intake_responses/records?limit=100`, {
    headers: { 'x-api-key': made.key },
  })
  expect(read.status).toBe(200)
  const { records } = (await read.json()) as { records: readonly unknown[] }
  expect(records).toHaveLength(6)
}

/** APP-TEMPLATE-CLIENT-INTAKE-088 — INT-07 */
async function expectToolbarBlocks(page: Page, url: string): Promise<void> {
  // Each toolbar is a library block, rendered as a group named after its table
  for (const [path, name] of [
    ['/patient_intake_responses', 'Intake controls'],
    ['/review', 'Intake controls'],
    ['/appointments', 'Appointment controls'],
    ['/appointments/calendar', 'Appointment controls'],
  ] as const) {
    await page.goto(`${url}${path}`)
    const group = page.getByRole('group', { name })
    await expect(group, path).toBeVisible()
    await expect(group.getByRole('button', { name: 'Export CSV' }), path).toBeVisible()
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-089 — INT-03 */
async function expectIntakePosted(page: Page, url: string): Promise<void> {
  const email = 'ibrahim.sow@mailbox.example'
  try {
    await createRecord(
      page.request,
      url,
      'patient_intake_responses',
      intakeFields(email, { full_name: 'Ibrahim Sow' })
    )
    await expect
      .poll(
        () => (hook.receiver?.received ?? []).some((r) => JSON.stringify(r.body).includes(email)),
        { timeout: 30_000 }
      )
      .toBe(true)
  } finally {
    await removeIntakesOf(page.request, url, email)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-090 — INT-05 */
async function expectMcpTools(page: Page, url: string): Promise<void> {
  // An AI client connected to the app finds a tool over the intakes
  const response = await page.request.get(`${url}/api/admin/mcp/tools?category=table`)
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { tools: readonly { name: string }[] }
  expect(body.tools.some((t) => t.name.includes('patient_intake_responses'))).toBe(true)
}

/** APP-TEMPLATE-CLIENT-INTAKE-091 — INT-06 */
async function expectGoogleAnalyticsAfterConsent(browser: Browser, url: string): Promise<void> {
  const visitor = await browser.newContext()
  try {
    const page = await visitor.newPage()
    const asked: string[] = []
    await page.route('https://www.googletagmanager.com/**', async (route) => {
      asked.push(route.request().url())
      await route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
    })
    // The quick intake carries Google Analytics behind its consent purpose
    await page.goto(`${url}/forms/quick-intake`)
    const accept = page.getByRole('button', { name: 'Accept all', exact: true })
    await expect(accept).toBeVisible()
    // Nothing is asked of Google before the visitor accepts
    expect(asked).toEqual([])
    await accept.click()
    await expect.poll(() => asked.length).toBeGreaterThanOrEqual(1)
    expect(asked.some((address) => address.includes('gtag/js?id=G-XXXXXXXXXX'))).toBe(true)
  } finally {
    await visitor.close()
  }
  // The full intake, which keeps drafts, carries no tracker and asks no consent
  const patient = await browser.newContext()
  try {
    const page = await patient.newPage()
    await page.goto(`${url}${INTAKE}`)
    await expect(page.getByRole('button', { name: 'Accept all', exact: true })).toHaveCount(0)
  } finally {
    await patient.close()
  }
}

test.describe('US-TEMPLATE-CLIENT-INTAKE-011: Integrations and the API', () => {
  test.beforeAll(async () => {
    hook.receiver = await startReceiver()
  })

  test.afterAll(async () => {
    await hook.receiver?.close()
  })

  const app = useSeededTemplate(() => ({
    CLINIC_WEBHOOK_URL: `${hook.receiver?.url ?? ''}/intakes`,
  }))

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), INES)
  })

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-087: INT-04 · the records API lists the intakes with their answers to a signed-in member, and nothing to a caller with no session',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Tomas signed in to the API, and a caller with no session
      // WHEN: both list the intakes
      // THEN: Tomas reads six with their answers, the other nothing
      await expectRecordsApi(app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-088: INT-07 · the toolbars above the intakes and the visits are library blocks, each a group of controls named after its table',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template, Ines signed in
      // WHEN: she opens the intake and the appointment pages
      // THEN: Intake controls and Appointment controls, each with Export CSV
      await expectToolbarBlocks(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-089: INT-03 · the template posts each new intake to the address in CLINIC_WEBHOOK_URL',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where an automation posts new intakes to CLINIC_WEBHOOK_URL
      // WHEN: Ibrahim Sow sends an intake
      // THEN: the receiver gets it
      await expectIntakePosted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-090: INT-05 · the template opens its data to an AI client, a tool listing the intakes among the MCP tools',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which turns on its MCP server
      // WHEN: Ines lists the MCP tools over the tables
      // THEN: one over the intakes
      await expectMcpTools(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-091: INT-06 · the template tracks its quick intake with Google Analytics once the visitor accepts its consent purpose, and loads nothing from Google before',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the quick intake declares a Google Analytics tracker behind a declared consent purpose
      // WHEN: a visitor opens the quick intake, then presses Accept all
      // THEN: nothing fetched from Google before, gtag.js for G-XXXXXXXXXX after; the full intake asks no consent
      await expectGoogleAnalyticsAfterConsent(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-111: INT-04 · a practitioner makes his own API key, Practice reports, with Make an API key on the Account page, sees it once, and that key in x-api-key reads the six intakes',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where auth turns on API keys and an Account page in the shell draws the createApiKey form for every signed-in role
      // WHEN: Tomas opens /account, names a key Practice reports, presses Make an API key and reads it, then a script reads the intakes with it
      // THEN: the key shown once and gone on reload; six intakes to the key
      await expectMemberMakesHisOwnKey(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-INT-REGRESSION: the intakes reach other systems as the template wires them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      await test.step('APP-TEMPLATE-CLIENT-INTAKE-087: the records API', async () => {
        await expectRecordsApi(app.url())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-088: the toolbar blocks', async () => {
        await expectToolbarBlocks(page, app.url())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-089: the intake posted', async () => {
        await expectIntakePosted(page, app.url())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-111: a member makes his own API key', async () => {
        await expectMemberMakesHisOwnKey(browser, app.url())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-091: Google Analytics after consent', async () => {
        await expectGoogleAnalyticsAfterConsent(browser, app.url())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-090: the MCP tools', async () => {
        await expectMcpTools(page, app.url())
      })
    }
  )
})
