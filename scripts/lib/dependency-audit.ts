/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Dependency vulnerability audit check (Tier 1 quality pipeline).
 *
 * Runs one scanner per lockfile scope ({@link AUDIT_SCOPES}): `bun audit --json`
 * for the root `bun.lock` and `desktop/bun.lock`, `cargo audit --json` (RustSec)
 * for `desktop/src-tauri/Cargo.lock`. Each report is filtered against that
 * scope's baseline (`.audit-ignore`, `desktop/.audit-ignore`,
 * `desktop/src-tauri/.audit-ignore` — a committed list of known, pre-existing
 * advisory IDs). Fails on any advisory NOT in its scope's baseline. Every line a
 * scope emits is labelled `[<scope>]`. The Rust scope has a third outcome, for a
 * machine without `cargo-audit`: see {@link CARGO_AUDIT_ABSENT_SENTINEL}.
 *
 * Why a custom check instead of `runCheck(['bun', 'audit'])`: `bun audit`'s own
 * `--ignore` flag mis-parses when given many entries, so the filtering is done
 * here against the parsed JSON report. A missing/empty baseline file makes the
 * gate strict (every advisory fails). If the registry is unreachable (no
 * parsable output), the check warns and passes — use the `--skip-audit` flag of
 * `bun run quality` for fully offline runs.
 *
 * ## The two skip strings below are LOAD-BEARING IN CI
 *
 * Failing open is right on a laptop and wrong on a runner whose egress is an
 * IPv4 allowlist: there, an unreachable registry means the supply-chain gate
 * would audit nothing and still report green. Both fail-open branches return
 * `success: true`, so the CI step cannot tell them apart from a clean audit by
 * exit code. It greps this check's output for the substrings
 * `no parsable audit output` and `could not parse audit output` instead, and
 * fails the build on either — from ANY scope, since every scope's skip line
 * carries the same substring after its `[<scope>]` label.
 *
 * Rewording or renaming those two `skip(...)` messages silently DISARMS that
 * guard. If you change them, change `.github/workflows/ci.yml` step "Dependency
 * audit" in the same commit. CLI entry point: `scripts/quality/check-dependency-audit.ts`.
 *
 * ## Green locally and red in CI? THE TWO SIDES AUDIT DIFFERENT TREES
 *
 * There is exactly one code path here and CI runs it (`bun run
 * scripts/quality/check-dependency-audit.ts`) against the same committed
 * `.audit-ignore`. So a local/CI disagreement is almost never this gate — it is
 * the LOCKFILE each side was handed. `bun audit` reports advisories for the
 * versions the lockfile resolves, and CI audits what was PUSHED.
 *
 * So, when the two disagree, in this order:
 *
 *   1. Diff the TREES. `git log --oneline origin/main..HEAD -- package.json
 *      bun.lock` and compare the offending package's resolved version on each
 *      side. A version present on one side and not the other explains it.
 *   2. Check the advisory's actual range against each resolved version:
 *      `curl -s -X POST https://registry.npmjs.org/-/npm/v1/security/advisories/bulk
 *      -H 'Content-Type: application/json' -d '{"<pkg>":["<version>"]}'`
 *      — the same endpoint `bun audit` queries, so it answers definitively and
 *      offline of any opinion about who is right.
 *   3. Only then consider the gate itself.
 *
 * Never resolve a divergence by baselining an advisory the fixed side does not
 * have. The rules in `.audit-ignore` say what a baseline line is for.
 */

import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import { formatDuration, inflect } from '@/infrastructure/logging/cli-output'
import { CommandService } from './effect/command-service'
import { FileSystemService } from './effect/file-system-service'
import { journal, journalError } from './effect/logger-service'
import { timeoutMessage } from './load-aware-budget'
import type { LoadAwareBudget } from './load-aware-budget'
import type { CheckResult } from './quality-report'

/**
 * The root tree's supply-chain advisory baseline (one advisory ID per line,
 * `#` for comments). IDs listed here are tolerated; the gate fails fast on
 * anything not listed. Each {@link AuditScope} names its own file.
 */
const AUDIT_IGNORE_FILE = '.audit-ignore'

/**
 * One lockfile the gate audits, and the baseline that tolerates advisories in it.
 *
 * ## Why a SIBLING baseline per scope, not one shared file
 *
 * Each scope is its own dependency tree with its own lockfile: the root
 * `bun.lock` builds the binary, `desktop/bun.lock` builds the Tauri shell's
 * webview. A tolerance is a reviewed claim about ONE tree ("reached only via
 * this dev-time path"), and that claim does not transfer. A shared file would
 * silently tolerate a root-reviewed advisory in the desktop tree the day the
 * desktop tree picks the same package up through a path nobody reviewed — and
 * the per-scope "matched nothing" census would be meaningless, because every
 * root entry would read as stale in the desktop scope on every run.
 *
 * So each scope reads its own file, with the SAME semantics as `.audit-ignore`
 * (its RULES block is the contract for both): `<id> expires: YYYY-MM-DD` per
 * line, expiry checked before the audit, stale entries counted per scope. A
 * scope whose file does not exist has an empty baseline and is strict — which
 * is `desktop/`'s state today: it has never needed a tolerance, so the file is
 * created by the first reviewed entry, not in advance.
 *
 * ## The Rust scope, and the machine that cannot run it
 *
 * `bun audit` reads only npm lockfiles, so `desktop/src-tauri/Cargo.lock` is
 * audited by `cargo audit` against the RustSec database (`scanner:
 * 'cargo-audit'`). Only VULNERABILITIES fail it; RustSec's informational
 * warnings (unmaintained, unsound, yanked) are counted in the census line and
 * never fail, because the Tauri/GTK stack carries several unmaintained-crate
 * notices no release of ours can act on.
 *
 * `cargo-audit` is a separate install (`cargo install cargo-audit --locked`)
 * that most machines do not have. Without it the scope prints a line carrying
 * {@link CARGO_AUDIT_ABSENT_SENTINEL} and stays green: a laptop without the
 * tool is not a red tree. That is the same fail-open shape as the registry
 * skip, so the same rule applies — CI greps the sentinel and fails once its
 * runners carry the scanner. With the tool present, an unreachable advisory
 * database prints the ordinary `no parsable audit output` skip, which CI
 * already fails on.
 */
export interface AuditScope {
  /** Label printed on every line this scope emits: `Dependency Audit [desktop]: …`. */
  readonly name: string
  /** Directory `bun audit` runs in, relative to the repo root; `undefined` = the root. */
  readonly cwd: string | undefined
  /** The lockfile that scope audits. Checked to EXIST before the audit (see below). */
  readonly lockfile: string
  /** That scope's baseline, relative to the repo root. Absent = empty = strict. */
  readonly ignoreFile: string
  /** Which scanner reads the lockfile: `bun audit` (npm) or `cargo audit` (RustSec). */
  readonly scanner: 'bun-audit' | 'cargo-audit'
}

export const AUDIT_SCOPES: readonly AuditScope[] = [
  {
    name: 'root',
    cwd: undefined,
    lockfile: 'bun.lock',
    ignoreFile: AUDIT_IGNORE_FILE,
    scanner: 'bun-audit',
  },
  {
    name: 'desktop',
    cwd: 'desktop',
    lockfile: 'desktop/bun.lock',
    ignoreFile: 'desktop/.audit-ignore',
    scanner: 'bun-audit',
  },
  {
    name: 'desktop-rust',
    cwd: 'desktop/src-tauri',
    lockfile: 'desktop/src-tauri/Cargo.lock',
    ignoreFile: 'desktop/src-tauri/.audit-ignore',
    scanner: 'cargo-audit',
  },
]

/**
 * The substring the Rust scope prints when `cargo-audit` is not installed and
 * `Cargo.lock` was therefore not checked. LOAD-BEARING, like the two skip
 * strings: a CI step greps it to refuse a run that audited nothing, so
 * rewording it silently disarms that guard.
 */
export const CARGO_AUDIT_ABSENT_SENTINEL = 'audited nothing'

interface BunAuditAdvisory {
  readonly url?: string
  readonly id?: number
  readonly severity?: string
  readonly title?: string
}

/** One parsed `.audit-ignore` line: the advisory and the date its tolerance lapses. */
interface AuditIgnoreEntry {
  readonly id: string
  readonly expires: string | undefined
  readonly line: number
}

const ENTRY_RE = /^(\S+)(?:\s+expires:\s*(\d{4}-\d{2}-\d{2}))?\s*$/

/** Parse `.audit-ignore`: one `<advisory-id> expires: YYYY-MM-DD` per entry line. */
export const parseAuditIgnoreEntries = (content: string): readonly AuditIgnoreEntry[] =>
  content.split('\n').flatMap((raw, index) => {
    const line = raw.trim()
    if (line.length === 0 || line.startsWith('#')) return []
    const match = ENTRY_RE.exec(line)
    return [{ id: match?.[1] ?? line, expires: match?.[2], line: index + 1 }]
  })

/**
 * Why each entry may no longer be tolerated: no `expires:` date, or a date on
 * or before `today` (ISO `YYYY-MM-DD`). A tolerance with no end is a decision
 * nobody is asked to re-make; the date is what puts the advisory back in front
 * of a reviewer, whether or not a fix has shipped since.
 */
export const expiredAuditIgnoreEntries = (
  entries: readonly AuditIgnoreEntry[],
  today: string,
  file: string = AUDIT_IGNORE_FILE
): readonly string[] =>
  entries.flatMap((entry) => {
    if (entry.expires === undefined) {
      return [`${file}:${entry.line} ${entry.id} carries no \`expires: YYYY-MM-DD\``]
    }
    return entry.expires <= today
      ? [`${file}:${entry.line} ${entry.id} expired on ${entry.expires}`]
      : []
  })

/** Parse `.audit-ignore` into a set of advisory IDs (skipping comments/blanks). */
const parseAuditIgnore = (content: string): ReadonlySet<string> =>
  new Set(parseAuditIgnoreEntries(content).map((entry) => entry.id))

/** Derive a stable advisory ID (prefer the GHSA slug from the advisory URL). */
const advisoryId = (advisory: BunAuditAdvisory): string =>
  advisory.url ? (advisory.url.split('/').pop() ?? advisory.url) : String(advisory.id ?? 'unknown')

/**
 * `bun audit`'s budget on an idle machine, PER SCOPE. The caller stretches it
 * with load (`scripts/lib/load-aware-budget.ts`) and passes the result in.
 */
export const DEPENDENCY_AUDIT_IDLE_MS = 60_000

/** What one scope's audit came to. `skipped` is the fail-open branch CI greps for. */
type ScopeOutcome =
  | { readonly kind: 'passed'; readonly line: string }
  | { readonly kind: 'skipped'; readonly line: string }
  | { readonly kind: 'failed'; readonly lines: readonly string[]; readonly error: string }

const failure = (lines: readonly string[], error: string): ScopeOutcome => ({
  kind: 'failed',
  lines,
  error,
})

const label = (scope: AuditScope): string => `Dependency Audit [${scope.name}]`

/** One advisory a scanner reported, normalised across `bun audit` and `cargo audit`. */
interface ReportedAdvisory {
  readonly pkg: string
  readonly id: string
  readonly severity: string
  readonly title: string
}

/**
 * The JSON object a scanner printed, or which of the two fail-open lines it
 * earns. Pure. The two `skipped` lines carry the LOAD-BEARING substrings `no
 * parsable audit output` and `could not parse audit output` (see the file
 * header): CI fails the build on either, from ANY scope, so they must keep that
 * exact wording.
 */
const parseScannerJson = (
  scope: AuditScope,
  stdout: string,
  duration: number,
  unreachable: string
): { readonly report: unknown } | ScopeOutcome => {
  // A scanner may print non-JSON noise before the report — start at the first `{`.
  const jsonStart = stdout.indexOf('{')
  if (jsonStart < 0) {
    return {
      kind: 'skipped',
      line: `${label(scope)}: no parsable audit output (${unreachable}) — skipped in ${formatDuration(duration)}`,
    }
  }
  // Schema would be ceremonial here: both scanners' JSON is an opaque external
  // wire format that the callers shape-coerce with `as`.
  //
  // THERE IS DELIBERATELY NO `@effect-diagnostics-next-line` HERE.
  // `preferSchemaOverJson` is off in `tsconfig.tsgo.json`, so a directive
  // suppresses nothing and tsgo fails the gate with `effect(377000):
  // @effect-diagnostics directive has no effect`. A directive is added WITH the
  // rule that needs it, on the `JSON.parse` line, spelled bare — never ahead of it.
  try {
    return { report: JSON.parse(stdout.slice(jsonStart)) as unknown }
  } catch {
    return {
      kind: 'skipped',
      line: `${label(scope)}: could not parse audit output — skipped in ${formatDuration(duration)}`,
    }
  }
}

/** The verdict on what a scanner reported, against the scope's baseline. Pure. */
const judgeAdvisories = (
  scope: AuditScope,
  ignored: ReadonlySet<string>,
  reported: readonly ReportedAdvisory[],
  duration: number,
  note: string = ''
): ScopeOutcome => {
  // Baseline IDs this tree actually produced. The COMPLEMENT is what matters:
  // an entry matching nothing is either a cleared dependency (delete it, per the
  // file's own RULES) or an advisory this tree never had.
  const matchedBaseline = new Set(reported.filter((a) => ignored.has(a.id)).map((a) => a.id))
  const unexpected = reported.filter((a) => !ignored.has(a.id))

  // What the audit SAW, not what the baseline file happens to contain: a line
  // keyed on the baseline's own size reads identically whether the registry
  // returned 55 advisories or 2. Report the measurement.
  const stale = ignored.size - matchedBaseline.size
  const census =
    `${inflect(reported.length, 'advisory', 'advisories')} reported, ${matchedBaseline.size} matched ${scope.ignoreFile}; ` +
    `${stale} of ${inflect(ignored.size, 'baseline entry', 'baseline entries')} matched nothing on this tree${note}`

  if (unexpected.length > 0) {
    return {
      kind: 'failed',
      lines: [
        `${label(scope)}: failed in ${formatDuration(duration)} — ${inflect(unexpected.length, 'advisory', 'advisories')} not in ${scope.ignoreFile}.`,
        census,
        ...unexpected.map((a) => `${a.severity}: ${a.pkg} — ${a.title} (${a.id})`),
        `Bump the affected dependency, or add the advisory ID to ${scope.ignoreFile} with a justification comment.`,
        `If this passes locally and fails in CI, compare the TREES before touching either: the two sides audit whatever lockfile they were given.`,
      ],
      error: `[${scope.name}] ${inflect(unexpected.length, 'unbaselined advisory', 'unbaselined advisories')}`,
    }
  }
  return {
    kind: 'passed',
    line: `${label(scope)}: passed in ${formatDuration(duration)} — ${census}`,
  }
}

/**
 * Judge one scope's `bun audit --json` stdout against its baseline. Pure, so
 * the fail-closed contract is testable without a registry.
 */
export const judgeAuditReport = (
  scope: AuditScope,
  ignored: ReadonlySet<string>,
  stdout: string,
  duration: number
): ScopeOutcome => {
  const parsed = parseScannerJson(scope, stdout, duration, 'registry unreachable?')
  if (!('report' in parsed)) return parsed
  const report = parsed.report as Record<string, readonly BunAuditAdvisory[]>
  const reported = Object.entries(report).flatMap(([pkg, advisories]) =>
    advisories.map((advisory) => ({
      pkg,
      id: advisoryId(advisory),
      severity: advisory.severity ?? 'unknown',
      title: advisory.title ?? '',
    }))
  )
  return judgeAdvisories(scope, ignored, reported, duration)
}

/** The parts of `cargo audit --json` this gate reads (cargo-audit 0.21 and later). */
interface CargoAuditReport {
  readonly vulnerabilities?: {
    readonly list?: ReadonlyArray<{
      readonly advisory?: {
        readonly id?: string
        readonly package?: string
        readonly title?: string
        readonly cvss?: string | null
      }
      readonly package?: { readonly name?: string; readonly version?: string }
    }>
  }
  readonly warnings?: Record<string, readonly unknown[] | undefined>
}

/**
 * Judge one scope's `cargo audit --json` stdout against its baseline. Pure.
 * Vulnerabilities are judged; RustSec's warnings (unmaintained, unsound,
 * yanked) are only counted, in the census line.
 */
export const judgeCargoAuditReport = (
  scope: AuditScope,
  ignored: ReadonlySet<string>,
  stdout: string,
  duration: number
): ScopeOutcome => {
  const parsed = parseScannerJson(scope, stdout, duration, 'advisory database unreachable?')
  if (!('report' in parsed)) return parsed
  const report = parsed.report as CargoAuditReport
  const reported = (report.vulnerabilities?.list ?? []).map((entry) => ({
    pkg: `${entry.package?.name ?? entry.advisory?.package ?? 'unknown'}@${entry.package?.version ?? '?'}`,
    id: entry.advisory?.id ?? 'unknown',
    severity: entry.advisory?.cvss ? `cvss ${entry.advisory.cvss}` : 'unrated',
    title: entry.advisory?.title ?? '',
  }))
  const warnings = Object.entries(report.warnings ?? {})
    .map(([kind, list]) => [kind, list?.length ?? 0] as const)
    .filter(([, count]) => count > 0)
    .map(([kind, count]) => `${count} ${kind}`)
  const note =
    warnings.length > 0 ? `; informational, not judged: ${warnings.join(', ')} warning(s)` : ''
  return judgeAdvisories(scope, ignored, reported, duration, note)
}

/** The line a Rust scope prints on a machine without `cargo-audit`. */
export const cargoAuditAbsentLine = (scope: AuditScope): string =>
  `${label(scope)}: ${CARGO_AUDIT_ABSENT_SENTINEL} — cargo-audit is not installed here, so ${scope.lockfile} was not checked ` +
  '(`cargo install cargo-audit --locked` to audit it locally; a CI runner that prints this line has audited nothing)'

const auditScope = (scope: AuditScope, budget: LoadAwareBudget, today: string) =>
  Effect.gen(function* () {
    const cmd = yield* CommandService
    const fs = yield* FileSystemService
    const startTime = Date.now()

    // A scope with no lockfile would not fail: `bun audit` would walk up and
    // audit whatever lockfile it found above, and print that tree's census
    // under this scope's name. Refuse instead — the lockfile is committed.
    if (!(yield* fs.exists(scope.lockfile))) {
      return failure(
        [
          `${label(scope)}: ${scope.lockfile} not found — this scope would audit some other tree's lockfile. Restore it, or remove the scope from AUDIT_SCOPES in the same change.`,
        ],
        `[${scope.name}] no lockfile`
      )
    }

    // No baseline at all is the ordinary state of a clean tree, not a failure:
    // an empty ignore list is exactly what it means, and every advisory then
    // reports. The swallow can only ever make the gate STRICTER.
    // effect-swallow: an absent baseline is an empty ignore list
    const ignoreContent = yield* fs.readFile(scope.ignoreFile).pipe(Effect.orElseSucceed(() => ''))

    // Every tolerance carries an end date, checked BEFORE the audit runs so an
    // offline machine (where `bun audit` prints nothing parsable) still fails it.
    const lapsed = expiredAuditIgnoreEntries(
      parseAuditIgnoreEntries(ignoreContent),
      today,
      scope.ignoreFile
    )
    if (lapsed.length > 0) {
      return failure(
        [
          `${label(scope)}: ${inflect(lapsed.length, 'tolerance', 'tolerances')} in ${scope.ignoreFile} without a live expiry date.`,
          ...lapsed,
          'Re-review each advisory: delete the line if a fix shipped, or renew it with a new `expires:` date and a dated note.',
        ],
        `[${scope.name}] ${inflect(lapsed.length, 'expired tolerance', 'expired tolerances')}`
      )
    }

    // The Rust scanner is an optional install. Probe it first, so a machine
    // without it prints the sentinel line rather than a spawn error.
    if (scope.scanner === 'cargo-audit') {
      const probe = yield* cmd
        .spawn(['cargo', 'audit', '--version'], {
          timeout: 15_000,
          throwOnError: false,
          ...(scope.cwd === undefined ? {} : { cwd: scope.cwd }),
        })
        .pipe(
          // effect-swallow: any failure to run the probe means the scanner is absent
          Effect.orElseSucceed(() => ({ exitCode: 1 }))
        )
      if (probe.exitCode !== 0)
        return { kind: 'skipped', line: cargoAuditAbsentLine(scope) } as const
    }

    const argv =
      scope.scanner === 'cargo-audit' ? ['cargo', 'audit', '--json'] : ['bun', 'audit', '--json']
    const result = yield* cmd
      .spawn(argv, {
        timeout: budget.ms,
        throwOnError: false,
        ...(scope.cwd === undefined ? {} : { cwd: scope.cwd }),
      })
      .pipe(
        Effect.catchTags({
          CommandTimeoutError: () =>
            Effect.succeed({
              exitCode: 1,
              stdout: '',
              stderr: timeoutMessage(argv.slice(0, 2).join(' '), budget),
            }),
          CommandSpawnError: (e) =>
            Effect.succeed({
              exitCode: 1,
              stdout: '',
              stderr: e.cause ? String(e.cause) : `Failed to spawn ${argv.slice(0, 2).join(' ')}`,
            }),
          CommandFailedError: (e) =>
            Effect.succeed({ exitCode: e.exitCode, stdout: e.stdout, stderr: e.stderr }),
        })
      )

    const judge = scope.scanner === 'cargo-audit' ? judgeCargoAuditReport : judgeAuditReport
    return judge(scope, parseAuditIgnore(ignoreContent), result.stdout, Date.now() - startTime)
  })

export const runDependencyAudit = (
  budget: LoadAwareBudget,
  scopes: readonly AuditScope[] = AUDIT_SCOPES
) =>
  Effect.gen(function* () {
    const startTime = Date.now()
    yield* journal(
      'dependency-audit',
      `Auditing dependencies in ${inflect(scopes.length, 'scope', 'scopes')} (${scopes.map((s) => s.name).join(', ')})…`
    )
    const today = new Date(yield* Clock.currentTimeMillis).toISOString().slice(0, 10)

    // CONCURRENT, on purpose: `check-quality.ts` wraps this whole step in ONE
    // outer timeout of `stepBudget(budget)` — one child budget plus a margin —
    // and each scope's `bun audit` gets that same child budget. Run in sequence,
    // two slow scopes could legitimately need twice the budget and be killed by
    // the outer timeout with no scope line printed. Concurrently, the step takes
    // as long as its slowest scope, which is what the outer budget assumes.
    // Every scope runs even when another fails, so one red shows every red; the
    // lines are printed afterwards in AUDIT_SCOPES order, so the log reads the
    // same on every run.
    const outcomes = yield* Effect.forEach(scopes, (scope) => auditScope(scope, budget, today), {
      concurrency: 'unbounded',
    })
    const errors: string[] = []
    for (const outcome of outcomes) {
      if (outcome.kind === 'failed') {
        // One entry, many rows: `printJournalError` splits on the newline and
        // stamps every row with the same clock and tag (T44).
        yield* journalError('dependency-audit', outcome.lines.join('\n'))
        errors.push(outcome.error)
      } else {
        yield* journal('dependency-audit', outcome.line)
      }
    }

    const duration = Date.now() - startTime
    return errors.length > 0
      ? ({
          name: 'Dependency Audit',
          success: false,
          duration,
          error: errors.join('; '),
        } as CheckResult)
      : ({ name: 'Dependency Audit', success: true, duration } as CheckResult)
  })
