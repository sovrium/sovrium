/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { RENDERER_OFF, makeTestPdf } from '@/specs/fixtures/documents'
import { makeTestPng } from '@/specs/fixtures/image'
import {
  A4,
  LETTER,
  ONBOARDING_BILLING,
  ONBOARDING_MODULES,
  ONBOARDING_PLANS,
  expectFailedStep,
  makeEncryptedPdf,
  makeOnboardingForm,
  makePdf,
  pdfApp,
  runPdfStep,
  uploadToLibrary,
} from '@/specs/fixtures/pdf-tools'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the PDF inspect action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-PDF-INSPECT
 *
 * Every input is built with known facts — sizes, rotations, metadata, fields
 * and their values — and the step's output is compared with them. Inspect
 * writes nothing, which the bucket listing proves. Runs inside the binary,
 * with the renderer off.
 */

const inspect = {
  name: 'inspect',
  operator: 'inspect',
  props: { file: { key: '{{trigger.data.file}}', bucket: 'library' } },
}

interface FieldReport {
  readonly name: string
  readonly type: string
  readonly value?: unknown
  readonly options?: readonly string[]
}

test.describe('US-AUTOMATIONS-ACTIONS-PDF-INSPECT: PDF Inspect Action', () => {
  test(
    'APP-AUTOMATION-ACTION-PDF-INSPECT-001: inspect returns the page count and each page size and rotation and writes no file',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A report with an A4 portrait page and a US Letter landscape page
      // shown turned by 90 degrees
      await startServerWithSchema(pdfApp({ 'inspect-upload': inspect }), { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const file = await uploadToLibrary(
        request,
        'report.pdf',
        await makePdf([
          { text: 'Summary' },
          { text: 'Chart', size: { width: LETTER.height, height: LETTER.width }, rotation: 90 },
        ])
      )

      // WHEN: It is inspected
      const output = await runPdfStep(request, 'inspect-upload', { file })

      // THEN: Two pages, each with its own size and rotation — and nothing written
      expect(output.pages).toBe(2)
      expect(output.pageSizes).toEqual([
        { width: expect.closeTo(A4.width, 1), height: expect.closeTo(A4.height, 1), rotation: 0 },
        { width: LETTER.height, height: LETTER.width, rotation: 90 },
      ])
      expect(output.encrypted).toBe(false)
      expect(await storage.listFiles()).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-INSPECT-002: inspect returns the title author subject and keywords the file declares',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A quarterly report declaring its metadata
      await startServerWithSchema(pdfApp({ 'inspect-upload': inspect }), { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const file = await uploadToLibrary(
        request,
        'q3.pdf',
        await makePdf([{ text: 'Q3' }], {
          title: 'Q3 2026 report',
          author: 'Finance team',
          subject: 'Quarterly results',
          keywords: ['q3', 'finance'],
        })
      )

      // WHEN: It is inspected
      const output = await runPdfStep(request, 'inspect-upload', { file })

      // THEN: The declared metadata comes back, and the dates are ISO 8601
      const metadata = output.metadata as Record<string, string>
      expect(metadata.title).toBe('Q3 2026 report')
      expect(metadata.author).toBe('Finance team')
      expect(metadata.subject).toBe('Quarterly results')
      expect(metadata.keywords).toMatch(/q3.*finance/)
      expect(metadata.creationDate).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-INSPECT-003: inspect lists each form field with its kind its current value and its choices',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: The onboarding form, with the client name already filled in
      await startServerWithSchema(pdfApp({ 'inspect-upload': inspect }), { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const file = await uploadToLibrary(
        request,
        'onboarding.pdf',
        await makeOnboardingForm({ prefilled: 'Acme SARL' })
      )

      // WHEN: It is inspected
      const output = await runPdfStep(request, 'inspect-upload', { file })

      // THEN: Each of the six fields is listed with its kind, value and choices
      const fields = output.formFields as readonly FieldReport[]
      const byName = Object.fromEntries(fields.map((field) => [field.name, field]))
      expect(fields).toHaveLength(6)
      expect(byName.client_name).toMatchObject({ type: 'text', value: 'Acme SARL' })
      expect(byName.seats?.type).toBe('text')
      expect(byName.accepts_terms).toMatchObject({ type: 'checkbox', value: false })
      expect(byName.plan).toMatchObject({ type: 'dropdown', options: [...ONBOARDING_PLANS] })
      expect(byName.billing).toMatchObject({ type: 'radio', options: [...ONBOARDING_BILLING] })
      expect(byName.modules).toMatchObject({ type: 'list', options: [...ONBOARDING_MODULES] })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-INSPECT-004: An encrypted PDF is reported with encrypted set and its page count and the step succeeds',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A password-protected payslip bundle of three pages
      await startServerWithSchema(pdfApp({ 'inspect-upload': inspect }), { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const file = await uploadToLibrary(
        request,
        'payslips.pdf',
        await makeEncryptedPdf(['Payslip 1', 'Payslip 2', 'Payslip 3'])
      )

      // WHEN: It is inspected
      const output = await runPdfStep(request, 'inspect-upload', { file })

      // THEN: The step succeeds and reports the file as encrypted, with its pages
      expect(output.encrypted).toBe(true)
      expect(output.pages).toBe(3)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-INSPECT-005: A file that is not a PDF fails the step saying so',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A picture uploaded where a PDF was expected
      await startServerWithSchema(pdfApp({ 'inspect-upload': inspect }), { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const file = await uploadToLibrary(request, 'scan.png', makeTestPng(60, 80), 'image/png')

      // WHEN: It is inspected
      const response = await request.post('/api/automations/inspect-upload/webhook', {
        data: { file },
      })

      // THEN: The step fails saying the file is not a PDF
      const error = await expectFailedStep(request, response, 'inspect')
      expect(error).toMatch(/not a (valid )?pdf/i)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-PDF-INSPECT-REGRESSION: A developer reads an uploaded form before deciding how to process it',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      test.setTimeout(120_000)
      await startServerWithSchema(pdfApp({ 'inspect-upload': inspect }), { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const inspected = async (name: string, bytes: Buffer) =>
        runPdfStep(request, 'inspect-upload', {
          file: await uploadToLibrary(request, name, bytes),
        })

      await test.step('APP-AUTOMATION-ACTION-PDF-INSPECT-001: inspect returns the page count and each page size and rotation and writes no file', async () => {
        const output = await inspected(
          'report.pdf',
          await makePdf([
            { text: 'Summary' },
            { text: 'Chart', size: { width: LETTER.height, height: LETTER.width }, rotation: 90 },
          ])
        )
        expect(output.pages).toBe(2)
        expect((output.pageSizes as readonly { rotation: number }[])[1]?.rotation).toBe(90)
        expect(await storage.listFiles()).toHaveLength(1)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-INSPECT-002: inspect returns the title author subject and keywords the file declares', async () => {
        const output = await inspected(
          'q3.pdf',
          await makePdf([{ text: 'Q3' }], { title: 'Q3 2026 report', author: 'Finance team' })
        )
        expect((output.metadata as Record<string, string>).title).toBe('Q3 2026 report')
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-INSPECT-003: inspect lists each form field with its kind its current value and its choices', async () => {
        const output = await inspected(
          'onboarding.pdf',
          await makeOnboardingForm({ prefilled: 'Acme SARL' })
        )
        const fields = output.formFields as readonly FieldReport[]
        expect(fields.find((field) => field.name === 'client_name')?.value).toBe('Acme SARL')
        expect(fields.find((field) => field.name === 'plan')?.options).toEqual([
          ...ONBOARDING_PLANS,
        ])
        const plain = await inspected('letter.pdf', makeTestPdf(['Dear client']))
        expect(plain.formFields).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-INSPECT-004: An encrypted PDF is reported with encrypted set and its page count and the step succeeds', async () => {
        const output = await inspected('payslips.pdf', await makeEncryptedPdf(['Payslip 1']))
        expect(output.encrypted).toBe(true)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-INSPECT-005: A file that is not a PDF fails the step saying so', async () => {
        const file = await uploadToLibrary(request, 'scan.png', makeTestPng(60, 80), 'image/png')
        const response = await request.post('/api/automations/inspect-upload/webhook', {
          data: { file },
        })
        expect(await expectFailedStep(request, response, 'inspect')).toMatch(/not a (valid )?pdf/i)
      })
    }
  )
})
