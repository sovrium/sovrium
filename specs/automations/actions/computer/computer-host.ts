/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  HOST_ANSWERS_FILE,
  HOST_RECORDER_VAR,
  checkHostAnswer,
  type HostAnswers,
  type HostCall,
  type RecordedHostOp,
} from '@/specs/fixtures/computer-desktop-core'
import { serverHostRecorder } from './computer-runs'

/**
 * The recorder seam (ADR-115 D8) on a server started WITHOUT the desktop app,
 * for the engine-run operations (`print`, `status`): what the engine
 * would have asked of the operating system is recorded, and what the system
 * answers is the spec's to choose.
 *
 * `startDesktopEngine` owns the same seam for an engine inside the desktop app
 * (`hostCalls`, `setHostAnswers`); this one is for the criteria about an engine
 * with no desktop app around it, where print and status still work.
 */
export interface ServerHost {
  /** The environment that turns the seam on: lay it over the server's. */
  readonly env: Readonly<Record<string, string>>
  /** Every call the engine recorded, in order. */
  readonly calls: () => Promise<readonly HostCall[]>
  /** The calls of one operation, in order. */
  readonly callsOf: (op: RecordedHostOp) => Promise<readonly HostCall[]>
  /** What the system answers from the next call on (written atomically, as the seam reads it). */
  readonly answer: (answers: HostAnswers) => Promise<void>
  readonly cleanup: () => Promise<void>
}

const made: ServerHost[] = []

/** A recorder seam for a server, answering `answers` until told otherwise. Removed by {@link removeServerHosts}. */
export const serverHost = async (answers: HostAnswers = {}): Promise<ServerHost> => {
  const recorder = await serverHostRecorder()
  const dir = recorder.env[HOST_RECORDER_VAR] ?? ''
  const answer = async (next: HostAnswers): Promise<void> => {
    for (const [op, value] of Object.entries(next)) {
      if (value !== undefined) checkHostAnswer(op, value)
    }
    const temporary = join(dir, `${HOST_ANSWERS_FILE}.${String(process.pid)}.tmp`)
    await writeFile(temporary, JSON.stringify(next))
    await rename(temporary, join(dir, HOST_ANSWERS_FILE))
  }
  await answer(answers)
  const host: ServerHost = {
    env: recorder.env,
    calls: recorder.calls,
    callsOf: async (op) => (await recorder.calls()).filter((call) => call.op === op),
    answer,
    cleanup: recorder.cleanup,
  }
  made.push(host)
  return host
}

/** Remove every seam directory {@link serverHost} made so far: each spec file calls it after each test. */
export const removeServerHosts = async (): Promise<void> => {
  await Promise.all(made.splice(0).map((host) => host.cleanup()))
}
