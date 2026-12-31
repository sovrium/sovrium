/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { RENDERER_OFF, makeTestPdf } from '@/specs/fixtures/documents'
import {
  expectFailedStep,
  makeEncryptedPdf,
  makeOnboardingForm,
  pageTextsOf,
  pdfApp,
  readFormValues,
  readPdfDetails,
  runPdfStep,
  uploadToLibrary,
} from '@/specs/fixtures/pdf-tools'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the PDF fillForm action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-PDF-FILL-FORM
 *
 * The input is a real AcroForm — text, checkbox, dropdown, radio group and
 * multiple-choice list — and every value is read back from the stored file,
 * field by field. A flattened form is read back as page text with no field
 * left. Runs inside the binary, with the renderer off.
 */

/** A signup's answers, by form field name. */
const SIGNUP = {
  client_name: 'Acme SARL',
  seats: 12,
  accepts_terms: true,
  plan: 'Pro',
  billing: 'yearly',
  modules: ['CRM', 'Payroll'],
}

const fillForm = (props: Readonly<Record<string, unknown>>) => ({
  name: 'fillForm',
  operator: 'fillForm',
  props: {
    file: { key: '{{trigger.data.form}}', bucket: 'library' },
    output: { filename: 'onboarding-filled.pdf' },
    ...props,
  },
})

test.describe('US-AUTOMATIONS-ACTIONS-PDF-FILL-FORM: PDF Fill Form Action', () => {
  test(
    'APP-AUTOMATION-ACTION-PDF-FILLFORM-001: Text checkbox dropdown radio and multiple-choice fields take the values given by name and the form stays editable',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: The onboarding form, and a step writing one value per field kind
      await startServerWithSchema(
        pdfApp({
          'fill-onboarding': fillForm({
            fields: {
              client_name: '{{trigger.data.company}}',
              seats: 12,
              accepts_terms: true,
              plan: 'Pro',
              billing: 'yearly',
              modules: ['CRM', 'Payroll'],
            },
          }),
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const form = await uploadToLibrary(request, 'onboarding.pdf', await makeOnboardingForm())

      // WHEN: Acme signs up
      const output = await runPdfStep(request, 'fill-onboarding', {
        form,
        company: 'Acme SARL',
      })

      // THEN: Each field holds its value — the number as text — and the six
      // fields are still there to edit
      const bytes = (await storage.getFile(String(output.key))).content
      expect(await readFormValues(bytes)).toEqual({
        client_name: 'Acme SARL',
        seats: '12',
        accepts_terms: true,
        plan: ['Pro'],
        billing: 'yearly',
        modules: ['CRM', 'Payroll'],
      })
      expect((await readPdfDetails(bytes)).formFieldCount).toBe(6)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-FILLFORM-002: fields given as one template resolving to a map fills the form from run data',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A step whose whole map of answers comes from the signup payload
      await startServerWithSchema(
        pdfApp({ 'fill-from-signup': fillForm({ fields: '{{trigger.data.answers}}' }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const form = await uploadToLibrary(request, 'onboarding.pdf', await makeOnboardingForm())

      // WHEN: The signup arrives with its answers
      const output = await runPdfStep(request, 'fill-from-signup', { form, answers: SIGNUP })

      // THEN: The form holds every answer of the map
      const values = await readFormValues((await storage.getFile(String(output.key))).content)
      expect(values.client_name).toBe('Acme SARL')
      expect(values.accepts_terms).toBe(true)
      expect(values.plan).toEqual(['Pro'])
      expect(values.billing).toBe('yearly')
      expect(values.modules).toEqual(['CRM', 'Payroll'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-FILLFORM-003: Fields not named keep the value they had',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A form whose client name was already filled in, and a step
      // writing only the plan
      await startServerWithSchema(
        pdfApp({ 'choose-plan': fillForm({ fields: { plan: 'Enterprise' } }) }),
        {
          env: RENDERER_OFF,
        }
      )
      await createAuthenticatedAdmin()
      const form = await uploadToLibrary(
        request,
        'onboarding.pdf',
        await makeOnboardingForm({ prefilled: 'Globex Corporation' })
      )

      // WHEN: It runs
      const output = await runPdfStep(request, 'choose-plan', { form })

      // THEN: The plan is set and the client name is untouched
      const values = await readFormValues((await storage.getFile(String(output.key))).content)
      expect(values.plan).toEqual(['Enterprise'])
      expect(values.client_name).toBe('Globex Corporation')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-FILLFORM-004: flatten turns the values into page text and leaves no form field',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A step filling the form and flattening it for the archive
      await startServerWithSchema(
        pdfApp({
          'archive-onboarding': fillForm({
            fields: { client_name: 'Acme SARL', seats: 12, plan: 'Pro' },
            flatten: true,
          }),
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const form = await uploadToLibrary(request, 'onboarding.pdf', await makeOnboardingForm())

      // WHEN: It runs
      const output = await runPdfStep(request, 'archive-onboarding', { form })

      // THEN: No field is left, and the values are printed on the page
      const details = await readPdfDetails((await storage.getFile(String(output.key))).content)
      expect(details.formFieldCount).toBe(0)
      const [page] = pageTextsOf(details)
      expect(page).toContain('Acme SARL')
      expect(page).toContain('12')
      expect(page).toContain('Pro')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-FILLFORM-005: A field name the form does not have fails the step naming the field and no file is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A step written for an older form that had a `company` field
      await startServerWithSchema(
        pdfApp({
          'fill-onboarding': fillForm({ fields: { company: 'Acme SARL', plan: 'Pro' } }),
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const form = await uploadToLibrary(request, 'onboarding.pdf', await makeOnboardingForm())

      // WHEN: It runs
      const response = await request.post('/api/automations/fill-onboarding/webhook', {
        data: { form },
      })

      // THEN: The step fails naming `company`, and only the uploaded form is stored
      const error = await expectFailedStep(request, response, 'fillForm')
      expect(error).toContain('company')
      expect(error).toMatch(/no (such )?field|not (a field|found)|does not have|unknown field/i)
      expect(await storage.listFiles()).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-FILLFORM-006: A value a dropdown or a radio group does not offer fails the step naming the field and the value',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: One step choosing a plan the dropdown does not list, another a
      // billing period the radio group does not offer
      await startServerWithSchema(
        pdfApp({
          'unknown-plan': fillForm({ fields: { plan: 'Platinum' } }),
          'unknown-billing': fillForm({ fields: { billing: 'weekly' } }),
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const form = await uploadToLibrary(request, 'onboarding.pdf', await makeOnboardingForm())

      // WHEN: The first runs
      const plan = await request.post('/api/automations/unknown-plan/webhook', { data: { form } })

      // THEN: It fails naming the dropdown and the value it does not offer
      const planError = await expectFailedStep(request, plan, 'fillForm')
      expect(planError).toContain('plan')
      expect(planError).toContain('Platinum')

      // WHEN: The second runs
      const billing = await request.post('/api/automations/unknown-billing/webhook', {
        data: { form },
      })

      // THEN: It fails naming the radio group and the value
      const billingError = await expectFailedStep(request, billing, 'fillForm')
      expect(billingError).toContain('billing')
      expect(billingError).toContain('weekly')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-FILLFORM-007: A PDF with no form fails the step saying it has no form fields',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A step pointed at a plain PDF, with no form in it
      await startServerWithSchema(
        pdfApp({ 'fill-onboarding': fillForm({ fields: { client_name: 'Acme SARL' } }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const form = await uploadToLibrary(request, 'letter.pdf', makeTestPdf(['Dear client']))

      // WHEN: It runs
      const response = await request.post('/api/automations/fill-onboarding/webhook', {
        data: { form },
      })

      // THEN: The step fails saying the PDF has no form fields
      const error = await expectFailedStep(request, response, 'fillForm')
      expect(error).toMatch(/no form( fields)?|has no fields|not a form/i)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-FILLFORM-008: An encrypted PDF fails the step saying it is encrypted and no file is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A password-protected PDF
      await startServerWithSchema(
        pdfApp({ 'fill-onboarding': fillForm({ fields: { client_name: 'Acme SARL' } }) }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const form = await uploadToLibrary(
        request,
        'protected.pdf',
        await makeEncryptedPdf(['Declaration'])
      )

      // WHEN: It runs
      const response = await request.post('/api/automations/fill-onboarding/webhook', {
        data: { form },
      })

      // THEN: The step fails saying the file is encrypted, and writes nothing
      const error = await expectFailedStep(request, response, 'fillForm')
      expect(error).toMatch(/encrypt|password/i)
      expect(await storage.listFiles()).toHaveLength(1)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-PDF-FILLFORM-REGRESSION: A developer fills a client onboarding form from a signup and archives a flattened copy',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      test.setTimeout(120_000)
      await startServerWithSchema(
        pdfApp({
          'fill-onboarding': fillForm({
            fields: {
              client_name: '{{trigger.data.company}}',
              seats: 12,
              accepts_terms: true,
              plan: 'Pro',
              billing: 'yearly',
              modules: ['CRM', 'Payroll'],
            },
          }),
          'fill-from-signup': fillForm({ fields: '{{trigger.data.answers}}' }),
          'choose-plan': fillForm({ fields: { plan: 'Enterprise' } }),
          'archive-onboarding': fillForm({
            fields: { client_name: 'Acme SARL', seats: 12, plan: 'Pro' },
            flatten: true,
          }),
          'old-form': fillForm({ fields: { company: 'Acme SARL' } }),
          'unknown-plan': fillForm({ fields: { plan: 'Platinum' } }),
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const form = await uploadToLibrary(request, 'onboarding.pdf', await makeOnboardingForm())
      const filled = async (automation: string, data: Readonly<Record<string, unknown>>) =>
        (await storage.getFile(String((await runPdfStep(request, automation, data)).key))).content
      const failure = async (automation: string, data: Readonly<Record<string, unknown>>) =>
        expectFailedStep(
          request,
          await request.post(`/api/automations/${automation}/webhook`, { data }),
          'fillForm'
        )

      await test.step('APP-AUTOMATION-ACTION-PDF-FILLFORM-001: Text checkbox dropdown radio and multiple-choice fields take the values given by name and the form stays editable', async () => {
        const bytes = await filled('fill-onboarding', { form, company: 'Acme SARL' })
        const values = await readFormValues(bytes)
        expect(values.seats).toBe('12')
        expect(values.modules).toEqual(['CRM', 'Payroll'])
        expect((await readPdfDetails(bytes)).formFieldCount).toBe(6)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-FILLFORM-002: fields given as one template resolving to a map fills the form from run data', async () => {
        const values = await readFormValues(
          await filled('fill-from-signup', { form, answers: SIGNUP })
        )
        expect(values.billing).toBe('yearly')
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-FILLFORM-003: Fields not named keep the value they had', async () => {
        const prefilled = await uploadToLibrary(
          request,
          'prefilled.pdf',
          await makeOnboardingForm({ prefilled: 'Globex Corporation' })
        )
        const values = await readFormValues(await filled('choose-plan', { form: prefilled }))
        expect(values.client_name).toBe('Globex Corporation')
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-FILLFORM-004: flatten turns the values into page text and leaves no form field', async () => {
        const details = await readPdfDetails(await filled('archive-onboarding', { form }))
        expect(details.formFieldCount).toBe(0)
        expect(pageTextsOf(details)[0]).toContain('Acme SARL')
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-FILLFORM-005: A field name the form does not have fails the step naming the field and no file is written', async () => {
        expect(await failure('old-form', { form })).toContain('company')
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-FILLFORM-006: A value a dropdown or a radio group does not offer fails the step naming the field and the value', async () => {
        expect(await failure('unknown-plan', { form })).toContain('Platinum')
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-FILLFORM-007: A PDF with no form fails the step saying it has no form fields', async () => {
        const letter = await uploadToLibrary(request, 'letter.pdf', makeTestPdf(['Dear client']))
        expect(await failure('choose-plan', { form: letter })).toMatch(/no form|has no fields/i)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-FILLFORM-008: An encrypted PDF fails the step saying it is encrypted and no file is written', async () => {
        const locked = await uploadToLibrary(
          request,
          'protected.pdf',
          await makeEncryptedPdf(['Declaration'])
        )
        expect(await failure('choose-plan', { form: locked })).toMatch(/encrypt|password/i)
      })
    }
  )
})
