/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  SERVER_FAILURES_PER_SIGNATURE,
  SERVER_FAILURE_LIMIT,
  findLatestServerFailure,
  findServerFailure,
  flushServerFailures,
  keepServerFailure,
  retainedServerFailures,
  type KeptServerFailure,
} from './issue-report-store'

const failure = (requestId: string, signature = 'aaaa0000', logs = 'Error'): KeptServerFailure => ({
  requestId,
  errorClass: 'Error',
  signature,
  logs,
  at: '2026-10-20T00:00:00.000Z',
})

describe('retainedServerFailures', () => {
  test('keeps the first error kept under an id, never a later one', () => {
    const kept = retainedServerFailures([
      failure('r1', 'aaaa0000', 'first'),
      failure('r1', 'bbbb0000', 'second'),
    ])
    expect(kept).toEqual([failure('r1', 'aaaa0000', 'first')])
  })

  test('keeps only the latest errors of one signature, so others survive a flood of it', () => {
    const other = failure('other', 'cccc0000')
    const flood = Array.from({ length: 200 }, (_, i) => failure(`f${i}`, 'ffff0000'))
    const kept = retainedServerFailures([other, ...flood])
    expect(kept).toContain(other)
    const flooded = kept.filter((entry) => entry.signature === 'ffff0000')
    expect(flooded).toHaveLength(SERVER_FAILURES_PER_SIGNATURE)
    expect(flooded.at(-1)?.requestId).toBe('f199')
  })

  test(`keeps at most ${SERVER_FAILURE_LIMIT}, the most recent, oldest first`, () => {
    const many = Array.from({ length: 80 }, (_, i) => failure(`r${i}`, `sig${i}`))
    const kept = retainedServerFailures(many)
    expect(kept).toHaveLength(SERVER_FAILURE_LIMIT)
    expect(kept[0]?.requestId).toBe('r30')
    expect(kept.at(-1)?.requestId).toBe('r79')
  })
})

describe('keepServerFailure', () => {
  let dataDir = ''
  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), 'sovrium-report-store-'))
  })
  afterEach(() => {
    rmSync(dataDir, { recursive: true, force: true })
  })

  test('is found by its request id once flushed, and the first one stays', async () => {
    keepServerFailure(failure('req-1', 'aaaa0000', 'first'), dataDir)
    keepServerFailure(failure('req-1', 'bbbb0000', 'reused id'), dataDir)
    await flushServerFailures()
    expect(findServerFailure('req-1', dataDir)?.logs).toBe('first')
    expect(findServerFailure('unknown', dataDir)).toBeUndefined()
  })

  test('writes owner-only and stays bounded on disk', async () => {
    Array.from({ length: SERVER_FAILURE_LIMIT * 3 }, (_, i) =>
      keepServerFailure(failure(`r${i}`, `sig${i}`), dataDir)
    )
    await flushServerFailures()
    const file = join(dataDir, 'reports', 'server-errors.jsonl')
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(statSync(join(dataDir, 'reports')).mode & 0o777).toBe(0o700)
    const lines = readFileSync(file, 'utf8').trim().split('\n')
    expect(lines.length).toBeLessThanOrEqual(SERVER_FAILURE_LIMIT * 2)
    expect(findServerFailure(`r${SERVER_FAILURE_LIMIT * 3 - 1}`, dataDir)).toBeDefined()
  })

  test('the latest is the most recent one kept, waiting for the queued writes', async () => {
    expect(await findLatestServerFailure(undefined, dataDir)).toBeUndefined()
    keepServerFailure(failure('older', 'aaaa0000'), dataDir)
    keepServerFailure(failure('newer', 'bbbb0000'), dataDir)
    expect((await findLatestServerFailure(undefined, dataDir))?.requestId).toBe('newer')
    expect(
      (await findLatestServerFailure((kept) => kept.requestId !== 'newer', dataDir))?.requestId
    ).toBe('older')
  })

  test('truncates a kept error text', async () => {
    keepServerFailure(failure('long', 'aaaa0000', 'x'.repeat(10_000)), dataDir)
    await flushServerFailures()
    expect(findServerFailure('long', dataDir)?.logs.length).toBe(4000)
  })

  test('keeps the fix of a failure the operator can fix', async () => {
    keepServerFailure({ ...failure('drift', 'cccc0000'), fix: 'database-schema-drift' }, dataDir)
    await flushServerFailures()
    expect(findServerFailure('drift', dataDir)?.fix).toBe('database-schema-drift')
  })
})
