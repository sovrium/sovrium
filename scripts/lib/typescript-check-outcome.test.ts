/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the TypeScript gate's success decision.
 *
 * What they hold: a run where the compiler TIMED OUT and produced no output is
 * a failure. An empty stdout contains no `error TS####:`, so a decision read off
 * stdout alone would call that run a pass.
 *
 * The gate reads the exit code. `ranToCompletion` is checked beside it, because
 * a plain `exitCode === 0` test would pass such a run the moment a timeout were
 * mapped to exit 0.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  BUN_CHECK_COMMAND,
  DEFAULT_TSC_TIMEOUT_MS,
  DEFAULT_TSGO_TIMEOUT_MS,
  MAX_DIAGNOSTIC_LINES,
  TSC_HEAP_FLAG,
  EFFECT_DIAGNOSTICS_PROJECT,
  describeDiagnosticFailure,
  describeSkippedFiles,
  describeTypeScriptFailure,
  effectDiagnosticsCommand,
  effectFileTarget,
  effectLspConfig,
  formatDiagnosticReport,
  isTypeScriptCheckSuccessful,
  bunCheckRun,
  parseBunCheckFileCount,
  parseCheckedFileCount,
  parseDiagnosticCounts,
  parseSkippedFileCount,
  resolveTscTimeoutMs,
  resolveTsgoTimeoutMs,
  tscChildEnv,
} from './typescript-check-outcome'
import type { TscRunResult } from './typescript-check-outcome'

const REAL_ERROR = "src/index.ts(10,5): error TS2322: Type 'string' is not assignable to 'number'."

const completed = (over: Partial<TscRunResult> = {}): TscRunResult => ({
  ranToCompletion: true,
  exitCode: 0,
  stdout: '',
  stderr: '',
  ...over,
})

describe('isTypeScriptCheckSuccessful', () => {
  test('a clean completed run passes', () => {
    expect(isTypeScriptCheckSuccessful(completed())).toBe(true)
  })

  // A non-zero exit is a failure — no stdout scan, no tolerance. This is the
  // assertion that inverts if anyone adds a TypeScript plugin whose diagnostics
  // move the exit code.
  test('a completed run with a non-zero exit fails, whatever its stdout says', () => {
    expect(isTypeScriptCheckSuccessful(completed({ exitCode: 2, stdout: '' }))).toBe(false)
  })

  test('a completed run with a real type error fails', () => {
    expect(isTypeScriptCheckSuccessful(completed({ exitCode: 1, stdout: REAL_ERROR }))).toBe(false)
  })

  // The discriminating case: nothing printed, nothing concluded.
  test('a TIMED-OUT run fails — an empty stdout is not a clean bill of health', () => {
    const timedOut: TscRunResult = {
      ranToCompletion: false,
      exitCode: 1,
      stdout: '',
      stderr: 'TypeScript timed out after 60000ms',
    }
    expect(isTypeScriptCheckSuccessful(timedOut)).toBe(false)
  })

  test('a run that could not be SPAWNED fails — same empty-stdout hole', () => {
    const spawnFailed: TscRunResult = {
      ranToCompletion: false,
      exitCode: 1,
      stdout: '',
      stderr: 'ENOENT: tsc not found',
    }
    expect(isTypeScriptCheckSuccessful(spawnFailed)).toBe(false)
  })

  // An incomplete run must fail even if something did reach stdout before the
  // process was killed. Partial output describes part of the type graph, and
  // "no errors in the part we saw" is not "no errors".
  test('an incomplete run fails even when its partial output looks clean', () => {
    const partial: TscRunResult = {
      ranToCompletion: false,
      exitCode: 0,
      stdout: 'Files: 1200',
      stderr: 'timed out',
    }
    expect(isTypeScriptCheckSuccessful(partial)).toBe(false)
  })
})

describe('describeTypeScriptFailure', () => {
  test('says nothing when the check passed', () => {
    expect(describeTypeScriptFailure(completed())).toBeUndefined()
  })

  test('a type-error failure reports tsc output verbatim', () => {
    expect(describeTypeScriptFailure(completed({ exitCode: 1, stdout: REAL_ERROR }))).toBe(
      REAL_ERROR
    )
  })

  // A timeout and a type error need visibly different messages: one says "fix
  // your code", the other says "the gate never got an answer".
  test('an incomplete run says so, and does not read as a type-error report', () => {
    const message = describeTypeScriptFailure({
      ranToCompletion: false,
      exitCode: 1,
      stdout: '',
      stderr: 'TypeScript timed out after 60000ms',
    })
    expect(message).toContain('did NOT complete')
    expect(message).toContain('timed out after 60000ms')
    expect(message).toContain('QUALITY_TSC_TIMEOUT_MS')
  })
})

describe('resolveTscTimeoutMs', () => {
  test('defaults when unset, empty, or malformed', () => {
    expect(resolveTscTimeoutMs({})).toBe(DEFAULT_TSC_TIMEOUT_MS)
    expect(resolveTscTimeoutMs({ QUALITY_TSC_TIMEOUT_MS: '' })).toBe(DEFAULT_TSC_TIMEOUT_MS)
    expect(resolveTscTimeoutMs({ QUALITY_TSC_TIMEOUT_MS: 'soon' })).toBe(DEFAULT_TSC_TIMEOUT_MS)
    expect(resolveTscTimeoutMs({ QUALITY_TSC_TIMEOUT_MS: '0' })).toBe(DEFAULT_TSC_TIMEOUT_MS)
  })

  test('honours an explicit positive override', () => {
    expect(resolveTscTimeoutMs({ QUALITY_TSC_TIMEOUT_MS: '900000' })).toBe(900_000)
  })

  // A bound below the cold typecheck time would time out on every cold run.
  test('the default leaves room for a cold full typecheck', () => {
    expect(DEFAULT_TSC_TIMEOUT_MS).toBeGreaterThan(200_000)
  })
})

/**
 * The Effect Diagnostics gate's anti-vacuity precondition.
 *
 * The failure this guards is the same shape as the timeout false-green above,
 * one tool over: `effect-tsgo diagnostics` exits 0 and prints no diagnostics
 * BOTH when it inspected the whole repo and found it clean, AND when the Effect
 * language service was never active at all (no `plugins` entry in tsconfig.json,
 * or an `include` that resolves to nothing). The two outcomes are identical on
 * stdout and on the exit code, and mean opposite things — so the checked-file
 * count is read explicitly rather than inferred from silence.
 *
 * Verified against real CLI output: removing the `plugins` entry produced
 * `Checked 0 files out of 1 files.` with exit code 0.
 */
describe('parseCheckedFileCount', () => {
  const CLEAN_FULL_RUN =
    'Checked 4294 files out of 4294 files. \n0 errors, 5 warnings and 1968 messages.\n'
  const DEACTIVATED_RUN =
    'Checked 0 files out of 4294 files. \n0 errors, 0 warnings and 0 messages.\n'

  test('reads the count from a real full-repo run', () => {
    expect(parseCheckedFileCount(CLEAN_FULL_RUN)).toBe(4294)
  })

  // The whole point: this output is byte-identical to a clean run except for
  // the one number, and the CLI exits 0 for both.
  test('reads zero when the language service never activated', () => {
    expect(parseCheckedFileCount(DEACTIVATED_RUN)).toBe(0)
  })

  test('takes the CHECKED count, not the total', () => {
    expect(parseCheckedFileCount('Checked 3 files out of 900 files.')).toBe(3)
  })

  test('handles the singular "1 files" the CLI actually emits', () => {
    expect(parseCheckedFileCount('Checked 1 files out of 1 files. ')).toBe(1)
  })

  // `undefined` must be distinguishable from 0: it means the output did not
  // have the shape this gate knows how to verify, which the caller also treats
  // as a failure rather than assuming the run was fine.
  test('returns undefined when the summary line is absent', () => {
    expect(parseCheckedFileCount('')).toBeUndefined()
    expect(parseCheckedFileCount('some unrelated error output')).toBeUndefined()
  })

  test('returns undefined rather than guessing at a malformed count', () => {
    expect(parseCheckedFileCount('Checked many files out of 10 files.')).toBeUndefined()
  })
})

/**
 * The severity counts are what decides the Effect Diagnostics gate, because the
 * CLI's exit code cannot: it is non-zero for ERROR-level diagnostics only, so a
 * run reporting thousands of warnings and messages exits 0 and is
 * indistinguishable, exit-code-wise, from a clean tree. These cases pin that
 * property.
 */
describe('parseDiagnosticCounts', () => {
  test('reads all three counts from a real full-repo run', () => {
    expect(
      parseDiagnosticCounts(
        'Checked 4488 files out of 4488 files. \n0 errors, 7 warnings and 2017 messages.\n'
      )
    ).toEqual({ errors: 0, warnings: 7, messages: 2017 })
  })

  test('reads the all-zero line the gate requires', () => {
    expect(parseDiagnosticCounts('0 errors, 0 warnings and 0 messages.')).toEqual({
      errors: 0,
      warnings: 0,
      messages: 0,
    })
  })

  test('accepts the singular nouns a one-of-each run would print', () => {
    expect(parseDiagnosticCounts('1 error, 1 warning and 1 message.')).toEqual({
      errors: 1,
      warnings: 1,
      messages: 1,
    })
  })

  // Same contract as parseCheckedFileCount: `undefined` means "output this gate
  // does not recognise", which the caller treats as a failure rather than as
  // evidence of a clean run.
  test('returns undefined when the summary line is absent', () => {
    expect(parseDiagnosticCounts('')).toBeUndefined()
    expect(parseDiagnosticCounts('Checked 4488 files out of 4488 files.')).toBeUndefined()
  })
})

describe('describeDiagnosticFailure', () => {
  test('passes only when all three counts are zero', () => {
    expect(describeDiagnosticFailure({ errors: 0, warnings: 0, messages: 0 })).toBeUndefined()
  })

  /**
   * The whole point of the flip. Each of these three runs exits 0 from the CLI;
   * only a count-based predicate can tell them apart from a clean one.
   */
  test('fails on a MESSAGE-only run — the case the old error-only gate let through', () => {
    const reason = describeDiagnosticFailure({ errors: 0, warnings: 0, messages: 1 })
    expect(reason).toBeDefined()
    expect(reason).toContain('1 message(s)')
  })

  test('fails on a WARNING-only run', () => {
    const reason = describeDiagnosticFailure({ errors: 0, warnings: 1, messages: 0 })
    expect(reason).toBeDefined()
    expect(reason).toContain('1 warning(s)')
  })

  test('fails on an ERROR-only run', () => {
    expect(describeDiagnosticFailure({ errors: 1, warnings: 0, messages: 0 })).toBeDefined()
  })

  test('fails when the counts could not be parsed at all', () => {
    const reason = describeDiagnosticFailure(undefined)
    expect(reason).toBeDefined()
    expect(reason).toContain('summary line')
  })

  test('names the per-line escape hatch, so the fix is not "downgrade the rule"', () => {
    expect(describeDiagnosticFailure({ errors: 0, warnings: 0, messages: 3 })).toContain(
      '@effect-diagnostics-next-line'
    )
  })
})

const line = (n: number, severity: string) =>
  `src/f${n}.ts(1,1): ${severity} effect(lazyEffect): something.`

describe('formatDiagnosticReport', () => {
  test('keeps every severity — the report is no longer error-only', () => {
    const stdout = [line(1, 'message'), line(2, 'warning'), line(3, 'error')].join('\n')
    const report = formatDiagnosticReport(stdout, 'because')
    expect(report).toContain('src/f1.ts')
    expect(report).toContain('src/f2.ts')
    expect(report).toContain('src/f3.ts')
  })

  test('leads with the reason and ends with the summary counts', () => {
    const stdout = `${line(1, 'message')}\n0 errors, 0 warnings and 1 messages.`
    const report = formatDiagnosticReport(stdout, 'because').split('\n')
    expect(report.at(0)).toBe('because')
    expect(report.at(-1)).toBe('0 errors, 0 warnings and 1 messages.')
  })

  // A truncated list that does not SAY it was truncated is how "I fixed all
  // four" becomes "I fixed four of four hundred".
  test('states the elision rather than silently dropping lines', () => {
    const many = Array.from({ length: MAX_DIAGNOSTIC_LINES + 7 }, (_, i) => line(i, 'message'))
    const report = formatDiagnosticReport(many.join('\n'), 'because')
    expect(report).toContain('… and 7 more')
    expect(report).toContain('bunx effect-tsgo diagnostics')
  })

  test('does not claim an elision when everything fits', () => {
    const report = formatDiagnosticReport([line(1, 'message'), line(2, 'message')].join('\n'), 'r')
    expect(report).not.toContain('more. Full list')
  })

  test('drops an absent reason instead of printing a blank first line', () => {
    expect(formatDiagnosticReport(line(1, 'message'), undefined).split('\n').at(0)).toContain(
      'src/f1.ts'
    )
  })
})

describe('resolveTsgoTimeoutMs', () => {
  test('defaults when unset, empty, non-numeric or non-positive', () => {
    expect(resolveTsgoTimeoutMs({})).toBe(DEFAULT_TSGO_TIMEOUT_MS)
    expect(resolveTsgoTimeoutMs({ QUALITY_TSGO_TIMEOUT_MS: '  ' })).toBe(DEFAULT_TSGO_TIMEOUT_MS)
    expect(resolveTsgoTimeoutMs({ QUALITY_TSGO_TIMEOUT_MS: 'soon' })).toBe(DEFAULT_TSGO_TIMEOUT_MS)
    expect(resolveTsgoTimeoutMs({ QUALITY_TSGO_TIMEOUT_MS: '0' })).toBe(DEFAULT_TSGO_TIMEOUT_MS)
  })

  test('honours an explicit positive override', () => {
    expect(resolveTsgoTimeoutMs({ QUALITY_TSGO_TIMEOUT_MS: '120000' })).toBe(120_000)
  })

  // A measured full-repo run is ~30s and does not cache, so the bound must sit
  // well clear of it on a loaded machine.
  test('the default leaves generous room for an uncached full run', () => {
    expect(DEFAULT_TSGO_TIMEOUT_MS).toBeGreaterThan(120_000)
  })
})

describe('parseBunCheckFileCount', () => {
  // Both shapes verbatim from Bun 1.4.3, with the thousands separator it prints.
  test('reads the clean-run summary', () => {
    expect(parseBunCheckFileCount('✓ No type errors in 8,196 files [1.86s]')).toBe(8196)
  })

  test('reads the dirty-run summary', () => {
    expect(parseBunCheckFileCount('Found 12 errors in 3 files, checked 8,199 files [1.76s]')).toBe(
      8199
    )
  })

  test('reads a config-error run as zero, not as missing', () => {
    expect(parseBunCheckFileCount('Found 4 errors in 1 file, checked 0 files [502.49ms]')).toBe(0)
  })

  test('returns undefined when there is no summary at all', () => {
    expect(parseBunCheckFileCount(REAL_ERROR)).toBeUndefined()
  })
})

describe('bunCheckRun', () => {
  test('a clean run that checked files passes', () => {
    const run = bunCheckRun({ exitCode: 0, stdout: '', stderr: '✓ No type errors in 12 files' })
    expect(isTypeScriptCheckSuccessful(run)).toBe(true)
  })

  test('exit 0 over zero checked files FAILS', () => {
    const run = bunCheckRun({ exitCode: 0, stdout: '', stderr: 'checked 0 files' })
    expect(isTypeScriptCheckSuccessful(run)).toBe(false)
    expect(describeTypeScriptFailure(run)).toContain('checked 0 files')
  })

  test('exit 0 with no recognisable summary FAILS', () => {
    const run = bunCheckRun({ exitCode: 0, stdout: '', stderr: '' })
    expect(isTypeScriptCheckSuccessful(run)).toBe(false)
    expect(describeTypeScriptFailure(run)).toContain('summary')
  })

  test('a failing run keeps its own exit code and output', () => {
    const run = bunCheckRun({ exitCode: 1, stdout: REAL_ERROR, stderr: 'checked 3 files' })
    expect(run.exitCode).toBe(1)
    expect(describeTypeScriptFailure(run)).toBe(REAL_ERROR)
  })
})

describe('BUN_CHECK_COMMAND', () => {
  // The gate, `bun run typecheck` and CI must run the same thing.
  test("is the command package.json's typecheck script runs", () => {
    const pkg = JSON.parse(
      readFileSync(join(import.meta.dir, '..', '..', 'package.json'), 'utf8')
    ) as { readonly scripts: Readonly<Record<string, string>> }
    expect(pkg.scripts['typecheck']).toBe(BUN_CHECK_COMMAND.join(' '))
  })
})

describe('tscChildEnv', () => {
  test('adds the heap flag and keeps the rest of the environment', () => {
    const env = tscChildEnv({ PATH: '/bin', UNSET: undefined })
    expect(env).toEqual({ PATH: '/bin', NODE_OPTIONS: TSC_HEAP_FLAG })
  })

  test('appends to an existing NODE_OPTIONS rather than replacing it', () => {
    expect(tscChildEnv({ NODE_OPTIONS: '--trace-warnings' }).NODE_OPTIONS).toBe(
      `--trace-warnings ${TSC_HEAP_FLAG}`
    )
  })
})

/**
 * A bare `--file` run checks NOTHING: it reads tsconfig.json, which carries no
 * plugin, and the tool reports the file skipped while still printing `0 errors`
 * and exiting 0. These pin both halves of the answer: the skip line is read and
 * fails, and the plugin entry handed to `--lspconfig` comes out of the real
 * tsconfig.tsgo.json.
 */
const missingConfig = (): string => {
  throw new Error('ENOENT')
}

describe('Effect Diagnostics: skipped files and the single-file plugin config', () => {
  // Verbatim from `effect-tsgo diagnostics --file <src file> --format text`.
  const BARE_FILE_RUN =
    'Checked 0 files out of 1 files. \n' +
    'Skipped 1 files because their tsconfig does not enable the @effect/language-service plugin.\n' +
    '0 errors, 0 warnings and 0 messages.\n'
  // `--file` and `--project tsconfig.tsgo.json` together: every project file skipped.
  const FILE_PLUS_PROJECT_RUN =
    'Checked 0 files out of 8733 files. \n' +
    'Skipped 8733 files because their tsconfig does not enable the @effect/language-service plugin.\n' +
    '0 errors, 0 warnings and 0 messages.\n'
  const LSPCONFIG_FILE_RUN =
    'Checked 1 files out of 1 files. \n0 errors, 0 warnings and 0 messages.\n'

  test('reads the skipped count off a real run', () => {
    expect(parseSkippedFileCount(BARE_FILE_RUN)).toBe(1)
    expect(parseSkippedFileCount(FILE_PLUS_PROJECT_RUN)).toBe(8733)
  })

  test('a run with no skip line skipped nothing', () => {
    expect(parseSkippedFileCount(LSPCONFIG_FILE_RUN)).toBe(0)
    expect(describeSkippedFiles(LSPCONFIG_FILE_RUN)).toBeUndefined()
  })

  test('a skipped file is a failure, even with a clean summary', () => {
    // The summary alone reads clean: that is the silent no-op this pins.
    expect(describeDiagnosticFailure(parseDiagnosticCounts(BARE_FILE_RUN))).toBeUndefined()
    const failure = describeSkippedFiles(BARE_FILE_RUN)
    expect(failure).toContain('skipped 1 file(s)')
    expect(failure).toContain('--lspconfig')
  })

  test('the real tsconfig.tsgo.json yields the plugin entry, overrides included', async () => {
    const text = await Bun.file(
      new URL(`../../${EFFECT_DIAGNOSTICS_PROJECT}`, import.meta.url)
    ).text()
    const entry = effectLspConfig(text)
    expect(entry).toBeDefined()
    const parsed = JSON.parse(entry ?? '{}') as {
      readonly name: string
      readonly overrides: readonly { readonly include: readonly string[] }[]
    }
    expect(parsed.name).toBe('@effect/language-service')
    expect(parsed.overrides.flatMap((o) => o.include)).toContain('src/infrastructure/ai/**/*.ts')
  })

  test('a tsconfig with no plugin entry yields none', () => {
    expect(
      effectLspConfig('{ // comment\n "compilerOptions": { "strict": true } }')
    ).toBeUndefined()
    expect(
      effectLspConfig('{ "compilerOptions": { "plugins": [{ "name": "other" }] } }')
    ).toBeUndefined()
  })

  test('the file target reads the real config, and fails closed to an empty lspconfig', () => {
    expect(effectFileTarget('/abs/a.ts').lspconfig).toContain('@effect/language-service')
    // `''` and never `'{}'`: the tool runs `'{}'` with default rules, but rejects `''`.
    expect(effectFileTarget('/abs/a.ts', missingConfig)).toEqual({
      file: '/abs/a.ts',
      lspconfig: '',
    })
    expect(effectFileTarget('/abs/a.ts', () => '{ "compilerOptions": {} }').lspconfig).toBe('')
    expect(effectFileTarget('/abs/a.ts', () => 'not json {').lspconfig).toBe('')
  })

  test('file mode passes the entry with --lspconfig, never --project', () => {
    const command = effectDiagnosticsCommand({ file: '/abs/a.ts', lspconfig: '{"name":"x"}' })
    expect(command).toEqual([
      'bunx',
      'effect-tsgo',
      'diagnostics',
      '--file',
      '/abs/a.ts',
      '--lspconfig',
      '{"name":"x"}',
      '--format',
      'text',
    ])
    expect(effectDiagnosticsCommand({ project: EFFECT_DIAGNOSTICS_PROJECT })).toContain('--project')
  })
})
