/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Optional Resource Catalogue: every row `sovrium add` can install is pinned
 * the way a dependency is, and carries a licence Sovrium may recommend.
 *
 * The catalogue (`OPTIONAL_RESOURCES` in the module {@link CATALOGUE_MODULE}
 * names) is data the binary ships: each row is a third-party tool a person's AI
 * fetches from its publisher. A row that loses its pin installs whatever the
 * publisher ships next, under whatever licence, and a row whose licence nobody
 * chose puts Sovrium's name on terms nobody read. For every row:
 *
 *   - `licence` is one of the SPDX ids in {@link LICENCES_FILE}, the one list,
 *     extended with a date and a reason;
 *   - an `mcp` row launches through `npx` or `bunx` one package named at an
 *     exact version (`name@1.2.3`, scoped or not): never `@latest`, a range, a
 *     tag or a bare name;
 *   - a `skill` row names an `https` archive whose path carries a release
 *     version (never `/latest/`, a branch archive or `refs/heads/`), and a
 *     64-hex lowercase sha256 fingerprint.
 *
 * ENFORCING, no baseline and no ignore list. It reads files only and never
 * touches the network: whether the sha256 matches the archive, and whether the
 * publisher's licence at the pin is the one stated, stay a review item of the
 * commit that moves a pin (the catalogue's own header says so). Contract: the
 * `Optional Resource Catalogue` paragraph of
 * `docs/architecture/quality-gates.md`.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-optional-resource-catalogue'

/** The catalogue, repository-relative. Imported for real, never parsed. */
export const CATALOGUE_MODULE = 'src/cli/commands/add-catalogue.ts'
/** The allowed licences, repository-relative. */
export const LICENCES_FILE = 'scripts/baselines/optional-resource-licences.json'

/** The launchers an `mcp` row may name; each takes the package as its first non-flag argument. */
const PACKAGE_LAUNCHERS: ReadonlySet<string> = new Set(['npx', 'bunx'])

/** `name@1.2.3` or `@scope/name@1.2.3-rc.1`: an exact version, nothing else. */
const EXACT_PACKAGE_PIN =
  /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*@\d+\.\d+\.\d+(?:-[0-9a-z.-]+)?$/u

const SHA256 = /^[0-9a-f]{64}$/u

/** A path segment carrying a release version, such as `v5.0.0` or `skill-v4.13.19`. */
const VERSION_IN_PATH = /\d+\.\d+(?:\.\d+)?/u

/** Archive addresses that follow a moving target. */
const MOVING_ARCHIVE = /\/latest\/|refs\/heads\/|\/archive\/(?:main|master|HEAD)\b/u

// =============================================================================
// The judgement (pure; the canaries run through it)
// =============================================================================

/** One catalogue row, reduced to what the judgement reads. */
export interface CatalogueRow {
  readonly id: string
  readonly kind: string
  readonly licence: string
  /** `mcp`: the server entry. */
  readonly command?: string
  readonly args?: ReadonlyArray<string>
  /** `skill`: the archive. */
  readonly url?: string
  readonly sha256?: string
}

const mcpFindings = (row: CatalogueRow): ReadonlyArray<string> => {
  const command = row.command ?? ''
  if (!PACKAGE_LAUNCHERS.has(command)) {
    return [
      `${row.id}: launches with \`${command}\`, which this check cannot read a pin from (allowed: ${[...PACKAGE_LAUNCHERS].join(', ')})`,
    ]
  }
  const spec = (row.args ?? []).find((arg) => !arg.startsWith('-'))
  if (spec === undefined) return [`${row.id}: names no package for \`${command}\` to run`]
  return EXACT_PACKAGE_PIN.test(spec)
    ? []
    : [`${row.id}: \`${spec}\` is not pinned to an exact version (\`name@1.2.3\`)`]
}

const skillFindings = (row: CatalogueRow): ReadonlyArray<string> => {
  const url = row.url ?? ''
  return [
    ...(url.startsWith('https://') ? [] : [`${row.id}: the archive \`${url}\` is not https`]),
    ...(MOVING_ARCHIVE.test(url) || !VERSION_IN_PATH.test(new URL(url, 'https://x/').pathname)
      ? [`${row.id}: the archive \`${url}\` is not pinned to one release`]
      : []),
    ...(SHA256.test(row.sha256 ?? '')
      ? []
      : [`${row.id}: the archive has no sha256 fingerprint (64 lowercase hex)`]),
  ]
}

/** Every reason the rows break the catalogue's rules, one line each. */
export const catalogueFindings = (
  rows: ReadonlyArray<CatalogueRow>,
  licences: ReadonlySet<string>
): ReadonlyArray<string> =>
  rows.flatMap((row) => [
    ...(licences.has(row.licence)
      ? []
      : [
          `${row.id}: licence \`${row.licence}\` is not in ${LICENCES_FILE} (${[...licences].join(', ')})`,
        ]),
    ...(row.kind === 'mcp'
      ? mcpFindings(row)
      : row.kind === 'skill'
        ? skillFindings(row)
        : [`${row.id}: unknown kind \`${row.kind}\`, so nothing about its pin was checked`]),
  ])

const CANARY_LICENCES: ReadonlySet<string> = new Set(['MIT'])
const GOOD_MCP: CatalogueRow = {
  id: 'm',
  kind: 'mcp',
  licence: 'MIT',
  command: 'npx',
  args: ['-y', '@scope/server@1.2.3'],
}
const GOOD_SKILL: CatalogueRow = {
  id: 's',
  kind: 'skill',
  licence: 'MIT',
  url: 'https://example.test/archive/refs/tags/v5.0.0.zip',
  sha256: 'a'.repeat(64),
}

export const CANARIES: ReadonlyArray<Canary<ReadonlyArray<CatalogueRow>>> = [
  {
    name: 'a pinned mcp row and a pinned skill row',
    input: [GOOD_MCP, GOOD_SKILL],
    expect: 'silent',
    why: 'the check flags every row, so a red run says nothing about the row that broke.',
  },
  {
    name: 'an mcp row at @latest',
    input: [{ ...GOOD_MCP, args: ['-y', '@scope/server@latest'] }],
    expect: 'flag',
    why: 'a server that installs whatever its publisher ships next would pass.',
  },
  {
    name: 'an mcp row with a range',
    input: [{ ...GOOD_MCP, args: ['server@^1.2.3'] }],
    expect: 'flag',
    why: 'a version range reads as a pin.',
  },
  {
    name: 'a skill row without a fingerprint',
    input: [{ ...GOOD_SKILL, sha256: '' }],
    expect: 'flag',
    why: 'an archive written to disk unverified would pass.',
  },
  {
    name: 'a skill row on a branch archive',
    input: [{ ...GOOD_SKILL, url: 'https://example.test/archive/refs/heads/main.zip' }],
    expect: 'flag',
    why: 'an archive that changes under its fingerprint would pass (and fail every install).',
  },
  {
    name: 'a row under a licence nobody allowed',
    input: [{ ...GOOD_SKILL, licence: 'GPL-3.0-only' }],
    expect: 'flag',
    why: 'the licence list stops being read, and any terms ship under Sovrium’s recommendation.',
  },
]

// =============================================================================
// Reading the tree
// =============================================================================

const asRecord = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined

/** One raw catalogue row, reduced; a missing field reads as absent, never as a default. */
const toRow = (raw: unknown): CatalogueRow => {
  const record = asRecord(raw)
  const install = asRecord(record['install'])
  const server = asRecord(install['server'])
  const { args } = server
  return {
    id: asString(record['id']) ?? '(no id)',
    kind: asString(record['kind']) ?? '(no kind)',
    licence: asString(record['licence']) ?? '(none)',
    command: asString(server['command']),
    args: Array.isArray(args) ? args.map(String) : undefined,
    url: asString(install['url']),
    sha256: asString(install['sha256']),
  }
}

const readRows = async (root: string): Promise<ReadonlyArray<CatalogueRow>> => {
  const path = join(root, CATALOGUE_MODULE)
  if (!existsSync(path)) throw new Error(`${CHECK}: ${CATALOGUE_MODULE} does not exist`)
  const rows = asRecord((await import(path)) as unknown)['OPTIONAL_RESOURCES']
  if (!Array.isArray(rows)) {
    throw new TypeError(`${CHECK}: ${CATALOGUE_MODULE} no longer exports OPTIONAL_RESOURCES`)
  }
  return rows.map(toRow)
}

const readLicences = (root: string): ReadonlySet<string> => {
  const path = join(root, LICENCES_FILE)
  if (!existsSync(path)) throw new Error(`${CHECK}: ${LICENCES_FILE} does not exist`)
  const list = asRecord(JSON.parse(readFileSync(path, 'utf-8')) as unknown)['licences']
  if (!Array.isArray(list))
    throw new TypeError(`${CHECK}: ${LICENCES_FILE} has no \`licences\` list`)
  return new Set(list.map((entry) => asString(asRecord(entry)['id']) ?? ''))
}

// =============================================================================
// Run
// =============================================================================

export const runOptionalResourceCatalogue = async (
  options: { readonly root?: string } = {}
): Promise<DriftOutcome> => {
  const root = options.root ?? REPO_ROOT
  runCanaries(CHECK, CANARIES, (rows) => catalogueFindings(rows, CANARY_LICENCES).length > 0)

  const rows = await readRows(root)
  const licences = readLicences(root)
  assertFloors([
    {
      check: CHECK,
      name: 'catalogue row(s)',
      actual: rows.length,
      min: 1,
      why: 'OPTIONAL_RESOURCES read empty, so every rule holds over nothing.',
    },
    {
      check: CHECK,
      name: 'allowed licence(s)',
      actual: [...licences].filter((id) => id.length > 0).length,
      min: 1,
      why: 'the licence list read empty, so every row would fail for a reason that is not its own.',
    },
  ])

  const findings = catalogueFindings(rows, licences)
  const kinds = (kind: string): number => rows.filter((row) => row.kind === kind).length
  censusLine('optional-resource-catalogue', [
    `${String(rows.length)} row(s) (${String(kinds('mcp'))} mcp, ${String(kinds('skill'))} skill), ${String(licences.size)} allowed licence(s)`,
    `${String(findings.length)} finding(s) (enforcing)`,
    canaryCensus(CANARIES),
    'not covered: whether a sha256 matches its archive and whether the publisher’s licence at the pin is the one stated (no network)',
  ])
  return { ok: findings.length === 0, report: findings.map((line) => `  ${line}`).join('\n') }
}

if (import.meta.main) {
  try {
    const outcome = await runOptionalResourceCatalogue()
    if (outcome.report.length > 0) console.log(outcome.report)
    process.exit(outcome.ok ? 0 : 1)
  } catch (error) {
    printStderr(`Error: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
