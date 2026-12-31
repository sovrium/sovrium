/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Replay git history through the E2E selection — measurement, no gate.
 *
 *   bun run scripts/harness/replay-e2e-selection.ts --commits 200
 *   bun run scripts/harness/replay-e2e-selection.ts --pushes 48
 *   bun run scripts/harness/replay-e2e-selection.ts --range <base>..<head>
 *   … add --verbose for one line per unit, --json for machine output
 *
 * A UNIT is one commit (`--commits`, first-parent), one push (`--pushes`, read
 * from the `origin/main` reflog's "update by push" entries on THIS machine —
 * consecutive reflog values, so a bot commit fetched in between is folded into
 * the next push's range, exactly as CI's `before..after` would see it), or one
 * explicit range.
 *
 * Each unit is classified by `classifyChangeSet` against the CURRENT spec
 * corpus and the CURRENT rule table. That is the question being asked — "what
 * would today's selection have done with that change" — and it is also the
 * measurement's stated limit: a spec that did not exist yet is counted as
 * selectable, and a rule added since is applied retroactively.
 *
 * Verdicts: `none` (no E2E needed), `narrow` (mapped specs only), `full`
 * (something forces the suite: core, unmapped, harness).
 */

import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { classifyChangeSet, domainsOf, listSpecCorpus, type FileClass } from '../lib/e2e-selection'
import { CommandService, CommandServiceLive } from '../lib/effect/command-service'

/** A malformed command line. */
class ReplayUsageError extends Data.TaggedError('ReplayUsageError')<{ readonly message: string }> {}

export type Verdict = 'none' | 'narrow' | 'full'

export interface UnitReport {
  readonly label: string
  readonly files: number
  readonly verdict: Verdict
  readonly mappedSpecs: number
  readonly domains: readonly string[]
  readonly classes: Readonly<Partial<Record<FileClass, number>>>
  /** Runtime files the OLD silent path would have dropped: unmapped source. */
  readonly unmapped: readonly string[]
}

/** Pure: one unit's report. @public */
export const reportUnit = (
  label: string,
  changedFiles: readonly string[],
  corpus: readonly string[]
): UnitReport => {
  const c = classifyChangeSet(changedFiles, corpus)
  const classes: Partial<Record<FileClass, number>> = {}
  for (const f of c.files) classes[f.cls] = (classes[f.cls] ?? 0) + 1
  const verdict: Verdict = c.fullSuiteFiles.length > 0 ? 'full' : c.noE2E ? 'none' : 'narrow'
  return {
    label,
    files: changedFiles.length,
    verdict,
    mappedSpecs: c.mappedSpecs.length,
    domains: domainsOf(c.mappedSpecs),
    classes,
    unmapped: c.files.filter((f) => f.cls === 'unmapped').map((f) => f.file),
  }
}

/** Pure: "update by push" ranges out of `git reflog` lines (newest first). @public */
export const pushRangesFromReflog = (
  lines: readonly string[],
  limit: number
): readonly { readonly base: string; readonly head: string }[] => {
  const entries = lines
    .map((line) => /^(\S+)\s+\S+:\s+(.*)$/.exec(line))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ sha: m[1] ?? '', message: m[2] ?? '' }))
  const ranges: { base: string; head: string }[] = []
  for (let i = 0; i < entries.length - 1 && ranges.length < limit; i++) {
    const entry = entries[i]
    const previous = entries[i + 1]
    if (entry === undefined || previous === undefined) continue
    if (!entry.message.startsWith('update by push')) continue
    ranges.push({ base: previous.sha, head: entry.sha })
  }
  return ranges
}

const git = (args: readonly string[]) =>
  Effect.gen(function* () {
    const cmd = yield* CommandService
    const result = yield* cmd.spawn(['git', ...args], { timeout: 60_000 })
    return result.stdout
  })

const filesOfRange = (base: string, head: string) =>
  git(['diff', '--name-only', '--no-renames', `${base}..${head}`]).pipe(
    Effect.map((out) => out.split('\n').filter((l) => l.length > 0))
  )

const filesOfCommit = (sha: string) =>
  git(['diff', '--name-only', '--no-renames', `${sha}^1`, sha]).pipe(
    Effect.map((out) => out.split('\n').filter((l) => l.length > 0))
  )

const argValue = (argv: readonly string[], flag: string): string | undefined => {
  const i = argv.indexOf(flag)
  return i >= 0 ? argv[i + 1] : undefined
}

const program = (argv: readonly string[]) =>
  Effect.gen(function* () {
    const corpus = listSpecCorpus()
    const units: UnitReport[] = []

    const commits = argValue(argv, '--commits')
    const pushes = argValue(argv, '--pushes')
    const range = argValue(argv, '--range')

    if (commits !== undefined) {
      const head = argValue(argv, '--ref') ?? 'HEAD'
      const shas = (yield* git(['rev-list', '--first-parent', `--max-count=${commits}`, head]))
        .split('\n')
        .filter((l) => l.length > 0)
      for (const sha of shas) {
        const subject = (yield* git(['log', '-1', '--format=%s', sha])).trim()
        units.push(
          reportUnit(
            `${sha.slice(0, 10)} ${subject.slice(0, 60)}`,
            yield* filesOfCommit(sha),
            corpus
          )
        )
      }
    } else if (pushes !== undefined) {
      const reflog = (yield* git(['reflog', 'show', 'refs/remotes/origin/main'])).split('\n')
      for (const { base, head } of pushRangesFromReflog(reflog, Number(pushes))) {
        units.push(
          reportUnit(
            `${base.slice(0, 10)}..${head.slice(0, 10)}`,
            yield* filesOfRange(base, head),
            corpus
          )
        )
      }
    } else if (range !== undefined) {
      const [base, head] = range.split('..')
      if (!base || !head)
        return yield* new ReplayUsageError({
          message: `--range wants <base>..<head>, got ${range}`,
        })
      units.push(reportUnit(range, yield* filesOfRange(base, head), corpus))
    } else {
      return yield* new ReplayUsageError({
        message: 'pass --commits N, --pushes N or --range <base>..<head>',
      })
    }

    if (argv.includes('--json')) {
      console.log(JSON.stringify(units, null, 2))
      return
    }
    if (argv.includes('--verbose')) {
      for (const u of units) {
        const detail =
          u.verdict === 'narrow'
            ? `${u.mappedSpecs} spec(s) in ${u.domains.join(',')}`
            : u.verdict === 'full'
              ? `forced by ${Object.entries(u.classes)
                  .filter(([k]) => ['core', 'unmapped', 'harness'].includes(k))
                  .map(([k, v]) => `${v} ${k}`)
                  .join(', ')}`
              : ''
        console.log(
          `${u.verdict.padEnd(6)} ${String(u.files).padStart(4)} file(s)  ${u.label}  ${detail}`
        )
      }
    }
    const count = (v: Verdict) => units.filter((u) => u.verdict === v).length
    const pct = (n: number) => `${Math.round((100 * n) / Math.max(units.length, 1))}%`
    const withUnmapped = units.filter((u) => u.unmapped.length > 0).length
    console.log(
      `replayed ${units.length} unit(s) against ${corpus.length} spec(s): ` +
        `none ${count('none')} (${pct(count('none'))}), narrow ${count('narrow')} (${pct(count('narrow'))}), ` +
        `full ${count('full')} (${pct(count('full'))}); units carrying unmapped runtime source: ${withUnmapped}`
    )
  })

if (import.meta.main) {
  const runnable = program(process.argv.slice(2)).pipe(
    Effect.provide(Layer.mergeAll(CommandServiceLive))
  )
  Effect.runPromise(runnable).catch((error: unknown) => {
    printStderr(
      `replay-e2e-selection failed: ${error instanceof Error ? error.message : String(error)}`
    )
    process.exit(1)
  })
}
