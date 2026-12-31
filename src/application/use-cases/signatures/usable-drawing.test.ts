/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Effect, Result } from 'effect'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { SignaturePdf } from '@/application/ports/services/signature-pdf'
import { StorageService } from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import {
  isAcceptableSignatureImage,
  statementDigest,
} from '@/domain/models/app/signatures/signature-capture-service'
import { SignaturePdfLive } from '@/infrastructure/export/signature-pdf-live'
import { captureFormSignatures } from './capture-form-signatures'
import { captureSignature, type CaptureSignatureInput } from './capture-signature'
import { signSignatureRequest } from './sign-signature-request'
import { isUsableDrawing } from './usable-drawing'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** A one-pixel drawing, as the signature well sends it. */
const DRAWING = new Uint8Array(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64'
  )
)

/** The same drawing, incomplete. */
const UNFINISHED = DRAWING.slice(0, 45)

const app = {
  name: 'hr-signing',
  tables: [
    {
      id: 1,
      name: 'contracts',
      fields: [{ id: 1, name: 'employee_signature', type: 'signature' }],
    },
  ],
  signatures: [
    { name: 'employment_contract', table: 'contracts', signers: [{ name: 'employee' }] },
  ],
} as unknown as App

const form = {
  id: 1,
  name: 'autumn-survey',
  submitTo: { table: 'survey_answers' },
  fields: [{ kind: 'signature', name: 'agreement', label: 'Sign here' }],
} as unknown as Form

/** Run `program` with a store that notes what it is asked to keep, and a request awaiting Ada. */
const refusalOf = async <A, E, R>(program: Effect.Effect<A, E, R>) => {
  const uploads: string[] = []
  const pdf = await Effect.runPromise(SignaturePdf.pipe(Effect.provide(SignaturePdfLive)))
  const session = {
    ...{ signerId: 'ada', signerName: 'employee', position: 0, signerStatus: 'invited' },
    ...{ field: 'employee_signature', identityKind: 'anonymous' },
    request: { id: 'r-1', flowName: 'employment_contract', status: 'signing', statements: {} },
  }
  const services = Context.make(SignaturePdf, pdf).pipe(
    Context.add(StorageService, {
      upload: (key: string) => Effect.sync(() => uploads.push(key)),
    } as unknown as StorageService['Service']),
    Context.add(SignatureRequestRepository, {
      session: () => Effect.succeed(session),
    } as unknown as SignatureRequestRepository['Service']),
    Context.add(TableRepository, {
      getRecord: () => Effect.succeed({ id: '1' }),
    } as unknown as TableRepository['Service'])
  ) as unknown as Context.Context<R>
  const result = await Effect.runPromise(
    Effect.result(program).pipe(Effect.provide(services), withinReach(NEUTRAL_REACH))
  )
  return { refusal: Result.isFailure(result) ? result.failure : undefined, uploads }
}

describe('isUsableDrawing', () => {
  test('takes a drawing the signed document can carry, and no other', async () => {
    const usable = (bytes: Uint8Array) =>
      Effect.runPromise(isUsableDrawing(bytes).pipe(Effect.provide(SignaturePdfLive)))
    expect(await usable(DRAWING)).toBe(true)
    expect(isAcceptableSignatureImage(UNFINISHED)).toBe(true)
    expect(await usable(UNFINISHED)).toBe(false)
    expect(await usable(new Uint8Array([1, 2, 3]))).toBe(false)
  })
})

describe('an incomplete drawing is refused before anything is written', () => {
  test('when a signer signs from her link', async () => {
    const { refusal, uploads } = await refusalOf(
      signSignatureRequest({
        ...{ app, token: 'ada', consent: true, method: 'drawn', image: UNFINISHED },
        ...{ network: {}, forgetDerivedVariants: () => undefined },
      })
    )
    expect(refusal).toMatchObject({
      code: 'IMAGE_INVALID',
      message: 'Type your name, or draw a PNG within the size and dimension limits',
    })
    expect(uploads).toEqual([])
  })

  test('when a person signs a field of a record', async () => {
    const { refusal, uploads } = await refusalOf(
      captureSignature({
        ...{ app, tableName: 'contracts', recordId: '1', field: 'employee_signature' },
        ...{ session: { userId: 'ada' }, userRole: 'member', userGroups: [] },
        ...{ consent: true, method: 'drawn', image: UNFINISHED },
        ...{ statements: ['I agree'], statementDigest: statementDigest('I agree') },
        forgetDerivedVariants: () => undefined,
      } as unknown as CaptureSignatureInput)
    )
    expect(refusal).toMatchObject({
      code: 'IMAGE_INVALID',
      message: 'The signature must be a PNG within the size and dimension limits',
    })
    expect(uploads).toEqual([])
  })

  test('when a form is submitted', async () => {
    const { refusal, uploads } = await refusalOf(
      captureFormSignatures(
        app,
        form,
        { agreement: new File([UNFINISHED], 'signature.png'), 'agreement.consent': 'true' },
        { submitter: undefined, keep: true }
      )
    )
    expect(refusal).toMatchObject({
      fieldName: 'agreement',
      message: 'The signature must be a PNG within the size and dimension limits',
    })
    expect(uploads).toEqual([])
  })
})
