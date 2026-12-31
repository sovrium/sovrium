/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Cause, Effect, Exit } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { StorageService } from '@/application/ports/services/storage-service'
import {
  NO_WRITE_CONTEXT,
  WriteContext,
  type AnsweredWatch,
} from '@/application/ports/services/write-context'
import { isAnsweredRollback } from '@/domain/errors/answered-before-commit-error'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { storeConsoleUpload } from './console-upload-store'

/** A store that records what it was asked, and answers the request while it stores when told to. */
const recordingStore = (duringStore: () => void = () => undefined) => {
  const calls: string[] = []
  const storage = {
    upload: (key: string) =>
      Effect.sync(() => {
        calls.push(`upload ${key}`)
        duringStore()
      }),
    delete: (key: string) => Effect.sync(() => void calls.push(`delete ${key}`)),
    getMetadata: (key: string) =>
      Effect.succeed({ key, size: 4, contentType: 'image/png', lastModified: '2026-11-29' }),
  } as unknown as StorageService['Service']
  return { storage, calls }
}

/** A request a test answers in its handler's place when it chooses. */
const answerable = () => {
  const facts = { answered: false, stops: 0 }
  const watch: AnsweredWatch = {
    instead: () =>
      facts.answered
        ? { method: 'POST', route: '/api/admin/buckets/system/files', status: 504 }
        : undefined,
    noteStopped: () => {
      facts.stops += 1
      return facts.stops === 1
    },
    stopped: () => facts.stops > 0,
  }
  return { watch, answer: () => void (facts.answered = true) }
}

const upload = {
  key: '1c9e-delivery-note.png',
  content: new Uint8Array([1, 2, 3, 4]),
  mimeType: 'image/png',
  bucket: 'system',
  uploadedById: 'operator-1',
}

const run = (store: ReturnType<typeof recordingStore>, watch: AnsweredWatch) =>
  Effect.runPromiseExit(
    storeConsoleUpload(upload).pipe(
      withinReach(NEUTRAL_REACH),
      Effect.provideService(StorageService, store.storage),
      Effect.provideService(WriteContext, { ...NO_WRITE_CONTEXT, answered: watch })
    )
  )

describe('storeConsoleUpload', () => {
  test('a request still the handler’s to answer stores the file and reads it back', async () => {
    const store = recordingStore()
    const exit = await run(store, answerable().watch)
    expect(Exit.isSuccess(exit)).toBe(true)
    expect(store.calls).toEqual(['upload 1c9e-delivery-note.png'])
  })

  test('a request answered before the store calls no store', async () => {
    const request = answerable()
    request.answer()
    const store = recordingStore()
    const exit = await run(store, request.watch)
    expect(Exit.isFailure(exit) && isAnsweredRollback(Cause.squash(exit.cause))).toBe(true)
    expect(store.calls).toEqual([])
  })

  test('a request answered while the file was stored has the file removed', async () => {
    const request = answerable()
    const store = recordingStore(request.answer)
    const exit = await run(store, request.watch)
    expect(Exit.isFailure(exit) && isAnsweredRollback(Cause.squash(exit.cause))).toBe(true)
    expect(store.calls).toEqual(['upload 1c9e-delivery-note.png', 'delete 1c9e-delivery-note.png'])
  })
})
