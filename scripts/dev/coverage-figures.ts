#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run coverage:figures <path>`: the figures of every coverage record under a
 * path, recomputed from its rows, and with `--check` everything the method refuses.
 *
 *     bun run coverage:figures <notes folder>            # every record
 *     bun run coverage:figures <notes folder>/crm/coverage.md
 *     bun run coverage:figures <notes folder> --check    # refusals too
 *
 * The path is a `coverage.md`, a `library.md`, or a directory holding them; a relative one
 * starts from this repository's root, where `bun run` runs. The records are working notes,
 * never files of this tree, which is why this takes a path and is a command, not a drift
 * gate: a gate here would have nothing to read, and would say so by passing.
 *
 * What a record cites as evidence (a spec id, a schema file, a file of the template) is
 * looked up in the engine repository this command belongs to, as its tree stands: under the
 * template named like the record's folder, or the one its header's `Graded template` names.
 *
 * Exit codes: 0 printed (and nothing refused, with --check), 1 refused or a table that does
 * not read, 2 bad arguments or nothing to read. With --check a broken instrument throws: a canary record is judged
 * first, and the spec walk is held to a floor.
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import {
  COVERAGE_COLUMNS,
  coverageFigures,
  lastAudited,
  readCoverageRecord,
  type CoverageRecord,
} from '../lib/coverage-record'
import { runCanaries, type Canary } from '../lib/drift/canaries'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import { markdownTable } from '../lib/markdown-table'
import { MIN_TITLED_TESTS, readSpecIndex, type SpecIndex } from '../lib/spec-index'
import { templateSpecDirs } from '../lib/template-names'
import { TEMPLATE_VENDORS_FILE, parseTemplateVendors } from '../lib/template-vendors'
import { coverageViolations, libraryViolations, type CoverageCheckContext } from './coverage-check'

export const USAGE =
  'Usage: bun run coverage:figures <coverage.md | library.md | directory of them> [--check]'

/** The row counts the method asks an inventory to stay within. A note, not a refusal. */
const ROW_GUIDANCE = { min: 40, max: 150 } as const

const COVERAGE_FILE = 'coverage.md'
const LIBRARY_FILE = 'library.md'

// =============================================================================
// The read-out
// =============================================================================

const statusLine = (slug: string, record: CoverageRecord): string => {
  const count = record.features.length
  const guidance =
    !record.draft && (count < ROW_GUIDANCE.min || count > ROW_GUIDANCE.max)
      ? ` (the method asks for ${ROW_GUIDANCE.min} to ${ROW_GUIDANCE.max})`
      : ''
  return `${slug}: ${record.draft ? 'draft' : 'final'}, ${count} feature(s)${guidance}, last audited ${lastAudited(record) ?? 'never'}`
}

/** One record as the terminal prints it: its status, then the figures block to paste. Pure. */
export const renderRecord = (slug: string, record: CoverageRecord): string =>
  [
    statusLine(slug, record),
    '',
    markdownTable(
      COVERAGE_COLUMNS.figures,
      coverageFigures(record).map((figure) =>
        COVERAGE_COLUMNS.figures.map((column) => figure[column])
      )
    ),
  ].join('\n')

// =============================================================================
// Canaries
// =============================================================================

const CANARY_SPECS: SpecIndex = {
  titled: new Map([
    ['CANARY-GREEN-001', 'green'],
    ['CANARY-FIXME-001', 'fixme'],
  ]),
  mentioned: new Set(),
}

const CANARY_CONTEXT: CoverageCheckContext = {
  slug: 'canary',
  specs: CANARY_SPECS,
  vendors: [],
  exists: () => true,
  specDirsOf: (slug) => [slug],
}

const block = (name: keyof typeof COVERAGE_COLUMNS, rows: readonly (readonly string[])[]): string =>
  [
    `<!-- coverage:${name}:start -->`,
    markdownTable(COVERAGE_COLUMNS[name], rows),
    `<!-- coverage:${name}:end -->`,
  ].join('\n')

/** The smallest record that holds, with a cell of its two features open to breaking. */
const canaryRecord = (weight: string, evidence: string, promise = CANARY_PROMISE): string =>
  [
    block('tools', [
      ['tool-a', 'Alphatool', 'yes'],
      ['tool-b', 'Betatool', 'no'],
      ['tool-c', 'Gammatool', 'no'],
    ]),
    block('sources', [
      ['S1', 'tool-a', 'https://a.example/', '2026-01-01'],
      ['S2', 'tool-b', 'https://b.example/', '2026-01-01'],
    ]),
    block('problems', [['P1', 'A thing is forgotten', 'tool-a', 'often']]),
    block(
      'jobs',
      [1, 2, 3, 4, 5].map((n) => [`J${n}`, `Do thing ${n}`, 'Y', 'CANARY-GREEN-001'])
    ),
    block('features', [
      [
        'DAT-01',
        'A list of things',
        'J1',
        'tool-a tool-b',
        'S1 S2',
        'P1',
        weight,
        'shared',
        'F',
        'Y',
        'tool-a',
        evidence,
        '—',
      ],
      [
        'OPS-01',
        'A thing left out',
        '—',
        'tool-a',
        'S1',
        '—',
        '—',
        'out',
        '—',
        '—',
        '—',
        '—',
        promise,
      ],
    ]),
    block('figures', [
      ['Engine coverage', '100%', '4 / 4', 'F 1 · P 0 · N 0'],
      ['Template coverage', '100%', '4 / 4', 'Y 1 · P 0 · N 0 · host 0'],
      ['Core jobs', '100%', '5 / 5', '—'],
      ['Problems answered', '100%', '1 / 1', '—'],
      ['Import carry', '100%', '1 / 1', 'tool-a 1/1'],
      [
        'Out of scope',
        '1',
        '1 / 2',
        'builder 0 · catalogue 0 · workspaces 0 · sync 0 · trash 0 · hosting 0 · promise 1',
      ],
    ]),
  ].join('\n\n')

const CANARY_PROMISE = 'out-of-scope:promise; PROMISE-1: instead, a step by hand'
const CANARY_EVIDENCE = 'CANARY-GREEN-001 src/templates/canary/app.yaml'

export const COVERAGE_CANARIES: readonly Canary<string>[] = [
  {
    name: 'a record that holds',
    input: canaryRecord('4', CANARY_EVIDENCE),
    expect: 'silent',
    why: 'the check refuses a correct record, so none of its refusals means anything.',
  },
  {
    name: 'a weight its tools do not give',
    input: canaryRecord('3', CANARY_EVIDENCE),
    expect: 'flag',
    why: 'weights are no longer recomputed, so a score could be written by hand.',
  },
  {
    name: 'evidence that is a test.fixme',
    input: canaryRecord('4', `CANARY-FIXME-001 ${CANARY_EVIDENCE}`),
    expect: 'flag',
    why: 'the spec index is no longer read, so a feature could rest on a test that does not run.',
  },
  {
    name: 'a promise nobody decided',
    input: canaryRecord('4', CANARY_EVIDENCE, 'out-of-scope:promise; a step by hand'),
    expect: 'flag',
    why: 'a feature leaves the score by a word, with no written decision behind it.',
  },
]

// =============================================================================
// The command
// =============================================================================

/** Every coverage record and library index at a path; `[]` when there is none. */
const recordFiles = (path: string): readonly string[] =>
  statSync(path).isDirectory()
    ? walkSync({ root: path })
        .filter((file) => [COVERAGE_FILE, LIBRARY_FILE].includes(basename(file)))
        .toSorted()
    : [path]

const isLibrary = (file: string): boolean => basename(file) === LIBRARY_FILE

/** The engine tree a record's evidence is looked up in; throws when it cannot be read. */
const engineContext = (): Omit<CoverageCheckContext, 'slug'> => {
  const specs = readSpecIndex()
  if (specs.titled.size < MIN_TITLED_TESTS) {
    throw new Error(
      `coverage:figures: the spec walk found ${specs.titled.size} titled test(s), under ${MIN_TITLED_TESTS}: ` +
        'it is not reading specs/, so no evidence can be judged'
    )
  }
  const { vendors } = parseTemplateVendors(
    readFileSync(join(REPO_ROOT, TEMPLATE_VENDORS_FILE), 'utf8')
  )
  return {
    specs,
    vendors,
    exists: (path) => existsSync(join(REPO_ROOT, path)),
    specDirsOf: (slug) => templateSpecDirs(slug).map((dir) => basename(dir)),
  }
}

/** The coverage record of a template, beside the library index, or `undefined`. */
const recordBeside =
  (libraryFile: string) =>
  (slug: string): CoverageRecord | undefined => {
    const file = join(dirname(libraryFile), slug, COVERAGE_FILE)
    return existsSync(file) ? readCoverageRecord(readFileSync(file, 'utf8')) : undefined
  }

/** Run the command; returns its exit code. */
export const runCoverageFigures = (
  argv: readonly string[],
  print: (text: string) => void
): number => {
  const check = argv.includes('--check')
  const rest = argv.filter((arg) => arg !== '--check')
  const [typed, ...extra] = rest
  if (typed === undefined || extra.length > 0 || typed.startsWith('--')) {
    print(USAGE)
    return 2
  }
  const path = resolve(typed)
  const files = existsSync(path) ? recordFiles(path) : []
  if (files.length === 0) {
    print(`coverage:figures: no ${COVERAGE_FILE} or ${LIBRARY_FILE} at ${path}`)
    return 2
  }

  if (check) {
    runCanaries(
      'coverage:figures',
      COVERAGE_CANARIES,
      (source) => coverageViolations(readCoverageRecord(source), CANARY_CONTEXT).length > 0
    )
  }
  const engine = check ? engineContext() : undefined

  const refused = files.map((file) => {
    const source = readFileSync(file, 'utf8')
    const slug = basename(dirname(file))
    const record = isLibrary(file) ? undefined : readCoverageRecord(source)
    if (record !== undefined) {
      print(
        record.errors.length === 0
          ? `${renderRecord(slug, record)}\n`
          : `${slug}: not readable, no figure computed\n${record.errors.map((error) => `  - ${error}`).join('\n')}\n`
      )
    }
    if (engine === undefined) return record === undefined ? 0 : record.errors.length
    const violations =
      record === undefined
        ? libraryViolations(source, recordBeside(file))
        : coverageViolations(record, { slug, ...engine })
    print(
      violations.length === 0
        ? `${file}: nothing refused\n`
        : [`${file}: ${violations.length} refused`, ...violations.map((v) => `  - ${v}`), ''].join(
            '\n'
          )
    )
    return violations.length
  })
  if (engine === undefined && files.every(isLibrary)) {
    print(`${LIBRARY_FILE} has no figure of its own: add --check to check it`)
  }
  return refused.some((count) => count > 0) ? 1 : 0
}

if (import.meta.main) {
  process.exit(runCoverageFigures(process.argv.slice(2), (text) => console.log(text)))
}
