/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Buffer } from 'node:buffer'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { SignatureDocumentIntake } from '@/application/ports/services/signature-document-intake'
import { SignaturePdf } from '@/application/ports/services/signature-pdf'
import {
  sealingPlanOf,
  sealSavedDocument,
} from '@/application/use-cases/signatures/seal-signed-document'
import {
  verifySignedData,
  verifyTimestampToken,
} from '@/domain/models/app/signatures/signature-cms-service'
import { OID } from '@/domain/models/app/signatures/signature-der-service'
import {
  lastPdfSignature,
  sha256Bytes,
  signedSpans,
} from '@/domain/models/app/signatures/signature-seal-service'
import { TimestampAuthorityLive } from '@/infrastructure/crypto/timestamp-authority-live'
import { createTestSigner } from '@/specs/fixtures/esign-pki'
import { makePdf } from '@/specs/fixtures/pdf-tools'
import { startTsaDouble, type TsaDouble } from '@/specs/fixtures/tsa-double'
import { PdfSealerLive } from './pdf-sealer-live'
import { SignatureDocumentIntakeLive } from './signature-document-intake-live'
import { SignaturePdfLive } from './signature-pdf-live'

/** A seal key and its self-signed certificate, as the environment would hold them. */
const sealEnv = () => {
  const signer = createTestSigner({ commonName: 'Example Org Seal' })
  return {
    SIGNATURE_SEAL_KEY: signer.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    SIGNATURE_SEAL_CERT_CHAIN: signer.certificatePem,
  }
}

const layers = Layer.mergeAll(
  PdfSealerLive,
  TimestampAuthorityLive,
  SignaturePdfLive,
  SignatureDocumentIntakeLive
)

/** Freeze a fresh PDF, then write its completion revision sealed under `env`. */
const sealedCompletion = async (env: Readonly<Record<string, string | undefined>>) => {
  const input = new Uint8Array(await makePdf([{ text: 'Contract' }, { text: 'Signatures' }]))
  return Effect.gen(function* () {
    const frozen = (yield* (yield* SignatureDocumentIntake).prepare(input)).bytes
    const plan = yield* sealingPlanOf
    const saved = yield* (yield* SignaturePdf).completeRevision({
      frozen,
      marks: [],
      seal: { signedAt: new Date('2026-11-03T10:00:00Z') },
    })
    const sealed = yield* sealSavedDocument({ saved, from: frozen.length, plan })
    return { frozen, plan, sealed }
  }).pipe(Effect.provide(layers), Effect.provideService(ProcessEnv, env))
}

describe('sealing a completed revision', () => {
  let tsa: TsaDouble
  beforeAll(async () => {
    tsa = await startTsaDouble()
  })
  afterAll(async () => {
    await tsa.stop()
  })

  test('B-B: the frozen copy stays a prefix, one update follows, and the seal verifies over the whole file', async () => {
    const { frozen, plan, sealed } = await Effect.runPromise(await sealedCompletion(sealEnv()))
    expect(plan.authority).toBeUndefined()
    expect(sealed.level).toBe('b-b')
    expect(Buffer.from(sealed.bytes.subarray(0, frozen.length)).equals(Buffer.from(frozen))).toBe(
      true
    )
    const appended = Buffer.from(sealed.bytes.subarray(frozen.length)).toString('latin1')
    expect(appended.match(/%%EOF/g) ?? []).toHaveLength(1)
    const signature = lastPdfSignature(sealed.bytes)
    expect(signature?.coversWholeFile).toBe(true)
    const checked = await verifySignedData({
      contentInfoDer: signature?.cms ?? new Uint8Array(),
      detachedContent: signedSpans(sealed.bytes, signature?.byteRange ?? [0, 0, 0, 0]),
      requireSigningCertificate: true,
    })
    expect(checked.ok).toBe(true)
  })

  test('B-T: the seal carries a timestamp of its own signature value', async () => {
    const { sealed } = await Effect.runPromise(
      await sealedCompletion({ ...sealEnv(), SIGNATURE_TSA_URL: tsa.url })
    )
    expect(sealed.level).toBe('b-t')
    const signature = lastPdfSignature(sealed.bytes)
    const checked = await verifySignedData({
      contentInfoDer: signature?.cms ?? new Uint8Array(),
      detachedContent: signedSpans(sealed.bytes, signature?.byteRange ?? [0, 0, 0, 0]),
      requireSigningCertificate: true,
    })
    if (!checked.ok) throw new Error(checked.reason)
    const [token] = checked.value.unsignedAttributes.get(OID.signatureTimeStampToken) ?? []
    expect(
      (
        await verifyTimestampToken(
          token ?? new Uint8Array(),
          sha256Bytes(checked.value.signatureValue)
        )
      ).ok
    ).toBe(true)
  })

  test('a timestamp authority that redirects fails the seal instead of following', async () => {
    tsa.setMode('redirect')
    const outcome = await Effect.runPromise(
      Effect.result(await sealedCompletion({ ...sealEnv(), SIGNATURE_TSA_URL: tsa.url }))
    )
    tsa.setMode('valid')
    expect(outcome._tag).toBe('Failure')
    expect(tsa.requests.some((entry) => entry.path.endsWith('/redirected'))).toBe(false)
  })

  test('a timestamp authority that does not echo the nonce fails the seal', async () => {
    tsa.setMode('wrong-nonce')
    const outcome = await Effect.runPromise(
      Effect.result(await sealedCompletion({ ...sealEnv(), SIGNATURE_TSA_URL: tsa.url }))
    )
    tsa.setMode('valid')
    expect(outcome._tag).toBe('Failure')
  })
})
