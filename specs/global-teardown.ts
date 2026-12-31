/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execSync } from 'node:child_process'
import { killBunServersInThisWorktree } from '../scripts/lib/worktree-scoped-kill'

/**
 * Playwright Global Teardown
 *
 * Cleanup shared resources after all tests complete:
 * - Kills any remaining server processes (zombie cleanup, **scoped to this
 *   worktree's cwd** so parallel worktrees don't kill each other's servers)
 * - Database cleanup is handled by the teardown function returned from
 *   global-setup.ts
 *
 * This runs once per test run, after all workers complete.
 * Ensures no orphaned processes remain even if tests crash.
 *
 * Note: Uses direct process killing instead of activeServerProcesses Set
 * because the Set is worker-local and not shared with the main process.
 *
 * **Cross-worktree safety**: a machine-wide `pkill` would kill neighbour worktrees'
 * running test servers mid-flight, so this uses `ps + lsof` to enumerate candidate PIDs
 * — `bun … src/cli/index.ts` and the compiled binary `SOVRIUM_E2E_BINARY` may name
 * (`isSovriumProcessCommand`) — and filters by `cwd` so only servers spawned from THIS
 * worktree's checkout are killed. The sweep itself lives in
 * `scripts/lib/worktree-scoped-kill.ts`, shared with the server fixture's own emergency
 * cleanup: two copies of "which processes are ours" would drift, and the direction they
 * drift in is a peer's work. Set `SOVRIUM_DISABLE_TEARDOWN_PKILL=1` to skip the safety
 * net entirely (useful if `lsof` is unavailable or scoping misbehaves).
 */
export default async function globalTeardown() {
  if (process.env.SOVRIUM_DISABLE_TEARDOWN_PKILL === '1') {
    return
  }

  try {
    if (process.platform === 'darwin' || process.platform === 'linux') {
      // AWAITED. The sweep enumerates with `ps` and resolves each cwd with `lsof` —
      // child processes, so nothing is signalled until they answer. Fired and
      // forgotten, this function would return at once, Playwright's main process would
      // exit, and the sweep would die with it having killed nothing: every server a
      // spec leaked would survive the run, reparented to init.
      await killBunServersInThisWorktree()
    } else {
      // Windows fallback: machine-wide bun.exe kill. Parallel-worktree work
      // is not expected on Windows runners; tighten if that changes.
      try {
        execSync('taskkill /F /IM bun.exe /T', { stdio: 'ignore' })
      } catch {
        // No matching processes
      }
    }
  } catch (error) {
    console.error(`⚠️ Cleanup error: ${error}`)
  }
}
