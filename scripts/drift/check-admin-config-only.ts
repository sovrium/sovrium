#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Admin Config Only — `src/` holds no console builder.
 *
 * ONE ASSERTION
 * -------------
 * A. **`src/` holds no console builder.** The console is
 *    config (`src/admin/`), never synthesised per request by TypeScript
 *    builders under `application/use-cases/admin/dashboard-surfaces/`. This
 *    asserts that neither that directory, nor `wrapInShell`,
 *    `buildDashboardSurfaceApp`, the `admin-dashboard-routes` module or
 *    `PRESET_SERVED_CONSOLE_PAGES` and its Data-side twins exist — neither as a
 *    FILE under a retired path, nor as an IDENTIFIER any module declares or
 *    references.
 *
 * WHAT THE CONSOLE MAY IMPORT IS HELD ELSEWHERE
 * ---------------------------------------------
 * The `admin-config` element type in `eslint/boundaries.config.ts` holds it from
 * inside the linter: `admin-config` may reach `domain-app-root` and
 * `domain-feature` TYPE-ONLY, itself by value, and nothing else.
 * `eslint/boundaries.config.test.ts` pins it in both directions — a type import
 * passes, the SAME specifier by value is refused.
 *
 * The boundaries rule is strictly better on three counts: it fails on the file
 * being edited rather than at the end of a gate, it needs no second parser, and
 * it is where a reader already looks to ask what a tree may reach. A duplicate
 * here would mean two mechanisms that must agree about one rule.
 *
 * `boundaries` answers with its generic "no rule allowing dependencies from
 * elements of type …"; the reason is in the rule's comment, because an allow
 * rule's `message` never reaches the developer.
 *
 * THE ARROW POINTS THE OTHER WAY, AND THAT IS LEGAL
 * -------------------------------------------------
 * `scripts/build/generate-default-design.ts` imports FROM
 * `src/admin/config/design.ts` — that tree is the REFERENCE design source, and
 * four generated modules under `src/` are emitted from it. Likewise
 * `generate-admin-preset.ts` freezes `src/admin/app.ts` into
 * `src/infrastructure/assets/`. Neither is a finding here.
 *
 * WHY AN AST AND NOT A GREP
 * -------------------------
 * Because a grep is wrong on this exact question.
 * `src/infrastructure/css/generated-css-assets.generated.ts` holds the Tailwind candidate
 * corpus as one enormous string literal, and that corpus HARVESTS IDENTIFIERS out of the
 * tree it scans — comments included. So a retired symbol keeps a literal entry in a
 * committed `src/` file for exactly as long as any comment anywhere still NAMES it,
 * however correctly.
 *
 * A grep-based gate therefore reports findings for symbols that do not exist
 * as code, on a count that moves whenever someone edits an unrelated comment.
 *
 * Parsing settles it without a tolerance: a name inside a string literal is not
 * an identifier, and neither is a name inside a comment. Both boundaries are
 * pinned by canaries below, so the exclusion cannot silently widen into
 * "matches nothing at all".
 *
 * COMMENTS ARE DELIBERATELY NOT FINDINGS
 * --------------------------------------
 * A doc block that names a retired builder is prose, not a resurrection of it.
 * Prose that points at a path as if it were still LIVE is a documentation defect,
 * fixed by editing the sentence — not by a gate that cannot tell the two apart.
 *
 * WHAT FAILS WHEN THERE IS NOTHING TO FIND
 * ----------------------------------------
 * Two floors and five canaries, because the honest failure of a corpus-walking
 * check is to walk nothing and report clean. "Inspected everything and found
 * nothing" and "inspected nothing" produce identical empty finding lists and
 * mean opposite things.
 *
 * One floor counts FILES and one counts LINES READ. The line floor is
 * the `grep -c ''` discipline written into the check: a reader that returns
 * empty content for every file still yields a full file list and zero findings,
 * and only a line count notices. (`grep` here is ugrep, which returns SILENT
 * false negatives on some UTF-8 input — which is exactly why no assertion in
 * this file is delegated to it.)
 *
 * Neither floor sits on a FINDING count, and neither ever may: the healthy
 * value of both finding sets is zero, and flooring a population the check
 * exists to keep at zero makes the gate fail when the repository is correct.
 * See `check-stale-red-claims.ts`.
 *
 * WHAT IT DOES NOT DO
 * -------------------
 * The retired-name list is this check's own maintained value, so it CAN drift:
 * a name is covered once it is added below. The scope line prints the list on
 * every run.
 *
 * It says nothing about the template configs, whose import discipline is
 * `check-sovrium-specifier-surface.ts`'s subject, nor about `src/admin/`'s own
 * imports, which are
 * `eslint/boundaries.config.ts`'s.
 *
 * Contract: `runAdminConfigOnly()` for the orchestrator,
 * `auditAdminConfigOnly()` as the pure predicate (unit-tested against violating
 * inputs in the sibling `.test.ts`).
 *
 * Skip flag: `--skip-admin-config-only`.
 */

import { readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { runCanaries } from '../lib/drift/canaries'
import { assertFloors } from '../lib/drift/floors'
import { walkSync } from '../lib/drift/walk'
import { scopeNote } from '../lib/tool-output'
import { parseModule } from '../lib/ts-ast-reader'
import type { Canary } from '../lib/drift/canaries'
import type { DriftOutcome } from '../lib/drift-types'

const REPO_ROOT = join(import.meta.dir, '..', '..')
const SRC_DIR = join(REPO_ROOT, 'src')

// =============================================================================
// The retired console-builder families
// =============================================================================

/**
 * Path fragments no file under `src/` may sit at any more. Compared against the
 * POSIX-normalised repo-relative path, so a directory and a module basename are
 * expressible in the same list.
 *
 * ─── ONE NEAR-MISS WORTH KNOWING ABOUT ──────────────────────────────────────
 *
 * `src/application/use-cases/admin/dashboard-surface-routes.ts` is LIVE — the
 * mount imports `parseRecordsGridRoute` from it — and its path is one character
 * away from `admin-dashboard-routes`, which is retired. Slash versus hyphen is
 * the whole of the difference (`admin/dashboard-surface-routes` against
 * `admin-dashboard-routes`), so the substring test separates them correctly but
 * narrowly. A regression test in the sibling pins that the live module does not
 * flag; read it before widening any fragment here.
 */
const RETIRED_PATHS: readonly string[] = [
  'application/use-cases/admin/dashboard-surfaces/',
  'admin-dashboard-routes',
  // The data surfaces went the same way as the design-system ones: every Data
  // page is now a preset page under `src/admin/config/pages/data/`, so the
  // module that resolved one per request has no caller left.
  'data-surface-resolver',
]

/**
 * Names no module under `src/` may declare or reference as an identifier.
 *
 * The first two are the entry points of a per-request console built in
 * TypeScript: `wrapInShell` wraps a surface body in a shell, and
 * `buildDashboardSurfaceApp` assembles a throwaway `App` for it.
 *
 * The last three belong to a console that is half config.
 * `PRESET_SERVED_CONSOLE_PAGES` is a per-slug list whose existence implies some
 * console page is builder-served; `DATA_PAGE_BUILDERS` and `parseDataRoute` are
 * the same shape on the Data side.
 */
const RETIRED_IDENTIFIERS: readonly string[] = [
  'wrapInShell',
  'buildDashboardSurfaceApp',
  'PRESET_SERVED_CONSOLE_PAGES',
  'DATA_PAGE_BUILDERS',
  'parseDataRoute',
]

// =============================================================================
// Floors — a broken walk must never read as a clean corpus
// =============================================================================

/** Far under the number of `src/` modules, and far above a broken walk. */
const MIN_SRC_FILES = 2500

/** Roughly half the `src/` lines. */
const MIN_SRC_LINES = 300_000

/** Limits printed on every run, so a green line never overstates its reach. */
const SCOPE_NOTES: readonly string[] = [
  'comments and string literals naming a retired symbol (prose about a deletion is not a resurrection of it)',
  'who imports FROM `src/admin` (the design-source and preset generators do, by design)',
  'what `src/admin/` itself imports — the `admin-config` element type in eslint/boundaries.config.ts owns that direction, TYPE-ONLY',
  'the template configs, whose bare-specifier discipline is Sovrium Specifier Surface Drift',
  'whether a retired name absent from this list was ever deleted (the list is hand-maintained)',
]

// =============================================================================
// Corpus walk
// =============================================================================

export interface SourceFile {
  readonly absolute: string
  /** Repo-relative, POSIX separators. */
  readonly display: string
  readonly text: string
  readonly lines: number
}

/**
 * Build a `SourceFile` from a repo-relative path and source text.
 *
 * Exported so the unit test feeds the predicate the same shape the walk does —
 * including the absolute path, which assertion B's relative-escape test needs
 * in order to resolve `../../../src/…` against a real location.
 */
export const sourceFileAt = (display: string, text: string): SourceFile => ({
  absolute: join(REPO_ROOT, display),
  display,
  text,
  lines: text.split('\n').length,
})

const toDisplay = (absolute: string): string => relative(REPO_ROOT, absolute).split(sep).join('/')

const collect = (dir: string): SourceFile[] =>
  walkSync({ root: dir, extensions: ['.ts', '.tsx'] }).map((absolute) => {
    const text = readFileSync(absolute, 'utf8')
    return { absolute, display: toDisplay(absolute), text, lines: text.split('\n').length }
  })

const parse = (file: SourceFile): ts.SourceFile => parseModule(file.absolute, file.text)

// =============================================================================
// Findings
// =============================================================================

export interface Finding {
  readonly assertion: 'A'
  readonly file: string
  readonly line: number
  readonly detail: string
}

const lineOfNode = (sf: ts.SourceFile, node: ts.Node): number =>
  sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1

// ── Assertion A ──────────────────────────────────────────────────────────────

/** A file whose PATH sits inside a retired family. */
const retiredPathFinding = (file: SourceFile): Finding | undefined => {
  const hit = RETIRED_PATHS.find((fragment) => file.display.includes(fragment))
  return hit === undefined
    ? undefined
    : {
        assertion: 'A',
        file: file.display,
        line: 1,
        detail: `file sits under the retired console-builder path \`${hit}\``,
      }
}

/**
 * Every retired name used as an IDENTIFIER in a module.
 *
 * A module specifier is a string literal and so is invisible to the identifier
 * walk — but an import of a retired PATH is the one string literal that must
 * still be a finding, since it names a module that cannot exist. It is checked
 * separately, against `RETIRED_PATHS` only.
 */
function findRetiredUses(display: string, sf: ts.SourceFile): readonly Finding[] {
  const findings: Finding[] = []

  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && RETIRED_IDENTIFIERS.includes(node.text)) {
      findings.push({
        assertion: 'A',
        file: display,
        line: lineOfNode(sf, node),
        detail: `references the retired console builder \`${node.text}\` as an identifier`,
      })
    }
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const specifier = node.moduleSpecifier.text
      const hit = RETIRED_PATHS.find((fragment) => specifier.includes(fragment.replace(/\/$/, '')))
      if (hit !== undefined) {
        findings.push({
          assertion: 'A',
          file: display,
          line: lineOfNode(sf, node),
          detail: `imports from the retired console-builder path \`${specifier}\``,
        })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)

  return findings
}

// =============================================================================
// Pure predicate
// =============================================================================

export interface AuditInput {
  readonly srcFiles: readonly SourceFile[]
}

export interface AuditResult {
  readonly findings: readonly Finding[]
  readonly srcLines: number
}

export function auditAdminConfigOnly(input: AuditInput): AuditResult {
  const findings: Finding[] = []
  let srcLines = 0

  for (const file of input.srcFiles) {
    srcLines += file.lines
    const pathFinding = retiredPathFinding(file)
    if (pathFinding !== undefined) findings.push(pathFinding)
    findings.push(...findRetiredUses(file.display, parse(file)))
  }

  return { findings, srcLines }
}

// =============================================================================
// Canaries — the detector must be proved on every run
// =============================================================================

/**
 * The probe shape is `lib/drift/canaries.ts` (SC6). `input` carries this
 * check's own two-field payload; six files had each declared their own
 * `interface Canary` and eight had written their own runner.
 */
type AdminCanary = Canary<{ readonly file: string; readonly source: string }>

const CANARIES: readonly AdminCanary[] = [
  // ── A: must flag ──────────────────────────────────────────────────────────
  {
    name: 'A: `wrapInShell` called',
    input: {
      file: 'src/__canary__.ts',
      source: 'export const render = () => wrapInShell(body)\n',
    },
    expect: 'flag',
    why: 'The detector no longer flags the shape this check exists to catch, so a clean run over the real corpus would be meaningless.',
  },
  {
    name: 'A: `buildDashboardSurfaceApp` imported',
    input: {
      file: 'src/__canary__.ts',
      source: "import { buildDashboardSurfaceApp } from './x'\n",
    },
    expect: 'flag',
    why: 'The detector no longer flags the shape this check exists to catch, so a clean run over the real corpus would be meaningless.',
  },
  {
    name: 'A: import of a retired path',
    input: {
      file: 'src/__canary__.ts',
      source: "import { x } from '@/application/use-cases/admin/dashboard-surfaces/gdpr-surface'\n",
    },
    expect: 'flag',
    why: 'The detector no longer flags the shape this check exists to catch, so a clean run over the real corpus would be meaningless.',
  },
  // ── A: must NOT flag — the two exclusions the AST buys ────────────────────
  {
    name: 'A: retired name inside a STRING LITERAL (the CSS candidate corpus)',
    input: {
      file: 'src/__canary__.ts',
      source: "export const C = 'wrapFlatFieldsBody\\nwrapInShell\\nbuildDashboardSurfaceApp'\n",
    },
    expect: 'silent',
    why: 'The detector now flags a shape it must not, so every finding it reports is noise.',
  },
  {
    name: 'A: retired name inside a COMMENT (prose about the deletion)',
    input: {
      file: 'src/__canary__.ts',
      source:
        '/** Extracted from `dashboard-surfaces/`; see `wrapInShell`. */\nexport const x = 1\n',
    },
    expect: 'silent',
    why: 'The detector now flags a shape it must not, so every finding it reports is noise.',
  },
]

/** Would the real detector report this fixture? */
const canaryFlags = (input: { readonly file: string; readonly source: string }): boolean => {
  const { findings } = auditAdminConfigOnly({
    srcFiles: [sourceFileAt(input.file, input.source)],
  })
  return findings.length > 0
}

// =============================================================================
// Report
// =============================================================================

const REMEDIATION =
  '  Fix: the console is served from `src/admin/config/pages/` — express the surface as a\n' +
  '       preset page, never as a builder under `src/`.\n' +
  '  Re-run: bun run scripts/drift/check-admin-config-only.ts'

const formatReport = (findings: readonly Finding[]): string =>
  'Admin Config Only FAILED\n' +
  `\n  A. retired console builders present under \`src/\` — ${findings.length} finding(s):\n` +
  findings.map((row) => `     ${row.file}:${row.line} — ${row.detail}`).join('\n') +
  '\n\n' +
  REMEDIATION

// =============================================================================
// Orchestrator entry point
// =============================================================================

export function runAdminConfigOnly(): DriftOutcome {
  runCanaries('check-admin-config-only', CANARIES, canaryFlags)

  const srcFiles = collect(SRC_DIR)

  assertFloors([
    {
      check: 'check-admin-config-only',
      name: '`src/` module(s)',
      actual: srcFiles.length,
      min: MIN_SRC_FILES,
      why: 'A zero-finding run over an empty corpus reads as success and must not.',
    },
  ])

  const { findings, srcLines } = auditAdminConfigOnly({ srcFiles })

  assertFloors([
    {
      check: 'check-admin-config-only',
      name: `line(s) across ${srcFiles.length} \`src/\` modules`,
      actual: srcLines,
      min: MIN_SRC_LINES,
      why: 'A reader returning empty content yields a full file list and zero findings; only the line count notices.',
    },
  ])

  scopeNote(
    'admin-config-only',
    `  Admin Config Only scope — ${srcFiles.length} \`src/\` module(s), ${srcLines} line(s), ` +
      `checked against ${RETIRED_PATHS.length} retired path(s) ` +
      `[${RETIRED_PATHS.join(', ')}] and ${RETIRED_IDENTIFIERS.length} retired identifier(s) ` +
      `[${RETIRED_IDENTIFIERS.join(', ')}]. ` +
      `${findings.length} finding(s), which must be 0. ` +
      `Emptiness guarantee: two floors (${MIN_SRC_FILES} src files / ${MIN_SRC_LINES} src ` +
      `lines) and ${CANARIES.length} fixtures this check ships — two of which must NOT flag, ` +
      `pinning the string-literal and comment exclusions a grep cannot make. The finding count ` +
      `is REPORTED and never floored: its healthy value is zero. ` +
      `Not covered: ${SCOPE_NOTES.join('; ')}.`
  )

  return { ok: findings.length === 0, report: findings.length === 0 ? '' : formatReport(findings) }
}

// =============================================================================
// Standalone CLI shim
// =============================================================================

if (import.meta.main) {
  try {
    const outcome = runAdminConfigOnly()
    if (!outcome.ok) {
      printStderr(outcome.report)
      process.exit(1)
    }
    console.log('✓ Admin Config Only — the retired console builders are gone from `src/`')
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-admin-config-only failed: ${message}`)
    process.exit(2)
  }
}
