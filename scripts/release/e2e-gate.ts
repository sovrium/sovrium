/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The change-class E2E gate — ENFORCED, FAIL OPEN.
 *
 * On a pull request, E2E is SKIPPED when nothing changed since its base except
 * repository tooling and prose; every other change runs the FULL suite. There
 * is no narrowing: a runtime change runs everything. The selection code that
 * would narrow still runs, and the audit reports what it would have chosen,
 * so the data for a later narrowing decision keeps accruing.
 *
 *   select  --ancestor <sha> --changed-files <file> --event <e>
 *           [--message-file <f>] [--head <sha>] [--out <json>] [--github-output <f>]
 *                                         the gate, before the suite
 *   audit   --selection <json> --report <json> [--out <json>]
 *                                         after a shard's suite
 *   summary <audit.json>...               the read-out over downloaded audits
 *
 * ## The verdict
 *
 *   none  every file in `git diff --name-only <ancestor>..HEAD` is `tooling`
 *         (`classifyFile`, `scripts/lib/e2e-selection.ts`: `docs/`, `.claude/`,
 *         `eslint/`, root `*.md`, `scripts/` outside `scripts/lib/` and
 *         `scripts/build/`, minus the E2E job's own scripts). The shards are
 *         skipped and `CI Result` accepts it.
 *   full  anything else — and every case of doubt: no ancestor, a diff that
 *         could not be computed, a `workflow_dispatch` run, a `release:`
 *         commit, an unknown event, or the kill switch `SOVRIUM_E2E_GATE=off`.
 *
 * `ci.yml` asks on a pull request only, with the base commit as the ancestor:
 * `main` runs the whole suite on every push, so the base is a tree it judged.
 *
 * Plain TypeScript: the workflow step computes the diff with git and hands it
 * over as a file, so this script starts no child process.
 */

import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { classifyChangeSet, domainsOf, listSpecCorpus, type FileClass } from '../lib/e2e-selection'

export type GateVerdict = 'none' | 'full'

/** What a narrowing selection WOULD have chosen (reported, never enforced). */
export type NarrowingVerdict = 'none' | 'narrow' | 'full'

export interface GateSelection {
  readonly ancestor: string
  readonly head: string
  readonly event: string
  readonly verdict: GateVerdict
  readonly reason: string
  readonly changedFiles: number
  readonly classes: Readonly<Partial<Record<FileClass, number>>>
  /** The files that are not tooling, `file [class]`, first twenty. */
  readonly runtime: readonly string[]
  readonly narrowing: NarrowingVerdict
  readonly narrowingReason: string
  readonly selectedSpecs: readonly string[]
}

/** Pure: the gate for one push. `changedFiles` is `undefined` when the diff is unknown. */
export const gateSelect = (input: {
  readonly ancestor: string
  readonly head: string
  readonly event: string
  readonly message: string
  readonly killSwitch: string | undefined
  readonly changedFiles: readonly string[] | undefined
  readonly corpus: readonly string[]
}): GateSelection => {
  const { ancestor, head, event, changedFiles } = input
  const base = {
    ancestor,
    head,
    event,
    changedFiles: changedFiles?.length ?? 0,
    classes: {},
    runtime: [],
    narrowing: 'full' as const,
    narrowingReason: 'no diff to select from',
    selectedSpecs: [],
  }
  const full = (reason: string): GateSelection => ({ ...base, verdict: 'full', reason })
  if (input.killSwitch === 'off') return full('SOVRIUM_E2E_GATE=off — the gate is disabled')
  if (event === 'workflow_dispatch') return full('a dispatched run always runs the full suite')
  if (input.message.startsWith('release:')) {
    return full('a `release:` commit always runs the full suite')
  }
  if (event !== 'push' && event !== 'pull_request') {
    return full(`a ${event || 'missing'} event is not gated`)
  }
  if (!/^[0-9a-f]{40}$/.test(ancestor)) {
    return full('no ancestor commit was given')
  }
  if (changedFiles === undefined) {
    return full(`the diff from ${ancestor.slice(0, 10)} could not be computed`)
  }
  const c = classifyChangeSet(changedFiles, input.corpus)
  const classes: Partial<Record<FileClass, number>> = {}
  for (const f of c.files) classes[f.cls] = (classes[f.cls] ?? 0) + 1
  const runtime = c.files.filter((f) => f.cls !== 'tooling')
  const forcing = c.fullSuiteFiles.length
  const narrowing: NarrowingVerdict = forcing > 0 ? 'full' : c.noE2E ? 'none' : 'narrow'
  const narrowingReason =
    narrowing === 'full'
      ? `${forcing} file(s) force the suite`
      : narrowing === 'none'
        ? 'no spec selected'
        : `${c.mappedSpecs.length} spec file(s) in ${domainsOf(c.mappedSpecs).join(', ')}`
  const verdict: GateVerdict = runtime.length === 0 ? 'none' : 'full'
  return {
    ...base,
    verdict,
    reason:
      verdict === 'none'
        ? changedFiles.length === 0
          ? `HEAD's tree is the tree ${ancestor.slice(0, 10)} passed`
          : `all ${changedFiles.length} changed file(s) are tooling`
        : `${runtime.length} of ${changedFiles.length} changed file(s) are not tooling`,
    classes,
    runtime: runtime.slice(0, 20).map((f) => `${f.file} [${f.cls}]`),
    narrowing,
    narrowingReason,
    selectedSpecs: c.mappedSpecs,
  }
}

/** Pure: the one line every run prints. */
export const gateLine = (s: GateSelection): string => {
  const classes = Object.entries(s.classes)
    .map(([cls, n]) => `${cls} ${n}`)
    .join(', ')
  const range = s.ancestor ? `${s.ancestor.slice(0, 10)}..${s.head.slice(0, 10)}` : '(no ancestor)'
  return (
    `E2E gate — ${s.event} ${range}: ${s.changedFiles} changed file(s)` +
    (classes ? ` [${classes}]` : '') +
    ` -> verdict ${s.verdict.toUpperCase()}: ${s.reason}` +
    ` (narrowing would choose ${s.narrowing.toUpperCase()}: ${s.narrowingReason})`
  )
}

/** One test out of the Playwright JSON report. */
export interface ReportTest {
  readonly file: string
  readonly title: string
  readonly status: string
  readonly ms: number
}

/** What narrowing would have done to one shard's run. */
export interface GateAudit {
  readonly head: string
  readonly ancestor: string
  readonly narrowing: NarrowingVerdict
  readonly at: string
  readonly tests: number
  readonly testsSelected: number
  readonly minutes: number
  readonly minutesSelected: number
  readonly failed: number
  readonly misses: readonly string[]
  readonly flakyOutside: number
}

interface JsonResult {
  readonly duration?: number
}
interface JsonTest {
  readonly status?: string
  readonly results?: readonly JsonResult[]
}
interface JsonSpec {
  readonly file?: string
  readonly title?: string
  readonly tests?: readonly JsonTest[]
}
interface JsonSuite {
  readonly file?: string
  readonly specs?: readonly JsonSpec[]
  readonly suites?: readonly JsonSuite[]
}

/** Pure: every test of a Playwright JSON report, its path under `specs/`. */
export const testsOfReport = (report: unknown): readonly ReportTest[] => {
  const out: ReportTest[] = []
  const walk = (suite: JsonSuite): void => {
    for (const spec of suite.specs ?? []) {
      const raw = spec.file ?? suite.file ?? ''
      const file = raw.startsWith('specs/') ? raw : `specs/${raw}`
      for (const t of spec.tests ?? []) {
        const ms = (t.results ?? []).reduce((a, r) => a + (r.duration ?? 0), 0)
        out.push({ file, title: spec.title ?? '', status: t.status ?? 'unknown', ms })
      }
    }
    for (const child of suite.suites ?? []) walk(child)
  }
  for (const s of (report as { suites?: readonly JsonSuite[] } | null)?.suites ?? []) walk(s)
  return out
}

/**
 * Pure: the audit of one shard. A MISS is a test that failed after retries in
 * a spec file narrowing would NOT have run; a flaky test outside it is counted
 * apart (narrowing would not have seen it, which is information, not a miss).
 */
export const auditGate = (
  selection: GateSelection,
  tests: readonly ReportTest[],
  at: Date
): GateAudit => {
  const selected = new Set(selection.selectedSpecs)
  const inSelection = (t: ReportTest): boolean =>
    selection.narrowing === 'full' || selected.has(t.file)
  const minutes = (list: readonly ReportTest[]): number =>
    Number((list.reduce((a, t) => a + t.ms, 0) / 60_000).toFixed(1))
  const kept = tests.filter(inSelection)
  const outside = tests.filter((t) => !inSelection(t))
  return {
    head: selection.head,
    ancestor: selection.ancestor,
    narrowing: selection.narrowing,
    at: at.toISOString(),
    tests: tests.length,
    testsSelected: kept.length,
    minutes: minutes(tests),
    minutesSelected: minutes(kept),
    failed: tests.filter((t) => t.status === 'unexpected').length,
    misses: outside.filter((t) => t.status === 'unexpected').map((t) => `${t.file} › ${t.title}`),
    flakyOutside: outside.filter((t) => t.status === 'flaky').length,
  }
}

/** Pure: the read-out over many shard audits. */
export const summarizeAudits = (audits: readonly GateAudit[]): string => {
  const by = (v: NarrowingVerdict): number => audits.filter((a) => a.narrowing === v).length
  const total = audits.reduce((a, x) => a + x.minutes, 0)
  const kept = audits.reduce((a, x) => a + x.minutesSelected, 0)
  const misses = audits.flatMap((a) => a.misses.map((m) => `${a.head.slice(0, 10)} ${m}`))
  const saved = total > 0 ? Math.round((100 * (total - kept)) / total) : 0
  return [
    `E2E gate audits — ${audits.length} shard run(s); narrowing would choose: none ${by('none')}, narrow ${by('narrow')}, full ${by('full')}`,
    `test-minutes: ${total.toFixed(0)} ran, ${kept.toFixed(0)} under narrowing (${saved}% saved)`,
    `shard runs with a failing test: ${audits.filter((a) => a.failed > 0).length}; ` +
      `MISSES (a test that failed outside the narrowed selection): ${misses.length}`,
    ...misses.map((m) => `  miss: ${m}`),
    `flaky tests outside the narrowed selection: ${audits.reduce((a, x) => a + x.flakyOutside, 0)}`,
  ].join('\n')
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

const arg = (argv: readonly string[], flag: string): string | undefined => {
  const i = argv.indexOf(flag)
  return i >= 0 ? argv[i + 1] : undefined
}

const runSelect = (argv: readonly string[]): void => {
  const changedPath = arg(argv, '--changed-files')
  const messagePath = arg(argv, '--message-file')
  const out = arg(argv, '--out') ?? 'e2e-gate.json'
  const selection = gateSelect({
    ancestor: arg(argv, '--ancestor') ?? '',
    head: arg(argv, '--head') ?? '',
    event: arg(argv, '--event') ?? '',
    message:
      messagePath !== undefined && existsSync(messagePath) ? readFileSync(messagePath, 'utf8') : '',
    killSwitch: process.env.SOVRIUM_E2E_GATE,
    changedFiles:
      changedPath !== undefined && existsSync(changedPath)
        ? readFileSync(changedPath, 'utf8')
            .split('\n')
            .map((l) => l.trim())
            .filter((l) => l.length > 0)
        : undefined,
    corpus: listSpecCorpus(),
  })
  writeFileSync(out, `${JSON.stringify(selection, null, 2)}\n`)
  console.log(gateLine(selection))
  for (const f of selection.runtime) console.log(`E2E gate —   not tooling: ${f}`)
  const github = arg(argv, '--github-output')
  // Written LAST, after everything that could throw: a crash leaves `skip`
  // unset, and the workflow runs the suite.
  if (github !== undefined) {
    appendFileSync(github, `verdict=${selection.verdict}\nskip=${selection.verdict === 'none'}\n`)
  }
}

const runAudit = (argv: readonly string[]): void => {
  const selectionPath = arg(argv, '--selection') ?? 'e2e-gate.json'
  const reportPath = arg(argv, '--report') ?? ''
  if (!existsSync(selectionPath) || !existsSync(reportPath)) {
    console.log(
      `E2E gate — no audit: missing ${existsSync(selectionPath) ? reportPath : selectionPath}`
    )
    return
  }
  const selection = JSON.parse(readFileSync(selectionPath, 'utf8')) as GateSelection
  const audit = auditGate(
    selection,
    testsOfReport(JSON.parse(readFileSync(reportPath, 'utf8'))),
    new Date()
  )
  console.log(
    `E2E gate — narrowing (${audit.narrowing.toUpperCase()}) would have run ${audit.testsSelected} of ` +
      `${audit.tests} test(s), ${audit.minutesSelected} of ${audit.minutes} test-minute(s); ` +
      `failed ${audit.failed}; MISSES ${audit.misses.length}; flaky outside it ${audit.flakyOutside}`
  )
  for (const m of audit.misses) console.log(`E2E gate —   MISS: ${m}`)
  const out = arg(argv, '--out')
  if (out !== undefined) writeFileSync(out, `${JSON.stringify(audit, null, 2)}\n`)
}

const runSummary = (argv: readonly string[]): void => {
  const audits = argv
    .filter((a) => !a.startsWith('--'))
    .map((path) => JSON.parse(readFileSync(path, 'utf8')) as GateAudit)
  console.log(summarizeAudits(audits))
}

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2)
  const fail = (error: unknown): never => {
    // `select` fails OPEN: no `skip` output was written, so the suite runs.
    printStderr(
      `e2e-gate ${command ?? '?'}: ${error instanceof Error ? error.message : String(error)}`
    )
    return process.exit(command === 'audit' ? 0 : 1)
  }
  try {
    switch (command) {
      case 'select': {
        runSelect(rest)
        break
      }
      case 'audit': {
        runAudit(rest)
        break
      }
      case 'summary': {
        runSummary(rest)
        break
      }
      default: {
        console.log('usage: e2e-gate.ts select|audit|summary — see the header of this file')
        process.exit(2)
      }
    }
  } catch (error: unknown) {
    fail(error)
  }
}
