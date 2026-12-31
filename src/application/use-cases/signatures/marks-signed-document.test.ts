/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { PDFDocument } from '@cantoo/pdf-lib'
import { describe, expect, test } from 'bun:test'
import { Context, Effect } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { SignaturePdf, type MarkToDraw } from '@/application/ports/services/signature-pdf'
import {
  StorageError,
  storageKeyTaken,
  storageObjectNotFound,
  StorageService,
  UNATTRIBUTED_BUCKET,
  uploadTargetParts,
  type BucketBinding,
  type UploadTarget,
} from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { SignaturePdfLive } from '@/infrastructure/export/signature-pdf-live'
import { storeEvidenceDocument, writeSignedDocument } from './marks-signed-document'
import type { App } from '@/domain/models/app'
import type { SignatureFlow } from '@/domain/models/app/signatures/signature'

const KEY = 'signature-evidence/requests/r-1/signed.pdf'
const BUCKET = 'contracts'

interface StoredFile {
  readonly text: string
  /** The catalogue row; absent for bytes no row records. */
  readonly row?: {
    readonly bucket?: string | undefined
    readonly uploadedBy?: string | undefined
    readonly generatedBy?: string | undefined
    /** The bytes are still on their way. */
    readonly settling?: boolean
  }
}

const refused = (cause: unknown) => Effect.fail(new StorageError({ cause }))

/** A store holding one file at most at {@link KEY}, as the catalogued stores answer. */
const storeHolding = (initial?: StoredFile) => {
  const held: { file: StoredFile | undefined; looks: number } = { file: initial, looks: 0 }
  const storage = {
    upload: (_key: string, content: Uint8Array, _type: string, target: UploadTarget) =>
      Effect.suspend(() => {
        const { bucket, uploadedById, generatedBy, mode } = uploadTargetParts(target)
        if (held.file !== undefined && mode === 'create-only') {
          const at = held.file.row?.bucket
          return refused(
            at !== undefined && at !== bucket ? storageObjectNotFound(KEY) : storageKeyTaken(KEY)
          )
        }
        held.file = {
          text: new TextDecoder().decode(content),
          row: {
            bucket: typeof bucket === 'string' ? bucket : undefined,
            ...{ uploadedBy: uploadedById, generatedBy },
          },
        }
        return Effect.void
      }),
    getMetadata: () =>
      Effect.suspend(() => {
        const row = held.file?.row
        held.looks += 1
        return row === undefined || row.settling === true
          ? refused(storageObjectNotFound(KEY))
          : Effect.succeed({ key: KEY, ...row })
      }),
    catalogBuckets: () =>
      Effect.sync(() => new Map(held.file?.row === undefined ? [] : [[KEY, held.file.row.bucket]])),
    delete: (_key: string, bucket: BucketBinding) =>
      Effect.suspend(() => {
        const at = held.file?.row
        if (at === undefined || (bucket !== UNATTRIBUTED_BUCKET && at.bucket !== bucket)) {
          return refused(storageObjectNotFound(KEY))
        }
        held.file = undefined
        return Effect.void
      }),
    hashObject: () =>
      Effect.sync(() => ({ size: held.file?.text.length ?? 0, sha256: held.file?.text ?? '' })),
  } as unknown as StorageService['Service']
  const store = (text: string, bucket: BucketBinding = BUCKET) =>
    Effect.runPromise(
      storeEvidenceDocument({
        ...{ key: KEY, mimeType: 'application/pdf', bucket },
        bytes: new TextEncoder().encode(text),
      }).pipe(Effect.provideService(StorageService, storage), withinReach(NEUTRAL_REACH))
    )
  return { held, store }
}

describe('storeEvidenceDocument', () => {
  test('stores a document at a free key, for nobody, in the bucket of its output', async () => {
    const { held, store } = storeHolding()
    expect(await store('ours')).toEqual({ key: KEY, sha256: 'ours' })
    expect(held.file?.row).toMatchObject({ bucket: BUCKET, uploadedBy: undefined })
    expect(held.looks).toBe(0)
  })

  test('two completions end on one document, the first', async () => {
    const { held, store } = storeHolding()
    const answers = await Promise.all([store('first'), store('second')])
    expect(answers.map(({ sha256 }) => sha256)).toEqual(['first', 'first'])
    expect(held.file?.text).toBe('first')
  })

  test('waits for a document whose bytes are on their way, and keeps it', async () => {
    const { held, store } = storeHolding()
    await store('first')
    const settled = held.file
    held.file = { text: '', row: { ...settled?.row, settling: true } }
    const second = store('second')
    setTimeout(() => {
      held.file = settled
    }, 150)
    expect((await second).sha256).toBe('first')
  })

  test('writes the evidence kept in no bucket the same way', async () => {
    const { store } = storeHolding()
    await store('first', UNATTRIBUTED_BUCKET)
    expect((await store('second', UNATTRIBUTED_BUCKET)).sha256).toBe('first')
  })

  test.each([
    ["a person's file", { row: { bucket: BUCKET, uploadedBy: 'ada' } }],
    ["another bucket's file", { row: { bucket: 'photos' } }],
    ['a file an automation generated', { row: { bucket: BUCKET, generatedBy: 'archive-leases' } }],
    ['a file sent without an account', { row: { bucket: BUCKET } }],
    ['a file of no bucket', { row: {} }],
    ['bytes no row records', {}],
  ])('writes the document in place of %s', async (_name, file) => {
    const { held, store } = storeHolding({ text: 'another', ...file })
    expect((await store('ours')).sha256).toBe('ours')
    expect(held.file?.row?.bucket).toBe(BUCKET)
    // The document it wrote is one a completion running again keeps.
    expect((await store('again')).sha256).toBe('ours')
  })
})

/** A one-pixel drawing, as the signature well sends it. */
const DRAWING = new Uint8Array(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64'
  )
)

/** Complete a one-page document Ada signed with `drawing`; the marks drawn, and every write. */
const complete = async (drawing: Uint8Array) => {
  const blank = await PDFDocument.create()
  blank.addPage([595, 842])
  const frozen = await blank.save({ useObjectStreams: false })
  const uploads: string[] = []
  const drawn: MarkToDraw[] = []
  const storage = {
    downloadBounded: (key: string) => Effect.succeed(key === 'mark.png' ? drawing : frozen),
    upload: (key: string) => Effect.sync(() => uploads.push(key)),
    hashObject: () => Effect.succeed({ size: 1, sha256: 'stored' }),
  } as unknown as StorageService['Service']
  const live = await Effect.runPromise(SignaturePdf.pipe(Effect.provide(SignaturePdfLive)))
  const pdf = SignaturePdf.of({
    ...live,
    completeRevision: (input) => {
      drawn.push(...input.marks)
      return live.completeRevision(input)
    },
  })
  const placement = { page: 'last', at: { x: 72, y: 72 }, width: 180 }
  const flow = {
    ...{ name: 'employment_contract', table: 'contracts' },
    signers: [{ name: 'employee', placement }],
    output: { signedFile: 'signed_pdf', proofFile: 'proof_pdf' },
  } as unknown as SignatureFlow
  const program = writeSignedDocument({
    ...{ app: { name: 'hr', tables: [] } as unknown as App, flow, requestId: 'r-1' },
    ...{ documentKey: 'frozen.pdf', plan: {}, signedAt: new Date(0) },
    signers: [
      {
        ...{ name: 'employee', displayName: 'Ada Lovelace', statement: '', method: 'drawn' },
        ...{ signedAt: '2026-11-03T10:15:30.123Z', identityKind: 'anonymous' },
        markKey: 'mark.png',
      } as unknown as Parameters<typeof writeSignedDocument>[0]['signers'][number],
    ],
  }).pipe(
    Effect.provideService(StorageService, storage),
    Effect.provideService(SignaturePdf, pdf),
    withinReach(NEUTRAL_REACH)
  )
  const unreached: Context.Context<never> = Context.empty()
  await Effect.runPromise(
    program.pipe(Effect.provide(unreached as Context.Context<Effect.Services<typeof program>>))
  )
  return { uploads, mark: drawn[0] }
}

describe('writeSignedDocument', () => {
  test('draws the stored drawing, in its own proportions', async () => {
    const { mark } = await complete(DRAWING)
    expect(mark?.image).toBeDefined()
    expect(mark?.box).toMatchObject({ width: 180, height: 180 })
  })

  test('a request completes when a stored drawing cannot be used, with her name and the day', async () => {
    // The same drawing, incomplete.
    const { mark, uploads } = await complete(DRAWING.slice(0, 45))
    expect(mark).toMatchObject({
      image: undefined,
      lines: ['Ada Lovelace', 'Signed 2026-11-03'],
      box: { width: 180, height: 60 },
    })
    // The signed document is the one file written: the stored drawing stays as she gave it.
    expect(uploads).toEqual(['signature-evidence/requests/r-1/signed.pdf'])
  })
})
