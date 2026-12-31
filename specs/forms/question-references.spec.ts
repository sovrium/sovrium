/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
  startCliWithConfigFile,
} from '@/specs/fixtures/cli'
import type { Browser, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Question References
 *
 * User Story: US-FORMS-QUESTION-REFERENCES
 *
 * A clinic asks the same allergy question at intake, at the dentist and at
 * physiotherapy. It is written once, in the intake form, and placed in the
 * two others with `kind: question-ref`. Each config here is written to a file
 * and booted by the CLI, the way an author's YAML is, and read by the same loader.
 */

const bilingual = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
  ],
  translations: {
    en: { 'question.allergies': 'Do you have any allergies?' },
    fr: { 'question.allergies': 'Avez-vous des allergies ?' },
  },
}

const visitTable = (id: number, name: string) => ({
  id,
  name,
  fields: [
    { id: 1, name: 'patient_name', type: 'single-line-text', required: true },
    { id: 2, name: 'reason', type: 'single-line-text' },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
})

/** The allergy question, as the intake form declares it. */
const allergiesQuestion = {
  kind: 'standalone',
  name: 'allergies',
  inputType: 'radio',
  label: '$t:question.allergies',
  helpText: 'Include food and medicine.',
  options: [
    { value: 'none', label: 'None' },
    { value: 'food', label: 'Food' },
    { value: 'medicine', label: 'Medicine' },
    { value: 'both', label: 'Both' },
  ],
}

/** The clinic: intake declares the question, the dental and physiotherapy forms place it. */
const clinicApp = (
  dental: Readonly<Record<string, unknown>> = {},
  extraForms: readonly unknown[] = []
) => ({
  name: 'clinic-des-tilleuls',
  languages: bilingual,
  tables: [
    visitTable(1, 'patients'),
    visitTable(2, 'dental_visits'),
    visitTable(3, 'physio_visits'),
  ],
  forms: [
    {
      id: 1,
      name: 'patient-intake',
      title: 'Patient intake',
      submitTo: { table: 'patients' },
      editAfterSubmit: { window: '7d' },
      fields: [
        { kind: 'table-field', column: 'patient_name', label: 'Full name', required: true },
        allergiesQuestion,
      ],
    },
    {
      id: 2,
      name: 'dental-visit',
      title: 'Dental visit',
      submitTo: { table: 'dental_visits' },
      editAfterSubmit: { window: '7d' },
      fields: [
        { kind: 'table-field', column: 'patient_name', label: 'Full name', required: true },
        { kind: 'question-ref', form: 'patient-intake', field: 'allergies', required: true },
        { kind: 'table-field', column: 'reason', label: 'Reason for the visit' },
      ],
      ...dental,
    },
    {
      id: 3,
      name: 'physio-visit',
      title: 'Physiotherapy visit',
      submitTo: { table: 'physio_visits' },
      editAfterSubmit: { window: '7d' },
      fields: [
        { kind: 'table-field', column: 'patient_name', label: 'Full name', required: true },
        {
          kind: 'question-ref',
          form: 'patient-intake',
          field: 'allergies',
          visibleWhen: { field: 'reason', operator: 'eq', value: 'injection' },
        },
        { kind: 'table-field', column: 'reason', label: 'Reason for the visit' },
      ],
    },
    ...extraForms,
  ],
})

/** A dental form placing `form`'s question `field`. */
const refTo = (form: string, field: string) => ({
  fields: [
    { kind: 'table-field', column: 'patient_name', label: 'Full name', required: true },
    { kind: 'question-ref', form, field },
  ],
})

/** A triage form of the clinic, declaring `fields`. */
const withHomeForm = (fields: readonly unknown[]) => ({
  id: 9,
  name: 'triage',
  title: 'Triage',
  submitTo: { table: 'patients' },
  fields,
})

interface BootedClinic {
  readonly url: string
  readonly stop: () => Promise<void>
}

/** Boot a config from a file, as an author's YAML is booted. */
const bootClinic = async (app: unknown): Promise<BootedClinic> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  const server = await startCliWithConfigFile(configPath, { port: 0 })
  return {
    url: server.url,
    stop: async () => {
      await server.cleanup()
      await cleanupTempConfigFile(configPath)
    },
  }
}

/** `sovrium validate` on a config written to a file. */
const validateClinic = async (
  app: unknown
): Promise<{ readonly exitCode: number | null; readonly output: string }> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    return { exitCode: result.exitCode, output: `${result.stdout}${result.stderr}` }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/**
 * Send an answer through the form's submissions API and read it back through
 * the edit link the answer carries: the choice is checked there only if it was
 * stored under the question's name.
 */
const expectStoredAnswer = async (
  page: Page,
  url: string,
  sent: {
    readonly form: string
    readonly data: Readonly<Record<string, string>>
    readonly choice: string
  }
): Promise<void> => {
  const { form, data, choice } = sent
  const answer = await page.request.post(`${url}/api/forms/${form}/submissions`, { data })
  expect(answer.status(), form).toBe(201)
  const { editUrl } = (await answer.json()) as { editUrl?: string }
  expect(editUrl, form).toBeDefined()
  await page.goto(new URL(editUrl ?? '/', url).toString())
  await expect(page.getByRole('radio', { name: choice })).toBeChecked()
}

/** QUESTION-REFERENCES-001: the dental form draws the intake question and stores its answer. */
const expectReferencedQuestionDrawnAndStored = async (page: Page, url: string): Promise<void> => {
  await page.goto(`${url}/forms/dental-visit`)
  const group = page.getByRole('radiogroup', { name: /Do you have any allergies\?/ })
  await expect(group).toBeVisible()
  await expect(page.getByText('Include food and medicine.')).toBeVisible()
  for (const choice of ['None', 'Food', 'Medicine', 'Both']) {
    await expect(group.getByRole('radio', { name: choice })).toBeVisible()
  }
  await expectStoredAnswer(page, url, {
    form: 'dental-visit',
    data: { patient_name: 'Agathe Lemoine', allergies: 'medicine' },
    choice: 'Medicine',
  })
}

/** Open a page that cannot run scripts on the clinic. */
const withoutScript = async (browser: Browser, url: string): Promise<Page> => {
  const context = await browser.newContext({ baseURL: url, javaScriptEnabled: false })
  return context.newPage()
}

test.describe('US-FORMS-QUESTION-REFERENCES: one question placed in several forms', () => {
  test(
    "APP-FORMS-QUESTION-REFERENCES-001: two forms referencing a question of a third draw its label, help and options, and each stores the answer under the question's name",
    { tag: ['@spec', '@domain:forms'] },
    async ({ page }) => {
      // GIVEN: The clinic, the allergy question written in its intake form only
      const clinic = await bootClinic(clinicApp())
      try {
        // WHEN: A patient books a dental visit
        // THEN: The question is drawn as the intake declares it, and her answer is stored under its name
        await expectReferencedQuestionDrawnAndStored(page, clinic.url)

        // WHEN: Another patient books physiotherapy for an injection
        // THEN: Her answer is stored under the same name, in the physiotherapy form
        await expectStoredAnswer(page, clinic.url, {
          form: 'physio-visit',
          data: { patient_name: 'Bruno Vidal', reason: 'injection', allergies: 'food' },
          choice: 'Food',
        })
      } finally {
        await clinic.stop()
      }
    }
  )

  test(
    "APP-FORMS-QUESTION-REFERENCES-002: a reference's own required and visibleWhen apply in its form only; the home form keeps the question optional and always shown",
    { tag: ['@spec', '@domain:forms'] },
    async ({ page }) => {
      // GIVEN: The clinic, where the dental form requires the answer and physiotherapy asks it for injections only
      const clinic = await bootClinic(clinicApp())
      try {
        // WHEN: A patient sends the dental form without answering
        await page.goto(`${clinic.url}/forms/dental-visit`)
        await page.getByLabel('Full name').fill('Chloé Marchand')
        await page.getByRole('button', { name: 'Submit' }).click()

        // THEN: The question is refused as required
        const dentalGroup = page.getByRole('radiogroup', { name: /Do you have any allergies\?/ })
        await expect(dentalGroup.getByRole('radio').first()).toHaveAttribute('aria-invalid', 'true')

        // WHEN: A patient opens physiotherapy for a massage
        await page.goto(`${clinic.url}/forms/physio-visit`)
        await page.getByLabel('Reason for the visit').fill('massage')

        // THEN: The question is not shown
        await expect(page.getByRole('radiogroup', { name: /allergies/ })).toHaveCount(0)

        // WHEN: A patient sends the intake form without answering it
        await page.goto(`${clinic.url}/forms/patient-intake`)
        await expect(page.getByRole('radiogroup', { name: /allergies/ })).toBeVisible()
        const intake = await page.request.post(
          `${clinic.url}/api/forms/patient-intake/submissions`,
          {
            data: { patient_name: 'Denis Roux' },
          }
        )

        // THEN: It is accepted: the question stays optional at home
        expect(intake.status()).toBe(201)
      } finally {
        await clinic.stop()
      }
    }
  )

  test(
    'APP-FORMS-QUESTION-REFERENCES-003: a reference to an unknown form or field, a table field, a calculation, a section, another reference, a question naming another field, or a name already used is refused, naming it',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: References that cannot be honoured, each in an otherwise valid clinic
      const cases: ReadonlyArray<{
        readonly label: string
        readonly app: unknown
        readonly names: RegExp
      }> = [
        {
          label: 'unknown form',
          app: clinicApp(refTo('pharmacy-intake', 'allergies')),
          names: /pharmacy-intake/,
        },
        {
          label: 'unknown field',
          app: clinicApp(refTo('patient-intake', 'blood_type')),
          names: /blood_type/,
        },
        {
          label: 'table field',
          app: clinicApp(refTo('patient-intake', 'patient_name')),
          names: /patient_name/,
        },
        {
          label: 'calculation',
          app: clinicApp(refTo('triage', 'pain_total'), [
            withHomeForm([
              { kind: 'standalone', name: 'pain_now', inputType: 'number', label: 'Pain now' },
              {
                kind: 'calculation',
                name: 'pain_total',
                label: 'Pain total',
                formula: '{{multiply pain_now 2}}',
              },
            ]),
          ]),
          names: /pain_total/,
        },
        {
          label: 'another reference',
          app: clinicApp(refTo('triage', 'allergies'), [
            withHomeForm([{ kind: 'question-ref', form: 'patient-intake', field: 'allergies' }]),
          ]),
          names: /triage[\s\S]*allergies|allergies[\s\S]*triage/,
        },
        {
          label: 'a question naming another field',
          app: clinicApp(refTo('triage', 'pain_where'), [
            withHomeForm([
              { kind: 'standalone', name: 'pain_now', inputType: 'number', label: 'Pain now' },
              {
                kind: 'standalone',
                name: 'pain_where',
                inputType: 'short-text',
                label: 'Where does it hurt?',
                visibleWhen: { field: 'pain_now', operator: 'gt', value: 3 },
              },
            ]),
          ]),
          names: /pain_where[\s\S]*pain_now|pain_now[\s\S]*pain_where/,
        },
        {
          label: 'a name already used',
          app: clinicApp({
            fields: [
              { kind: 'table-field', column: 'patient_name', label: 'Full name', required: true },
              {
                kind: 'standalone',
                name: 'allergies',
                inputType: 'short-text',
                label: 'Allergies',
              },
              { kind: 'question-ref', form: 'patient-intake', field: 'allergies' },
            ],
          }),
          names: /dental-visit[\s\S]*allergies/,
        },
      ]

      for (const { label, app, names } of cases) {
        // WHEN: The config is validated
        const result = await validateClinic(app)

        // THEN: It is refused, naming the form that references and what is wrong
        expect(result.exitCode, label).not.toBe(0)
        expect(result.output, label).toContain('dental-visit')
        expect(result.output, label).toMatch(names)
      }

      // THEN (control): The clinic itself validates
      expect((await validateClinic(clinicApp())).exitCode).toBe(0)
    }
  )

  test(
    "APP-FORMS-QUESTION-REFERENCES-004: a referenced question's $t: label is translated on a French page of the referencing form, and a step and display.shuffle.keepInPlace name it by its name",
    { tag: ['@spec', '@domain:forms'] },
    async ({ page }) => {
      // GIVEN: The dental form in two steps, the allergy question kept in place among shuffled questions
      const clinic = await bootClinic(
        clinicApp({
          layout: 'multi-step',
          display: { shuffle: { questions: true, keepInPlace: ['allergies'] } },
          steps: [
            { id: 'patient', title: 'Patient', fields: ['patient_name'] },
            { id: 'health', title: 'Health', fields: ['allergies', 'reason'] },
          ],
        })
      )
      try {
        // WHEN: A French-speaking patient reaches the health step
        await page.goto(`${clinic.url}/forms/dental-visit?lang=fr`)
        await page.getByLabel('Full name').fill('Élodie Garnier')
        await page.getByRole('button', { name: 'Suivant' }).click()

        // THEN: The question reads in French, first on its step as written
        const group = page.getByRole('radiogroup', { name: /Avez-vous des allergies \?/ })
        await expect(group).toBeVisible()
        const firstQuestion = page.locator('[data-step="health"] .form-field').first()
        await expect(firstQuestion).toContainText('Avez-vous des allergies ?')
      } finally {
        await clinic.stop()
      }
    }
  )

  test(
    'APP-FORMS-QUESTION-REFERENCES-005: a referenced question keeps its answer when a refused post without JavaScript draws the form again, and through an edit link',
    { tag: ['@spec', '@domain:forms'] },
    async ({ browser, page }) => {
      // GIVEN: The clinic
      const clinic = await bootClinic(clinicApp())
      try {
        // WHEN: A patient without JavaScript answers the allergy question but leaves her name empty
        const still = await withoutScript(browser, clinic.url)
        await still.goto('/forms/dental-visit')
        await still.getByRole('radio', { name: 'Both' }).check()
        // The browser's own check would keep the empty name from being sent: the server's is the subject.
        await still
          .locator('form[data-form-name="dental-visit"]')
          .evaluate((form) => form.setAttribute('novalidate', ''))
        await still.getByRole('button', { name: 'Submit' }).click()

        // THEN: The form is drawn again with her allergy answer kept
        await expect(still.getByLabel('Full name')).toHaveAttribute('aria-invalid', 'true')
        await expect(still.getByRole('radio', { name: 'Both' })).toBeChecked()
        await still.context().close()

        // WHEN: A patient sends the form and opens her edit link
        const sent = await page.request.post(`${clinic.url}/api/forms/dental-visit/submissions`, {
          data: { patient_name: 'Fanny Morel', allergies: 'food' },
        })
        expect(sent.status()).toBe(201)
        const { editUrl } = (await sent.json()) as { editUrl?: string }
        expect(editUrl).toBeDefined()
        await page.goto(new URL(editUrl ?? '/', clinic.url).toString())

        // THEN: Her allergy answer is there to change
        await expect(page.getByRole('radio', { name: 'Food' })).toBeChecked()
      } finally {
        await clinic.stop()
      }
    }
  )

  test(
    'APP-FORMS-QUESTION-REFERENCES-REGRESSION: a clinic asks its allergy question once and places it in its dental and physiotherapy forms',
    { tag: ['@regression', '@domain:forms'] },
    async ({ page }) => {
      const clinic = await bootClinic(clinicApp())
      try {
        await test.step('APP-FORMS-QUESTION-REFERENCES-001: the dental form draws the intake question and stores its answer', async () => {
          await expectReferencedQuestionDrawnAndStored(page, clinic.url)
        })

        await test.step('APP-FORMS-QUESTION-REFERENCES-003: a reference to an unknown field is refused', async () => {
          const result = await validateClinic(
            clinicApp({
              fields: [
                { kind: 'table-field', column: 'patient_name', label: 'Full name', required: true },
                { kind: 'question-ref', form: 'patient-intake', field: 'blood_type' },
              ],
            })
          )
          expect(result.exitCode).not.toBe(0)
          expect(result.output).toContain('blood_type')
        })

        await test.step("APP-FORMS-QUESTION-REFERENCES-002: the dental form's own required applies, the intake keeps it optional", async () => {
          const dental = await page.request.post(
            `${clinic.url}/api/forms/dental-visit/submissions`,
            {
              data: { patient_name: 'Chloé Marchand' },
            }
          )
          expect(dental.status()).toBe(400)
          const intake = await page.request.post(
            `${clinic.url}/api/forms/patient-intake/submissions`,
            { data: { patient_name: 'Denis Roux' } }
          )
          expect(intake.status()).toBe(201)
        })

        await test.step('APP-FORMS-QUESTION-REFERENCES-005: the edit link reopens the referenced answer', async () => {
          await expectStoredAnswer(page, clinic.url, {
            form: 'physio-visit',
            data: { patient_name: 'Fanny Morel', reason: 'injection', allergies: 'food' },
            choice: 'Food',
          })
        })
      } finally {
        await clinic.stop()
      }

      await test.step('APP-FORMS-QUESTION-REFERENCES-004: a step and keepInPlace name the referenced question, translated', async () => {
        const stepped = await bootClinic(
          clinicApp({
            layout: 'multi-step',
            display: { shuffle: { questions: true, keepInPlace: ['allergies'] } },
            steps: [
              { id: 'patient', title: 'Patient', fields: ['patient_name'] },
              { id: 'health', title: 'Health', fields: ['allergies', 'reason'] },
            ],
          })
        )
        try {
          await page.goto(`${stepped.url}/forms/dental-visit?lang=fr`)
          await page.getByLabel('Full name').fill('Élodie Garnier')
          await page.getByRole('button', { name: 'Suivant' }).click()
          await expect(page.locator('[data-step="health"] .form-field').first()).toContainText(
            'Avez-vous des allergies ?'
          )
        } finally {
          await stepped.stop()
        }
      })
    }
  )
})
