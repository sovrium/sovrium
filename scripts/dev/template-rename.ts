#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run template:rename <old-slug> <job-slug>` — the mechanical half of giving a
 * template the name of the job it does.
 *
 *     bun run template:rename tool-alternative inventory --dry-run
 *     bun run template:rename tool-alternative inventory --skip docs/some/file.md
 *
 * It moves the template's four directories with `git mv` (overlay, generated tree, specs,
 * stories), edits its overlay (`formerly`, `replaces`), the catalogue's `order`, `ready`
 * and `bringIn`, and the ratchet of vendor-named templates, and rewrites every reference that
 * can only mean the template: the slug, the paths, the id prefixes. Tracked files only.
 *
 * A template is named for the job it does; a tool's name is an import fact. So the tool's
 * bare name is never rewritten: where it still names the TEMPLATE, the line is listed for a
 * person, and everywhere else it is one count.
 *
 * Everything is planned before the first write (`template-rename-plan.ts`), so a refusal
 * leaves the tree as it was. Generated files are not edited: the run ends with the commands
 * that rewrite them. A job slug that is already a template is a merge, which this refuses
 * with the steps it needs; `bun run template:merge` (`template-merge.ts`) does those.
 *
 * Flags: `--dry-run` prints the plan and writes nothing; `--skip <path>`, repeatable, leaves
 * a file a peer holds and lists what is still to do there.
 *
 * Exit codes: 0 renamed (or planned, with --dry-run), 1 refused or failed, 2 bad arguments.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Effect from 'effect/Effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { REPO_ROOT } from '../lib/drift/walk'
import { CommandService, CommandServiceLive } from '../lib/effect/command-service'
import { withNoLazyFetch } from '../lib/git-env'
import { catalogueSlugs } from '../lib/template-names'
import { CATALOG_PATH, TEMPLATE_CATALOGUE } from '../lib/template-root'
import { parseTemplateVendors, TEMPLATE_VENDORS_FILE } from '../lib/template-vendors'
import {
  DESKTOP_CHECK,
  movedPath,
  NAMED_BASELINE,
  OVERLAYS_DIR,
  planRename,
  REGENERATE,
  relocate,
  type RenameContext,
  type RenameOptions,
  type RenamePlan,
  type UndecidedLine,
} from './template-rename-plan'
import { UNDECIDED_REASONS, type UndecidedReason } from './template-rename-text'

export const USAGE =
  'Usage: bun run template:rename <old-slug> <job-slug> [--dry-run] [--skip <path>]…'

/** argv (after the script) to options, or the reason it cannot be. Pure. */
export const parseRenameArgs = (
  argv: readonly string[]
): { readonly options: RenameOptions } | { readonly error: string } => {
  const positional: string[] = []
  const skip: string[] = []
  let dryRun = false
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? ''
    if (arg === '--dry-run') dryRun = true
    else if (arg === '--skip') {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) return { error: '--skip needs a path' }
      skip.push(value.replace(/^\.\//, '').replace(/\/$/, ''))
      index += 1
    } else if (arg.startsWith('--')) return { error: `unknown flag ${arg}` }
    else positional.push(arg)
  }
  const [oldSlug, jobSlug, ...extra] = positional
  if (oldSlug === undefined || jobSlug === undefined) {
    return { error: 'the old slug and the job slug are both needed' }
  }
  if (extra.length > 0) return { error: `two slugs only, got ${positional.join(', ')}` }
  return { options: { oldSlug, jobSlug, skip, dryRun } }
}

// =============================================================================
// The report
// =============================================================================

export const plural = (count: number, word: string): string =>
  `${count} ${word}${count === 1 ? '' : 's'}`

/** `path:12,40`, one row per file: for lines that need a look rather than an answer. */
const linesByFile = (
  lines: readonly UndecidedLine[],
  shown: (path: string) => string
): readonly string[] =>
  [...Map.groupBy(lines, ({ path }) => path)].map(
    ([path, found]) => `    ${shown(path)}:${found.map(({ line }) => line).join(',')}`
  )

const undecidedSection = (plan: RenamePlan, dryRun: boolean): readonly string[] => {
  // A dry run names the files where they are, a real one where they went.
  const shown = (path: string): string => (dryRun ? path : movedPath(path, plan.moves))
  const reasons = Object.keys(UNDECIDED_REASONS) as readonly UndecidedReason[]
  return [
    `Left to a person (${plural(plan.undecided.length, 'line')}):`,
    ...reasons.flatMap((reason) => {
      const lines = plan.undecided.filter((line) => line.reason === reason)
      return lines.length === 0
        ? []
        : [
            '',
            `  ${UNDECIDED_REASONS[reason]} (${lines.length})`,
            ...(reason === 'formerJob'
              ? linesByFile(lines, shown)
              : lines.map(({ path, line, text }) => `    ${shown(path)}:${line}: ${text}`)),
          ]
    }),
    '',
    `  Not listed: ${plural(plan.importFacts.lines, 'line')} in ${plural(plan.importFacts.files, 'file')} name the tool as an import fact` +
      (plan.studyLines === 0
        ? ''
        : `; ${plural(plan.studyLines, 'line')} of the study of the tool`) +
      (plan.historyLines === 0
        ? ''
        : `; ${plural(plan.historyLines, 'line')} of decision records, prose of their day`) +
      '.',
  ]
}

const regenerateSection = (): readonly string[] => [
  'Regenerate, in this order:',
  ...REGENERATE.map(({ command, why }, index) => `  ${index + 1}. ${command}  (${why})`),
  '  SPEC-PROGRESS.md is rewritten by `bun run progress` after the merge; a lane never runs',
  '  `bun run progress --update-stories`.',
]

/** One numbered step of a closing list, its other lines set under the first. */
export const numbered = (step: number, lines: readonly string[]): readonly string[] =>
  lines.map((line, index) => (index === 0 ? `  ${step}. ${line}` : `     ${line}`))

/** What the tree looks like after a real run, and the order that keeps each file's history. */
const beforeCommitting = (): readonly string[] => [
  'Before you commit:',
  '  1. The index holds the moves alone, the working tree the edits. Commit the stories as a pure',
  '     move first, or `stories.md`, whose tables all change width, loses its history:',
  '       git reset -q -- scripts src specs && git commit',
  '     That unstages the other moves: add their old and new paths with their edits, by path.',
  '  2. Until then nobody else commits in this worktree: a commit would take the staged moves.',
  '  3. `name:` in overlay.yaml must name the job, or `Competitor Name Drift` fails.',
  ...numbered(4, DESKTOP_CHECK),
]

const FILES_SHOWN = 4

/** The plan as the terminal prints it. Pure. */
export const renderReport = (plan: RenamePlan, options: RenameOptions): string => {
  const { oldSlug, jobSlug, dryRun } = options
  const title = `template:rename ${oldSlug} -> ${jobSlug}`
  if (plan.refusals.length > 0) {
    return [
      `${title}: refused, nothing written.`,
      ...plan.refusals.map((refusal) => `  - ${refusal}`),
      ...(plan.mergeSteps.length === 0
        ? []
        : [
            '',
            'What the merge needs, in order:',
            ...plan.mergeSteps.map((step, index) => `  ${index + 1}. ${step}`),
            '',
            'One command does the mechanical part of these steps, and prints the rest:',
            `  bun run template:merge ${oldSlug} --into ${jobSlug} --dry-run`,
          ]),
    ].join('\n')
  }
  const references = plan.edits.reduce((total, { count }) => total + count, 0)
  return [
    `${title}${dryRun ? ' (dry run, nothing written)' : ''}`,
    '',
    `${dryRun ? 'Would move' : 'Moved'}:`,
    ...plan.moves.map(({ from, to }) => `  ${from} -> ${to}`),
    '',
    `${dryRun ? 'Would edit' : 'Edited'} ${plural(plan.edits.length, 'file')}, ${plural(references, 'reference')}:`,
    ...plan.edits.map(({ path, count }) => `  ${String(count).padStart(4)}  ${path}`),
    '',
    'Left alone:',
    ...plan.leftAlone.map(
      ({ reason, files }) =>
        `  ${reason}: ${files.slice(0, FILES_SHOWN).join(', ')}` +
        (files.length > FILES_SHOWN ? ` and ${files.length - FILES_SHOWN} more` : '')
    ),
    ...(plan.skipped.length === 0
      ? []
      : [
          '',
          'Skipped, still to do:',
          ...plan.skipped.flatMap(({ path, lines }) =>
            lines.map(({ line, text }) => `  ${path}:${line}: ${text}`)
          ),
        ]),
    '',
    ...regenerateSection(),
    '',
    ...undecidedSection(plan, dryRun),
    ...(dryRun ? [] : ['', ...beforeCommitting()]),
  ].join('\n')
}

// =============================================================================
// The tree
// =============================================================================

/** A git command that must succeed, its stdout. */
export const git = (args: readonly string[], root: string) =>
  Effect.gen(function* () {
    const command = yield* CommandService
    const result = yield* command.spawn(['git', ...args], {
      cwd: root,
      env: withNoLazyFetch({}),
      throwOnError: false,
    })
    return result
  })

/** The formats `bun fmt` reads. */
export const FORMATTED = /\.(?:[cm]?[jt]sx?|json|md|ya?ml|css|html)$/

/** The paths of a `-z` listing. */
export const paths = (stdout: string): readonly string[] =>
  stdout.split('\0').filter((path) => path !== '')

export const readContext = (options: RenameOptions, root: string) =>
  Effect.gen(function* () {
    const read = (path: string): string => readFileSync(join(root, path), 'utf8')
    const entries = JSON.parse(read(CATALOG_PATH)) as RenameContext['entries']
    const { vendors } = parseTemplateVendors(read(TEMPLATE_VENDORS_FILE))
    const { importFrom = [], formerly = [] } = entries[options.oldSlug] ?? {}
    const listed = yield* git(['ls-files', '-z', '--', '.', ':(exclude)vendor'], root)
    // One search for every name a line could hold, so that only those files are read.
    const words = [
      options.oldSlug,
      options.jobSlug,
      ...formerly,
      ...importFrom,
      ...vendors
        .filter((vendor) => vendor.importTools.some((tool) => importFrom.includes(tool)))
        .map((vendor) => vendor.name),
    ]
    const found = yield* git(
      [
        ...['grep', '-lIiFz'],
        ...words.flatMap((word) => ['-e', word]),
        ...['--', '.', ':(exclude)vendor'],
      ],
      root
    )
    const tracked = paths(listed.stdout)
    if (listed.exitCode !== 0 || tracked.length === 0) {
      return yield* Effect.die(new Error(`git ls-files failed: ${listed.stderr}`))
    }
    // Exit 1 is "no match", which the plan reports as an unknown slug.
    if (found.exitCode > 1) return yield* Effect.die(new Error(`git grep failed: ${found.stderr}`))
    const readable = new Set([...paths(found.stdout), TEMPLATE_CATALOGUE, NAMED_BASELINE])
    const context: RenameContext = {
      order: catalogueSlugs(root),
      entries,
      vendors,
      tracked,
      exists: (path) => existsSync(join(root, path)),
      read: (path) =>
        readable.has(path) ||
        (path.startsWith(`${OVERLAYS_DIR}/`) && /\/(?:overlay|template)\.yaml$/.test(path))
          ? existsSync(join(root, path))
            ? read(path)
            : undefined
          : undefined,
    }
    return context
  })

/** Move, write, format. Each step says what it was doing when it fails. */
const applyPlan = (plan: RenamePlan, root: string) =>
  Effect.gen(function* () {
    for (const [index, { from, to }] of plan.moves.entries()) {
      const moved = yield* git(['mv', from, to], root)
      if (moved.exitCode !== 0) {
        const done = plan.moves
          .slice(0, index)
          .map((move) => `\n  moved: ${move.from} -> ${move.to}`)
        return yield* Effect.die(
          new Error(
            `git mv ${from} ${to}: ${moved.stderr.trim()}\nNo file was edited.${done.join('')}`
          )
        )
      }
    }
    const written = plan.edits.map(({ path, text }) => {
      const target = movedPath(path, plan.moves)
      writeFileSync(join(root, target), text)
      return target
    })
    const command = yield* CommandService
    const formatted = yield* command.spawn(
      [process.execPath, 'fmt', ...written.filter((path) => FORMATTED.test(path))],
      { cwd: root, throwOnError: false }
    )
    return formatted.exitCode === 0 ? undefined : formatted.stderr.trim()
  })

/** Plan, write unless refused or dry, print. The exit code. */
export const renameTemplate = (options: RenameOptions, root: string) =>
  Effect.gen(function* () {
    const plan = planRename(options, yield* readContext(options, root))
    const refused = plan.refusals.length > 0
    const unformatted = refused || options.dryRun ? undefined : yield* applyPlan(plan, root)
    const edited = new Map(
      plan.edits.map(({ path }) => [path, join(root, movedPath(path, plan.moves))] as const)
    )
    const undecided =
      refused || options.dryRun
        ? plan.undecided
        : relocate(plan.undecided, (path) => {
            const file = edited.get(path)
            return file === undefined ? undefined : readFileSync(file, 'utf8')
          })
    console.log(renderReport({ ...plan, undecided }, options))
    if (unformatted !== undefined) {
      printStderr(`template:rename: renamed, but \`bun fmt\` failed:\n${unformatted}`)
    }
    return refused || unformatted !== undefined ? 1 : 0
  })

if (import.meta.main) {
  const parsed = parseRenameArgs(process.argv.slice(2))
  if ('error' in parsed) {
    printStderr(`template:rename: ${parsed.error}\n${USAGE}`)
    process.exit(2)
  }
  try {
    process.exit(
      await Effect.runPromise(
        renameTemplate(parsed.options, REPO_ROOT).pipe(Effect.provide(CommandServiceLive))
      )
    )
  } catch (error: unknown) {
    printStderr(`template:rename: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
