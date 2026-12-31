#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run template:merge <folded-slug> --into <job-slug>` — the mechanical half of folding
 * one template into another, when a job takes in several.
 *
 *     bun run template:merge tool-alternative --into bakery --dry-run
 *     bun run template:merge tool-alternative --into bakery --keep survivors.txt
 *
 * The first template of the job takes its name with `template:rename`; each other one is one
 * run of this. The target keeps its files. It gains every name and import tool of the folded
 * template, so each old name still opens a template, and its "Coming from" entries after its
 * own, since the generator refuses a tool nobody explains. The folded one's overlay, generated
 * tree and rows go, its `ready` mark with them; its `bringIn` page goes to a target without one. Every reference that can only mean the folded template is rewritten to
 * the target or listed with its line.
 *
 * WHAT SURVIVES IS NOT DECIDED HERE. `--dry-run` alone prints the list of the folded stories
 * and specs. Keep the rows that survive and pass the file with `--keep`: those stories and
 * specs move in beside the target's, numbered after its highest id, with every pointer to
 * them. `--keep all` and `--keep none` are the two short answers. A test that was not kept,
 * in a file that moves for another, is listed for deletion, never cut out.
 *
 * The added entries still speak of the folded template's demo: the report names them, and a
 * person re-reads them. The pages, tables and demo data of the folded template are listed
 * against the target's and moved by nobody: they stay readable in the last commit.
 *
 * Flags: `--dry-run` prints the plan and writes nothing; `--skip <path>`, repeatable, leaves
 * a file a peer holds and lists what is still to do there.
 *
 * Exit codes: 0 merged (or planned, with --dry-run), 1 refused or failed, 2 bad arguments.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import * as Effect from 'effect/Effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { REPO_ROOT } from '../lib/drift/walk'
import { CommandService, CommandServiceLive } from '../lib/effect/command-service'
import { templateNames } from '../lib/template-names'
import {
  TEMPLATE_APPS_DIR,
  TEMPLATE_CATALOGUE,
  TEMPLATE_SPECS_DIR,
  TEMPLATES_ROOT,
} from '../lib/template-root'
import { idRuns, parseKeepList, type Keep } from './template-merge-ids'
import {
  MERGE_BASELINES,
  planMerge,
  type MergeContext,
  type MergeOptions,
  type MergePlan,
  type MergeUndecided,
} from './template-merge-plan'
import { MERGE_REASONS, type MergeReason } from './template-merge-text'
import { FORMATTED, git, numbered, paths, plural, readContext } from './template-rename'
import { DESKTOP_CHECK, OVERLAYS_DIR, REGENERATE, relocate } from './template-rename-plan'

export const USAGE =
  'Usage: bun run template:merge <folded-slug> --into <job-slug> [--keep <file>|all|none] [--dry-run] [--skip <path>]…'

export interface MergeArgs extends Omit<MergeOptions, 'keep'> {
  /** `all`, `none` or the path of a keep list. */
  readonly keep: string | undefined
}

/** argv (after the script) to options, or the reason it cannot be. Pure. */
export const parseMergeArgs = (
  argv: readonly string[]
): { readonly options: MergeArgs } | { readonly error: string } => {
  const positional: string[] = []
  const skip: string[] = []
  const once = new Map<string, string>()
  let dryRun = false
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? ''
    if (arg === '--dry-run') dryRun = true
    else if (arg === '--skip' || arg === '--into' || arg === '--keep') {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) return { error: `${arg} needs a value` }
      if (arg === '--skip') skip.push(value.replace(/^\.\//, '').replace(/\/$/, ''))
      else if (once.has(arg)) return { error: `${arg} is given twice` }
      else once.set(arg, value)
      index += 1
    } else if (arg.startsWith('--')) return { error: `unknown flag ${arg}` }
    else positional.push(arg)
  }
  const [folded, ...extra] = positional
  const target = once.get('--into')
  if (folded === undefined || target === undefined) {
    return { error: 'the folded slug and --into <job-slug> are both needed' }
  }
  if (extra.length > 0) return { error: `one folded slug per run, got ${positional.join(', ')}` }
  return { options: { folded, target, keep: once.get('--keep'), skip, dryRun } }
}

// =============================================================================
// The report
// =============================================================================

/** Paths grouped by directory, a directory per row. */
const byDirectory = (files: readonly string[]): readonly string[] =>
  [...Map.groupBy(files, (file) => dirname(file))].map(
    ([dir, found]) => `    ${dir}/: ${found.map((file) => file.slice(dir.length + 1)).join(', ')}`
  )

/** What became of the folded template's "Coming from" entries. */
const migrateSection = (plan: MergePlan, options: MergeOptions, commit: string) => {
  const { added, kept } = plan.content.migrate
  const { folded, target, dryRun } = options
  if (added.length + kept.length === 0) {
    return [`"Coming from": \`${folded}\` explains no tool, so \`migrate\` stays as it is.`]
  }
  return [
    `"Coming from", in ${OVERLAYS_DIR}/${target}/template.yaml \`migrate\`:`,
    ...(added.length === 0
      ? []
      : [
          `  ${dryRun ? 'Would add' : 'Added'} the entry of: ${added.join(', ')}.`,
          `  To re-read: these steps and notes still speak of the demo of \`${folded}\` ("a page like this`,
          `  app's"). Make each entry true of \`${target}\`, and complete on its own.`,
        ]),
    ...(kept.length === 0
      ? []
      : [
          `  Already told by the target, left as it is: ${kept.join(', ')}. The folded steps, to compare:`,
          `  git show ${commit}:${OVERLAYS_DIR}/${folded}/template.yaml`,
        ]),
  ]
}

const contentSection = (plan: MergePlan, options: MergeOptions, commit: string) => {
  const { onlyFolded, differs, same } = plan.content
  const from = `${OVERLAYS_DIR}/${options.folded}`
  return [
    'Content, a product choice (nothing below is moved):',
    `  Only in \`${options.folded}\` (${plural(onlyFolded.length, 'file')}):`,
    ...byDirectory(onlyFolded),
    `  In both and different (${plural(differs.length, 'file')}); the target's stays:`,
    ...byDirectory(differs),
    `  In both and the same: ${plural(same, 'file')}.`,
    `  Read one after the merge: git show ${commit}:${from}/<path>`,
    '  The demo of each is a business of its own: `name`, `jobs`, `substitutions` and `seed/` keep one.',
  ]
}

const LISTED_BY_FILE: ReadonlySet<MergeReason> = new Set(['droppedId', 'bareNumber', 'formerJob'])

const undecidedSection = (plan: MergePlan, dryRun: boolean): readonly string[] => {
  const place = (line: MergeUndecided) => (dryRun ? line.before : line.after)
  return [
    `Left to a person (${plural(plan.undecided.length, 'line')}):`,
    ...(Object.keys(MERGE_REASONS) as readonly MergeReason[]).flatMap((reason) => {
      const lines = plan.undecided.filter((line) => line.reason === reason)
      if (lines.length === 0) return []
      const rows = LISTED_BY_FILE.has(reason)
        ? [...Map.groupBy(lines, (line) => place(line).path)].map(
            ([path, found]) => `    ${path}:${found.map((line) => place(line).line).join(',')}`
          )
        : lines.map((line) => `    ${place(line).path}:${place(line).line}: ${line.text}`)
      return ['', `  ${MERGE_REASONS[reason]} (${lines.length})`, ...rows]
    }),
  ]
}

/** The keep list to edit: each story, then its specs. */
export const keepList = (plan: MergePlan): readonly string[] => {
  const titles = new Map(plan.specs.map(({ id, title }) => [id, title] as const))
  const told = new Set(plan.stories.flatMap(({ specs }) => specs))
  return [
    ...plan.stories.flatMap(({ id, title, specs }) => [
      `${id}  ${title}`,
      ...specs.map((spec) => `${spec}  ${titles.get(spec) ?? '(no test)'}`),
    ]),
    ...plan.specs
      .filter(({ id }) => !told.has(id))
      .map(({ id, title }) => `${id}  ${title} (in no story)`),
  ]
}

const regenerateSection = (): readonly string[] => [
  'Regenerate, in this order, once the content is settled:',
  ...[
    ...REGENERATE,
    ...MERGE_BASELINES.map(({ command, why }) => ({ command, why: `baseline: ${why}` })),
  ].map(({ command, why }, index) => `  ${index + 1}. ${command}  (${why})`),
  '  SPEC-PROGRESS.md is rewritten by `bun run progress` after the merge; a lane never runs',
  '  `bun run progress --update-stories`.',
]

const FILES_SHOWN = 4

/** The plan as the terminal prints it. Pure. */
export const renderMerge = (plan: MergePlan, options: MergeOptions, commit = 'HEAD'): string => {
  const { folded, target, dryRun, keep } = options
  const title = `template:merge ${folded} into ${target}`
  if (plan.refusals.length > 0) {
    return [
      `${title}: refused, nothing written.`,
      ...plan.refusals.map((refusal) => `  - ${refusal}`),
    ].join('\n')
  }
  const did = (dry: string, real: string): string => (dryRun ? dry : real)
  const references = plan.edits.reduce((total, { count }) => total + count, 0)
  const named = Object.entries(plan.names).filter(([, names]) => names.length > 0)
  return [
    `${title}${did(' (dry run, nothing written)', '')}`,
    ...(keep === undefined
      ? [
          '',
          'Nobody has said which specs and stories survive, so this is drawn as if all did.',
          'The list to choose from is at the end.',
        ]
      : []),
    '',
    `The overlay of \`${target}\` ${did('would say', 'says')}:`,
    ...named.map(([key, names]) => `  ${key}: ${names.join(', ')}`),
    '',
    ...(plan.catalogue.length === 0
      ? []
      : [
          `${TEMPLATE_CATALOGUE} ${did('would say', 'says')}:`,
          ...plan.catalogue.map((note) => `  ${note}`),
          '',
        ]),
    `${did('Would move', 'Moved')}:`,
    ...plan.moves.map(({ from, to }) => `  ${from} -> ${to}`),
    '',
    `${did('Would remove', 'Removed')}:`,
    ...plan.removals.map((path) => `  ${path}`),
    '',
    `${did('Would renumber', 'Renumbered')} ${plural(plan.ids.size, 'id')}:`,
    ...idRuns(new Map([...plan.ids].filter(([id]) => !id.endsWith('-REGRESSION')))).map(
      (run) => `  ${run}`
    ),
    `  Numbered after the highest id of this branch. Check no other branch took them: bun run ids:next APP-TEMPLATE-${target.toUpperCase()}`,
    '',
    `${did('Would edit', 'Edited')} ${plural(plan.edits.length, 'file')}, ${plural(references, 'reference')}:`,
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
    ...migrateSection(plan, options, commit),
    '',
    ...contentSection(plan, options, commit),
    '',
    'Specs: each file that moved boots the target with the accounts and figures of the folded demo,',
    'so it is red until the content is settled. A `-2` in its name marks a file whose name was taken.',
    'Its story moved with the GREEN it had: true again only once the specs are.',
    ...(plan.regressions.length === 0
      ? []
      : ['Rebuild the @regression of:', ...plan.regressions.map((path) => `  ${path}`)]),
    '',
    ...regenerateSection(),
    '',
    ...undecidedSection(plan, dryRun),
    ...(keep === undefined
      ? [
          '',
          'Specs and stories: copy the rows that survive to a file and pass it with --keep.',
          'A spec survives with its story. --keep all and --keep none also answer.',
          '',
          ...keepList(plan),
        ]
      : []),
    ...(dryRun
      ? []
      : [
          '',
          'Before you commit:',
          '  1. The index holds the moves and removals, the working tree the edits. Until both are',
          '     committed nobody else commits in this worktree: a commit would take the staged part.',
          '  2. Stage by path, the product paths (src/, scripts/build/, desktop/) in a commit of their own.',
          '  3. A target that takes in another template needs that commit first, then one more run.',
          ...numbered(4, DESKTOP_CHECK),
        ]),
  ].join('\n')
}

// =============================================================================
// The tree
// =============================================================================

const readMergeContext = (options: MergeArgs, root: string) =>
  Effect.gen(function* () {
    const { folded, target } = options
    const base = yield* readContext(
      { oldSlug: folded, jobSlug: target, skip: options.skip, dryRun: options.dryRun },
      root
    )
    const names = templateNames(folded, base.entries, base.vendors)
    const status = yield* git(
      [
        ...['status', '--porcelain', '-z', '--untracked-files=all', '--'],
        ...[`${OVERLAYS_DIR}/${folded}`, `${TEMPLATES_ROOT}/${folded}`],
        ...names.flatMap((name) => [
          `${TEMPLATE_SPECS_DIR}/${name}`,
          `${TEMPLATE_APPS_DIR}/${name}`,
        ]),
      ],
      root
    )
    if (status.exitCode !== 0) {
      return yield* Effect.die(new Error(`git status failed: ${status.stderr}`))
    }
    const texts = new Map<string, string | undefined>()
    const context: MergeContext = {
      ...base,
      read: (path) => {
        if (!texts.has(path)) texts.set(path, base.read(path))
        return texts.get(path)
      },
      same: (a, b) => readFileSync(join(root, a)).equals(readFileSync(join(root, b))),
      dirty: paths(status.stdout).map((entry) => entry.slice(3)),
    }
    return context
  })

/** A git step of the write, which says what is already done when it fails. */
const gitStep = (args: readonly string[], done: readonly string[], root: string) =>
  git(args, root).pipe(
    Effect.flatMap((result) =>
      result.exitCode === 0
        ? Effect.void
        : Effect.die(
            new Error(
              `git ${args.join(' ')}: ${result.stderr.trim()}\nNo file was edited.` +
                done.map((step) => `\n  done: ${step}`).join('')
            )
          )
    )
  )

/** Move, remove, write, format. What `bun fmt` said when it failed. */
const applyMerge = (plan: MergePlan, root: string) =>
  Effect.gen(function* () {
    const done: string[] = []
    for (const { from, to } of plan.moves) {
      mkdirSync(dirname(join(root, to)), { recursive: true })
      yield* gitStep(['mv', from, to], done, root)
      done.push(`moved ${from} -> ${to}`)
    }
    for (const path of plan.removals) {
      yield* gitStep(['rm', '-r', '-q', '--', path], done, root)
      done.push(`removed ${path}`)
    }
    for (const { path, text } of plan.edits) writeFileSync(join(root, path), text)
    const command = yield* CommandService
    const formatted = yield* command.spawn(
      [
        process.execPath,
        'fmt',
        ...plan.edits.map(({ path }) => path).filter((path) => FORMATTED.test(path)),
      ],
      { cwd: root, throwOnError: false }
    )
    return formatted.exitCode === 0 ? undefined : formatted.stderr.trim()
  })

/** The undecided lines at the numbers the formatter left them. */
const settled = (plan: MergePlan, root: string): readonly MergeUndecided[] => {
  const written = new Set(plan.edits.map(({ path }) => path))
  const placed = relocate(
    plan.undecided.map(({ after, text, source }) => ({
      ...after,
      reason: 'own' as const,
      text,
      source,
    })),
    (path) => (written.has(path) ? readFileSync(join(root, path), 'utf8') : undefined)
  )
  return plan.undecided.map((line, index) => ({
    ...line,
    after: { path: line.after.path, line: placed[index]?.line ?? line.after.line },
  }))
}

const readKeep = (
  given: string | undefined
): { readonly keep: Keep | undefined } | { readonly error: string } => {
  if (given === undefined) return { keep: undefined }
  if (given === 'all') return { keep: 'all' }
  if (given === 'none') return { keep: new Set() }
  return existsSync(given)
    ? parseKeepList(readFileSync(given, 'utf8'))
    : { error: `--keep ${given}: no such file` }
}

/** Plan, write unless refused or dry, print. The exit code. */
export const mergeTemplate = (args: MergeArgs, keep: Keep | undefined, root: string) =>
  Effect.gen(function* () {
    const options: MergeOptions = { ...args, keep }
    const head = yield* git(['rev-parse', '--short=10', 'HEAD'], root)
    const plan = planMerge(options, yield* readMergeContext(args, root))
    const writes = plan.refusals.length === 0 && !options.dryRun
    const unformatted = writes ? yield* applyMerge(plan, root) : undefined
    const shown = writes ? { ...plan, undecided: settled(plan, root) } : plan
    console.log(renderMerge(shown, options, head.stdout.trim()))
    const remains = writes
      ? plan.removals.filter((path) => existsSync(join(root, path))).toSorted()
      : []
    if (remains.length > 0) {
      printStderr(
        `template:merge: ignored files are still there, delete them by hand: ${remains.join(', ')}`
      )
    }
    if (unformatted !== undefined) {
      printStderr(`template:merge: merged, but \`bun fmt\` failed:\n${unformatted}`)
    }
    return plan.refusals.length > 0 || unformatted !== undefined ? 1 : 0
  })

if (import.meta.main) {
  const parsed = parseMergeArgs(process.argv.slice(2))
  const survivors = 'error' in parsed ? parsed : readKeep(parsed.options.keep)
  if ('error' in parsed || 'error' in survivors) {
    const reason = 'error' in parsed ? parsed.error : 'error' in survivors ? survivors.error : ''
    printStderr(`template:merge: ${reason}\n${USAGE}`)
    process.exit(2)
  }
  try {
    process.exit(
      await Effect.runPromise(
        mergeTemplate(parsed.options, survivors.keep, REPO_ROOT).pipe(
          Effect.provide(CommandServiceLive)
        )
      )
    )
  } catch (error: unknown) {
    printStderr(`template:merge: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
