/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { basename } from 'node:path'
import { ConfigRejectedError } from '@/domain/errors/config-rejected'
import { messageAsConfigFinding } from '@/domain/kernel/config-parsing/decode-report-format'
import { configSqlRefusal } from '@/domain/models/app/config-sql-validation'
import { describeOpenForms } from '@/domain/models/app/forms/forms-audience-validation'
import { postgresBlockEngineRefusal } from '@/domain/models/app/postgres/postgres-validation'
import { engineNameStartRefusals } from '@/domain/models/app/tables/engine-relation-name-validation'
import { collectCurrentUserReferenceProblems } from '@/domain/models/app/tables/row-rule-reference-validation'
import { parseDatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'
import { formsAudienceRefusal } from '@/domain/models/process-env/forms-audience'
import type { ConfigFinding } from '@/domain/kernel/config-parsing/decode-report-format'
import type { App } from '@/domain/models/app'

/**
 * Check if a field type is recognized.
 *
 * A type is recognized if:
 * 1. It exactly matches a known type
 * 2. Its hyphenated form (underscores -> hyphens) matches a known type
 *
 * Anything else is unknown — a single word included. An earlier third rule
 * waved through any separator-free string as a "plausible alias" (`number`,
 * `text`), so `foobar` validated and then refused to boot. `number` is now a
 * catalogued type in its own right; nothing else single-word is an alias.
 */
const isRecognizedFieldType = (fieldType: string, knownTypes: readonly string[]): boolean =>
  knownTypes.includes(fieldType) || knownTypes.includes(fieldType.replace(/_/g, '-'))

/**
 * Detect unknown field types in tables and report with source file attribution
 */
export const detectUnknownFieldTypes = async (
  parsed: unknown,
  refSources: ReadonlyMap<string, string>
): Promise<readonly string[]> => {
  const { KNOWN_FIELD_TYPES } =
    await import('@/domain/models/app/tables/fields/field-types/advanced/unknown-field')

  const { tables } = parsed as Record<string, unknown>

  if (!Array.isArray(tables)) {
    return []
  }

  // Bulk source: the entire `tables` array came from a single `$ref` file
  // (e.g. `tables: { $ref: ./tables.yaml }`). Each entity in that array
  // shares the same source label.
  const bulkSourceFile = refSources.get('tables')
  const bulkSourceLabel = bulkSourceFile ? basename(bulkSourceFile) : undefined

  return tables.flatMap((table: Readonly<Record<string, unknown>>, index: number) => {
    const { fields } = table
    if (!Array.isArray(fields)) {
      return []
    }

    // Per-entity source: this specific table came from an array-element `$ref`
    // (e.g. `tables: [{ $ref: ./tables/widgets.yaml }]`). Per-index attribution
    // wins over the bulk label so error messages point at the entity file.
    const perIndexSourceFile = refSources.get(`tables[${index}]`)
    const sourceLabel = perIndexSourceFile ? basename(perIndexSourceFile) : bulkSourceLabel

    return fields
      .filter(
        (field: Readonly<Record<string, unknown>>) =>
          typeof field.type === 'string' && !isRecognizedFieldType(field.type, KNOWN_FIELD_TYPES)
      )
      .map((field: Readonly<Record<string, unknown>>) => {
        const prefix = sourceLabel ? `${sourceLabel}: ` : ''
        return `${prefix}Unknown field type "${field.type}" in field "${field.name}". Known field types: ${KNOWN_FIELD_TYPES.join(', ')}`
      })
  })
}

/**
 * The reads of this process's environment: a `postgres` block needs the
 * PostgreSQL database `DATABASE_URL` names, and each piece of configuration
 * SQL is read as that engine reads it, or with PostgreSQL's rules whatever
 * `DATABASE_URL` names when the app declares a block, which runs only there.
 * Nothing is dialled; a variable the dialect parser refuses is reported by the
 * boot's own check of it.
 */
const engineRefusals = (app: Readonly<App>): readonly string[] => {
  try {
    const { dialect } = parseDatabaseDialectConfig(process.env)
    const reading = app.postgres === undefined ? dialect : 'postgres'
    return [postgresBlockEngineRefusal(app, dialect), configSqlRefusal(app, reading)].filter(
      (refusal): refusal is string => refusal !== undefined
    )
  } catch {
    return []
  }
}

/**
 * The reads a START owes and `validate` does not: a table, link table or view
 * stored under a name the engine holds on the configured engine cannot be
 * created there (an engine index name on SQLite), so a start (or a reload)
 * refuses it before anything is migrated. `validate` warns about the same names on either engine instead
 * (refused from 0.50.0): the config still starts on the other engine.
 */
const startEngineRefusals = (app: Readonly<App>): readonly string[] => {
  try {
    const { dialect } = parseDatabaseDialectConfig(process.env)
    return engineNameStartRefusals(app.tables ?? [], dialect)
  } catch {
    return []
  }
}

/** What a config's read checks are anchored on: where it was read from, and the directory its server serves. */
export interface ConfigReadAnchor {
  /** The `$ref` source map, for attribution only: a problem names the partial it lives in. */
  readonly refSources?: ReadonlyMap<string, string>
  /** The config file; absent for an inline config (`APP_SCHEMA`), anchored on the working directory. */
  readonly configFile?: string
  /** The directory the server serves as public, which a private asset may not sit in. */
  readonly publicDir?: string
}

/**
 * The checks of a config that need neither the running environment nor the
 * database, in two groups so `validate` can print its own checks between them
 * in the order it always has.
 */
const configReadCheckGroups = async (
  decoded: Readonly<{ readonly raw: unknown; readonly app: unknown }>,
  anchor: ConfigReadAnchor
): Promise<{ readonly first: readonly string[]; readonly files: readonly string[] }> => {
  // Lazily imported: they keep the compiled-binary `validate` path from
  // resolving modules a config with nothing for them never needs.
  const { validateCodeActionBodies } =
    await import('@/application/use-cases/config/validate-code-actions')
  const { assetProjectDir, assetTemplateIssues, loadPrivateAssets } =
    await import('@/infrastructure/assets/private-assets')
  const { agentSkillIssues } = await import('@/infrastructure/server/agent-skills-check')
  const { seedLanguageIssues } = await import('./validate-seed-languages')
  const app = decoded.app as Readonly<App>
  const projectDir = assetProjectDir(anchor.configFile)
  // The code-action check is handed the DECODED app, which is what
  // `startServer` type-checks: the commands examine the same bodies.
  const [fieldTypes, codeActions, assets, skills, seeds] = await Promise.all([
    detectUnknownFieldTypes(decoded.raw, anchor.refSources ?? new Map<string, string>()),
    validateCodeActionBodies(decoded.app),
    // The asset files and the agent skills, checked as the boot loads them.
    loadPrivateAssets(app.assets, projectDir, anchor.publicDir),
    agentSkillIssues(app.agents, anchor.configFile),
    seedLanguageIssues(app, projectDir),
  ])
  return {
    first: [...engineRefusals(app), ...fieldTypes, ...codeActions],
    files: [
      ...(assets.ok ? assetTemplateIssues(app, assets.store) : assets.issues),
      ...skills,
      ...seeds,
    ],
  }
}

/**
 * Every reason a decoded config is refused when it is READ, by `sovrium
 * validate`, by a start and by a reload alike: a field of a type the engine
 * does not know, a code action that does not type-check, a private asset or an
 * agent skill the boot could not load, a seed value naming a language the app
 * does not declare. Each message is the sentence `validate` prints.
 *
 * ONE SET, WHOEVER READS. A start and a reload (`--watch`, `sovrium reload`)
 * run this right after the decode, before any table is migrated, any pre-flight
 * runs or the running server is touched, so a config `validate` refuses never
 * reaches a migration and the operator reads the same sentence from all three.
 * What needs the running environment (a variable's value, the database) stays
 * where it is: in the boot's own checks.
 *
 * One sweep is here and not in `validate`: a name only SQLite keeps for the
 * engine, refused when this process starts on SQLite (`validate` warns).
 *
 * Two of `validate`'s own sweeps are not here, on purpose: a `$currentUser`
 * value the engine does not resolve, which a start, a build and a reload print
 * as a warning and serve closed (an instance upgraded in place keeps serving),
 * and the forms audience, which reads this command's environment and which the
 * boot checks against its own.
 *
 * Returns a flat list of human-readable refusals, empty when the config passes.
 */
export const configReadRefusals = async (
  decoded: Readonly<{ readonly raw: unknown; readonly app: unknown }>,
  anchor: ConfigReadAnchor
): Promise<readonly string[]> => {
  const { first, files } = await configReadCheckGroups(decoded, anchor)
  return [...first, ...startEngineRefusals(decoded.app as Readonly<App>), ...files]
}

/**
 * {@link configReadRefusals} for a config file a running server re-reads (a
 * reload), anchored and attributed on that file: each refusal as a finding,
 * and the error the reload reports. `undefined` when the config passes.
 */
export const configFileReadRefusals = async (
  decoded: Readonly<{ readonly raw: unknown; readonly app: unknown }>,
  configFile: string,
  publicDir: string | undefined
): Promise<{ readonly findings: readonly ConfigFinding[]; readonly error: Error } | undefined> => {
  const { collectConfigAttribution } = await import('./validate')
  const refusals = await configReadRefusals(decoded, {
    ...(await collectConfigAttribution(configFile)),
    ...(publicDir !== undefined && { publicDir }),
  })
  if (refusals.length === 0) return undefined
  return {
    findings: refusals.map((refusal) => messageAsConfigFinding(refusal)),
    error: new ConfigRejectedError(refusals.join('\n')),
  }
}

/**
 * Everything `sovrium validate` refuses after the decode: {@link
 * configReadRefusals}, plus the two sweeps only it runs, between that set's two
 * groups (an unresolvable `$currentUser` value, and the forms audience when it
 * is set in this command's own environment: a deploy pipeline checks the
 * config against the posture it will boot under).
 */
export const validateRefusals = async (
  decoded: Readonly<{ readonly raw: unknown; readonly app: unknown }>,
  anchor: ConfigReadAnchor
): Promise<readonly string[]> => {
  const { first, files } = await configReadCheckGroups(decoded, anchor)
  return [...first, ...validateOnlyRefusals(decoded), ...files]
}

/** The two sweeps only `validate` runs: an unresolvable `$currentUser` value, and the forms audience. */
const validateOnlyRefusals = (
  decoded: Readonly<{ readonly raw: unknown; readonly app: unknown }>
): readonly string[] => {
  const references = collectCurrentUserReferenceProblems(decoded.raw).map((p) => p.message)
  const { forms } = decoded.app as Readonly<App>
  const audience = formsAudienceRefusal(process.env, describeOpenForms(forms))
  return [...references, ...(audience ? [audience] : [])]
}

/**
 * The post-decode sweep `sovrium mcp` owes: `{app}_config_validate` reports on
 * the config ON DISK, so a config that decodes and would then refuse to boot
 * must not come back clean there either. The unknown field types and the code
 * actions of {@link configReadRefusals}, then `validate`'s own two sweeps.
 * Imported rather than mirrored: a second copy would be free to drift, and only
 * one of the two would receive the next fix.
 *
 * @public
 */
export const runPostDecodeChecks = async (
  decoded: Readonly<{ readonly raw: unknown; readonly app: unknown }>,
  refSources: ReadonlyMap<string, string>
): Promise<readonly string[]> => {
  const { validateCodeActionBodies } =
    await import('@/application/use-cases/config/validate-code-actions')
  const [fieldTypeErrors, codeActionErrors] = await Promise.all([
    detectUnknownFieldTypes(decoded.raw, refSources),
    validateCodeActionBodies(decoded.app),
  ])
  return [...fieldTypeErrors, ...codeActionErrors, ...validateOnlyRefusals(decoded)]
}
