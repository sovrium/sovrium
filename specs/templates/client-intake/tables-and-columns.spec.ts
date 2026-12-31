/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { INES, linkedId, listRecords, recordBy, signIn, useSeededTemplate } from './brightwell'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the client-intake template: tables and columns (area DAT)
 *
 * Source: docs/user-stories/template-apps/client-intake/stories.md (US-TEMPLATE-CLIENT-INTAKE-002)
 * Rows: docs/user-stories/template-apps/client-intake/stories.md, DAT-01 and DAT-02
 *
 * Every criterion asserts what the template does, and the regression replays them all.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-CLIENT-INTAKE-015 — DAT-01 */
async function expectTwoLinkedTables(page: Page, url: string): Promise<void> {
  const intakes = await listRecords(page.request, url, 'patient_intake_responses')
  const appointments = await listRecords(page.request, url, 'appointments')
  expect(intakes).toHaveLength(6)
  expect(appointments).toHaveLength(4)

  // Each answer in a column of its kind: a date, an email, a choice, a number
  const ana = await recordBy(page.request, url, 'patient_intake_responses', [
    'full_name',
    'Ana Costa',
  ])
  expect(String(ana.fields['date_of_birth'])).toMatch(/^\d{4}-\d{2}-\d{2}/)
  expect(String(ana.fields['email'])).toContain('@')
  expect(ana.fields['reason']).toBe('Sports injury')
  expect(typeof ana.fields['pain_level']).toBe('number')

  // An appointment links to its intake and names the patient from it
  for (const appointment of appointments) {
    const intake = intakes.find((i) => String(i.id) === linkedId(appointment.fields['intake']))
    expect(intake, String(appointment.id)).toBeDefined()
    expect(appointment.fields['patient_name']).toBe(intake?.fields['full_name'])
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-016 — DAT-02 */
async function expectAgeComputed(page: Page, url: string): Promise<void> {
  // Each intake works out the patient's age from the date of birth
  for (const intake of await listRecords(page.request, url, 'patient_intake_responses')) {
    const born = new Date(String(intake.fields['date_of_birth']))
    const expected = new Date().getFullYear() - born.getFullYear()
    const age = Number(intake.fields['age'])
    expect(age, String(intake.fields['full_name'])).toBeGreaterThanOrEqual(expected - 1)
    expect(age, String(intake.fields['full_name'])).toBeLessThanOrEqual(expected)
  }
}

test.describe('US-TEMPLATE-CLIENT-INTAKE-002: Tables and columns', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), INES)
  })

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-015: DAT-01 · the intakes and the appointments live in two linked tables, each answer in a column of its kind, each appointment naming its patient',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template, Ines signed in
      // WHEN: the intakes and the appointments are read
      // THEN: six intakes with typed answers, four appointments each naming its patient
      await expectTwoLinkedTables(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-016: DAT-02 · the template works out each patient age from the date of birth, in an Age column of the intakes',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the intakes, which carry an Age formula over the date of birth
      // WHEN: they are read
      // THEN: each one's age, in years
      await expectAgeComputed(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-DAT-REGRESSION: the tables and their columns hold what the template declares',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-CLIENT-INTAKE-015: two linked tables', async () => {
        await expectTwoLinkedTables(page, app.url())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-016: the age worked out', async () => {
        await expectAgeComputed(page, app.url())
      })
    }
  )
})
