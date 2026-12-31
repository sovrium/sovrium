/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One spawned engine process a spec addresses by its own URL and its own PID.
 *
 * Shared by the two fixtures that put several processes on one PostgreSQL
 * database: `startProcessGroup` (`./process-group.ts`, N processes booted
 * together on a database of their own) and `startPeerServer`
 * (`./peer-server.ts`, one more process beside the server
 * `startServerWithSchema` already runs). Both spawn through `startCliServer`,
 * so a process here runs from source or from the compiled binary by the same
 * rule as every spawned server (`./spawn-sovrium`), binds port 0, and gets its
 * own lock directory and its own data directory seeded with the suite's
 * encryption key.
 *
 * This module imports neither `@/specs/fixtures` nor Playwright's `test`, so
 * the suite's fixture file can import it without a cycle.
 */

import { rm } from 'node:fs/promises'
import { createServerDataDir, startCliServer, stopServer, stopServerGracefully } from './server'
import type { AiTestHelper } from './ai'
import type { AdminBootstrapOptions } from './server'
import type { ServerRuntime } from './spawn-sovrium'
import type { StorageTestHelper } from './storage'
import type { TestInfo } from '@playwright/test'
import type { ChildProcess } from 'node:child_process'

/** One process, addressed by its own URL and its own PID. */
export interface EngineProcess {
  /** `A`, `B`, `C`… in boot order for a group; `peer-1`, `peer-2`… for a peer. */
  readonly name: string
  readonly url: string
  readonly port: number
  readonly pid: number
  /** Everything the process printed so far, stdout and stderr interleaved. */
  readonly output: () => string
  /** False once the process has exited, for whatever reason. */
  readonly running: () => boolean
  /**
   * The graceful stop, by PID: SIGTERM, then the real exit, so what the stop
   * closes is closed when this returns. Throws if the process had to be killed
   * or did not exit 0 (`stopServerGracefully`). Idempotent.
   */
  readonly stop: () => Promise<void>
  /**
   * SIGKILL by PID and wait for the exit: no shutdown hook runs, no lease is
   * released, no in-flight write is finished. The "crash between claim and
   * start" of a durable-run spec.
   */
  readonly crash: () => Promise<void>
}

/** What {@link spawnEngineProcess} needs to boot one process. */
export interface EngineProcessBoot {
  /** The config the process boots, already under the harness auth policy. */
  readonly app: object
  readonly databaseUrl: string
  readonly name: string
  /** The prefix of the attachments left on the report (`<prefix>-<name>.pid`, `.log`). */
  readonly attachmentPrefix: string
  readonly adminBootstrap?: AdminBootstrapOptions
  readonly env?: Readonly<Record<string, string>>
  readonly useStorage?: boolean
  readonly useAi?: boolean
  /** The test's own helpers, when the caller holds them; fresh ones otherwise. */
  readonly storage?: StorageTestHelper
  readonly ai?: AiTestHelper
  readonly serverStartMaxAttempts?: number
  readonly runtime: ServerRuntime
  readonly testInfo: TestInfo
  /**
   * Teardowns, run last-first by the owning fixture. Each one is pushed as soon
   * as the thing it undoes exists, so a boot failing half-way leaves nothing.
   */
  readonly cleanups: (() => Promise<void>)[]
}

const exited = (child: ChildProcess): boolean =>
  child.exitCode !== null || child.signalCode !== null

/** SIGKILL one PID and resolve when its `exit` has been observed. */
const crashByPid = async (child: ChildProcess): Promise<void> => {
  if (exited(child) || child.pid === undefined) return
  const gone = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  try {
    process.kill(child.pid, 'SIGKILL')
  } catch {
    // Already gone between the check and the signal.
    return
  }
  await gone
}

/**
 * Spawn one process on `databaseUrl` and wait until it answers `/api/health`.
 *
 * Registers, in `cleanups`: the removal of its data directory, its stop (by
 * PID), and the attachment of its output when the test did not end as expected.
 */
export async function spawnEngineProcess(boot: EngineProcessBoot): Promise<EngineProcess> {
  const { testInfo, cleanups, name, attachmentPrefix } = boot
  const dataDir = await createServerDataDir()
  cleanups.push(() => rm(dataDir, { recursive: true, force: true }))
  const started = await startCliServer(boot.app, boot.databaseUrl, boot.adminBootstrap, undefined, {
    env: { ...boot.env },
    dataDir,
    useStorage: boot.useStorage,
    useAi: boot.useAi,
    ...(boot.storage ? { storage: boot.storage } : {}),
    ...(boot.ai ? { ai: boot.ai } : {}),
    serverStartMaxAttempts: boot.serverStartMaxAttempts,
    runtime: boot.runtime,
  })
  const child = started.process
  // Registered right away so a later boot failing still stops this one.
  cleanups.push(() => stopServer(child))
  const engine: EngineProcess = {
    name,
    url: started.url,
    port: started.port,
    pid: child.pid ?? -1,
    output: () => started.logBuffer.text(),
    running: () => !exited(child),
    stop: () => stopServerGracefully(child),
    crash: () => crashByPid(child),
  }
  await testInfo.attach(`${attachmentPrefix}-${name}.pid`, { body: String(child.pid) })
  cleanups.push(async () => {
    if (testInfo.status !== testInfo.expectedStatus) {
      await testInfo.attach(`${attachmentPrefix}-${name}.log`, {
        body: started.logBuffer.format(),
        contentType: 'text/plain',
      })
    }
  })
  return engine
}
