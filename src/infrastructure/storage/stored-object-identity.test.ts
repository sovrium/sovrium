/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  absentWhileClaimed,
  byteaIdentityOf,
  localIdentityOf,
  localObjectIdentity,
  RACY_WINDOW_NS,
  s3ObjectIdentity as s3ObjectIdentityEffect,
  S3_RACY_WINDOW_MS,
  storedObjectIdentity,
} from './stored-object-identity'

const s3ObjectIdentity = (...args: Parameters<typeof s3ObjectIdentityEffect>) =>
  Effect.runPromise(s3ObjectIdentityEffect(...args))

/** {@link absentWhileClaimed} run as the port runs it. */
const readClaimed = (...args: Parameters<typeof absentWhileClaimed>) =>
  Effect.runPromise(absentWhileClaimed(...args))

describe('local disk', () => {
  test('a rewrite of the same size in place changes the identity; an untouched file keeps it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sovrium-identity-'))
    try {
      // Read as a later look would, once the stamps are past the racy window.
      const later = (): bigint => BigInt(Date.now() + 1000) * 1_000_000n + RACY_WINDOW_NS
      await writeFile(join(dir, 'devis.pdf'), 'devis-001')
      const first = await localObjectIdentity(dir, 'devis.pdf', later())
      expect(first.kind).toBe('identity')
      expect(await localObjectIdentity(dir, 'devis.pdf', later())).toEqual(first)
      await Bun.sleep(5)
      await writeFile(join(dir, 'devis.pdf'), 'devis-002')
      const second = await localObjectIdentity(dir, 'devis.pdf', later())
      expect(second).not.toEqual(first)
      expect(await localObjectIdentity(dir, 'autre.pdf')).toEqual({ kind: 'absent' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('a mount that keeps whole seconds gives no identity', () => {
    const whole = {
      size: 9n,
      ino: 42n,
      mtimeNs: 1_700_000_000_000_000_000n,
      ctimeNs: 1_700_000_000_000_000_000n,
    }
    const later = whole.mtimeNs + 60n * 1_000_000_000n
    expect(localIdentityOf(whole, later)).toEqual({ kind: 'none' })
    expect(localIdentityOf({ ...whole, mtimeNs: whole.mtimeNs + 17n }, later)).toEqual({
      kind: 'identity',
      value: `local:9:42:${String(whole.mtimeNs + 17n)}:${String(whole.ctimeNs)}`,
    })
  })

  test('a file stamped within the racy window, or in the future, gives no identity', () => {
    const stamped = 1_700_000_000_123_456_789n
    const stats = { size: 9n, ino: 42n, mtimeNs: stamped, ctimeNs: stamped }
    expect(localIdentityOf(stats, stamped + RACY_WINDOW_NS - 1n)).toEqual({ kind: 'none' })
    expect(localIdentityOf(stats, stamped - 1n)).toEqual({ kind: 'none' })
    expect(localIdentityOf(stats, stamped + RACY_WINDOW_NS).kind).toBe('identity')
  })
})

/** An S3 client whose one object answers `stat` with `stats`, or `NoSuchKey`. */
const s3With = (stats: Readonly<Record<string, unknown>> | 'missing' | 'down') =>
  ({
    file: () => ({
      stat: async () => {
        if (stats === 'missing') throw Object.assign(new Error('missing'), { code: 'NoSuchKey' })
        if (stats === 'down') throw new Error('connection reset')
        return stats
      },
    }),
  }) as unknown as Bun.S3Client

describe('S3', () => {
  const lastModified = new Date('2026-10-18T07:00:00.000Z')
  test('the ETag, the size and LastModified name the object', async () => {
    const one = await s3ObjectIdentity(s3With({ etag: '"e1"', size: 9, lastModified }), 'b', 'k')
    const rewritten = await s3ObjectIdentity(
      s3With({ etag: '"e2"', size: 9, lastModified }),
      'b',
      'k'
    )
    expect(one).toEqual({ kind: 'identity', value: `s3:"e1":9:${lastModified.toISOString()}` })
    expect(rewritten).not.toEqual(one)
  })

  test('two writes in the same second, of the same size and ETag, are told apart by their bytes', async () => {
    // LastModified keeps whole seconds: read within the racy window, an object
    // gives no identity, so the caller hashes its bytes, which differ.
    const now = lastModified.getTime() + 500
    const stats = { etag: '"same"', size: 9, lastModified }
    const first = await s3ObjectIdentity(s3With(stats), 'b', 'k', now)
    const overwritten = await s3ObjectIdentity(s3With(stats), 'b', 'k', now + 300)
    expect(first).toEqual({ kind: 'none' })
    expect(overwritten).toEqual({ kind: 'none' })
  })

  test('an object stamped past the racy window, or in the future, is read as such', async () => {
    const stats = { etag: '"e1"', size: 9, lastModified }
    const at = (offsetMs: number) =>
      s3ObjectIdentity(s3With(stats), 'b', 'k', lastModified.getTime() + offsetMs)
    expect(await at(S3_RACY_WINDOW_MS - 1)).toEqual({ kind: 'none' })
    expect(await at(-1000)).toEqual({ kind: 'none' })
    expect((await at(S3_RACY_WINDOW_MS)).kind).toBe('identity')
  })

  test('no ETag gives no identity; no object is absent; a store that does not answer fails', async () => {
    expect(await s3ObjectIdentity(s3With({ size: 9, lastModified }), 'b', 'k')).toEqual({
      kind: 'none',
    })
    expect(await s3ObjectIdentity(s3With('missing'), 'b', 'k')).toEqual({ kind: 'absent' })
    const failed = await Effect.runPromise(
      Effect.result(storedObjectIdentity(s3ObjectIdentityEffect(s3With('down'), 'b', 'k')))
    )
    expect(failed._tag).toBe('Failure')
  })
})

describe('database', () => {
  test('the payload row and its write counter name the object', () => {
    expect(byteaIdentityOf([{ id: 'p-1', writes: 3, size: 9 }])).toEqual({
      kind: 'identity',
      value: 'bytea:p-1:3:9',
    })
    expect(byteaIdentityOf([{ id: 'p-1', writes: 4, size: 9 }])).not.toEqual(
      byteaIdentityOf([{ id: 'p-1', writes: 3, size: 9 }])
    )
    expect(byteaIdentityOf([])).toEqual({ kind: 'absent' })
  })
})

describe('a key a claim holds', () => {
  const stored = { kind: 'identity', value: 'local:9:1:2:3' } as const

  test('answers absent while the claim holds it, whatever the store reports', async () => {
    const answer = readClaimed(
      'devis.pdf',
      async () => stored,
      async () => true
    )
    expect(await answer).toEqual({ kind: 'absent' })
  })

  test('answers the stored identity once the claim is settled', async () => {
    const answer = readClaimed(
      'devis.pdf',
      async () => stored,
      async () => false
    )
    expect(await answer).toEqual(stored)
  })

  test('does not look the claim up when the store holds nothing', async () => {
    const asked: string[] = []
    const answer = readClaimed(
      'devis.pdf',
      async () => ({ kind: 'absent' }),
      async (key) => {
        asked.push(key)
        return true
      }
    )
    expect(await answer).toEqual({ kind: 'absent' })
    expect(asked).toEqual([])
  })
})
