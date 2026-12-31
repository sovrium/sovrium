/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  INES,
  NOOR,
  TOMAS,
  apiAs,
  dataGrid,
  islandReady,
  listRecords,
  openRowDrawer,
  recordRows,
  signIn,
  useSeededTemplate,
} from './brightwell'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the client-intake template: working as a team (area COL)
 *
 * Source: docs/user-stories/template-apps/client-intake/stories.md (US-TEMPLATE-CLIENT-INTAKE-008)
 * Rows: docs/user-stories/template-apps/client-intake/stories.md, COL-01 and COL-02
 *
 * Every criterion asserts what the template does, and the regression replays them all.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-CLIENT-INTAKE-078 — COL-02 */
async function expectMemberSharesTheInbox(page: Page, url: string): Promise<void> {
  // Tomas, a member, reads every intake and every visit
  const tomas = await apiAs(url, TOMAS)
  try {
    expect(await listRecords(tomas, url, 'patient_intake_responses')).toHaveLength(6)
    expect(await listRecords(tomas, url, 'appointments')).toHaveLength(4)
  } finally {
    await tomas.dispose()
  }
  // And works the same review queue as the admin
  await signIn(page, url, TOMAS)
  await page.goto(`${url}/review`)
  await expect(recordRows(dataGrid(page))).toHaveCount(4)
}

/** APP-TEMPLATE-CLIENT-INTAKE-108 — COL-02 */
async function expectReadOnlyReceptionist(page: Page, url: string): Promise<void> {
  const noor = await apiAs(url, NOOR)
  try {
    // Noor, the receptionist, reads every intake and every visit
    const intakes = await listRecords(noor, url, 'patient_intake_responses')
    expect(intakes).toHaveLength(6)
    const visits = await listRecords(noor, url, 'appointments')
    expect(visits).toHaveLength(4)
    // But no clinical answer: those columns are not in what she is answered
    for (const clinical of [
      'symptoms',
      'pain_level',
      'pain_band',
      'medications',
      'allergies',
      'goals',
      'review_note',
      'intake_pdf',
      'reply',
    ]) {
      expect(
        intakes.some((r) => clinical in r.fields),
        clinical
      ).toBe(false)
    }
    expect(intakes.some((r) => r.fields['full_name'] === 'Ruth Okonkwo')).toBe(true)
    // Nor the practitioners' notes on a visit, nor its summary
    for (const clinical of ['notes', 'visit_summary']) {
      expect(
        visits.some((r) => clinical in r.fields),
        clinical
      ).toBe(false)
    }
    // She reads who works at the practice
    expect(await listRecords(noor, url, 'team_members')).toHaveLength(4)
    // And works her call-back list: she reads every request and ticks one Called
    const callBacks = await listRecords(noor, url, 'quick_intake_responses')
    expect(callBacks).toHaveLength(3)
    const grace = callBacks.find((r) => r.fields['full_name'] === 'Grace Fielding')
    expect(grace?.fields['called']).toBe(false)
    const ticked = await noor.patch(
      `${url}/api/tables/quick_intake_responses/records/${grace?.id}`,
      { data: { fields: { called: true } } }
    )
    expect(ticked.ok()).toBe(true)
    const restored = await noor.patch(
      `${url}/api/tables/quick_intake_responses/records/${grace?.id}`,
      { data: { fields: { called: false } } }
    )
    expect(restored.ok()).toBe(true)
    // The tables that are not hers do not exist to her: the patients' emergency contacts, the
    // team's tasks and room checks, the incident reports and the sports clinic sign-ups
    for (const table of [
      'emergency_contacts',
      'tasks',
      'assignments',
      'incident_reports',
      'room_checks',
      'sports_clinic_signups',
    ]) {
      expect((await noor.get(`${url}/api/tables/${table}/records`)).status(), table).toBe(404)
    }
    // She changes no intake
    const ruth = intakes.find((r) => r.fields['full_name'] === 'Ruth Okonkwo')
    expect(ruth).toBeDefined()
    const attempt = await noor.patch(
      `${url}/api/tables/patient_intake_responses/records/${ruth?.id}`,
      { data: { fields: { status: 'Approved' } } }
    )
    expect(attempt.status()).toBeGreaterThanOrEqual(400)
    expect(attempt.status()).toBeLessThan(500)
    const after = (await listRecords(noor, url, 'patient_intake_responses')).find(
      (r) => r.id === ruth?.id
    )
    expect(after?.fields['status']).toBe(ruth?.fields['status'])
    // And writes no visit: she neither books one nor moves one
    const booked = await noor.post(`${url}/api/tables/appointments/records`, {
      data: { fields: { patient_name: 'Ruth Okonkwo', starts_at: '2026-11-20T09:00:00Z' } },
    })
    expect(booked.status()).toBeGreaterThanOrEqual(400)
    expect(booked.status()).toBeLessThan(500)
    expect(await listRecords(noor, url, 'appointments')).toHaveLength(4)
    const visit = visits[0]
    const moved = await noor.patch(`${url}/api/tables/appointments/records/${visit?.id}`, {
      data: { fields: { room: visit?.fields['room'] === 'Gym' ? 'Room 1' : 'Gym' } },
    })
    expect(moved.status()).toBeGreaterThanOrEqual(400)
    expect(moved.status()).toBeLessThan(500)
    // Nor reads or writes the team's comments on an intake
    const thread = await noor.get(
      `${url}/api/tables/patient_intake_responses/records/${ruth?.id}/comments`
    )
    expect(thread.status()).toBe(404)
    const commented = await noor.post(
      `${url}/api/tables/patient_intake_responses/records/${ruth?.id}/comments`,
      { data: { content: 'Called her back about parking.' } }
    )
    expect(commented.status()).toBeGreaterThanOrEqual(400)
    expect(commented.status()).toBeLessThan(500)
  } finally {
    await noor.dispose()
  }
  // She has pages of her own: the visits, on a list and a calendar, her call-backs, the patients
  // and her account; the review queue is not one of them
  await signIn(page, url, NOOR)
  for (const path of [
    '/appointments',
    '/appointments/calendar',
    '/call-backs',
    '/patient_intake_responses',
    '/account',
  ]) {
    expect((await page.goto(`${url}${path}`))?.status(), path).toBe(200)
  }
  expect((await page.request.get(`${url}/review`, { maxRedirects: 0 })).status()).not.toBe(200)
  // She opens an intake beside the list, with no way to decide on it and no team comments
  await page.goto(`${url}/patient_intake_responses`)
  const drawer = await openRowDrawer(page, 'full_name', 'Ruth Okonkwo')
  for (const decision of ['Approve', 'Decline', 'Edit']) {
    await expect(drawer.getByRole('button', { name: decision, exact: true }), decision).toHaveCount(
      0
    )
  }
  await expect(drawer.getByRole('tab', { name: /^Comments/ })).toHaveCount(0)
}

/** APP-TEMPLATE-CLIENT-INTAKE-079 — COL-01 */
async function expectIntakeComments(page: Page, url: string): Promise<void> {
  await signIn(page, url, INES)
  await page.goto(`${url}/patient_intake_responses`)
  const drawer = await openRowDrawer(page, 'full_name', 'Ruth Okonkwo')
  // The drawer's Comments tab, where the team discusses the intake
  await drawer.getByRole('tab', { name: /^Comments/ }).click()
  // A comment on the intake, a teammate mentioned
  await islandReady(page, 'comments')
  const composer = drawer.getByRole('textbox', { name: 'Write a comment' })
  await composer.fill('@Amara can you call her about the surgery date?')
  await drawer.getByRole('button', { name: 'Submit comment' }).click()
  await expect(drawer).toContainText('can you call her about the surgery date?')
}

test.describe('US-TEMPLATE-CLIENT-INTAKE-008: Working as a team', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-078: COL-02 · a member reads every intake and every visit, and works the same review queue as the admin',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Tomas, a member
      // WHEN: he lists the intakes and the visits, and opens To review
      // THEN: six intakes, four visits, and the four intakes to decide
      await expectMemberSharesTheInbox(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-079: COL-01 · the template adds comments to the intake drawer, with a teammate mentioned',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the intake drawer, which holds a comment thread
      // WHEN: Ines mentions Amara on Ruth Okonkwo's intake
      // THEN: the comment shows in the drawer
      await expectIntakeComments(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-108: COL-02 · the template gives the front desk a read-only seat: Noor Haddad, receptionist, reads every intake and every visit without their clinical answers, and the staff directory, works her call-back list, reads none of the emergency contacts, tasks, assignments, incident reports, room checks, sports sign-ups or team comments, changes no intake or visit, and is offered no decision in an intake',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares a receptionist role reading the intakes (clinical columns behind field rules read: [admin, member]), the visits (notes and summary likewise), the staff directory and the call-backs, which she also updates; the other tables, the comments and the review queue closed to her; and seeds Noor Haddad
      // WHEN: Noor lists every table, ticks a call-back, tries to approve an intake, book and move a visit and comment on Ruth Okonkwo's intake, then opens her pages and an intake
      // THEN: six intakes and four visits without clinical columns, four team members, three call-backs, one ticked and put back; 404 on the six other tables and on the comment thread; every write refused; her five pages open and the review queue does not; no Approve, Decline, Edit or Comments in the drawer
      await expectReadOnlyReceptionist(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-COL-REGRESSION: the team shares the intakes as the template allows it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-CLIENT-INTAKE-078: a shared inbox', async () => {
        await expectMemberSharesTheInbox(page, app.url())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-079: comments on an intake', async () => {
        await expectIntakeComments(page, app.url())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-108: the front desk read-only seat', async () => {
        await expectReadOnlyReceptionist(page, app.url())
      })
    }
  )
})
