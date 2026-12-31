/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the worktree-scoped zombie sweep.
 *
 * Every test drives a PURE function with inline fixtures — no filesystem, no
 * subprocess, no `mock.module()`. The enumerator is injected as a plain array
 * of `ProcessCandidate`, which is the whole reason `selectVictims` takes its
 * candidates as an argument instead of shelling out itself.
 *
 * The tests that matter most are the ones that assert something is NOT killed,
 * because that is the entire point. A sweep that kills too much still looks
 * like it worked; the failure only shows up in another worktree, as an
 * unexplained exit 137.
 */

import { describe, expect, test } from 'bun:test'
import {
  type Decision,
  type ProcessCandidate,
  type Scope,
  ancestorsOf,
  formatReport,
  isBunCommand,
  isInsideRoot,
  isReapCandidate,
  parsePsLine,
  selectVictims,
} from './kill-zombie-processes'

// =============================================================================
// Fixtures
// =============================================================================

const HOME = '/Users/dev/Codes'
const ROOT = `${HOME}/sovrium-admin-gates`

const candidate = (
  over: Partial<ProcessCandidate> & { readonly pid: number }
): ProcessCandidate => ({
  ppid: 1,
  command: 'bun run src/cli/index.ts start',
  cwd: ROOT,
  ...over,
})

const scopeOf = (over: Partial<Scope> = {}): Scope => ({
  root: ROOT,
  protectedPids: new Set<number>(),
  all: false,
  ...over,
})

const killedPids = (decisions: readonly Decision[]): readonly number[] =>
  decisions.filter((d) => d.kind === 'kill').map((d) => d.candidate.pid)

const skipReasonFor = (decisions: readonly Decision[], pid: number): string | undefined => {
  const found = decisions.find((d) => d.candidate.pid === pid)
  return found?.kind === 'skip' ? found.reason : undefined
}

// =============================================================================
// isInsideRoot — the substring-widening trap
// =============================================================================

describe('isInsideRoot', () => {
  test('the root itself is inside the root', () => {
    expect(isInsideRoot(ROOT, ROOT)).toBe(true)
  })

  test('a descendant directory is inside the root', () => {
    expect(isInsideRoot(`${ROOT}/specs/admin`, ROOT)).toBe(true)
  })

  /**
   * THE case this file exists for. `/Users/dev/Codes/sovrium-admin-gates`
   * shares a string prefix with `/Users/dev/Codes/sovrium`, so a bare
   * `startsWith` would make every `../sovrium-<slug>` worktree a "child" of the
   * primary checkout — and a sweep from the primary checkout would kill them
   * all. The `+ sep` boundary is what prevents it.
   */
  test('a SIBLING worktree sharing a name prefix is NOT inside the root', () => {
    expect(isInsideRoot(`${HOME}/sovrium-admin-gates`, `${HOME}/sovrium`)).toBe(false)
    expect(isInsideRoot(`${HOME}/sovrium-console-as-config`, `${HOME}/sovrium`)).toBe(false)
    expect(isInsideRoot(`${HOME}/sovrium.backup`, `${HOME}/sovrium`)).toBe(false)
  })

  test('the primary checkout is not inside a worktree', () => {
    expect(isInsideRoot(`${HOME}/sovrium`, ROOT)).toBe(false)
  })

  test('a parent directory is not inside its own child', () => {
    expect(isInsideRoot(HOME, ROOT)).toBe(false)
  })

  test('paths are normalised before comparison', () => {
    expect(isInsideRoot(`${ROOT}/specs/../scripts`, ROOT)).toBe(true)
    expect(isInsideRoot(`${ROOT}/../sovrium`, ROOT)).toBe(false)
  })
})

// =============================================================================
// selectVictims — scoping
// =============================================================================

describe('selectVictims — worktree scoping', () => {
  test('a process in this worktree is killed', () => {
    const decisions = selectVictims([candidate({ pid: 100 })], scopeOf())
    expect(killedPids(decisions)).toEqual([100])
  })

  test("a SIBLING worktree's process is left alive", () => {
    const sibling = candidate({
      pid: 200,
      cwd: `${HOME}/sovrium-console-as-config`,
      command: 'bun test:e2e -- specs/admin/design-system/agents.spec.ts',
    })
    const decisions = selectVictims([sibling], scopeOf())
    expect(killedPids(decisions)).toEqual([])
    expect(skipReasonFor(decisions, 200)).toBe('foreign-worktree')
  })

  test("the PRIMARY checkout's process is left alive when sweeping from a worktree", () => {
    const decisions = selectVictims(
      [candidate({ pid: 300, cwd: `${HOME}/sovrium`, command: 'bun run quality' })],
      scopeOf()
    )
    expect(killedPids(decisions)).toEqual([])
    expect(skipReasonFor(decisions, 300)).toBe('foreign-worktree')
  })

  test('a mixed table kills only the in-scope processes', () => {
    const decisions = selectVictims(
      [
        candidate({ pid: 1, cwd: ROOT }),
        candidate({ pid: 2, cwd: `${HOME}/sovrium` }),
        candidate({ pid: 3, cwd: `${ROOT}/specs` }),
        candidate({ pid: 4, cwd: `${HOME}/sovrium-admin-data-last` }),
      ],
      scopeOf()
    )
    expect(killedPids(decisions)).toEqual([1, 3])
  })
})

// =============================================================================
// selectVictims — fail-SAFE on ambiguity
// =============================================================================

describe('selectVictims — fail-safe', () => {
  /**
   * A killer that acts when it cannot decide destroys work; one that skips
   * leaves a stray process. The asymmetry is why this is the inverse of the
   * "a drift gate must fail when confused" rule used everywhere else.
   */
  test('an unresolvable cwd leaves the process ALIVE', () => {
    const decisions = selectVictims([candidate({ pid: 400, cwd: null })], scopeOf())
    expect(killedPids(decisions)).toEqual([])
    expect(skipReasonFor(decisions, 400)).toBe('unresolved-cwd')
  })

  test('the sweep never kills itself or an ancestor', () => {
    const decisions = selectVictims(
      [candidate({ pid: 500 }), candidate({ pid: 501 }), candidate({ pid: 502 })],
      scopeOf({ protectedPids: new Set([500, 501]) })
    )
    expect(killedPids(decisions)).toEqual([502])
    expect(skipReasonFor(decisions, 500)).toBe('self-or-ancestor')
  })

  test('another invocation of this very script is never killed', () => {
    const decisions = selectVictims(
      [candidate({ pid: 600, command: 'bun run scripts/dev/kill-zombie-processes.ts --dry-run' })],
      scopeOf()
    )
    expect(killedPids(decisions)).toEqual([])
    expect(skipReasonFor(decisions, 600)).toBe('is-this-script')
  })
})

// =============================================================================
// selectVictims — the --all opt-in
// =============================================================================

describe('selectVictims — --all', () => {
  test('--all kills across worktrees and past an unresolved cwd', () => {
    const decisions = selectVictims(
      [
        candidate({ pid: 700, cwd: `${HOME}/sovrium` }),
        candidate({ pid: 701, cwd: null }),
        candidate({ pid: 702, cwd: ROOT }),
      ],
      scopeOf({ all: true, root: '' })
    )
    expect(killedPids(decisions)).toEqual([700, 701, 702])
  })

  /** The self-guard runs BEFORE the --all short-circuit, by construction. */
  test('--all still cannot kill the sweeper', () => {
    const decisions = selectVictims(
      [
        candidate({ pid: 800, cwd: null }),
        candidate({ pid: 801, command: 'bun scripts/dev/kill-zombie-processes.ts --all' }),
      ],
      scopeOf({ all: true, root: '', protectedPids: new Set([800]) })
    )
    expect(killedPids(decisions)).toEqual([])
  })
})

// =============================================================================
// isBunCommand
// =============================================================================

describe('isBunCommand', () => {
  test.each([
    'bun',
    'bun run src/cli/index.ts start',
    'bun test:e2e -- specs/admin/x.spec.ts',
    '/opt/homebrew/bin/bun run scripts/quality/check-drift.ts',
    '/Users/dev/.bun/bin/bun --watch src/index.ts',
  ])('matches %p', (command) => {
    expect(isBunCommand(command)).toBe(true)
  })

  test.each([
    'grep bun',
    'vim bun.lock',
    'node /path/to/playwright',
    '/bin/zsh -c "cd x && bun test"',
    'rg bun scripts/',
  ])('does not match %p', (command) => {
    expect(isBunCommand(command)).toBe(false)
  })
})

// =============================================================================
// isReapCandidate
// =============================================================================

describe('isReapCandidate', () => {
  const BINARY = `${ROOT}/sovrium`

  test('keeps every Bun process in scope', () => {
    expect(isReapCandidate('bun test scripts/dev', [BINARY])).toBe(true)
    expect(isReapCandidate('/opt/homebrew/bin/bun run src/cli/index.ts start', [])).toBe(true)
  })

  test('adds a compiled Sovrium server at this worktree’s binary path', () => {
    expect(isReapCandidate(`${BINARY} start ${ROOT}/app.yaml`, [BINARY])).toBe(true)
    expect(isReapCandidate(BINARY, [BINARY])).toBe(true)
  })

  test('never matches a binary by basename or from another worktree', () => {
    expect(isReapCandidate('/opt/homebrew/bin/sovrium start', [BINARY])).toBe(false)
    expect(isReapCandidate(`${ROOT}-other/sovrium start`, [BINARY])).toBe(false)
    expect(isReapCandidate(`${BINARY} start`, [])).toBe(false)
  })
})

// =============================================================================
// parsePsLine
// =============================================================================

describe('parsePsLine', () => {
  test('parses a padded ps line', () => {
    expect(parsePsLine('  32253  32251 bun test:e2e -- specs/admin/x.spec.ts')).toEqual({
      pid: 32_253,
      ppid: 32_251,
      command: 'bun test:e2e -- specs/admin/x.spec.ts',
    })
  })

  test('returns null for a header or blank line', () => {
    expect(parsePsLine('')).toBeNull()
    expect(parsePsLine('  PID  PPID COMMAND')).toBeNull()
  })

  test('keeps the whole command line, spaces and flags included', () => {
    const parsed = parsePsLine('1 0 /usr/bin/bun run a.ts --flag "x y"')
    expect(parsed?.command).toBe('/usr/bin/bun run a.ts --flag "x y"')
  })
})

// =============================================================================
// ancestorsOf
// =============================================================================

describe('ancestorsOf', () => {
  test('collects the whole parent chain', () => {
    // 40 (bun script) <- 30 (bun run test:cleanup) <- 20 (zsh) <- 1 (init)
    const parents = new Map([
      [40, 30],
      [30, 20],
      [20, 1],
    ])
    expect([...ancestorsOf(40, parents)].sort((a, b) => a - b)).toEqual([1, 20, 30, 40])
  })

  test('terminates on a cycle rather than hanging', () => {
    const parents = new Map([
      [10, 11],
      [11, 10],
    ])
    expect([...ancestorsOf(10, parents)].sort((a, b) => a - b)).toEqual([10, 11])
  })

  test('a process with no known parent yields only itself', () => {
    expect([...ancestorsOf(99, new Map())]).toEqual([99])
  })
})

// =============================================================================
// formatReport
// =============================================================================

describe('formatReport', () => {
  const decisions = selectVictims(
    [
      candidate({ pid: 1, cwd: ROOT, command: 'bun run src/cli/index.ts start' }),
      candidate({ pid: 2, cwd: `${HOME}/sovrium`, command: 'bun run quality' }),
      candidate({ pid: 3, cwd: null }),
    ],
    scopeOf()
  )

  test('a dry run says nothing will be killed and names the scope', () => {
    const report = formatReport(decisions, scopeOf(), true)
    expect(report).toContain('dry run')
    expect(report).toContain(`Scope: ${ROOT}`)
    expect(report).toContain('Would kill:')
  })

  test('the report distinguishes in-scope from left-alone', () => {
    const report = formatReport(decisions, scopeOf(), true)
    expect(report).toContain('1 in scope, 2 left alone')
    expect(report).toContain('another worktree')
    expect(report).toContain('cwd unresolvable')
  })

  test('a kill run does not claim to be a dry run', () => {
    const report = formatReport(decisions, scopeOf(), false)
    expect(report).toContain('Killing:')
    expect(report).not.toContain('Would kill:')
  })

  test('an empty in-scope set says so rather than printing an empty list', () => {
    const none = selectVictims([candidate({ pid: 9, cwd: `${HOME}/sovrium` })], scopeOf())
    expect(formatReport(none, scopeOf(), true)).toContain(
      'No in-scope Bun processes or Sovrium servers to reap.'
    )
  })

  test('--all announces the machine-wide scope loudly', () => {
    const scope = scopeOf({ all: true, root: '' })
    expect(formatReport(selectVictims([candidate({ pid: 1 })], scope), scope, true)).toContain(
      'Scope: ALL processes (machine-wide, --all)'
    )
  })
})
