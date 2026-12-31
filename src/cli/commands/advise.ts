/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium advise [config] [--database] [--json] [--strict]`
 *
 * Reads the configuration exactly as `sovrium validate` does, runs the advisors
 * over it and prints what to change. With `--database` it also reads the
 * database the app runs on, read-only, for `superseded-index`. It sends
 * nothing over the network and prints no value it found: a secret is named by
 * its path, a URL by its host.
 *
 * The rules live in the domain (`advise-service`, `advise-performance-service`);
 * this file resolves the inputs and prints.
 */

import { resolve } from 'node:path'
import { Effect } from 'effect'
import { defineFlags, flag } from '@/cli/runtime/flag-schema'
import { fromAsync, refuseCommand, stopCommand, withFlags } from '@/cli/runtime/run-command'
import {
  adviseIndexOverflow,
  advisePerformance,
} from '@/domain/models/app/advise-performance-service'
import {
  adviseConfig,
  asEntry,
  sortFindings,
  summariseFindings,
  type AdviseFinding,
  type AdvisedApp,
} from '@/domain/models/app/advise-service'
import {
  readTableStatistics,
  type StatisticsSource,
} from '@/infrastructure/database/table-statistics-reader'
import { inflect, printLine } from '@/infrastructure/logging/cli-output'
import { readDatabaseSource } from '../runtime/install-sources'
import { loadConfigForValidationWithSources, validateParsedConfig } from './validate'
import { discoverValidationConfig } from './validate-report'

/** The flags `sovrium advise` reads. */
export const adviseFlags = defineFlags({
  database: flag.switch('--database'),
  json: flag.switch('--json'),
  strict: flag.switch('--strict'),
})

/**
 * Printed once in the human report when `--database` is not given: only
 * `superseded-index` reads the database; `derived-index-overflow` still reports.
 */
export const PERFORMANCE_NOTE = 'superseded-index needs --database.'

/**
 * The configuration as written, once it validates; otherwise a stop printing
 * the validation report. The rules read what the author wrote, not the decoded
 * form, so a path names the key the author typed (`trigger`, not the list the
 * decoder normalises it into).
 */
const loadApp = async (configFile: string): Promise<AdvisedApp> => {
  const { parsed, refSources } = await loadConfigForValidationWithSources(configFile)
  const outcome = await validateParsedConfig(parsed, refSources, resolve(configFile))
  if (!outcome.valid) {
    return stopCommand(1, `Error: Validation failed.\n\n${outcome.report.join('\n')}`)
  }
  return asEntry(parsed) ?? {}
}

/** The database `sovrium start` would boot, or a refusal naming the variable. */
const statisticsSource = (): StatisticsSource => {
  const source = readDatabaseSource()
  if (!('error' in source)) {
    return source.dialect === 'sqlite' ? { dialect: 'sqlite', path: resolve(source.path) } : source
  }
  return refuseCommand({
    headline: 'The environment does not describe a database to read, so no finding was reported.',
    guidance: 'Correct DATABASE_URL, then run the command again.',
    detail: [source.error],
  })
}

/** The error code a driver failure carries, never its message: a message may quote the URL. */
const codeOf = (cause: unknown): string => {
  const code = (cause as { readonly code?: unknown } | null)?.code
  return typeof code === 'string' ? ` (${code})` : ''
}

const tableNamesOf = (app: AdvisedApp): readonly string[] =>
  (app.tables ?? []).flatMap((table) => {
    const name = (table as { readonly name?: unknown } | null)?.name
    return typeof name === 'string' ? [name] : []
  })

/** The performance findings, read from the database read-only; a database it cannot open stops the command. */
const performanceFindings = async (app: AdvisedApp): Promise<readonly AdviseFinding[]> => {
  const source = statisticsSource()
  if (source.dialect === 'sqlite' && !(await Bun.file(source.path).exists())) {
    return refuseCommand({
      headline: `No database file at ${source.path}, so no finding was reported.`,
      guidance: 'Point DATABASE_URL or SOVRIUM_DATA_DIR at the database the app runs on.',
    })
  }
  try {
    return advisePerformance(app, await readTableStatistics(source, tableNamesOf(app)))
  } catch (cause) {
    return refuseCommand({
      headline: `The database could not be opened read-only${codeOf(cause)}, so no finding was reported.`,
      guidance:
        'Check that the database is reachable and readable; it is never opened for writing.',
    })
  }
}

const findingLines = (item: AdviseFinding): readonly string[] => [
  `${item.severity.toUpperCase()}  ${item.category}  ${item.rule}`,
  `  ${item.path}`,
  `  ${item.message}`,
  `  Fix: ${item.fix}`,
  '',
]

/** The terminal form: one block per finding, the summary, and the database note once. */
export const formatAdviseReport = (
  findings: readonly AdviseFinding[],
  databaseRead: boolean
): string => {
  const summary = summariseFindings(findings)
  const body =
    findings.length === 0
      ? ['No findings.']
      : [
          ...findings.flatMap(findingLines),
          `${inflect(findings.length, 'finding')}: ${summary.high} high, ${summary.medium} medium, ${summary.low} low`,
        ]
  return [...body, ...(databaseRead ? [] : ['', PERFORMANCE_NOTE])].join('\n')
}

/** Handle `sovrium advise`. Exit 1 only with `--strict` and a high finding, or when it cannot read its inputs. */
export const handleAdviseCommand = withFlags(adviseFlags, ({ configFile, flags }) =>
  fromAsync(async () => {
    const app = await loadApp(configFile ?? (await discoverValidationConfig()))
    const findings = sortFindings([
      ...adviseConfig(app, { baseUrl: process.env['BASE_URL'] }),
      ...adviseIndexOverflow(app),
      ...(flags.database ? await performanceFindings(app) : []),
    ])
    const summary = summariseFindings(findings)
    printLine(
      flags.json
        ? JSON.stringify({ findings, summary }, null, 2)
        : formatAdviseReport(findings, flags.database)
    )
    if (flags.strict && summary.high > 0) stopCommand(1)
  }).pipe(Effect.withSpan('cli.advise'))
)
