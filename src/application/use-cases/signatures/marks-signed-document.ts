/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Write the signed document of a request every signer signed.
 *
 * The frozen copy is read back from the request's evidence, each placed
 * signer's mark is resolved against it (her drawn PNG, read from her evidence
 * key and redrawn, or her name when she typed it), and the copy is completed with ONE incremental
 * revision (`SignaturePdf.completeRevision`), sealed in the same revision
 * when the deployment holds a seal key (`seal-signed-document.ts`). The result is stored
 * create-only as `signed.pdf` under the request's evidence, bound to the
 * bucket of the flow's `output.signedFile` field so the record's file is
 * served there; the retention sweep alone removes it.
 *
 * Two completions racing write the same key: the second finds it taken and
 * keeps the first. Any other file found at the key gives way to the document
 * just written ({@link storeEvidenceDocument}). The digest returned is always
 * that of the object stored, read back from storage, so the event recording it
 * names what is there.
 */

import { Effect, Schedule } from 'effect'
import { SignaturePdf, type MarkToDraw } from '@/application/ports/services/signature-pdf'
import {
  isCreateOnlyRefusal,
  isStorageObjectNotFound,
  StorageError,
  StorageFileBusy,
  storageFileBusy,
  StorageService,
  UNATTRIBUTED_BUCKET,
  type BucketBinding,
  type UploadMode,
} from '@/application/ports/services/storage-service'
import { pictureDimensions } from '@/domain/kernel/identity/picture-dimensions'
import { SYSTEM_BUCKET_NAME } from '@/domain/models/app/buckets/bucket-identity'
import { resolveFieldBucket } from '@/domain/models/app/buckets/field-bucket'
import { signatureRequestEvidenceKey } from '@/domain/models/app/signatures/signature-capture-service'
import { SIGNED_DOCUMENT_NAME } from '@/domain/models/app/signatures/signature-file-owner-service'
import {
  placeMark,
  placesAnyMark,
  TYPED_MARK_ASPECT,
  type SignatureDocumentLayout,
} from '@/domain/models/app/signatures/signature-placement-service'
import {
  markContents,
  markLines,
  type CompletedSigner,
} from '@/domain/models/app/signatures/signature-proof-service'
import { sealSavedDocument, type SealingPlan } from './seal-signed-document'
import type { App } from '@/domain/models/app'
import type { SignatureFlow } from '@/domain/models/app/signatures/signature'
import type { SealLevel } from '@/domain/models/app/signatures/signature-seal-service'
import type { SignatureSigner } from '@/domain/models/app/signatures/signature-signer'

/** The largest frozen document or mark read back: the send's own limit, with room. */
const MAX_EVIDENCE_READ_BYTES = 64 * 1024 * 1024

/** A document written to the evidence: its key and the SHA-256 of what is stored there. */
export interface StoredEvidenceDocument {
  readonly key: string
  readonly sha256: string
}

/** The mark of `signer`, placed as her flow entry says; none when she has no placement. */
const markOf = (
  signer: CompletedSigner,
  entry: SignatureSigner | undefined,
  layout: SignatureDocumentLayout,
  image: Uint8Array | undefined
): MarkToDraw | undefined => {
  if (entry?.placement === undefined) return undefined
  const size = image === undefined ? undefined : pictureDimensions(image)
  const aspect = size === undefined ? TYPED_MARK_ASPECT : size.height / size.width
  const verdict = placeMark(entry.placement, layout, aspect)
  // The send refused every placement the frozen copy could not hold.
  if (!verdict.placed) return undefined
  return {
    box: verdict.box,
    contents: markContents(signer.displayName, signer.signedAt),
    lines: markLines(signer.displayName, signer.signedAt),
    image,
  }
}

/**
 * The drawing kept at `key`, redrawn for the document; `undefined` when the
 * file kept is no picture the document can carry, and her name is drawn in its
 * place. The file itself is evidence and stays as she sent it. A file that
 * could not be READ still fails: the document is written once, so the sweep
 * tries again.
 */
const drawingAt = (key: string) =>
  Effect.gen(function* () {
    const storage = yield* StorageService
    const kept = yield* storage.downloadBounded(key, UNATTRIBUTED_BUCKET, MAX_EVIDENCE_READ_BYTES)
    return yield* (yield* SignaturePdf).redrawMark(kept).pipe(
      Effect.tapError((error) =>
        Effect.logWarning('A stored drawing could not be drawn; writing the name instead', error, {
          key,
        })
      ),
      // effect-swallow: logged above; every signer signed, and her name and the day stand for the drawing.
      Effect.catchTag('SignaturePdfFailure', () => Effect.undefined)
    )
  })

/** Every placed signer's mark, her drawn image read from her evidence. */
const marksOf = (flow: SignatureFlow, frozen: Uint8Array, signers: readonly CompletedSigner[]) =>
  Effect.gen(function* () {
    if (!placesAnyMark(flow.signers)) return []
    const layout = yield* (yield* SignaturePdf).layout(frozen)
    const marks = yield* Effect.forEach(signers, (signer) =>
      Effect.gen(function* () {
        const entry = flow.signers.find((candidate) => candidate.name === signer.name)
        const image =
          entry?.placement === undefined || signer.markKey === undefined
            ? undefined
            : yield* drawingAt(signer.markKey)
        return markOf(signer, entry, layout, image)
      })
    )
    return marks.filter((mark): mark is MarkToDraw => mark !== undefined)
  })

/**
 * What the catalogue records as the writer of a completion's documents. An
 * automation's files carry its name there, which never holds a `/`, and any
 * other upload carries nothing: no other road leaves this mark.
 */
const COMPLETION_WRITER = 'signatures/complete'

/** A document to write in the evidence of a request, and the bucket it is bound to. */
interface EvidenceDocumentToStore {
  readonly key: string
  readonly bytes: Uint8Array
  readonly mimeType: string
  readonly bucket: BucketBinding
}

/**
 * What is at a taken key: the document a completion wrote there for this very
 * output (`written`), another writer's bytes on their way (`in-flight`), a file
 * no row records (`uncatalogued`), or a file recorded otherwise, with the
 * bucket that holds it.
 *
 * A completion writes for nobody, in the bucket of its output field, and signs
 * what it writes {@link COMPLETION_WRITER}: a file without that mark, or one of
 * another bucket, is not its own.
 */
const holderOf = ({ key, bucket }: EvidenceDocumentToStore) =>
  Effect.gen(function* () {
    const storage = yield* StorageService
    const row = yield* storage
      .getMetadata(key, UNATTRIBUTED_BUCKET)
      .pipe(Effect.catchIf(isStorageObjectNotFound, () => Effect.void))
    if (row === undefined) {
      // A row whose bytes are not stored yet reads as absent, and is still a row.
      const rows = yield* storage.catalogBuckets([key])
      return rows.has(key) ? ('in-flight' as const) : ('uncatalogued' as const)
    }
    const recorded = row.bucket ?? UNATTRIBUTED_BUCKET
    return recorded === bucket && row.generatedBy === COMPLETION_WRITER
      ? ('written' as const)
      : ({ recorded } satisfies { readonly recorded: BucketBinding })
  })

/** Store the document, `taken` when `create-only` finds the key held. */
const uploadEvidence = (document: EvidenceDocumentToStore, mode: UploadMode) =>
  Effect.gen(function* () {
    const storage = yield* StorageService
    return yield* storage
      .upload(document.key, document.bytes, document.mimeType, {
        ...{ bucket: document.bucket, uploadedById: undefined, mode },
        generatedBy: COMPLETION_WRITER,
      })
      .pipe(
        Effect.as('stored' as const),
        Effect.catchIf(isCreateOnlyRefusal, () => Effect.succeed('taken' as const))
      )
  })

/** One attempt: the document stored or kept, or a busy key to judge again. */
const attemptEvidence = (document: EvidenceDocumentToStore) =>
  Effect.gen(function* () {
    const storage = yield* StorageService
    if ((yield* uploadEvidence(document, 'create-only')) === 'stored') return
    const holder = yield* holderOf(document)
    if (holder === 'written')
      return yield* Effect.logInfo('A signing evidence file was already written; keeping it')
    if (holder === 'uncatalogued' && (yield* uploadEvidence(document, 'replace')) === 'stored')
      return
    if (typeof holder === 'object') {
      yield* Effect.logWarning('A signing evidence key held another file; writing the document')
      // Named by the bucket read: a document a racing completion wrote since is not the one removed.
      yield* storage
        .delete(document.key, holder.recorded)
        .pipe(Effect.catchIf(isStorageObjectNotFound, () => Effect.void))
    }
    return yield* new StorageError({ cause: storageFileBusy() })
  })

const isBusy = (error: { readonly cause: unknown }): boolean =>
  error.cause instanceof StorageFileBusy

/** How long a completion waits for the key: a racing one stores its few pages well within it. */
const BUSY_KEY_ATTEMPTS = 20
const BUSY_KEY_PAUSE = '100 millis'

/**
 * Store a document of the evidence at its key. A file already there is kept
 * only when a completion wrote it for this output, so two racing completions
 * end on one file; any other gives way to the document. A key another writer
 * holds longer than the wait fails, and the request's completion is tried
 * again by the sweep.
 */
export const storeEvidenceDocument = (document: EvidenceDocumentToStore) =>
  Effect.gen(function* () {
    yield* attemptEvidence(document).pipe(
      Effect.retry({
        while: isBusy,
        times: BUSY_KEY_ATTEMPTS,
        schedule: Schedule.spaced(BUSY_KEY_PAUSE),
      })
    )
    const stored = yield* (yield* StorageService).hashObject(document.key)
    return { key: document.key, sha256: stored.sha256 } satisfies StoredEvidenceDocument
  }).pipe(
    Effect.withSpan('signatures.store-evidence-document', { attributes: { key: document.key } })
  )

/** The bucket a flow output field's file is bound to. */
export const outputBucketOf = (app: App, flow: SignatureFlow, field: string): string =>
  resolveFieldBucket(app, flow.table, field) ?? SYSTEM_BUCKET_NAME

/**
 * The frozen copy followed by its one revision: the marks, and the seal when
 * the plan has a seal key (its placeholder filled in the saved bytes, after
 * the frozen copy, which stays a byte prefix). The level the seal reached.
 */
const completedRevision = (input: {
  readonly frozen: Uint8Array
  readonly marks: readonly MarkToDraw[]
  readonly plan: SealingPlan
  readonly signedAt: Date
}) =>
  Effect.gen(function* () {
    const pdf = yield* SignaturePdf
    const sealed = input.plan.certificateSha256 !== undefined
    const saved = yield* pdf.completeRevision({
      ...{ frozen: input.frozen, marks: input.marks },
      seal: sealed ? { signedAt: input.signedAt } : undefined,
    })
    if (!sealed) return { bytes: saved, level: 'none' as SealLevel }
    return yield* sealSavedDocument({ saved, from: input.frozen.length, plan: input.plan })
  })

/** Write the signed document of request `requestId` from its frozen copy at `documentKey`. */
export const writeSignedDocument = (input: {
  readonly app: App
  readonly flow: SignatureFlow
  readonly requestId: string
  readonly documentKey: string
  readonly signers: readonly CompletedSigner[]
  readonly plan: SealingPlan
  readonly signedAt: Date
}) =>
  Effect.gen(function* () {
    const storage = yield* StorageService
    const frozen = yield* storage.downloadBounded(
      input.documentKey,
      UNATTRIBUTED_BUCKET,
      MAX_EVIDENCE_READ_BYTES
    )
    const marks = yield* marksOf(input.flow, frozen, input.signers)
    const revision = yield* completedRevision({
      ...{ frozen, marks, plan: input.plan, signedAt: input.signedAt },
    })
    const stored = yield* storeEvidenceDocument({
      key: signatureRequestEvidenceKey(input.requestId, SIGNED_DOCUMENT_NAME),
      bytes: revision.bytes,
      mimeType: 'application/pdf',
      bucket: outputBucketOf(input.app, input.flow, input.flow.output.signedFile),
    })
    return { ...stored, level: revision.level }
  }).pipe(
    Effect.withSpan('signatures.write-signed-document', {
      attributes: { flow: input.flow.name, signers: input.signers.length },
    })
  )
