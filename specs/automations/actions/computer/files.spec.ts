/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { link } from 'node:fs/promises'
import { join } from 'node:path'
import { expect } from '@/specs/fixtures'
import { parsedStepOutput } from '@/specs/fixtures/automations'
import { test } from '@/specs/fixtures/computer-desktop'
import {
  atelierNordDesk,
  byHand,
  fromPublicWebhook,
  makePersonFolder,
  removePersonFolders,
  runByHand,
  serverFolderEnv,
  sha256Of,
  stepError,
} from './computer-folders'
import { refusedAtelierNordApp, validateApp, type AutomationConfig } from './computer-runs'
import type { AppEncoded } from '@/domain/models/app'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the computer file operators: list, read, write, move, copy, import, export
 *
 * User Story: US-AUTOMATIONS-ACTIONS-COMPUTER-FILES
 * Source: docs/user-stories/as-developer/automations/actions/computer/files.md;
 *         src/domain/models/app/automations/actions/computer/{list,read,write,move,copy,import,export}.ts;
 *         ADR-115 D3 (the engine executes files), D5 (confinement, size), D6 (templates, run history)
 *
 * The engine executes every file operator itself (ADR-115 D3), so these criteria
 * run on a server the operator opened to the family: `SOVRIUM_COMPUTER_ACCESS=on`
 * and each folder bound with `SOVRIUM_COMPUTER_FOLDER_<NAME>` to a real temporary
 * directory. Granting a folder in the desktop app is `folders.spec.ts`'s.
 *
 * Automations that read run data into a location prop are started by hand by
 * an admin (closed, ADR-115 D6); the validation criteria use a public webhook
 * (open).
 *
 * Whole file on spawn: the folder bindings are read from the engine's
 * environment at boot.
 */

test.afterEach(removePersonFolders)

/** Atelier Nord's bank statement for November, as the bank exports it. */
const NOVEMBER_STATEMENT =
  'date,label,amount\n2026-11-03,Maison Lefèvre,1250.00\n2026-11-05,Boulangerie Roux,-38.40\n2026-11-12,URSSAF,-612.00\n'

/** A signed quote, as the PDF renderer produced it: binary, not UTF-8. */
const SIGNED_QUOTE = Buffer.concat([
  Buffer.from('%PDF-1.7\n%'),
  Buffer.from([0xe2, 0xe3, 0xcf, 0xd3, 0x0a, 0xff, 0xd8, 0x00, 0x9c]),
  Buffer.from('\n1 0 obj << /Type /Catalog >> endobj\nquote F-2026-1042, Maison Lefèvre\n%%EOF\n'),
])

/** Atelier Nord's general terms, a text kept with the quotes. */
const GENERAL_TERMS =
  'General terms of Atelier Nord: quotes are valid 30 days, payment within 30 days.\n'

/** November's payroll, kept in the HR folder no automation is granted. */
const PAYROLL = 'employee,net\nCamille Dubois,2410.00\n'

/** The draft the signed quote replaced. */
const DRAFT_QUOTE = Buffer.from('%PDF-1.7\nquote F-2026-1042 draft, not signed\n%%EOF\n')

/**
 * Start Atelier Nord's app on a server under `env`, its buckets declared, and
 * sign its admin in on `request`.
 */
const bootDesk = async (
  {
    startServerWithSchema,
    createAuthenticatedAdmin,
  }: Pick<ServerFixtures, 'startServerWithSchema' | 'createAuthenticatedAdmin'>,
  automations: readonly AutomationConfig[],
  env: Readonly<Record<string, string>>
): Promise<void> => {
  await startServerWithSchema(
    atelierNordDesk(automations, { buckets: [{ name: 'quotes' }, { name: 'statements' }] }),
    { mode: 'spawn', env }
  )
  await createAuthenticatedAdmin()
}

/** Upload `bytes` into bucket `bucket` as the signed-in admin, and return its key. */
const uploadToBucket = async (
  request: APIRequestContext,
  bucket: string,
  name: string,
  bytes: Buffer
): Promise<string> => {
  const upload = await request.post(`/api/buckets/${bucket}/files`, {
    multipart: { file: { name, mimeType: 'application/pdf', buffer: bytes } },
  })
  expect(upload.status(), `uploading ${name} into ${bucket}`).toBe(201)
  return ((await upload.json()) as { readonly key: string }).key
}

/** The bytes a bucket serves for `key`, or `undefined` when it holds nothing there. */
const bucketBytes = async (
  request: APIRequestContext,
  bucket: string,
  key: string
): Promise<Buffer | undefined> => {
  const answer = await request.get(`/api/buckets/${bucket}/files/${key}`)
  return answer.status() === 200 ? Buffer.from(await answer.body()) : undefined
}

/** One computer step named `name`, running `operator` on `props`. */
const fileStep = (
  name: string,
  operator: string,
  props: Record<string, unknown>
): AutomationConfig['actions'][number] & Readonly<Record<string, unknown>> =>
  ({ name, type: 'computer', operator, props }) as AutomationConfig['actions'][number] &
    Readonly<Record<string, unknown>>

/** An automation each scan landing in Scans starts, running `step`. */
const onScanArrival = (step: AutomationConfig['actions'][number]): AutomationConfig => ({
  name: 'file-scan',
  trigger: { type: 'folder', folder: 'scans' },
  actions: [step],
})

/** Atelier Nord's app holding one automation, the quotes bucket declared. */
const withQuotesBucket = (automation: AutomationConfig): AppEncoded =>
  atelierNordDesk([automation], { buckets: [{ name: 'quotes' }] })

/** A step's recorded output, as an object. */
const outputOf = (
  run: { readonly step: (name: string) => { readonly output?: unknown } },
  step: string
) => parsedStepOutput(run.step(step).output) as Record<string, unknown>

test.describe('US-AUTOMATIONS-ACTIONS-COMPUTER-FILES: List, read, write, move and copy files in a granted folder, and bridge them with buckets', () => {
  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-001: should list one level of a granted folder in name order, with each entry kind, size and modification time',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the owner's Bank folder, holding a statement, a note and last year's subfolder
      const bank = await makePersonFolder('bank', {
        'statement-2026-11.csv': NOVEMBER_STATEMENT,
        'notes.txt': 'Ask the accountant about the URSSAF line.\n',
        '2025/statement-2025-12.csv': 'date,label,amount\n',
      })
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          byHand('look-at-bank', [
            { name: 'listBank', type: 'computer', operator: 'list', props: { folder: 'bank' } },
          ]),
        ],
        serverFolderEnv({ bank })
      )

      // WHEN: the automation lists the Bank folder
      const run = await runByHand(request, 'look-at-bank')

      // THEN: one level is listed, in name order, the subfolder's own files left out
      expect(run.status, run.error).toBe('completed')
      const output = outputOf(run, 'listBank') as {
        readonly entries: readonly Record<string, unknown>[]
        readonly total: number
        readonly more: boolean
      }
      expect(output.entries.map((entry) => entry.name)).toEqual([
        '2025',
        'notes.txt',
        'statement-2026-11.csv',
      ])
      expect(output.total).toBe(3)
      expect(output.more).toBe(false)

      // AND: each entry says what it is, how large it is and when it changed
      expect(output.entries.map((entry) => entry.kind)).toEqual(['folder', 'file', 'file'])
      const statement = output.entries[2]
      expect(statement?.path).toBe('statement-2026-11.csv')
      expect(statement?.size).toBe(Buffer.byteLength(NOVEMBER_STATEMENT))
      const changed = Date.parse(String(statement?.modifiedAt))
      expect(Number.isNaN(changed)).toBe(false)
      expect(Math.abs(Date.now() - changed)).toBeLessThan(10 * 60_000)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-002: should give the first window of a folder holding more entries, the true total and more: true',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: a Scans folder holding 503 scanned receipts, more than one window
      const names = Array.from(
        { length: 503 },
        (_, index) => `scan-${String(index + 1).padStart(4, '0')}.pdf`
      )
      const scans = await makePersonFolder(
        'scans',
        Object.fromEntries(names.map((name) => [name, `%PDF-1.7\nreceipt ${name}\n%%EOF\n`]))
      )
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          byHand('look-at-scans', [
            { name: 'listScans', type: 'computer', operator: 'list', props: { folder: 'scans' } },
          ]),
        ],
        serverFolderEnv({ scans })
      )

      // WHEN: the automation lists it
      const run = await runByHand(request, 'look-at-scans')

      // THEN: it gives the first entries in name order, not all of them
      expect(run.status, run.error).toBe('completed')
      const output = outputOf(run, 'listScans') as {
        readonly entries: readonly { readonly name: string }[]
        readonly total: number
        readonly more: boolean
      }
      expect(output.entries.length).toBeGreaterThan(0)
      expect(output.entries.length).toBeLessThanOrEqual(500)
      expect(output.entries.map((entry) => entry.name)).toEqual(
        names.slice(0, output.entries.length)
      )

      // AND: it says how many there are in truth, and that some were left out
      expect(output.total).toBe(503)
      expect(output.more).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-003: should read the text of a UTF-8 file with its size, modification time and SHA-256, for a later step of the run to use',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the bank's November statement, read, then filed again by a later step from the text read
      const bank = await makePersonFolder('bank', { 'statement-2026-11.csv': NOVEMBER_STATEMENT })
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          byHand('file-statement', [
            {
              name: 'readStatement',
              type: 'computer',
              operator: 'read',
              props: { folder: 'bank', path: 'statement-2026-11.csv' },
            },
            {
              name: 'fileIt',
              type: 'computer',
              operator: 'write',
              props: {
                folder: 'bank',
                path: 'filed/2026-11.csv',
                content: '{{steps.readStatement.text}}',
              },
            },
          ]),
        ],
        serverFolderEnv({ bank })
      )

      // WHEN: the automation runs
      const run = await runByHand(request, 'file-statement')

      // THEN: the read step gives the file's size, modification time and SHA-256
      expect(run.status, run.error).toBe('completed')
      const read = outputOf(run, 'readStatement')
      expect(read.path).toBe('statement-2026-11.csv')
      expect(read.size).toBe(Buffer.byteLength(NOVEMBER_STATEMENT))
      expect(read.sha256).toBe(sha256Of(NOVEMBER_STATEMENT))
      expect(Number.isNaN(Date.parse(String(read.modifiedAt)))).toBe(false)

      // AND: the later step wrote exactly the text the read step read
      expect(await bank.text('filed/2026-11.csv')).toBe(NOVEMBER_STATEMENT)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-004: should refuse to read a file that is not UTF-8 text with file_type_refused, saying to import it into a bucket',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the signed quote, a PDF, in the Quotes folder
      const quotes = await makePersonFolder('quotes', { 'quote-1042.pdf': SIGNED_QUOTE })
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          byHand('read-quote', [
            {
              name: 'readQuote',
              type: 'computer',
              operator: 'read',
              props: { folder: 'quotes', path: 'quote-1042.pdf' },
            },
          ]),
        ],
        serverFolderEnv({ quotes })
      )

      // WHEN: the automation tries to read it as text
      const run = await runByHand(request, 'read-quote')

      // THEN: the step fails file_type_refused, pointing to import and a bucket
      expect(run.status).toBe('failed')
      const error = stepError(run, 'readQuote')
      expect(error).toMatch(/^file_type_refused/)
      expect(error).toContain('import')
      expect(error).toContain('bucket')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-005: should write the file and its missing subfolders, leaving no partial file beside it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: an empty Reports folder, and a report for November to save in a subfolder per year
      const reports = await makePersonFolder('reports')
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          byHand('save-report', [
            {
              name: 'saveReport',
              type: 'computer',
              operator: 'write',
              props: {
                folder: 'reports',
                path: '{{trigger.data.year}}/november.csv',
                content: '{{trigger.data.csv}}',
              },
            },
          ]),
        ],
        serverFolderEnv({ reports })
      )

      // WHEN: the November report is saved under 2026
      const run = await runByHand(request, 'save-report', { year: '2026', csv: NOVEMBER_STATEMENT })

      // THEN: the subfolder was created and holds the whole file, and nothing else
      expect(run.status, run.error).toBe('completed')
      expect(await reports.names()).toEqual(['2026'])
      expect(await reports.names('2026')).toEqual(['november.csv'])
      expect(await reports.text('2026/november.csv')).toBe(NOVEMBER_STATEMENT)

      // AND: the step says what it wrote
      expect(outputOf(run, 'saveReport')).toEqual({
        path: '2026/november.csv',
        size: Buffer.byteLength(NOVEMBER_STATEMENT),
        sha256: sha256Of(NOVEMBER_STATEMENT),
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-006: should fail write, move, copy and export onto an existing file with file_exists and keep it, and replace it with replace: true',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: Maison Lefèvre's signed quote in the Quotes folder, its draft beside it, and the
      // signed quote again in the quotes bucket
      const quotes = await makePersonFolder('quotes', {
        'lefevre/quote-1042.pdf': SIGNED_QUOTE,
        'lefevre/draft.pdf': DRAFT_QUOTE,
      })
      const target = 'lefevre/quote-1042.pdf'
      const onto = (replace: boolean): AutomationConfig[] => {
        const suffix = replace ? '-replacing' : ''
        return [
          byHand(`write-over${suffix}`, [
            {
              name: 'step',
              type: 'computer',
              operator: 'write',
              props: {
                folder: 'quotes',
                path: target,
                content: 'quote F-2026-1042, retyped',
                replace,
              },
            },
          ]),
          byHand(`move-over${suffix}`, [
            {
              name: 'step',
              type: 'computer',
              operator: 'move',
              props: { folder: 'quotes', path: 'lefevre/draft.pdf', to: target, replace },
            },
          ]),
          byHand(`copy-over${suffix}`, [
            {
              name: 'step',
              type: 'computer',
              operator: 'copy',
              props: { folder: 'quotes', path: 'lefevre/draft.pdf', to: target, replace },
            },
          ]),
          byHand(`export-over${suffix}`, [
            {
              name: 'step',
              type: 'computer',
              operator: 'export',
              props: {
                bucket: 'quotes',
                key: '{{trigger.data.key}}',
                folder: 'quotes',
                path: target,
                replace,
              },
            },
          ]),
        ]
      }
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [...onto(false), ...onto(true)],
        serverFolderEnv({ quotes })
      )
      const key = await uploadToBucket(
        request,
        'quotes',
        'quote-1042-countersigned.pdf',
        Buffer.concat([SIGNED_QUOTE, Buffer.from('countersigned\n')])
      )

      // WHEN: each operator is asked to put a file where the signed quote is, without replace
      for (const automation of ['write-over', 'move-over', 'copy-over', 'export-over']) {
        const run = await runByHand(request, automation, { key })

        // THEN: each fails file_exists, and the signed quote is unchanged
        expect(run.status, automation).toBe('failed')
        expect(stepError(run, 'step'), automation).toMatch(/^file_exists/)
        expect((await quotes.bytes(target)).equals(SIGNED_QUOTE), automation).toBe(true)
      }
      expect(await quotes.has('lefevre/draft.pdf')).toBe(true)

      // WHEN: the export is asked again, with replace: true
      const exported = await runByHand(request, 'export-over-replacing', { key })

      // THEN: the bucket's file replaced it
      expect(exported.status, exported.error).toBe('completed')
      expect(
        (await quotes.bytes(target)).equals(
          Buffer.concat([SIGNED_QUOTE, Buffer.from('countersigned\n')])
        )
      ).toBe(true)

      // WHEN: the copy, the write and the move are asked again, with replace: true
      const copied = await runByHand(request, 'copy-over-replacing')
      expect(copied.status, copied.error).toBe('completed')
      expect((await quotes.bytes(target)).equals(DRAFT_QUOTE)).toBe(true)
      const written = await runByHand(request, 'write-over-replacing')
      expect(written.status, written.error).toBe('completed')
      expect(await quotes.text(target)).toBe('quote F-2026-1042, retyped')
      const moved = await runByHand(request, 'move-over-replacing')

      // THEN: each replaced it in turn, and the move took the draft away
      expect(moved.status, moved.error).toBe('completed')
      expect((await quotes.bytes(target)).equals(DRAFT_QUOTE)).toBe(true)
      expect(await quotes.has('lefevre/draft.pdf')).toBe(false)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-007: should fail read, move, copy and import of a missing file with file_not_found, naming the folder and the path',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: a Quotes folder that holds quote 1042 but not quote 9999
      const quotes = await makePersonFolder('quotes', { 'lefevre/quote-1042.pdf': SIGNED_QUOTE })
      const missing = 'lefevre/quote-9999.pdf'
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          byHand('read-missing', [
            {
              name: 'step',
              type: 'computer',
              operator: 'read',
              props: { folder: 'quotes', path: missing },
            },
          ]),
          byHand('move-missing', [
            {
              name: 'step',
              type: 'computer',
              operator: 'move',
              props: { folder: 'quotes', path: missing, to: 'sent/quote-9999.pdf' },
            },
          ]),
          byHand('copy-missing', [
            {
              name: 'step',
              type: 'computer',
              operator: 'copy',
              props: { folder: 'quotes', path: missing, to: 'sent/quote-9999.pdf' },
            },
          ]),
          byHand('import-missing', [
            {
              name: 'step',
              type: 'computer',
              operator: 'import',
              props: { folder: 'quotes', path: missing, bucket: 'quotes' },
            },
          ]),
        ],
        serverFolderEnv({ quotes })
      )

      for (const automation of ['read-missing', 'move-missing', 'copy-missing', 'import-missing']) {
        // WHEN: the operator is asked for quote 9999
        const run = await runByHand(request, automation)

        // THEN: the step fails file_not_found, naming the folder and the path inside it
        expect(run.status, automation).toBe('failed')
        const error = stepError(run, 'step')
        expect(error, automation).toMatch(/^file_not_found/)
        expect(error, automation).toContain('quotes')
        expect(error, automation).toContain(missing)
      }

      // AND: nothing was created by the attempts
      expect(await quotes.names()).toEqual(['lefevre'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-008: should rename a file inside its folder and move it into another granted folder, the source gone and the target holding the same bytes',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: two unpaid invoices in Invoices, and an empty Paid folder
      const invoice1042 = Buffer.from(
        '%PDF-1.7\ninvoice F-2026-1042, Maison Lefèvre, 1250.00 EUR\n%%EOF\n'
      )
      const invoice1043 = Buffer.from(
        '%PDF-1.7\ninvoice F-2026-1043, Boulangerie Roux, 380.00 EUR\n%%EOF\n'
      )
      const invoices = await makePersonFolder('invoices', {
        'f-1042.pdf': invoice1042,
        'f-1043.pdf': invoice1043,
      })
      const paid = await makePersonFolder('paid')
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          byHand('mark-paid-in-place', [
            {
              name: 'rename',
              type: 'computer',
              operator: 'move',
              props: { folder: 'invoices', path: 'f-1042.pdf', to: 'f-1042-paid.pdf' },
            },
          ]),
          byHand('file-paid', [
            {
              name: 'moveToPaid',
              type: 'computer',
              operator: 'move',
              props: {
                folder: 'invoices',
                path: 'f-1043.pdf',
                to: '2026/f-1043.pdf',
                toFolder: 'paid',
              },
            },
          ]),
        ],
        serverFolderEnv({ invoices, paid })
      )

      // WHEN: invoice 1042 is renamed in place
      const renamed = await runByHand(request, 'mark-paid-in-place')

      // THEN: only the new name is there, holding the same bytes
      expect(renamed.status, renamed.error).toBe('completed')
      expect(await invoices.has('f-1042.pdf')).toBe(false)
      expect((await invoices.bytes('f-1042-paid.pdf')).equals(invoice1042)).toBe(true)
      expect(outputOf(renamed, 'rename')).toMatchObject({
        path: 'f-1042.pdf',
        to: 'f-1042-paid.pdf',
      })

      // WHEN: invoice 1043 is moved into the Paid folder
      const moved = await runByHand(request, 'file-paid')

      // THEN: it left Invoices and is in Paid with the same bytes
      expect(moved.status, moved.error).toBe('completed')
      expect(await invoices.has('f-1043.pdf')).toBe(false)
      expect((await paid.bytes('2026/f-1043.pdf')).equals(invoice1043)).toBe(true)
      expect(outputOf(moved, 'moveToPaid')).toEqual({
        path: 'f-1043.pdf',
        toFolder: 'paid',
        to: '2026/f-1043.pdf',
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-009: should copy a file, leaving the source unchanged and the copy holding the same bytes',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: Maison Lefèvre's signed contract in Contracts
      const contracts = await makePersonFolder('contracts', {
        'lefevre/contract-2026.pdf': SIGNED_QUOTE,
      })
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          byHand('archive-contract', [
            {
              name: 'archive',
              type: 'computer',
              operator: 'copy',
              props: {
                folder: 'contracts',
                path: 'lefevre/contract-2026.pdf',
                to: 'archive/lefevre-2026.pdf',
              },
            },
          ]),
        ],
        serverFolderEnv({ contracts })
      )

      // WHEN: the contract is copied into the archive subfolder
      const run = await runByHand(request, 'archive-contract')

      // THEN: the source is unchanged and the copy holds the same bytes
      expect(run.status, run.error).toBe('completed')
      expect((await contracts.bytes('lefevre/contract-2026.pdf')).equals(SIGNED_QUOTE)).toBe(true)
      expect((await contracts.bytes('archive/lefevre-2026.pdf')).equals(SIGNED_QUOTE)).toBe(true)

      // AND: the step says what it copied
      expect(outputOf(run, 'archive')).toEqual({
        path: 'lefevre/contract-2026.pdf',
        toFolder: 'contracts',
        to: 'archive/lefevre-2026.pdf',
        size: SIGNED_QUOTE.length,
        sha256: sha256Of(SIGNED_QUOTE),
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-010: should fail a move or a copy into a folder nobody granted with folder_not_bound, the source unchanged',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: Invoices is bound, but the accountant's folder was never bound on this server
      const invoices = await makePersonFolder('invoices', { 'f-1042.pdf': SIGNED_QUOTE })
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          byHand('send-to-accountant', [
            {
              name: 'step',
              type: 'computer',
              operator: 'move',
              props: {
                folder: 'invoices',
                path: 'f-1042.pdf',
                to: 'f-1042.pdf',
                toFolder: 'accountant',
              },
            },
          ]),
          byHand('copy-to-accountant', [
            {
              name: 'step',
              type: 'computer',
              operator: 'copy',
              props: {
                folder: 'invoices',
                path: 'f-1042.pdf',
                to: 'f-1042.pdf',
                toFolder: 'accountant',
              },
            },
          ]),
        ],
        serverFolderEnv({ invoices })
      )

      for (const automation of ['send-to-accountant', 'copy-to-accountant']) {
        // WHEN: the invoice is sent to the unbound folder
        const run = await runByHand(request, automation)

        // THEN: the step fails folder_not_bound naming that folder
        expect(run.status, automation).toBe('failed')
        const error = stepError(run, 'step')
        expect(error, automation).toMatch(/^folder_not_bound/)
        expect(error, automation).toContain('accountant')

        // AND: the invoice is where it was, unchanged, alone
        expect((await invoices.bytes('f-1042.pdf')).equals(SIGNED_QUOTE), automation).toBe(true)
        expect(await invoices.names(), automation).toEqual(['f-1042.pdf'])
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-011: should import a file of the folder into the named bucket, the returned key serving the same bytes',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the bank's November statement in the Bank folder, and the app's statements bucket
      const bank = await makePersonFolder('bank', { 'statement-2026-11.csv': NOVEMBER_STATEMENT })
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          byHand('take-statement', [
            {
              name: 'importStatement',
              type: 'computer',
              operator: 'import',
              props: {
                folder: 'bank',
                path: 'statement-2026-11.csv',
                bucket: 'statements',
                key: 'bank/2026-11.csv',
              },
            },
          ]),
        ],
        serverFolderEnv({ bank })
      )

      // WHEN: the statement is imported
      const run = await runByHand(request, 'take-statement')

      // THEN: the step answers the stored file
      expect(run.status, run.error).toBe('completed')
      const stored = outputOf(run, 'importStatement')
      expect(stored.size).toBe(Buffer.byteLength(NOVEMBER_STATEMENT))
      expect(stored.filename).toBe('statement-2026-11.csv')
      expect(typeof stored.key).toBe('string')

      // AND: the bucket serves the same bytes under the returned key
      const served = await bucketBytes(request, 'statements', String(stored.key))
      expect(served?.toString('utf-8')).toBe(NOVEMBER_STATEMENT)

      // AND: the file is still in the folder
      expect(await bank.text('statement-2026-11.csv')).toBe(NOVEMBER_STATEMENT)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-012: should export a bucket file into the folder with the same bytes',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the signed quote in the quotes bucket, and the owner's empty Quotes folder
      const quotes = await makePersonFolder('quotes')
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          byHand('save-quote', [
            {
              name: 'saveQuote',
              type: 'computer',
              operator: 'export',
              props: {
                bucket: 'quotes',
                key: '{{trigger.data.key}}',
                folder: 'quotes',
                path: '{{trigger.data.customer}}/quote-{{trigger.data.number}}.pdf',
              },
            },
          ]),
        ],
        serverFolderEnv({ quotes })
      )
      const key = await uploadToBucket(request, 'quotes', 'quote-1042.pdf', SIGNED_QUOTE)

      // WHEN: the quote is saved into the customer's subfolder
      const run = await runByHand(request, 'save-quote', {
        key,
        customer: 'lefevre',
        number: '1042',
      })

      // THEN: the folder holds the same bytes, and the step says what it wrote
      expect(run.status, run.error).toBe('completed')
      expect((await quotes.bytes('lefevre/quote-1042.pdf')).equals(SIGNED_QUOTE)).toBe(true)
      expect(outputOf(run, 'saveQuote')).toEqual({
        path: 'lefevre/quote-1042.pdf',
        size: SIGNED_QUOTE.length,
        sha256: sha256Of(SIGNED_QUOTE),
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-013: should fail a read, write, copy, import or export over the transfer limit with file_too_large, writing nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: an operator limit of 1024 bytes per file, and a 4096-byte scan in the Scans folder and in the quotes bucket
      const scan = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(4087, 0x41)])
      const scans = await makePersonFolder('scans', {
        'big-scan.pdf': scan,
        'big-scan.txt': 'A'.repeat(4096),
      })
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          byHand('read-big', [fileStep('step', 'read', { folder: 'scans', path: 'big-scan.txt' })]),
          byHand('write-big', [
            fileStep('step', 'write', {
              folder: 'scans',
              path: 'written.txt',
              content: '{{trigger.data.text}}',
            }),
          ]),
          byHand('copy-big', [
            fileStep('step', 'copy', { folder: 'scans', path: 'big-scan.pdf', to: 'copy.pdf' }),
          ]),
          byHand('import-big', [
            fileStep('step', 'import', {
              folder: 'scans',
              path: 'big-scan.pdf',
              bucket: 'quotes',
              key: 'imported/big-scan.pdf',
            }),
          ]),
          byHand('export-big', [
            fileStep('step', 'export', {
              bucket: 'quotes',
              key: '{{trigger.data.key}}',
              folder: 'scans',
              path: 'exported.pdf',
            }),
          ]),
        ],
        serverFolderEnv({ scans }, { SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES: '1024' })
      )
      const key = await uploadToBucket(request, 'quotes', 'big-scan.pdf', scan)

      for (const automation of ['read-big', 'write-big', 'copy-big', 'import-big', 'export-big']) {
        // WHEN: each operator is asked to move 4096 bytes
        const run = await runByHand(request, automation, { text: 'B'.repeat(2048), key })

        // THEN: each fails file_too_large
        expect(run.status, automation).toBe('failed')
        expect(stepError(run, 'step'), automation).toMatch(/^file_too_large/)
      }

      // AND: nothing was written into the folder or the bucket
      expect(await scans.names()).toEqual(['big-scan.pdf', 'big-scan.txt'])
      expect(await bucketBytes(request, 'quotes', 'imported/big-scan.pdf')).toBeUndefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-014: should refuse at validation an import or export step naming a bucket the app does not declare, naming the bucket',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: an import and an export step naming the bucket "invoice-archive", which the app does not declare
      const importing = withQuotesBucket(
        fromPublicWebhook('take-invoice', [
          {
            name: 'importInvoice',
            type: 'computer',
            operator: 'import',
            props: { folder: 'invoices', path: 'f-1042.pdf', bucket: 'invoice-archive' },
          },
        ])
      )
      const exporting = withQuotesBucket(
        fromPublicWebhook('save-invoice', [
          {
            name: 'exportInvoice',
            type: 'computer',
            operator: 'export',
            props: {
              bucket: 'invoice-archive',
              key: 'f-1042.pdf',
              folder: 'invoices',
              path: 'f-1042.pdf',
            },
          },
        ])
      )
      const control = withQuotesBucket(
        fromPublicWebhook('save-quote', [
          {
            name: 'exportQuote',
            type: 'computer',
            operator: 'export',
            props: { bucket: 'quotes', key: 'q-1042.pdf', folder: 'quotes', path: 'q-1042.pdf' },
          },
        ])
      )

      // WHEN: each is validated
      const accepted = await validateApp(control)
      const refusedImport = await validateApp(importing)
      const refusedExport = await validateApp(exporting)

      // THEN: the step on a declared bucket is accepted
      expect(accepted.exitCode, accepted.text).toBe(0)

      // AND: both steps on the undeclared bucket are refused, naming it and the step
      for (const [refused, step] of [
        [refusedImport, 'importInvoice'],
        [refusedExport, 'exportInvoice'],
      ] as const) {
        expect(refused.exitCode, step).not.toBe(0)
        expect(refused.text, step).toContain('invoice-archive')
        expect(refused.text, step).toContain(step)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-015: should refuse at validation a file step lacking a prop its operator needs, or carrying one it does not take, naming the step, the operator and the prop',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a move with no destination, a read given replace, and a read written right
      const lacking = refusedAtelierNordApp('tidy-invoices', [
        {
          name: 'movePaid',
          type: 'computer',
          operator: 'move',
          props: { folder: 'invoices', path: 'f-1042.pdf' },
        },
      ])
      const extra = refusedAtelierNordApp('read-statement', [
        {
          name: 'readStatement',
          type: 'computer',
          operator: 'read',
          props: { folder: 'bank', path: 'statement.csv', replace: true },
        },
      ])
      const control = refusedAtelierNordApp('read-statement', [
        {
          name: 'readStatement',
          type: 'computer',
          operator: 'read',
          props: { folder: 'bank', path: 'statement.csv' },
        },
      ])

      // WHEN: each is validated
      const accepted = await validateApp(control)
      const missing = await validateApp(lacking)
      const unknown = await validateApp(extra)

      // THEN: the step written right is accepted
      expect(accepted.exitCode, accepted.text).toBe(0)

      // AND: the missing destination is refused at that prop of that step
      expect(missing.exitCode).not.toBe(0)
      expect(missing.text).toContain('["automations"][0]["actions"][0]["props"]["to"]')

      // AND: the prop read does not take is refused, naming it and what read accepts instead
      expect(unknown.exitCode).not.toBe(0)
      expect(unknown.text).toContain("'replace'")
      expect(unknown.text).toContain('automations[0].actions[0].props')
      expect(unknown.text).toContain('folder, path')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-016: should refuse at validation a template in a location prop of an automation anyone may start, and accept one in content',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a public webhook whose steps read their location from what the caller posts, prop by prop
      const open = (step: AutomationConfig['actions'][number]): AppEncoded =>
        atelierNordDesk([fromPublicWebhook('save-quote', [step])], {
          buckets: [{ name: 'quotes' }],
        })
      const refusedProps: readonly [string, AppEncoded][] = [
        [
          'path',
          open({
            name: 'saveQuote',
            type: 'computer',
            operator: 'write',
            props: { folder: 'quotes', path: '{{trigger.data.file}}', content: 'quote' },
          }),
        ],
        [
          'to',
          open({
            name: 'saveQuote',
            type: 'computer',
            operator: 'copy',
            props: { folder: 'quotes', path: 'quote.pdf', to: '{{trigger.data.file}}' },
          }),
        ],
        [
          'key',
          open({
            name: 'saveQuote',
            type: 'computer',
            operator: 'export',
            props: {
              bucket: 'quotes',
              key: '{{trigger.data.key}}',
              folder: 'quotes',
              path: 'quote.pdf',
            },
          }),
        ],
        [
          'key',
          open({
            name: 'saveQuote',
            type: 'computer',
            operator: 'import',
            props: {
              folder: 'quotes',
              path: 'quote.pdf',
              bucket: 'quotes',
              key: '{{trigger.data.key}}',
            },
          }),
        ],
      ]
      const writtenLiterally = refusedAtelierNordApp('save-quote', [
        {
          name: 'saveQuote',
          type: 'computer',
          operator: 'move',
          props: {
            folder: '{{trigger.data.folder}}',
            path: 'quote.pdf',
            to: 'sent/quote.pdf',
            toFolder: '{{trigger.data.to}}',
          },
        },
      ])
      const contentFromCaller = open({
        name: 'saveQuote',
        type: 'computer',
        operator: 'write',
        props: {
          folder: 'quotes',
          path: 'inbox/latest-request.txt',
          content: '{{trigger.data.message}}',
          replace: true,
        },
      })

      // WHEN: each is validated
      const accepted = await validateApp(contentFromCaller)

      // THEN: content read from the caller is accepted: it is text written, not a place reached
      expect(accepted.exitCode, accepted.text).toBe(0)

      // AND: each location prop read from the caller is refused, naming the prop and the step
      for (const [prop, app] of refusedProps) {
        const refused = await validateApp(app)
        expect(refused.exitCode, prop).not.toBe(0)
        expect(refused.text, prop).toContain('saveQuote')
        expect(refused.text, prop).toContain(prop)
      }

      // AND: a folder or a destination folder read from the caller is refused at those props
      const folders = await validateApp(writtenLiterally)
      expect(folders.exitCode).not.toBe(0)
      expect(folders.text).toContain('props.folder')
      expect(folders.text).toContain('props.toFolder')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-017: should keep in run history the folder, path, size, modification time and SHA-256 of a read and a write, and none of the content',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: a statement carrying the company's IBAN, read and filed again by the same run
      const iban = 'FR76 3000 6000 0112 3456 7890 189'
      const statement = `${NOVEMBER_STATEMENT}2026-11-30,Closing balance for ${iban},4210.55\n`
      const bank = await makePersonFolder('bank', { 'statement-2026-11.csv': statement })
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          byHand('file-statement', [
            {
              name: 'readStatement',
              type: 'computer',
              operator: 'read',
              props: { folder: 'bank', path: 'statement-2026-11.csv' },
            },
            {
              name: 'fileIt',
              type: 'computer',
              operator: 'write',
              props: {
                folder: 'bank',
                path: 'filed/2026-11.csv',
                content: '{{steps.readStatement.text}}',
              },
            },
          ]),
        ],
        serverFolderEnv({ bank })
      )

      // WHEN: the run reads the statement and files it
      const run = await runByHand(request, 'file-statement')

      // THEN: the IBAN did travel: the filed copy holds it
      expect(run.status, run.error).toBe('completed')
      expect(await bank.text('filed/2026-11.csv')).toContain(iban)

      // AND: run history names each file by folder and path, with its size and SHA-256
      const rows = JSON.stringify(
        (
          await executeQuery('SELECT * FROM system.automation_run_steps WHERE run_id = $1', [
            run.id,
          ])
        ).rows
      )
      const history = `${run.raw}\n${rows}`
      expect(history).toContain('statement-2026-11.csv')
      expect(history).toContain('filed/2026-11.csv')
      expect(history).toContain(sha256Of(statement))
      expect(history).toContain(String(Buffer.byteLength(statement)))
      const read = outputOf(run, 'readStatement')
      expect(Number.isNaN(Date.parse(String(read.modifiedAt)))).toBe(false)

      // AND: no part of the content is kept, neither from the read nor from the write
      expect(history).not.toContain(iban)
      expect(history).not.toContain('Boulangerie Roux')
    }
  )

  test(
    "APP-AUTOMATION-ACTION-COMPUTER-FILES-018: should keep only the outcome and duration of a confidential automation's file step",
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the payroll export, read by a confidential automation, and the same read by a plain one
      const payroll = 'employee,net\nCamille Martin,2840.12\nLéa Roux,2310.75\n'
      const hr = await makePersonFolder('hr', { 'payroll-2026-11.csv': payroll })
      const readPayroll = {
        name: 'readPayroll',
        type: 'computer',
        operator: 'read',
        props: { folder: 'hr', path: 'payroll-2026-11.csv' },
      } as const
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          { ...byHand('read-payroll-confidential', [readPayroll]), confidential: true },
          byHand('read-payroll', [readPayroll]),
        ],
        serverFolderEnv({ hr })
      )
      const historyOf = async (runId: string) =>
        JSON.stringify(
          (
            await executeQuery('SELECT * FROM system.automation_run_steps WHERE run_id = $1', [
              runId,
            ])
          ).rows
        )

      // WHEN: both read the payroll
      const plain = await runByHand(request, 'read-payroll')
      const secret = await runByHand(request, 'read-payroll-confidential')

      // THEN: both succeeded, and the plain one's history names the file and its SHA-256
      expect(plain.status, plain.error).toBe('completed')
      expect(secret.status, secret.error).toBe('completed')
      expect(await historyOf(plain.id)).toContain(sha256Of(payroll))

      // AND: the confidential one's history keeps no path, size or hash of it
      const kept = `${secret.raw}\n${await historyOf(secret.id)}`
      expect(kept).not.toContain('payroll-2026-11.csv')
      expect(kept).not.toContain(sha256Of(payroll))
      expect(kept).not.toContain('Camille Martin')
      expect(
        Object.keys((parsedStepOutput(secret.step('readPayroll').output) ?? {}) as object).sort()
      ).toEqual(['durationMs'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-019: should act once per item for a file step inside a loop, each with its own rendered path',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: an automation that saves one receipt per paid invoice, in each customer's subfolder
      const receipts = await makePersonFolder('receipts')
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          byHand('save-receipts', [
            {
              name: 'eachInvoice',
              type: 'loop',
              operator: 'each',
              props: {
                items: '{{trigger.data.invoices}}',
                actions: [
                  {
                    name: 'saveReceipt',
                    type: 'computer',
                    operator: 'write',
                    props: {
                      folder: 'receipts',
                      path: '{{loop.item.customer}}/receipt-{{loop.item.number}}.txt',
                      content: 'Received {{loop.item.total}} EUR for invoice {{loop.item.number}}.',
                    },
                  },
                ],
              },
            },
          ]),
        ],
        serverFolderEnv({ receipts })
      )

      // WHEN: three invoices are paid
      const run = await runByHand(request, 'save-receipts', {
        invoices: [
          { customer: 'lefevre', number: 'F-1042', total: '1250.00' },
          { customer: 'roux', number: 'F-1043', total: '380.00' },
          { customer: 'lefevre', number: 'F-1044', total: '95.50' },
        ],
      })

      // THEN: three receipts were written, each where its own item put it
      expect(run.status, run.error).toBe('completed')
      expect(await receipts.names()).toEqual(['lefevre', 'roux'])
      expect(await receipts.names('lefevre')).toEqual(['receipt-F-1042.txt', 'receipt-F-1044.txt'])
      expect(await receipts.text('roux/receipt-F-1043.txt')).toBe(
        'Received 380.00 EUR for invoice F-1043.'
      )
      expect(await receipts.text('lefevre/receipt-F-1044.txt')).toBe(
        'Received 95.50 EUR for invoice F-1044.'
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-020: should fail a file step with computer_unavailable with the family off, and act on a folder bound by environment variable without the desktop app',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: a server where the Reports folder is bound, but computer access was never turned on
      const reports = await makePersonFolder('reports')
      const saveReport = [
        byHand('save-report', [
          {
            name: 'saveReport',
            type: 'computer',
            operator: 'write',
            props: { folder: 'reports', path: 'november.csv', content: NOVEMBER_STATEMENT },
          },
        ]),
      ]
      const { SOVRIUM_COMPUTER_ACCESS: _on, ...boundOnly } = serverFolderEnv({ reports })
      await bootDesk({ startServerWithSchema, createAuthenticatedAdmin }, saveReport, {
        ...boundOnly,
        SOVRIUM_COMPUTER_ACCESS: '',
      })

      // WHEN: the report is saved
      const off = await runByHand(request, 'save-report')

      // THEN: the step fails computer_unavailable and nothing is written
      expect(off.status).toBe('failed')
      expect(stepError(off, 'saveReport')).toMatch(/^computer_unavailable/)
      expect(await reports.names()).toEqual([])

      // WHEN: the operator turns computer access on, still without the desktop app, and the report is saved again
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        saveReport,
        serverFolderEnv({ reports })
      )
      const on = await runByHand(request, 'save-report')

      // THEN: the engine wrote it into the bound folder itself
      expect(on.status, on.error).toBe('completed')
      expect(await reports.text('november.csv')).toBe(NOVEMBER_STATEMENT)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-021: should accept in a folder-triggered automation a step naming the arriving file in the trigger own folder and placing it under its own name, and refuse the arriving file anywhere else in a location prop',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: an automation started by each scan landing in Scans, holding the step under test
      const onScan = (step: AutomationConfig['actions'][number]): AppEncoded =>
        atelierNordDesk(
          [{ name: 'file-scan', trigger: { type: 'folder', folder: 'scans' }, actions: [step] }],
          { buckets: [{ name: 'quotes' }] }
        )
      const filedUnderItsName = onScan({
        name: 'fileScan',
        type: 'computer',
        operator: 'copy',
        props: {
          folder: 'scans',
          path: '{{trigger.data.file.path}}',
          to: 'processed/2026/{{trigger.data.file.name}}',
        },
      })
      const keptInBucket = onScan({
        name: 'keepScan',
        type: 'computer',
        operator: 'import',
        props: {
          folder: 'scans',
          path: '{{trigger.data.file.path}}',
          bucket: 'quotes',
          key: 'scans/{{trigger.data.file.name}}',
        },
      })
      const refused: readonly [string, string, AppEncoded][] = [
        [
          'readBank',
          'path',
          onScan({
            name: 'readBank',
            type: 'computer',
            operator: 'read',
            props: { folder: 'bank', path: '{{trigger.data.file.path}}' },
          }),
        ],
        [
          'fileByName',
          'to',
          onScan({
            name: 'fileByName',
            type: 'computer',
            operator: 'copy',
            props: {
              folder: 'scans',
              path: '{{trigger.data.file.path}}',
              to: '{{trigger.data.file.name}}/copy.pdf',
            },
          }),
        ],
        [
          'readBySize',
          'path',
          onScan({
            name: 'readBySize',
            type: 'computer',
            operator: 'read',
            props: { folder: 'scans', path: 'sizes/{{trigger.data.file.size}}.pdf' },
          }),
        ],
      ]

      // WHEN: the step filing the scan under its own name, and the step keeping it in a bucket, are validated
      const [filing, keeping] = await Promise.all([
        validateApp(filedUnderItsName),
        validateApp(keptInBucket),
      ])

      // THEN: both are accepted: the arriving file named in its own folder, placed under its own name
      expect(filing.exitCode, filing.text).toBe(0)
      expect(keeping.exitCode, keeping.text).toBe(0)

      for (const [step, prop, app] of refused) {
        // WHEN: the arriving file reaches a location prop any other way
        const answer = await validateApp(app)

        // THEN: it is refused, naming the step and the prop: the file's name is chosen by whoever filled the folder
        expect(answer.exitCode, step).not.toBe(0)
        expect(answer.text, step).toContain(step)
        expect(answer.text, step).toContain(prop)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-022: should list a file that has another name on the disk as a file, and refuse to read or copy it with file_type_refused',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: Quotes holds the general terms, and a second name for the payroll file kept in an ungranted HR folder
      const hr = await makePersonFolder('hr', { 'payroll-2026-11.csv': PAYROLL })
      const quotes = await makePersonFolder('quotes', { 'terms.txt': GENERAL_TERMS })
      await link(join(hr.path, 'payroll-2026-11.csv'), join(quotes.path, 'payroll.csv'))
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [
          byHand('list-quotes', [fileStep('listQuotes', 'list', { folder: 'quotes' })]),
          byHand('read-quote', [
            fileStep('step', 'read', { folder: 'quotes', path: '{{trigger.data.file}}' }),
          ]),
          byHand('copy-quote', [
            fileStep('step', 'copy', {
              folder: 'quotes',
              path: '{{trigger.data.file}}',
              to: 'copies/{{trigger.data.file}}',
            }),
          ]),
        ],
        serverFolderEnv({ quotes })
      )

      // WHEN: Quotes is listed
      const listed = await runByHand(request, 'list-quotes')

      // THEN: both entries are listed as files
      expect(listed.status, listed.error).toBe('completed')
      const { entries } = outputOf(listed, 'listQuotes') as {
        readonly entries: readonly { readonly name: string; readonly kind: string }[]
      }
      expect(Object.fromEntries(entries.map((entry) => [entry.name, entry.kind]))).toEqual({
        'payroll.csv': 'file',
        'terms.txt': 'file',
      })

      // WHEN: the terms are read (the control), then the second name of the payroll file is read and copied
      const terms = await runByHand(request, 'read-quote', { file: 'terms.txt' })
      const read = await runByHand(request, 'read-quote', { file: 'payroll.csv' })
      const copied = await runByHand(request, 'copy-quote', { file: 'payroll.csv' })

      // THEN: the terms are read, and the read and the copy of the payroll file each fail file_type_refused, saying why
      expect(terms.status, terms.error).toBe('completed')
      expect(outputOf(terms, 'step').sha256).toBe(sha256Of(GENERAL_TERMS))
      for (const run of [read, copied]) {
        expect(stepError(run, 'step')).toMatch(/^file_type_refused/)
        expect(stepError(run, 'step')).toContain('hard link')
        expect(run.raw).not.toContain('Camille Dubois')
      }

      // AND: nothing was copied
      expect(await quotes.has('copies/payroll.csv')).toBe(false)
    }
  )

  // The file's ONE @regression: one step per criterion, three boots (the
  // operator's server, the same server under a 1024-byte transfer limit, and
  // a server with the family off then on).
  test(
    'APP-AUTOMATION-ACTION-COMPUTER-FILES-REGRESSION: the owner lists, reads, writes, moves, copies, imports and exports files in her folders, and is told why when a step cannot',
    { tag: ['@regression', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      const fixtures = { startServerWithSchema, createAuthenticatedAdmin }

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-014: an import or export naming an undeclared bucket is refused', async () => {
        const refused = await validateApp(
          atelierNordDesk(
            [
              fromPublicWebhook('take-invoice', [
                fileStep('importInvoice', 'import', {
                  folder: 'invoices',
                  path: 'f-1042.pdf',
                  bucket: 'invoice-archive',
                }),
              ]),
            ],
            { buckets: [{ name: 'quotes' }] }
          )
        )
        expect(refused.exitCode).not.toBe(0)
        expect(refused.text).toContain('invoice-archive')
        expect(refused.text).toContain('importInvoice')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-015: a missing or an unknown prop is refused at that prop', async () => {
        const missing = await validateApp(
          refusedAtelierNordApp('tidy-invoices', [
            fileStep('movePaid', 'move', { folder: 'invoices', path: 'f-1042.pdf' }),
          ])
        )
        expect(missing.text).toContain('["automations"][0]["actions"][0]["props"]["to"]')
        const unknown = await validateApp(
          refusedAtelierNordApp('read-statement', [
            fileStep('readStatement', 'read', {
              folder: 'bank',
              path: 'statement.csv',
              replace: true,
            }),
          ])
        )
        expect(unknown.text).toContain("'replace'")
        expect(unknown.text).toContain('folder, path')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-016: a location read from a stranger is refused, content from a stranger accepted', async () => {
        const accepted = await validateApp(
          withQuotesBucket(
            fromPublicWebhook('save-quote', [
              fileStep('saveQuote', 'write', {
                folder: 'quotes',
                path: 'inbox/latest.txt',
                content: '{{trigger.data.message}}',
                replace: true,
              }),
            ])
          )
        )
        expect(accepted.exitCode, accepted.text).toBe(0)
        const refused = await validateApp(
          withQuotesBucket(
            fromPublicWebhook('save-quote', [
              fileStep('saveQuote', 'write', {
                folder: 'quotes',
                path: '{{trigger.data.file}}',
                content: 'quote',
              }),
            ])
          )
        )
        expect(refused.exitCode).not.toBe(0)
        expect(refused.text).toContain('path')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-021: the arriving file is filed under its own name, and refused anywhere else', async () => {
        const filing = await validateApp(
          withQuotesBucket(
            onScanArrival({
              name: 'fileScan',
              type: 'computer',
              operator: 'copy',
              props: {
                folder: 'scans',
                path: '{{trigger.data.file.path}}',
                to: 'processed/2026/{{trigger.data.file.name}}',
              },
            })
          )
        )
        expect(filing.exitCode, filing.text).toBe(0)
        const readBank = await validateApp(
          withQuotesBucket(
            onScanArrival({
              name: 'readBank',
              type: 'computer',
              operator: 'read',
              props: { folder: 'bank', path: '{{trigger.data.file.path}}' },
            })
          )
        )
        expect(readBank.exitCode).not.toBe(0)
        expect(readBank.text).toContain('readBank')
        expect(readBank.text).toContain('path')
      })

      // Boot 1: the operator's server, every folder bound
      const bank = await makePersonFolder('bank', {
        'statement-2026-11.csv': NOVEMBER_STATEMENT,
        'notes.txt': 'Ask the accountant about the URSSAF line.\n',
        '2025/statement-2025-12.csv': 'date,label,amount\n',
      })
      const scans = await makePersonFolder(
        'scans',
        Object.fromEntries(
          Array.from({ length: 503 }, (_, index) => [
            `scan-${String(index + 1).padStart(4, '0')}.pdf`,
            'receipt\n',
          ])
        )
      )
      const quotes = await makePersonFolder('quotes', {
        'lefevre/quote-1042.pdf': SIGNED_QUOTE,
        'lefevre/draft.pdf': DRAFT_QUOTE,
      })
      const hr = await makePersonFolder('hr', { 'payroll-2026-11.csv': PAYROLL })
      await link(join(hr.path, 'payroll-2026-11.csv'), join(quotes.path, 'payroll.csv'))
      const invoices = await makePersonFolder('invoices', {
        'f-1042.pdf': DRAFT_QUOTE,
        'f-1043.pdf': SIGNED_QUOTE,
      })
      const paid = await makePersonFolder('paid')
      const reports = await makePersonFolder('reports')
      const secretRun = 'confidential-read'
      await bootDesk(
        fixtures,
        [
          byHand('list-bank', [fileStep('listBank', 'list', { folder: 'bank' })]),
          byHand('list-scans', [fileStep('listScans', 'list', { folder: 'scans' })]),
          byHand('file-statement', [
            fileStep('readStatement', 'read', { folder: 'bank', path: 'statement-2026-11.csv' }),
            fileStep('fileIt', 'write', {
              folder: 'bank',
              path: 'filed/2026-11.csv',
              content: '{{steps.readStatement.text}}',
            }),
          ]),
          byHand('read-any', [
            fileStep('step', 'read', { folder: 'quotes', path: '{{trigger.data.file}}' }),
          ]),
          byHand('save-report', [
            fileStep('saveReport', 'write', {
              folder: 'reports',
              path: '{{trigger.data.year}}/november.csv',
              content: '{{trigger.data.csv}}',
            }),
          ]),
          byHand('write-over', [
            fileStep('step', 'write', {
              folder: 'quotes',
              path: 'lefevre/quote-1042.pdf',
              content: 'retyped',
            }),
          ]),
          byHand('rename-invoice', [
            fileStep('rename', 'move', {
              folder: 'invoices',
              path: 'f-1042.pdf',
              to: 'f-1042-paid.pdf',
            }),
          ]),
          byHand('file-paid', [
            fileStep('moveToPaid', 'move', {
              folder: 'invoices',
              path: 'f-1043.pdf',
              to: '2026/f-1043.pdf',
              toFolder: 'paid',
            }),
          ]),
          byHand('archive-quote', [
            fileStep('archive', 'copy', {
              folder: 'quotes',
              path: 'lefevre/quote-1042.pdf',
              to: 'archive/quote-1042.pdf',
            }),
          ]),
          byHand('send-to-accountant', [
            fileStep('step', 'copy', {
              folder: 'quotes',
              path: 'lefevre/quote-1042.pdf',
              to: 'q.pdf',
              toFolder: 'accountant',
            }),
          ]),
          byHand('take-statement', [
            fileStep('importStatement', 'import', {
              folder: 'bank',
              path: 'statement-2026-11.csv',
              bucket: 'statements',
              key: 'bank/2026-11.csv',
            }),
          ]),
          byHand('save-quote', [
            fileStep('saveQuote', 'export', {
              bucket: 'quotes',
              key: '{{trigger.data.key}}',
              folder: 'quotes',
              path: 'sent/quote-1042.pdf',
            }),
          ]),
          {
            ...byHand(secretRun, [
              fileStep('readStatement', 'read', { folder: 'bank', path: 'statement-2026-11.csv' }),
            ]),
            confidential: true,
          },
          byHand('save-receipts', [
            {
              name: 'eachInvoice',
              type: 'loop',
              operator: 'each',
              props: {
                items: '{{trigger.data.invoices}}',
                actions: [
                  fileStep('saveReceipt', 'write', {
                    folder: 'reports',
                    path: 'receipts/{{loop.item.number}}.txt',
                    content: 'Received {{loop.item.total}} EUR.',
                  }),
                ],
              },
            } as AutomationConfig['actions'][number],
          ]),
        ],
        serverFolderEnv({ bank, scans, quotes, invoices, paid, reports })
      )

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-001: one level is listed in name order', async () => {
        const run = await runByHand(request, 'list-bank')
        expect(run.status, run.error).toBe('completed')
        const output = outputOf(run, 'listBank') as {
          readonly entries: readonly { readonly name: string; readonly kind: string }[]
        }
        expect(output.entries.map((entry) => entry.name)).toEqual([
          '2025',
          'notes.txt',
          'statement-2026-11.csv',
        ])
        expect(output.entries.map((entry) => entry.kind)).toEqual(['folder', 'file', 'file'])
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-002: a long folder gives a window, the true total and more', async () => {
        const run = await runByHand(request, 'list-scans')
        const output = outputOf(run, 'listScans') as {
          readonly entries: readonly unknown[]
          readonly total: number
          readonly more: boolean
        }
        expect(output.entries.length).toBeLessThanOrEqual(500)
        expect(output.total).toBe(503)
        expect(output.more).toBe(true)
      })

      const filed =
        await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-003: the text read is used by a later step', async () => {
          const run = await runByHand(request, 'file-statement')
          expect(run.status, run.error).toBe('completed')
          expect(outputOf(run, 'readStatement').sha256).toBe(sha256Of(NOVEMBER_STATEMENT))
          expect(await bank.text('filed/2026-11.csv')).toBe(NOVEMBER_STATEMENT)
          return run
        })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-004: a binary file is refused as text', async () => {
        const run = await runByHand(request, 'read-any', { file: 'lefevre/quote-1042.pdf' })
        expect(stepError(run, 'step')).toMatch(/^file_type_refused/)
        expect(stepError(run, 'step')).toContain('import')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-022: a file with another name on the disk is refused as a read', async () => {
        const run = await runByHand(request, 'read-any', { file: 'payroll.csv' })
        expect(stepError(run, 'step')).toMatch(/^file_type_refused/)
        expect(stepError(run, 'step')).toContain('hard link')
        expect(run.raw).not.toContain('Camille Dubois')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-005: a write creates its subfolders and leaves nothing else', async () => {
        const run = await runByHand(request, 'save-report', {
          year: '2026',
          csv: NOVEMBER_STATEMENT,
        })
        expect(run.status, run.error).toBe('completed')
        expect(await reports.names('2026')).toEqual(['november.csv'])
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-006: a write onto an existing file fails file_exists and keeps it', async () => {
        const run = await runByHand(request, 'write-over')
        expect(stepError(run, 'step')).toMatch(/^file_exists/)
        expect((await quotes.bytes('lefevre/quote-1042.pdf')).equals(SIGNED_QUOTE)).toBe(true)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-007: a missing file fails file_not_found, naming folder and path', async () => {
        const run = await runByHand(request, 'read-any', { file: 'lefevre/quote-9999.pdf' })
        expect(stepError(run, 'step')).toMatch(/^file_not_found/)
        expect(stepError(run, 'step')).toContain('lefevre/quote-9999.pdf')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-008: a move renames in place and moves into another folder', async () => {
        expect((await runByHand(request, 'rename-invoice')).status).toBe('completed')
        expect((await invoices.bytes('f-1042-paid.pdf')).equals(DRAFT_QUOTE)).toBe(true)
        expect((await runByHand(request, 'file-paid')).status).toBe('completed')
        expect(await invoices.has('f-1043.pdf')).toBe(false)
        expect((await paid.bytes('2026/f-1043.pdf')).equals(SIGNED_QUOTE)).toBe(true)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-009: a copy leaves the source and holds the same bytes', async () => {
        expect((await runByHand(request, 'archive-quote')).status).toBe('completed')
        expect((await quotes.bytes('archive/quote-1042.pdf')).equals(SIGNED_QUOTE)).toBe(true)
        expect((await quotes.bytes('lefevre/quote-1042.pdf')).equals(SIGNED_QUOTE)).toBe(true)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-010: a copy into an unbound folder fails folder_not_bound', async () => {
        const run = await runByHand(request, 'send-to-accountant')
        expect(stepError(run, 'step')).toMatch(/^folder_not_bound/)
        expect(stepError(run, 'step')).toContain('accountant')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-011: an import stores the same bytes in the bucket', async () => {
        const run = await runByHand(request, 'take-statement')
        const key = String(outputOf(run, 'importStatement').key)
        expect((await bucketBytes(request, 'statements', key))?.toString('utf-8')).toBe(
          NOVEMBER_STATEMENT
        )
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-012: an export writes the bucket file with the same bytes', async () => {
        const key = await uploadToBucket(request, 'quotes', 'quote-1042.pdf', SIGNED_QUOTE)
        const run = await runByHand(request, 'save-quote', { key })
        expect(run.status, run.error).toBe('completed')
        expect((await quotes.bytes('sent/quote-1042.pdf')).equals(SIGNED_QUOTE)).toBe(true)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-017: run history keeps metadata and no content', async () => {
        const rows = JSON.stringify(
          (
            await executeQuery('SELECT * FROM system.automation_run_steps WHERE run_id = $1', [
              filed.id,
            ])
          ).rows
        )
        expect(`${filed.raw}\n${rows}`).toContain(sha256Of(NOVEMBER_STATEMENT))
        expect(`${filed.raw}\n${rows}`).not.toContain('Boulangerie Roux')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-018: a confidential automation keeps only outcome and duration', async () => {
        const run = await runByHand(request, secretRun)
        expect(run.status, run.error).toBe('completed')
        const rows = JSON.stringify(
          (
            await executeQuery('SELECT * FROM system.automation_run_steps WHERE run_id = $1', [
              run.id,
            ])
          ).rows
        )
        expect(`${run.raw}\n${rows}`).not.toContain('statement-2026-11.csv')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-019: a file step in a loop acts once per item', async () => {
        const run = await runByHand(request, 'save-receipts', {
          invoices: [
            { number: 'F-1042', total: '1250.00' },
            { number: 'F-1043', total: '380.00' },
          ],
        })
        expect(run.status, run.error).toBe('completed')
        expect(await reports.names('receipts')).toEqual(['F-1042.txt', 'F-1043.txt'])
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-013: over the transfer limit a read fails file_too_large', async () => {
        // Boot 2: the same folders under a 1024-byte transfer limit
        await bootDesk(
          fixtures,
          [
            byHand('read-statement', [
              fileStep('step', 'read', { folder: 'bank', path: 'statement-2026-11.csv' }),
            ]),
          ],
          serverFolderEnv({ bank }, { SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES: '1024' })
        )
        await bank.put('statement-2026-11.csv', 'A'.repeat(4096))
        const run = await runByHand(request, 'read-statement')
        expect(stepError(run, 'step')).toMatch(/^file_too_large/)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-FILES-020: with the family off a step fails computer_unavailable', async () => {
        // Boot 3: the folder bound, but computer access never turned on
        const { SOVRIUM_COMPUTER_ACCESS: _on, ...boundOnly } = serverFolderEnv({ reports })
        await bootDesk(
          fixtures,
          [
            byHand('save-note', [
              fileStep('saveNote', 'write', {
                folder: 'reports',
                path: 'note.txt',
                content: 'note',
              }),
            ]),
          ],
          {
            ...boundOnly,
            SOVRIUM_COMPUTER_ACCESS: '',
          }
        )
        const run = await runByHand(request, 'save-note')
        expect(stepError(run, 'saveNote')).toMatch(/^computer_unavailable/)
        expect(await reports.has('note.txt')).toBe(false)
      })
    }
  )
})
