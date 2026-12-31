/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isSovriumProcessCommand, sovriumBinaryPaths, victimPidsOf } from './worktree-scoped-kill'
import type { ProcessCandidate } from '../dev/kill-zombie-processes'

const ROOT = '/Users/dev/Codes/sovrium'

/** One enumerated CLI server, in the shape the shared decision reads. */
const candidate = (pid: number, cwd: string | null): ProcessCandidate => ({
  pid,
  ppid: 0,
  command: 'bun src/cli/index.ts',
  cwd,
})

describe('victimPidsOf', () => {
  test('keeps this worktree’s servers and leaves a neighbour’s alone', () => {
    // One worker's teardown must never SIGKILL a sibling worktree's live server:
    // that surfaces as exit 137 with no diagnostic and reads as a flaky test. The sibling here is named by
    // EXTENDING the root's own path, which is how the worktree convention
    // names every one of them.
    expect(
      victimPidsOf(
        [
          candidate(101, ROOT),
          candidate(202, `${ROOT}-console-as-config`),
          candidate(303, `${ROOT}/apps/website`),
        ],
        ROOT
      )
    ).toEqual([101, 303])
  })

  test('SKIPS a pid whose cwd could not be resolved', () => {
    // Fails safe, and this is the adaptation worth pinning: `lsof` may be
    // absent and a process may exit mid-probe, so an unknown cwd must reach the
    // decision as `null` — the value it reads as "leave alive" — rather than as
    // an empty string, which would resolve to the filesystem root.
    expect(victimPidsOf([candidate(101, null), candidate(202, ROOT)], ROOT)).toEqual([202])
  })

  test('never signals the sweeping process itself', () => {
    // The self guard runs before the worktree filter, so a sweeper whose own
    // cwd is inside the root cannot shoot itself mid-sweep.
    expect(victimPidsOf([candidate(process.pid, ROOT)], ROOT)).toEqual([])
  })

  test('kills nothing when nothing is inside the root', () => {
    expect(victimPidsOf([candidate(101, '/tmp')], ROOT)).toEqual([])
    expect(victimPidsOf([], ROOT)).toEqual([])
  })
})

describe('isSovriumProcessCommand', () => {
  const BINARY = `${ROOT}/sovrium`

  test('matches the source shape, bare or path-qualified bun, relative or absolute entry', () => {
    expect(isSovriumProcessCommand('bun run src/cli/index.ts', [BINARY])).toBe(true)
    expect(
      isSovriumProcessCommand(`/opt/homebrew/bin/bun run ${ROOT}/src/cli/index.ts start a.yaml`, [])
    ).toBe(true)
  })

  test('matches the compiled binary by its exact path, with or without a verb', () => {
    // The shape `ps -o args=` prints for a server the harness spawned from
    // SOVRIUM_E2E_BINARY (`<root>/sovrium start`).
    expect(isSovriumProcessCommand(`${BINARY} start`, [BINARY])).toBe(true)
    expect(isSovriumProcessCommand(BINARY, [BINARY])).toBe(true)
  })

  test('leaves everything else alone', () => {
    // A neighbour worktree's binary: same basename, different path.
    expect(isSovriumProcessCommand(`${ROOT}-other/sovrium start`, [BINARY])).toBe(false)
    // An installed `sovrium` on PATH is not the harness's to kill.
    expect(isSovriumProcessCommand('/opt/homebrew/bin/sovrium start', [BINARY])).toBe(false)
    // A binary path that merely PREFIXES another file.
    expect(isSovriumProcessCommand(`${BINARY}-desktop serve`, [BINARY])).toBe(false)
    // Something merely mentioning the entry point is not running it.
    expect(isSovriumProcessCommand('vim src/cli/index.ts', [BINARY])).toBe(false)
    expect(isSovriumProcessCommand('grep bun src/cli/index.ts.bak', [BINARY])).toBe(false)
    expect(isSovriumProcessCommand('bun test src/cli/index.test.ts', [BINARY])).toBe(false)
  })
})

describe('sovriumBinaryPaths', () => {
  test('always names the build output, and adds SOVRIUM_E2E_BINARY resolved against the root', () => {
    expect(sovriumBinaryPaths(ROOT, {})).toEqual([`${ROOT}/sovrium`])
    expect(sovriumBinaryPaths(ROOT, { SOVRIUM_E2E_BINARY: './sovrium' })).toEqual([
      `${ROOT}/sovrium`,
    ])
    expect(sovriumBinaryPaths(ROOT, { SOVRIUM_E2E_BINARY: '/opt/sov/bin/sovrium' })).toEqual([
      `${ROOT}/sovrium`,
      '/opt/sov/bin/sovrium',
    ])
  })
})
