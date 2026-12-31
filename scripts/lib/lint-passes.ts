/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two passes of the Lint gate (ADR-159) and the judge that reads them as
 * one verdict: the command lines, the report shape both linters' `json` format
 * shares, and which pass owns an unused-directive report. Pure. Read by
 * `scripts/quality/check-lint.ts` (the gate) and `scripts/drift/check-lint-canary.ts`
 * (the proof that each pass still reports what it owns).
 */

import { relative } from 'node:path'
import {
  TYPED_FUNCTIONAL_RULES,
  TYPED_FUNCTIONAL_TARGETS,
} from '../../eslint/functional-typed-rules'

/** The narrow pass's config, relative to the repository root. */
export const TYPED_PASS_CONFIG = 'eslint/functional-typed.config.ts'

/** Never remove a directive on `--fix`: the other pass may be the one it serves. */
const FIX_TYPES = 'problem,suggestion,layout'

export interface LintArgs {
  readonly fix: boolean
  readonly cache: boolean
  readonly paths: readonly string[]
}

/** The `bun lint` pass. Pure. */
export const bunLintArgv = (args: LintArgs): readonly string[] => [
  'bun',
  'lint',
  // package.json's `lint` script is THIS file: without the flag `bun lint` runs it again.
  '--no-script',
  '--pass-on-unpruned-suppressions',
  '--format',
  'json',
  ...TYPED_FUNCTIONAL_RULES.flatMap((rule) => ['--rule', `${rule}: off`]),
  ...(args.fix ? ['--fix', '--fix-type', FIX_TYPES] : []),
  ...(args.paths.length > 0 ? args.paths : ['.']),
]

/** The narrow ESLint pass. Pure. */
export const typedPassArgv = (args: LintArgs): readonly string[] => [
  'bunx',
  'eslint',
  '--config',
  TYPED_PASS_CONFIG,
  '--pass-on-unpruned-suppressions',
  '--no-warn-ignored',
  '--no-error-on-unmatched-pattern',
  '--format',
  'json',
  ...(args.cache
    ? ['--cache', '--cache-location', '.eslintcache', '--cache-strategy', 'content']
    : []),
  ...(args.fix ? ['--fix', '--fix-type', FIX_TYPES] : []),
  ...(args.paths.length > 0 ? args.paths : TYPED_FUNCTIONAL_TARGETS),
]

/** One problem as both linters' `json` format carries it. */
export interface LintMessage {
  readonly ruleId: string | null
  readonly severity: number
  readonly message: string
  readonly line?: number
  readonly column?: number
}

export interface LintFileResult {
  readonly filePath: string
  readonly messages: readonly LintMessage[]
}

/** A problem the gate reports, with the pass that found it. */
export interface Finding extends LintMessage {
  readonly filePath: string
  readonly pass: 'bun lint' | 'typed pass'
}

const UNUSED_DIRECTIVE =
  /^Unused eslint-disable directive \(no problems were reported(?: from (.+))?\)/

/** The rule ids an unused-directive report names; `undefined` when it is not one. Pure. */
export const unusedDirectiveRules = (message: LintMessage): readonly string[] | undefined => {
  if (message.ruleId !== null && message.ruleId !== undefined) return undefined
  const match = UNUSED_DIRECTIVE.exec(message.message)
  if (match === null) return undefined
  return [...(match[1] ?? '').matchAll(/'([^']+)'/g)].map((name) => name[1] ?? '')
}

const isTypedRule = (rule: string): boolean =>
  (TYPED_FUNCTIONAL_RULES as readonly string[]).includes(rule)

const unusedFrom = (rules: readonly string[]): string =>
  `Unused eslint-disable directive (no problems were reported from ${rules
    .map((rule) => `'${rule}'`)
    .join(' or ')}).`

/**
 * Keep an unused-directive report only for the rules the pass owns, naming
 * only those. `undefined` drops it. Pure.
 */
export const ownedDirectiveReport = (
  message: LintMessage,
  owns: (rule: string) => boolean
): LintMessage | undefined => {
  const rules = unusedDirectiveRules(message)
  if (rules === undefined) return message
  // A directive naming no rule disables every rule: `bun lint` runs all but three.
  if (rules.length === 0) return owns('*') ? message : undefined
  const owned = rules.filter(owns)
  if (owned.length === 0) return undefined
  return owned.length === rules.length ? message : { ...message, message: unusedFrom(owned) }
}

/**
 * `bun lint`'s notice for a file named on the command line that the config
 * ignores. It has no `--no-warn-ignored` (the narrow ESLint pass gets that
 * flag), and a lane names every file it touched, `eslint/` included, which the
 * config ignores. The notice is about the command line, not the file: an
 * ignored file is linted by neither linter on a whole-tree run either.
 */
const IGNORED_FILE_NOTICE = /^File ignored because of a matching ignore pattern\b/

/** Is this message the ignored-file notice rather than a problem? Pure. */
export const isIgnoredFileNotice = (message: LintMessage): boolean =>
  message.ruleId == null && IGNORED_FILE_NOTICE.test(message.message)

/** Every problem the gate reports, from both passes' reports. Pure. */
export const judgeLint = (
  bunReport: readonly LintFileResult[],
  typedReport: readonly LintFileResult[]
): readonly Finding[] => {
  const collect = (
    report: readonly LintFileResult[],
    pass: Finding['pass'],
    owns: (rule: string) => boolean
  ): readonly Finding[] =>
    report.flatMap((file) =>
      file.messages.flatMap((message) => {
        if (isIgnoredFileNotice(message)) return []
        const kept = ownedDirectiveReport(message, owns)
        return kept === undefined ? [] : [{ ...kept, filePath: file.filePath, pass }]
      })
    )
  return [
    ...collect(bunReport, 'bun lint', (rule) => rule === '*' || !isTypedRule(rule)),
    ...collect(typedReport, 'typed pass', isTypedRule),
  ]
}

/** One finding as a line: `path:line:col  error  message  (rule, pass)`. Pure. */
export const findingLine = (finding: Finding, root: string): string => {
  const path = finding.filePath.startsWith('/')
    ? relative(root, finding.filePath)
    : finding.filePath
  const where = `${path}:${finding.line ?? 0}:${finding.column ?? 0}`
  const level = finding.severity >= 2 ? 'error' : 'warning'
  return `${where}  ${level}  ${finding.message}  (${finding.ruleId ?? 'directive'}, ${finding.pass})`
}

/** A pass's report, or why it cannot be read. Pure. */
export const readReport = (
  pass: string,
  run: { readonly exitCode: number; readonly stdout: string; readonly stderr: string }
): readonly LintFileResult[] | string => {
  // 0 clean, 1 problems; anything else is a pass that did not run (exit 2: a refused rule).
  if (run.exitCode !== 0 && run.exitCode !== 1) {
    return `${pass} exited ${run.exitCode}: ${run.stderr.trim() || run.stdout.trim()}`
  }
  try {
    const report: unknown = JSON.parse(run.stdout)
    if (!Array.isArray(report)) return `${pass} printed no JSON report.`
    return report as readonly LintFileResult[]
  } catch {
    return `${pass} printed no JSON report: ${run.stderr.trim() || run.stdout.slice(0, 400)}`
  }
}
