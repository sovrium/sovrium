/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@/specs/fixtures/hermetic'
import { WebhookTestHelper } from '@/specs/fixtures/webhook'
import {
  RESPONSES,
  SAM,
  listRuns,
  removeRegistrations,
  scaffoldTemplate,
  sendRegistration,
  signIn,
  useSeededTemplate,
  workshopNamed,
} from './riverside'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the registrations template: scripts, add-ons and reporting (area INT)
 *
 * Source: docs/user-stories/template-apps/registrations/stories.md (US-TEMPLATE-REGISTRATIONS-009)
 * Rows: docs/user-stories/template-apps/registrations/stories.md, INT-01, INT-02,
 * INT-04 and INT-05 (INT-03, connectors to two named products, is out of scope by
 * product design)
 *
 * Every row in scope is wired by the template, so each criterion asserts what
 * it does today, and the regression folds them. The app boots with
 * REGISTRATIONS_WEBHOOK_URL naming a local receiver, where the team's own tool
 * would listen.
 */

const webhook = new WebhookTestHelper()

/** The library toolbars the template places above its two sheets. */
const TOOLBARS = [
  [
    'workshop-registration-responses-toolbar',
    '/workshop_registration_responses',
    'Registration controls',
  ],
  ['workshops-toolbar', '/workshops', 'Workshop controls'],
] as const

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-REGISTRATIONS-053 — INT-02 */
async function expectLibraryToolbars(page: Page, url: string): Promise<void> {
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    for (const [block] of TOOLBARS) {
      const file = await readFile(join(scaffold.dir, 'library', 'block', `${block}.yaml`), 'utf8')
      expect(file, block).toContain('# sovrium-library: block/data-table-toolbar@')
    }
  } finally {
    await scaffold.cleanup()
  }
  for (const [, path, label] of TOOLBARS) {
    await page.goto(`${url}${path}`)
    await expect(page.getByRole('group', { name: label })).toBeVisible()
  }
}

/** APP-TEMPLATE-REGISTRATIONS-054 — INT-01 */
async function expectReminderScriptButton(page: Page, url: string): Promise<void> {
  const session = await workshopNamed(page.request, url, 'Woodworking basics · 14 Nov')
  const clicked = await page.request.post(
    `${url}/api/tables/workshops/records/${session.id}/buttons/send_reminders`
  )
  expect(clicked.status()).toBeLessThan(300)
  await expect
    .poll(async () =>
      (await listRuns(page.request, url)).some((r) => r.automationName === 'send-reminders')
    )
    .toBe(true)
}

/** APP-TEMPLATE-REGISTRATIONS-084 — INT-04 */
async function expectRegistrationPosted(page: Page, url: string): Promise<void> {
  const email = 'mira.cole@mail.example'
  const note = 'I need a seat near the door'
  const session = await workshopNamed(page.request, url, 'Soldering for beginners · 28 Nov')
  await webhook.clearPayloads()
  try {
    const sent = await sendRegistration(url, {
      email,
      full_name: 'Mira Cole',
      track: 'Electronics',
      session: session.id,
      accessibility_needs: note,
      utm_source: 'newsletter',
    })
    expect(sent.status).toBe(201)
    const posted = await webhook.waitForWebhook(
      (payload) => JSON.stringify(payload.body).includes(email),
      { timeout: 30_000 }
    )
    // What the team's own tool needs to know, and not the note she left for the makers
    expect(posted.body).toEqual({
      name: 'Mira Cole',
      email,
      track: 'Electronics',
      session: 'Soldering for beginners · 28 Nov',
      source: 'newsletter',
    })
    expect(JSON.stringify(posted.body)).not.toContain(note)
  } finally {
    await removeRegistrations(page.request, url, email)
  }
}

/** APP-TEMPLATE-REGISTRATIONS-085 — INT-05 */
async function expectRegistrationsTool(page: Page, url: string): Promise<void> {
  const response = await page.request.get(`${url}/api/admin/mcp/tools?category=table`)
  expect(response.status()).toBe(200)
  const { tools } = (await response.json()) as { tools: readonly { readonly name: string }[] }
  expect(tools.map((tool) => tool.name).filter((name) => name.includes(RESPONSES))).not.toEqual([])
}

test.describe('US-TEMPLATE-REGISTRATIONS-009: Scripts, add-ons and reporting', () => {
  const app = useSeededTemplate(() => ({ REGISTRATIONS_WEBHOOK_URL: webhook.getEndpointUrl() }))

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), SAM)
  })

  test(
    'APP-TEMPLATE-REGISTRATIONS-053: INT-02 · the toolbars above the registrations and the workshops are blocks of the app library, each shown above its sheet',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template scaffolded, and the seeded copy booted
      // WHEN: its library blocks are read and the two sheets opened
      // THEN: each toolbar is a library block, and each is drawn above its sheet
      await expectLibraryToolbars(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-054: INT-01 · the template adds a Send reminders button to a workshop that runs a script emailing its registrants',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where workshops carry a send_reminders button and its code workflow
      // WHEN: Sam presses it on the 14 November woodworking session
      // THEN: a run of send-reminders starts
      await expectReminderScriptButton(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-084: INT-04 · each new registration is posted to the address in REGISTRATIONS_WEBHOOK_URL, without the accessibility note',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template booted with REGISTRATIONS_WEBHOOK_URL naming the team's own tool
      // WHEN: Mira registers for a soldering session from the newsletter, and leaves an accessibility note
      // THEN: the tool receives her name, email, track, session and source, and not the note
      await expectRegistrationPosted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-085: INT-05 · an AI client connected over MCP finds a tool that reads the registrations',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template booted and Sam signed in
      // WHEN: the tools offered to an AI client are listed
      // THEN: one of them works on the registrations
      await expectRegistrationsTool(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-INT-REGRESSION: the app extends with library blocks and reaches other tools',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-REGISTRATIONS-054: the template adds a Send reminders button to a workshop', async () => {
        await expectReminderScriptButton(page, app.url())
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-053: library toolbars', async () => {
        await expectLibraryToolbars(page, app.url())
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-084: posted to the tool of the team', async () => {
        await expectRegistrationPosted(page, app.url())
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-085: a tool for an AI client', async () => {
        await expectRegistrationsTool(page, app.url())
      })
    }
  )
})
