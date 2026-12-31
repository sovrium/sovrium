/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { HOST_ANSWERS_FILE, HOST_CALLS_FILE, recorderAdapter } from './computer-host-recorder'

const RUN = { runId: 'run-1', automation: 'night-import' }

const dirs: string[] = []
const seamDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-recorder-test-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const callsIn = (dir: string): readonly Record<string, unknown>[] =>
  readFileSync(join(dir, HOST_CALLS_FILE), 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>)

describe('recorderAdapter', () => {
  test('records a take and its release, one line each, numbered over the engine life', async () => {
    const dir = seamDir()
    const adapter = recorderAdapter(dir, 4242)
    await Effect.runPromise(
      Effect.gen(function* () {
        const hold = yield* adapter.keepAwakeTake({ run: RUN, reason: 'step', capMs: 1500 })
        yield* hold.release({ reason: 'run-ended', heldMs: 12, run: undefined })
      })
    )
    const [take, release] = callsIn(dir)
    expect(take).toMatchObject({
      v: 1,
      seq: 1,
      op: 'keepAwake.take',
      runId: 'run-1',
      automation: 'night-import',
      args: { reason: 'step', capMs: 1500 },
      enginePid: 4242,
      answer: { ok: true },
    })
    expect(release).toMatchObject({
      seq: 2,
      op: 'keepAwake.release',
      args: { reason: 'run-ended' },
    })
    expect(release).not.toHaveProperty('runId')
  })

  test('answers a take with the failure answers.json gives, starting with its code', async () => {
    const dir = seamDir()
    writeFileSync(
      join(dir, HOST_ANSWERS_FILE),
      JSON.stringify({
        'keepAwake.take': {
          ok: false,
          code: 'computer_unsupported',
          message: 'computer_unsupported: keeping a windows machine awake is not supported yet',
        },
      })
    )
    const exit = await Effect.runPromiseExit(
      recorderAdapter(dir, 1).keepAwakeTake({ run: RUN, reason: 'step', capMs: 10 })
    )
    expect(exit._tag).toBe('Failure')
    expect(JSON.stringify(exit)).toContain('computer_unsupported: keeping a windows machine')
    expect(callsIn(dir)[0]).toMatchObject({ answer: { ok: false, code: 'computer_unsupported' } })
  })
})
