/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { dirname, join, resolve } from 'node:path'
import { printConfigDeprecationWarnings } from '@/cli/runtime/config-deprecation-warnings'
import { lazyImportSchema } from '@/cli/runtime/lazy-modules'
import { stopCommand } from '@/cli/runtime/run-command'
import { messageAsConfigFinding } from '@/domain/kernel/config-parsing/decode-report-format'
import { detectFormat } from '@/domain/kernel/config-parsing/format-detection'
import { formatMessageReport } from '@/domain/models/app/app-config-report-service'
import { fixedPrivateFileWarnings } from '@/domain/models/app/app-fixed-file-reader-validation'
import { deviceLandingWarnings } from '@/domain/models/app/app-organization-landing-validation'
import { readOnlyWebhookSourceHints } from '@/domain/models/app/app-read-model-hint-service'
import { readModelHiddenFieldNotices } from '@/domain/models/app/app-read-model-notice-service'
import { closedOpeningWarnings } from '@/domain/models/app/auth/organization-record-service'
import { authorshipWriteWarnings } from '@/domain/models/app/automations/authorship-write-validation'
import { anonymousWebhookDestinationWarnings } from '@/domain/models/app/automations/trigger/webhook-anonymous-destination-validation'
import { sessionWebhookCacheWarnings } from '@/domain/models/app/automations/trigger/webhook-session-validation'
import { postgresOnlyRefusalWarnings } from '@/domain/models/app/config-sql-validation'
import { mutedContrastWarnings } from '@/domain/models/app/design/muted-contrast-service'
import { missingSignInPageWarnings } from '@/domain/models/app/pages/built-in-sign-in-page-service'
import { slugFieldUniquenessWarnings } from '@/domain/models/app/pages/collection-slug-field-validation'
import { formUserFieldOptionWarnings } from '@/domain/models/app/pages/form-user-field-options-validation'
import { aggregateRowRuleNotices } from '@/domain/models/app/tables/aggregate-row-rule-notice-service'
import { savedClockFormulaNotices } from '@/domain/models/app/tables/formula-clock-notice-service'
import {
  narrowedFormulaGrantNotices,
  withheldFormulaNotices,
} from '@/domain/models/app/tables/formula-grant-notice-service'
import { emptyLookupReadNotices } from '@/domain/models/app/tables/lookup-empty-read-service'
import { unknownTimeZoneNotices } from '@/domain/models/app/tables/time-zone-notice-service'
import { viewHiddenFieldNotices } from '@/domain/models/app/tables/views/view-field-notice-service'
import {
  parseMcpClientEnv,
  undeclaredAgentMcpServerWarnings,
} from '@/domain/models/process-env/mcp-client'
import { printLine, printStderr } from '@/infrastructure/logging/cli-output'
import {
  parseConfigWithRefSources,
  validateFileExists,
  validateFileFormat,
} from './validate-config-source'
import { undrawnInlineSvgWarnings } from './validate-inline-svg-files'
import { pageFileWarnings } from './validate-markdown-files'
import { validateRefusals } from './validate-post-decode-checks'
import { coveredFiles, discoverValidationConfig, printJsonReport } from './validate-report'
import type { ConfigFinding } from '@/domain/kernel/config-parsing/decode-report-format'
import type { App } from '@/domain/models/app'

/**
 * The `$ref` source map of a config file, for ATTRIBUTION only, never fatal.
 *
 * `start` and `build` read their config through their own loader, which keeps
 * no source map; this re-reads the root's raw content so their refusal can name
 * the partial a problem lives in, exactly as `validate`'s does. Any failure here
 * yields an empty map: the loader has already parsed the file, and a report
 * without headings is better than a refusal about attribution. A TypeScript
 * config has no `$ref`s.
 */
export const collectConfigAttribution = async (
  configFile: string | undefined
): Promise<{ readonly refSources?: ReadonlyMap<string, string>; readonly configFile?: string }> => {
  // An inline config (`APP_SCHEMA=...`) has no file, so nothing to attribute to.
  if (configFile === undefined) return {}
  const absolutePath = resolve(configFile)
  const format = detectFormat(absolutePath)
  if (format !== 'json' && format !== 'yaml') {
    return { refSources: new Map<string, string>(), configFile: absolutePath }
  }
  try {
    const { collectRefSources } = await lazyImportSchema()
    const { parseYamlContent, parseJsonContent } =
      await import('@/domain/models/app/app-content-parsing')
    const content = await Bun.file(absolutePath).text()
    const raw = format === 'json' ? parseJsonContent(content) : parseYamlContent(content, Bun.YAML)
    return { refSources: collectRefSources(raw, dirname(absolutePath)), configFile: absolutePath }
  } catch {
    return { refSources: new Map<string, string>(), configFile: absolutePath }
  }
}

/**
 * Parse a config file and collect its `$ref` source map, exiting the process on
 * a missing file, an unsupported extension, or a parse failure.
 *
 * Exported because `sovrium design-system` needs the SAME parse: a config that
 * this command can read and that one cannot (or reads differently) would let
 * the two disagree about what an operator's config says.
 */
export const loadConfigForValidationWithSources = async (
  filePath: string
): Promise<{ readonly parsed: unknown; readonly refSources: ReadonlyMap<string, string> }> => {
  await validateFileExists(filePath)
  const format = validateFileFormat(filePath)
  const { loadSchemaFromFile: loadFromFile, collectRefSources } = await lazyImportSchema()

  try {
    return await parseConfigWithRefSources(filePath, format, loadFromFile, collectRefSources)
  } catch (error) {
    // A refusal of the shared-folder boundary is not a parse failure: the
    // files parsed, and the message already names what was refused.
    const refused = error instanceof Error && error.name === 'SharedFolderRefusal'
    return stopCommand(
      1,
      refused
        ? `Error: ${error.message}`
        : `Error: Failed to parse file: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

/**
 * The verdict on one already-parsed config: the shared pipeline plus the CLI's
 * own sweeps that need the `$ref` source map.
 */
export interface ValidationOutcome {
  readonly valid: boolean
  readonly name: string
  readonly errors: readonly string[]
  /**
   * The same refusal as `errors`, located and structured — what `--json`
   * publishes.
   *
   * Two renderings of one verdict rather than two verdicts: they are derived
   * from the same decode, so a caller reading the JSON and a caller reading the
   * terminal cannot be told about different mistakes.
   */
  readonly findings: readonly ConfigFinding[]
  /**
   * The same refusal as the report a person reads — a count line, then every
   * problem grouped by file. What `sovrium validate` prints, and what `start`
   * and `build` print for the same config.
   */
  readonly report: readonly string[]
  /**
   * Non-fatal notices — deprecated config keys from the shared pipeline,
   * each lookup that reads empty for a role allowed to read it, each formula
   * that reads the clock but is computed when its row is saved, and each
   * formula whose own read grant its inputs narrow.
   *
   * Kept apart from `errors` all the way to the print site. A deprecation is
   * not a refusal: the config is valid, it ships, and it keeps shipping until
   * the key is actually removed. Folding the two together would make
   * `sovrium validate` exit non-zero on a working config, which is the one
   * thing a deploy gate must never do.
   */
  readonly notices: readonly string[]
  /**
   * Things worth a `Warning:` line that change neither the verdict nor the
   * exit code — a page whose `markdown.file` names a missing file, or a
   * session webhook answering with a shared-cache `Cache-Control`.
   */
  readonly warnings: readonly string[]
}

/**
 * An app that names no engine (no `postgres` block, no `DATABASE_URL`) is read
 * with SQLite's rules, as a start in this environment reads it; what only a
 * start on PostgreSQL would refuse is a warning. A start never prints it.
 */
const engineReadingWarnings = (app: App): readonly string[] =>
  app.postgres === undefined && (process.env['DATABASE_URL'] ?? '').trim() === ''
    ? postgresOnlyRefusalWarnings(app)
    : []

/**
 * The agents that would start without an MCP server this environment does not
 * declare: the warning a start writes. A malformed declaration is the start's
 * to refuse, not the config's, so it prints nothing here.
 */
const undeclaredMcpServerWarnings = (app: App): readonly string[] => {
  const parsed = parseMcpClientEnv(process.env)
  return parsed.ok ? undeclaredAgentMcpServerWarnings(app.agents ?? [], parsed.config.servers) : []
}

/** The notices read off the decoded schema: lookups that read empty, and formulas that mislead. */
const schemaNotices = (app: App): readonly string[] => [
  ...emptyLookupReadNotices(app),
  ...savedClockFormulaNotices(app),
  ...narrowedFormulaGrantNotices(app),
  ...withheldFormulaNotices(app),
  ...viewHiddenFieldNotices(app),
  ...aggregateRowRuleNotices(app),
  ...readModelHiddenFieldNotices(app),
  ...unknownTimeZoneNotices(app),
]

/**
 * The warnings `validate` prints beside a valid config: none refuses it, each
 * names a declaration that will not behave as its author likely meant.
 */
const configWarnings = async (
  parsed: unknown,
  app: App,
  projectDir: string
): Promise<readonly string[]> => [
  ...(await pageFileWarnings(app, projectDir)),
  ...(await undrawnInlineSvgWarnings(app, projectDir)),
  ...sessionWebhookCacheWarnings(parsed),
  ...authorshipWriteWarnings(app),
  ...anonymousWebhookDestinationWarnings(parsed),
  ...slugFieldUniquenessWarnings(app),
  ...formUserFieldOptionWarnings(app),
  ...missingSignInPageWarnings(app),
  ...closedOpeningWarnings(app),
  ...deviceLandingWarnings(app),
  ...mutedContrastWarnings(app.design),
  ...engineReadingWarnings(app),
  ...undeclaredMcpServerWarnings(app),
  ...fixedPrivateFileWarnings(app),
  ...(await staleAcceptanceWarnings(app)),
  // A page source that is a read-only webhook automation: a read model says it better.
  ...readOnlyWebhookSourceHints(app),
]

/**
 * Every line `sovrium validate` prints on stderr for a config that decodes,
 * without its `Warning:` prefix and each once: the raw-config deprecation
 * warnings, the decoder's and the schema's notices, and the warnings beside a
 * valid config. What the stdio config tools return as `notices`, so an
 * assistant is told what an operator running `sovrium validate` would read.
 */
export const validateNoticeList = async (
  decoded: Readonly<{
    readonly raw: unknown
    readonly app: App
    readonly notices: readonly string[]
  }>,
  configFile: string
): Promise<readonly string[]> => {
  const { configToolNotices } = await import('@/cli/runtime/config-deprecation-warnings')
  const { assetProjectDir } = await import('@/infrastructure/assets/private-assets')
  const projectDir = assetProjectDir(resolve(configFile))
  return configToolNotices(decoded.notices, decoded.raw, [
    ...schemaNotices(decoded.app),
    ...(await configWarnings(decoded.raw, decoded.app, projectDir)),
  ])
}

/**
 * Validate one parsed config. THE single decode path behind both the
 * interactive `sovrium validate` command and the progress pipeline's sweep.
 *
 * One implementation for both, so they cannot disagree (as they would if the
 * interactive command re-implemented the decode inline). Both land here, which
 * in turn lands on `decodeAppConfigObject` — the same pipeline `sovrium start`
 * and `sovrium build` run.
 *
 * `refSources` is forwarded into the pipeline as well as used by the sweep
 * below: the excess-property reporter uses it to name which `$ref` partial an
 * unrecognised key came from, and that attribution is available here and only
 * here, because only a file-backed config has partials to attribute to.
 *
 * Exported because `sovrium library add` owes the identical verdict, twice: on
 * the config before it touches it, and on the candidate graph before it writes.
 * A second copy would let `library add` accept a config `validate` refuses.
 */
export const validateParsedConfig = async (
  parsed: unknown,
  refSources: ReadonlyMap<string, string>,
  configFile?: string
): Promise<ValidationOutcome> => {
  // Lazily imported to keep the compiled-binary `validate` path domain-only.
  const { decodeAppConfigObject } = await import('@/application/use-cases/config/decode-app-config')
  const decoded = decodeAppConfigObject(parsed, {
    refSources,
    ...(configFile !== undefined && { configFile }),
  })

  if (!decoded.valid) {
    return {
      valid: false,
      name: '',
      errors: decoded.errors,
      findings: decoded.findings,
      report: decoded.report,
      notices: [],
      warnings: [],
    }
  }

  // The checks a start and a reload run on the same config when they read it,
  // plus the two only this command runs: one set, so the three readers agree.
  const { assetProjectDir } = await import('@/infrastructure/assets/private-assets')
  const projectDir = assetProjectDir(configFile)
  const postDecodeErrors = await validateRefusals(decoded, {
    refSources,
    ...(configFile !== undefined && { configFile }),
    publicDir: join(projectDir, 'public'),
  })
  return {
    valid: postDecodeErrors.length === 0,
    name: decoded.name,
    errors: postDecodeErrors,
    // The two sweeps above relate a declaration to a catalogue rather than to a
    // position in the document, so they have no path to publish and are carried
    // whole. Dropping them from the structured channel is the alternative, and
    // it would let a caller that reads only `findings` see `valid: false` with
    // nothing to act on.
    findings: postDecodeErrors.map((error) => messageAsConfigFinding(error)),
    report: formatMessageReport(postDecodeErrors),
    // Only `validate` says it: the boot decodes through the pipeline, not here.
    notices: [...decoded.notices, ...schemaNotices(decoded.app)],
    warnings: await configWarnings(parsed, decoded.app, projectDir),
  }
}

/**
 * Each acceptance of an accepted decision that names a finding this config
 * does not raise: a warning, never a refusal. Lazily imported, like the other
 * application reads of this command.
 */
const staleAcceptanceWarnings = async (app: App): Promise<readonly string[]> => {
  const { staleAcceptanceWarnings: warningsOf } =
    await import('@/application/use-cases/admin/organisation-graph-acceptance')
  return warningsOf(app)
}

/** Print an outcome's warnings, one `Warning:` line each, on stderr. */
export const printValidationWarnings = (outcome: Readonly<ValidationOutcome>): void => {
  if (outcome.warnings.length === 0) return
  printStderr(outcome.warnings.map((warning) => `Warning: ${warning}`).join('\n'))
}

/**
 * Handle the 'validate' command - validate a config file against AppSchema
 */
export const handleValidateCommand = async (filePath?: string, json = false): Promise<void> => {
  const resolvedPath = filePath ?? (await discoverValidationConfig())

  // Load resolved config and collect $ref source mappings for error attribution
  const { parsed, refSources } = await loadConfigForValidationWithSources(resolvedPath)
  // Deprecated keys still decode, so only a walk of the raw config sees them.
  printConfigDeprecationWarnings(parsed)
  const outcome = await validateParsedConfig(parsed, refSources, resolve(resolvedPath))
  // On stderr, so under `--json` too, like the deprecation lines above: stdout
  // stays one parseable document and the warning still reaches the terminal.
  printValidationWarnings(outcome)

  if (json) {
    return printJsonReport(outcome, coveredFiles(resolvedPath, refSources))
  }

  if (!outcome.valid) {
    // The `Error: ` prefix is what operators and log scrapers grep for, and this
    // is the one fatal path in the CLI that omitted it. The wording is otherwise
    // unchanged: "Validation failed" is the constraint, and it is asserted
    // verbatim by config-validation.spec.ts and printed in the published docs.
    //
    // No guidance line, deliberately (T18): the error block already names every
    // offending property and value, so the block IS the guidance. `validate` also
    // has no side effects, so there is no "nothing was written" to reassure about.
    //
    // The report is the one `start` and `build` print for the same config: every
    // problem, counted, grouped under the file it lives in.
    return stopCommand(1, `Error: Validation failed.\n\n${outcome.report.join('\n')}`)
  }

  // Notices print BEFORE the verdict and on stderr, so the success line stays
  // the last thing on stdout — a caller piping `sovrium validate` still reads
  // one clean line, and a human still sees the deprecation.
  if (outcome.notices.length > 0) {
    const noticeLines = outcome.notices.map((notice) => `  ${notice}`).join('\n')
    printStderr(`Notice:\n\n${noticeLines}\n`)
  }

  printLine(`Valid configuration: ${outcome.name}`)
}
