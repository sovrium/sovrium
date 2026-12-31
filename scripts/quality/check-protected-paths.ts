#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Protected Paths — a change to what steers the agents, the hooks or CI is
 * reviewed on its own.
 *
 * A pull request that touches a protected path may touch nothing else, except the
 * baselines of {@link COMPANION_BASELINES}. A line added to an agent instruction
 * or a workflow changes what every later run does and what every gate proves, and
 * it is easy to miss inside a large product diff.
 *
 *   bun scripts/quality/check-protected-paths.ts --changed-files <file>
 *
 * `<file>` holds the changed paths, deletions and both sides of a rename
 * included, separated by NUL (`git diff --name-only --no-renames -z`) or by
 * newlines. Exit 0 when the change is not mixed, 1 when it is, 2 when there is
 * no list to read: an empty list is a broken measurement, never a pass.
 *
 * Two callers. The `Protected Paths` job of `.github/workflows/guards.yml` runs
 * the BASE branch's copy of this file on a pull request, before anything is
 * installed, so it imports nothing but `node:` built-ins. `bun run gates:lane`
 * calls {@link protectedPathsNote} and prints a note, never a red: a maintainer's
 * lane may mix both, and the ruleset judges the pull request.
 *
 * A change to `.github/workflows/**` is read by a maintainer before its run is
 * approved.
 */

import { readFileSync } from 'node:fs'

/**
 * The protected paths: a directory ends in `/`, anything else is one file. The
 * pointers and the two generated folders are what another tool than Claude Code
 * reads, and they change with their source, never apart from it. The folder that
 * says what the copies leave out is here for the same reason.
 */
export const PROTECTED_PATHS = [
  '.claude/',
  '.cursor/',
  '.github/copilot-instructions.md',
  '.github/workflows/',
  'AGENTS.md',
  'CLAUDE.md',
  'GEMINI.md',
  'docs/contributing/playbooks/',
  'docs/contributing/rules/',
  'scripts/hooks/',
  'scripts/lib/agent-instructions/',
] as const

/**
 * The two baselines that move with a protected file and with nothing else to
 * review: `Public Content` counts findings per file and fails until its row is
 * lowered in the same commit, and `Instruction Budget` holds the size of each
 * instruction file. Refusing them beside the file they measure would ask for a
 * pull request that another gate refuses. By exact path: no other baseline, and
 * no other JSON, reads as a companion.
 */
export const COMPANION_BASELINES: ReadonlySet<string> = new Set([
  'scripts/baselines/instruction-budget.json',
  'scripts/baselines/public-content.json',
])

/** Whether one repository-relative path is protected. Case-insensitive, as the maintainers' disks are. Pure. */
export const isProtectedPath = (path: string): boolean => {
  const lower = path.toLowerCase()
  return PROTECTED_PATHS.some((entry) =>
    entry.endsWith('/') ? lower.startsWith(entry.toLowerCase()) : lower === entry.toLowerCase()
  )
}

export interface ProtectedPathsVerdict {
  /** True when protected and other paths are in the same change. */
  readonly mixed: boolean
  readonly guarded: readonly string[]
  /** Neither protected nor a companion baseline. */
  readonly others: readonly string[]
}

/** Split a change into its protected and its other paths, companions in neither. Pure. */
export const judgeProtectedPaths = (files: readonly string[]): ProtectedPathsVerdict => {
  const guarded = files.filter(isProtectedPath)
  const others = files.filter((file) => !isProtectedPath(file) && !COMPANION_BASELINES.has(file))
  return { mixed: guarded.length > 0 && others.length > 0, guarded, others }
}

/** Read a list separated by NUL when it holds one, by newlines otherwise. Pure. */
export const parseChangedFiles = (text: string): readonly string[] =>
  text.split(text.includes('\0') ? '\0' : /\r?\n/).filter((path) => path !== '')

const SHOWN = 10

/** Control characters out: a path is a stranger's text and this goes to a CI log. Pure. */
const printable = (path: string): string => path.replace(/[^\u0020-\u007e\u00a0-\uffff]/g, '?')

const listed = (paths: readonly string[]): readonly string[] => [
  ...paths.slice(0, SHOWN).map((path) => `  ${printable(path)}`),
  ...(paths.length > SHOWN ? [`  and ${paths.length - SHOWN} more`] : []),
]

/** The failure text of a mixed change. Pure. */
export const describeMixedChange = (verdict: ProtectedPathsVerdict): string =>
  [
    `Protected Paths: this change touches ${verdict.guarded.length} protected path(s) and ${verdict.others.length} other(s).`,
    'Protected:',
    ...listed(verdict.guarded),
    'Other:',
    ...listed(verdict.others),
    'Fix: move the protected files to a pull request of their own.',
  ].join('\n')

/** The note `gates:lane` prints for a mixed change; undefined otherwise. Pure. */
export const protectedPathsNote = (files: readonly string[]): string | undefined => {
  const { mixed, guarded, others } = judgeProtectedPaths(files)
  return mixed
    ? `PROTECTED PATHS: ${guarded.length} protected file(s) (${guarded.slice(0, 3).join(', ')}${guarded.length > 3 ? ', …' : ''}) in a change with ${others.length} other(s). As a pull request it would be refused: split it.`
    : undefined
}

/** The exit code and the text for one list. Pure. */
export const reportFor = (
  files: readonly string[]
): { readonly code: 0 | 1 | 2; readonly text: string } => {
  if (files.length === 0) {
    return {
      code: 2,
      text: 'Protected Paths: the list of changed files is empty; nothing checked.',
    }
  }
  const verdict = judgeProtectedPaths(files)
  return verdict.mixed
    ? { code: 1, text: describeMixedChange(verdict) }
    : {
        code: 0,
        text: `Protected Paths: ${files.length} changed file(s), ${verdict.guarded.length} protected; not mixed.`,
      }
}

if (import.meta.main) {
  const [flag, path, ...rest] = process.argv.slice(2)
  if (flag !== '--changed-files' || path === undefined || rest.length > 0) {
    process.stderr.write('Usage: bun check-protected-paths.ts --changed-files <file>\n')
    process.exit(2)
  }
  const { code, text } = reportFor(parseChangedFiles(readFileSync(path, 'utf8')))
  ;(code === 0 ? process.stdout : process.stderr).write(`${text}\n`)
  process.exit(code)
}
