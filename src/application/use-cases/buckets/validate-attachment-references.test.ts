/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { StorageError, StorageService } from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { KEYS_PER_CATALOG_READ } from './stored-file-facts'
import {
  validateAttachmentConstraints,
  validateAttachmentCounts,
} from './validate-attachment-constraints'
import {
  ATTACHMENT_REFERENCE_REFUSAL,
  judgeAttachmentReferences,
  type AttachmentWriteRow,
} from './validate-attachment-references'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

/**
 * What naming stored files costs a write: the catalogue is asked for lists of
 * names, never once per name, and the writer is looked up once per bucket.
 */

/** An archive whose scans anybody signed in reads, and whose receipts each person reads of her own. */
const app = {
  name: 'archive',
  auth: { strategies: [] },
  buckets: [
    { name: 'scans', permissions: { download: 'authenticated' } },
    {
      name: 'receipts',
      permissions: {
        download: 'authenticated',
        fileRules: {
          download: { when: { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' } },
        },
      },
    },
  ],
  tables: [
    {
      name: 'files',
      fields: [
        { id: 1, name: 'scans', type: 'multiple-attachments', bucket: 'scans' },
        { id: 2, name: 'receipts', type: 'multiple-attachments', bucket: 'receipts' },
        { id: 3, name: 'copies', type: 'multiple-attachments', bucket: 'receipts' },
        { id: 4, name: 'pair', type: 'multiple-attachments', bucket: 'scans', maxFiles: 2 },
        { id: 6, name: 'pictures', type: 'multiple-attachments', bucket: 'system' },
        { id: 5, name: 'light', type: 'multiple-attachments', bucket: 'scans', maxFileSize: 100 },
      ],
    },
  ],
} as unknown as App

/** What was asked of the storage and of the accounts. */
interface Asked {
  readonly lists: (readonly [string, number])[]
  readonly probes: string[]
  roles: number
  requests: number
  runs: number
}

/** Services holding every key but those starting with `lost`, each uploaded by Anna. */
const services = (sizeOf: (key: string) => number = () => 3, unreadable = false) => {
  const asked: Asked = { lists: [], probes: [], roles: 0, requests: 0, runs: 0 }
  const storage = {
    getMetadata: (key: string) =>
      key.startsWith('browser-runs/')
        ? Effect.succeed({ key, uploadedBy: undefined })
        : Effect.die('a name was asked about on its own'),
    catalogFacts: (keys: readonly string[], bucket: string) => {
      asked.lists.push([bucket, keys.length])
      if (unreadable) return Effect.fail(new StorageError({ cause: 'the disk is down' }))
      const held = keys.filter((key) => !key.startsWith('lost'))
      return Effect.succeed(
        new Map(
          held.map((key) => [
            key,
            { contentType: 'application/pdf', size: sizeOf(key), uploadedBy: 'anna' },
          ])
        )
      )
    },
    downloadBounded: (key: string) => {
      asked.probes.push(key)
      return Effect.succeed(new Uint8Array(0))
    },
  } as unknown as Effect.Success<typeof StorageService>
  const auth = {
    getUserRole: () => {
      asked.roles += 1
      return Effect.succeed('member')
    },
  } as unknown as Effect.Success<typeof AuthRepository>
  const run = <A, E>(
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
    >
  ): Promise<A> =>
    Effect.runPromise(
      program.pipe(
        Effect.provideService(StorageService, storage),
        Effect.provideService(AuthRepository, auth),
        Effect.provideService(
          DataSourceRepository,
          {} as Effect.Success<typeof DataSourceRepository>
        ),
        Effect.provideService(TableRepository, {} as TableRepository['Service']),
        Effect.provideService(AutomationApprovalRepository, {
          listRunApprovers: () => Effect.succeed([]),
        } as unknown as AutomationApprovalRepository['Service']),
        Effect.provideService(AutomationRunRepository, {
          findReadable: () =>
            Effect.sync(() => {
              asked.runs += 1
              return undefined
            }),
        } as unknown as AutomationRunRepository['Service']),
        Effect.provideService(SignatureRequestRepository, {
          read: () =>
            Effect.sync(() => {
              asked.requests += 1
              return undefined
            }),
        } as unknown as SignatureRequestRepository['Service']),
        withinReach(NEUTRAL_REACH)
      )
    )
  return { asked, run }
}

const names = (count: number, from = 'scan') =>
  Array.from({ length: count }, (_, at) => `${from}-${String(at)}.pdf`)

const judging = (rows: readonly Omit<AttachmentWriteRow, 'tableName'>[], userId = 'anna') =>
  judgeAttachmentReferences({
    app,
    // No role: a condition that reads about her looks her up, which is counted.
    writer: { authenticated: true, userId },
    rows: rows.map((row) => ({ ...row, tableName: 'files' })),
  })

describe('judgeAttachmentReferences', () => {
  test('asks the catalogue once for a list, and once more past its length', async () => {
    const short = services()
    expect(await short.run(judging([{ fields: { scans: names(300) } }]))).toEqual([undefined])
    expect(short.asked.lists).toEqual([['scans', 300]])
    const long = services()
    const past = names(KEYS_PER_CATALOG_READ + 1)
    expect(await long.run(judging([{ fields: { scans: past } }]))).toEqual([undefined])
    expect(long.asked.lists).toEqual([
      ['scans', KEYS_PER_CATALOG_READ],
      ['scans', 1],
    ])
  })

  test('asks once about a name sent twice, in one row or in two', async () => {
    const { asked, run } = services()
    const row = { fields: { scans: ['a.pdf', 'a.pdf'] } }
    expect(await run(judging([row, row]))).toEqual([undefined, undefined])
    expect(asked.lists).toEqual([['scans', 1]])
  })

  test('looks the writer up once per bucket, whatever the columns and the rows', async () => {
    const { asked, run } = services()
    const rows = names(50, 'receipt').map((name) => ({
      fields: { receipts: [name, `b-${name}`], copies: [`c-${name}`] },
    }))
    expect(await run(judging(rows))).toEqual(rows.map(() => undefined))
    expect(asked.lists).toEqual([['receipts', 150]])
    expect(asked.roles).toBe(1)
  })

  test('refuses the row that names a file the writer may not, and that row alone', async () => {
    const { run } = services()
    const refused = { field: 'scans', message: ATTACHMENT_REFERENCE_REFUSAL }
    const [kept, lost] = await run(
      judging([{ fields: { scans: ['a.pdf'] } }, { fields: { scans: ['a.pdf', 'lost.pdf'] } }])
    )
    expect(kept).toBeUndefined()
    expect(lost).toMatchObject({ _tag: 'AttachmentReferenceRefused', ...refused })
  })

  test('says and costs the same for a file she may not read and one nobody stored', async () => {
    const anothers = services()
    const nobodys = services()
    const [first] = await anothers.run(judging([{ fields: { receipts: ['a.pdf'] } }], 'bruno'))
    const [second] = await nobodys.run(judging([{ fields: { receipts: ['lost.pdf'] } }], 'bruno'))
    expect(first).toMatchObject({ message: ATTACHMENT_REFERENCE_REFUSAL, field: 'receipts' })
    expect(second).toMatchObject({ message: ATTACHMENT_REFERENCE_REFUSAL, field: 'receipts' })
    expect(nobodys.asked).toEqual(anothers.asked)
  })

  test('names a signing file only when it opens to the writer, asked once however often named', async () => {
    const { asked, run } = services()
    const signed = 'signature-evidence/requests/r-1/signed.pdf'
    const row = { fields: { scans: [signed] } }
    const [first, second, other] = await run(judging([row, row, { fields: { scans: ['a.pdf'] } }]))
    expect(first).toMatchObject({ field: 'scans', message: ATTACHMENT_REFERENCE_REFUSAL })
    expect(second).toMatchObject({ field: 'scans', message: ATTACHMENT_REFERENCE_REFUSAL })
    expect(other).toBeUndefined()
    expect(asked.requests).toBe(1)
  })

  test("one name in two buckets gets each bucket's own answer, asked once in each", async () => {
    const picture = 'browser-runs/run-1/01-home.png'
    const named = { fields: { scans: [picture] } }
    const kept = { fields: { pictures: [picture] } }
    const refused = { field: 'pictures', message: ATTACHMENT_REFERENCE_REFUSAL }
    const verdicts = [undefined, expect.objectContaining(refused)]
    const { asked, run } = services()
    expect(await run(judging([named, kept, named, kept]))).toEqual([...verdicts, ...verdicts])
    expect(asked.runs).toBe(1)
    const other = services()
    expect(await other.run(judging([kept, named]))).toEqual([...verdicts].reverse())
  })

  test('a catalogue that cannot be read is an outage, not a refusal', async () => {
    const { run } = services(undefined, true)
    const [failure] = await run(judging([{ fields: { scans: ['a.pdf'] } }]))
    expect(failure).toMatchObject({ _tag: 'AttachmentStorageUnavailable', field: 'scans' })
  })

  test('a name already held, an exempt column and an empty write ask nothing', async () => {
    const { asked, run } = services()
    const held = [{ scans: ['a.pdf'] }]
    await run(
      judging([
        { fields: { scans: ['a.pdf'] }, held },
        { fields: { receipts: ['b.pdf'] }, exemptFields: new Set(['receipts']) },
        { fields: {} },
      ])
    )
    expect(asked).toEqual({ lists: [], probes: [], roles: 0, requests: 0, runs: 0 })
  })
})

const scope = { app, tableName: 'files' }

/** The verdict on `count` names in the column that takes two. */
const counted = (count: number) =>
  Effect.runSyncExit(validateAttachmentCounts({ scope, fields: { pair: names(count) } }))

describe('the numbers and the sizes a column declares', () => {
  test('a column past its maxFiles is refused from the values alone', () => {
    expect(counted(2)._tag).toBe('Success')
    expect(counted(3)._tag).toBe('Failure')
  })

  test('the sizes are read as one list, and each file reached once however often named', async () => {
    const { asked, run } = services()
    const light = [...names(3), ...names(3)]
    await run(validateAttachmentConstraints({ scope, fields: { light } }))
    expect(asked.lists).toEqual([['scans', 3]])
    expect(asked.probes).toEqual(names(3))
  })

  test('a file past maxFileSize is refused before any file is reached', async () => {
    const { asked, run } = services((key) => (key === 'scan-1.pdf' ? 101 : 3))
    const refused = await run(
      validateAttachmentConstraints({ scope, fields: { light: names(3) } }).pipe(Effect.flip)
    )
    expect(refused).toMatchObject({ _tag: 'AttachmentRuleViolation', field: 'light' })
    expect(asked.probes).toEqual([])
  })
})
