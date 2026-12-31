/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  INES,
  INTAKE,
  TOMAS,
  asStranger,
  createRecord,
  dataGrid,
  intakeFields,
  islandReady,
  listRecords,
  openedDrawer,
  openRowDrawer,
  recordBy,
  removeIntakesOf,
  restoreIntake,
  signIn,
  useSeededTemplate,
} from './brightwell'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the client-intake template: reading and editing intakes (area REC)
 *
 * Source: docs/user-stories/template-apps/client-intake/stories.md (US-TEMPLATE-CLIENT-INTAKE-004)
 * Rows: docs/user-stories/template-apps/client-intake/stories.md, REC-01 to REC-06
 *
 * Every criterion asserts what the template does, and the regression replays them all. No mail
 * server is set: an email is read from the server log.
 */

const WCAG_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

/** Open an intake's drawer from All intakes. */
async function openIntake(page: Page, url: string, name: string) {
  await page.goto(`${url}/patient_intake_responses`)
  return openRowDrawer(page, 'full_name', name)
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-CLIENT-INTAKE-024 — REC-01 */
async function expectIntakeReadInADrawer(page: Page, url: string): Promise<void> {
  const drawer = await openIntake(page, url, 'Leila Haddad')
  // Every answer the patient gave, read beside the list, none of them editable there
  for (const label of ['Date of birth', 'Reason for visit', 'Pain level', 'Allergies', 'Goals']) {
    await expect(drawer, label).toContainText(label)
  }
  await expect(drawer).toContainText('Physiotherapy')
  await expect(drawer.locator('input[name="full_name"], textarea[name="allergies"]')).toHaveCount(0)
  await expect(page).toHaveURL(/[?&]record=/)
}

/** APP-TEMPLATE-CLIENT-INTAKE-025 — REC-02 */
async function expectIntakeEdited(page: Page, url: string): Promise<void> {
  const felix = await recordBy(page.request, url, 'patient_intake_responses', [
    'full_name',
    'Felix Brandt',
  ])
  try {
    const drawer = await openIntake(page, url, 'Felix Brandt')
    // Edit reopens the intake as a form, and a corrected answer is saved
    await drawer.getByRole('button', { name: 'Edit', exact: true }).click()
    const form = openedDrawer(page)
    await expect(form).toContainText('Edit intake')
    await form.locator('[name="allergies"]').fill('Penicillin')
    await form.getByRole('button', { name: 'Save', exact: true }).click()
    await expect
      .poll(async () => {
        const now = await recordBy(page.request, url, 'patient_intake_responses', [
          'full_name',
          'Felix Brandt',
        ])
        return now.fields['allergies']
      })
      .toBe('Penicillin')
  } finally {
    await restoreIntake(page.request, url, felix.id, {
      allergies: felix.fields['allergies'] ?? null,
    })
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-026 — REC-05 */
async function expectIntakesImported(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/patient_intake_responses`)
  // The cookie notice asks once, on any page, until it is answered: Ines answers it first
  const notice = page.locator('[data-consent-banner]')
  if (await notice.isVisible()) {
    await notice.getByRole('button', { name: 'Refuse all' }).click()
    await expect(notice).toBeHidden()
  }
  await islandReady(page, 'open-import')
  await page
    .getByRole('group', { name: 'Intake controls' })
    .getByRole('button', { name: 'Import CSV' })
    .click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'paper-intakes.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'full_name,date_of_birth,email,phone,reason,status\n' +
        'Tobias Lund,1979-02-11,tobias.lund@mailbox.example,+442079460190,Back and neck pain,Waiting for review\n' +
        'Grace Adeyemi,1995-09-30,grace.adeyemi@mailbox.example,+442079460191,Physiotherapy,Waiting for review\n'
    ),
  })
  // Three steps: the file, its columns, a check; then the import itself
  await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  await dialog
    .getByRole('button', { name: /^import/i })
    .last()
    .click()
  try {
    await expect
      .poll(async () => (await listRecords(page.request, url, 'patient_intake_responses')).length, {
        timeout: 20_000,
      })
      .toBe(8)
    const tobias = await recordBy(page.request, url, 'patient_intake_responses', [
      'full_name',
      'Tobias Lund',
    ])
    expect(tobias.fields['reason']).toBe('Back and neck pain')
  } finally {
    for (const row of await listRecords(page.request, url, 'patient_intake_responses')) {
      if (['Tobias Lund', 'Grace Adeyemi'].includes(String(row.fields['full_name']))) {
        await page.request.delete(`${url}/api/tables/patient_intake_responses/records/${row.id}`)
      }
    }
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-027 — REC-06 */
async function expectAccessibleIntake(browser: Browser, url: string): Promise<void> {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${INTAKE}`)
    await expect(page.locator('[data-step="about-you"][data-step-active="true"]')).toBeVisible()
    const results = await new AxeBuilder({ page }).withTags(WCAG_AA_TAGS).analyze()
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])
  })
}

/** APP-TEMPLATE-CLIENT-INTAKE-028 — REC-03 */
async function expectIntakePdfAndPrint(page: Page, url: string): Promise<void> {
  const email = 'mei.lin@mailbox.example'
  try {
    // A new intake is saved as a PDF by the template's automation, attached to the intake
    const added = await createRecord(
      page.request,
      url,
      'patient_intake_responses',
      intakeFields(email, { full_name: 'Mei Lin' })
    )
    await expect
      .poll(
        async () =>
          JSON.stringify(
            (await listRecords(page.request, url, 'patient_intake_responses')).find(
              (r) => r.id === added.id
            )?.fields['intake_pdf'] ?? ''
          ),
        { timeout: 30_000 }
      )
      .toContain('.pdf')
    // Its drawer offers the file under Intake PDF, a link to a PDF
    const drawer = await openIntake(page, url, 'Mei Lin')
    await expect(drawer).toContainText('Intake PDF')
    const href = await drawer.locator('a[href*=".pdf"]').first().getAttribute('href')
    expect(href).not.toBeNull()
    const file = await page.request.get(new URL(href ?? '', url).toString())
    expect(file.status()).toBe(200)
    expect(file.headers()['content-type'] ?? '').toContain('application/pdf')
  } finally {
    await removeIntakesOf(page.request, url, email)
  }
  // And Print intakes, in the page header's Intake actions, opens the print document of the
  // intakes, one per page
  await page.goto(`${url}/patient_intake_responses`)
  const opened = page.context().waitForEvent('page')
  // An openPrint control is drawn as a link that opens a new tab
  await page
    .getByRole('group', { name: 'Intake actions' })
    .getByRole('link', { name: /^Print intakes/ })
    .click()
  const sheet = await opened
  await sheet.waitForLoadState()
  expect(new URL(sheet.url()).pathname).toBe('/api/tables/patient_intake_responses/print')
  await expect(sheet.locator('body')).toContainText('Leila Haddad')
  await expect(sheet.locator('body')).toContainText('Reason for visit')
  await sheet.close()
  // And one intake has a page of its own whose Print this intake prints it alone
  const leila = await recordBy(page.request, url, 'patient_intake_responses', [
    'full_name',
    'Leila Haddad',
  ])
  await page.addInitScript(() => {
    const calls: number[] = []
    Object.assign(window, { __printCalls: calls })
    window.print = () => {
      calls.push(1)
    }
  })
  await page.goto(`${url}/intakes/${leila.id}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Leila Haddad' })).toBeVisible()
  // Pressed again only if a press landed before the page could answer it
  const printed = (): Promise<number> =>
    page.evaluate(
      () => (window as unknown as { __printCalls?: number[] }).__printCalls?.length ?? 0
    )
  await expect(async () => {
    if ((await printed()) === 0) {
      await page.getByRole('button', { name: 'Print this intake', exact: true }).click()
    }
    expect(await printed()).toBeGreaterThan(0)
  }).toPass({ timeout: 30_000 })
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByText('Physiotherapy').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Print this intake', exact: true })).toBeHidden()
  await page.emulateMedia({ media: 'screen' })
}

/** APP-TEMPLATE-CLIENT-INTAKE-110 — REC-01 */
async function expectReadAndUnread(page: Page, browser: Browser, url: string): Promise<void> {
  const email = 'bruno.costa@mailbox.example'
  try {
    // A new intake arrives: it is unread to every teammate
    const added = await createRecord(
      page.request,
      url,
      'patient_intake_responses',
      intakeFields(email, { full_name: 'Bruno Costa' })
    )
    // Each reader's own state rides on the intake as she reads it, beside its fields
    const unreadTo = async (reader: Page): Promise<unknown> => {
      const read = await reader.request.get(
        `${url}/api/tables/patient_intake_responses/records/${added.id}`
      )
      return ((await read.json()) as { readonly fields?: { readonly unread?: unknown } }).fields
        ?.unread
    }
    const teammate = await browser.newContext()
    try {
      const tomas = await teammate.newPage()
      await signIn(tomas, url, TOMAS)
      expect(await unreadTo(tomas)).toBe(true)
      // Tomas sees its row marked unread in All intakes, and opens it beside the list
      await tomas.goto(`${url}/patient_intake_responses`)
      const row = () => dataGrid(tomas).locator('tbody tr').filter({ hasText: 'Bruno Costa' })
      await expect(row()).toHaveAttribute('data-unread', 'true')
      await openRowDrawer(tomas, 'full_name', 'Bruno Costa')
      // Opening it marked it read, for him alone
      await expect.poll(() => unreadTo(tomas), { timeout: 10_000 }).toBe(false)
      await tomas.keyboard.press('Escape')
      await tomas.reload()
      await expect(row()).not.toHaveAttribute('data-unread', 'true')
      expect(await unreadTo(page)).toBe(true)
      // And he may mark it unread again, to come back to it
      const undone = await tomas.request.delete(
        `${url}/api/tables/patient_intake_responses/records/${added.id}/read`
      )
      expect(undone.status()).toBe(200)
      expect(await unreadTo(tomas)).toBe(true)
    } finally {
      await teammate.close()
    }
  } finally {
    await removeIntakesOf(page.request, url, email)
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-029 — REC-04 */
async function expectReplyToPatient(page: Page, url: string, output: () => string): Promise<void> {
  const drawer = await openIntake(page, url, 'Ruth Okonkwo')
  // Reply by email writes to the patient from the intake
  await drawer.getByRole('button', { name: 'Reply by email' }).click()
  const ruth = await recordBy(page.request, url, 'patient_intake_responses', [
    'full_name',
    'Ruth Okonkwo',
  ])
  await expect
    .poll(() => output().includes(`To: ${String(ruth.fields['email'])}`), { timeout: 30_000 })
    .toBe(true)
  expect(output()).toContain('Subject: Your intake at Brightwell Clinic')
}

test.describe('US-TEMPLATE-CLIENT-INTAKE-004: Reading and editing intakes', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), INES)
  })

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-024: REC-01 · an intake opens read-only in a drawer beside the list, with every answer the patient gave',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the six intakes, Ines signed in
      // WHEN: she opens Leila Haddad's intake
      // THEN: her answers in a drawer, none of them editable there
      await expectIntakeReadInADrawer(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-025: REC-02 · Edit in an intake drawer reopens the intake as a form, and a corrected answer is saved',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Felix Brandt's intake
      // WHEN: Ines presses Edit, writes Penicillin as his allergy and saves
      // THEN: the intake holds the correction
      await expectIntakeEdited(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-026: REC-05 · Import CSV above the intakes adds the intakes of a file typed from paper forms',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the six intakes
      // WHEN: Ines imports a CSV of two paper intakes
      // THEN: eight intakes, the two with their answers
      await expectIntakesImported(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-027: REC-06 · the intake form passes the WCAG 2.1 AA checks',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the intake, opened by a patient
      // WHEN: the accessibility checks run on it
      // THEN: no violation
      await expectAccessibleIntake(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-028: REC-03 · the template saves each new intake as a PDF attached to it, offered in its drawer under Intake PDF, prints the intakes one per page from a Print intakes link among the Intake actions of the page header, and prints one intake from its own page at /intakes/:id',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where an automation saves each new intake as a PDF into its intake_pdf field, the page header's Intake actions hold a Print intakes link, and /intakes/:id shows one intake with a print button
      // WHEN: an intake arrives and Ines opens it, follows Print intakes in the Intake actions, then Print this intake on Leila Haddad's page
      // THEN: a PDF on the intake, served as a PDF from its drawer; the print document of the intakes in a new tab; one print of Leila's page, her answers on paper and the button off it
      await expectIntakePdfAndPrint(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-110: REC-01 · the template tracks which intakes each teammate has read: a new intake is unread, opening it beside the list marks it read for that reader alone, and it can be marked unread again',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the intakes table, which declares readTracking; a new intake; Ines and Tomas signed in
      // WHEN: Tomas reads All intakes, opens the new intake in its drawer, then marks it unread
      // THEN: the row marked unread, then read for him and still unread for Ines, then unread again
      await expectReadAndUnread(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-029: REC-04 · the template adds a Reply by email button to the intake drawer that writes to the patient',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the intake drawer, which declares a reply button
      // WHEN: Ines presses it on Ruth Okonkwo's intake
      // THEN: an email to Ruth, Your intake at Brightwell Clinic
      await expectReplyToPatient(page, app.url(), app.output)
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-REC-REGRESSION: intakes are read, edited, imported and checked as the template wires them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      const url = app.url()

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-024: read in a drawer', async () => {
        await expectIntakeReadInADrawer(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-025: edited through its form', async () => {
        await expectIntakeEdited(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-026: imported from a CSV', async () => {
        await expectIntakesImported(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-027: accessible', async () => {
        await expectAccessibleIntake(browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-029: reply by email', async () => {
        await expectReplyToPatient(page, url, app.output)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-028: the intake PDF and printing', async () => {
        await expectIntakePdfAndPrint(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-110: read and unread', async () => {
        await expectReadAndUnread(page, browser, url)
      })
    }
  )
})
