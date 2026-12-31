/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { Hono } from 'hono'
import { DEFAULT_UPLOAD_SPOOL_MAX_BYTES } from '@/domain/models/process-env/upload-spool'
import { processUploadLedger, UploadLedgerLive } from '@/infrastructure/storage/upload-ledger-live'
import { MAX_TOTAL_FIELD_BYTES } from '@/presentation/api/runtime/multipart-stream'
import {
  acquireUploadHolding,
  capPassedByDeclaredLength,
  declaredBodyLength,
  isReceived,
  receiveMultipartUpload,
} from './streamed-upload'
import type { UploadHolding } from '@/application/ports/services/upload-ledger'
import type { StorageRoom } from '@/application/use-cases/buckets/bucket-file-programs'

/** What receiving `form` answers: the fields it kept, or the reason it stopped. */
const receive = async (form: FormData) => {
  const app = new Hono()
  app.post('/', async (c) => {
    const receipt = await receiveMultipartUpload(c, {
      spool: undefined,
      caps: { maxBytes: undefined, room: undefined },
      refuseName: () => undefined,
    })
    return c.json(
      isReceived(receipt)
        ? { fields: Object.fromEntries(receipt.fields) }
        : { stopped: receipt.kind }
    )
  })
  const response = await app.request('/', { method: 'POST', body: form })
  return (await response.json()) as { fields?: Record<string, string>; stopped?: string }
}

describe('receiveMultipartUpload: the text fields of one body', () => {
  test('a path and a few options are kept', async () => {
    const form = new FormData()
    form.set('path', 'releases/2026-11/site-bundle.tar.gz')
    form.set('note', 'the November release')
    expect(await receive(form)).toEqual({
      fields: { path: 'releases/2026-11/site-bundle.tar.gz', note: 'the November release' },
    })
  })

  test('many fields each under the field cap, adding up past the total, are refused', async () => {
    const form = new FormData()
    const value = 'x'.repeat(60 * 1024)
    const count = Math.ceil(MAX_TOTAL_FIELD_BYTES / value.length) + 1
    Array.from({ length: count }, (_, index) => form.set(`option-${String(index)}`, value))
    expect(await receive(form)).toEqual({ stopped: 'fields-too-large' })
  })
})

describe('capPassedByDeclaredLength: a signed upload refused from its headers', () => {
  const caps = { maxBytes: 1024 * 1024, room: { cap: 4 * 1024 * 1024, used: 3 * 1024 * 1024 } }

  test('a declared size over the URL cap is the cap the bytes would pass', () => {
    expect(capPassedByDeclaredLength(2 * 1024 * 1024, caps, 0)).toEqual({
      kind: 'cap',
      passed: { kind: 'too-large', size: 2 * 1024 * 1024 },
    })
  })

  test('a declared size past the room the quota leaves is the quota', () => {
    expect(
      capPassedByDeclaredLength(1024 * 1024 + 1, { ...caps, maxBytes: 8 * 1024 * 1024 }, 0)
    ).toEqual({
      kind: 'cap',
      passed: { kind: 'quota', projected: 4 * 1024 * 1024 + 1, cap: 4 * 1024 * 1024 },
    })
  })

  test('a size within both, or none declared, waits for the body', () => {
    expect(capPassedByDeclaredLength(512 * 1024, caps, 0)).toBeUndefined()
    expect(capPassedByDeclaredLength(undefined, caps, 0)).toBeUndefined()
  })
})

/** What `declaredBodyLength` reads off a request carrying `header` as its `Content-Length`. */
const lengthOf = async (header: string | undefined) => {
  const app = new Hono()
  app.put('/', (c) => c.json({ declared: declaredBodyLength(c) ?? null }))
  const response = await app.request('/', {
    method: 'PUT',
    headers: header === undefined ? {} : { 'content-length': header },
  })
  return ((await response.json()) as { declared: number | null }).declared
}

describe('declaredBodyLength', () => {
  test('reads a whole number of bytes, and nothing else', async () => {
    expect(await lengthOf('2048')).toBe(2048)
    expect(await lengthOf(undefined)).toBeNull()
    expect(await lengthOf('12abc')).toBeNull()
  })
})

/**
 * Run `body` with this request's holding among the uploads in progress, in its
 * own scope, as an upload route does, and answer what the ledger held while it
 * ran and once the scope closed, whatever the scope ended with.
 */
const holdWhile = async (
  body: (holding: UploadHolding) => Effect.Effect<unknown, unknown>,
  headers: Readonly<Record<string, string>> = {}
) => {
  const app = new Hono()
  const seen: { during: number; after: number } = { during: -1, after: -1 }
  // Read against what the process ledger held before: an earlier file of the same worker counts too.
  const before = processUploadLedger.reserved()
  app.post('/', async (c) => {
    await Effect.runPromiseExit(
      Effect.scoped(
        Effect.gen(function* () {
          const holding = yield* acquireUploadHolding(c)
          if (typeof holding === 'string') return yield* Effect.fail(holding)
          holding.reserve(64 * 1024)
          seen.during = processUploadLedger.reserved() - before
          return yield* body(holding)
        })
      ).pipe(Effect.provide(UploadLedgerLive))
    )
    seen.after = processUploadLedger.reserved() - before
    return c.body(null, 204)
  })
  await app.request('/', { method: 'POST', headers })
  return seen
}

describe('acquireUploadHolding: a reservation is given back on every outcome', () => {
  for (const [outcome, ending] of [
    ['stored', () => Effect.succeed('stored')],
    ['refused', () => Effect.fail('quota')],
    ['cut, or stopped because the request was answered', () => Effect.interrupt],
    ['abandoned by its client', () => Effect.die(new Error('the body broke off'))],
  ] as const) {
    test(outcome, async () => {
      const seen = await holdWhile(ending)
      expect(seen.during).toBe(64 * 1024)
      expect(seen.after).toBe(0)
    })
  }
})

/** A 600 KiB file part, sent while another upload holds `others` bytes. */
const sendWhileOthersHold = async (others: number, room: StorageRoom | undefined) => {
  const other = processUploadLedger.open({ address: '198.51.100.9' })
  if (typeof other === 'string') throw new TypeError(other)
  other.reserve(others)
  try {
    const app = new Hono()
    app.post('/', async (c) =>
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const holding = yield* acquireUploadHolding(c)
            if (typeof holding === 'string') return c.json({ refused: holding })
            const receipt = yield* Effect.promise(() =>
              receiveMultipartUpload(c, {
                spool: undefined,
                caps: { maxBytes: undefined, room, holding },
                refuseName: () => undefined,
              })
            )
            return c.json(
              isReceived(receipt)
                ? { received: receipt.file?.size }
                : { stopped: receipt.kind === 'cap' ? receipt.passed.kind : receipt.kind }
            )
          })
        ).pipe(Effect.provide(UploadLedgerLive))
      )
    )
    const form = new FormData()
    form.set('file', new File([new Uint8Array(600 * 1024)], 'logo.png'))
    const response = await app.request('/', { method: 'POST', body: form })
    return (await response.json()) as Record<string, unknown>
  } finally {
    other.release()
  }
}

describe('receiveMultipartUpload: the uploads in progress count', () => {
  test('the quota counts what the others reserved: past it is the quota, `507`', async () => {
    const room = { cap: 1024 * 1024, used: 0 }
    expect(await sendWhileOthersHold(600 * 1024, room)).toEqual({ stopped: 'quota' })
    expect(await sendWhileOthersHold(100 * 1024, room)).toEqual({ received: 600 * 1024 })
  })

  test('a slice past the spool cap while others hold it is the spool cap, `503`', async () => {
    const all = DEFAULT_UPLOAD_SPOOL_MAX_BYTES
    expect(await sendWhileOthersHold(all - 100 * 1024, undefined)).toEqual({
      stopped: 'spool-full',
    })
  })
})
