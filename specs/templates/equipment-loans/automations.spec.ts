/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  ANA,
  BACK_BY,
  CONFIG_PATH,
  JO,
  MARCO,
  apiAs,
  listRecords,
  loanOf,
  REQUESTED,
  recordBy,
  scaffoldFile,
  scaffoldNotes,
  serverEnv,
  signIn,
  useSeededTemplate,
} from './fieldnote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the equipment-loans template: automations (area AUT)
 *
 * Source: docs/user-stories/template-apps/equipment-loans/stories.md (US-TEMPLATE-EQUIPMENT-LOANS-006)
 * Rows: docs/user-stories/template-apps/equipment-loans/stories.md, AUT-01 to AUT-08
 *
 * Every criterion here asserts what the template does and is folded into the
 * regression.
 *
 * The app boots with SOVRIUM_SELF_SEED=reset, so the nightly reset is scheduled
 * (it never fires during a run: it is set for 04:07), and with mail pointed at
 * the shared mail catcher, and with CAGE_SCANNER_TOKEN, the token the cage
 * scanner sends to its webhook.
 */

const CAGE_SCANNER_TOKEN = 'fieldnote-cage-scanner-token-0123456789'

/** A stand-in for the payment provider's key: the console must never show it. */
const STRIPE_KEY_SENTINEL = 'fieldnote-stripe-key-sentinel-0123456789'

const mailpit = new MailpitHelper()

/** Move the request of `itemName` to `status`, run `check`, then put the request back. */
async function withLoanMoved(
  page: Page,
  url: string,
  { itemName, status }: { readonly itemName: string; readonly status: string },
  check: (loanId: string | number) => Promise<void>
): Promise<void> {
  const loan = await loanOf(page.request, url, itemName, 'Requested')
  try {
    const moved = await page.request.patch(`${url}/api/tables/loans/records/${loan.id}`, {
      data: { fields: { status } },
    })
    expect(moved.status()).toBe(200)
    await check(loan.id)
  } finally {
    await page.request.patch(`${url}/api/tables/loans/records/${loan.id}`, {
      data: {
        fields: { status: loan.fields['status'], out_on: null, returned_on: null },
      },
    })
  }
}

const loanField = async (
  page: Page,
  url: string,
  id: string | number,
  field: string
): Promise<unknown> => {
  const response = await page.request.get(`${url}/api/tables/loans/records/${id}`)
  const body = (await response.json()) as {
    fields?: Record<string, unknown>
    record?: { fields: Record<string, unknown> }
  }
  return (body.record?.fields ?? body.fields ?? {})[field] ?? null
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EQUIPMENT-LOANS-032 — AUT-01 */
async function expectApprovalStampsOut(page: Page, url: string): Promise<void> {
  await withLoanMoved(page, url, { itemName: REQUESTED, status: 'Out' }, async (id) => {
    await expect.poll(() => loanField(page, url, id, 'out_on'), { timeout: 15_000 }).not.toBeNull()
  })
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-033 — AUT-02 */
async function expectNightlyResetScheduled(page: Page, url: string): Promise<void> {
  const body = (await (await page.request.get(`${url}/api/admin/automations`)).json()) as {
    items: readonly { name: string; trigger: string; state: string }[]
  }
  const reset = body.items.find((item) => item.name === 'nightly-reset')
  expect(reset?.trigger).toBe('cron')
  expect(reset?.state).toBe('active')
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-034 — AUT-04 */
async function expectReturnStampsBack(page: Page, url: string): Promise<void> {
  // Only the move to Returned stamps the loan; the move to Out leaves Returned on empty
  await withLoanMoved(page, url, { itemName: REQUESTED, status: 'Out' }, async (id) => {
    await expect.poll(() => loanField(page, url, id, 'out_on'), { timeout: 15_000 }).not.toBeNull()
    expect(await loanField(page, url, id, 'returned_on')).toBeNull()
    await page.request.patch(`${url}/api/tables/loans/records/${id}`, {
      data: { fields: { status: 'Returned' } },
    })
    await expect
      .poll(() => loanField(page, url, id, 'returned_on'), { timeout: 15_000 })
      .not.toBeNull()
  })
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-035 — AUT-06 */
async function expectRunHistory(page: Page, url: string): Promise<void> {
  await withLoanMoved(page, url, { itemName: REQUESTED, status: 'Out' }, async () => {
    await expect
      .poll(
        async () => {
          const runs = (await (
            await page.request.get(`${url}/api/admin/automations/runs`)
          ).json()) as {
            items: readonly { automationName: string; status: string }[]
          }
          return runs.items.some(
            (run) => run.automationName === 'stamp-check-out' && run.status === 'completed'
          )
        },
        { timeout: 30_000 }
      )
      .toBe(true)
    await page.goto(`${url}/_admin/runs`)
    await expect(page.locator('main table').first()).toContainText(
      'Loan approved — stamp when it went out'
    )
  })
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-036 — AUT-03 */
async function expectScannerWebhookReturns(page: Page, url: string): Promise<void> {
  const loan = await loanOf(page.request, url, 'Cinema camera kit')
  const scan = (headers: Record<string, string>): Promise<Response> =>
    fetch(`${url}/api/automations/kit-scanned/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ asset_tag: 'FN-CAM-021' }),
    })
  try {
    // A scan without the cage scanner's token is refused, and the loan stays out
    expect((await scan({})).status).toBe(401)
    expect((await scan({ authorization: 'Bearer not-the-scanner' })).status).toBe(401)
    expect(await loanField(page, url, loan.id, 'status')).toBe('Out')
    // With its token, a scan that names no loan to close is answered 422, saying why, and
    // changes nothing
    const token = { authorization: `Bearer ${CAGE_SCANNER_TOKEN}` }
    const returnedBefore = (await listRecords(page.request, url, 'loans')).filter(
      (r) => r.fields['status'] === 'Returned'
    ).length
    for (const [body, contentType, error] of [
      [JSON.stringify({ asset_tag: 'FN-XYZ-999' }), 'application/json', 'unknown_asset_tag'],
      [JSON.stringify({ asset_tag: 'FN-AUD-002' }), 'application/json', 'not_out'],
      ['FN-CAM-021', 'text/plain', 'missing_asset_tag'],
      [
        JSON.stringify({ asset_tag: { tag: 'FN-CAM-021' } }),
        'application/json',
        'invalid_asset_tag',
      ],
      [JSON.stringify({ asset_tag: 'the cinema camera' }), 'application/json', 'invalid_asset_tag'],
    ] as const) {
      const refused = await fetch(`${url}/api/automations/kit-scanned/webhook`, {
        method: 'POST',
        headers: { 'content-type': contentType, ...token },
        body,
      })
      expect(refused.status, body).toBe(422)
      expect(((await refused.json()) as { error?: string }).error, body).toBe(error)
    }
    expect(await loanField(page, url, loan.id, 'status')).toBe('Out')
    expect(
      (await listRecords(page.request, url, 'loans')).filter(
        (r) => r.fields['status'] === 'Returned'
      )
    ).toHaveLength(returnedBefore)
    // The scanner, with its token, puts the cinema camera back on the shelf
    const scanned = await scan({ authorization: `Bearer ${CAGE_SCANNER_TOKEN}` })
    expect(scanned.status).toBeLessThan(300)
    await expect.poll(() => loanField(page, url, loan.id, 'status')).toBe('Returned')
    await expect.poll(() => loanField(page, url, loan.id, 'returned_on')).not.toBeNull()
  } finally {
    await page.request.patch(`${url}/api/tables/loans/records/${loan.id}`, {
      data: { fields: { status: 'Out', returned_on: null } },
    })
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-037 — AUT-05 */
async function expectApprovalEmailed(page: Page, url: string): Promise<void> {
  // Léa, who asked for the camera, is given an address the mail catcher files under this
  // test (its search only sees namespaced addresses), and her own address is put back afterwards
  const lea = await recordBy(page.request, url, 'crew', ['name', 'Léa Martin'])
  const address = mailpit.email('lea.martin')
  await page.request.patch(`${url}/api/tables/crew/records/${lea.id}`, {
    data: { fields: { email: address } },
  })
  try {
    await withLoanMoved(page, url, { itemName: REQUESTED, status: 'Out' }, async () => {
      // She is told by email that her loan is approved, the item named
      const mail = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === address && e.Subject.includes('approved')
      )
      expect(mail.Subject).toContain(REQUESTED)
    })
  } finally {
    await page.request.patch(`${url}/api/tables/crew/records/${lea.id}`, {
      data: { fields: { email: lea.fields['email'] } },
    })
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-038 — AUT-07 */
async function expectStripeKeyAsSecret(page: Page, url: string): Promise<void> {
  // The scaffold names the payment provider's key as a variable to set, never a value
  const env = await scaffoldFile('.env.example')
  expect(env).toContain('STRIPE_SECRET_KEY')
  // The stripe connection reads it from the environment, and the console never shows it
  const connections = await page.request.get(`${url}/api/admin/connections`)
  expect(connections.status()).toBe(200)
  const listed = JSON.stringify(await connections.json())
  expect(listed).toContain('stripe')
  expect(listed).not.toContain(STRIPE_KEY_SENTINEL)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-039 — AUT-08 */
async function expectRemindLateForAdmins(page: Page, url: string): Promise<void> {
  // Ana cannot start the reminder; Marco can, and it reaches the late loans only
  const ana = await apiAs(url, ANA)
  try {
    expect((await ana.post('/api/automations/remind-late/trigger', { data: {} })).status()).toBe(
      404
    )
  } finally {
    await ana.dispose()
  }
  const run = await page.request.post(`${url}/api/automations/remind-late/trigger`, { data: {} })
  expect(run.status()).toBeLessThan(300)
  const late = await loanOf(page.request, url, 'Shotgun microphone')
  const inTime = await loanOf(page.request, url, 'Cinema camera kit')
  await expect.poll(() => loanField(page, url, late.id, 'reminded')).toBe(true)
  expect(await loanField(page, url, inTime.id, 'reminded')).not.toBe(true)
  await page.request.patch(`${url}/api/tables/loans/records/${late.id}`, {
    data: { fields: { reminded: false } },
  })

  // The late returns page gives the admin a button for it, asked first; a member has none
  await page.goto(`${url}/loans/late`)
  const button = page.getByRole('button', { name: 'Remind late returns' })
  await button.click()
  const question = page.getByRole('alertdialog')
  await expect(question).toContainText('Mark every loan that is out past its due date as reminded?')
  await question
    .getByRole('button')
    .filter({ hasNotText: /cancel/i })
    .last()
    .click()
  await expect(page.getByText(/^Every late loan is marked as reminded/)).toBeVisible()
  await expect.poll(() => loanField(page, url, late.id, 'reminded')).toBe(true)
  await page.request.patch(`${url}/api/tables/loans/records/${late.id}`, {
    data: { fields: { reminded: false } },
  })
  await signIn(page, url, ANA)
  try {
    await page.goto(`${url}/loans/late`)
    await expect(page.getByRole('heading', { level: 1, name: 'Late returns' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Remind late returns' })).toHaveCount(0)
  } finally {
    await signIn(page, url, MARCO)
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-088 — AUT-06 */
async function expectTestRunAsAChosenPerson(
  page: Page,
  url: string,
  dataDir: string
): Promise<void> {
  // The scaffold notes name the command that tests an automation as a given person
  const notes = await scaffoldNotes()
  expect(notes).toContain('sovrium automations test remind-late')
  expect(notes).toContain('--as')
  const work = await mkdtemp(join(tmpdir(), 'sovrium-equipment-loans-test-run-'))
  const input = join(work, 'input.json')
  await writeFile(input, JSON.stringify({ trigger: {} }), 'utf8')
  const late = await loanOf(page.request, url, 'Shotgun microphone')
  try {
    const run = (email: string): ReturnType<typeof captureCliCommand> =>
      captureCliCommand(
        'automations',
        ['test', 'remind-late', CONFIG_PATH, '--input', input, '--as', email],
        { env: serverEnv(dataDir), timeout: 90_000 }
      )
    // As Ana, a member, the reminder is refused, naming the role it needs
    const asAna = await run(ANA)
    expect(asAna.exitCode).toBe(1)
    expect(`${asAna.stdout}\n${asAna.stderr}`).toMatch(/admin/)
    // As Marco, the admin, the test run completes and reminds the late loan
    const asMarco = await run(MARCO)
    expect(asMarco.exitCode, asMarco.stderr).toBe(0)
    expect(asMarco.stdout).toMatch(/Test run \S+: completed/)
    await expect.poll(() => loanField(page, url, late.id, 'reminded')).toBe(true)
    // And the test run is kept in the run history beside the others
    await page.goto(`${url}/_admin/runs`)
    await expect(page.locator('main table').first()).toContainText('Remind late returns')
  } finally {
    await page.request.patch(`${url}/api/tables/loans/records/${late.id}`, {
      data: { fields: { reminded: false } },
    })
    await rm(work, { recursive: true, force: true })
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-094 — AUT-05 */
async function expectClientToldOfHerApproval(page: Page, url: string): Promise<void> {
  // Jo asks for the field recorder; Marco approves it
  const jo = await apiAs(url, JO)
  const note = 'Harbour Films, wild sound on the quay'
  try {
    const recorder = (await listRecords(jo, url, 'equipment')).find(
      (r) => r.fields['name'] === 'Field recorder'
    )
    expect(recorder).toBeDefined()
    const asked = await jo.post('/api/tables/loans/records', {
      data: { fields: { equipment: recorder?.id, due_back: BACK_BY, note } },
    })
    expect(asked.status()).toBeLessThan(300)
    const hire = (await listRecords(page.request, url, 'loans')).find(
      (r) => r.fields['note'] === note
    )
    expect(hire).toBeDefined()
    const approved = await page.request.patch(`${url}/api/tables/loans/records/${hire?.id}`, {
      data: { fields: { status: 'Out' } },
    })
    expect(approved.status()).toBe(200)
    // A hire has no crew member, and the approval run still completes
    await expect
      .poll(
        async () => {
          const runs = (await (
            await page.request.get(`${url}/api/admin/automations/runs`)
          ).json()) as { items: readonly { automationName: string; status: string }[] }
          return runs.items.find((run) => run.automationName === 'loan-approved-email')?.status
        },
        { timeout: 30_000 }
      )
      .toBe('completed')
    // Jo is told: a notification of the approval, naming the item and when it is due back
    await expect
      .poll(async () => JSON.stringify(await (await jo.get('/api/notifications')).json()), {
        timeout: 30_000,
      })
      .toContain('Approved: Field recorder, due back')
    // And her bell on My hires carries it
    await signIn(page, url, JO)
    await page.goto(`${url}/hire/mine`)
    await expect(page.locator('[data-component-type="notification-bell"]')).toBeVisible()
  } finally {
    await signIn(page, url, MARCO)
    for (const row of (await listRecords(page.request, url, 'loans')).filter(
      (r) => r.fields['note'] === note
    )) {
      await page.request.delete(`${url}/api/tables/loans/records/${row.id}`)
    }
    await jo.dispose()
  }
}

test.describe('US-TEMPLATE-EQUIPMENT-LOANS-006: Automations', () => {
  const app = useSeededTemplate(() => ({
    SOVRIUM_SELF_SEED: 'reset',
    CAGE_SCANNER_TOKEN,
    STRIPE_SECRET_KEY: STRIPE_KEY_SENTINEL,
    ...mailpit.getSmtpEnv('kit@fieldnote.example', { fromName: 'Fieldnote Studios' }),
  }))

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MARCO)
  })

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-032: AUT-01 · approving a loan stamps the time it went out',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the request for the mirrorless camera body B
      // WHEN: Marco moves it to Out
      // THEN: Out on is filled by the automation
      await expectApprovalStampsOut(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-033: AUT-02 · the nightly reset is scheduled on its cron once the host allows the app to reseed itself',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template booted with SOVRIUM_SELF_SEED=reset
      // WHEN: Marco lists the automations
      // THEN: nightly-reset is a cron automation, active
      await expectNightlyResetScheduled(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-034: AUT-04 · a loan marked Returned is stamped with the time it came back, and only then',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the request for the mirrorless camera body B
      // WHEN: Marco moves it to Out, then to Returned
      // THEN: Returned on stays empty until the second move fills it
      await expectReturnStampsBack(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-035: AUT-06 · each run of the approval stamp is kept in the run history, completed, under its label',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the request for the mirrorless camera body B
      // WHEN: Marco approves it and opens the run history
      // THEN: a completed run of stamp-check-out, listed by its label
      await expectRunHistory(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-036: AUT-03 · the cage scanner posts an asset tag to the kit-scanned webhook with its token and the loan out on that item is marked Returned; without the token it answers 401, and a tag it cannot close a loan for answers 422 saying why, nothing changed',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the cinema camera loan, out, and CAGE_SCANNER_TOKEN set on the server
      // WHEN: FN-CAM-021 is posted without the token and with a wrong one; then, with the token, an unknown tag, an item not out, a body that is not JSON, an object and a sentence; then FN-CAM-021
      // THEN: 401 twice; 422 with unknown_asset_tag, not_out, missing_asset_tag and invalid_asset_tag twice, nothing changed; then the loan Returned with its Returned on stamped
      await expectScannerWebhookReturns(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-037: AUT-05 · the template emails the crew member carrying an item when its loan is approved',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where an automation emails the crew member on approval
      // WHEN: Marco approves the camera for Léa
      // THEN: Léa receives an approval naming the item
      await expectApprovalEmailed(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-038: AUT-07 · the payment provider key is a secret: the stripe connection reads STRIPE_SECRET_KEY from the environment, the scaffold .env.example names it, and the console never shows its value',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the app started with a STRIPE_SECRET_KEY, and its scaffold .env.example
      // WHEN: the .env.example is read and Marco lists the connections in the console
      // THEN: the variable is named, the stripe connection is listed, and the key's value appears nowhere
      await expectStripeKeyAsSecret(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-039: AUT-08 · Remind late returns runs for an admin only, from the API or from its button on the late returns page, asked first, and reaches the late loans only; a member is answered 404 and has no button',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: remind-late, a manual automation for admins over the late loans, and its button on /loans/late
      // WHEN: Ana, then Marco, start it through the API; Marco presses the button and confirms; Ana opens the page
      // THEN: Ana gets a 404; each of Marco's runs flags the late microphone and not the camera in time, the press with its toast; Ana's page has no button
      await expectRemindLateForAdmins(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-094: AUT-05 · approving an outside hire tells the production that asked: Jo gets a notification naming the item and its due date, her bell on My hires shows it, and the run completes without a crew member to email',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Jo, a client, who asks for the field recorder
      // WHEN: Marco moves her hire to Out
      // THEN: the approval run completes, Jo's notifications hold "Approved: Field recorder, due back …", and her bell is on My hires
      await expectClientToldOfHerApproval(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-088: AUT-06 · the scaffold notes name the command that tests Remind late returns as a chosen person, which refuses Ana and runs for Marco, the test run kept in the run history',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded app, and its scaffold notes naming sovrium automations test remind-late --as
      // WHEN: the test run is started as Ana, then as Marco, on the app's own data
      // THEN: Ana's exits 1 naming the admin role; Marco's completes, reminds the late loan and shows in the run history
      await expectTestRunAsAChosenPerson(page, app.url(), app.dataDir())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-AUT-REGRESSION: the automations the template ships stamp the loans and keep their runs',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-032: the approval stamp', async () => {
        await expectApprovalStampsOut(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-033: the nightly reset', async () => {
        await expectNightlyResetScheduled(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-034: the return stamp', async () => {
        await expectReturnStampsBack(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-035: the run history', async () => {
        await expectRunHistory(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-036: the cage scanner returns a loan with its token; 401 without it, 422 saying why for a tag it cannot close a loan for', async () => {
        await expectScannerWebhookReturns(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-037: emails the crew member carrying an item when its loan is approved', async () => {
        await expectApprovalEmailed(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-038: the payment provider key is a secret, named in .env.example and never shown', async () => {
        await expectStripeKeyAsSecret(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-039: Remind late returns for an admin only, by the API and by its button on the late returns page', async () => {
        await expectRemindLateForAdmins(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-088: the scaffold notes name the command that tests Remind late returns as a chosen person, which refuses Ana and runs for Marco, the test run kept in the run history', async () => {
        await expectTestRunAsAChosenPerson(page, url, app.dataDir())
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-094: approving an outside hire tells the production that asked: Jo gets a notification naming the item and its due date, her bell on My hires shows it, and the run completes without a crew member to email', async () => {
        await expectClientToldOfHerApproval(page, url)
      })
    }
  )
})
