/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a record write gets back before it may be made: the references of the
 * rows it stores, or the refusal of the first file whoever makes it may not
 * name. What was judged before is not asked again, and a write naming no file
 * reads nothing.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AfterCommit } from '@/application/ports/contracts/after-commit'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import {
  FilesStoredForWrite,
  type FileAdmittedForWrite,
} from '@/application/ports/services/files-stored-for-write'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { StorageService } from '@/application/ports/services/storage-service'
import {
  ATTACHMENT_REFERENCE_REFUSAL,
  writerIdentity,
} from '@/application/use-cases/buckets/validate-attachment-references'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { admittedReferences, type RowToStore } from './admitted-references'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { FilesNamedBy } from '@/application/use-cases/buckets/files-named-by'
import type { App } from '@/domain/models/app'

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
        { id: 2, name: 'receipt', type: 'single-attachment', bucket: 'receipts' },
        { id: 3, name: 'payslip', type: 'single-attachment', bucket: 'payslips' },
        { id: 4, name: 'photos', type: 'multiple-attachments', bucket: 'receipts' },
      ],
    },
  ],
} as unknown as App

const member = { authenticated: true, role: 'member', userId: 'anna' }
const anna: FilesNamedBy = { asks: 'writer', writer: member }

/** What a write is asked with: who names its files, and what happened before it. */
interface Asked {
  readonly by?: FilesNamedBy
  readonly rows: readonly RowToStore[]
  readonly stored?: readonly { readonly key: string; readonly bucket: string }[]
  readonly admitted?: readonly FileAdmittedForWrite[]
  readonly insideTransaction?: boolean
}

/** Ask for one write; every key but those starting with `lost` is stored. */
const asking = async (asked: Asked) => {
  const reads: string[] = []
  const program = admittedReferences({
    session: { userId: 'anna' } as unknown as UserSession,
    ...{ app, tableName: 'claims', rows: asked.rows, filesNamedBy: asked.by ?? anna },
  }).pipe(
    Effect.provideService(StorageService, {
      catalogFacts: (keys: readonly string[], bucket: string) => {
        reads.push(`${bucket}: ${keys.join(', ')}`)
        const held = keys.filter((key) => !key.startsWith('lost'))
        return Effect.succeed(
          new Map(held.map((key) => [key, { contentType: 'x', size: 1, uploadedBy: 'bruno' }]))
        )
      },
    } as unknown as StorageService['Service']),
    Effect.provideService(AuthRepository, {
      getUserRole: () => Effect.succeed('member'),
    } as unknown as AuthRepository['Service']),
    Effect.provideService(DataSourceRepository, {} as DataSourceRepository['Service']),
    Effect.provideService(
      AutomationApprovalRepository,
      {} as AutomationApprovalRepository['Service']
    ),
    Effect.provideService(AutomationRunRepository, {} as AutomationRunRepository['Service']),
    Effect.provideService(SignatureRequestRepository, {} as SignatureRequestRepository['Service']),
    withinReach(NEUTRAL_REACH),
    Effect.provideService(TableRepository, {
      getRecord: () => {
        reads.push('the record')
        return Effect.succeed({ id: '7', payslip: 'held.pdf' })
      },
    } as unknown as TableRepository['Service']),
    Effect.provideService(FilesStoredForWrite, {
      note: () => Effect.void,
      noteKept: Effect.void,
      noted: Effect.succeed(asked.stored ?? []),
      noteAdmitted: () => Effect.void,
      admitted: Effect.succeed(asked.admitted ?? []),
    })
  )
  const exit = await Effect.runPromise(
    Effect.result(
      asked.insideTransaction === true
        ? program.pipe(
            Effect.provideService(AfterCommit, {
              defer: () => Effect.void,
              deferFirst: (first) => first,
            })
          )
        : program
    )
  )
  return { reads, exit }
}

const refusedOn = (record: number, field: string) => ({
  _tag: 'Failure',
  failure: {
    _tag: 'ValidationError',
    message: ATTACHMENT_REFERENCE_REFUSAL,
    details: [{ record, field, error: ATTACHMENT_REFERENCE_REFUSAL }],
  },
})

const row = (fields: Readonly<Record<string, unknown>>): RowToStore => ({ fields })

/** `pay.pdf` as an earlier judgement noted it, admitted for the writer `by` in `field`. */
const admittedFor = (by: string, field = 'payslip'): FileAdmittedForWrite => ({
  ...{ by, tableName: 'claims', field, key: 'pay.pdf' },
})

/** A write that asks nobody, and why. */
const by = (because: 'seeded' | 'configured' | 'names-none'): FilesNamedBy => ({
  asks: 'nobody',
  because,
})

describe('admittedReferences, for a person', () => {
  test('answers what the rows name once she may name it', async () => {
    const { exit, reads } = await asking({ rows: [row({ receipt: 'a.pdf' })] })
    expect(exit).toMatchObject({
      _tag: 'Success',
      success: [{ names: 'file', field: 'receipt', ids: ['a.pdf'] }],
    })
    expect(reads).toEqual(['receipts: a.pdf'])
  })

  test('refuses the whole write on the row and the field that name another file', async () => {
    const rows = [row({ receipt: 'a.pdf' }), row({ payslip: 'pay.pdf' })]
    expect((await asking({ rows })).exit).toMatchObject(refusedOn(1, 'payslip'))
    const lost = [row({ photos: ['a.pdf', 'lost.pdf'] })]
    expect((await asking({ rows: lost })).exit).toMatchObject(refusedOn(0, 'photos'))
  })

  test('refuses a value that sends a file and names a stored one at once', async () => {
    const mixed = { name: 'a.pdf', content: 'YQ==', key: 'pay.pdf' }
    const { exit, reads } = await asking({ rows: [row({ payslip: mixed })] })
    expect(exit).toMatchObject(refusedOn(0, 'payslip'))
    expect(reads).toEqual([])
  })

  test('a write naming no file reads nothing', async () => {
    const { exit, reads } = await asking({ rows: [row({ subject: 'Train', receipt: null })] })
    expect(exit).toMatchObject({ _tag: 'Success', success: [] })
    expect(reads).toEqual([])
  })
})

describe('admittedReferences, for what was judged before', () => {
  const rows = [row({ payslip: 'pay.pdf' })]

  test('a file this write stored is not asked about', async () => {
    const stored = [{ key: 'pay.pdf', bucket: 'payslips' }]
    const { exit, reads } = await asking({ rows, stored })
    expect(exit._tag).toBe('Success')
    expect(reads).toEqual([])
  })

  test('nor is one admitted for the same person in the same field, and only there', async () => {
    const hers = writerIdentity(member)
    expect((await asking({ rows, admitted: [admittedFor(hers)] })).exit._tag).toBe('Success')
    expect((await asking({ rows, admitted: [admittedFor('someone else')] })).exit).toMatchObject(
      refusedOn(0, 'payslip')
    )
    expect((await asking({ rows, admitted: [admittedFor(hers, 'receipt')] })).exit).toMatchObject(
      refusedOn(0, 'payslip')
    )
  })

  test('inside a transaction a file nobody judged is refused without a read', async () => {
    const inside = { rows: [row({ receipt: 'a.pdf' })], insideTransaction: true }
    const { exit, reads } = await asking(inside)
    expect(exit).toMatchObject(refusedOn(0, 'receipt'))
    expect(reads).toEqual([])
    const known = { ...inside, stored: [{ key: 'a.pdf', bucket: 'receipts' }] }
    expect((await asking(known)).exit._tag).toBe('Success')
  })
})

describe('admittedReferences, when nobody is asked', () => {
  const rows = [row({ payslip: 'pay.pdf' })]

  test('the app’s own configuration names any file, and the write confirms it is there', async () => {
    const { exit, reads } = await asking({ rows, by: by('configured') })
    expect(exit).toMatchObject({ success: [{ names: 'file', ids: ['pay.pdf'] }] })
    expect(reads).toEqual([])
  })

  test('a seed names any file, and none is confirmed: its operator places them', async () => {
    expect((await asking({ rows, by: by('seeded') })).exit).toMatchObject({ success: [] })
  })

  test('the engine names the files it stored for that field, and no other', async () => {
    const files = [{ key: 'pay.pdf', bucket: 'payslips' }]
    const engine = { asks: 'nobody', because: 'stored-by-the-engine', files } as const
    expect((await asking({ rows, by: engine })).exit._tag).toBe('Success')
    const other = [row({ payslip: 'else.pdf' })]
    expect((await asking({ rows: other, by: engine })).exit).toMatchObject(refusedOn(0, 'payslip'))
  })

  test('a road that names no file stores none, but the one its record already holds', async () => {
    expect((await asking({ rows, by: by('names-none') })).exit).toMatchObject(
      refusedOn(0, 'payslip')
    )
    const held = [{ fields: { payslip: 'held.pdf' }, recordId: '7' }]
    expect((await asking({ rows: held, by: by('names-none') })).exit._tag).toBe('Success')
  })
})
