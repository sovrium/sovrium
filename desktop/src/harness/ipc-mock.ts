/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The UI test harness's stand-in for the Rust side (gap G13 of the reuse map).
 *
 * Loaded first by the harness build only (`vite build --mode harness`), on both
 * `index.html` and `harness.html`. It replaces Tauri's IPC with
 * `@tauri-apps/api/mocks`: every `invoke` is answered from the fixture the test
 * wrote into `window.__SOVRIUM_IPC__` before the page loaded, every call is
 * recorded in `window.__SOVRIUM_IPC_CALLS__` for the test to read, and events
 * are mocked too, so `listen` and `emit` work without a backend.
 *
 * A command the fixture does not answer REJECTS, naming itself. A harness that
 * answered `null` to everything would let a view render "nothing" and pass.
 *
 * The protocol is `[internal ref]`'s, and changes with it.
 */

import { mockIPC } from '@tauri-apps/api/mocks'

/**
 * What a test gives the page: answers by command name, failures by command
 * name, and the commands left unanswered (`pending`: recorded, never settled,
 * as a long run the native side is still doing).
 */
export interface HarnessIpcFixture {
  readonly responses?: Readonly<Record<string, unknown>>
  readonly failures?: Readonly<Record<string, string>>
  readonly pending?: readonly string[]
}

/** One `invoke` the page made. */
export interface HarnessIpcCall {
  readonly cmd: string
  readonly payload: unknown
}

declare global {
  interface Window {
    __SOVRIUM_IPC__?: HarnessIpcFixture
    __SOVRIUM_IPC_CALLS__?: HarnessIpcCall[]
  }
}

const fixture: HarnessIpcFixture = window.__SOVRIUM_IPC__ ?? {}
const calls: HarnessIpcCall[] = []
window.__SOVRIUM_IPC_CALLS__ = calls

mockIPC(
  (cmd, payload) => {
    calls.push({ cmd, payload })
    if (fixture.pending?.includes(cmd) === true) return new Promise<never>(() => undefined)
    const failure = fixture.failures?.[cmd]
    if (failure !== undefined) throw new Error(failure)
    if (fixture.responses !== undefined && cmd in fixture.responses) {
      return fixture.responses[cmd]
    }
    throw new Error(`The harness has no answer for IPC command "${cmd}".`)
  },
  { shouldMockEvents: true }
)
