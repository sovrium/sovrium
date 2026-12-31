/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AiTestHelper } from '@/specs/fixtures/ai'
import { expect, test } from '@/specs/fixtures/hermetic'
import { listRecords, MARCO, recordBy, scaffoldNotes, signIn, useSeededTemplate } from './fieldnote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the equipment-loans template: AI on the records (area AI)
 *
 * Source: docs/user-stories/template-apps/equipment-loans/stories.md (US-TEMPLATE-EQUIPMENT-LOANS-011)
 * Rows: docs/user-stories/template-apps/equipment-loans/stories.md, AI-04 to AI-06
 *
 * The AI that builds the app (AI-01 to AI-03) is out of scope by product design
 * and has no criterion. Every criterion here asserts what the template does and
 * is folded into the regression.
 *
 * The app boots against the E2E AI mock, never a real provider.
 */

const ai = new AiTestHelper()

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EQUIPMENT-LOANS-072 — AI-06 */
async function expectKitAssistant(page: Page, url: string): Promise<void> {
  // The Assistant page offers the kit assistant's chat
  await page.goto(`${url}/assistant`)
  await expect(page.getByRole('heading', { level: 1, name: 'Assistant' })).toBeVisible()
  await expect(page.locator('[data-component-type="ai-chat"]')).toHaveCount(1)
  await expect(
    page.getByPlaceholder('Ask what is available, who has an item, or what is late')
  ).toBeVisible()
  // The agent behind it reads and writes the studio's records
  const agents = (await (
    await page.request.get(`${url}/api/admin/agents/kit-assistant`)
  ).json()) as unknown
  const text = JSON.stringify(agents)
  expect(text).toContain('kit-assistant')
  for (const tool of ['record.read', 'record.create', 'record.update']) expect(text).toContain(tool)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-073 — AI-04 */
async function expectItemSummary(page: Page, url: string): Promise<void> {
  await ai.seedResponse('Gimbal', 'A three-axis gimbal for handheld camera moves.')
  await page.request.post(`${url}/api/tables/equipment/records`, {
    data: {
      fields: {
        asset_tag: 'FN-CAM-030',
        name: 'Gimbal stabiliser',
        category: 'Camera',
        condition: 'Good',
      },
    },
  })
  try {
    await expect
      .poll(
        async () =>
          String(
            (await recordBy(page.request, url, 'equipment', ['asset_tag', 'FN-CAM-030'])).fields[
              'listing_blurb'
            ] ?? ''
          ),
        { timeout: 30_000 }
      )
      .toContain('three-axis gimbal')
  } finally {
    for (const row of (await listRecords(page.request, url, 'equipment')).filter(
      (r) => r.fields['asset_tag'] === 'FN-CAM-030'
    )) {
      await page.request.delete(`${url}/api/tables/equipment/records/${row.id}`)
    }
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-074 — AI-05 */
async function expectModelChoiceExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toMatch(/kit assistant/i)
  expect(notes).toContain('AI_MODEL')
}

test.describe('US-TEMPLATE-EQUIPMENT-LOANS-011: AI on the records', () => {
  const app = useSeededTemplate(() => ai.getEnv())

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MARCO)
  })

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-072: AI-06 · the Assistant page offers the kit assistant, an agent that reads and writes the studio records',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template on an AI provider
      // WHEN: Marco opens the Assistant page and lists the agents
      // THEN: the kit assistant's chat, and an agent that reads, creates and updates records
      await expectKitAssistant(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-073: AI-04 · the template adds a Hire listing field to equipment that the AI writes for each new item',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where equipment declares an AI field summary
      // WHEN: Marco adds a gimbal stabiliser
      // THEN: its summary is written
      await expectItemSummary(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-074: AI-05 · the template tells, in the scaffold notes, how to give the kit assistant another model with AI_MODEL',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the model note
      // WHEN: its notes are read
      // THEN: it names the kit assistant and AI_MODEL
      await expectModelChoiceExplained()
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-AI-REGRESSION: the AI the template ships beside the records',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-072: the kit assistant', async () => {
        await expectKitAssistant(page, app.url())
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-073: adds a Hire listing field to equipment that the AI writes for each new item', async () => {
        await expectItemSummary(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-074: tells, in the scaffold notes, how to give the kit assistant another model with AI_MODEL', async () => {
        await expectModelChoiceExplained()
      })
    }
  )
})
