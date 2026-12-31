/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rm } from 'node:fs/promises'
import { expect, test } from '@/specs/fixtures/hermetic'
import { asApiKey, buildMcpRequestBody, buildMcpRequestHeaders } from '@/specs/fixtures/mcp'
import {
  ANA,
  bootSeededTemplate,
  recordRows,
  pickView,
  dataGrid,
  MARCO,
  listRecords,
  loanOf,
  REQUESTED,
  scaffoldFile,
  signIn,
  startReceiver,
  useSeededTemplate,
} from './fieldnote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the equipment-loans template: integrations and the API (area INT)
 *
 * Source: docs/user-stories/template-apps/equipment-loans/stories.md (US-TEMPLATE-EQUIPMENT-LOANS-010)
 * Rows: docs/user-stories/template-apps/equipment-loans/stories.md, INT-01 to INT-06
 *
 * The listed connectors (INT-04, INT-05) are out of scope by product design and
 * have no criterion. Every criterion here asserts what the template does and is
 * folded into the regression.
 *
 * The app boots with STUDIO_CHAT_WEBHOOK_URL pointed at a local receiver standing
 * in for the studio's scheduling tool.
 */

const hook: { receiver: Awaited<ReturnType<typeof startReceiver>> | undefined } = {
  receiver: undefined,
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EQUIPMENT-LOANS-068 — INT-01 */
async function expectRecordsThroughTheApi(page: Page, url: string): Promise<void> {
  const items = await listRecords(page.request, url, 'equipment')
  expect(items).toHaveLength(6)
  expect(items[0]?.fields).toHaveProperty('availability')

  const loan = await loanOf(page.request, url, 'LED panel kit')
  try {
    const patched = await page.request.patch(`${url}/api/tables/loans/records/${loan.id}`, {
      data: { fields: { note: 'Bakery commercial, with a spare cable' } },
    })
    expect(patched.status()).toBe(200)
    expect((await loanOf(page.request, url, 'LED panel kit')).fields['note']).toBe(
      'Bakery commercial, with a spare cable'
    )
  } finally {
    await page.request.patch(`${url}/api/tables/loans/records/${loan.id}`, {
      data: { fields: { note: loan.fields['note'] ?? null } },
    })
  }
  expect((await fetch(`${url}/api/tables/loans/records`)).status).not.toBe(200)
}

/**
 * APP-TEMPLATE-EQUIPMENT-LOANS-069 — INT-02
 *
 * The change goes out through a record automation (`loan-to-chat`) whose `http` step posts the
 * loan's number, status, due date and note: a table `webhooks` entry cannot read its address from
 * the environment, since its `url` must be a full http(s) address when the configuration is read.
 */
async function expectLoanChangesSentOut(page: Page, url: string): Promise<void> {
  const receiver = hook.receiver
  if (receiver === undefined) throw new Error('the receiver did not start')
  const loan = await loanOf(page.request, url, REQUESTED, 'Requested')
  try {
    await page.request.patch(`${url}/api/tables/loans/records/${loan.id}`, {
      data: { fields: { note: 'Car commercial, exterior and interior' } },
    })
    await expect
      .poll(() => JSON.stringify(receiver.received.map((r) => r.body)), { timeout: 30_000 })
      .toContain('Car commercial, exterior and interior')
  } finally {
    await page.request.patch(`${url}/api/tables/loans/records/${loan.id}`, {
      data: { fields: { note: loan.fields['note'] } },
    })
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-070 — INT-03 */
async function expectMcpOffered(page: Page, url: string): Promise<void> {
  // The scaffold names the switch, and the tables the studio opens to an AI client say so
  expect(await scaffoldFile('.env.example')).toContain('MCP_ENABLED')
  // Turned on, the MCP endpoint answers, and asks an AI client for a key
  const anonymous = await fetch(`${url}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })
  expect(anonymous.status).toBe(401)
  // Marco's own key lists the loans among the tools it may call
  const key = (await (
    await page.request.post(`${url}/api/auth/api-key/create`, { data: { name: 'MCP client' } })
  ).json()) as { key?: string }
  expect(key.key).toBeTruthy()
  // A client names the protocol version it speaks, as every MCP request must
  const tools = await fetch(`${url}/mcp`, {
    method: 'POST',
    headers: {
      ...buildMcpRequestHeaders('tools/list', undefined, asApiKey(String(key.key))),
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify(buildMcpRequestBody(2, 'tools/list')),
  })
  expect(tools.status).toBe(200)
  expect(await tools.text()).toContain('fieldnote_loans_list')
}

/**
 * The row of Harbour Films' mirrorless camera hire on the loans grid, and its row menu. The hire is
 * returned, so the grid's default view (open loans) leaves it out: All loans lists it, beside a
 * request for the same camera, which its note tells apart.
 */
async function openHireRowMenu(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/loans`)
  await pickView(page, 'All loans')
  const row = recordRows(dataGrid(page)).filter({ hasText: 'Harbour Films' }).first()
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: /^Actions for / }).click()
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-071 — INT-06 */
async function expectHireFeeCheckout(page: Page, url: string): Promise<void> {
  const receiver = hook.receiver
  if (receiver === undefined) throw new Error('the receiver did not start')
  // Harbour Films' mirrorless camera hire carries a fee
  const hire = await loanOf(page.request, url, 'Mirrorless camera body B', 'Returned')
  const fee = Number(hire.fields['hire_fee'])
  expect(fee).toBeGreaterThan(0)
  // Send payment link, in the hire's row menu, asks Stripe for a checkout of that fee
  await openHireRowMenu(page, url)
  await page.getByRole('menuitem', { name: 'Send payment link' }).click()
  await expect
    .poll(
      () =>
        receiver.received
          .filter((r) => r.path.endsWith('/v1/checkout/sessions'))
          .map((r) => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)))
          .join('\n'),
      { timeout: 30_000 }
    )
    .toContain(String(Math.round(fee * 100)))
  await expect(page.getByText(/^The payment provider made a checkout page/)).toBeVisible()
  // The action is the admin's: a member's menu for the same hire offers Duplicate and no payment
  await signIn(page, url, ANA)
  try {
    await openHireRowMenu(page, url)
    await expect(page.getByRole('menuitem', { name: 'Duplicate' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Send payment link' })).toHaveCount(0)
  } finally {
    await signIn(page, url, MARCO)
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-095 — INT-06 */
async function expectNoPaymentLinkWithoutAKey(page: Page, url: string): Promise<void> {
  // With no payment provider key, the action says so, and never that a link was made
  await openHireRowMenu(page, url)
  await page.getByRole('menuitem', { name: 'Send payment link' }).click()
  await expect(
    page.getByText(
      'No payment link was made. Payments are not set up yet; an admin sets STRIPE_SECRET_KEY.'
    )
  ).toBeVisible()
  await expect(page.getByText(/^The payment provider made a checkout page/)).toHaveCount(0)
}

test.describe('US-TEMPLATE-EQUIPMENT-LOANS-010: Integrations and the API', () => {
  test.beforeAll(async () => {
    hook.receiver = await startReceiver()
  })

  test.afterAll(async () => {
    await hook.receiver?.close()
  })

  const app = useSeededTemplate(() => ({
    STUDIO_CHAT_WEBHOOK_URL: `${hook.receiver?.url ?? ''}/loans`,
    STRIPE_API_URL: `${hook.receiver?.url ?? ''}/stripe`,
    STRIPE_SECRET_KEY: 'stripe-key-placeholder-for-the-receiver',
    MCP_ENABLED: 'true',
    SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: '127.0.0.1',
  }))

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MARCO)
  })

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-068: INT-01 · a signed-in person reads and writes the records of every table through the web API, which gives nothing to a stranger',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Marco, signed in, and a stranger
      // WHEN: Marco lists the kit and edits a loan's note; the stranger asks too
      // THEN: six items, the edit written, the stranger refused
      await expectRecordsThroughTheApi(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-069: INT-02 · each change of a loan is sent to the studio chat at the address in STUDIO_CHAT_WEBHOOK_URL',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the loan-to-chat automation, which posts each loan change to STUDIO_CHAT_WEBHOOK_URL
      // WHEN: Marco changes the camera request's note
      // THEN: the studio chat receives the new note
      await expectLoanChangesSentOut(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-070: INT-03 · with MCP_ENABLED, the MCP endpoint asks an AI client for a key and, with Marco key, lists the loans among its tools; the scaffold .env.example names the switch',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the app started with MCP_ENABLED=true, and its scaffold .env.example
      // WHEN: a client calls /mcp without a key, then with a key Marco creates
      // THEN: .env.example names the switch; 401 without the key; with it the tools list the loans
      await expectMcpOffered(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-071: INT-06 · Send payment link, an admin action in an outside hire row menu on the loans grid, asks Stripe for a checkout session of its hire fee and says so; a member menu offers no such action',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Harbour Films' mirrorless camera hire with its fee, and Stripe's API stood in for by a receiver
      // WHEN: Marco picks Send payment link in the hire's row menu on the loans grid, All loans view; Ana opens the same menu
      // THEN: a checkout session request reaches Stripe carrying the fee in cents, the toast says so, and Ana's menu has Duplicate only
      await expectHireFeeCheckout(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-INT-REGRESSION: the records reach other tools through the API',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-068: the web API', async () => {
        await expectRecordsThroughTheApi(page, app.url())
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-069: each change of a loan is sent to the studio chat at the address in STUDIO_CHAT_WEBHOOK_URL', async () => {
        await expectLoanChangesSentOut(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-070: with MCP_ENABLED, the MCP endpoint asks an AI client for a key and, with Marco key, lists the loans among its tools; the scaffold .env.example names the switch', async () => {
        await expectMcpOffered(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-071: Send payment link, an admin action in an outside hire row menu on the loans grid, asks Stripe for a checkout session of its hire fee and says so; a member menu offers no such action', async () => {
        await expectHireFeeCheckout(page, url)
      })

      // Last: a copy of its own, started with no payment provider key, as after `sovrium init`
      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-095: with no STRIPE_SECRET_KEY, Send payment link in the hire row menu says that no link was made', async () => {
        const unset = await bootSeededTemplate({})
        try {
          await signIn(page, unset.url, MARCO)
          await expectNoPaymentLinkWithoutAKey(page, unset.url)
        } finally {
          await unset.server.cleanup()
          await rm(unset.dataDir, { recursive: true, force: true })
        }
      })
    }
  )
})

test.describe('US-TEMPLATE-EQUIPMENT-LOANS-010: Integrations and the API, before payments are set up', () => {
  // The same app with no STRIPE_SECRET_KEY: what a stranger has right after `sovrium init`
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MARCO)
  })

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-095: INT-06 · with no STRIPE_SECRET_KEY, Send payment link in the hire row menu says that no link was made and that an admin sets the key, and never that a link was made',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the app started with no payment provider key, and Harbour Films' mirrorless camera hire
      // WHEN: Marco picks Send payment link in the hire's row menu on the loans grid, All loans view
      // THEN: the error message naming STRIPE_SECRET_KEY, and not the success message
      await expectNoPaymentLinkWithoutAKey(page, app.url())
    }
  )
})
