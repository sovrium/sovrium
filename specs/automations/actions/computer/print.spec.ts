/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import { parsedStepOutput } from '@/specs/fixtures/automations'
import {
  atelierNordDesk,
  byHand,
  makePersonFolder,
  removePersonFolders,
  runByHand,
  serverFolderEnv,
  sha256Of,
  stepError,
  type PersonFolder,
} from './computer-folders'
import { removeServerHosts, serverHost, type ServerHost } from './computer-host'
import { refusedAtelierNordApp, validateApp, type AutomationConfig } from './computer-runs'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for computer/print
 *
 * User Story: US-AUTOMATIONS-ACTIONS-COMPUTER-PRINT
 * Source: docs/user-stories/as-developer/automations/actions/computer/print.md;
 *         src/domain/models/app/automations/actions/computer/print.ts;
 *         ADR-115 D3 (the engine sends it to the system's print queue), D6, D8 (the recorder seam)
 *
 * No spec prints paper. The engine prints itself, so the criteria run on a
 * server the operator opened to the family, with the recorder seam on
 * (`SOVRIUM_TEST_COMPUTER_HOST`, `./computer-host`): the system's print queue is
 * the one thing replaced, and every call the engine would have made to it is
 * recorded with its arguments (the source, the copies, the type, the size and
 * the SHA-256, never the bytes). What the system answers (a queue that took
 * it, a machine with no default printer) is the spec's to choose. Everything in
 * front of the queue (the switch, the folders, the type allowlist, the transfer
 * cap, the codes) is the real engine.
 *
 * Not here, with who holds them: a system with no print adapter (Windows) is the adapter
 * selection's unit test, the seam standing in for every adapter; that the document never reaches
 * the queue as an argument it could read as an option is the macOS and Linux adapter's unit test
 * (the seam records arguments, not the command line).
 *
 * Whole file on spawn: the folder bindings and the seam are read from the
 * engine's environment at boot.
 */

test.afterEach(async () => {
  await removePersonFolders()
  await removeServerHosts()
})

/** The packing slip of order 2026-0412, as the app renders it. */
const PACKING_SLIP = Buffer.from(
  '%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\nPacking slip, order 2026-0412, Maison Lefèvre: 3 jars of honey\n%%EOF\n'
)

/** The parcel label the carrier's site saved into the Labels folder. */
const PARCEL_LABEL = Buffer.from('%PDF-1.7\nColissimo 6A12345678901, Maison Lefèvre, Lyon\n%%EOF\n')

/** One automation, started by hand, that prints what `props` names. */
const printing = (name: string, props: Record<string, unknown>): AutomationConfig =>
  byHand(name, [{ name: 'printSlip', type: 'computer', operator: 'print', props }])

/** Start Atelier Nord's app on a server under `env`, its packing-slips bucket declared, and sign its admin in. */
const bootDesk = async (
  {
    startServerWithSchema,
    createAuthenticatedAdmin,
  }: Pick<ServerFixtures, 'startServerWithSchema' | 'createAuthenticatedAdmin'>,
  automations: readonly AutomationConfig[],
  env: Readonly<Record<string, string>>
): Promise<void> => {
  await startServerWithSchema(
    atelierNordDesk(automations, { buckets: [{ name: 'packing-slips' }] }),
    { mode: 'spawn', env }
  )
  await createAuthenticatedAdmin()
}

/** Upload `bytes` into the packing-slips bucket as the signed-in admin, and return its key. */
const uploadSlip = async (
  request: APIRequestContext,
  name: string,
  bytes: Buffer
): Promise<string> => {
  const upload = await request.post('/api/buckets/packing-slips/files', {
    multipart: { file: { name, mimeType: 'application/pdf', buffer: bytes } },
  })
  expect(upload.status(), `uploading ${name}`).toBe(201)
  return ((await upload.json()) as { readonly key: string }).key
}

/** The environment of a server with the family on, `labels` bound, and the seam `host` on. */
const printerEnv = (
  host: ServerHost,
  labels: PersonFolder,
  extra: Readonly<Record<string, string>> = {}
): Record<string, string> => serverFolderEnv({ labels }, { ...host.env, ...extra })

/** An app whose print step `printSlip` takes `props`, validated as written. */
const printSlipWith = (props: Record<string, unknown>) =>
  refusedAtelierNordApp('order-paid', [
    { name: 'printSlip', type: 'computer', operator: 'print', props },
  ])

test.describe('US-AUTOMATIONS-ACTIONS-COMPUTER-PRINT: Print a document on the machine default printer', () => {
  test(
    'APP-AUTOMATION-ACTION-COMPUTER-PRINT-001: should send a bucket PDF to the default printer queue with the copies asked, and succeed once it is queued',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: order 2026-0412 is paid and its packing slip is in the bucket; the printer takes two copies, one for the parcel and one for the file
      const host = await serverHost()
      const labels = await makePersonFolder('labels')
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          printing('order-paid', {
            bucket: 'packing-slips',
            key: '{{trigger.data.key}}',
            copies: 2,
          }),
        ],
        printerEnv(host, labels)
      )
      const key = await uploadSlip(request, 'order-2026-0412.pdf', PACKING_SLIP)

      // WHEN: the order-paid automation runs
      const run = await runByHand(request, 'order-paid', { key })

      // THEN: the step succeeded once the document was queued
      expect(run.status, run.error).toBe('completed')
      expect(parsedStepOutput(run.step('printSlip').output)).toEqual({ sent: true })

      // AND: the queue received that document once, asked for two copies, named by bucket and key, never by its bytes
      const prints = await host.callsOf('print')
      expect(prints).toHaveLength(1)
      expect(prints[0]?.args).toEqual({
        source: { bucket: 'packing-slips', key },
        copies: 2,
        contentType: 'application/pdf',
        size: PACKING_SLIP.byteLength,
        sha256: sha256Of(PACKING_SLIP),
      })
      expect(prints[0]?.runId).toBe(run.id)
      expect(prints[0]?.automation).toBe('order-paid')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-PRINT-002: should print a PDF of a granted folder the same way, one copy by default',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the carrier's label for parcel 6A12345678901 is in the Labels folder
      const host = await serverHost()
      const labels = await makePersonFolder('labels', {
        'parcel-6A12345678901.pdf': PARCEL_LABEL,
      })
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [printing('parcel-booked', { folder: 'labels', path: 'parcel-6A12345678901.pdf' })],
        printerEnv(host, labels)
      )

      // WHEN: the parcel is booked
      const run = await runByHand(request, 'parcel-booked')

      // THEN: the label was queued once, one copy, named by folder and path, never by its place on the machine
      expect(run.status, run.error).toBe('completed')
      expect(parsedStepOutput(run.step('printSlip').output)).toEqual({ sent: true })
      const prints = await host.callsOf('print')
      expect(prints.map((call) => call.args)).toEqual([
        {
          source: { folder: 'labels', path: 'parcel-6A12345678901.pdf' },
          copies: 1,
          contentType: 'application/pdf',
          size: PARCEL_LABEL.byteLength,
          sha256: sha256Of(PARCEL_LABEL),
        },
      ])
      expect(JSON.stringify(prints)).not.toContain(labels.realPath)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-PRINT-003: should fail file_type_refused for a document that is not a PDF, an image or plain text, and queue nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the Labels folder holds the parcel label, a word-processor slip and a script someone dropped there
      const host = await serverHost()
      const labels = await makePersonFolder('labels', {
        'parcel-6A12345678901.pdf': PARCEL_LABEL,
        'packing-slip-0412.docx': 'PK\u0003\u0004 word/document.xml packing slip',
        'reprint-all.command': '#!/bin/sh\nlp ~/Documents/*\n',
      })
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [printing('print-label', { folder: 'labels', path: '{{trigger.data.file}}' })],
        printerEnv(host, labels)
      )

      // WHEN: the label is printed, then the word-processor slip, then the script
      const label = await runByHand(request, 'print-label', { file: 'parcel-6A12345678901.pdf' })
      const slip = await runByHand(request, 'print-label', { file: 'packing-slip-0412.docx' })
      const script = await runByHand(request, 'print-label', { file: 'reprint-all.command' })

      // THEN: the label was printed (the queue works)
      expect(label.status, label.error).toBe('completed')

      // AND: the other two failed file_type_refused, and the queue received the label only
      for (const refused of [slip, script]) {
        expect(refused.status).toBe('failed')
        expect(stepError(refused, 'printSlip')).toMatch(/^file_type_refused/)
      }
      const prints = await host.callsOf('print')
      expect(prints.map((call) => call.args['source'])).toEqual([
        { folder: 'labels', path: 'parcel-6A12345678901.pdf' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-PRINT-004: should fail file_too_large for a document over SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES, and queue nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the operator caps one transfer at 1,024 bytes; the label fits, the yearly catalogue does not
      const host = await serverHost()
      const labels = await makePersonFolder('labels', {
        'parcel-6A12345678901.pdf': PARCEL_LABEL,
        'catalogue-2027.pdf': Buffer.concat([
          Buffer.from('%PDF-1.7\n'),
          Buffer.alloc(4096, 0x41),
          Buffer.from('\n%%EOF\n'),
        ]),
      })
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [printing('print-label', { folder: 'labels', path: '{{trigger.data.file}}' })],
        printerEnv(host, labels, { SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES: '1024' })
      )

      // WHEN: the label is printed, then the catalogue
      const label = await runByHand(request, 'print-label', { file: 'parcel-6A12345678901.pdf' })
      const catalogue = await runByHand(request, 'print-label', { file: 'catalogue-2027.pdf' })

      // THEN: the label was printed, and the catalogue failed file_too_large without reaching the queue
      expect(label.status, label.error).toBe('completed')
      expect(catalogue.status).toBe('failed')
      expect(stepError(catalogue, 'printSlip')).toMatch(/^file_too_large/)
      expect(await host.callsOf('print')).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-PRINT-005: should refuse a print step with two documents, none, or copies outside 1 to 20, saying where in the config',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: print steps written with both documents, with none, and asking for 0 and 21 copies
      const slip = { bucket: 'packing-slips', key: 'order-2026-0412.pdf' }

      // WHEN: each config is validated, beside one written right
      const [both, neither, none, tooMany, right] = await Promise.all([
        validateApp(printSlipWith({ ...slip, folder: 'labels', path: 'parcel.pdf' })),
        validateApp(printSlipWith({ copies: 2 })),
        validateApp(printSlipWith({ ...slip, copies: 0 })),
        validateApp(printSlipWith({ ...slip, copies: 21 })),
        validateApp({
          ...printSlipWith({ ...slip, copies: 20 }),
          buckets: [{ name: 'packing-slips' }],
        }),
      ])

      // THEN: the step written right is accepted
      expect(right.exitCode, right.text).toBe(0)

      // AND: each other is refused, saying what is wrong and where the step is in the config
      expect(both.exitCode).not.toBe(0)
      expect(both.text).toContain('never both')
      expect(neither.exitCode).not.toBe(0)
      expect(neither.text).toContain('needs a document')
      for (const refused of [none, tooMany]) {
        expect(refused.exitCode).not.toBe(0)
        expect(refused.text).toContain('between 1 and 20')
        expect(refused.text).toContain('["actions"][0]["props"]["copies"]')
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-PRINT-006: should refuse a template in any prop of a print step in an automation a public webhook or a form starts, naming the prop',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a public webhook printing the slip whose key the caller sends, and a form printing the label whose name the visitor types
      const fromWebhook = {
        ...refusedAtelierNordApp('order-paid', [
          {
            name: 'printSlip',
            type: 'computer',
            operator: 'print',
            props: { bucket: 'packing-slips', key: '{{trigger.data.key}}' },
          },
        ]),
        buckets: [{ name: 'packing-slips' }],
      }
      const fromForm = {
        name: 'atelier-nord',
        tables: [
          {
            id: 1,
            name: 'parcels',
            fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'book-parcel',
            title: 'Book a parcel',
            submitTo: { table: 'parcels' },
            fields: [{ kind: 'table-field', column: 'label', required: true }],
          },
        ],
        automations: [
          {
            name: 'parcel-booked',
            trigger: { type: 'form', form: 'book-parcel' },
            actions: [
              {
                name: 'printLabel',
                type: 'computer',
                operator: 'print',
                props: { folder: 'labels', path: '{{trigger.data.label}}' },
              },
            ],
          },
        ],
      }
      const literal = {
        ...refusedAtelierNordApp('order-paid', [
          {
            name: 'printSlip',
            type: 'computer',
            operator: 'print',
            props: { bucket: 'packing-slips', key: 'daily/packing-slips.pdf' },
          },
        ]),
        buckets: [{ name: 'packing-slips' }],
      }

      // WHEN: each config is validated
      const [webhook, form, control] = await Promise.all([
        validateApp(fromWebhook),
        validateApp(fromForm),
        validateApp(literal),
      ])

      // THEN: the same webhook printing a document it names literally is accepted
      expect(control.exitCode, control.text).toBe(0)

      // AND: the templated key and the templated path are refused, each naming the step and the prop
      expect(webhook.exitCode).not.toBe(0)
      expect(webhook.text).toContain("step 'printSlip'")
      expect(webhook.text).toContain('computer/print key holds a template')
      expect(form.exitCode).not.toBe(0)
      expect(form.text).toContain("step 'printLabel'")
      expect(form.text).toContain('computer/print path holds a template')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-PRINT-007: should fail computer_unsupported saying so when the machine has no default printer',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: a machine whose system has no default printer set
      const host = await serverHost({
        print: {
          ok: false,
          code: 'computer_unsupported',
          message:
            'computer_unsupported: this computer has no default printer; choose one in the system settings',
        },
      })
      const labels = await makePersonFolder('labels', {
        'parcel-6A12345678901.pdf': PARCEL_LABEL,
      })
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [printing('parcel-booked', { folder: 'labels', path: 'parcel-6A12345678901.pdf' })],
        printerEnv(host, labels)
      )

      // WHEN: the parcel is booked
      const run = await runByHand(request, 'parcel-booked')

      // THEN: the engine asked the system once, and the step failed computer_unsupported saying there is no default printer
      expect(await host.callsOf('print')).toHaveLength(1)
      expect(run.status).toBe('failed')
      expect(stepError(run, 'printSlip')).toMatch(/^computer_unsupported/)
      expect(stepError(run, 'printSlip')).toContain('no default printer')
    }
  )

  // The file's ONE @regression: one step per criterion. Two boots: the server
  // with the seam on (its answer switched to "no default printer" for -007),
  // then a server with a 1,024-byte transfer cap.
  test(
    'APP-AUTOMATION-ACTION-COMPUTER-PRINT-REGRESSION: the engine prints a document on the default printer, and nothing else',
    { tag: ['@regression', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      await test.step('APP-AUTOMATION-ACTION-COMPUTER-PRINT-005: two documents, none, or 21 copies are refused', async () => {
        const slip = { bucket: 'packing-slips', key: 'order-2026-0412.pdf' }
        const [both, neither, tooMany] = await Promise.all([
          validateApp(printSlipWith({ ...slip, folder: 'labels', path: 'parcel.pdf' })),
          validateApp(printSlipWith({ copies: 2 })),
          validateApp(printSlipWith({ ...slip, copies: 21 })),
        ])
        expect(both.text).toContain('never both')
        expect(neither.text).toContain('needs a document')
        expect(tooMany.text).toContain('["actions"][0]["props"]["copies"]')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-PRINT-006: a key a public caller chooses is refused', async () => {
        const refused = await validateApp({
          ...printSlipWith({ bucket: 'packing-slips', key: '{{trigger.data.key}}' }),
          buckets: [{ name: 'packing-slips' }],
        })
        expect(refused.exitCode).not.toBe(0)
        expect(refused.text).toContain('computer/print key holds a template')
      })

      const host = await serverHost()
      const labels = await makePersonFolder('labels', {
        'parcel-6A12345678901.pdf': PARCEL_LABEL,
        'packing-slip-0412.docx': 'PK\u0003\u0004 word/document.xml packing slip',
        'reprint-all.command': '#!/bin/sh\nlp ~/Documents/*\n',
      })
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          printing('order-paid', {
            bucket: 'packing-slips',
            key: '{{trigger.data.key}}',
            copies: 2,
          }),
          printing('parcel-booked', { folder: 'labels', path: 'parcel-6A12345678901.pdf' }),
          printing('print-label', { folder: 'labels', path: '{{trigger.data.file}}' }),
        ],
        printerEnv(host, labels)
      )

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-PRINT-001: a bucket PDF queued once with its copies, named by bucket and key', async () => {
        const key = await uploadSlip(request, 'order-2026-0412.pdf', PACKING_SLIP)
        const run = await runByHand(request, 'order-paid', { key })
        expect(parsedStepOutput(run.step('printSlip').output)).toEqual({ sent: true })
        const prints = await host.callsOf('print')
        expect(prints.map((call) => call.args)).toEqual([
          {
            source: { bucket: 'packing-slips', key },
            copies: 2,
            contentType: 'application/pdf',
            size: PACKING_SLIP.byteLength,
            sha256: sha256Of(PACKING_SLIP),
          },
        ])
        expect(prints[0]?.runId).toBe(run.id)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-PRINT-002: a folder PDF the same way, one copy, never by its place on the machine', async () => {
        const run = await runByHand(request, 'parcel-booked')
        expect(run.status, run.error).toBe('completed')
        const prints = await host.callsOf('print')
        expect(prints.at(-1)?.args).toEqual({
          source: { folder: 'labels', path: 'parcel-6A12345678901.pdf' },
          copies: 1,
          contentType: 'application/pdf',
          size: PARCEL_LABEL.byteLength,
          sha256: sha256Of(PARCEL_LABEL),
        })
        expect(JSON.stringify(prints)).not.toContain(labels.realPath)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-PRINT-003: a word-processor file and a script refused, nothing queued', async () => {
        for (const file of ['packing-slip-0412.docx', 'reprint-all.command']) {
          const refused = await runByHand(request, 'print-label', { file })
          expect(stepError(refused, 'printSlip')).toMatch(/^file_type_refused/)
        }
        expect(await host.callsOf('print')).toHaveLength(2)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-PRINT-007: no default printer fails computer_unsupported, saying so', async () => {
        await host.answer({
          print: {
            ok: false,
            code: 'computer_unsupported',
            message:
              'computer_unsupported: this computer has no default printer; choose one in the system settings',
          },
        })
        const run = await runByHand(request, 'parcel-booked')
        expect(await host.callsOf('print')).toHaveLength(3)
        expect(stepError(run, 'printSlip')).toMatch(/^computer_unsupported/)
        expect(stepError(run, 'printSlip')).toContain('no default printer')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-PRINT-004: a document over the transfer cap fails file_too_large, unqueued', async () => {
        const capped = await serverHost()
        const small = await makePersonFolder('labels-capped', {
          'parcel-6A12345678901.pdf': PARCEL_LABEL,
          'catalogue-2027.pdf': Buffer.concat([
            Buffer.from('%PDF-1.7\n'),
            Buffer.alloc(4096, 0x41),
            Buffer.from('\n%%EOF\n'),
          ]),
        })
        await bootDesk(
          { startServerWithSchema, createAuthenticatedAdmin },
          [printing('print-label', { folder: 'labels', path: '{{trigger.data.file}}' })],
          printerEnv(capped, small, { SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES: '1024' })
        )
        const label = await runByHand(request, 'print-label', { file: 'parcel-6A12345678901.pdf' })
        const catalogue = await runByHand(request, 'print-label', { file: 'catalogue-2027.pdf' })
        expect(label.status, label.error).toBe('completed')
        expect(stepError(catalogue, 'printSlip')).toMatch(/^file_too_large/)
        expect(await capped.callsOf('print')).toHaveLength(1)
      })
    }
  )
})
