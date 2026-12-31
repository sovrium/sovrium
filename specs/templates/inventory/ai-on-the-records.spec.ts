/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AiTestHelper } from '@/specs/fixtures/ai'
import { expect, test } from '@/specs/fixtures/hermetic'
import { listRecords, recordBy, SAM, scaffoldNotes, signIn, useSeededTemplate } from './copperleaf'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the inventory template: AI on the records (area AI)
 *
 * Source: docs/user-stories/template-apps/inventory/stories.md (US-TEMPLATE-INVENTORY-012)
 * Rows: docs/user-stories/template-apps/inventory/stories.md, AI-01, AI-05, AI-06
 *
 * The AI that builds the app (AI-02 to AI-04) is out of scope by product design
 * and has no criterion. The three rows in scope are wired, and the regression
 * folds their criteria.
 *
 * The app boots against the E2E AI mock (`ai.getEnv()`), never a real provider.
 */

const ai = new AiTestHelper()

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-INVENTORY-100 — AI-01 */
async function expectTastingNote(page: Page, url: string): Promise<void> {
  await ai.seedResponse('Milk oolong', 'Creamy and floral, with a soft buttery finish.')
  const created = await page.request.post(`${url}/api/tables/products/records`, {
    data: {
      fields: {
        sku: 'TEA-OOL-100',
        name: 'Milk oolong 100 g',
        category: 'Green tea',
        unit_price: 12.5,
      },
    },
  })
  expect(created.status()).toBeLessThan(300)
  try {
    // The tasting note is written by the AI from the name and the category
    await expect
      .poll(
        async () =>
          String(
            (await recordBy(page.request, url, 'products', ['sku', 'TEA-OOL-100'])).fields[
              'tasting_note'
            ] ?? ''
          ),
        { timeout: 30_000 }
      )
      .toContain('Creamy and floral')
  } finally {
    for (const row of (await listRecords(page.request, url, 'products')).filter(
      (r) => r.fields['sku'] === 'TEA-OOL-100'
    )) {
      await page.request.delete(`${url}/api/tables/products/records/${row.id}`)
    }
  }
}

/** APP-TEMPLATE-INVENTORY-101 — AI-05 */
async function expectReorderEmailDrafted(page: Page, url: string): Promise<void> {
  await ai.seedResponse('Earl Grey', 'Dear Kettlebrook, please send 120 tins of the Earl Grey.')
  const product = await recordBy(page.request, url, 'products', ['sku', 'TEA-ERL-250'])
  const before = product.fields['reorder_level']
  // The Earl Grey falls under its level when its reorder level is raised above its stock
  await page.request.patch(`${url}/api/tables/products/records/${product.id}`, {
    data: { fields: { reorder_level: 500 } },
  })
  try {
    await expect
      .poll(
        async () =>
          String(
            (await recordBy(page.request, url, 'products', ['sku', 'TEA-ERL-250'])).fields[
              'reorder_draft'
            ] ?? ''
          ),
        { timeout: 30_000 }
      )
      .toContain('please send 120 tins')
  } finally {
    await page.request.patch(`${url}/api/tables/products/records/${product.id}`, {
      data: { fields: { reorder_level: before, reorder_draft: null } },
    })
  }
}

/** APP-TEMPLATE-INVENTORY-102 — AI-06 */
async function expectAiProviderExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('AI_PROVIDER')
  expect(notes).toMatch(/ollama|local model/i)
}

test.describe('US-TEMPLATE-INVENTORY-012: AI on the records', () => {
  const app = useSeededTemplate(() => ai.getEnv())

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), SAM)
  })

  test(
    'APP-TEMPLATE-INVENTORY-100: AI-01 · the template adds a Tasting note field to products that the AI writes from the name and the category',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where products declare an AI field tasting_note
      // WHEN: Sam adds a milk oolong
      // THEN: its tasting note is written
      await expectTastingNote(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-101: AI-05 · the template drafts a reorder email with AI when a product falls under its reorder level',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where an automation with an AI step writes reorder_draft
      // WHEN: the Earl Grey falls under its level
      // THEN: a draft to its supplier is on the product
      await expectReorderEmailDrafted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-102: AI-06 · the template tells, in the scaffold notes, how to choose the AI provider, a local one included',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the AI note
      // WHEN: its notes are read
      // THEN: it names AI_PROVIDER and a local model
      await expectAiProviderExplained()
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-AI-REGRESSION: AI fills and drafts on the records the template keeps',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-INVENTORY-100: a tasting note', async () => {
        await expectTastingNote(page, app.url())
      })

      await test.step('APP-TEMPLATE-INVENTORY-101: a reorder draft', async () => {
        await expectReorderEmailDrafted(page, app.url())
      })

      await test.step('APP-TEMPLATE-INVENTORY-102: the provider note', async () => {
        await expectAiProviderExplained()
      })
    }
  )
})
