/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Result } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { FilesStoredForWrite } from '@/application/ports/services/files-stored-for-write'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { StorageService } from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { SignaturePdfLive } from '@/infrastructure/export/signature-pdf-live'
import { captureFormSignatures } from './capture-form-signatures'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** A one-pixel drawing, as the signature well sends it. */
const DRAWING = new Uint8Array(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64'
  )
)

const form = {
  id: 1,
  name: 'autumn-survey',
  title: 'Autumn survey',
  submitTo: { table: 'survey_answers' },
  fields: [
    {
      kind: 'signature',
      name: 'agreement',
      label: 'Sign to share your portfolio',
      bind: { column: 'consent_mark' },
    },
  ],
} as unknown as Form

const app = {
  name: 'atelier-marceau',
  tables: [
    {
      id: 1,
      name: 'survey_answers',
      fields: [{ id: 1, name: 'consent_mark', type: 'signature' }],
    },
  ],
  forms: [form],
} as unknown as App

/** Answer the form's signature, recording what the store is asked to keep, and what the write notes. */
const answer = (drawing: Uint8Array<ArrayBuffer>, keep: boolean) => {
  const uploads: string[] = []
  const noted: string[] = []
  const storage = StorageService.of({
    upload: (key: string) => {
      uploads.push(key)
      return Effect.void
    },
  } as unknown as StorageService['Service'])
  const program = captureFormSignatures(
    app,
    form,
    {
      agreement: new File([drawing], 'signature.png', { type: 'image/png' }),
      'agreement.consent': 'true',
    },
    { submitter: undefined, keep }
  )
  return Effect.runPromise(
    Effect.result(program).pipe(
      withinReach(NEUTRAL_REACH),
      Effect.provide(SignaturePdfLive),
      Effect.provideService(StorageService, storage),
      Effect.provideService(AuthRepository, {} as unknown as AuthRepository['Service']),
      Effect.provideService(FilesStoredForWrite, {
        note: (file) =>
          Effect.sync(() => {
            noted.push(file.key)
          }),
        noteKept: Effect.void,
        noted: Effect.succeed([]),
        noteAdmitted: () => Effect.void,
        admitted: Effect.succeed([]),
      })
    )
  ).then((result) => ({ result, uploads, noted }))
}

describe('captureFormSignatures in a preview', () => {
  test('checks a drawn mark and stores nothing', async () => {
    const { result, uploads } = await answer(DRAWING, false)
    expect(Result.isSuccess(result)).toBe(true)
    expect(uploads).toEqual([])
  })

  test('still refuses a mark that is not an acceptable drawing', async () => {
    const { result, uploads } = await answer(new Uint8Array([1, 2, 3]), false)
    expect(Result.isFailure(result)).toBe(true)
    expect(uploads).toEqual([])
  })

  test('stores the mark of a submission that is kept', async () => {
    const { result, uploads, noted } = await answer(DRAWING, true)
    expect(Result.isSuccess(result)).toBe(true)
    expect(uploads).toHaveLength(1)
    // Noted as a file of the submission, so it goes with it if the submission is refused after all.
    expect(noted).toEqual(uploads)
  })
})
