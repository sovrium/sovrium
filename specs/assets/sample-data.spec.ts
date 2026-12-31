/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { startAssetProject, writeAssetProject } from '@/specs/fixtures/documents'
import { makeTestPng } from '@/specs/fixtures/image'

/**
 * E2E Tests for asset sample data
 *
 * User Story: US-ASSETS-SAMPLE-DATA
 *
 * Sample data lives in files beside the config, so every spec lays out a real
 * project. The checks are read from `sovrium validate`; the isolation from a
 * run is read from the delivered email.
 */

const INVOICE_EMAIL = '<h1>Invoice {{invoice.number}}</h1><p>Total: {{invoice.total}}</p>'
const SAMPLE = { invoice: { number: 'SAMPLE-0001', total: '1 234.50 EUR' } }

/** A one-step mail automation reading the invoice email asset. */
const mailAutomation = (data?: Record<string, unknown>) => ({
  name: 'mail-invoice',
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'mail',
      type: 'email',
      operator: 'send',
      props: {
        to: '{{trigger.data.to}}',
        subject: 'Your invoice',
        template: { asset: 'templates/invoice-email.html' },
        ...(data ? { data } : {}),
      },
    },
  ],
})

/** Validate a project and return the exit code and everything it printed. */
const validate = async (
  assets: readonly Record<string, unknown>[],
  files: Record<string, string | Buffer>
) => {
  const project = await writeAssetProject(
    { name: 'billing-app', assets, automations: [mailAutomation()] },
    { 'templates/invoice-email.html': INVOICE_EMAIL, ...files }
  )
  try {
    const result = await captureCliCommand('validate', [project.configPath])
    return { exitCode: result.exitCode, message: `${result.stdout}\n${result.stderr}` }
  } finally {
    await project.cleanup()
  }
}

test.describe('US-ASSETS-SAMPLE-DATA: Asset sample data', () => {
  test(
    'APP-ASSETS-SAMPLE-DATA-001: A template asset whose sampleData names a declared JSON or YAML data asset, or is an object, is accepted by validate',
    { tag: ['@spec', '@domain:assets'] },
    async () => {
      // GIVEN: The same email template given its sample three ways
      // WHEN: Each project is validated
      const fromJson = await validate(
        [
          { path: 'templates/invoice-email.html', sampleData: 'samples/invoice.json' },
          { path: 'samples/invoice.json' },
        ],
        { 'samples/invoice.json': JSON.stringify(SAMPLE) }
      )
      const fromYaml = await validate(
        [
          { path: 'templates/invoice-email.html', sampleData: 'samples/invoice.yaml' },
          { path: 'samples/invoice.yaml' },
        ],
        { 'samples/invoice.yaml': 'invoice:\n  number: SAMPLE-0001\n  total: 1 234.50 EUR\n' }
      )
      const inline = await validate(
        [{ path: 'templates/invoice-email.html', sampleData: SAMPLE }],
        {}
      )

      // THEN: All three validate
      expect(fromJson.exitCode).toBe(0)
      expect(fromYaml.exitCode).toBe(0)
      expect(inline.exitCode).toBe(0)
    }
  )

  test(
    'APP-ASSETS-SAMPLE-DATA-002: sampleData naming a path no data asset declares is refused by validate, naming the asset and the path',
    { tag: ['@spec', '@domain:assets'] },
    async () => {
      // GIVEN: A sample path with a typo, the real file declared under its own name
      // WHEN: The project is validated
      const result = await validate(
        [
          { path: 'templates/invoice-email.html', sampleData: 'samples/invoce.json' },
          { path: 'samples/invoice.json' },
        ],
        { 'samples/invoice.json': JSON.stringify(SAMPLE) }
      )

      // THEN: The refusal names the template and the missing path
      expect(result.exitCode).not.toBe(0)
      expect(result.message).toContain(
        'asset "templates/invoice-email.html": sampleData "samples/invoce.json" is not a declared data asset'
      )
    }
  )

  test(
    'APP-ASSETS-SAMPLE-DATA-003: A sample data file that is not valid JSON or YAML is refused by validate, naming the file',
    { tag: ['@spec', '@domain:assets'] },
    async () => {
      // GIVEN: A sample file with a trailing comma — not JSON
      // WHEN: The project is validated
      const result = await validate(
        [
          { path: 'templates/invoice-email.html', sampleData: 'samples/invoice.json' },
          { path: 'samples/invoice.json' },
        ],
        { 'samples/invoice.json': '{ "invoice": { "number": "SAMPLE-0001", } }' }
      )

      // THEN: The refusal names the file
      expect(result.exitCode).not.toBe(0)
      expect(result.message).toContain('asset "samples/invoice.json" is not valid JSON')
    }
  )

  test(
    'APP-ASSETS-SAMPLE-DATA-004: sampleData on an asset that is not a template is refused by validate',
    { tag: ['@spec', '@domain:assets'] },
    async () => {
      // GIVEN: Sample values set on the company logo
      // WHEN: The project is validated
      const result = await validate(
        [{ path: 'templates/invoice-email.html' }, { path: 'images/logo.png', sampleData: SAMPLE }],
        { 'images/logo.png': makeTestPng(120, 40) }
      )

      // THEN: The refusal says only templates take sample data
      expect(result.exitCode).not.toBe(0)
      expect(result.message).toContain('sampleData previews a template')
    }
  )

  test(
    'APP-ASSETS-SAMPLE-DATA-005: An automation rendering the asset never reads its sample data',
    { tag: ['@spec', '@domain:assets'] },
    async ({ storage, mailpit }) => {
      // GIVEN: The invoice email with sample values, sent by an automation that
      // passes no data — the case where leaking a sample would be invisible
      // until a client received it
      const project = await writeAssetProject(
        {
          name: 'billing-app',
          assets: [{ path: 'templates/invoice-email.html', sampleData: SAMPLE }],
          automations: [mailAutomation()],
        },
        { 'templates/invoice-email.html': INVOICE_EMAIL }
      )
      const server = await startAssetProject(project, {
        ...mailpit.getSmtpEnv(),
        ...storage.getEnv(),
      })
      const to = mailpit.email('client')
      try {
        // WHEN: It runs
        await fetch(`${server.url}/api/automations/mail-invoice/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ to }),
        })

        // THEN: The delivered message carries none of the sample values
        const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML
        expect(html).toContain('<h1>Invoice </h1>')
        expect(html).not.toContain('SAMPLE-0001')
        expect(html).not.toContain('1 234.50 EUR')
      } finally {
        await server.cleanup()
        await project.cleanup()
      }
    }
  )

  test(
    'APP-ASSETS-SAMPLE-DATA-REGRESSION: A developer ships an invoice template with its sample file, and a real run renders only the run values',
    { tag: '@regression' },
    async ({ storage, mailpit }) => {
      await test.step('APP-ASSETS-SAMPLE-DATA-001: A template asset whose sampleData names a declared JSON or YAML data asset, or is an object, is accepted by validate', async () => {
        const result = await validate(
          [
            { path: 'templates/invoice-email.html', sampleData: 'samples/invoice.json' },
            { path: 'samples/invoice.json' },
          ],
          { 'samples/invoice.json': JSON.stringify(SAMPLE) }
        )
        expect(result.exitCode).toBe(0)
      })

      await test.step('APP-ASSETS-SAMPLE-DATA-002: sampleData naming a path no data asset declares is refused by validate, naming the asset and the path', async () => {
        const result = await validate(
          [{ path: 'templates/invoice-email.html', sampleData: 'samples/missing.json' }],
          {}
        )
        expect(result.message).toContain(
          'sampleData "samples/missing.json" is not a declared data asset'
        )
      })

      await test.step('APP-ASSETS-SAMPLE-DATA-003: A sample data file that is not valid JSON or YAML is refused by validate, naming the file', async () => {
        const result = await validate(
          [
            { path: 'templates/invoice-email.html', sampleData: 'samples/invoice.json' },
            { path: 'samples/invoice.json' },
          ],
          { 'samples/invoice.json': '{ broken' }
        )
        expect(result.message).toContain('asset "samples/invoice.json" is not valid JSON')
      })

      await test.step('APP-ASSETS-SAMPLE-DATA-004: sampleData on an asset that is not a template is refused by validate', async () => {
        const result = await validate(
          [
            { path: 'templates/invoice-email.html' },
            { path: 'images/logo.png', sampleData: SAMPLE },
          ],
          { 'images/logo.png': makeTestPng(120, 40) }
        )
        expect(result.message).toContain('sampleData previews a template')
      })

      await test.step('APP-ASSETS-SAMPLE-DATA-005: An automation rendering the asset never reads its sample data', async () => {
        const project = await writeAssetProject(
          {
            name: 'billing-app',
            assets: [{ path: 'templates/invoice-email.html', sampleData: SAMPLE }],
            automations: [mailAutomation({ invoice: '{{trigger.data.invoice}}' })],
          },
          { 'templates/invoice-email.html': INVOICE_EMAIL }
        )
        const server = await startAssetProject(project, {
          ...mailpit.getSmtpEnv(),
          ...storage.getEnv(),
        })
        const to = mailpit.email('client')
        try {
          await fetch(`${server.url}/api/automations/mail-invoice/webhook`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ to, invoice: { number: 'INV-2026-042', total: '980.00 EUR' } }),
          })
          const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML
          expect(html).toContain('<h1>Invoice INV-2026-042</h1>')
          expect(html).not.toContain('SAMPLE-0001')
        } finally {
          await server.cleanup()
          await project.cleanup()
        }
      })
    }
  )
})
