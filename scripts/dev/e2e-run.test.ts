/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { suggestBase } from '../lib/lane-gates'
import {
  DOMAIN_REGRESSION_CAP,
  domainFileFilter,
  grepValue,
  normalizeDomain,
  parseDomainRequest,
  planDomainRun,
  summarizeDomain,
} from './e2e-domain'
import {
  ARG_SEPARATOR,
  BUN_FLAGS,
  CAFFEINATE_BIN,
  CAFFEINATE_FLAGS,
  FULL_SUITE_ENV,
  SUGGEST_FLAG,
  WAIT_FLAG,
  buildCommand,
  describeServerRuntime,
  e2eLockLabels,
  exitCodeFor,
  extractWaitFlag,
  fullSuiteRefusal,
  hasSpecTarget,
  heavyLockCommand,
  isPerfRun,
  isSweep,
  normalizeArgs,
  parseRunArgs,
  playwrightBinPath,
  requestsSnapshotUpdate,
  separatorRefusal,
  snapshotUpdateRefusal,
  sweepDomains,
  sweepRefusal,
} from './e2e-run'
import type { DomainSummary } from './e2e-domain'

const BIN = '/repo/node_modules/.bin/playwright'
const BUN = '/usr/local/bin/bun'

/**
 * The runtime prefix every invocation must carry. `node_modules/.bin/playwright`
 * has a `#!/usr/bin/env node` shebang, so the bare path would run under NODE —
 * `<bun> --bun` is what actually puts the runner on Bun (ADR-028).
 */
const RUN = [BUN, ...BUN_FLAGS, BIN, 'test']

const build = (over: Partial<Parameters<typeof buildCommand>[0]> = {}) =>
  buildCommand({
    platform: 'darwin',
    isCI: false,
    hasCaffeinate: true,
    bunBin: BUN,
    playwrightBin: BIN,
    args: [],
    ...over,
  })

describe('buildCommand — the platform x CI matrix', () => {
  test('darwin + local + caffeinate present: wraps in a power assertion', () => {
    expect(build()).toEqual([CAFFEINATE_BIN, ...CAFFEINATE_FLAGS, ...RUN])
  })

  test('darwin + CI: no wrapper (CI hosts do not idle-sleep)', () => {
    expect(build({ isCI: true })).toEqual(RUN)
  })

  test('linux + local: no wrapper', () => {
    expect(build({ platform: 'linux' })).toEqual(RUN)
  })

  test('linux + CI: no wrapper', () => {
    expect(build({ platform: 'linux', isCI: true })).toEqual(RUN)
  })

  test('win32 + local: no wrapper', () => {
    expect(build({ platform: 'win32' })).toEqual(RUN)
  })

  test('darwin + local but caffeinate MISSING: degrades to an unprotected run', () => {
    // A wrapper that refuses to run tests because a power tool is absent is
    // strictly worse than one that runs them unprotected and says so.
    expect(build({ hasCaffeinate: false })).toEqual(RUN)
  })
})

describe('buildCommand — the runtime prefix is the whole point', () => {
  // ADR-028 was reversed on the measurement that Bun 1.4.1 executes the suite.
  // The switch is invisible at a glance: `node_modules/.bin/playwright` still
  // exists, still works, and still runs under NODE because of its
  // `#!/usr/bin/env node` shebang. So these assert the two tokens that actually
  // move the runtime, on every platform branch — a revert to the bare CLI path
  // would keep every other test in this file green.
  test('the CLI is always preceded by the Bun binary and --bun', () => {
    for (const over of [
      {},
      { isCI: true },
      { platform: 'linux' },
      { platform: 'win32' },
      { hasCaffeinate: false },
    ]) {
      const argv = build(over)
      const cliIndex = argv.indexOf(BIN)
      expect(cliIndex).toBeGreaterThan(0)
      expect(argv[cliIndex - 1]).toBe('--bun')
      expect(argv[cliIndex - 2]).toBe(BUN)
    }
  })

  test('the CLI is never argv[0] — that spelling would run under Node', () => {
    for (const over of [{}, { platform: 'linux' }, { isCI: true }]) {
      expect(build(over)[0]).not.toBe(BIN)
    }
  })
})

describe('buildCommand — argument passthrough', () => {
  test('forwards args verbatim, in order, after the `test` subcommand', () => {
    const args = ['specs/api/openapi-documentation.spec.ts', '--workers=1']
    expect(build({ args })).toEqual([CAFFEINATE_BIN, ...CAFFEINATE_FLAGS, ...RUN, ...args])
  })

  test('a --grep value survives intact as ONE argv element', () => {
    // package.json spells `--grep=@regression`; splitting or re-quoting it here
    // would silently change which tests run.
    expect(build({ args: ['--grep=@regression'] }).at(-1)).toBe('--grep=@regression')
  })

  test('unwrapped path forwards the same args', () => {
    const args = ['--ui', '--headed']
    expect(build({ platform: 'linux', args })).toEqual([...RUN, ...args])
  })

  test('does not mutate the caller-supplied args array', () => {
    const args = ['--workers=1']
    build({ args })
    expect(args).toEqual(['--workers=1'])
  })
})

describe('normalizeArgs', () => {
  test('strips one leading `--` separator', () => {
    expect(normalizeArgs(['--', '--grep=@spec'])).toEqual(['--grep=@spec'])
  })

  test('passes args through untouched when there is no separator', () => {
    expect(normalizeArgs(['--grep=@spec', 'specs/x.spec.ts'])).toEqual([
      '--grep=@spec',
      'specs/x.spec.ts',
    ])
  })

  test('strips only the FIRST separator — a later `--` may mean something to Playwright', () => {
    expect(normalizeArgs(['--', 'a', '--', 'b'])).toEqual(['a', '--', 'b'])
  })

  test('empty argv stays empty', () => {
    expect(normalizeArgs([])).toEqual([])
  })
})

describe('exitCodeFor — a wrapper must never round a failure to 0', () => {
  test('propagates 0', () => {
    expect(exitCodeFor({ code: 0, signal: null })).toBe(0)
  })

  test('propagates 1', () => {
    expect(exitCodeFor({ code: 1, signal: null })).toBe(1)
  })

  test('propagates an arbitrary code verbatim', () => {
    expect(exitCodeFor({ code: 42, signal: null })).toBe(42)
  })

  test('a SIGINT-killed child exits 130, never 0', () => {
    expect(exitCodeFor({ code: null, signal: 'SIGINT' })).toBe(130)
  })

  test('a SIGTERM-killed child exits 143', () => {
    expect(exitCodeFor({ code: null, signal: 'SIGTERM' })).toBe(143)
  })

  test('a SIGKILL-killed child exits 137', () => {
    expect(exitCodeFor({ code: null, signal: 'SIGKILL' })).toBe(137)
  })

  test('an unknown signal name still fails rather than passing', () => {
    expect(exitCodeFor({ code: null, signal: 'SIGNOTREAL' })).toBeGreaterThan(0)
  })

  test('neither code nor signal (spawn failure) is a failure', () => {
    expect(exitCodeFor({ code: null, signal: null })).toBe(1)
  })
})

/**
 * Records the argv it is handed and answers with a fixed child outcome, so the
 * spawn path can be exercised without starting a browser.
 */
const fakeSpawn = (outcome: { code: number | null; signal: string | null }) => {
  const calls: string[][] = []
  const run = (command: string[]) => {
    calls.push(command)
    return exitCodeFor(outcome)
  }
  return { calls, run }
}

describe('buildCommand — end-to-end through a fake spawn', () => {
  test('spawns the caffeinated argv and returns the child code', () => {
    const spawner = fakeSpawn({ code: 7, signal: null })
    const code = spawner.run(build({ args: ['specs/x.spec.ts'] }))
    expect(spawner.calls).toHaveLength(1)
    expect(spawner.calls[0]?.[0]).toBe(CAFFEINATE_BIN)
    expect(spawner.calls[0]?.at(-1)).toBe('specs/x.spec.ts')
    expect(code).toBe(7)
  })

  test('spawns the bare argv on linux and returns 0 unchanged', () => {
    const spawner = fakeSpawn({ code: 0, signal: null })
    const code = spawner.run(build({ platform: 'linux' }))
    expect(spawner.calls[0]?.[0]).toBe(BUN)
    expect(code).toBe(0)
  })
})

describe('playwrightBinPath', () => {
  test('resolves the Node CLI shim inside the given checkout, not via PATH', () => {
    // Explicit resolution is what keeps ADR-028's "Playwright runs under Node"
    // guarantee independent of whoever invoked the wrapper.
    expect(playwrightBinPath('/repo')).toBe('/repo/node_modules/.bin/playwright')
  })

  test('defaults to this checkout and points at a real file', () => {
    expect(playwrightBinPath()).toEndWith('/node_modules/.bin/playwright')
  })
})

describe('fullSuiteRefusal — the whole suite is release-manager only', () => {
  const NO_ENV = {}

  test.each([
    ['bare `bun test:e2e`', []],
    ['`test:e2e:regression`', ['--grep=@regression']],
    ['`test:e2e:spec`', ['--grep=@spec']],
    ['space-form grep', ['--grep', '@regression']],
    ['a bare `specs` root is still the whole tree', ['specs', '--grep=@regression']],
    ['a trailing-slash root is still the whole tree', ['specs/', '--grep=@regression']],
    ['a quoted grep value naming no path', ['-g', "'@regression'"]],
  ])('refuses %s', (_label, args) => {
    const message = fullSuiteRefusal(args, NO_ENV)
    expect(message).toContain('refusing to run the whole E2E suite')
    expect(message).toContain(`${FULL_SUITE_ENV}=1 bun test:e2e:regression`)
    expect(message).toContain('bun test:e2e:domain <dir>')
  })

  test.each([
    ['one spec file', ['specs/tables/views/x.spec.ts', '--grep', 'ID-001']],
    ['a file with a line number', ['specs/tables/x.spec.ts:42']],
    ['a bare spec filename filter', ['record-picker.spec.ts']],
    ['a ./-prefixed directory', ['./specs/theming', '--grep=@regression']],
    ['a domain directory', ['specs/theming', '--grep=@regression']],
    ['the @packaging tier', ['--grep=@packaging']],
    ['UI mode', ['--ui']],
    ['a listing', ['--grep=@regression', '--list']],
    ['help', ['--help']],
  ])('allows %s', (_label, args) => {
    expect(fullSuiteRefusal(args, NO_ENV)).toBeUndefined()
  })

  test('the release-manager path: SOVRIUM_FULL_REGRESSION=1 allows the full sweep', () => {
    expect(fullSuiteRefusal(['--grep=@regression'], { [FULL_SUITE_ENV]: '1' })).toBeUndefined()
  })

  test('any other value of the variable is not an authorisation', () => {
    expect(fullSuiteRefusal(['--grep=@regression'], { [FULL_SUITE_ENV]: 'true' })).toBeDefined()
  })

  test('a grep VALUE that looks like a path does not count as a target', () => {
    // `hasSpecTarget` reads positionals; `--grep=specs/x` is one argument that
    // starts with `-`, so it never satisfies the guard.
    expect(hasSpecTarget(['--grep=specs/x.spec.ts'])).toBe(false)
  })
})

describe('sweepRefusal — a directory goes through test:e2e:domain, never test:e2e', () => {
  const manyFiles = Array.from(
    { length: DOMAIN_REGRESSION_CAP + 1 },
    (_, index) => `specs/tables/views/f${index}.spec.ts`
  )

  test.each([
    [
      'a domain directory (427 files once, with no lock and no cap)',
      ['specs/pages', '--grep=@regression'],
    ],
    ['a trailing-slash directory', ['specs/theming/']],
    ['a ./-prefixed directory with an ID grep', ['./specs/tables/views', '--grep', 'APP-X-001']],
    ['a path prefix Playwright reads as a regular expression', ['specs/pag']],
    ['a directory beside a file', ['specs/tables/x.spec.ts', 'specs/theming']],
  ])('refuses %s', (_label, args) => {
    const message = sweepRefusal(args, {})
    expect(message).toContain('refusing')
    expect(message).toContain('bun test:e2e:domain')
  })

  test('names the domain command for each directory', () => {
    expect(sweepRefusal(['specs/pages', '--grep=@regression'], {})).toContain(
      'bun test:e2e:domain pages --wait'
    )
    expect(sweepDomains(['./specs/tables/views/', 'specs/theming'])).toEqual([
      'tables/views',
      'theming',
    ])
  })

  test('more spec files than the domain cap is a sweep too, named by its directories', () => {
    expect(isSweep(manyFiles)).toBe(true)
    const message = sweepRefusal(manyFiles, {})
    expect(message).toContain(`over the ${DOMAIN_REGRESSION_CAP}-file cap`)
    expect(message).toContain('bun test:e2e:domain tables/views --wait')
    expect(isSweep(manyFiles.slice(0, DOMAIN_REGRESSION_CAP))).toBe(false)
  })

  test.each([
    ['one spec file', ['specs/tables/views/x.spec.ts', '--grep', 'ID-001']],
    ['a file with a line number', ['specs/tables/x.spec.ts:42']],
    ['a bare spec filename filter', ['record-picker.spec.ts']],
    ['a few files', ['specs/a/x.spec.ts', 'specs/b/y.spec.ts']],
    ['a directory listing', ['specs/pages', '--list']],
    ['help', ['specs/pages', '--help']],
    ['UI mode', ['specs/pages', '--ui']],
    ['the @packaging tier', ['specs/cli', '--grep=@packaging']],
  ])('allows %s', (_label, args) => {
    expect(sweepRefusal(args, {})).toBeUndefined()
  })

  test('the full-suite authorisation is exempt (release-manager only)', () => {
    expect(sweepRefusal(['specs/pages'], { [FULL_SUITE_ENV]: '1' })).toBeUndefined()
  })
})

describe('grepValue', () => {
  test('reads equals form, space form and -g, last one wins', () => {
    expect(grepValue(['--grep=@spec'])).toBe('@spec')
    expect(grepValue(['--grep', '@regression'])).toBe('@regression')
    expect(grepValue(['-g', '"@packaging"'])).toBe('@packaging')
    expect(grepValue(['--grep=@spec', '--grep=@packaging'])).toBe('@packaging')
    expect(grepValue(['specs/x.spec.ts'])).toBeUndefined()
  })
})

describe('parseDomainRequest / normalizeDomain', () => {
  test('no leading --domain is not a domain run', () => {
    expect(parseDomainRequest(['specs/x.spec.ts', '--domain', 'y'])).toEqual({ kind: 'none' })
    expect(parseDomainRequest([])).toEqual({ kind: 'none' })
  })

  test('space form, equals form, and one forwarded `--` dropped', () => {
    expect(parseDomainRequest(['--domain', 'theming', '--', '--list'])).toEqual({
      kind: 'domain',
      domain: 'theming',
      rest: ['--list'],
    })
    expect(parseDomainRequest(['--domain=specs/tables/views/', '--workers=2'])).toEqual({
      kind: 'domain',
      domain: 'tables/views',
      rest: ['--workers=2'],
    })
  })

  test.each([[undefined], [''], ['specs'], ['specs/'], ['.'], ['/abs'], ['../x'], ['a//b']])(
    'refuses %p as a domain',
    (raw) => {
      const args = raw === undefined ? ['--domain'] : ['--domain', raw]
      expect(parseDomainRequest(args).kind).toBe('error')
    }
  )

  test('normalizes the spellings an agent will type', () => {
    expect(normalizeDomain('./specs/pages/layout/')).toBe('pages/layout')
    expect(normalizeDomain('pages\\layout')).toBe('pages/layout')
  })
})

const summary = (over: Partial<DomainSummary> = {}): DomainSummary => ({
  exists: true,
  total: 11,
  loose: 11,
  subdirs: [],
  ...over,
})

describe('planDomainRun', () => {
  test('a domain under the cap becomes `specs/<dir>/ --grep=@regression` plus the rest', () => {
    const plan = planDomainRun('theming', ['--list'], summary())
    expect(plan).toEqual({
      kind: 'run',
      args: ['specs/theming/', '--grep=@regression', '--list'],
      banner: 'e2e-run: domain theming — 11 @regression spec files',
    })
  })

  test('the cap itself is allowed; one over is refused with the subdirectories listed', () => {
    expect(planDomainRun('d', [], summary({ total: DOMAIN_REGRESSION_CAP })).kind).toBe('run')
    const plan = planDomainRun(
      'pages',
      [],
      summary({
        total: DOMAIN_REGRESSION_CAP + 1,
        loose: 1,
        subdirs: [
          { name: 'layout', count: 34 },
          { name: 'data-components', count: 127 },
        ],
      })
    )
    expect(plan.kind).toBe('refuse')
    const message = plan.kind === 'refuse' ? plan.message : ''
    expect(message).toContain(`over the ${DOMAIN_REGRESSION_CAP}-file domain cap`)
    expect(message).toContain('bun test:e2e:domain pages/layout')
    expect(message).toMatch(/pages\/data-components\s+127 files {2}\(over the cap too/)
    expect(message).toContain('1 file sit directly in specs/pages/')
  })

  test('refuses a missing directory, an empty one, and a second --grep', () => {
    expect(planDomainRun('nope', [], summary({ exists: false })).kind).toBe('refuse')
    expect(planDomainRun('ci', [], summary({ total: 0, loose: 0 })).kind).toBe('refuse')
    expect(planDomainRun('theming', ['--grep', '@spec'], summary()).kind).toBe('refuse')
  })
})

// Playwright reads a positional as a regular expression tested against each
// file's ABSOLUTE path (`forceRegExp` + `createFileMatcher`), so the filter is
// exercised here the way the runner exercises it.
const selects = (filter: string, file: string): boolean => new RegExp(filter, 'gi').test(file)

describe('domainFileFilter (a prefix pair of directories)', () => {
  const ROOT = '/repo/specs'

  test('`design` selects specs/design/ and never its prefix sibling specs/design-system/', () => {
    const filter = domainFileFilter('design')
    expect(selects(filter, `${ROOT}/design/tokens.spec.ts`)).toBe(true)
    expect(selects(filter, `${ROOT}/design/nested/a.spec.ts`)).toBe(true)
    expect(selects(filter, `${ROOT}/design-system/a.spec.ts`)).toBe(false)
    expect(selects(filter, `${ROOT}/designer/a.spec.ts`)).toBe(false)
  })

  test('a nested domain closes its last segment too', () => {
    const filter = domainFileFilter('tables/views')
    expect(selects(filter, `${ROOT}/tables/views/filter.spec.ts`)).toBe(true)
    expect(selects(filter, `${ROOT}/tables/views-legacy/x.spec.ts`)).toBe(false)
  })

  test('a regex metacharacter in a directory name is matched literally', () => {
    const filter = domainFileFilter('a.b')
    expect(selects(filter, `${ROOT}/a.b/x.spec.ts`)).toBe(true)
    expect(selects(filter, `${ROOT}/axb/x.spec.ts`)).toBe(false)
  })

  test('the planned run passes the closed filter, not the bare prefix', () => {
    const plan = planDomainRun('design', [], summary({ total: 6, loose: 6 }))
    expect(plan.kind === 'run' ? plan.args[0] : undefined).toBe('specs/design/')
  })
})

describe('summarizeDomain — reads the population off disk', () => {
  let root = ''
  const write = (relative: string, body: string) => {
    const absolute = join(root, relative)
    mkdirSync(dirname(absolute), { recursive: true })
    writeFileSync(absolute, body)
  }

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'sovrium-e2e-run-domain-'))
    write('dom/top.spec.ts', "test('x', { tag: '@regression' }, () => {})")
    write('dom/a/one.spec.ts', "test('x', { tag: '@regression' }, () => {})")
    write('dom/a/deep/two.spec.ts', "test('x', { tag: '@regression' }, () => {})")
    write('dom/a/spec-only.spec.ts', "test('x', { tag: '@spec' }, () => {})")
    write('dom/b/helper.ts', '@regression in a non-spec file does not count')
  })

  afterAll(() => rmSync(root, { recursive: true, force: true }))

  test('counts @regression spec files recursively, per child, and loose', () => {
    expect(summarizeDomain(root, 'dom')).toEqual({
      exists: true,
      total: 3,
      loose: 1,
      subdirs: [{ name: 'a', count: 2 }],
    })
  })

  test('a missing directory is reported, not thrown', () => {
    expect(summarizeDomain(root, 'absent').exists).toBe(false)
  })
})

describe('snapshotUpdateRefusal — baselines are minted on Linux only', () => {
  const FILE = 'specs/theming/baselines.spec.ts'

  test('a bare update flag is refused on macOS', () => {
    expect(snapshotUpdateRefusal([FILE, '--update-snapshots'], {}, 'darwin')).toContain(
      'update-snapshots.yml'
    )
  })

  test('every spelling of the flag counts', () => {
    expect(requestsSnapshotUpdate(['-u'], {})).toBe(true)
    expect(requestsSnapshotUpdate(['--update-snapshots=all'], {})).toBe(true)
    expect(requestsSnapshotUpdate(['--update-snapshots', 'missing'], {})).toBe(true)
    expect(requestsSnapshotUpdate(['--update-snapshots', FILE], {})).toBe(true)
  })

  test('UPDATE_SNAPSHOTS=true counts even with no flag', () => {
    expect(snapshotUpdateRefusal([FILE], { UPDATE_SNAPSHOTS: 'true' }, 'darwin')).toBeDefined()
  })

  test('an explicit none writes nothing and is allowed', () => {
    expect(requestsSnapshotUpdate(['--update-snapshots=none'], {})).toBe(false)
    expect(requestsSnapshotUpdate(['-u', 'none'], {})).toBe(false)
  })

  test('asserting with the gate on is allowed everywhere', () => {
    expect(snapshotUpdateRefusal([FILE], { SOVRIUM_SNAPSHOTS: '1' }, 'darwin')).toBeUndefined()
  })

  test('Linux may update', () => {
    expect(snapshotUpdateRefusal([FILE, '--update-snapshots'], {}, 'linux')).toBeUndefined()
  })
})

describe('extractWaitFlag', () => {
  test('consumes --wait wherever it sits, so Playwright never receives it', () => {
    expect(extractWaitFlag(['--domain', 'tables', '--', WAIT_FLAG])).toEqual({
      wait: true,
      args: ['--domain', 'tables', '--'],
    })
    expect(extractWaitFlag([WAIT_FLAG, '--domain', 'tables'])).toEqual({
      wait: true,
      args: ['--domain', 'tables'],
    })
  })

  test('a run without --wait is left untouched', () => {
    expect(extractWaitFlag(['specs/a.spec.ts', '--grep', 'X'])).toEqual({
      wait: false,
      args: ['specs/a.spec.ts', '--grep', 'X'],
    })
  })

  test('a --domain directory is still parsed after a leading --wait', () => {
    const { args } = extractWaitFlag(['--domain', WAIT_FLAG, 'tables/views'])
    expect(parseDomainRequest(args)).toEqual({ kind: 'domain', domain: 'tables/views', rest: [] })
  })
})

describe('heavyLockCommand', () => {
  const swept = ['specs/tables', '--grep=@regression']
  const ONE_FILE = 'specs/tables/views/filter.spec.ts'

  test('a domain sweep takes the lock, named after its domain', () => {
    expect(heavyLockCommand({ domain: 'tables', args: swept, env: {} })).toBe(
      'bun test:e2e:domain tables'
    )
  })

  test('the authorised full suite takes the lock', () => {
    expect(
      heavyLockCommand({
        domain: undefined,
        args: ['--grep=@regression'],
        env: { [FULL_SUITE_ENV]: '1' },
      })
    ).toContain('full suite')
  })

  test('a single file or a --grep while iterating stays outside the lock', () => {
    expect(
      heavyLockCommand({ domain: undefined, args: [ONE_FILE, '--grep', 'APP-X-001'], env: {} })
    ).toBeUndefined()
    // Even under the full-suite authorisation, a run naming a path is not the full suite.
    expect(
      heavyLockCommand({ domain: undefined, args: [ONE_FILE], env: { [FULL_SUITE_ENV]: '1' } })
    ).toBeUndefined()
  })

  test('a sweep through test:e2e takes the lock when it runs (only authorised ones reach it)', () => {
    expect(
      heavyLockCommand({ domain: undefined, args: ['specs/pages'], env: { [FULL_SUITE_ENV]: '1' } })
    ).toBe('bun test:e2e specs/pages')
    expect(heavyLockCommand({ domain: undefined, args: ['specs/pages'], env: {} })).toBe(
      'bun test:e2e specs/pages'
    )
    expect(
      heavyLockCommand({ domain: undefined, args: ['specs/pages', '--list'], env: {} })
    ).toBeUndefined()
  })

  test('--list, --help and --ui stay outside the lock, on a domain too', () => {
    for (const flag of ['--list', '--help', '-h', '--ui']) {
      expect(
        heavyLockCommand({ domain: 'tables', args: [...swept, flag], env: {} })
      ).toBeUndefined()
    }
  })

  test('@packaging is its own tier and stays outside the lock', () => {
    expect(
      heavyLockCommand({
        domain: undefined,
        args: ['--grep=@packaging'],
        env: { [FULL_SUITE_ENV]: '1' },
      })
    ).toBeUndefined()
  })

  test('the labels name the gate in the holder file and in the refusal', () => {
    const labels = e2eLockLabels('bun test:e2e:domain tables')
    expect(labels.command).toBe('bun test:e2e:domain tables')
    expect(labels.heldBy).toContain('heavy gate')
  })
})

describe('describeServerRuntime — the run says what its servers are', () => {
  test('source when SOVRIUM_E2E_BINARY is unset or blank', () => {
    expect(describeServerRuntime({}, '/repo')).toContain('from source')
    expect(describeServerRuntime({ SOVRIUM_E2E_BINARY: ' ' }, '/repo')).toContain('from source')
  })

  test('the binary, resolved against the repository root', () => {
    expect(describeServerRuntime({ SOVRIUM_E2E_BINARY: './sovrium' }, '/repo')).toContain(
      'compiled binary /repo/sovrium'
    )
    expect(describeServerRuntime({ SOVRIUM_E2E_BINARY: '/opt/sovrium' }, '/repo')).toContain(
      'compiled binary /opt/sovrium'
    )
  })
})

describe('parseRunArgs — --wait comes out BEFORE the separator is stripped', () => {
  test('--wait before -- with --grep: no separator reaches Playwright', () => {
    expect(parseRunArgs([WAIT_FLAG, '--', '--grep', '@regression', 'specs/x'])).toEqual({
      wait: true,
      args: ['--grep', '@regression', 'specs/x'],
    })
  })

  test('--wait before -- with --list: --list stays an option', () => {
    const { wait, args } = parseRunArgs([WAIT_FLAG, '--', '--list', 'specs/x'])
    expect(wait).toBe(true)
    expect(args).toEqual(['--list', 'specs/x'])
    expect(separatorRefusal(args)).toBeUndefined()
  })

  test('--wait before -- with a bare path', () => {
    expect(parseRunArgs([WAIT_FLAG, '--', 'specs/a.spec.ts'])).toEqual({
      wait: true,
      args: ['specs/a.spec.ts'],
    })
  })

  test('the plain forms are unchanged', () => {
    expect(parseRunArgs(['--', 'specs/x', WAIT_FLAG])).toEqual({ wait: true, args: ['specs/x'] })
    expect(parseRunArgs([WAIT_FLAG, 'specs/x'])).toEqual({ wait: true, args: ['specs/x'] })
    expect(parseRunArgs(['--', 'specs/x', '--grep', 'ID'])).toEqual({
      wait: false,
      args: ['specs/x', '--grep', 'ID'],
    })
    expect(parseRunArgs(['specs/x'])).toEqual({ wait: false, args: ['specs/x'] })
    expect(parseRunArgs([])).toEqual({ wait: false, args: [] })
  })

  test('--domain keeps its own separator handling', () => {
    const { wait, args } = parseRunArgs(['--domain', 'tables', '--', WAIT_FLAG])
    expect(wait).toBe(true)
    expect(parseDomainRequest(args)).toEqual({ kind: 'domain', domain: 'tables', rest: [] })
    const listed = parseRunArgs([WAIT_FLAG, '--domain', 'theming', '--', '--list'])
    expect(parseDomainRequest(listed.args)).toEqual({
      kind: 'domain',
      domain: 'theming',
      rest: ['--list'],
    })
  })

  test('--wait without a path is still refused by the scope guard', () => {
    const { args } = parseRunArgs([WAIT_FLAG, '--grep', 'X'])
    expect(separatorRefusal(args)).toBeUndefined()
    expect(fullSuiteRefusal(args, {})).toContain('refusing to run the whole E2E suite')
  })
})

describe('separatorRefusal — a stray -- never reaches Playwright', () => {
  test('no separator: allowed', () => {
    expect(separatorRefusal(['--grep', '@regression', 'specs/x'])).toBeUndefined()
    expect(separatorRefusal([])).toBeUndefined()
  })

  test('the pre-fix shape is refused, naming the token and its position', () => {
    const message = separatorRefusal(['--', '--grep', '@regression', 'specs/x'])
    expect(message).toContain(`stray "${ARG_SEPARATOR}" at argument 1`)
    expect(message).toContain('--grep and --list would be ignored')
  })

  test('a second separator later in the arguments is refused too', () => {
    expect(separatorRefusal(['specs/x', '--', '--list'])).toContain('at argument 2')
  })

  test('a wait flag before the separator is refused whatever the order', () => {
    const regressed = extractWaitFlag(normalizeArgs([WAIT_FLAG, '--', '--list', 'specs/x'])).args
    expect(separatorRefusal(regressed)).toBeDefined()
  })
})

describe('the @perf tier: exempt from the path guard, never from the lock', () => {
  test.each([
    ['its tag, path-less', ['--grep=@perf']],
    ['its project', ['--project=perf']],
    ['one perf measurement file', ['specs/perf/control.perf.ts']],
    ['the perf directory', ['specs/perf']],
  ])('recognises %s', (_label, args) => {
    expect(isPerfRun(args)).toBe(true)
  })

  test('another directory, or a spec named perf elsewhere, is not the tier', () => {
    expect(isPerfRun(['specs/pages/perf-like.spec.ts'])).toBe(false)
    expect(isPerfRun(['specs/performance'])).toBe(false)
    expect(isPerfRun(['--grep=@regression'])).toBe(false)
  })

  test('a path-less @perf run is not refused as the whole suite', () => {
    expect(fullSuiteRefusal(['--grep=@perf'], {})).toBeUndefined()
  })

  test('the perf directory is not refused as a sweep', () => {
    expect(sweepRefusal(['specs/perf', '--grep=@perf'], {})).toBeUndefined()
  })

  test('it takes the lock, one file included, unlike @packaging', () => {
    for (const args of [
      ['--grep=@perf'],
      ['specs/perf/control.perf.ts', '--project=perf'],
      ['specs/perf'],
    ]) {
      expect(heavyLockCommand({ domain: undefined, args, env: {} })).toBe(
        'bun run perf:check (@perf)'
      )
    }
  })

  test('a listing of it stays outside the lock', () => {
    expect(
      heavyLockCommand({ domain: undefined, args: ['--grep=@perf', '--list'], env: {} })
    ).toBeUndefined()
  })
})

describe('--suggest — print the domains, run nothing', () => {
  test('the flag is the documented spelling', () => {
    expect(SUGGEST_FLAG).toBe('--suggest')
  })

  test('--base is optional and needs a branch when given', () => {
    expect(suggestBase(['--domain', '--suggest'])).toEqual({ base: undefined })
    expect(suggestBase(['--suggest', '--base', 'main'])).toEqual({ base: 'main' })
    expect('error' in suggestBase(['--suggest', '--base'])).toBe(true)
    expect('error' in suggestBase(['--suggest', '--base', '--wait'])).toBe(true)
  })
})
