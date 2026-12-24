/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { appendFileSync, existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DateTime, Effect } from 'effect'
import { ComputerFailure } from '@/application/ports/services/computer-host'
import { parseJsonRecord } from '@/domain/kernel/format/json-text'
import {
  computerFailureMessage,
  isComputerFailureCode,
} from '@/domain/models/app/automations/actions/computer/computer-failure-service'
import {
  isAbsoluteTestHostDir,
  SOVRIUM_TEST_COMPUTER_HOST_VAR,
} from '@/domain/models/process-env/computer'
import { isLoopbackHost, resolveBindHostname } from '@/infrastructure/process/security-posture'
import type { ComputerOsAdapter } from './computer-host-adapter'
import type { ComputerRun } from '@/application/ports/services/computer-host'

/**
 * The loopback-only E2E recorder seam ([internal ref] D8): with
 * `SOVRIUM_TEST_COMPUTER_HOST` naming an existing directory, the engine-run
 * host operations (keeping awake, printing, reading the status) are recorded
 * there instead of performed, so no spec sleeps a real machine or prints paper.
 *
 * It replaces ONLY the OS adapter: the switch, the routing, the run's hold
 * and the codes stay real. Each call appends one line, in one write, to
 * `calls.jsonl`; each call first reads `answers.json` for what to answer
 * (success, or a failure with a code of the family). The seam is honoured
 * only while the engine binds a loopback address, exactly as
 * `SOVRIUM_TEST_RESOLVE_HOST` is (`egress/host-resolution.ts`).
 */

/** The file each recorded call is appended to. */
export const HOST_CALLS_FILE = 'calls.jsonl'

/** The file the answers are read from, at each call. */
export const HOST_ANSWERS_FILE = 'answers.json'

type RecordedOp = 'keepAwake.take' | 'keepAwake.release' | 'print' | 'status'

type Answer =
  | { readonly ok: true; readonly result?: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly code: ComputerFailure['code']; readonly message: string }

/**
 * What the recorder answers an operation `answers.json` says nothing of
 * ([internal ref] D8): success, and for `status` a machine on mains power with no
 * battery level, online.
 */
const defaultAnswer = (op: RecordedOp): Answer =>
  op === 'status'
    ? {
        ok: true,
        result: { power: { source: 'mains', batteryPercent: null }, network: { online: true } },
      }
    : { ok: true }

/** What `answers.json` says for `op`; a missing or unreadable file or entry answers the default. */
const readAnswer = (dir: string, op: RecordedOp): Answer => {
  const path = join(dir, HOST_ANSWERS_FILE)
  if (!existsSync(path)) return defaultAnswer(op)
  const answers = parseJsonRecord(readFileSync(path, 'utf8'))
  const entry = answers?.[op]
  if (typeof entry !== 'object' || entry === null) return defaultAnswer(op)
  const { ok, code, message, result } = entry as Readonly<Record<string, unknown>>
  if (ok === false && isComputerFailureCode(code) && typeof message === 'string') {
    return { ok: false, code, message: computerFailureMessage(code, message) }
  }
  return typeof result === 'object' && result !== null
    ? { ok: true, result: result as Readonly<Record<string, unknown>> }
    : defaultAnswer(op)
}

/** How many calls the file already holds: the next one's `seq` is one more. */
const recordedCount = (path: string): number =>
  existsSync(path)
    ? readFileSync(path, 'utf8')
        .split('\n')
        .filter((line) => line !== '').length
    : 0

/** The recorder over `dir`, recording on behalf of `enginePid`. */
export const recorderAdapter = (dir: string, enginePid: number): ComputerOsAdapter => {
  const callsPath = join(dir, HOST_CALLS_FILE)

  const record = (
    op: RecordedOp,
    run: ComputerRun | undefined,
    args: Readonly<Record<string, unknown>>
  ): Effect.Effect<Readonly<Record<string, unknown>> | undefined, ComputerFailure> =>
    Effect.gen(function* () {
      const at = DateTime.formatIso(yield* DateTime.now)
      const answer = readAnswer(dir, op)
      const line = JSON.stringify({
        v: 1,
        seq: recordedCount(callsPath) + 1,
        at,
        op,
        ...(run === undefined ? {} : { runId: run.runId, automation: run.automation }),
        args,
        enginePid,
        answer,
      })
      appendFileSync(callsPath, `${line}\n`)
      if (!answer.ok) {
        return yield* new ComputerFailure({ code: answer.code, message: answer.message })
      }
      return answer.result
    })

  return {
    keepAwakeTake: ({ run, reason, capMs }) =>
      Effect.as(record('keepAwake.take', run, { reason, capMs }), {
        release: ({ reason: why, heldMs, run: releasedFor }) =>
          Effect.asVoid(record('keepAwake.release', releasedFor, { reason: why, heldMs })),
      }),
    // The bytes are never recorded: where the document came from, its type, size and digest.
    print: ({ run, source, copies, contentType, size, sha256 }) =>
      Effect.asVoid(record('print', run, { source, copies, contentType, size, sha256 })),
    status: ({ run }) => record('status', run, {}),
  }
}

/**
 * The recorder directory this engine honours, or `undefined` with the reason
 * it is ignored (worded for one boot warning), when the variable is set.
 */
export const honouredRecorderDir = (
  dir: string | undefined
): { readonly dir?: string; readonly ignored?: string } => {
  if (dir === undefined) return {}
  if (!isLoopbackHost(resolveBindHostname())) {
    return {
      ignored: `${SOVRIUM_TEST_COMPUTER_HOST_VAR} is ignored: the engine does not bind a loopback address.`,
    }
  }
  const isDirectory = isAbsoluteTestHostDir(dir) && existsSync(dir) && statSync(dir).isDirectory()
  return isDirectory
    ? { dir }
    : {
        ignored: `${SOVRIUM_TEST_COMPUTER_HOST_VAR} is ignored: it does not name an existing directory by an absolute path.`,
      }
}
