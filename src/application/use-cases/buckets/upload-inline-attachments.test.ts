/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { StorageService } from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { uploadInlineAttachmentContent } from './upload-inline-attachments'
import type { UploadTarget } from '@/application/ports/services/storage-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'case-desk',
  tables: [
    {
      id: 1,
      name: 'case_documents',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'scan', type: 'attachment' },
        { id: 3, name: 'contract', type: 'single-attachment', bucket: 'contracts' },
        { id: 4, name: 'annexes', type: 'multiple-attachments', bucket: 'contracts' },
      ],
    },
  ],
  buckets: [{ name: 'contracts' }],
} as unknown as App

/** A storage that records the target of every upload and refuses everything else. */
const recordingStorage = () => {
  const targets: UploadTarget[] = []
  const service = StorageService.of({
    fileUnderOrganization: () => Effect.die('unexpected fileUnderOrganization'),
    upload: (_key, _content, _mimeType, target) =>
      Effect.sync(() => {
        targets.push(target)
      }),
    downloadBounded: () => Effect.die('unexpected downloadBounded'),
    delete: () => Effect.die('unexpected delete'),
    deleteUncataloguedBytes: () => Effect.die('unexpected deleteUncataloguedBytes'),
    getSignedUrl: () => Effect.die('unexpected getSignedUrl'),
    getMetadata: () => Effect.die('unexpected getMetadata'),
    list: () => Effect.die('unexpected list'),
    objectIdentity: () => Effect.die('unexpected objectIdentity'),
    hashObject: () => Effect.die('unexpected hashObject'),
    statObject: () => Effect.die('unexpected statObject'),
    findOtherSpelling: () => Effect.succeedNone,
    listPage: () => Effect.die('unexpected listPage'),
    catalogBuckets: () => Effect.die('unexpected catalogBuckets'),
    catalogFacts: () => Effect.die('unexpected catalogFacts'),
    getTotalBytes: Effect.die('unexpected getTotalBytes'),
  })
  return { targets, service }
}

const write = (uploadedById: string | undefined) => {
  const { targets, service } = recordingStorage()
  const fields = {
    title: 'Identity check',
    scan: { name: 'passport-scan.pdf', content: Buffer.from('%PDF').toString('base64') },
  }
  return Effect.runPromise(
    uploadInlineAttachmentContent({
      scope: {
        app,
        tableName: 'case_documents',
        ...(uploadedById === undefined ? {} : { writerId: uploadedById }),
      },
      fields,
    }).pipe(withinReach(NEUTRAL_REACH), Effect.provideService(StorageService, service))
  ).then(() => targets)
}

const run = (fields: Record<string, unknown>) => {
  const { targets, service } = recordingStorage()
  return Effect.runPromise(
    Effect.result(
      uploadInlineAttachmentContent({
        scope: { app, tableName: 'case_documents', writerId: 'user-mia' },
        fields,
      })
    ).pipe(withinReach(NEUTRAL_REACH), Effect.provideService(StorageService, service))
  ).then((result) => ({ result, targets }))
}
const inline = (name: string, text: string | Uint8Array) => ({
  name,
  content: Buffer.from(text).toString('base64'),
})

/** A PNG's eight-byte signature: the shortest content that bears out a `.png` name. */
const PNG_SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

describe('uploadInlineAttachmentContent', () => {
  test('records the person writing the record as the uploader of its inline file', async () => {
    expect(await write('user-mia')).toEqual([{ bucket: 'system', uploadedById: 'user-mia' }])
  })

  test('records nobody for a write with no signed-in writer', async () => {
    expect(await write(undefined)).toEqual([{ bucket: 'system', uploadedById: undefined }])
  })

  test('stores an inline value on a single-attachment column and keeps its key', async () => {
    const { result, targets } = await run({ contract: inline('nda.pdf', '%PDF-nda') })
    expect(result._tag).toBe('Success')
    const stored = result._tag === 'Success' ? result.success['contract'] : undefined
    expect(typeof stored).toBe('string')
    expect(String(stored).endsWith('-nda.pdf')).toBe(true)
    expect(targets).toEqual([{ bucket: 'contracts', uploadedById: 'user-mia' }])
  })

  test('stores each inline value on a multiple-attachments column and keeps their keys', async () => {
    const { result, targets } = await run({
      annexes: ['existing-key.pdf', inline('annex-a.pdf', 'A'), inline('annex-b.pdf', 'B')],
    })
    const stored = result._tag === 'Success' ? result.success['annexes'] : undefined
    expect(Array.isArray(stored) && stored.length).toBe(3)
    expect((stored as readonly string[])[0]).toBe('existing-key.pdf')
    expect((stored as readonly string[]).slice(1).every((key) => typeof key === 'string')).toBe(
      true
    )
    expect(targets).toHaveLength(2)
  })

  test('refuses content that is not base64, naming the column, and stores nothing', async () => {
    const { result, targets } = await run({
      contract: { name: 'nda.pdf', content: 'Accord de confidentialité, signé.' },
    })
    expect(result._tag).toBe('Failure')
    const failure = result._tag === 'Failure' ? result.failure : undefined
    expect(failure?._tag).toBe('AttachmentRuleViolation')
    expect(failure?.field).toBe('contract')
    expect(targets).toEqual([])
  })

  test('refuses a name that is not one path segment, and stores nothing', async () => {
    const { result, targets } = await run({ contract: inline('../victim.pdf', '%PDF') })
    const failure = result._tag === 'Failure' ? result.failure : undefined
    expect(failure?._tag).toBe('AttachmentRuleViolation')
    expect(failure?.field).toBe('contract')
    expect(targets).toEqual([])
  })
})

describe('uploadInlineAttachmentContent — the upload rules', () => {
  const guarded = {
    name: 'case-desk',
    tables: [
      {
        id: 1,
        name: 'case_documents',
        fields: [
          {
            id: 1,
            name: 'annexes',
            type: 'multiple-attachments',
            bucket: 'contracts',
            maxFiles: 2,
            maxFileSize: 8,
            allowedFileTypes: ['application/pdf'],
          },
          { id: 2, name: 'scan', type: 'single-attachment', bucket: 'scans' },
        ],
      },
    ],
    buckets: [
      { name: 'contracts' },
      { name: 'scans', maxFileSize: 8, allowedMimeTypes: ['image/*'] },
    ],
  } as unknown as App

  const attempt = (fields: Record<string, unknown>) => {
    const { targets, service } = recordingStorage()
    return Effect.runPromise(
      Effect.result(
        uploadInlineAttachmentContent({
          scope: { app: guarded, tableName: 'case_documents' },
          fields,
        })
      ).pipe(withinReach(NEUTRAL_REACH), Effect.provideService(StorageService, service))
    ).then((result) => ({
      refused: result._tag === 'Failure' ? result.failure.field : undefined,
      stored: targets.length,
    }))
  }

  test('holds an inline value to the column maxFiles, maxFileSize and allowedFileTypes', async () => {
    const pdf = inline('a.pdf', '%PDF-1.')
    expect(await attempt({ annexes: [pdf, pdf, pdf] })).toEqual({ refused: 'annexes', stored: 0 })
    expect(await attempt({ annexes: [inline('a.pdf', '%PDF-too-long')] })).toEqual({
      refused: 'annexes',
      stored: 0,
    })
    expect(await attempt({ annexes: [inline('a.html', '<p>')] })).toEqual({
      refused: 'annexes',
      stored: 0,
    })
    expect(await attempt({ annexes: [pdf] })).toEqual({ refused: undefined, stored: 1 })
  })

  test("holds an inline value to its bucket's size cap and MIME types", async () => {
    expect(await attempt({ scan: inline('a.png', 'PNG-too-long') })).toEqual({
      refused: 'scan',
      stored: 0,
    })
    expect(await attempt({ scan: inline('a.pdf', '%PDF-1.') })).toEqual({
      refused: 'scan',
      stored: 0,
    })
    expect(await attempt({ scan: inline('a.png', 'PNG') })).toEqual({ refused: 'scan', stored: 0 })
    expect(await attempt({ scan: inline('a.png', PNG_SIGNATURE) })).toEqual({
      refused: undefined,
      stored: 1,
    })
  })
})
