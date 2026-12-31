#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Doc Version Header Drift Check
 *
 * Binds every `**Version**:` header in `docs/infrastructure/**` — and every row
 * of AGENTS.md's Core Stack table — to `package.json`, so a doc cannot claim a
 * version the repo does not install.
 *
 * ## Why this exists
 *
 * A version header is the first line a reader trusts and the last line a bumper
 * edits, and nothing else compares it with `package.json`.
 *
 * ## The `**Package**:` line, and why the check demands one
 *
 * A `**Version**:` line alone is not checkable: `^6.0.2` says nothing about
 * WHICH package it pins, and guessing from the filename is exactly the kind of
 * inference that goes silently wrong (`codemirror.md` documents a family of
 * eleven `@codemirror/*` packages plus `@uiw/react-codemirror`;
 * `fullcalendar.md` pins `@fullcalendar/react` and `temporal-polyfill`). So
 * every declaring doc must also carry an explicit
 *
 *     **Package**: `<npm-name>`[, `<npm-name>`...]
 *
 * naming the package(s) the version line pins. The check then requires each
 * named package to (a) exist in `package.json` and (b) have its resolved spec
 * appear VERBATIM in the `**Version**:` line — paired with its name when more
 * than one package is named, so `^6.3.1` cannot satisfy a sibling's row.
 *
 * ## Opt-out
 *
 *     **Package**: none (<reason>)
 *
 * is explicit and is ALWAYS LISTED in the output. A doc that cannot be checked
 * is a fact worth printing, not a silence to arrange — `mailpit.md` documents a
 * Docker image, `bun.md` documents the runtime (already gated by
 * `check-bun-version-drift.ts`, and gating it twice would just make the two
 * checks argue).
 *
 * ## What it deliberately does NOT gate
 *
 *   - `docs/architecture/decisions/**` — an ADR is a DATED RECORD. Forcing an
 *     adopted decision to be rewritten on every bump corrupts the record rather
 *     than protecting it. Same reasoning as `check-bun-version-drift.ts`.
 *   - Version numbers in PROSE. Only the `**Version**:` header form and the
 *     Core Stack table are anchors. A sentence reasoning about a version is
 *     invisible here, on purpose: a text scan over prose is how a check earns a
 *     permanent skip flag.
 *
 * ## Failure discipline
 *
 * A source that yields NO version is a FAILURE, never a pass — a regex that
 * silently matches nothing is how a gate goes green while checking nothing.
 * Concretely: an empty corpus fails, a corpus below the floor fails, a Core
 * Stack table that parses to zero rows fails, and a Core Stack row whose display
 * name is not in the map below fails (an unmapped row is an UNCHECKED row).
 *
 * The two floors are on populations that do NOT shrink on success — the number
 * of files walked and the number of Core Stack rows parsed. The FINDING count is
 * reported and never floored: its healthy value is zero.
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-doc-version-drift.ts` (standalone)
 *   - `bun run scripts/quality/check-drift.ts` (registry; also how CI runs it)
 *   - `bun run quality` (via the Global Drift Check gate)
 *
 * Skip flag: `--skip-doc-version-drift`
 * Exit code: 0 when every declaration resolves and agrees, 1 otherwise.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import type { DriftOutcome } from '../lib/drift-types'

const ROOT = resolve(import.meta.dir, '..', '..')

export const DOCS_GLOB = 'docs/infrastructure/**/*.md'
export const AGENTS_MD_PATH = 'AGENTS.md'

/**
 * Floors, both on populations that GROW or hold steady as the check succeeds.
 * A blind parser — a moved anchor, a renamed heading, a glob that stops
 * matching — trips these before it can report a comfortable zero findings.
 */
export const MIN_DECLARING_DOCS = 18
export const MIN_CORE_STACK_ROWS = 15

/**
 * AGENTS.md Core Stack display name -> the npm package its Version cell pins.
 * `null` is an explicit, PRINTED opt-out.
 *
 * An unmapped display name is a FAILURE, not a skip: a new row added to the
 * table without a decision here would otherwise be silently unchecked, which is
 * the whole failure mode this file exists to prevent.
 */
export const CORE_STACK_PACKAGES: Readonly<Record<string, string | null>> = {
  Bun: null, // gated by check-bun-version-drift.ts — two gates would argue
  TypeScript: 'typescript',
  Effect: 'effect',
  'Effect Schema': 'effect', // `effect/Schema`; no separate package
  Hono: 'hono',
  'YAML parsing': null, // `Bun.YAML`, a runtime built-in — no npm package exists
  'Better Auth': 'better-auth',
  'Drizzle ORM': 'drizzle-orm',
  React: 'react',
  'Base UI': '@base-ui/react',
  // A registry snapshot, not an installed package, until the `shadcn` devDependency lands with
  // the snapshot; from then Shadcn Registry Drift binds the pin to the snapshot's manifest.
  'shadcn/ui': null,
  'Tailwind CSS': 'tailwindcss',
  'TanStack Query': '@tanstack/react-query',
  'TanStack Table': '@tanstack/react-table',
  'TanStack Virtual': '@tanstack/react-virtual',
  '@dnd-kit': '@dnd-kit/core',
  FullCalendar: '@fullcalendar/react',
  recharts: 'recharts',
  cmdk: 'cmdk',
  'react-day-picker': 'react-day-picker',
  'react-resizable-panels': 'react-resizable-panels',
  'Embla Carousel': 'embla-carousel-react',
  'input-otp': 'input-otp',
  'CodeMirror 6': '@codemirror/state',
  Tiptap: '@tiptap/react',
}

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

/** One thing that is wrong. Findings are never floored — zero is healthy. */
export interface Finding {
  readonly where: string
  readonly problem: string
}

/** One doc that declined the check, with its stated reason. Always printed. */
export interface OptOut {
  readonly where: string
  readonly reason: string
}

export interface Manifest {
  readonly specs: Readonly<Record<string, string>>
}

export interface Evaluation {
  readonly findings: readonly Finding[]
  readonly optOuts: readonly OptOut[]
  readonly declaringDocs: number
  readonly coreStackRows: number
  readonly checkedPackages: number
}

// -----------------------------------------------------------------------------
// Pure extraction + comparison
// -----------------------------------------------------------------------------

/** Flatten every dependency map `package.json` carries into one name -> spec map. */
export const readManifest = (json: string): Manifest => {
  const parsed = JSON.parse(json) as Record<string, unknown>
  const pick = (key: string): Record<string, string> => {
    const value = parsed[key]
    return typeof value === 'object' && value !== null ? (value as Record<string, string>) : {}
  }
  return {
    specs: {
      ...pick('dependencies'),
      ...pick('devDependencies'),
      ...pick('optionalDependencies'),
      // `overrides` last: an override is what actually resolves.
      ...pick('overrides'),
    },
  }
}

const stripDecoration = (line: string): string => line.replace(/[`*]/g, '')

/** `**Version**: …` — the header form only, unwindowed, at most once per file. */
export const extractVersionLine = (content: string): string | undefined => {
  const matches = [...content.matchAll(/^\*\*Version\*\*:\s*(.+)$/gm)]
  return matches.length === 1 ? matches[0]?.[1]?.trim() : undefined
}

export const countVersionLines = (content: string): number =>
  [...content.matchAll(/^\*\*Version\*\*:\s*(.+)$/gm)].length

/** `**Package**: …` — the companion declaration this check requires. */
export const extractPackageLine = (content: string): string | undefined => {
  const matches = [...content.matchAll(/^\*\*Package\*\*:\s*(.+)$/gm)]
  return matches.length === 1 ? matches[0]?.[1]?.trim() : undefined
}

/** `none (reason)` — the explicit opt-out, reason required and non-empty. */
export const parseOptOut = (packageLine: string): string | undefined => {
  const match = /^none\s*\((.+)\)\s*$/i.exec(stripDecoration(packageLine).trim())
  return match?.[1]?.trim() || undefined
}

/** Split a `**Package**:` line into bare npm names. */
export const parsePackageNames = (packageLine: string): readonly string[] =>
  stripDecoration(packageLine)
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Does `versionLine` pin `name` at `spec`?
 *
 * With ONE package named, the spec alone is enough — `**Version**: ^4.5.4` is
 * unambiguous once the `**Package**:` line says what it pins. With SEVERAL, the
 * name and the spec must be adjacent (`@dnd-kit/core ^6.3.1`, or `name@spec`),
 * so a sibling's identical range cannot satisfy the wrong row.
 */
export const versionLineDeclares = (
  versionLine: string,
  name: string,
  spec: string,
  sole: boolean
): boolean => {
  const plain = stripDecoration(versionLine)
  if (sole) return plain.includes(spec)
  return new RegExp(`${escapeRegExp(name)}\\s*[@\\s]\\s*${escapeRegExp(spec)}`).test(plain)
}

/** Check one `docs/infrastructure` file. Returns findings and any opt-out. */
export const evaluateDoc = (
  relPath: string,
  content: string,
  manifest: Manifest
): {
  readonly findings: readonly Finding[]
  readonly optOut?: OptOut
  readonly checked: number
} => {
  const versionCount = countVersionLines(content)
  if (versionCount === 0) return { findings: [], checked: 0 }
  if (versionCount > 1) {
    return {
      findings: [
        {
          where: relPath,
          problem: `${versionCount} \`**Version**:\` lines — this check cannot say which is authoritative`,
        },
      ],
      checked: 0,
    }
  }

  const versionLine = extractVersionLine(content)
  if (versionLine === undefined) {
    return {
      findings: [{ where: relPath, problem: '`**Version**:` matched but captured nothing' }],
      checked: 0,
    }
  }

  const packageLine = extractPackageLine(content)
  if (packageLine === undefined) {
    return {
      findings: [
        {
          where: relPath,
          problem:
            'declares `**Version**:` but no `**Package**:` line — add ' +
            '``**Package**: `<npm-name>` `` (or `**Package**: none (<reason>)`) so the ' +
            'version has something to be checked against',
        },
      ],
      checked: 0,
    }
  }

  const optOutReason = parseOptOut(packageLine)
  if (optOutReason !== undefined) {
    return { findings: [], optOut: { where: relPath, reason: optOutReason }, checked: 0 }
  }

  const names = parsePackageNames(packageLine)
  if (names.length === 0) {
    return {
      findings: [{ where: relPath, problem: '`**Package**:` line names no package' }],
      checked: 0,
    }
  }

  const sole = names.length === 1
  const findings = names.flatMap((name): readonly Finding[] => {
    const spec = manifest.specs[name]
    if (spec === undefined) {
      return [
        {
          where: relPath,
          problem: `\`**Package**:\` names \`${name}\`, which is not in package.json — either the doc outlived the dependency, or the name is misspelled`,
        },
      ]
    }
    if (!versionLineDeclares(versionLine, name, spec, sole)) {
      return [
        {
          where: relPath,
          problem: `\`${name}\` resolves to \`${spec}\` in package.json, but \`**Version**: ${versionLine}\` does not say so`,
        },
      ]
    }
    return []
  })

  return { findings, checked: names.length }
}

/**
 * Narrow to the body of one `## <heading>` section. Copied in spirit from
 * `check-bun-version-drift.ts`, and load-bearing for the same reason: AGENTS.md
 * carries a SECOND table whose first column repeats these display names (the
 * llms.txt URL table), and a row-shaped regex over the whole file matches both.
 */
export const sliceSection = (content: string, heading: string): string | undefined => {
  const start = new RegExp(`^##\\s+${heading}\\s*$`, 'm').exec(content)
  if (start === null) return undefined
  const rest = content.slice(start.index + start[0].length)
  const end = /^#{1,2}\s+\S/m.exec(rest)
  return end === null ? rest : rest.slice(0, end.index)
}

export interface CoreStackRow {
  readonly name: string
  readonly versionCell: string
}

/** Parse `| **Name** | version | … |` rows out of the Core Stack section. */
export const parseCoreStackRows = (section: string): readonly CoreStackRow[] =>
  [...section.matchAll(/^\|\s*\*\*([^*|]+)\*\*\s*\|\s*([^|]+?)\s*\|/gm)].map((match) => ({
    name: (match[1] ?? '').trim(),
    versionCell: (match[2] ?? '').trim(),
  }))

export const evaluateCoreStack = (
  content: string,
  manifest: Manifest
): {
  readonly findings: readonly Finding[]
  readonly optOuts: readonly OptOut[]
  readonly rows: number
  readonly checked: number
} => {
  const section = sliceSection(content, 'Core Stack')
  if (section === undefined) {
    return {
      findings: [
        {
          where: AGENTS_MD_PATH,
          problem: 'no `## Core Stack` heading — the anchor this check keys on has moved',
        },
      ],
      optOuts: [],
      rows: 0,
      checked: 0,
    }
  }

  const rows = parseCoreStackRows(section)
  const optOuts: OptOut[] = []
  const findings = rows.flatMap((row): readonly Finding[] => {
    if (!(row.name in CORE_STACK_PACKAGES)) {
      return [
        {
          where: `${AGENTS_MD_PATH} (Core Stack)`,
          problem: `row \`${row.name}\` is not in CORE_STACK_PACKAGES — an unmapped row is an UNCHECKED row. Map it to its npm package, or to \`null\` with a reason.`,
        },
      ]
    }
    const name = CORE_STACK_PACKAGES[row.name]
    if (name === null || name === undefined) {
      optOuts.push({
        where: `${AGENTS_MD_PATH} (Core Stack) — ${row.name}`,
        reason: 'mapped to null in CORE_STACK_PACKAGES (not an npm package, or gated elsewhere)',
      })
      return []
    }
    const spec = manifest.specs[name]
    if (spec === undefined) {
      return [
        {
          where: `${AGENTS_MD_PATH} (Core Stack)`,
          problem: `row \`${row.name}\` maps to \`${name}\`, which is not in package.json`,
        },
      ]
    }
    if (!stripDecoration(row.versionCell).includes(spec)) {
      return [
        {
          where: `${AGENTS_MD_PATH} (Core Stack)`,
          problem: `row \`${row.name}\` shows \`${row.versionCell}\` but \`${name}\` resolves to \`${spec}\``,
        },
      ]
    }
    return []
  })

  return {
    findings,
    optOuts,
    rows: rows.length,
    checked: rows.filter((r) => CORE_STACK_PACKAGES[r.name] != null).length,
  }
}

// -----------------------------------------------------------------------------
// Reporting
// -----------------------------------------------------------------------------

export const FIX_HINT = [
  '  Every `**Version**:` header in docs/infrastructure/ must be backed by a',
  '  `**Package**:` line naming the npm package(s) it pins, and must quote the',
  '  spec `package.json` actually resolves. To fix:',
  '',
  '    1. read the real spec out of package.json (never off another doc);',
  '    2. update the `**Version**:` line to match it verbatim;',
  '    3. if the doc pins nothing installable, say so explicitly:',
  '         **Package**: none (Docker image / runtime built-in / gated elsewhere)',
  '',
  '  AGENTS.md Core Stack rows are gated the same way, through the',
  '  CORE_STACK_PACKAGES map in scripts/drift/check-doc-version-drift.ts.',
].join('\n')

export const report = (evaluation: Evaluation): DriftOutcome => {
  const { findings, optOuts, declaringDocs, coreStackRows, checkedPackages } = evaluation

  const header = [
    'Doc Version Header Drift Check',
    `Walked ${declaringDocs} declaring doc(s) under ${DOCS_GLOB}`,
    `Parsed ${coreStackRows} Core Stack row(s) in ${AGENTS_MD_PATH}`,
    `Compared ${checkedPackages} package pin(s) against package.json`,
  ]

  const optOutLines =
    optOuts.length === 0
      ? ['', 'Opt-outs: none.']
      : [
          '',
          `Opt-outs (${optOuts.length}) — listed, never silently skipped:`,
          ...optOuts.map((o) => `  ${o.where} — ${o.reason}`),
        ]

  if (declaringDocs < MIN_DECLARING_DOCS) {
    return {
      ok: false,
      report: [
        ...header,
        '',
        `Corpus floor breached: ${declaringDocs} declaring docs < ${MIN_DECLARING_DOCS}.`,
        '  This population does not shrink when the check succeeds, so a drop means',
        '  the walk or the `**Version**:` anchor has gone blind — NOT that the docs',
        '  got cleaner. Zero findings from a blind walk is the failure this floor',
        '  exists to catch. Lower the floor only alongside a deliberate deletion.',
      ].join('\n'),
    }
  }

  if (coreStackRows < MIN_CORE_STACK_ROWS) {
    return {
      ok: false,
      report: [
        ...header,
        '',
        `Core Stack floor breached: ${coreStackRows} rows < ${MIN_CORE_STACK_ROWS}.`,
        '  The table shrank or the row regex stopped matching. Either way the check',
        '  is no longer reading what it claims to read.',
      ].join('\n'),
    }
  }

  if (findings.length > 0) {
    return {
      ok: false,
      report: [
        ...header,
        ...optOutLines,
        '',
        `${findings.length} version declaration(s) disagree with package.json:`,
        '',
        ...findings.map((f) => `  ${f.where}\n      ${f.problem}`),
        '',
        FIX_HINT,
      ].join('\n'),
    }
  }

  return {
    ok: true,
    report: [
      ...header,
      ...optOutLines,
      '',
      'No drift — every declared version matches package.json.',
    ].join('\n'),
  }
}

// -----------------------------------------------------------------------------
// Filesystem shell
// -----------------------------------------------------------------------------

const listDocs = async (): Promise<readonly string[]> => {
  const found: string[] = []
  for await (const path of new Bun.Glob(DOCS_GLOB).scan({ cwd: ROOT, onlyFiles: true })) {
    found.push(path)
  }
  return found.sort()
}

export const runDocVersionDriftAsync = async (): Promise<DriftOutcome> => {
  const manifest = readManifest(readFileSync(resolve(ROOT, 'package.json'), 'utf-8'))
  const docs = await listDocs()

  if (docs.length === 0) {
    return {
      ok: false,
      report: `Doc version drift: ${DOCS_GLOB} matched ZERO files — the check is doing nothing.`,
    }
  }

  const perDoc = docs.map((relPath) =>
    evaluateDoc(relPath, readFileSync(resolve(ROOT, relPath), 'utf-8'), manifest)
  )
  const agents = evaluateCoreStack(readFileSync(resolve(ROOT, AGENTS_MD_PATH), 'utf-8'), manifest)

  const declaringDocs = docs.filter(
    (relPath) => countVersionLines(readFileSync(resolve(ROOT, relPath), 'utf-8')) > 0
  ).length

  return report({
    findings: [...perDoc.flatMap((r) => r.findings), ...agents.findings],
    optOuts: [...perDoc.flatMap((r) => (r.optOut ? [r.optOut] : [])), ...agents.optOuts],
    declaringDocs,
    coreStackRows: agents.rows,
    checkedPackages: perDoc.reduce((sum, r) => sum + r.checked, 0) + agents.checked,
  })
}

const main = async (): Promise<number> => {
  const outcome = await runDocVersionDriftAsync()
  if (outcome.ok) {
    console.log(outcome.report)
    return 0
  }
  printStderr(outcome.report)
  return 1
}

if (import.meta.main) {
  process.exit(await main())
}
