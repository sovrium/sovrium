/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import {
  AUDIT_SCOPES,
  CARGO_AUDIT_ABSENT_SENTINEL,
  expiredAuditIgnoreEntries,
  judgeAuditReport,
  judgeCargoAuditReport,
  parseAuditIgnoreEntries,
  runDependencyAudit,
} from './dependency-audit'
import { CommandService, CommandSpawnError } from './effect/command-service'
import { FileNotFoundError, FileSystemService } from './effect/file-system-service'
import { LoggerService } from './effect/logger-service'
import { loadAwareBudget } from './load-aware-budget'
import type { AuditScope } from './dependency-audit'
import type { CommandOptions } from './effect/command-service'

const FILE = [
  '# comment',
  '',
  'GHSA-aaaa expires: 2026-12-31',
  'GHSA-bbbb',
  'GHSA-cccc expires: 2026-10-07',
].join('\n')

describe('parseAuditIgnoreEntries', () => {
  test('reads the id, the optional date and the line, skipping comments and blanks', () => {
    expect(parseAuditIgnoreEntries(FILE)).toEqual([
      { id: 'GHSA-aaaa', expires: '2026-12-31', line: 3 },
      { id: 'GHSA-bbbb', expires: undefined, line: 4 },
      { id: 'GHSA-cccc', expires: '2026-10-07', line: 5 },
    ])
  })
})

describe('expiredAuditIgnoreEntries', () => {
  test('an entry with no date and one dated today or earlier both fail', () => {
    expect(expiredAuditIgnoreEntries(parseAuditIgnoreEntries(FILE), '2026-10-07')).toEqual([
      '.audit-ignore:4 GHSA-bbbb carries no `expires: YYYY-MM-DD`',
      '.audit-ignore:5 GHSA-cccc expired on 2026-10-07',
    ])
  })

  test('a future date passes', () => {
    expect(expiredAuditIgnoreEntries(parseAuditIgnoreEntries(FILE), '2026-01-01')).toEqual([
      '.audit-ignore:4 GHSA-bbbb carries no `expires: YYYY-MM-DD`',
    ])
  })
})

const REPO_ROOT = join(import.meta.dir, '..', '..')

test('every committed tolerance in every scope carries an expiry date', () => {
  for (const scope of AUDIT_SCOPES) {
    const path = join(REPO_ROOT, scope.ignoreFile)
    if (!existsSync(path)) continue
    expect(
      parseAuditIgnoreEntries(readFileSync(path, 'utf8')).filter((e) => e.expires === undefined)
    ).toEqual([])
  }
})

describe('AUDIT_SCOPES', () => {
  test('audits the desktop shell lockfile with its own sibling baseline', () => {
    expect(AUDIT_SCOPES.map((s) => s.name)).toEqual(['root', 'desktop', 'desktop-rust'])
    const desktop = AUDIT_SCOPES.find((s) => s.name === 'desktop')
    expect(desktop).toEqual({
      name: 'desktop',
      cwd: 'desktop',
      lockfile: 'desktop/bun.lock',
      ignoreFile: 'desktop/.audit-ignore',
      scanner: 'bun-audit',
    })
  })

  test('audits the desktop Rust lockfile with cargo-audit and its own baseline', () => {
    expect(AUDIT_SCOPES.find((s) => s.name === 'desktop-rust')).toEqual({
      name: 'desktop-rust',
      cwd: 'desktop/src-tauri',
      lockfile: 'desktop/src-tauri/Cargo.lock',
      ignoreFile: 'desktop/src-tauri/.audit-ignore',
      scanner: 'cargo-audit',
    })
  })

  test('every scope lockfile is committed — a missing one would audit a parent tree', () => {
    for (const scope of AUDIT_SCOPES) expect(existsSync(join(REPO_ROOT, scope.lockfile))).toBe(true)
  })
})

const DESKTOP: AuditScope = {
  name: 'desktop',
  cwd: 'desktop',
  lockfile: 'desktop/bun.lock',
  ignoreFile: 'desktop/.audit-ignore',
  scanner: 'bun-audit',
}

const RUST: AuditScope = {
  name: 'desktop-rust',
  cwd: 'desktop/src-tauri',
  lockfile: 'desktop/src-tauri/Cargo.lock',
  ignoreFile: 'desktop/src-tauri/.audit-ignore',
  scanner: 'cargo-audit',
}

/** A `cargo audit --json` report, in the shape cargo-audit prints. */
const cargoReport = (ids: readonly string[], unmaintained = 0) =>
  JSON.stringify({
    database: { 'advisory-count': 900 },
    lockfile: { 'dependency-count': 500 },
    vulnerabilities: {
      found: ids.length > 0,
      count: ids.length,
      list: ids.map((id) => ({
        advisory: { id, package: 'zip', title: `${id} title`, cvss: null },
        package: { name: 'zip', version: '2.4.2' },
      })),
    },
    warnings: { unmaintained: Array.from({ length: unmaintained }, () => ({})) },
  })

const advisory = (ghsa: string) => ({
  url: `https://github.com/advisories/${ghsa}`,
  severity: 'high',
  title: `${ghsa} title`,
})

describe('judgeAuditReport', () => {
  test('an advisory not in the desktop baseline turns the desktop scope red', () => {
    const outcome = judgeAuditReport(
      DESKTOP,
      new Set(),
      JSON.stringify({ vite: [advisory('GHSA-new1')] }),
      10
    )
    expect(outcome.kind).toBe('failed')
    if (outcome.kind !== 'failed') return
    expect(outcome.error).toBe('[desktop] 1 unbaselined advisory')
    expect(outcome.lines[0]).toStartWith('Dependency Audit [desktop]: failed')
    expect(outcome.lines).toContain('high: vite — GHSA-new1 title (GHSA-new1)')
  })

  test('a baselined advisory passes and the census counts it', () => {
    const outcome = judgeAuditReport(
      DESKTOP,
      new Set(['GHSA-new1', 'GHSA-gone']),
      `noise\n${JSON.stringify({ vite: [advisory('GHSA-new1')] })}`,
      10
    )
    expect(outcome.kind).toBe('passed')
    if (outcome.kind !== 'passed') return
    expect(outcome.line).toContain(
      '1 advisory reported, 1 matched desktop/.audit-ignore; 1 of 2 baseline entries matched nothing'
    )
  })

  test('both fail-open lines keep the substrings CI greps for, under the scope label', () => {
    const none = judgeAuditReport(DESKTOP, new Set(), 'registry down', 10)
    const bad = judgeAuditReport(DESKTOP, new Set(), '{not json', 10)
    expect(none.kind).toBe('skipped')
    expect(bad.kind).toBe('skipped')
    if (none.kind !== 'skipped' || bad.kind !== 'skipped') return
    // The exact regex of `.github/workflows/ci.yml` step "Dependency audit".
    const ciGrep = /no parsable audit output|could not parse audit output/
    expect(none.line).toMatch(ciGrep)
    expect(bad.line).toMatch(ciGrep)
    expect(none.line).toStartWith('Dependency Audit [desktop]: ')
  })
})

describe('judgeCargoAuditReport', () => {
  test('a RustSec advisory not in the Rust baseline turns the scope red, naming crate and id', () => {
    const outcome = judgeCargoAuditReport(RUST, new Set(), cargoReport(['RUSTSEC-2099-0001']), 10)
    expect(outcome.kind).toBe('failed')
    if (outcome.kind !== 'failed') return
    expect(outcome.error).toBe('[desktop-rust] 1 unbaselined advisory')
    expect(outcome.lines).toContain(
      'unrated: zip@2.4.2 — RUSTSEC-2099-0001 title (RUSTSEC-2099-0001)'
    )
  })

  test('a baselined advisory passes and is counted; warnings are counted, never judged', () => {
    const outcome = judgeCargoAuditReport(
      RUST,
      new Set(['RUSTSEC-2099-0001']),
      cargoReport(['RUSTSEC-2099-0001'], 3),
      10
    )
    expect(outcome.kind).toBe('passed')
    if (outcome.kind !== 'passed') return
    expect(outcome.line).toContain('1 advisory reported, 1 matched desktop/src-tauri/.audit-ignore')
    expect(outcome.line).toContain('informational, not judged: 3 unmaintained warning(s)')
  })

  test('an unreachable advisory database is the ordinary skip CI already fails on', () => {
    const outcome = judgeCargoAuditReport(RUST, new Set(), 'error: fetching advisory db', 10)
    expect(outcome.kind).toBe('skipped')
    if (outcome.kind !== 'skipped') return
    expect(outcome.line).toMatch(/no parsable audit output|could not parse audit output/)
  })
})

// ---------------------------------------------------------------------------
// End to end through `runDependencyAudit`, with recording stand-ins: proves the
// desktop scope is actually SPAWNED in `desktop/` and that its red reaches the
// gate's result, which the pure tests above cannot.
// ---------------------------------------------------------------------------

interface Fixture {
  readonly files: Record<string, string>
  readonly reports: Record<string, string>
  /** Whether `cargo audit --version` answers. Defaults to installed. */
  readonly cargoAudit?: boolean
}

const runWith = async (fixture: Fixture) => {
  const spawns: Array<string | undefined> = []
  const lines: string[] = []
  const unused = () => Effect.die('not used by the audit')
  const commands = Layer.succeed(
    CommandService,
    CommandService.of({
      spawn: (argv: readonly string[], options?: CommandOptions) => {
        if (argv.includes('--version')) {
          return Effect.succeed({
            exitCode: fixture.cargoAudit === false ? 101 : 0,
            stdout: '',
            stderr: '',
            duration: 0,
            signal: null,
          })
        }
        spawns.push(options?.cwd)
        return Effect.succeed({
          exitCode: 0,
          stdout: fixture.reports[options?.cwd ?? '.'] ?? '{}',
          stderr: '',
          duration: 0,
          signal: null,
        })
      },
      exec: () => Effect.fail(new CommandSpawnError({ command: 'exec' })),
      start: () => Effect.fail(new CommandSpawnError({ command: 'start' })),
      parallel: (commands) => Effect.all(commands),
      withGitHubOutput: () => Effect.fail(new CommandSpawnError({ command: 'withGitHubOutput' })),
    })
  )
  const files = Layer.succeed(
    FileSystemService,
    FileSystemService.of({
      readFile: (path: string) => {
        const content = fixture.files[path]
        return content === undefined
          ? Effect.fail(new FileNotFoundError({ path }))
          : Effect.succeed(content)
      },
      exists: (path: string) => Effect.succeed(path in fixture.files),
      writeFile: unused,
      mkdir: unused,
      glob: unused,
      format: unused,
      writeFormatted: unused,
    })
  )
  const record = (_tag: string, message: string) => Effect.sync(() => void lines.push(message))
  const logger = Layer.succeed(
    LoggerService,
    LoggerService.of({
      opening: () => Effect.void,
      info: () => Effect.void,
      warn: () => Effect.void,
      error: () => Effect.void,
      success: () => Effect.void,
      progress: () => Effect.void,
      journal: record,
      journalWarning: record,
      journalError: record,
      annotation: () => Effect.void,
    })
  )
  const result = await Effect.runPromise(
    runDependencyAudit(loadAwareBudget(1000, { load1: 0, cores: 1 })).pipe(
      Effect.provide(Layer.mergeAll(commands, files, logger))
    )
  )
  return { result, spawns, log: lines.join('\n') }
}

const LOCKFILES = { 'bun.lock': '', 'desktop/bun.lock': '', 'desktop/src-tauri/Cargo.lock': '' }

describe('runDependencyAudit across scopes', () => {
  test('audits the root, then desktop/ in its own directory', async () => {
    const { result, spawns, log } = await runWith({ files: LOCKFILES, reports: {} })
    expect(result.success).toBe(true)
    expect(spawns).toEqual([undefined, 'desktop', 'desktop/src-tauri'])
    expect(log).toContain('Dependency Audit [root]: passed')
    expect(log).toContain('Dependency Audit [desktop]: passed')
    expect(log).toContain('Dependency Audit [desktop-rust]: passed')
  })

  test('an advisory in desktop/ that only the ROOT baseline lists is still red', async () => {
    const { result, log } = await runWith({
      files: { ...LOCKFILES, '.audit-ignore': 'GHSA-both expires: 2999-01-01' },
      reports: { desktop: JSON.stringify({ vite: [advisory('GHSA-both')] }) },
    })
    expect(result.success).toBe(false)
    expect(result.error).toBe('[desktop] 1 unbaselined advisory')
    expect(log).toContain('Dependency Audit [root]: passed')
  })

  test('the desktop baseline tolerates its own advisory', async () => {
    const { result } = await runWith({
      files: { ...LOCKFILES, 'desktop/.audit-ignore': 'GHSA-d expires: 2999-01-01' },
      reports: { desktop: JSON.stringify({ vite: [advisory('GHSA-d')] }) },
    })
    expect(result.success).toBe(true)
  })

  test('an expired desktop tolerance fails before any audit runs', async () => {
    const { result, log } = await runWith({
      files: { ...LOCKFILES, 'desktop/.audit-ignore': 'GHSA-d expires: 2000-01-01' },
      reports: {},
    })
    expect(result.success).toBe(false)
    expect(log).toContain('desktop/.audit-ignore:1 GHSA-d expired on 2000-01-01')
  })

  test('a missing desktop lockfile is red, not an audit of the parent tree', async () => {
    const { result, spawns } = await runWith({
      files: { 'bun.lock': '', 'desktop/src-tauri/Cargo.lock': '' },
      reports: {},
    })
    expect(result.success).toBe(false)
    expect(result.error).toBe('[desktop] no lockfile')
    expect(spawns).toEqual([undefined, 'desktop/src-tauri'])
  })

  test('a desktop skip is still visible to the CI grep while the result stays green', async () => {
    const { result, log } = await runWith({ files: LOCKFILES, reports: { desktop: 'offline' } })
    expect(result.success).toBe(true)
    expect(log).toMatch(/Dependency Audit \[desktop\]: no parsable audit output/)
  })
})

describe('the desktop-rust scope through runDependencyAudit', () => {
  test('a RustSec advisory missing from the Rust baseline fails the gate', async () => {
    const { result, log } = await runWith({
      files: LOCKFILES,
      reports: { 'desktop/src-tauri': cargoReport(['RUSTSEC-2099-0001']) },
    })
    expect(result.success).toBe(false)
    expect(result.error).toBe('[desktop-rust] 1 unbaselined advisory')
    expect(log).toContain('RUSTSEC-2099-0001')
  })

  test('a baselined advisory with a future expiry passes', async () => {
    const { result } = await runWith({
      files: {
        ...LOCKFILES,
        'desktop/src-tauri/.audit-ignore': 'RUSTSEC-2099-0001 expires: 2999-01-01',
      },
      reports: { 'desktop/src-tauri': cargoReport(['RUSTSEC-2099-0001']) },
    })
    expect(result.success).toBe(true)
  })

  test('without cargo-audit the scope says it audited nothing, scans nothing, and stays green', async () => {
    const { result, spawns, log } = await runWith({
      files: LOCKFILES,
      reports: {},
      cargoAudit: false,
    })
    expect(result.success).toBe(true)
    expect(spawns).toEqual([undefined, 'desktop'])
    expect(log).toContain(`Dependency Audit [desktop-rust]: ${CARGO_AUDIT_ABSENT_SENTINEL}`)
    // Never one of the two strings CI already fails on: runners without the
    // scanner must stay green until they carry it.
    expect(log).not.toMatch(/Dependency Audit \[desktop-rust\]: (no parsable|could not parse)/)
  })

  test('an expired Rust tolerance fails even without cargo-audit', async () => {
    const { result, log } = await runWith({
      files: {
        ...LOCKFILES,
        'desktop/src-tauri/.audit-ignore': 'RUSTSEC-2000-0001 expires: 2000-01-01',
      },
      reports: {},
      cargoAudit: false,
    })
    expect(result.success).toBe(false)
    expect(log).toContain(
      'desktop/src-tauri/.audit-ignore:1 RUSTSEC-2000-0001 expired on 2000-01-01'
    )
  })
})
