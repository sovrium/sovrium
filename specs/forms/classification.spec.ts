/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for a Form's Classification Label
 *
 * User Story: US-FORMS-CLASSIFICATION
 * Source: docs/user-stories/as-developer/forms/classification.md
 * Schema: src/domain/models/app/forms/classification.ts (`classification`)
 * Decision: DEC-1546 points 5 to 9
 *
 * A form may carry a classification label (Confidential, Internal…) and a
 * sentence beside it. The respondent reads it wherever she answers the form:
 * its own page, its `path`, `?embed=true`, a page placing it, the launcher's
 * frame. Each answer the form accepts keeps the label, in the app's default
 * language, on the submission ledger, and in a column of the form's table
 * when `classification.column` names one.
 */

test.use({ serverMode: 'inprocess' })

const reportsTable = {
  id: 1,
  name: 'incident_reports',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    { id: 2, name: 'what_happened', type: 'long-text' as const, required: true },
    { id: 3, name: 'classification', type: 'single-line-text' as const },
  ],
}

const CONFIDENTIAL = 'Confidential'
const HANDLING = 'Answers are read by the people team only and deleted after a year.'

type FormEncoded = NonNullable<AppEncoded['forms']>[number]

/** The people team's incident report, and a suggestion box carrying no label. */
const peopleApp = (report: Partial<FormEncoded> = {}): AppEncoded => ({
  name: 'people-team',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [reportsTable],
  forms: [
    {
      id: 1,
      name: 'incident-report',
      title: 'Report an incident',
      path: '/report-incident',
      submitTo: { table: 'incident_reports' },
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Your email', required: true },
        {
          kind: 'table-field' as const,
          column: 'what_happened',
          label: 'What happened?',
          required: true,
        },
      ],
      classification: { label: CONFIDENTIAL, description: HANDLING },
      ...report,
    },
    {
      id: 2,
      name: 'suggestion-box',
      title: 'Suggest an improvement',
      submitTo: { table: 'incident_reports' },
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Your email', required: true },
        { kind: 'table-field' as const, column: 'what_happened', label: 'Your idea' },
      ],
    },
  ],
})

const REPORT = {
  email: 'noor.haddad@example.org',
  what_happened: 'A fire door on the third floor was propped open all afternoon.',
}

/** The label's region on a page or in a frame. */
const labelOf = (on: Pick<Page, 'getByRole'>) =>
  on.getByRole('complementary', { name: 'Classification' })

test.describe('US-FORMS-CLASSIFICATION: a classification label on a form', () => {
  test(
    'APP-FORMS-CLASSIFICATION-001: the form’s own page, at its canonical address, at its path and with ?embed=true, shows the label and its sentence in a region named Classification above the first question, and a form without one shows no such region',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the incident report, classified Confidential
      await startServerWithSchema(peopleApp())

      // WHEN: it is opened at each of its addresses
      for (const address of [
        '/forms/incident-report',
        '/report-incident',
        '/forms/incident-report?embed=true',
      ]) {
        await page.goto(address)

        // THEN: the region says the label and the sentence
        const label = labelOf(page)
        await expect(label, address).toBeVisible()
        await expect(label, address).toContainText(CONFIDENTIAL)
        await expect(label, address).toContainText(HANDLING)

        // AND: it comes before the first question
        const before = await page.evaluate(() => {
          const region = document.querySelector('[aria-label="Classification"]')
          const first = document.querySelector('[name="email"]')
          return region !== null && first !== null
            ? (region.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
            : false
        })
        expect(before, address).toBe(true)
      }

      // WHEN (control): the suggestion box, which carries no label, is opened
      await page.goto('/forms/suggestion-box')

      // THEN: it is drawn, without a classification region
      await expect(page.getByLabel('Your idea')).toBeVisible()
      await expect(labelOf(page)).toHaveCount(0)
    }
  )

  test(
    'APP-FORMS-CLASSIFICATION-002: a page placing the form with formRef, and the frame the launcher opens on another site, show the label and its sentence inside the form',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the incident report placed on the intranet's safety page and open
      // to the launcher from the staff portal
      const portal = 'http://127.0.0.1:4796'
      const { url } = await startServerWithSchema(
        {
          ...peopleApp({ embed: { enabled: true } }),
          pages: [
            {
              name: 'safety',
              path: '/safety',
              components: [
                { type: 'text' as const, element: 'h1' as const, content: 'Workplace safety' },
                { type: 'form' as const, formRef: 'incident-report' },
              ],
            },
          ],
        },
        { mode: 'spawn', env: { SOVRIUM_FORM_EMBED_ORIGINS: portal } }
      )

      // WHEN: the safety page is opened
      await page.goto('/safety')

      // THEN: the placed form shows the label and its sentence
      const placed = page.locator('form', { has: page.getByLabel('What happened?') })
      await expect(placed.getByRole('complementary', { name: 'Classification' })).toContainText(
        CONFIDENTIAL
      )
      await expect(placed.getByRole('complementary', { name: 'Classification' })).toContainText(
        HANDLING
      )

      // WHEN: the staff portal opens the report with the launcher
      await page.route(`${portal}/**`, (route) =>
        route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Staff portal</title></head>
<body><h1>Staff portal</h1>
<button data-sovrium-form="incident-report" data-sovrium-mode="popup">Report an incident</button>
<script src="${url}/forms/embed.js"></script></body></html>`,
        })
      )
      await page.goto(`${portal}/home`)
      await page.getByRole('button', { name: 'Report an incident' }).click()

      // THEN: the frame shows the label and its sentence
      const framed = page.frameLocator('iframe[data-sovrium-embed-mode="popup"]')
      await expect(labelOf(framed)).toContainText(CONFIDENTIAL)
      await expect(labelOf(framed)).toContainText(HANDLING)
    }
  )

  test(
    'APP-FORMS-CLASSIFICATION-003: a label and a sentence given as translation keys are read in the respondent’s language, while the answer keeps the label in the app’s default language',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the incident report in English and French, its label and sentence translated
      await startServerWithSchema(
        {
          ...peopleApp({
            classification: {
              label: '$t:reportLabel',
              description: '$t:reportHandling',
              column: 'classification',
            },
          }),
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
            ],
            translations: {
              en: { reportLabel: CONFIDENTIAL, reportHandling: HANDLING },
              fr: {
                reportLabel: 'Confidentiel',
                reportHandling: 'Les réponses ne sont lues que par l’équipe RH.',
              },
            },
          },
        },
        { freshDatabase: true }
      )

      // WHEN: a respondent opens the form in French
      await page.goto('/forms/incident-report?lang=fr')

      // THEN: she reads the label and the sentence in French
      await expect(labelOf(page)).toContainText('Confidentiel')
      await expect(labelOf(page)).toContainText('Les réponses ne sont lues que par l’équipe RH.')
      await expect(labelOf(page)).not.toContainText(CONFIDENTIAL)

      // WHEN: she sends her report from the French page
      await page.getByLabel('Your email').fill(REPORT.email)
      await page.getByLabel('What happened?').fill(REPORT.what_happened)
      await page.getByRole('button', { name: /Envoyer|Submit/ }).click()

      // THEN: the row and the ledger keep the label in English, the app's default
      await expect
        .poll(async () => (await executeQuery('SELECT classification FROM incident_reports')).rows)
        .toEqual([{ classification: CONFIDENTIAL }])
      expect(
        (
          await executeQuery(
            `SELECT classification FROM system.form_submissions WHERE form_name = 'incident-report'`
          )
        ).rows
      ).toEqual([{ classification: CONFIDENTIAL }])
    }
  )

  test(
    'APP-FORMS-CLASSIFICATION-004: each submission keeps the label the form carried when it was accepted: the console’s submission list and the CSV export carry it, and a submission accepted before the label was declared carries none',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the incident report before it was classified
      const { classification: _label, ...unlabelled } = peopleApp().forms![0]!
      await startServerWithSchema(
        { ...peopleApp(), forms: [unlabelled, peopleApp().forms![1]!] },
        { freshDatabase: true }
      )

      // WHEN: a first report is sent
      const early = await request.post('/api/forms/incident-report/submissions', {
        data: { ...REPORT, email: 'early.reporter@example.org' },
      })
      expect(early.status()).toBe(201)

      // AND: the form is classified Confidential on the same data, and a second report is sent
      await startServerWithSchema(peopleApp())
      const late = await request.post('/api/forms/incident-report/submissions', { data: REPORT })
      expect(late.status()).toBe(201)

      // WHEN: an administrator lists the submissions
      await createAuthenticatedAdmin()
      const listed = await request.get('/api/admin/forms/incident-report/submissions')
      expect(listed.status()).toBe(200)
      const items = ((await listed.json()) as { items: { classification?: string }[] }).items

      // THEN: the late one carries the label, and the early one none
      expect(items.map((item) => item.classification ?? null).sort()).toEqual([CONFIDENTIAL, null])

      // WHEN: she exports them as CSV
      const exported = await request.get(
        '/api/admin/forms/incident-report/submissions/export?format=csv'
      )
      expect(exported.status()).toBe(200)
      const [header, ...rows] = (await exported.text()).trim().split(/\r?\n/)

      // THEN: a classification column holds the label on one row, empty on the other
      const column = header!.split(',').indexOf('classification')
      expect(column).toBeGreaterThanOrEqual(0)
      expect(rows.map((row) => row.split(',')[column] ?? '').sort()).toEqual(['', CONFIDENTIAL])
    }
  )

  test(
    'APP-FORMS-CLASSIFICATION-005: with classification.column, the server writes the label into that column of each row the form writes, and a value the client sends for it is ignored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the incident report writing its label into the classification column
      await startServerWithSchema(
        peopleApp({
          classification: { label: CONFIDENTIAL, description: HANDLING, column: 'classification' },
        }),
        { freshDatabase: true }
      )

      // WHEN: a client sends a report claiming it is public
      const sent = await request.post('/api/forms/incident-report/submissions', {
        data: { ...REPORT, classification: 'Public' },
      })
      expect(sent.status()).toBe(201)

      // AND (control): the suggestion box, unclassified, writes the same table
      await request.post('/api/forms/suggestion-box/submissions', {
        data: { email: 'idea@example.org', what_happened: 'A bike shelter by the car park.' },
      })

      // THEN: the report's row holds the label the server wrote, and the
      // suggestion's row holds none
      expect(
        (await executeQuery('SELECT email, classification FROM incident_reports ORDER BY id')).rows
      ).toEqual([
        { email: REPORT.email, classification: CONFIDENTIAL },
        { email: 'idea@example.org', classification: null },
      ])
    }
  )

  test(
    'APP-FORMS-CLASSIFICATION-006: the console’s form read carries the label and its sentence in the caller’s console language',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the incident report, classified, and an administrator
      await startServerWithSchema(peopleApp())
      await createAuthenticatedAdmin()

      // WHEN: she reads the form, and the unclassified suggestion box
      const report = await request.get('/api/admin/forms/incident-report')
      const box = await request.get('/api/admin/forms/suggestion-box')

      // THEN: the report carries its label and sentence
      expect(report.status()).toBe(200)
      expect(((await report.json()) as { classification?: unknown }).classification).toEqual({
        label: CONFIDENTIAL,
        description: HANDLING,
      })

      // AND (control): the suggestion box carries none
      expect(box.status()).toBe(200)
      expect(((await box.json()) as { classification?: unknown }).classification).toBeUndefined()
    }
  )

  test(
    'APP-FORMS-CLASSIFICATION-007: a classification column that is not a single-line text column of the form’s table, one a question writes, or one on a form writing no table is refused when the config is read, naming the form and the column',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the label written each a wrong way
      const report = peopleApp().forms![0]!
      const wrong: ReadonlyArray<readonly [AppEncoded, RegExp]> = [
        [
          peopleApp({ classification: { label: CONFIDENTIAL, column: 'severity' } }),
          /incident-report[\s\S]*severity/,
        ],
        [
          peopleApp({ classification: { label: CONFIDENTIAL, column: 'what_happened' } }),
          /incident-report[\s\S]*what_happened/,
        ],
        [
          peopleApp({ classification: { label: CONFIDENTIAL, column: 'email' } }),
          /incident-report[\s\S]*email/,
        ],
        [
          {
            ...peopleApp(),
            automations: [
              {
                name: 'triage',
                trigger: { type: 'form' as const, form: 'incident-report' },
                actions: [
                  {
                    name: 'log',
                    type: 'record' as const,
                    operator: 'create' as const,
                    props: {
                      table: 'incident_reports',
                      data: { email: '{{trigger.data.email}}', what_happened: 'Sent for triage' },
                    },
                  },
                ],
              },
            ],
            forms: [
              {
                ...report,
                submitTo: { automation: 'triage' },
                fields: [
                  { kind: 'standalone' as const, name: 'email', inputType: 'email' as const },
                ],
                classification: { label: CONFIDENTIAL, column: 'classification' },
              },
            ],
          },
          /incident-report[\s\S]*classification/,
        ],
      ]

      // WHEN: each is read
      // THEN: each is refused, naming the form and the column
      for (const [app, message] of wrong)
        await expect(startServerWithSchema(app)).rejects.toThrow(message)

      // AND (control): the label written into its text column boots
      await startServerWithSchema(
        peopleApp({ classification: { label: CONFIDENTIAL, column: 'classification' } })
      )
    }
  )

  test(
    'APP-FORMS-CLASSIFICATION-008: a label and a sentence holding markup are shown as text, and no element of them is created or run',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the incident report, its sentence holding markup
      await startServerWithSchema(
        peopleApp({
          classification: {
            label: 'Internal <i id="slanted">only</i>',
            description: 'Read by HR.<img id="pixel" src="/x.png" onerror="window.__labelled = 1">',
          },
        })
      )

      // WHEN: the form is opened
      await page.goto('/forms/incident-report')

      // THEN: the label and the sentence read as written, tags included
      await expect(labelOf(page)).toContainText('Internal <i id="slanted">only</i>')
      await expect(labelOf(page)).toContainText('Read by HR.<img id="pixel"')

      // AND: no element of them was created, and nothing ran
      await expect(page.locator('#slanted')).toHaveCount(0)
      await expect(page.locator('#pixel')).toHaveCount(0)
      expect(await page.evaluate(() => (window as { __labelled?: number }).__labelled)).toBe(
        undefined
      )
    }
  )

  // The file's ONE @regression test.
  test(
    'APP-FORMS-CLASSIFICATION-REGRESSION: the people team classifies its incident report, every respondent reads the label, and each answer keeps it',
    { tag: ['@regression', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      await test.step('APP-FORMS-CLASSIFICATION-007: a misplaced classification column is refused', async () => {
        await expect(
          startServerWithSchema(
            peopleApp({ classification: { label: CONFIDENTIAL, column: 'what_happened' } })
          )
        ).rejects.toThrow(/incident-report[\s\S]*what_happened/)
      })

      // One boot serves the rest: the label written into its column, placed on a page
      await startServerWithSchema(
        {
          ...peopleApp({
            classification: {
              label: CONFIDENTIAL,
              description: HANDLING,
              column: 'classification',
            },
          }),
          pages: [
            {
              name: 'safety',
              path: '/safety',
              components: [{ type: 'form' as const, formRef: 'incident-report' }],
            },
          ],
        },
        { freshDatabase: true }
      )

      await test.step('APP-FORMS-CLASSIFICATION-001: the form’s own page shows the label', async () => {
        await page.goto('/report-incident')
        await expect(labelOf(page)).toContainText(CONFIDENTIAL)
        await expect(labelOf(page)).toContainText(HANDLING)
        await page.goto('/forms/suggestion-box')
        await expect(labelOf(page)).toHaveCount(0)
      })

      await test.step('APP-FORMS-CLASSIFICATION-002: a page placing the form shows the label', async () => {
        await page.goto('/safety')
        await expect(labelOf(page)).toContainText(CONFIDENTIAL)
      })

      await test.step('APP-FORMS-CLASSIFICATION-005: the server writes the label into its column', async () => {
        await request.post('/api/forms/incident-report/submissions', {
          data: { ...REPORT, classification: 'Public' },
        })
        expect((await executeQuery('SELECT classification FROM incident_reports')).rows).toEqual([
          { classification: CONFIDENTIAL },
        ])
      })

      await test.step('APP-FORMS-CLASSIFICATION-004, APP-FORMS-CLASSIFICATION-006: the console reads the label on the form and on each submission', async () => {
        await createAuthenticatedAdmin()
        const listed = await request.get('/api/admin/forms/incident-report/submissions')
        const items = ((await listed.json()) as { items: { classification?: string }[] }).items
        expect(items.map((item) => item.classification)).toEqual([CONFIDENTIAL])
        const form = await request.get('/api/admin/forms/incident-report')
        expect(
          ((await form.json()) as { classification?: { label: string } }).classification?.label
        ).toBe(CONFIDENTIAL)
      })

      // One boot: the report's label translated, the suggestion box's holding markup.
      await test.step('APP-FORMS-CLASSIFICATION-003: a translated label is read in her language and kept in the default one', async () => {
        const app = peopleApp({
          classification: { label: '$t:reportLabel', column: 'classification' },
        })
        await startServerWithSchema(
          {
            ...app,
            forms: [
              app.forms![0]!,
              {
                ...app.forms![1]!,
                classification: {
                  label: 'Internal <i id="slanted">only</i>',
                  description:
                    'Read by HR.<img id="pixel" src="/x.png" onerror="window.__labelled = 1">',
                },
              },
            ],
            languages: {
              default: 'en',
              supported: [
                { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
                { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
              ],
              translations: {
                en: { reportLabel: CONFIDENTIAL },
                fr: { reportLabel: 'Confidentiel' },
              },
            },
          },
          { freshDatabase: true }
        )
        await page.goto('/forms/incident-report?lang=fr')
        await expect(labelOf(page)).toContainText('Confidentiel')
        await page.getByLabel('Your email').fill(REPORT.email)
        await page.getByLabel('What happened?').fill(REPORT.what_happened)
        await page.getByRole('button', { name: /Envoyer|Submit/ }).click()
        await expect
          .poll(
            async () => (await executeQuery('SELECT classification FROM incident_reports')).rows
          )
          .toEqual([{ classification: CONFIDENTIAL }])
      })

      await test.step('APP-FORMS-CLASSIFICATION-008: a label holding markup is shown as text', async () => {
        await page.goto('/forms/suggestion-box')
        await expect(labelOf(page)).toContainText('Internal <i id="slanted">only</i>')
        await expect(page.locator('#slanted')).toHaveCount(0)
        await expect(page.locator('#pixel')).toHaveCount(0)
      })
    }
  )
})
