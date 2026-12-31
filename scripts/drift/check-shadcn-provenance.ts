#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shadcn Provenance — gate 1 of the shadcn parity migration (ADR-045 D10).
 *
 * shadcn/ui is MIT. A file adapted from it keeps Sovrium's BSL header FIRST (the
 * licence-header script recognises a file as current only when the body starts
 * with the exact BSL block) and carries the MIT notice in a SECOND, separate
 * comment block — {@link MIT_NOTICE_MARKER} is the line this gate looks for:
 *
 *   /**
 *    * Adapted from shadcn/ui <item> (https://ui.shadcn.com), registry commit <sha>.
 *    * Copyright (c) 2023 shadcn. MIT License: licenses/MIT-shadcn-ui.txt
 *    *\/
 *
 * `scripts/baselines/shadcn-provenance.json` maps each copied file to its
 * upstream item and commit, and lists the registry snapshot's files too:
 *
 *   [{ "file": "<repo-relative path>", "upstream": "<registry item>", "commit": "<sha or version>" }]
 *
 * The gate fails BOTH directions:
 *
 *   (a) ORPHAN NOTICE — a source under `src/` or `desktop/src/` carries the
 *       notice and has no row. Runs on every run, empty baseline or not: this
 *       is what holds the first copied file from its first commit.
 *   (b) DEAD ROW      — a row whose file is gone.
 *   (c) NO NOTICE     — a copied (non-snapshot) row whose file lacks the notice
 *       or does not cite the row's commit.
 *   (d) LICENCE       — `licenses/MIT-shadcn-ui.txt` is absent while a row or
 *       the registry snapshot exists.
 *   (e) SNAPSHOT      — once the baseline has rows, every file the snapshot's
 *       `manifest.json` lists has one.
 *   (f) UNREADABLE    — a line opens the notice (`Adapted from shadcn/ui`) and
 *       names no registry commit, so clauses (a) and (c) cannot see the file:
 *       nobody can tell which upstream version was copied. The files already in
 *       that state are listed in {@link UNREADABLE_PATH}, a list that only
 *       shrinks: a file outside it fails, and so does a listed file whose notice
 *       now reads. Drop its line in the commit that completes the notice.
 *
 * While the baseline is EMPTY, (b), (c) and (e) have nothing to read and the
 * gate says so through an abstention on every run; (a) and (d) still run.
 *
 * Skip flag: `--skip-shadcn-provenance`.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { Schema } from 'effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { diffAgainstBaseline, readBaseline } from '../lib/drift/baseline'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { censusLine } from '../lib/drift/floors'
import { REPO_ROOT, excludeConsoleDesignReference, walkSync } from '../lib/drift/walk'
import { printAbstention } from '../lib/tool-output'
import type { DriftOutcome } from '../lib/drift-types'

export const PROVENANCE_PATH = 'scripts/baselines/shadcn-provenance.json'
export const LICENCE_PATH = 'licenses/MIT-shadcn-ui.txt'
export const SNAPSHOT_DIR = 'scripts/baselines/shadcn-registry'
/** Files whose notice opens without naming a commit; drain-only, see clause (f). */
export const UNREADABLE_PATH = 'scripts/baselines/shadcn-unreadable-notices.json'

/** The line every adapted file's second comment block carries. */
export const MIT_NOTICE_MARKER = /Adapted from shadcn\/ui\b[^\n]*registry commit ([^\s.,;]+)/

/** The words that open the notice, whether or not the rest of the line can be read. */
const NOTICE_OPENER = /adapted from shadcn\/ui\b/i

/** Does a line of `text` open the notice without naming the registry commit? */
export const hasUnreadableNotice = (text: string): boolean =>
  text.split('\n').some((line) => NOTICE_OPENER.test(line) && !MIT_NOTICE_MARKER.test(line))

const UNREADABLE_CANARIES: readonly Canary<string>[] = [
  {
    name: 'a notice naming the style instead of the commit',
    input: ' * Adapted from shadcn/ui button (https://ui.shadcn.com), base-nova.',
    expect: 'flag',
    why: 'A copied file that cites no version passes in silence again: clause (f) sees nothing.',
  },
  {
    name: 'a notice whose commit is on the next line',
    input:
      ' * Adapted from shadcn/ui button (https://ui.shadcn.com),\n * registry commit c257f688cf4d.',
    expect: 'flag',
    why: 'The marker reads one line, so a wrapped notice is invisible to clauses (a) and (c).',
  },
  {
    name: 'a complete notice',
    input:
      ' * Adapted from shadcn/ui button (https://ui.shadcn.com), registry commit c257f688cf4d.',
    expect: 'silent',
    why: 'Every correct notice in the tree would be a finding.',
  },
  {
    name: "prose that mentions one of shadcn/ui's components",
    input: " * The same anatomy as shadcn/ui's Empty: a media slot, a title, a description.",
    expect: 'silent',
    why: 'Naming shadcn/ui in a comment would be read as a copy of it.',
  },
]

/** The trees swept for notices. */
const SWEPT_TREES: readonly string[] = ['src', 'desktop/src']

export interface ProvenanceRow {
  readonly file: string
  readonly upstream: string
  readonly commit: string
}

export interface ProvenanceInput {
  readonly rows: readonly ProvenanceRow[]
  readonly problems: readonly string[]
  /** Repo-relative sources carrying the notice, with the commit they cite. */
  readonly notices: ReadonlyMap<string, string>
  /** Repo-relative sources with a notice that names no commit. */
  readonly unreadable: readonly string[]
  /** The files {@link UNREADABLE_PATH} still allows in that state. */
  readonly unreadableAllowed: readonly string[]
  /** Does this repo-relative file exist? */
  readonly exists: (file: string) => boolean
  readonly licencePresent: boolean
  /** Files the snapshot manifest lists (repo-relative); empty when no snapshot. */
  readonly snapshotFiles: readonly string[]
}

const isSnapshotFile = (file: string): boolean => file.startsWith(`${SNAPSHOT_DIR}/`)

/** Parse the baseline; one problem per malformed row. Pure. */
export const parseProvenance = (
  raw: string
): { readonly rows: readonly ProvenanceRow[]; readonly problems: readonly string[] } => {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    return { rows: [], problems: [`${PROVENANCE_PATH} is not JSON: ${String(error)}`] }
  }
  if (!Array.isArray(parsed)) return { rows: [], problems: [`${PROVENANCE_PATH} is not an array`] }
  const rows: ProvenanceRow[] = []
  const problems: string[] = []
  parsed.forEach((entry: unknown, index) => {
    const { file, upstream, commit } = (entry ?? {}) as Record<string, unknown>
    if (typeof file !== 'string' || typeof upstream !== 'string' || typeof commit !== 'string') {
      problems.push(`${PROVENANCE_PATH}[${index}] needs string \`file\`, \`upstream\`, \`commit\``)
      return
    }
    rows.push({ file, upstream, commit })
  })
  return { rows, problems }
}

export const evaluateProvenance = (input: ProvenanceInput): DriftOutcome => {
  const findings = input.problems.map((p) => `  MALFORMED: ${p}`)
  const byFile = new Map(input.rows.map((row) => [row.file, row]))

  for (const file of input.notices.keys()) {
    if (!byFile.has(file)) {
      findings.push(
        `  (a) ORPHAN NOTICE: ${file} carries the shadcn/ui MIT notice and has no row in ` +
          `${PROVENANCE_PATH}.`
      )
    }
  }
  for (const row of input.rows) {
    if (!input.exists(row.file)) {
      findings.push(`  (b) DEAD ROW: ${row.file} is listed but does not exist.`)
      continue
    }
    if (isSnapshotFile(row.file)) continue
    const cited = input.notices.get(row.file)
    if (cited === undefined) {
      findings.push(`  (c) NO NOTICE: ${row.file} is listed as copied but carries no MIT notice.`)
    } else if (cited !== row.commit) {
      findings.push(
        `  (c) NO NOTICE: ${row.file} cites registry commit ${cited}; its row says ${row.commit}.`
      )
    }
  }
  if (!input.licencePresent && (input.rows.length > 0 || input.snapshotFiles.length > 0)) {
    findings.push(`  (d) LICENCE: ${LICENCE_PATH} is missing while shadcn/ui material is present.`)
  }
  if (input.rows.length > 0) {
    for (const file of input.snapshotFiles) {
      if (!byFile.has(file)) findings.push(`  (e) SNAPSHOT: ${file} has no provenance row.`)
    }
  }

  const unreadable = diffAgainstBaseline(input.unreadable, input.unreadableAllowed)
  for (const file of unreadable.added) {
    findings.push(
      `  (f) UNREADABLE NOTICE: ${file} says it is adapted from shadcn/ui and names no commit. ` +
        'Write, on one line, `Adapted from shadcn/ui <item> (https://ui.shadcn.com), registry ' +
        `commit <sha>.\`, and add the file's row to ${PROVENANCE_PATH}.`
    )
  }
  for (const file of unreadable.removed) {
    findings.push(
      `  (f) STALE: ${file} no longer has an unreadable notice. Drop its line from ${UNREADABLE_PATH}.`
    )
  }

  if (findings.length === 0) {
    return {
      ok: true,
      report:
        `Shadcn provenance agrees: ${input.rows.length} row(s), ${input.notices.size} notice(s), ` +
        `${input.unreadable.length} listed notice(s) still naming no commit.`,
    }
  }
  return {
    ok: false,
    report: [`Shadcn provenance drift: ${findings.length} finding(s).`, '', ...findings].join('\n'),
  }
}

const readSnapshotFiles = (): readonly string[] => {
  const manifest = join(REPO_ROOT, SNAPSHOT_DIR, 'manifest.json')
  if (!existsSync(manifest)) return []
  const { files } = JSON.parse(readFileSync(manifest, 'utf8')) as {
    readonly files?: readonly { readonly file?: string }[]
  }
  return (files ?? []).flatMap((f) => (f.file === undefined ? [] : [`${SNAPSHOT_DIR}/${f.file}`]))
}

const collectNotices = (): Pick<ProvenanceInput, 'notices' | 'unreadable'> => {
  const notices = new Map<string, string>()
  const unreadable: string[] = []
  for (const tree of SWEPT_TREES) {
    if (!existsSync(join(REPO_ROOT, tree))) continue
    for (const path of walkSync({
      root: join(REPO_ROOT, tree),
      extensions: ['.ts', '.tsx', '.css'],
      // The console's design reference ships nothing: a stylesheet copied into its
      // prototype or canvas is not code that carries shadcn's notice to a user.
      filter: excludeConsoleDesignReference,
    })) {
      const text = readFileSync(path, 'utf8')
      const match = MIT_NOTICE_MARKER.exec(text)
      if (match?.[1] !== undefined) notices.set(relative(REPO_ROOT, path), match[1])
      if (hasUnreadableNotice(text)) unreadable.push(relative(REPO_ROOT, path))
    }
  }
  return { notices, unreadable }
}

export const runShadcnProvenance = (): DriftOutcome => {
  runCanaries('Shadcn Provenance', UNREADABLE_CANARIES, hasUnreadableNotice)
  const raw = existsSync(join(REPO_ROOT, PROVENANCE_PATH))
    ? readFileSync(join(REPO_ROOT, PROVENANCE_PATH), 'utf8')
    : '[]'
  const { rows, problems } = parseProvenance(raw)
  const input: ProvenanceInput = {
    rows,
    problems,
    ...collectNotices(),
    unreadableAllowed: readBaseline(join(REPO_ROOT, UNREADABLE_PATH), Schema.Array(Schema.String), {
      check: 'Shadcn Provenance',
      updateCommand: `git checkout HEAD -- ${UNREADABLE_PATH}`,
    }),
    exists: (file) => existsSync(join(REPO_ROOT, file)),
    licencePresent: existsSync(join(REPO_ROOT, LICENCE_PATH)),
    snapshotFiles: readSnapshotFiles(),
  }
  if (rows.length === 0) {
    printAbstention(
      'shadcn-provenance',
      `Shadcn Provenance row clauses (b) dead row, (c) notice, (e) snapshot NOT EVALUATED — ` +
        `${PROVENANCE_PATH} is empty (no file is copied from shadcn/ui yet). The orphan-notice ` +
        'sweep (a) and the licence clause (d) DID run.'
    )
  }
  censusLine('Shadcn Provenance', [
    `${rows.length} provenance row(s)`,
    `${input.notices.size} MIT notice(s) swept from ${SWEPT_TREES.join(', ')}`,
    `${input.unreadable.length} notice(s) naming no commit (${input.unreadableAllowed.length} listed)`,
    `${input.snapshotFiles.length} snapshot file(s)`,
    canaryCensus(UNREADABLE_CANARIES),
    'not covered: an adapted file whose notice was never written (no marker to sweep for)',
  ])
  return evaluateProvenance(input)
}

if (import.meta.main) {
  const outcome = runShadcnProvenance()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
