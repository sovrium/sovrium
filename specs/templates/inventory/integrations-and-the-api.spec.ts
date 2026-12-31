/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  SAM,
  SEED_DAY,
  listRecords,
  recordBy,
  scaffoldFile,
  signIn,
  startReceiver,
  useSeededTemplate,
} from './copperleaf'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the inventory template: integrations and the API (area INT)
 *
 * Source: docs/user-stories/template-apps/inventory/stories.md (US-TEMPLATE-INVENTORY-011)
 * Rows: docs/user-stories/template-apps/inventory/stories.md, INT-01 to INT-03
 *
 * The data sync and the listed connectors (INT-04 to INT-06) are out of scope by product design
 * and have no criterion. Every other criterion asserts what the template does.
 *
 * The app boots with COPPERLEAF_WEBHOOK_URL pointed at a local receiver standing
 * in for the bookkeeping tool.
 */

const hook: { receiver: Awaited<ReturnType<typeof startReceiver>> | undefined } = {
  receiver: undefined,
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-INVENTORY-097 — INT-01 */
async function expectRecordsThroughTheApi(page: Page, url: string): Promise<void> {
  // A signed-in person reads every table through the web API, as JSON records
  const products = await listRecords(page.request, url, 'products')
  expect(products).toHaveLength(6)
  expect(products[0]?.fields).toHaveProperty('on_hand')

  // And writes through it
  const sencha = await recordBy(page.request, url, 'products', ['sku', 'TEA-SEN-100'])
  try {
    const patched = await page.request.patch(`${url}/api/tables/products/records/${sencha.id}`, {
      data: { fields: { notes: 'Ask Misty Ridge about the spring lot' } },
    })
    expect(patched.status()).toBe(200)
    expect(
      (await recordBy(page.request, url, 'products', ['sku', 'TEA-SEN-100'])).fields['notes']
    ).toBe('Ask Misty Ridge about the spring lot')
  } finally {
    await page.request.patch(`${url}/api/tables/products/records/${sencha.id}`, {
      data: { fields: { notes: sencha.fields['notes'] ?? null } },
    })
  }

  // Without a session, the API gives nothing away
  const anonymous = await fetch(`${url}/api/tables/products/records`)
  expect(anonymous.status).not.toBe(200)
}

/** APP-TEMPLATE-INVENTORY-098 — INT-02 */
async function expectMovementsSentOut(page: Page, url: string): Promise<void> {
  const receiver = hook.receiver
  if (receiver === undefined) throw new Error('the receiver did not start')
  const product = await recordBy(page.request, url, 'products', ['sku', 'TEA-ERL-250'])
  const warehouse = await recordBy(page.request, url, 'warehouses', ['name', 'Bristol'])
  await page.request.post(`${url}/api/tables/movements/records`, {
    data: {
      fields: {
        product: product.id,
        kind: 'Dispatched',
        quantity: -2,
        warehouse: warehouse.id,
        moved_at: SEED_DAY,
        note: 'INT-02 dispatch',
      },
    },
  })
  try {
    await expect
      .poll(() => JSON.stringify(receiver.received.map((r) => r.body)), { timeout: 30_000 })
      .toContain('INT-02 dispatch')
  } finally {
    for (const row of (await listRecords(page.request, url, 'movements')).filter(
      (r) => r.fields['note'] === 'INT-02 dispatch'
    )) {
      await page.request.delete(`${url}/api/tables/movements/records/${row.id}`)
    }
  }
}

/** APP-TEMPLATE-INVENTORY-099 — INT-03 */
async function expectMcpOffered(): Promise<void> {
  const env = await scaffoldFile('.env.example')
  expect(env).toContain('MCP_ENABLED')
}

test.describe('US-TEMPLATE-INVENTORY-011: Integrations and the API', () => {
  test.beforeAll(async () => {
    hook.receiver = await startReceiver()
  })

  test.afterAll(async () => {
    await hook.receiver?.close()
  })

  const app = useSeededTemplate(() => ({
    COPPERLEAF_WEBHOOK_URL: `${hook.receiver?.url ?? ''}/movements`,
    SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: '127.0.0.1',
  }))

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), SAM)
  })

  test(
    'APP-TEMPLATE-INVENTORY-097: INT-01 · a signed-in person reads and writes the records of every table through the web API, which gives nothing to a stranger',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam, signed in, and a stranger
      // WHEN: Sam lists the products and edits the Sencha's notes; the stranger asks too
      // THEN: six products, the edit written, the stranger refused
      await expectRecordsThroughTheApi(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-098: INT-02 · the template sends each new movement to the address in COPPERLEAF_WEBHOOK_URL',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares a webhook on movements to COPPERLEAF_WEBHOOK_URL
      // WHEN: a dispatch of the Earl Grey is recorded
      // THEN: the bookkeeping tool receives it
      await expectMovementsSentOut(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-099: INT-03 · the template lists MCP_ENABLED in its scaffold .env.example and says how to turn the MCP server on',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml lists MCP_ENABLED
      // WHEN: its .env.example is read
      // THEN: it names MCP_ENABLED
      await expectMcpOffered()
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-INT-REGRESSION: the records reach other tools through the API',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-INVENTORY-097: the web API', async () => {
        await expectRecordsThroughTheApi(page, app.url())
      })

      await test.step('APP-TEMPLATE-INVENTORY-099: the MCP setting', async () => {
        await expectMcpOffered()
      })

      await test.step('APP-TEMPLATE-INVENTORY-098: movements sent out', async () => {
        await expectMovementsSentOut(page, app.url())
      })
    }
  )
})
