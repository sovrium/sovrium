/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import { CommandServiceLive } from './effect/command-service'
import {
  buildGatePlan,
  confinementError,
  diffMovesExports,
  driftUnitTestsFor,
  driftVerdict,
  redDriftChecks,
  failingTestFiles,
  heavyGateArgv,
  isBumpingSubject,
  isDeclarationSource,
  lintableFiles,
  parseLaneCommits,
  pickBase,
  readWorkTree,
  suggestTouchedDomains,
  touchesEffect,
  unknownDriftChecks,
} from './lane-gates'
import type { PlanInput } from './lane-gates'

const input = (over: Partial<PlanInput> = {}): PlanInput => ({
  formattable: ['scripts/dev/a.ts'],
  lintable: ['scripts/dev/a.ts'],
  effect: true,
  declarations: true,
  profile: 'lane',
  ...over,
})

const step = (plan: ReturnType<typeof buildGatePlan>, id: string) => plan.find((s) => s.id === id)

describe('buildGatePlan', () => {
  test('a lane runs every cheap gate when the change calls for it', () => {
    const plan = buildGatePlan(input())
    expect(plan.filter((s) => s.skipReason === undefined).map((s) => s.id)).toEqual([
      'format',
      'lint',
      'typecheck',
      'effect',
      'declarations',
      'drift',
      'knip',
      'commits',
      'unit',
    ])
  })

  test('Lint is planned out on an empty file list, never run over the repository', () => {
    const lint = step(buildGatePlan(input({ lintable: [] })), 'lint')
    expect(lint?.skipReason).toBe('no touched file the linter lints')
  })

  test('the conditional typechecks and the unit suite follow the change and the flags', () => {
    const plan = buildGatePlan(input({ effect: false, declarations: false, skipUnit: true }))
    expect(step(plan, 'effect')?.skipReason).toContain('effect')
    expect(step(plan, 'declarations')?.skipReason).toContain('export')
    expect(step(plan, 'unit')?.skipReason).toBe('--no-unit')
  })

  test('the merge profile is the router recipe: no unit suite, no conditional typechecks', () => {
    const plan = buildGatePlan(input({ profile: 'merge' }))
    expect(plan.filter((s) => s.skipReason === undefined).map((s) => s.id)).toEqual([
      'format',
      'lint',
      'typecheck',
      'drift',
      'knip',
      'commits',
    ])
    expect(step(plan, 'drift-units')?.skipReason).toContain('import closure')
  })

  test("a merge runs the drift checks' unit tests it reaches; a lane runs the whole suite", () => {
    const tests = ['scripts/drift/check-a.test.ts']
    const merge = step(
      buildGatePlan(input({ profile: 'merge', driftUnitTests: tests })),
      'drift-units'
    )
    expect(merge?.skipReason).toBeUndefined()
    expect(merge?.argv).toEqual(['bun', 'test', '--parallel', ...tests])
    const lane = step(buildGatePlan(input({ driftUnitTests: tests })), 'drift-units')
    expect(lane?.skipReason).toBe('the lane runs the whole unit suite')
  })

  test('no plan, in either profile, runs a heavy gate', () => {
    for (const profile of ['lane', 'merge'] as const) {
      for (const s of buildGatePlan(input({ profile }))) expect(heavyGateArgv(s.argv)).toBe(false)
    }
  })

  test('the heavy-gate detector recognises the shapes it guards', () => {
    expect(heavyGateArgv(['bun', 'run', 'quality', '--wait'])).toBe(true)
    expect(heavyGateArgv(['bun', 'test:e2e:domain', 'tables'])).toBe(true)
    expect(heavyGateArgv(['bun', 'run', 'perf:check', '--counts'])).toBe(true)
    expect(heavyGateArgv(['bun', 'run', 'typecheck'])).toBe(false)
  })
})

describe('change classifiers', () => {
  test('lintable files are the script and source extensions', () => {
    expect(lintableFiles(['a.ts', 'b.tsx', 'c.md', 'd.json', 'e.mjs'])).toEqual([
      'a.ts',
      'b.tsx',
      'e.mjs',
    ])
  })

  test('an Effect import or a Schema decode marks the change', () => {
    const sources: Record<string, string> = {
      'a.ts': "import * as Effect from 'effect/Effect'",
      'b.ts': 'const x = Schema.decodeUnknownSync(S)(v)',
      'c.ts': "import { join } from 'node:path'",
    }
    expect(touchesEffect(['a.ts'], (f) => sources[f])).toBe(true)
    expect(touchesEffect(['b.ts'], (f) => sources[f])).toBe(true)
    expect(touchesEffect(['c.ts', 'a.md'], (f) => sources[f])).toBe(false)
  })

  test('declaration sources are non-test TypeScript under src/', () => {
    expect(isDeclarationSource('src/domain/a.ts')).toBe(true)
    expect(isDeclarationSource('src/domain/a.test.ts')).toBe(false)
    expect(isDeclarationSource('scripts/a.ts')).toBe(false)
  })

  test('a diff moves exports only on an added or removed export line', () => {
    expect(diffMovesExports('--- a/x.ts\n+++ b/x.ts\n+export const a = 1\n')).toBe(true)
    expect(diffMovesExports('-export interface A {}\n')).toBe(true)
    expect(diffMovesExports('--- a/x.ts\n+++ b/x.ts\n+const a = 1\n')).toBe(false)
  })
})

describe('verdicts', () => {
  const cutOff =
    'Layout Drift did not finish within 6m 0s and was cut off.\n' +
    '  Nothing was regenerated, and this check reported nothing — it is UNKNOWN, not clean.\n'

  test('a check cut off at its deadline is UNKNOWN whatever the exit code', () => {
    expect(unknownDriftChecks(`\nLayout Drift\n\n${cutOff}`)).toEqual(['Layout Drift'])
    expect(driftVerdict(0, cutOff)).toBe('unknown')
    expect(driftVerdict(1, cutOff)).toBe('unknown')
    expect(driftVerdict(0, 'No drift across 80 check(s)')).toBe('green')
    expect(driftVerdict(1, 'Found drift')).toBe('red')
  })

  test('a red check beside a cut-off one is red, and each is named apart', () => {
    const both =
      `\nLayout Drift\nContract: docs/x.md:1\n\n${cutOff}` +
      '\nDead Token Drift\nContract: docs/x.md:2\n\n  one token nobody reads\n'
    expect(redDriftChecks(both)).toEqual(['Dead Token Drift'])
    expect(unknownDriftChecks(both)).toEqual(['Layout Drift'])
    expect(driftVerdict(1, both)).toBe('red')
    const loadOnly = `\nLayout Drift\nContract: docs/x.md:1\n\n${cutOff}`
    expect(redDriftChecks(loadOnly)).toEqual([])
    expect(driftVerdict(1, loadOnly)).toBe('unknown')
  })

  test('the failing files are read off the bun test headers', () => {
    const output = [
      'bun test v1.4.5 14x PARALLEL',
      '',
      'scripts/a.test.ts:',
      'error: expect(received).toBe(expected)',
      '(fail) a > b [0.12ms]',
      'src/b.test.tsx:',
      '(pass) c',
      ' 2 pass',
    ].join('\n')
    expect(failingTestFiles(output)).toEqual(['scripts/a.test.ts'])
  })

  test('a bumping subject is feat, fix, perf, a breaking mark or a release trigger', () => {
    expect(isBumpingSubject('feat(tables): add a view')).toBe(true)
    expect(isBumpingSubject('fix: correct a value')).toBe(true)
    expect(isBumpingSubject('refactor(x)!: break the API')).toBe(true)
    expect(isBumpingSubject('release: publish')).toBe(true)
    expect(isBumpingSubject('chore(dev): add gates:lane')).toBe(false)
    expect(isBumpingSubject('docs: explain')).toBe(false)
  })

  test('the base is the candidate HEAD is fewest commits past', () => {
    expect(
      pickBase([
        { branch: 'main', ahead: 40 },
        { branch: 'chore/integrate-x', ahead: 3 },
      ])
    ).toBe('chore/integrate-x')
    expect(pickBase([])).toBeUndefined()
  })
})

describe('suggestTouchedDomains', () => {
  const corpus = ['specs/tables/views/a.spec.ts', 'specs/theming/b.spec.ts']

  test('an edited spec names its own directory', () => {
    const s = suggestTouchedDomains(['specs/tables/views/a.spec.ts'], corpus)
    expect(s.domains).toEqual(['tables/views'])
    expect(s.line).toBe('TOUCHED DOMAINS: tables/views')
  })

  test('a change no spec exercises is none', () => {
    const s = suggestTouchedDomains(['docs/architecture/x.md'], corpus)
    expect(s.line).toBe('TOUCHED DOMAINS: none')
    expect(s.fullSuite).toEqual([])
  })
})

const ROOT = realpathSync(join(import.meta.dir, '..', '..'))
const workTreeOf = (cwd: string) =>
  Effect.runPromise(readWorkTree(cwd).pipe(Effect.provide(CommandServiceLive)))

describe('confinement to one work tree', () => {
  test('a caller inside the script’s own work tree runs', () => {
    expect(confinementError('/w/lane-a', '/w/lane-a')).toBeUndefined()
  })

  test('a caller in a PEER work tree is refused, naming both', () => {
    // A run that would measure another lane's tree and leave its logs under that
    // tree's tmp/gates-lane/.
    const error = confinementError('/w/island-reads', '/w/render-props')
    expect(error).toContain('/w/island-reads')
    expect(error).toContain('/w/render-props')
  })

  test('a caller git cannot place is refused, never waved through', () => {
    expect(confinementError('/w/lane-a', '')).toContain('no git work tree')
  })

  test('from a subdirectory, the real work tree is this one, so the run is confined', async () => {
    const tree = await workTreeOf(join(ROOT, 'scripts', 'lib'))
    expect(tree.topLevel).toBe(ROOT)
    expect(tree.branch.length).toBeGreaterThan(0)
    expect(confinementError(ROOT, tree.topLevel)).toBeUndefined()
  }, 30_000)

  test('from outside any work tree, git answers nothing and the run is refused', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'sovrium-lane-confinement-'))
    try {
      const tree = await workTreeOf(outside)
      expect(tree.topLevel).toBe('')
      expect(confinementError(ROOT, tree.topLevel)).toBeDefined()
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  }, 30_000)
})

/** A drift check tree: check-a reaches scripts/lib, check-b reaches src/ through `@/`. */
const driftTree = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-drift-units-'))
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  write('scripts/drift/check-a.ts', "import { x } from '../lib/drift/shared'\nexport const a = x")
  write('scripts/drift/check-a.test.ts', "import { a } from './check-a'\nexport const t = a")
  write('scripts/drift/check-b.ts', "import { y } from '@/domain/thing'\nexport const b = y")
  write('scripts/drift/check-b.test.ts', "import { b } from './check-b'\nexport const t = b")
  write('scripts/lib/drift/shared.ts', 'export const x = 1')
  write('src/domain/thing.ts', "import { z } from './deep'\nexport const y = z")
  write('src/domain/deep.ts', 'export const z = 2')
  return root
}

describe('driftUnitTestsFor', () => {
  test('selects the tests whose import closure holds a merged file, through src/ and @/ too', () => {
    const root = driftTree()
    try {
      expect(driftUnitTestsFor(root, ['scripts/lib/drift/shared.ts'])).toEqual([
        'scripts/drift/check-a.test.ts',
      ])
      expect(driftUnitTestsFor(root, ['src/domain/deep.ts'])).toEqual([
        'scripts/drift/check-b.test.ts',
      ])
      expect(driftUnitTestsFor(root, ['scripts/drift/check-b.test.ts'])).toEqual([
        'scripts/drift/check-b.test.ts',
      ])
      expect(driftUnitTestsFor(root, ['docs/x.md', 'src/other.ts'])).toEqual([])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('a dependency or compiler-config move selects every test', () => {
    const root = driftTree()
    try {
      expect(driftUnitTestsFor(root, ['bun.lock'])).toHaveLength(2)
      expect(driftUnitTestsFor(root, ['tsconfig.json'])).toHaveLength(2)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('parseLaneCommits', () => {
  test('reads each commit with the paths it changed', () => {
    expect(parseLaneCommits('\0feat: a\n\nsrc/a.ts\nsrc/b.ts\n\0docs: empty\n')).toEqual([
      { subject: 'feat: a', files: ['src/a.ts', 'src/b.ts'] },
      { subject: 'docs: empty', files: [] },
    ])
    expect(parseLaneCommits('')).toEqual([])
  })
})
