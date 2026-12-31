/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  addedLines,
  claimNext,
  heldIds,
  isCitingFile,
  isSpecIdFile,
  mergeTallies,
  nextSpecId,
  parseArgs,
  parseReservations,
  reconcileReservations,
  renderAllocation,
  RESERVATION_TTL_MS,
  RESERVATIONS_FILE,
  reservationToken,
  reserveIds,
  resolveCommonDir,
  tallyAdrs,
  tallyDecisionCitations,
  tallyDecisions,
  tallySpecIds,
  worktreePaths,
  type IdTally,
  type Reservation,
} from './next-ids'

const DIFF = [
  'diff --git a/docs/user-stories/decisions.md b/docs/user-stories/decisions.md',
  '--- a/docs/user-stories/decisions.md',
  '+++ b/docs/user-stories/decisions.md',
  '@@ -13,0 +14,3 @@',
  '+## DEC-1190: a new ruling (cites DEC-1500)',
  '+',
  '+Body citing DEC-2000.',
  'diff --git a/specs/tables/x.spec.ts b/specs/tables/x.spec.ts',
  '--- a/specs/tables/x.spec.ts',
  '+++ b/specs/tables/x.spec.ts',
  '@@ -1,0 +2 @@',
  "+  'APP-TABLES-X-007: new test',",
  "-  'APP-TABLES-X-099: removed test',",
].join('\n')

describe('tallies', () => {
  test('only a heading that OPENS with a DEC id allocates it', () => {
    expect(tallyDecisions(['## DEC-12: a', 'cites DEC-99', '### DEC-40 b', '## DEC-7'])).toBe(40)
  })

  test('spec ids keep the highest number per family and skip story ids', () => {
    const families = tallySpecIds(["test('APP-X-002: a')", 'APP-X-010 and APP-Y-001', 'US-X-900'])
    expect([...families]).toEqual([
      ['APP-X', 10],
      ['APP-Y', 1],
    ])
  })

  test('a diff contributes only its added lines, per tree', () => {
    const { decisions, specs } = addedLines(DIFF)
    expect(tallyDecisions(decisions)).toBe(1190)
    expect([...tallySpecIds(specs)]).toEqual([['APP-TABLES-X', 7]])
  })

  test('ids named only in docs/ or a unit test allocate; the ledger’s own citations do not', () => {
    const diff = [
      '+++ b/docs/user-stories/decisions.md',
      '+Body citing DEC-2000.',
      '+++ b/docs/user-stories/as-developer/cli/assist.md',
      '+> **Decisions**: DEC-1976 · CLI-ASSIST-071 to be written',
      '+++ b/scripts/harness/model-evals/eval-builder.test.ts',
      '+  // DEC-1979 point 2: APP-EVAL-HARNESS-004',
      '+++ b/vendor/effect/packages/x.test.ts',
      '+ DEC-5000 APP-VENDOR-X-900',
      '+++ b/scripts/dev/next-ids.test.ts',
      '+ DEC-4000 APP-FIXTURE-X-800',
    ].join('\n')
    const { decisions, specs, cited } = addedLines(diff)
    expect(tallyDecisions(decisions)).toBe(0)
    expect(tallyDecisionCitations(cited)).toBe(1979)
    expect([...tallySpecIds(specs)]).toEqual([
      ['CLI-ASSIST', 71],
      ['APP-EVAL-HARNESS', 4],
    ])
    expect(heldIds([], [], [], cited)).toEqual(new Set(['DEC-1976', 'DEC-1979']))
  })

  test('which files cite and which hold spec ids', () => {
    expect(isCitingFile('docs/architecture/decisions/092-x.md')).toBe(true)
    expect(isCitingFile('docs/user-stories/decisions.md')).toBe(false)
    expect(isCitingFile('src/domain/x.test.tsx')).toBe(true)
    expect(isCitingFile('src/domain/x.ts')).toBe(false)
    expect(isCitingFile('vendor/hono/a.test.ts')).toBe(false)
    expect(isCitingFile('scripts/dev/next-ids.test.ts')).toBe(false)
    expect(isSpecIdFile('docs/user-stories/decisions.md')).toBe(true)
    expect(isSpecIdFile('specs/tables/a.spec.ts')).toBe(true)
    expect(isSpecIdFile('README.md')).toBe(false)
  })

  test('mergeTallies keeps each maximum', () => {
    const a: IdTally = { maxDec: 5, families: new Map([['APP-X', 3]]) }
    const b: IdTally = {
      maxDec: 9,
      families: new Map([
        ['APP-X', 2],
        ['APP-Y', 4],
      ]),
    }
    const merged = mergeTallies([a, b])
    expect(merged.maxDec).toBe(9)
    expect([...merged.families]).toEqual([
      ['APP-X', 3],
      ['APP-Y', 4],
    ])
  })
})

describe('allocation', () => {
  const allocation = {
    base: { maxDec: 1183, families: new Map([['APP-X', 4]]) },
    inFlight: {
      maxDec: 1190,
      families: new Map([
        ['APP-X', 6],
        ['APP-Y', 1],
      ]),
    },
    branches: 2,
    worktrees: 3,
  }

  test('two branches from one base get ids past both: the in-flight maximum wins', () => {
    const out = renderAllocation(allocation, ['APP-Z']).join('\n')
    expect(out).toContain('Next decision id: DEC-1191')
    expect(out).toContain('APP-X-007')
    expect(out).toContain('APP-Y-002')
    expect(out).toContain('APP-Z-001  (new family)')
  })

  test('the next ADR number is past every decisions file, base and in-flight alike', () => {
    expect(
      tallyAdrs([
        'docs/architecture/decisions/066-ldap.md',
        'docs/architecture/decisions/README.md',
        'docs/architecture/decisions/026-effect-4-migration.md',
        'docs/architecture/patterns/099-not-an-adr.md',
      ])
    ).toBe(66)
    const diff = [
      '+++ b/docs/architecture/decisions/069-schema.md',
      '+# ADR 069: the schema',
      '+++ /dev/null',
    ].join('\n')
    expect(addedLines(diff).files).toContain('docs/architecture/decisions/069-schema.md')
    const out = renderAllocation(
      {
        base: { maxDec: 1, maxAdr: 66, families: new Map() },
        inFlight: { maxDec: 1, maxAdr: 69, families: new Map() },
        branches: 1,
        worktrees: 1,
      },
      []
    ).join('\n')
    expect(out).toContain(
      'Next ADR number: 070 (an in-flight branch or worktree already holds ADR-069)'
    )
    expect(renderAllocation(allocation, []).join('\n')).toContain('Next ADR number: 001')
  })

  test('nextSpecId pads to three digits', () => {
    expect(nextSpecId('APP-X', 9)).toBe('APP-X-010')
  })
})

describe('parseArgs + worktreePaths', () => {
  test('families, a trailing number, --base and --from', () => {
    expect(
      parseArgs(['APP-X', 'APP-Y-012', '--base', 'dev', '--from', 'f.spec.ts'], () => "'APP-W-003'")
    ).toEqual({ base: 'dev', families: ['APP-X', 'APP-Y', 'APP-W'] })
    expect(() => parseArgs(['--nope'], () => '')).toThrow()
  })

  test('worktree paths come off the porcelain listing', () => {
    expect(
      worktreePaths('worktree /a\nHEAD x\nbranch refs/heads/main\n\nworktree /b\nHEAD y\n')
    ).toEqual(['/a', '/b'])
  })
})

describe('reservations', () => {
  const NOW = 1_800_000_000_000

  test('two worktrees asking before either writes get different ids', () => {
    const first = claimNext([], 'DEC', 1817, '/wt/a', NOW)
    const second = claimNext(first.entries, 'DEC', 1817, '/wt/b', NOW)
    expect(first.claim).toEqual({ n: 1818, kept: false })
    expect(second.claim).toEqual({ n: 1819, kept: false })
  })

  test('asking again from the same worktree keeps its id and refreshes it', () => {
    const first = claimNext([], 'ADR', 75, '/wt/a', NOW)
    const again = claimNext(first.entries, 'ADR', 75, '/wt/a', NOW + 1000)
    expect(again.claim).toEqual({ n: 76, kept: true })
    expect(again.entries).toEqual([{ key: 'ADR', n: 76, worktree: '/wt/a', at: NOW + 1000 }])
  })

  test('a reservation ends once written, once its worktree is gone, or past the TTL', () => {
    const entries: readonly Reservation[] = [
      { key: 'DEC', n: 10, worktree: '/wt/written', at: NOW },
      { key: 'DEC', n: 11, worktree: '/wt/removed', at: NOW },
      { key: 'DEC', n: 12, worktree: '/wt/old', at: NOW - RESERVATION_TTL_MS },
      { key: 'APP-X', n: 7, worktree: '/wt/live', at: NOW - 1 },
    ]
    const live = reconcileReservations(entries, {
      held: heldIds(['## DEC-10: written'], [], []),
      worktreeExists: (path) => path !== '/wt/removed',
      now: NOW,
    })
    expect(live.map((entry) => reservationToken(entry.key, entry.n))).toEqual(['APP-X-007'])
  })

  test('held tokens are spelled the way reservation tokens are', () => {
    const held = heldIds(
      ['## DEC-1821: x'],
      ["test('APP-X-007: y')"],
      ['docs/architecture/decisions/076-z.md']
    )
    expect([...held].toSorted()).toEqual(['ADR-076', 'APP-X-007', 'DEC-1821'])
    expect([reservationToken('DEC', 1821), reservationToken('ADR', 76)]).toEqual([
      'DEC-1821',
      'ADR-076',
    ])
  })

  test('an unreadable reservation file is no reservation', () => {
    expect(parseReservations(undefined)).toEqual([])
    expect(parseReservations('{not json')).toEqual([])
    expect(parseReservations('[{"key":"DEC"}]')).toEqual([])
  })

  test('the reserved number is what the allocation prints', () => {
    const allocation = {
      base: { maxDec: 1817, maxAdr: 75, families: new Map() },
      inFlight: { maxDec: 1817, maxAdr: 75, families: new Map() },
      branches: 0,
      worktrees: 1,
    }
    const out = renderAllocation(
      allocation,
      ['APP-X'],
      new Map([
        ['DEC', { n: 1819, kept: false }],
        ['ADR', { n: 76, kept: true }],
        ['APP-X', { n: 3, kept: false }],
      ])
    ).join('\n')
    expect(out).toContain('Next decision id: DEC-1819  [reserved for this worktree]')
    expect(out).toContain('Next ADR number: 076  [reserved earlier for this worktree]')
    expect(out).toContain('  APP-X-003  (new family)  [reserved for this worktree]')
  })

  test('a relative git common dir resolves against the checkout', () => {
    expect(resolveCommonDir('.git\n', '/repo')).toBe('/repo/.git')
    expect(resolveCommonDir('/repo/.git', '/elsewhere')).toBe('/repo/.git')
  })

  test('concurrent processes against one common dir never share an id', async () => {
    const commonDir = mkdtempSync(join(tmpdir(), 'sovrium-next-ids-'))
    try {
      const module = join(import.meta.dir, 'next-ids.ts')
      const lanes = Array.from({ length: 6 }, (_, i) => join(commonDir, `wt-${i}`))
      const runs = lanes.map((worktree) =>
        Bun.spawn(
          [
            process.execPath,
            '-e',
            `const { reserveIds } = await import(${JSON.stringify(module)});
             const { mkdirSync } = await import('node:fs');
             mkdirSync(${JSON.stringify(worktree)}, { recursive: true });
             const claims = await reserveIds(${JSON.stringify(commonDir)}, ${JSON.stringify(worktree)}, new Map([['DEC', 1817]]), new Set());
             console.log(claims.get('DEC').n)`,
          ],
          { stdout: 'pipe', stderr: 'pipe' }
        )
      )
      const printed = await Promise.all(
        runs.map(async (child) => {
          await child.exited
          return Number((await new Response(child.stdout).text()).trim())
        })
      )
      expect(printed.toSorted()).toEqual([1818, 1819, 1820, 1821, 1822, 1823])
      const file = parseReservations(readFileSync(join(commonDir, RESERVATIONS_FILE), 'utf8'))
      expect(file).toHaveLength(6)
    } finally {
      rmSync(commonDir, { recursive: true, force: true })
    }
  }, 30_000)

  test('a second call from the same worktree, after the lock is gone, reprints its id', async () => {
    const commonDir = mkdtempSync(join(tmpdir(), 'sovrium-next-ids-'))
    try {
      const keys = new Map([['DEC', 5]])
      const first = await reserveIds(commonDir, commonDir, keys, new Set(), NOW)
      const second = await reserveIds(commonDir, commonDir, keys, new Set(), NOW + 1)
      expect(first.get('DEC')).toEqual({ n: 6, kept: false })
      expect(second.get('DEC')).toEqual({ n: 6, kept: true })
    } finally {
      rmSync(commonDir, { recursive: true, force: true })
    }
  })
})
