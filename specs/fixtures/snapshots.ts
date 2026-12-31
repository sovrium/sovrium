/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The snapshot gate: visual (`toHaveScreenshot`) and ARIA (`toMatchAriaSnapshot`)
 * baselines run only when `SOVRIUM_SNAPSHOTS=1`.
 *
 * Why a gate, and why `test.skip` rather than `test.fixme`: the baseline-bearing
 * tests are BUILT — they are not unimplemented contracts. What can be missing is
 * the committed baseline, which only the Linux runner produces
 * (`.github/workflows/update-snapshots.yml`, dispatched by the release-manager).
 * Without the gate, every developer run on macOS — and every run before the first
 * dispatch — would fail on "a snapshot doesn't exist". With it:
 *
 *   - default run (no env): the baseline tests are SKIPPED with a reason, so a
 *     surface's spec file is green with no `__snapshots__` directory present;
 *   - `SOVRIUM_SNAPSHOTS=1`: the assertions run. With `updateSnapshots: 'none'`
 *     (the config default unless `UPDATE_SNAPSHOTS=true`) a missing baseline is a
 *     FAILURE that writes nothing under `specs/`;
 *   - `SOVRIUM_SNAPSHOTS=1 UPDATE_SNAPSHOTS=true`: the regenerator mints them —
 *     on the Linux runner only, never locally on macOS.
 *
 * Contract: `.claude/rules/e2e-snapshots.md`.
 */

import { test } from '@playwright/test'
import type { Page } from '@playwright/test'

/** The environment variable that turns the baseline assertions on. */
export const SNAPSHOT_GATE_ENV = 'SOVRIUM_SNAPSHOTS'

/** True when this run asserts against committed baselines. */
export const snapshotsEnabled = (): boolean => process.env[SNAPSHOT_GATE_ENV] === '1'

/**
 * Skip every test of the enclosing `test.describe` unless the gate is on. Call
 * it once, at the top of the describe body.
 */
export function requireSnapshotGate(): void {
  test.skip(
    !snapshotsEnabled(),
    `${SNAPSHOT_GATE_ENV}=1 is not set: baseline assertions run on the Linux runner only (update-snapshots.yml)`
  )
}

/**
 * Settle a page before it is captured: every island on it mounted (each sets
 * `data-island-ready` once its SSR skeleton is replaced), web fonts loaded (a
 * fallback face would mint a baseline in the wrong typeface) and no element
 * holding focus, so a focus ring never lands in a picture by accident.
 */
export async function settleForSnapshot(page: Page): Promise<void> {
  // An island mounts only once seen or used, so each unmounted host is used
  // (never scrolled to: the picture must not move) until all are ready. One
  // that never mounts still times out here.
  await page.waitForFunction(
    () => {
      const pending = Array.from(document.querySelectorAll<HTMLElement>('[data-island]')).filter(
        (island) => !island.hasAttribute('data-island-ready')
      )
      pending.forEach((island) => {
        if (island.dataset.islandMounted === 'true') return
        island.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
        island.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
      })
      return pending.length === 0
    },
    undefined,
    { polling: 250 }
  )
  await page.evaluate(async () => {
    await document.fonts.ready
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  })
}
