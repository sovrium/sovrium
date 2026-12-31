/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  BACK_BY,
  MARCO,
  listRecords,
  recordBy,
  scaffoldNotes,
  signIn,
  useSeededTemplate,
} from './fieldnote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the equipment-loans template: forms and intake (area FRM)
 *
 * Source: docs/user-stories/template-apps/equipment-loans/stories.md (US-TEMPLATE-EQUIPMENT-LOANS-005)
 * Rows: docs/user-stories/template-apps/equipment-loans/stories.md, FRM-01 and FRM-02
 *
 * Every criterion here asserts what the template does and is folded into the
 * regression.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EQUIPMENT-LOANS-030 — FRM-01 */
async function expectRequestFormAsksFour(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/forms/request-gear`)
  await expect(page.getByText('Request gear').first()).toBeVisible()
  for (const label of [/^Item/, /^For/, /^Back by/, /^Note/]) {
    await expect(page.getByLabel(label).first(), String(label)).toBeVisible()
  }
  // A request without its item is refused and writes nothing
  const before = (await listRecords(page.request, url, 'loans')).length
  const crew = await recordBy(page.request, url, 'crew', ['name', 'Idris Okafor'])
  const refused = await page.request.post(`${url}/api/forms/request-gear/submissions`, {
    data: { crew_member: crew.id, due_back: BACK_BY, note: 'No item given' },
  })
  expect(refused.status()).toBeGreaterThanOrEqual(400)
  expect(await listRecords(page.request, url, 'loans')).toHaveLength(before)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-031 — FRM-02 */
async function expectEncryptedAnswersExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toMatch(/request form/i)
  expect(notes).toMatch(/encrypt/i)
  expect(notes).toContain('SOVRIUM_ENCRYPTION_KEY')
}

test.describe('US-TEMPLATE-EQUIPMENT-LOANS-005: Forms and intake', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MARCO)
  })

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-030: FRM-01 · the request form asks for the item, the person, the date and a note, and refuses a request without its item',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Marco on /forms/request-gear
      // WHEN: he reads the form, then sends a request without an item
      // THEN: four questions, and the request is refused with nothing written
      await expectRequestFormAsksFour(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-031: FRM-02 · the template tells, in the scaffold notes, how the request form answers are kept encrypted with SOVRIUM_ENCRYPTION_KEY',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the encryption note
      // WHEN: its notes are read
      // THEN: it names the request form, the encryption and the key
      await expectEncryptedAnswersExplained()
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-FRM-REGRESSION: the request form asks and refuses as the template wires it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-030: four questions, a refusal', async () => {
        await expectRequestFormAsksFour(page, app.url())
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-031: tells, in the scaffold notes, how the request form answers are kept encrypted with SOVRIUM_ENCRYPTION_KEY', async () => {
        await expectEncryptedAnswersExplained()
      })
    }
  )
})
