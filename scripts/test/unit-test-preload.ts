/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Bun unit-test preload (`bunfig.toml [test].preload`).
 *
 * The root secret (`src/infrastructure/crypto/root-secret.ts`) resolves in three
 * steps: `SOVRIUM_ENCRYPTION_KEY`, else `<dataDir>/encryption-key`, else GENERATE
 * one and persist it. That last step is why this preload exists: `bun test` runs
 * with the repository as its working directory, so without it the first unit test
 * to reach the crypto module would write a real secret into `./.sovrium/` inside
 * the checkout, on every run, on every developer's machine.
 *
 * Two belts, because either alone leaves a gap:
 *   - a fixed `SOVRIUM_ENCRYPTION_KEY` means nothing is ever generated, and unit
 *     assertions over ciphertext stay deterministic across runs;
 *   - a throwaway `SOVRIUM_DATA_DIR` means that even a test that deliberately
 *     clears the key (the security-posture suite does) cannot write into the
 *     working tree.
 *
 * Neither is set when the caller already supplied one, so a test that wants to
 * drive either variable itself keeps full control.
 *
 * Scope: only `bun test` loads this preload. Playwright E2E uses its own runner
 * and its fixtures inject their own key.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll } from 'bun:test'

/**
 * Fixed, obviously-non-production value. It never leaves the test process and
 * protects nothing — the point is determinism, not secrecy.
 */
const UNIT_TEST_ROOT_SECRET = 'sovrium-unit-test-root-secret-not-for-any-deployment'

if (!process.env.SOVRIUM_ENCRYPTION_KEY) {
  process.env.SOVRIUM_ENCRYPTION_KEY = UNIT_TEST_ROOT_SECRET
}

if (!process.env.SOVRIUM_DATA_DIR) {
  const dataDir = mkdtempSync(join(tmpdir(), 'sovrium-unit-data-'))
  process.env.SOVRIUM_DATA_DIR = dataDir
  // Removed by whoever CREATED it, and only by that one: a context that inherits
  // the variable skips this branch and never deletes a directory a sibling still
  // uses. `afterAll` registered in a preload is a global hook, run once after
  // the last test; `process.on('exit')` and `beforeExit` never fire under
  // `bun test`. A run killed by a signal skips it; the runners' temp sweep
  // (`sovrium-unit-data-*`) covers that case.
  afterAll(() => {
    rmSync(dataDir, { recursive: true, force: true })
  })
}
