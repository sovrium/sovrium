/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes } from 'node:crypto'
import { expect } from '@/specs/fixtures'
import { emitBuilderFrame } from '@/specs/helpers/builder-panel'
import type { DesktopIpcCall } from '@/specs/fixtures/desktop-shell'
import type { Builder, Frame } from '@/specs/helpers/builder-process'
import type { Page } from '@playwright/test'

/**
 * THE PANEL WITH A REAL BUILDER BEHIND IT.
 *
 * The desktop shell harness replaces the native side, so a spec of the panel
 * writes the builder's frames by hand, and a spec of the builder never sees the
 * panel. This stands where the native side does: what the panel asks goes to a
 * builder that runs, and what the builder says comes back to the panel, so the
 * sentences a person reads are the builder's own.
 */

/** The frame each command of the panel becomes, as the native side writes it. */
const FRAME_OF: Readonly<Record<string, string>> = {
  builder_read: 'read',
  builder_restore: 'restore',
  builder_consent: 'consent',
  builder_decline: 'decline',
}

export interface ConnectedPanel {
  /**
   * Do `press` in the panel, hand what it sends to the builder once `asks` was sent, and show
   * the panel what the builder says, up to the frame `until`.
   */
  readonly press: (
    press: () => Promise<void>,
    asks: (call: DesktopIpcCall) => boolean,
    until: (frame: Frame) => boolean
  ) => Promise<Frame>
}

/** Connect the open panel to `builder`: from here on, each hears what the other says. */
export function connectPanel(
  page: Page,
  ipcCalls: () => Promise<readonly DesktopIpcCall[]>,
  builder: Pick<Builder, 'frames' | 'send' | 'waitFor'>
): ConnectedPanel {
  const told = { calls: 0, frames: builder.frames().length }
  return {
    press: async (press, asks, until) => {
      await press()
      const unheard = async () => (await ipcCalls()).slice(told.calls)
      await expect.poll(async () => (await unheard()).some(asks)).toBe(true)
      const calls = await unheard()
      told.calls += calls.length
      const from = builder.frames().length
      for (const { cmd, payload } of calls.filter((call) => call.cmd in FRAME_OF)) {
        builder.send({
          type: FRAME_OF[cmd],
          ...(payload as Record<string, unknown>),
          ...(cmd === 'builder_consent' && { token: randomBytes(32).toString('hex') }),
        })
      }
      const last = await builder.waitFor('an answer to what the panel asked', until, { from })
      const upTo = builder.frames().indexOf(last) + 1
      for (const { k: _key, ...frame } of builder.frames().slice(told.frames, upTo)) {
        await emitBuilderFrame(page, frame)
      }
      told.frames = upTo
      return last
    },
  }
}
