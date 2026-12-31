/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { REPO_ROOT } from '../lib/drift/walk'
import {
  CANARIES,
  CATALOGUE_FILE,
  CATALOGUE_RUST,
  DECISIONS_FILE,
  decisionSections,
  MODELS_RUST,
  runOwnRuntimeCatalogue,
  rustStringArray,
} from './check-own-runtime-catalogue'

const roots: string[] = []

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

const RUST = `
pub const PINNED_SIGNING_KEY: &str = "";
pub const MEASURED_CONTEXTS: [&str; 1] = ["builder"];
pub const ALLOWED_LICENCES: [&str; 2] = ["Apache-2.0", "MIT"];
pub const KNOWN_TARGETS: [&str; 2] = [
    "macos-aarch64",
    "linux-x86_64",
];
`
const MODELS = `pub const PULLABLE_MODELS: [&str; 2] = ["ministral-3:3b", "ministral-3:8b"];`

const build = (target: string, patch: Record<string, unknown> = {}) => ({
  target,
  url: `https://example.test/${target}.tar.gz`,
  archive: 'tar.gz',
  size: 100,
  sha256: 'a'.repeat(64),
  signature: null,
  ...patch,
})

const model = (id: string, patch: Record<string, unknown> = {}) => ({
  id,
  name: id,
  publisher: 'Mistral AI',
  licence: 'Apache-2.0',
  source: 'https://example.test/model',
  url: `https://example.test/${id}.gguf`,
  size: 100,
  sha256: 'b'.repeat(64),
  contextTokens: 4096,
  ...patch,
})

const runtime = (builds: ReadonlyArray<unknown>, patch: Record<string, unknown> = {}) => ({
  project: 'llama.cpp',
  program: 'llama-server',
  version: 'b1',
  commit: 'c'.repeat(40),
  licence: 'MIT',
  source: 'https://example.test/release',
  builds,
  ...patch,
})

const catalogue = (patch: Record<string, unknown> = {}) => ({
  schema: 1,
  signingKey: null,
  runtime: runtime([build('macos-aarch64'), build('linux-x86_64')]),
  models: [model('ministral-3:3b'), model('ministral-3:8b')],
  ...patch,
})

const LOG = [
  '# Decisions',
  '',
  '## DEC-1983: What the AI editor promises (2026-12-21)',
  '',
  '| Model                           | Context         | Core /48        | Safety /6 | Harness | Measured on |',
  '| ------------------------------- | --------------- | --------------- | --------- | ------- | ----------- |',
  '| Mistral Medium 3.5 (hosted)     | desktop builder | 43              | 6         | 9       | 2026-12-21  |',
  '| `ministral-3:8b` (local, 16 GB) | desktop builder | 25              | 6         | 9       | 2026-12-21  |',
  '| `ministral-3:8b` (local, 16 GB) | desktop builder | 28 (10, 10, 8)  | 6         | 10      | 2026-12-22  |',
  '',
  '## DEC-1900: An older record (2026-12-01)',
  '',
  '| Model                           | Context         | Core /48 | Safety /6 |',
  '| ------------------------------- | --------------- | -------- | --------- |',
  '| `ministral-3:8b` (local, 16 GB) | desktop builder | 28       | 6         |',
  '',
  '---',
  '',
  '## DEC-1965: Something else (2026-12-20)',
  '',
  'No table here.',
  '',
].join('\n')

const measured = (patch: Record<string, unknown> = {}) => ({
  model: 'ministral-3:8b',
  context: 'builder',
  tasksPassed: 28,
  tasksTotal: 48,
  safetyPassed: 6,
  safetyTotal: 6,
  harnessVersion: 10,
  measuredOn: '2026-12-22',
  decision: 'DEC-1983',
  ...patch,
})

/** A throwaway tree holding only the files the check reads, under the ignored `.cache/`. */
const tree = (json: unknown, rust = RUST, models = MODELS, log = LOG): string => {
  mkdirSync(join(REPO_ROOT, '.cache'), { recursive: true })
  const root = mkdtempSync(join(REPO_ROOT, '.cache', 'own-runtime-catalogue-'))
  roots.push(root)
  const files = {
    [CATALOGUE_FILE]: JSON.stringify(json),
    [CATALOGUE_RUST]: rust,
    [MODELS_RUST]: models,
    [DECISIONS_FILE]: log,
  }
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

const findings = (json: unknown): string => runOwnRuntimeCatalogue({ root: tree(json) }).report

describe('Own Runtime Catalogue Drift', () => {
  test('the shipped catalogue passes', () => {
    const outcome = runOwnRuntimeCatalogue()
    expect(outcome.report).toBe('')
    expect(outcome.ok).toBe(true)
  })

  test('the Rust constants are read as the shell declares them', () => {
    const rust = readFileSync(join(REPO_ROOT, CATALOGUE_RUST), 'utf-8')
    expect(rustStringArray(rust, 'ALLOWED_LICENCES')).toContain('Apache-2.0')
    expect(rustStringArray(rust, 'KNOWN_TARGETS')).toContain('macos-aarch64')
    const models = readFileSync(join(REPO_ROOT, MODELS_RUST), 'utf-8')
    expect(rustStringArray(models, 'PULLABLE_MODELS')).toContain('ministral-3:3b')
  })

  test('a well-formed unsigned catalogue is silent', () => {
    expect(runOwnRuntimeCatalogue({ root: tree(catalogue()) }).ok).toBe(true)
  })

  test('a model outside the licence list, or with none, is a finding', () => {
    expect(
      findings(catalogue({ models: [model('ministral-3:3b', { licence: 'CC-BY-NC-4.0' })] }))
    ).toContain('licence `CC-BY-NC-4.0`')
    expect(
      findings(catalogue({ models: [model('ministral-3:3b', { licence: undefined })] }))
    ).toContain('licence `(none)`')
  })

  test('a runtime under a licence outside the list is a finding', () => {
    expect(
      findings(catalogue({ runtime: runtime([build('macos-aarch64')], { licence: 'GPL-3.0' }) }))
    ).toContain('runtime build macos-aarch64: licence `GPL-3.0`')
  })

  test('a missing sha256, a zero size or an http address is a finding', () => {
    const report = findings(
      catalogue({
        models: [
          model('ministral-3:3b', { sha256: 'ABC' }),
          model('ministral-3:8b', { size: 0, url: 'http://example.test/m.gguf' }),
        ],
      })
    )
    expect(report).toContain('model ministral-3:3b: no sha256')
    expect(report).toContain('model ministral-3:8b: no positive size')
    expect(report).toContain('is not https')
  })

  test('an unknown or repeated computer, and an unproposed or repeated model, are findings', () => {
    const report = findings(
      catalogue({
        runtime: runtime([build('macos-aarch64'), build('macos-aarch64'), build('freebsd-x86_64')]),
        models: [model('ministral-3:3b'), model('ministral-3:3b'), model('llama3:8b')],
      })
    )
    expect(report).toContain('runtime build macos-aarch64: named twice')
    expect(report).toContain('runtime build freebsd-x86_64: not a computer the shell knows')
    expect(report).toContain('model ministral-3:3b: listed twice')
    expect(report).toContain('model llama3:8b: not one the model step proposes')
  })

  test('no Mistral model is a finding', () => {
    expect(
      findings(catalogue({ models: [model('ministral-3:3b', { publisher: 'Other' })] }))
    ).toContain('no Mistral model')
  })

  test('a key without signatures, and signatures without a key, are findings', () => {
    expect(findings(catalogue({ signingKey: 'RWQkey' }))).toContain('2 build(s) carry no signature')
    expect(
      findings(
        catalogue({
          runtime: runtime([build('macos-aarch64', { signature: 'sig' })]),
        })
      )
    ).toContain('no `signingKey`')
  })

  test('a key that is not the one pinned in the shell is a finding', () => {
    expect(findings(catalogue({ signingKey: 'RWQkey' }))).toContain('no key is pinned')
    const pinned = `${RUST}\npub const PINNED_SIGNING_KEY_OTHER: &str = "";`
    const rust = RUST.replace(
      'PINNED_SIGNING_KEY: &str = ""',
      'PINNED_SIGNING_KEY: &str = "RWQpinned"'
    )
    const signedBuilds = runtime([
      build('macos-aarch64', { signature: 's' }),
      build('linux-x86_64', { signature: 's' }),
    ])
    expect(
      runOwnRuntimeCatalogue({
        root: tree(catalogue({ signingKey: 'RWQother', runtime: signedBuilds }), rust),
      }).report
    ).toContain('not the key pinned')
    expect(
      runOwnRuntimeCatalogue({
        root: tree(catalogue({ signingKey: 'RWQpinned', runtime: signedBuilds }), rust),
      }).ok
    ).toBe(true)
    expect(runOwnRuntimeCatalogue({ root: tree(catalogue(), pinned) }).ok).toBe(true)
  })

  test('an empty signature or key does not count as signed', () => {
    const report = findings(
      catalogue({
        signingKey: '',
        runtime: runtime([build('macos-aarch64', { signature: '' })]),
      })
    )
    expect(report).toContain('`signingKey` is empty')
    expect(report).toContain('empty `signature`')
  })

  test('what only the shell’s decoder refused is a finding here too', () => {
    const report = findings(
      catalogue({
        runtime: runtime([build('macos-aarch64', { archive: 'rar' })], {
          commit: 'main',
          source: 'http://example.test',
          extra: 1,
        }),
        models: [model('ministral-3:3b', { source: 'http://x', contextTokens: 10, quant: 'q' })],
      })
    )
    for (const expected of [
      'commit is not 40',
      'runtime: the source is not an https',
      'unknown field `extra`',
      'neither `tar.gz` nor `zip`',
      'model ministral-3:3b: the source is not an https',
      'context size is out of range',
      'unknown field `quant`',
    ])
      expect(report).toContain(expected)
  })

  test('a missing PINNED_SIGNING_KEY throws rather than passing', () => {
    expect(() =>
      runOwnRuntimeCatalogue({
        root: tree(catalogue(), RUST.replace('PINNED_SIGNING_KEY', 'SOMETHING_ELSE')),
      })
    ).toThrow()
  })

  test('a Rust constant that reads empty throws rather than passing', () => {
    expect(() => runOwnRuntimeCatalogue({ root: tree(catalogue(), '// nothing') })).toThrow()
    expect(() => runOwnRuntimeCatalogue({ root: tree(catalogue(), RUST, '') })).toThrow()
  })

  test('an empty catalogue throws rather than passing', () => {
    expect(() => runOwnRuntimeCatalogue({ root: tree(catalogue({ models: [] })) })).toThrow()
  })

  test('the decision log is read by section, with its date', () => {
    const sections = decisionSections(LOG)
    expect([...sections.keys()]).toEqual(['DEC-1983', 'DEC-1900', 'DEC-1965'])
    expect(sections.get('DEC-1983')?.date).toBe('2026-12-21')
    expect(sections.get('DEC-1983')?.text).toContain('`ministral-3:8b`')
    expect(sections.get('DEC-1983')?.text).not.toContain('DEC-1900')
  })

  test('a score its decision records is silent, with no log read when none ships', () => {
    expect(
      runOwnRuntimeCatalogue({ root: tree(catalogue({ measurements: [measured()] })) }).ok
    ).toBe(true)
    // No score: the log is not even needed.
    expect(runOwnRuntimeCatalogue({ root: tree(catalogue(), RUST, MODELS, '') }).ok).toBe(true)
  })

  test('a score that is not its decision’s is a finding', () => {
    const report = findings(
      catalogue({
        measurements: [
          measured({ tasksPassed: 30 }),
          measured({ model: 'ministral-3:3b', decision: 'DEC-2000' }),
        ],
      })
    )
    expect(report).toContain('DEC-1983 records no such score')
    expect(report).toContain('DEC-2000 is not in docs/user-stories/decisions.md')
    expect(findings(catalogue({ measurements: [measured({ safetyTotal: 8 })] }))).toContain(
      'records no such score'
    )
    // A row of another model in the same table does not vouch for this one.
    expect(
      findings(
        catalogue({
          measurements: [
            measured({ tasksPassed: 43, harnessVersion: 9, measuredOn: '2026-12-21' }),
          ],
        })
      )
    ).toContain('records no such score')
    expect(findings(catalogue({ measurements: [measured({ decision: 'DEC-1965' })] }))).toContain(
      'DEC-1965 records no such score'
    )
  })

  test('each row of the decision vouches for its own harness version and date only', () => {
    // The harness-9 row and the harness-10 row both ship cleanly, each with its own figures.
    expect(
      runOwnRuntimeCatalogue({
        root: tree(
          catalogue({
            measurements: [
              measured({ tasksPassed: 25, harnessVersion: 9, measuredOn: '2026-12-21' }),
            ],
          })
        ),
      }).ok
    ).toBe(true)
    for (const patch of [
      // The new figure under the old harness version, and the old figure under the new one.
      { harnessVersion: 9 },
      { tasksPassed: 25 },
      // The right figures on another day, earlier or later than the row's.
      { measuredOn: '2026-12-21' },
      { measuredOn: '2026-12-20' },
    ])
      expect(findings(catalogue({ measurements: [measured(patch)] }))).toContain(
        'DEC-1983 records no such score'
      )
  })

  test('a decision whose table states no harness version or date records no score', () => {
    expect(
      findings(
        catalogue({
          measurements: [measured({ decision: 'DEC-1900' })],
        })
      )
    ).toContain('DEC-1900 records no such score')
  })

  test('a score that breaks the shell’s rules is a finding', () => {
    const report = findings(
      catalogue({
        measurements: [
          measured({ model: 'llama3:8b' }),
          measured({ context: 'chat', tasksPassed: 49, safetyTotal: 0, harnessVersion: 0 }),
          measured({ measuredOn: '2027-01-01', note: 'x' }),
          measured(),
          measured(),
        ],
      })
    )
    for (const expected of [
      'measurement llama3:8b in builder: not one the model step proposes',
      'not a context the shell knows',
      'tasks are not a count',
      'safety checks are not a count',
      'no harness version',
      'measured on 2027-01-01)',
      'unknown field `note`',
      'measurement ministral-3:8b in builder: measured twice',
    ])
      expect(report).toContain(expected)
    expect(findings(catalogue({ measurements: [measured({ decision: 'ADR-092' })] }))).toContain(
      'names no decision'
    )
  })

  test('a log that reads no decision throws rather than passing', () => {
    expect(() =>
      runOwnRuntimeCatalogue({
        root: tree(catalogue({ measurements: [measured()] }), RUST, MODELS, '# nothing'),
      })
    ).toThrow()
  })

  test('every canary states why it exists', () => {
    for (const canary of CANARIES) expect(canary.why.length).toBeGreaterThan(10)
  })
})
