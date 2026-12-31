/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Stamp release metadata — the version number and a rolling BSL Change Date —
 * into the hand-maintained files that hardcode them: LICENSE.md and AGENTS.md.
 *
 * README.md is deliberately NOT stamped: its "License" section describes the
 * licence without naming a Change Date, so it holds nothing to roll. If a dated
 * sentence is ever added back there, the guard in release-metadata.test.ts
 * fails (it scans the committed README for one) — re-add a stamp here then,
 * rather than letting the date go stale.
 *
 * The Change Date rolls forward on every release (release date + 4 years), so
 * the protection window never shrinks. Every substitution is anchored on stable
 * label text and matches any prior value, which makes re-running the stamper
 * idempotent.
 *
 * Invoked by both release paths, through scripts/release/release-files.ts.
 *
 * Usage:
 *   bun run scripts/release/release-metadata.ts --version X.Y.Z [--date YYYY-MM-DD] [--dry-run]
 */

import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'

const CHANGE_DATE_OFFSET_YEARS = 4

export interface ChangeDate {
  readonly iso: string
  readonly prose: string
}

export type MetadataFile = 'LICENSE.md' | 'AGENTS.md'

/** The files stamped on every release, in stamping order. */
export const METADATA_FILES: readonly MetadataFile[] = ['LICENSE.md', 'AGENTS.md']

export interface StampOptions {
  readonly version: string
  readonly changeDate: ChangeDate
  readonly repoRoot?: string
  readonly dryRun?: boolean
}

export interface StampResult {
  readonly file: MetadataFile
  readonly changed: boolean
  readonly replacements: number
}

const isLeapYear = (year: number): boolean =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0

/**
 * Roll a release date forward four years to produce the BSL Change Date, in
 * both ISO (`YYYY-MM-DD`) and en-US prose (`Month D, YYYY`) form. UTC
 * throughout so the manual and CI paths agree regardless of runner timezone.
 */
export function computeChangeDate(releaseDate: Date): ChangeDate {
  const year = releaseDate.getUTCFullYear()
  const month = releaseDate.getUTCMonth()
  const day = releaseDate.getUTCDate()

  const targetYear = year + CHANGE_DATE_OFFSET_YEARS
  // A Feb-29 release only lands on Feb-29 again if the target year is also a
  // leap year. With a fixed +4 offset it always is, but clamp defensively.
  const safeDay = month === 1 && day === 29 && !isLeapYear(targetYear) ? 28 : day
  const target = new Date(Date.UTC(targetYear, month, safeDay))

  return {
    iso: target.toISOString().slice(0, 10),
    prose: target.toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    }),
  }
}

export const EXPECTED_REPLACEMENTS: Readonly<Record<MetadataFile, number>> = {
  'LICENSE.md': 3,
  'AGENTS.md': 2,
}

function stampLicense(content: string, cd: ChangeDate): { content: string; count: number } {
  let count = 0
  const out = content
    .replace(/(\*\*Change Date\*\*:\s*)\d{4}-\d{2}-\d{2}\s*\([^)]*\)/, (_match, label: string) => {
      count += 1
      return `${label}${cd.iso} (Four years from this version's release date)`
    })
    .replace(
      /(On \*\*)[A-Z][a-z]+ \d{1,2}, \d{4}(\*\* \()[^)]*(\))/,
      (_match, lead: string, mid: string, close: string) => {
        count += 1
        return `${lead}${cd.prose}${mid}four years after this version's release${close}`
      }
    )
    .replace(
      /(wait until the Change Date \()\d{4}-\d{2}-\d{2}(\))/,
      (_match, lead: string, close: string) => {
        count += 1
        return `${lead}${cd.iso}${close}`
      }
    )
  return { content: out, count }
}

function stampAgents(
  content: string,
  version: string,
  cd: ChangeDate
): { content: string; count: number } {
  let count = 0
  const out = content
    .replace(/(\*\*Version\*\*:\s*)\d+\.\d+\.\d+/, (_match, label: string) => {
      count += 1
      return `${label}${version}`
    })
    .replace(/(\*\*Change Date\*\*:\s*)\d{4}-\d{2}-\d{2}/, (_match, label: string) => {
      count += 1
      return `${label}${cd.iso}`
    })
  return { content: out, count }
}

/**
 * Apply the anchored substitutions for one file. Throws if the replacement
 * count does not match the expectation — a mismatch means a heading or wording
 * drifted, and a release must never ship a half-stamped file.
 */
export function stampFileContent(
  fileName: MetadataFile,
  content: string,
  opts: { version: string; changeDate: ChangeDate }
): { content: string; replacements: number } {
  const stamped =
    fileName === 'LICENSE.md'
      ? stampLicense(content, opts.changeDate)
      : stampAgents(content, opts.version, opts.changeDate)

  const expected = EXPECTED_REPLACEMENTS[fileName]
  if (stamped.count !== expected) {
    throw new Error(
      `release-metadata: expected ${expected} replacement(s) in ${fileName}, made ${stamped.count}. ` +
        'An anchored heading or wording likely changed — update the patterns in scripts/release/release-metadata.ts.'
    )
  }
  return { content: stamped.content, replacements: stamped.count }
}

/** Read, stamp, and (unless dryRun) write LICENSE.md and AGENTS.md. */
export async function stampReleaseMetadata(opts: StampOptions): Promise<readonly StampResult[]> {
  const root = opts.repoRoot ?? process.cwd()
  const results: StampResult[] = []

  for (const file of METADATA_FILES) {
    const path = join(root, file)
    const original = await readFile(path, 'utf8')
    const { content, replacements } = stampFileContent(file, original, {
      version: opts.version,
      changeDate: opts.changeDate,
    })
    const changed = content !== original
    if (changed && opts.dryRun !== true) {
      await writeFile(path, content)
    }
    results.push({ file, changed, replacements })
  }

  return results
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const versionIndex = argv.indexOf('--version')
  const version = versionIndex !== -1 ? argv[versionIndex + 1] : undefined
  const dateIndex = argv.indexOf('--date')
  const date = dateIndex !== -1 ? argv[dateIndex + 1] : undefined
  const dryRun = argv.includes('--dry-run')

  if (version === undefined || version === '') {
    printStderr(
      'Usage: bun run scripts/release/release-metadata.ts --version X.Y.Z [--date YYYY-MM-DD] [--dry-run]'
    )
    process.exit(1)
  }

  const releaseDate = date !== undefined ? new Date(`${date}T00:00:00Z`) : new Date()
  const changeDate = computeChangeDate(releaseDate)
  const results = await stampReleaseMetadata({ version, changeDate, dryRun })

  console.log(
    `release-metadata: version ${version}, Change Date ${changeDate.iso}${dryRun ? ' (dry run)' : ''}`
  )
  for (const result of results) {
    console.log(
      `  ${result.changed ? 'updated  ' : 'unchanged'} ${result.file} (${result.replacements} fields)`
    )
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    printStderr(error instanceof Error ? (error.stack ?? error.message) : String(error))
    process.exit(1)
  })
}
