/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The files a form's answers name, judged where each answer is stored: the
 * column it fills, the group's own table, or the form's bucket when it fills
 * none. A refusal names the question.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { FilesStoredForWrite } from '@/application/ports/services/files-stored-for-write'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { StorageService } from '@/application/ports/services/storage-service'
import { ATTACHMENT_REFERENCE_REFUSAL } from '@/application/use-cases/buckets/validate-attachment-references'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import {
  answersAsStored,
  judgedLedgerData,
  judgeFormFiles,
  spamLedgerData,
  type FormFilesToJudge,
} from './judge-form-files'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** Everybody signed in reads the receipts; the payslips are the administrator's. */
const app = {
  name: 'desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [
    { name: 'receipts', permissions: { download: 'authenticated' } },
    { name: 'payslips', permissions: { download: ['admin'] } },
  ],
  tables: [
    {
      id: 1,
      name: 'claims',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' },
        { id: 2, name: 'payslip', type: 'single-attachment', bucket: 'payslips' },
        {
          id: 3,
          name: 'receipt',
          type: 'single-attachment',
          bucket: 'receipts',
          allowedFileTypes: ['application/pdf'],
        },
      ],
    },
    {
      id: 2,
      name: 'expenses',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' },
        { id: 2, name: 'claim', type: 'relationship', relatedTable: 'claims' },
        { id: 3, name: 'payslip', type: 'single-attachment', bucket: 'payslips' },
      ],
    },
  ],
} as unknown as App

/** A text question filling the payslip, a file question filling the receipt, a group of expenses. */
const claim = {
  id: 1,
  name: 'claim',
  submitTo: { table: 'claims', mapping: { reference: 'payslip', scan: 'receipt' } },
  fields: [
    { kind: 'table-field', column: 'subject' },
    { kind: 'standalone', name: 'reference', label: 'Reference', inputType: 'short-text' },
    { kind: 'standalone', name: 'scan', label: 'Scan', inputType: 'attachment' },
    {
      ...{ kind: 'repeat', name: 'expenses', label: 'Expenses', rowLabel: 'Expense' },
      ...{ table: 'expenses', link: 'claim', maxRows: 5 },
      fields: [
        { kind: 'table-field', column: 'label' },
        { kind: 'table-field', column: 'payslip' },
      ],
    },
  ],
} as unknown as Form

/** A form that writes no record: its file goes to the app's first bucket. */
const question = {
  ...{ id: 2, name: 'question', submitTo: {} },
  fields: [
    { kind: 'standalone', name: 'about', label: 'About', inputType: 'short-text' },
    { kind: 'standalone', name: 'document', label: 'Document', inputType: 'attachment' },
  ],
} as unknown as Form

const provided = <A, E>(
  program: Effect.Effect<
    A,
    E,
    | StorageService
    | AuthRepository
    | AutomationApprovalRepository
    | AutomationRunRepository
    | DataSourceRepository
    | TableRepository
    | SignatureRequestRepository
    | OrganizationBoundary
  >,
  stored: readonly string[] = []
) =>
  Effect.runPromise(
    Effect.result(program).pipe(
      Effect.provideService(StorageService, {
        // Every file is there but the lost ones; an image by its name.
        catalogFacts: (keys: readonly string[]) =>
          Effect.succeed(
            new Map(
              keys
                .filter((key) => !key.startsWith('lost'))
                .map((key) => [
                  key,
                  {
                    contentType: key.endsWith('.png') ? 'image/png' : 'application/pdf',
                    ...{ size: 1, uploadedBy: 'bruno' },
                  },
                ])
            )
          ),
        downloadBounded: () => Effect.succeed(new TextEncoder().encode('%PDF-1.7')),
      } as unknown as StorageService['Service']),
      Effect.provideService(AuthRepository, {
        getUserRole: () => Effect.succeed('member'),
      } as unknown as AuthRepository['Service']),
      Effect.provideService(DataSourceRepository, {} as DataSourceRepository['Service']),
      Effect.provideService(TableRepository, {} as TableRepository['Service']),
      Effect.provideService(
        AutomationApprovalRepository,
        {} as AutomationApprovalRepository['Service']
      ),
      Effect.provideService(AutomationRunRepository, {} as AutomationRunRepository['Service']),
      Effect.provideService(
        SignatureRequestRepository,
        {} as SignatureRequestRepository['Service']
      ),
      withinReach(NEUTRAL_REACH),
      Effect.provideService(FilesStoredForWrite, {
        note: () => Effect.void,
        noteKept: Effect.void,
        noted: Effect.succeed(stored.map((key) => ({ key, bucket: 'receipts' }))),
        noteAdmitted: () => Effect.void,
        admitted: Effect.succeed([]),
      })
    )
  )

/** Judge `body` as `role` sends it to `form`. */
const judging = (
  body: Readonly<Record<string, unknown>>,
  more: Partial<FormFilesToJudge> & { readonly role?: string } = {}
) => {
  const form = more.form ?? claim
  return provided(
    judgeFormFiles({
      ...{ app, form, answers: answersAsStored(form, body) },
      sender: { authenticated: true, role: more.role ?? 'member', userId: 'anna' },
      ...{ held: more.held, sent: more.sent },
    })
  )
}

const refusedUnder = (fieldName: string, message: string = ATTACHMENT_REFERENCE_REFUSAL) => ({
  _tag: 'Failure',
  failure: { _tag: 'FormFieldFormatError', fieldName, message },
})

describe('judgeFormFiles', () => {
  test('a mapped text answer is held to the column it fills, under its question', async () => {
    expect(await judging({ reference: 'pay.pdf' })).toMatchObject(refusedUnder('reference'))
    expect((await judging({ reference: 'pay.pdf' }, { role: 'admin' }))._tag).toBe('Success')
    expect((await judging({ subject: 'pay.pdf' }))._tag).toBe('Success')
  })

  test('a mapped file question takes the types of its column', async () => {
    expect((await judging({ scan: 'a.pdf' }))._tag).toBe('Success')
    const image = await judging({ scan: 'a.png' })
    expect(image).toMatchObject({ failure: { _tag: 'FormFieldFormatError', fieldName: 'scan' } })
  })

  test('a row of a group is judged as a record of its own table', async () => {
    const rows = [{ label: 'Train' }, { label: 'Hotel', payslip: 'pay.pdf' }]
    expect(await judging({ expenses: rows })).toMatchObject(refusedUnder('expenses.1.payslip'))
  })

  test('a row naming its file inside an object is judged, though a row stores none', async () => {
    const rows = [{ label: 'Train', payslip: { key: 'pay.pdf' } }]
    expect(await judging({ expenses: rows })).toMatchObject(refusedUnder('expenses.0.payslip'))
  })

  test('a file question filling no column is held to the bucket its files go to', async () => {
    const asked = { form: question }
    expect((await judging({ document: 'a.pdf' }, asked))._tag).toBe('Success')
    expect(await judging({ document: 'lost.pdf' }, asked)).toMatchObject(refusedUnder('document'))
    // Text is text: only a file question names a file here.
    expect((await judging({ about: 'lost.pdf' }, asked))._tag).toBe('Success')
  })

  test('an edit keeps the file its submission holds in that answer, and in no other', async () => {
    const held = { payslip: 'pay.pdf' }
    expect((await judging({ reference: 'pay.pdf' }, { held }))._tag).toBe('Success')
    expect(await judging({ reference: 'other.pdf' }, { held })).toMatchObject(
      refusedUnder('reference')
    )
  })
})

describe('what the submissions list keeps', () => {
  test('the judged answers, with what the engine writes under and over them', async () => {
    const judged = await judging({ subject: 'Train' })
    if (judged._tag === 'Failure') throw judged.failure
    expect(
      judgedLedgerData(app, claim, judged.success, {
        ...{ under: { subject: 'before', kept: 1 }, over: { grade: 'A' } },
      })
    ).toEqual({ kept: 1, subject: 'Train', grade: 'A' } as never)
  })

  test('a post refused as spam keeps its text and none of the files it only named', async () => {
    const body = { subject: 'Win', scan: 'a.pdf', reference: 'pay.pdf' }
    const kept = await provided(spamLedgerData(app, claim, body))
    expect(kept).toMatchObject({ _tag: 'Success', success: { subject: 'Win' } })
    expect(JSON.stringify(kept)).not.toContain('.pdf')
    const sent = await provided(spamLedgerData(app, claim, { scan: 'a.pdf' }), ['a.pdf'])
    expect(JSON.stringify(sent)).toContain('a.pdf')
  })
})
