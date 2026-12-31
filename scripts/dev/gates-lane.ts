#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run gates:lane` — a lane's cheap gates as one command.
 *
 *   bun run gates:lane                  # measure the change, run every cheap gate
 *   bun run gates:lane --plan           # print the plan and the suggested domains, run nothing
 *   bun run gates:lane --no-unit        # everything but the whole unit suite
 *   bun run gates:lane --base main      # measure against this branch, not the detected one
 *
 * The contract is `.claude/rules/parallel-gates.md` ("The contract"): a lane
 * runs cheap, targeted checks and NEVER a heavy gate. Run this ONCE per lane, when
 * its code is finished: while coding, only the spec and unit files being worked
 * on. This command takes no heavy lock and never runs `bun run quality`, a
 * domain sweep or the perf check; `heavyGateArgv` in `scripts/lib/lane-gates.ts`
 * names those shapes and the unit test holds every plan to it.
 *
 * AT MOST TWO PASSES RUN AT ONCE on the machine, one beside a heavy gate
 * (`scripts/lib/lane-slots.ts`). A further pass queues, oldest first, prints who
 * runs and its place, and starts by itself; the change is measured once it
 * starts. The wait can pass ten minutes, so run it as a background task whose
 * completion re-invokes you; never retry by hand. `--plan` takes no slot.
 *
 * What runs, against the merge base with the lane's base branch (`main` or the
 * nearest `chore/integrate-*`, whichever HEAD is fewest commits past). The
 * touched files are the branch's OWN change: its commits past the merge base,
 * its staged, unstaged and untracked files; a commit the base gained after the
 * lane was cut is never one of them. The first lines name every file and where
 * it came from. Run on the base branch itself, or when a git question fails,
 * it exits 2 rather than measure a peer's uncommitted files or an empty list.
 *
 *   Format, Lint       on the touched files only (Lint planned out on an empty list)
 *   TypeScript         `bun run typecheck`
 *   Effect Diagnostics when a touched file imports `effect` or decodes a Schema
 *   Declaration Emit   when a touched `src/` file adds or removes an `export` line
 *   Drift checks       the WHOLE `check-drift.ts`, never a touched-only subset: a
 *                      drift check reads a tree, not a file, so no table maps a
 *                      file to the checks that read it, and the reds that reach
 *                      the router are exactly the cross-file ones. A check cut off
 *                      at its deadline is UNKNOWN, not green, whatever the exit code.
 *   Knip               the whole tree, uncached: an unused export or file is a
 *                      cross-file finding no touched-file check sees
 *   Commit analysis    `analyze-commits --dry-run`, the rule of the commit hook on
 *                      each lane commit, and those that would bump the version
 *   Unit tests         the whole `bun test:unit`; a failing file is re-run alone
 *                      and labelled `load` when it passes alone
 *
 * Every step runs even after a red one, so one pass names every red, and the
 * close names the narrowest command that re-checks each: after a fix, run those
 * once, not the whole pass. Each step's full output goes to
 * `tmp/gates-lane/<stamp>/` of the work tree measured; a red prints its path. That work tree is the one this copy of the
 * script lives in, named on the first and last lines; a run whose caller sits
 * in another work tree is refused (`confinementError` in `lane-gates.ts`).
 * The last line is a suggested `TOUCHED DOMAINS:` line from the Smart E2E
 * mapping (`scripts/lib/e2e-selection.ts`), for the lane's final report. A
 * change touching the read cost (`scripts/lib/cost-criteria.ts`) is preceded
 * by a `COST CRITERIA:` line naming the whole-file pass it owes. A change that
 * mixes a protected path with others (`scripts/quality/check-protected-paths.ts`)
 * gets a `PROTECTED PATHS:` note before the first gate; it fails nothing.
 *
 * Exit 0 when every step is green (load reds included), 1 otherwise, 2 on a
 * usage error.
 */

import { readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import {
  formatDuration,
  printJournal,
  printJournalError,
  printJournalWarning,
  printLine,
  printStderr,
} from '@/infrastructure/logging/cli-output'
import { classify } from '../hooks/enforce-commit-classification'
import { costCriteriaNote, isCostCountingSpec } from '../lib/cost-criteria'
import { listSpecCorpus } from '../lib/e2e-selection'
import { CommandServiceLive } from '../lib/effect/command-service'
import {
  buildGatePlan,
  confinementError,
  describeLaneChange,
  diffAgainst,
  diffMovesExports,
  driftVerdict,
  failingTestFiles,
  formattableFiles,
  isBumpingSubject,
  isDeclarationSource,
  isLaneChangeRefusal,
  KILLED_EXIT_CODE,
  lintableFiles,
  readLaneChange,
  readWorkTree,
  redDriftChecks,
  runStep,
  suggestTouchedDomains,
  touchesEffect,
  unknownDriftChecks,
} from '../lib/lane-gates'
import { holdLaneSlot } from '../lib/lane-slots'
import { protectedPathsNote } from '../quality/check-protected-paths'
import type {
  DomainSuggestion,
  GateStep,
  LaneChange,
  LaneCommit,
  StepRun,
  StepVerdict,
} from '../lib/lane-gates'

const TAG = 'gates:lane'
// Resolved through symlinks so it compares equal to `git rev-parse --show-toplevel`.
const REPO_ROOT = realpathSync(join(import.meta.dir, '..', '..'))

export interface GatesLaneArgs {
  readonly plan: boolean
  readonly unit: boolean
  readonly base: string | undefined
}

const USAGE = [
  'Usage: bun run gates:lane [--plan] [--no-unit] [--base <branch>]',
  '  --plan          print the plan and the suggested domains, run nothing',
  '  --no-unit       plan the whole unit suite out',
  '  --base <branch> measure against this branch (default: main or the nearest chore/integrate-*)',
  'Run it once per lane, at the end. Past the machine limit it queues and starts by itself.',
].join('\n')

/** Parse the argv; a string is a usage error. */
export const parseGatesLaneArgs = (argv: readonly string[]): GatesLaneArgs | string => {
  const rest = argv[0] === '--' ? argv.slice(1) : argv
  const baseIndex = rest.indexOf('--base')
  const base = baseIndex === -1 ? undefined : rest[baseIndex + 1]
  if (baseIndex !== -1 && (base === undefined || base.startsWith('-')))
    return '--base needs a branch'
  const known = new Set(['--plan', '--no-unit', '--base'])
  const unknown = rest.filter(
    (arg, i) => !known.has(arg) && !(baseIndex !== -1 && i === baseIndex + 1)
  )
  if (unknown.length > 0) return `unknown argument ${unknown.join(' ')}`
  return { plan: rest.includes('--plan'), unit: !rest.includes('--no-unit'), base }
}

/** One step's verdict and the lines that explain it. */
export interface StepReport {
  readonly title: string
  readonly verdict: StepVerdict
  readonly notes: readonly string[]
  /** The drift step's checks, a red one never folded into a cut-off one. */
  readonly checks?: DriftChecks
  readonly logPath: string | undefined
  readonly durationMs: number
  /** The narrowest command that re-checks this step once its red is fixed. */
  readonly recheck: string
}

export interface DriftChecks {
  readonly red: readonly string[]
  readonly unknown: readonly string[]
}

/** A file the unit suite failed, and whether it fails alone. */
export interface UnitRerun {
  readonly file: string
  readonly passesAlone: boolean
  readonly logPath: string
}

/** The unit step's verdict once its failing files were re-run alone. Pure. */
export const unitVerdict = (
  exitCode: number,
  failing: readonly string[],
  reruns: readonly UnitRerun[]
): { readonly verdict: StepVerdict; readonly notes: readonly string[] } => {
  if (exitCode === 0) return { verdict: 'green', notes: [] }
  if (failing.length === 0) {
    return { verdict: 'red', notes: ['the suite failed and named no failing file: read the log'] }
  }
  const findings = reruns.filter((r) => !r.passesAlone)
  const load = reruns.filter((r) => r.passesAlone)
  return {
    verdict: findings.length === 0 ? 'green' : 'red',
    notes: [
      ...findings.map((r) => `fails alone too (a finding): ${r.file}, log ${r.logPath}`),
      ...load.map((r) => `load: ${r.file} failed in the suite and passes alone`),
    ],
  }
}

/** The drift step's verdict and the checks to re-run alone. Pure. */
export const driftReport = (
  exitCode: number,
  output: string
): Required<Pick<StepReport, 'verdict' | 'notes' | 'checks'>> => {
  const checks = { red: redDriftChecks(output), unknown: unknownDriftChecks(output) }
  return {
    verdict: driftVerdict(exitCode, output),
    checks,
    notes: [
      ...(checks.red.length === 0 ? [] : [`RED, a finding to fix: ${checks.red.join(', ')}`]),
      ...(checks.unknown.length === 0
        ? []
        : [
            `UNKNOWN, cut off at their deadline, so not green: ${checks.unknown.join(', ')}`,
            'Re-run each of them alone (its script under scripts/drift/) when the load drops.',
          ]),
    ],
  }
}

/** A step the machine killed verified nothing: UNKNOWN, never a finding. Pure. */
export const killedReport = (
  exitCode: number
): { readonly verdict: 'unknown'; readonly notes: readonly string[] } | undefined =>
  exitCode === KILLED_EXIT_CODE
    ? {
        verdict: 'unknown',
        notes: [
          'killed before it finished (exit 137), most often for want of memory: it verified nothing',
          'Close what else runs and try again. On a machine under 16 GB, say so in the report: CI runs it.',
        ],
      }
    : undefined

/**
 * The lane's commits the commit-classification hook would have refused: product
 * and other paths mixed, or a bumping type with no product path. The hook sees
 * a `git commit` typed in Claude Code; this sees the commit, whoever made it. Pure.
 */
export const misclassifiedCommits = (commits: readonly LaneCommit[]): readonly string[] =>
  commits
    .filter(({ subject, files }) => classify(files, subject).kind === 'deny')
    .map(
      ({ subject }) =>
        `"${subject}" mixes product and other paths, or bumps the version with no product path: ` +
        'split or reword it (docs/contributing/playbooks/classifying-a-commit.md)'
    )

/**
 * What the last line says is not green, the reds apart from the UNKNOWNs, or `undefined`
 * when nothing is. A drift step with both is in both lists, each with its own checks. Pure.
 */
export const notGreenLine = (
  reports: readonly Pick<StepReport, 'title' | 'verdict' | 'checks'>[]
): string | undefined => {
  const list = (kind: 'red' | 'unknown', label: string): readonly string[] => {
    const named = reports.flatMap(({ title, verdict, checks }) =>
      (checks?.[kind].length ?? 0) > 0
        ? [`${title}: ${checks?.[kind].join(', ')}`]
        : verdict === kind
          ? [title]
          : []
    )
    return named.length === 0 ? [] : [`${named.length} ${label}: ${named.join('; ')}.`]
  }
  const lines = [
    ...list('red', 'gate(s) RED'),
    ...list('unknown', 'gate(s) UNKNOWN, to re-run alone'),
  ]
  return lines.length === 0 ? undefined : lines.join(' ')
}

/**
 * What to run after the fix instead of a second whole pass. Pure. The two whole-tree steps narrow to
 * what was red in them: the named drift checks, the unit files that fail alone.
 */
export const recheckOf = (
  step: Pick<GateStep, 'id' | 'argv'>,
  output: string,
  failingAlone: readonly string[]
): string => {
  if (step.id === 'drift') {
    const checks = [...new Set([...redDriftChecks(output), ...unknownDriftChecks(output)])]
    if (checks.length > 0)
      return `${checks.join(', ')}: each alone, \`bun run scripts/drift/<its script>.ts\``
  }
  if (step.id === 'unit' && failingAlone.length > 0) return `bun test ${failingAlone.join(' ')}`
  return step.argv.length > 12 ? 'the command on the first line of its log' : step.argv.join(' ')
}

/** The commit analysis's verdict: red when it fails, `confirm` when a lane commit bumps. Pure. */
export const commitsVerdict = (
  exitCode: number,
  subjects: readonly string[],
  misclassified: readonly string[] = []
): StepVerdict =>
  exitCode !== 0 || misclassified.length > 0
    ? 'red'
    : subjects.some(isBumpingSubject)
      ? 'confirm'
      : 'green'

/** The lane's own commits that would move the version. Pure. */
export const bumpingNotes = (subjects: readonly string[]): readonly string[] => {
  const bumping = subjects.filter(isBumpingSubject)
  return bumping.length === 0
    ? [`${subjects.length} lane commit(s), none bumps the version`]
    : bumping.map((subject) => `bumps the version: ${subject}`)
}

const readOrUndefined = (file: string): string | undefined => {
  try {
    return readFileSync(join(REPO_ROOT, file), 'utf8')
  } catch {
    return undefined
  }
}

const planFor = (change: LaneChange, args: GatesLaneArgs) =>
  Effect.gen(function* () {
    const formattable = yield* formattableFiles(REPO_ROOT, change.files)
    const declarationSources = change.files.filter(isDeclarationSource)
    const diff = yield* diffAgainst(REPO_ROOT, change.mergeBase, declarationSources)
    const untrackedDeclaration = declarationSources.some((file) => !diff.includes(`b/${file}`))
    return buildGatePlan({
      formattable,
      lintable: lintableFiles(change.files),
      effect: touchesEffect(change.files, readOrUndefined),
      declarations: diffMovesExports(diff) || untrackedDeclaration,
      profile: 'lane',
      skipUnit: !args.unit,
    })
  })

const rerunAlone = (file: string, logDir: string, index: number) =>
  runStep(
    {
      id: `unit-alone-${index}`,
      title: `bun test ${file}`,
      argv: ['bun', 'test', file],
      timeoutMs: 10 * 60_000,
    },
    100 + index,
    REPO_ROOT,
    logDir
  ).pipe(
    Effect.map((run): UnitRerun => ({
      file,
      passesAlone: run.exitCode === 0,
      logPath: run.logPath,
    }))
  )

const judge = (run: StepRun, change: LaneChange, logDir: string) =>
  Effect.gen(function* () {
    const base = {
      title: run.step.title,
      logPath: run.logPath,
      durationMs: run.durationMs,
      recheck: recheckOf(run.step, run.output, []),
    }
    if (run.timedOut)
      return { ...base, verdict: 'unknown' as const, notes: ['cut off at its deadline'] }
    const killed = killedReport(run.exitCode)
    if (killed !== undefined) return { ...base, ...killed }
    if (run.step.id === 'drift') return { ...base, ...driftReport(run.exitCode, run.output) }
    if (run.step.id === 'commits') {
      const misclassified = misclassifiedCommits(change.commits)
      return {
        ...base,
        verdict: commitsVerdict(run.exitCode, change.subjects, misclassified),
        notes: [...misclassified, ...bumpingNotes(change.subjects)],
      } as const
    }
    if (run.step.id === 'unit') {
      const failing = run.exitCode === 0 ? [] : failingTestFiles(run.output)
      const reruns = yield* Effect.forEach(failing, (file, i) => rerunAlone(file, logDir, i))
      const failingAlone = reruns.filter((r) => !r.passesAlone).map((r) => r.file)
      const recheck = recheckOf(run.step, run.output, failingAlone)
      return { ...base, recheck, ...unitVerdict(run.exitCode, failing, reruns) }
    }
    return {
      ...base,
      verdict: run.exitCode === 0 ? ('green' as const) : ('red' as const),
      notes: [],
    }
  })

const describeStep = (step: GateStep): string =>
  step.skipReason !== undefined
    ? `skip  ${step.title}: ${step.skipReason}`
    : `run   ${step.title}: ${step.argv.length > 8 ? `${step.argv.slice(0, 7).join(' ')} … (${step.argv.length - 7} more)` : step.argv.join(' ')}`

const printReport = (report: StepReport): void => {
  const where = report.logPath === undefined ? '' : ` Log: ${report.logPath}`
  const took = formatDuration(report.durationMs)
  switch (report.verdict) {
    case 'green':
      printJournal(TAG, `${report.title} passed in ${took}.`)
      break
    case 'confirm':
      printJournalWarning(
        TAG,
        `${report.title} passed in ${took}; NEEDS CONFIRMATION: a lane commit bumps the version. ` +
          'Not a red: the router keeps the type only for a new capability or a broken behaviour ' +
          'fixed (CLAUDE.md, Commit Messages), otherwise the lane re-types it (`chore:`, `docs:`…).'
      )
      break
    case 'unknown':
      printJournalError(TAG, `${report.title} is UNKNOWN after ${took}.${where}`)
      break
    default:
      printJournalError(TAG, `${report.title} failed after ${took}.${where}`)
  }
  for (const note of report.notes) {
    if (note.startsWith('load:') || report.verdict === 'green' || report.verdict === 'confirm')
      printJournalWarning(TAG, note)
    else printStderr(`  ${note}`)
  }
}

/**
 * A file the Smart E2E table treats as full-suite (core, unmapped runtime
 * source, harness) widens what CI runs; the suggestion cannot name a domain
 * for it, so it says so instead of reading as `none` with nothing behind it.
 */
const printFullSuiteNote = (fullSuite: DomainSuggestion['fullSuite']): void => {
  if (fullSuite.length === 0) return
  const shown = fullSuite
    .slice(0, 4)
    .map((f) => `${f.file} [${f.cls}]`)
    .join(', ')
  printJournalWarning(
    TAG,
    `${fullSuite.length} file(s) reach past any one spec tier (${shown}): CI runs the full suite; no domain maps them.`
  )
}

/** The slot queue could not be read or written. */
class LaneSlotError extends Data.TaggedError('LaneSlotError')<{ readonly message: string }> {}

const waitForSlot = Effect.tryPromise({
  try: () => holdLaneSlot(REPO_ROOT, TAG),
  catch: (error) =>
    new LaneSlotError({ message: `the lane-gate slot could not be taken: ${String(error)}` }),
})

const program = (args: GatesLaneArgs) =>
  Effect.gen(function* () {
    const caller = yield* readWorkTree(process.cwd())
    const refusal = confinementError(REPO_ROOT, caller.topLevel)
    if (refusal !== undefined) {
      printStderr(`gates:lane: ${refusal}.`)
      return 2
    }
    // Measured before the wait to refuse at once, and again after it: the tree may have moved.
    const before = yield* readLaneChange(REPO_ROOT, args.base)
    if (!args.plan && !isLaneChangeRefusal(before)) yield* waitForSlot
    const laneChange = args.plan ? before : yield* readLaneChange(REPO_ROOT, args.base)
    if (isLaneChangeRefusal(laneChange)) {
      printStderr(`gates:lane: ${laneChange.refusal}`)
      return 2
    }
    const change = laneChange
    const [head, ...listed] = describeLaneChange(change)
    printJournal(TAG, `Measuring ${head} (work tree ${REPO_ROOT}, branch ${caller.branch})`)
    for (const line of listed) printLine(line)
    const plan = yield* planFor(change, args)
    const domains = suggestTouchedDomains(change.files, listSpecCorpus())
    for (const step of plan) printLine(`  ${describeStep(step)}`)
    printFullSuiteNote(domains.fullSuite)
    const costNote = costCriteriaNote(
      change.files,
      change.files.filter((file) => isCostCountingSpec(file, readOrUndefined(file) ?? ''))
    )
    const protectedNote = protectedPathsNote(change.files)
    if (protectedNote !== undefined) printJournalWarning(TAG, protectedNote)
    if (args.plan) {
      if (costNote !== undefined) printLine(costNote)
      printLine(domains.line)
      return 0
    }
    const logDir = join(
      REPO_ROOT,
      'tmp',
      'gates-lane',
      new Date().toISOString().replace(/[:.]/g, '-')
    )
    const reports: StepReport[] = []
    for (const [index, step] of plan.entries()) {
      if (step.skipReason !== undefined) continue
      const run = yield* runStep(step, index, REPO_ROOT, logDir)
      const report = yield* judge(run, change, logDir)
      printReport(report)
      reports.push(report)
    }
    const notGreen = notGreenLine(reports)
    const confirm = reports.filter((r) => r.verdict === 'confirm')
    const measured = `Measured ${REPO_ROOT} (${caller.branch}).`
    const toConfirm =
      confirm.length === 0 ? '' : ` To confirm, not red: ${confirm.map((r) => r.title).join(', ')}.`
    if (notGreen === undefined)
      printJournal(TAG, `Every cheap gate is green.${toConfirm} ${measured} Logs: ${logDir}`)
    else {
      printJournalError(TAG, `${notGreen}${toConfirm} ${measured} Logs: ${logDir}`)
      printLine('Fix every red, then run only these, once, not the whole pass:')
      for (const report of reports)
        if (report.verdict !== 'green' && report.verdict !== 'confirm')
          printLine(`  ${report.title}: ${report.recheck}`)
    }
    if (costNote !== undefined) printLine(costNote)
    printLine(domains.line)
    return notGreen === undefined ? 0 : 1
  })

if (import.meta.main) {
  const parsed = parseGatesLaneArgs(process.argv.slice(2))
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    printLine(USAGE)
    process.exit(0)
  }
  if (typeof parsed === 'string') {
    printStderr(`gates:lane: ${parsed}\n${USAGE}`)
    process.exit(2)
  }
  // A git or formatter question that failed while planning, or a slot that cannot be taken, refuses (exit 2).
  const refusing = Effect.catch((error: { readonly message: string }) =>
    Effect.sync(() => {
      printStderr(`gates:lane: ${error.message}. Nothing was run.`)
      return 2
    })
  )
  process.exit(
    await Effect.runPromise(program(parsed).pipe(refusing, Effect.provide(CommandServiceLive)))
  )
}
