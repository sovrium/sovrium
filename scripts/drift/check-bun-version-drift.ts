#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Bun Version Drift Check
 *
 * Binds every place the Bun runtime version is DECLARED in this repository to
 * a single value, so the pin, the prose that states it, and what CI enforces at
 * runtime can never silently diverge.
 *
 * Why this check exists (the divergence is not theoretical):
 *
 *   - Every GitHub job installs Bun with `bun-version-file: package.json`, so
 *     `packageManager` is the one pin CI reads. A laptop runs whatever is
 *     installed on it, and reads the version from the prose.
 *   - The two meet on `bun.lock`: a release by hand runs `bun install
 *     --lockfile-only` (a WRITE, on the laptop's Bun), and every CI job READS
 *     that lockfile under `--frozen-lockfile`. A writer and a reader on
 *     different Bun majors is a release-time failure with no local reproduction.
 *
 * Sources (all three must resolve, and all three must agree):
 *
 *   1. package.json                  `packageManager: "bun@X.Y.Z"`   — what
 *      GitHub's setup-bun reads, what the `test.yml` runtime step compares the
 *      runners against, and the repo's canonical pin.
 *   2. AGENTS.md                     the `**Runtime**: Bun X.Y.Z` line.
 *   3. AGENTS.md                     the Core Stack table's `| **Bun** | X.Y.Z |` row.
 *
 * DELIBERATELY NOT a source: the minimum-version
 * statements (`Bun 1.3.14+`) in `parsing/yaml.md` and `email/nodemailer.md`,
 * which state when an API BECAME available rather than what runs.
 *
 * Failure discipline: a source that yields NO version is a FAILURE, never a
 * pass. A regex that silently matches nothing is how a gate goes green while
 * checking nothing — the exact defect class this repo has been bitten by. Every
 * extractor returns an explicit `{ ok: false, reason }` rather than
 * `undefined`, and `evaluateBunVersionDrift` treats an unresolved source as
 * fatal before it ever compares versions.
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-bun-version-drift.ts` (standalone)
 *   - `bun run scripts/quality/check-drift.ts` (registry; also how CI runs it)
 *   - `bun run quality` (via the Global Drift Check gate)
 *
 * Skip flag: `--skip-bun-version-drift`
 * Exit code: 0 when all sources resolve and agree, 1 otherwise.
 */

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import type { DriftOutcome } from '../lib/drift-types'

const ROOT = resolve(import.meta.dir, '..', '..')

export const PACKAGE_JSON_PATH = 'package.json'
export const AGENTS_MD_PATH = 'AGENTS.md'

/** A semver triple, anchored — no ranges, no `latest`, no two-part versions. */
const SEMVER = /^\d+\.\d+\.\d+$/

/** Outcome of pulling a version out of one source's text. */
export type Extraction =
  { readonly ok: true; readonly version: string } | { readonly ok: false; readonly reason: string }

/** One source's name plus what reading it produced. */
export interface Reading {
  readonly source: string
  readonly extraction: Extraction
}

const fail = (reason: string): Extraction => ({ ok: false, reason })

/**
 * Validate a captured string as an exact semver triple. Anything else — a
 * range, a two-part version, a tag — is a failure with the offending text
 * quoted, because "1.4" and "latest" are precisely the values that would make a
 * loose comparison pass while meaning nothing.
 */
const asSemver = (raw: string, where: string): Extraction =>
  SEMVER.test(raw)
    ? { ok: true, version: raw }
    : fail(`${where} is not an exact X.Y.Z version: "${raw}"`)

/**
 * Require exactly one match. Zero means the anchor moved and the check has gone
 * blind; more than one means the source declares the version twice and this
 * extractor cannot say which is authoritative. Both are failures.
 */
const soleMatch = (content: string, pattern: RegExp, where: string): Extraction => {
  const matches = [...content.matchAll(pattern)]
  if (matches.length === 0) {
    return fail(`no ${where} found — the anchor this check keys on has moved or been removed`)
  }
  if (matches.length > 1) {
    return fail(`${matches.length} ${where} entries found — expected exactly 1`)
  }
  const captured = matches[0]?.[1]
  if (captured === undefined) {
    return fail(`${where} matched but captured no version`)
  }
  return asSemver(captured, where)
}

// -----------------------------------------------------------------------------
// Extractors — pure, one per source, each driven by a string in the tests.
// -----------------------------------------------------------------------------

/** `package.json` -> `"packageManager": "bun@X.Y.Z"`. */
export const extractPackageManagerVersion = (content: string): Extraction => {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch (error) {
    return fail(`package.json is not valid JSON: ${error instanceof Error ? error.message : error}`)
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return fail('package.json did not parse to an object')
  }
  const value = (parsed as Record<string, unknown>)['packageManager']
  if (typeof value !== 'string') {
    return fail('package.json has no string `packageManager` field')
  }
  const match = /^bun@(.+)$/.exec(value)
  if (match?.[1] === undefined) {
    return fail(`package.json \`packageManager\` is not a bun pin: "${value}"`)
  }
  return asSemver(match[1], 'package.json `packageManager`')
}

/** `AGENTS.md` -> the `**Runtime**: Bun X.Y.Z` quick-reference line. */
export const extractAgentsMdRuntimeVersion = (content: string): Extraction =>
  soleMatch(content, /^\*\*Runtime\*\*:\s*Bun\s+(\S+)/gm, 'AGENTS.md `**Runtime**: Bun …` line')

/**
 * Narrow `content` to the body of one `## <heading>` section — everything after
 * that heading up to the next same-or-higher-level heading.
 *
 * Load-bearing for the Core Stack row: the file has carried a SECOND table whose
 * first cell is also `| **Bun** |` (the LLM-docs URL table), whose second cell
 * is `https://bun.sh/llms.txt`. A row-shaped regex over the whole file matches
 * both, and a first-match-wins regex would happily read a URL as a version.
 * Anchoring on the section is what makes "exactly one row" true.
 */
export const sliceSection = (content: string, heading: string): string | undefined => {
  const start = new RegExp(`^##\\s+${heading}\\s*$`, 'm').exec(content)
  if (start === null) return undefined
  const from = start.index + start[0].length
  const rest = content.slice(from)
  const end = /^#{1,2}\s+\S/m.exec(rest)
  return end === null ? rest : rest.slice(0, end.index)
}

/** `AGENTS.md` -> the Core Stack table row `| **Bun** | X.Y.Z | …`. */
export const extractAgentsMdTableVersion = (content: string): Extraction => {
  const section = sliceSection(content, 'Core Stack')
  if (section === undefined) {
    return fail('AGENTS.md has no `## Core Stack` heading — cannot locate the version table')
  }
  return soleMatch(
    section,
    /^\|\s*\*\*Bun\*\*\s*\|\s*([^|\s]+)\s*\|/gm,
    'AGENTS.md Core Stack `Bun` row'
  )
}

// -----------------------------------------------------------------------------
// Evaluation
// -----------------------------------------------------------------------------

export const FIX_HINT = [
  '  All three declarations must name ONE version. To bump Bun:',
  `    1. ${PACKAGE_JSON_PATH}    -> "packageManager": "bun@X.Y.Z"`,
  `    2. ${AGENTS_MD_PATH}       -> the \`**Runtime**: Bun X.Y.Z\` line AND the Core Stack row`,
  '',
  '  CI follows by itself: every job installs the `packageManager` version.',
].join('\n')

/**
 * Compare a set of readings. Unresolved sources are reported FIRST and alone:
 * if the check could not read a declaration, it has no basis to claim the
 * remaining ones agree.
 */
export const evaluateBunVersionDrift = (readings: readonly Reading[]): DriftOutcome => {
  if (readings.length === 0) {
    return {
      ok: false,
      report: 'Bun version drift check ran with ZERO sources — the check is doing nothing.',
    }
  }

  const unresolved = readings.filter((r) => !r.extraction.ok)
  if (unresolved.length > 0) {
    return {
      ok: false,
      report: [
        'Bun version drift: a declaration could not be read.',
        '  A source that yields no version is a FAILURE, not a pass — the check',
        '  cannot vouch for versions it never saw.',
        '',
        ...unresolved.map(
          (r) => `  [unreadable] ${r.source}: ${(r.extraction as { reason: string }).reason}`
        ),
        '',
        FIX_HINT,
      ].join('\n'),
    }
  }

  const resolved = readings.map((r) => ({
    source: r.source,
    version: (r.extraction as { version: string }).version,
  }))
  const distinct = [...new Set(resolved.map((r) => r.version))].sort()

  if (distinct.length === 1) {
    return {
      ok: true,
      report: `Bun version drift check passed: all ${resolved.length} declarations agree on ${distinct[0]}`,
    }
  }

  return {
    ok: false,
    report: [
      `Bun version drift: ${distinct.length} different versions declared (${distinct.join(', ')}).`,
      '',
      ...resolved.map((r) => `  ${r.version.padEnd(10)} ${r.source}`),
      '',
      FIX_HINT,
    ].join('\n'),
  }
}

// -----------------------------------------------------------------------------
// Filesystem shell
// -----------------------------------------------------------------------------

const readSource = (
  relPath: string,
  label: string,
  extract: (content: string) => Extraction
): Reading => {
  const fullPath = resolve(ROOT, relPath)
  if (!existsSync(fullPath)) {
    return { source: label, extraction: fail(`file not found at ${relPath}`) }
  }
  return { source: label, extraction: extract(readFileSync(fullPath, 'utf-8')) }
}

/** Read all three declarations from the real tree. */
export const collectBunVersionReadings = (): readonly Reading[] => [
  readSource(
    PACKAGE_JSON_PATH,
    `${PACKAGE_JSON_PATH} (packageManager)`,
    extractPackageManagerVersion
  ),
  readSource(AGENTS_MD_PATH, `${AGENTS_MD_PATH} (Runtime line)`, extractAgentsMdRuntimeVersion),
  readSource(AGENTS_MD_PATH, `${AGENTS_MD_PATH} (Core Stack row)`, extractAgentsMdTableVersion),
]

/**
 * Run the Bun version drift check and return a structured outcome. Consumed by
 * the `check-drift.ts` orchestrator.
 */
export const runBunVersionDrift = (): DriftOutcome =>
  evaluateBunVersionDrift(collectBunVersionReadings())

const main = (): number => {
  const outcome = runBunVersionDrift()
  if (outcome.ok) {
    console.log(outcome.report)
    return 0
  }
  printStderr(outcome.report)
  return 1
}

if (import.meta.main) {
  process.exit(main())
}
