/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * CLI Schema Loader - Presentation Layer
 *
 * CLI-specific schema loading with user-facing error messages and command stops.
 * Orchestrates domain and infrastructure layers.
 */

import { join, resolve as resolvePath } from 'node:path'
import { Effect } from 'effect'
import {
  formatConfigCandidatesLine,
  formatDiscoveredConfigNotice,
} from '@/domain/kernel/config-parsing/default-config-files'
import {
  detectFormat,
  getFileExtension,
  isInlineJson,
  isUrl,
} from '@/domain/kernel/config-parsing/format-detection'
import { parseJsonContent, parseYamlContent } from '@/domain/models/app/app-content-parsing'
import {
  parseConfigFileName,
  parseProjectDir,
  resolveInProjectDir,
} from '@/domain/models/process-env/desktop'
import {
  loadSchemaFromFile as loadFromFile,
  loadSchemaGraphFromFile,
  fileExists,
  fetchRemoteSchema,
  discoverDefaultConfigFile,
  readLanding,
  rootConfigLanding,
} from '@/infrastructure/config'
import { printStderr, renderStderr } from '@/infrastructure/logging/cli-output'
import { captureGraphBytes, type BootCapture } from './boot-graph-capture'
import { printConfigReferenceWarnings } from './config-deprecation-warnings'
import { stopCommand } from './run-command'
import type { AppEncoded } from '@/domain/models/app'
import type { ConfigGraphLoadOptions, LoadedConfigGraph } from '@/infrastructure/config'

/**
 * Load schema from file with CLI error handling (stops the command on error)
 */
export const loadSchemaFromFile = async (
  filePath: string,
  command: string
): Promise<AppEncoded> => {
  const exists = await fileExists(filePath)

  if (!exists) {
    Effect.runSync(
      Effect.gen(function* () {
        yield* renderStderr(`Error: File not found: ${filePath}`)
        yield* renderStderr('')
        yield* renderStderr('Usage:')
        yield* renderStderr(`  sovrium ${command} <config.json>`)
      })
    )
    return stopCommand(1)
  }

  const format = detectFormat(filePath)

  if (format === 'unsupported') {
    Effect.runSync(
      Effect.gen(function* () {
        yield* renderStderr(`Error: Unsupported file format: .${getFileExtension(filePath)}`)
        yield* renderStderr('')
        yield* renderStderr('Supported formats: .json, .yaml, .yml, .ts')
      })
    )
    return stopCommand(1)
  }

  try {
    return await loadFromFile(filePath)
  } catch (error) {
    // TypeScript configs are imported, not parsed — use the right verb and label per format.
    // NOTE: the 'parse JSON/YAML file' wording is asserted by CLI specs; only the .ts branch differs.
    const formatLabel = format === 'json' ? 'JSON' : format === 'yaml' ? 'YAML' : 'TypeScript'
    const verb = format === 'typescript' ? 'load' : 'parse'
    Effect.runSync(
      Effect.gen(function* () {
        yield* renderStderr(`Error: Failed to ${verb} ${formatLabel} file: ${filePath}`)
        yield* renderStderr('')
        // Composed rather than passed as two arguments: `console.error` joined
        // them with a single space, so this emits the identical bytes — and the
        // multi-argument form is not a drop-in for the sink (see `printStderr`).
        yield* renderStderr(`Details: ${error instanceof Error ? error.message : String(error)}`)
      })
    )
    return stopCommand(1)
  }
}

/**
 * Load schema from file for watch mode reloads (throws a plain error, never a stop).
 *
 * Returns the whole config GRAPH — the config plus every file it was read
 * from — because a reload must both evaluate a `.ts` root fresh (a plain
 * `import()` hands back the module cached at boot) and re-derive the set of
 * files the watcher follows (a reload can add or drop an import or a `$ref`).
 *
 * A second caller now takes the same path for a different question.
 * `_config_write_file` ([internal ref] A8 surface 10) passes a `readFile` OVERLAY so a
 * candidate edit stands in for one file of the graph, and asks whether the
 * resulting app still decodes — before any of it reaches the disk. The overlay
 * is what makes editing a `$ref` PARTIAL safe: `config/tables/visits.yaml` is
 * then judged as part of the app it belongs to rather than as a standalone
 * document that happens to parse.
 */
export const loadSchemaGraphForReload = async (
  filePath: string,
  options: ConfigGraphLoadOptions = {}
): Promise<LoadedConfigGraph> =>
  loadSchemaGraphFromFile(filePath, options).then((loaded) => {
    // A watch reload warns as the boot does; a candidate edit read through an
    // overlay is a question about the file, not a reload, and warns nothing.
    if (options.readFile === undefined)
      printConfigReferenceWarnings(loaded.config, { withDeprecations: true })
    return loaded
  })

/**
 * Parse schema from environment variable value
 * Supports: inline JSON, inline YAML, remote URL
 *
 * @throws Error if parsing fails
 */
export const parseSchemaFromEnv = async (envValue: string): Promise<AppEncoded> => {
  const trimmedValue = envValue.trim()

  // Detect if value is inline JSON
  if (isInlineJson(trimmedValue)) {
    try {
      return parseJsonContent(trimmedValue)
    } catch (error) {
      throw new Error(
        `Invalid JSON in APP_SCHEMA: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error }
      )
    }
  }

  // Detect if value is a URL
  if (isUrl(trimmedValue)) {
    return fetchRemoteSchema(trimmedValue)
  }

  // Otherwise, treat as YAML
  try {
    return parseYamlContent(trimmedValue, Bun.YAML)
  } catch (error) {
    throw new Error(
      `Invalid YAML in APP_SCHEMA: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error }
    )
  }
}

/**
 * Show error message when no configuration is provided
 */
const showNoConfigError = (command: string): never => {
  Effect.runSync(
    Effect.gen(function* () {
      yield* renderStderr('Error: No configuration provided')
      yield* renderStderr('')
      // Name what was probed AND where. "No configuration provided" alone tells
      // the user a config is missing but not what to call one — the exact gap
      // that made the `sovrium init` → `sovrium start` flow unrecoverable.
      yield* renderStderr(formatConfigCandidatesLine(parseProjectDir(process.env)))
      yield* renderStderr('')
      yield* renderStderr('Usage:')
      yield* renderStderr(`  sovrium ${command} <config.yaml>`)
      yield* renderStderr('')
      yield* renderStderr('Or with environment variable:')
      yield* renderStderr(`  APP_SCHEMA='{"name":"My App"}' sovrium ${command}`)
      yield* renderStderr('')
      yield* renderStderr("Run 'sovrium init' to scaffold a new project.")
    })
  )
  return stopCommand(1)
}

/**
 * Refuse a `SOVRIUM_CONFIG_FILE` that resolves out of the project directory.
 *
 * Refused BEFORE any read, which is the whole point: the value names a file in
 * the project, so a traversing one is either a mistake or an attempt to make a
 * supervised engine read something the supervisor never handed it. Either way
 * the contents must not reach the output.
 */
const showConfigFileEscapedError = (value: string, projectDir: string): never => {
  Effect.runSync(
    Effect.gen(function* () {
      yield* renderStderr(`Error: SOVRIUM_CONFIG_FILE resolves outside the project directory`)
      yield* renderStderr('')
      yield* renderStderr(`  SOVRIUM_CONFIG_FILE: ${value}`)
      yield* renderStderr(`  Project directory:   ${projectDir}`)
      yield* renderStderr('')
      yield* renderStderr(
        'It names a config file within the project directory, so it must stay inside it.'
      )
      yield* renderStderr('To run a config elsewhere, point SOVRIUM_PROJECT_DIR at its folder.')
    })
  )
  return stopCommand(1)
}

/**
 * A resolved app schema, plus the config FILE it came from when there was one.
 *
 * The pair exists because `start` and `build` need more than the decoded schema:
 * they anchor the default `public/` directory, the lock-file config hash,
 * `SOVRIUM_CONTENT_DIR`, the default output dir and the `--watch` handle to
 * `dirname(configFile)`. Returning only the schema makes every one of those
 * anchors silently unset, which is what happened to auto-discovery before this
 * type existed — `sovrium start --watch` in a directory holding an `app.yaml`
 * watched nothing at all.
 */
export interface ResolvedAppSchema {
  readonly app: AppEncoded
  /**
   * The config file the schema was read from, when a caller may anchor to it.
   *
   * Set for the positional argument and for an auto-DISCOVERED file — the two
   * cases where the operator's own directory holds the config.
   *
   * Deliberately NOT set for `APP_SCHEMA_FILE`, and this is a preservation, not
   * an oversight: that variable never anchored anything, it exists so the E2E
   * harness can hand over a schema too large for `ARG_MAX`, and the harness
   * supplies `SOVRIUM_CONTENT_DIR` itself. Inferring an anchor from it would
   * change what every existing fixture serves. Never set for an inline or
   * remote `APP_SCHEMA` — there is no file to anchor to.
   */
  readonly configFile?: string
  /**
   * The config file's text as it stood just BEFORE the load read it, when
   * there is a `configFile`. `sovrium start --watch` compares it with the file
   * once its watcher is up: a save landing while a slow config evaluates
   * fires no event anyone hears, and only this comparison catches it.
   */
  readonly bootConfigText?: string
  /**
   * When the load began reading the config graph (`Date.now()`), when there is
   * a `configFile`. A linked file modified after it was saved while the boot
   * was reading, and `sovrium start --watch` reloads it.
   */
  readonly bootReadStartedAt?: number
  /**
   * The bytes of every file of the graph, read just BEFORE the load, by
   * absolute path, for a `start`. The boot records these in the config
   * history: what it read, not what a module evaluated during the boot, or a
   * save made meanwhile, left on disk.
   */
  readonly bootGraph?: BootCapture
}

/**
 * Judge where a config file really lands, read its text there, then load it: the text comes
 * first so a save made during the load shows as a difference rather than as what was loaded.
 */
const loadAnchoredSchema = async (
  configFile: string,
  command: string
): Promise<ResolvedAppSchema> => {
  const landing = await rootConfigLanding(configFile, process.env).catch((error: unknown) =>
    stopCommand(1, `Error: ${error instanceof Error ? error.message : String(error)}`)
  )
  const bootReadStartedAt = Date.now()
  const bootConfigText = await readLanding(landing, configFile).catch(() => undefined)
  const bootGraph = command === 'start' ? await captureGraphBytes(configFile) : undefined
  const app = await loadSchemaFromFile(configFile, command)
  return {
    app,
    configFile,
    bootConfigText,
    bootReadStartedAt,
    ...(bootGraph === undefined ? {} : { bootGraph }),
  }
}

/**
 * Resolve the app schema AND the file it came from.
 *
 * Resolution order is the contract (`[internal ref]`
 * § Configuration sources): positional → `APP_SCHEMA_FILE` → `APP_SCHEMA` →
 * auto-discovery → refusal. Auto-discovery is LAST so every invocation that
 * resolves today keeps resolving to exactly what it resolves to now; moving it
 * earlier would silently change what an existing `APP_SCHEMA` invocation boots,
 * which is why a CLI commands start spec exists purely as a control on this order.
 */
export const resolveAppSchema = async (
  command: string,
  filePath?: string
): Promise<ResolvedAppSchema> => {
  // If a file path is provided, load from file (takes precedence over env)
  if (filePath) {
    return loadAnchoredSchema(filePath, command)
  }

  // APP_SCHEMA_FILE env var: used by E2E fixtures when the inline APP_SCHEMA
  // JSON would exceed Linux ARG_MAX (~2 MiB) at child-process spawn — e.g.
  // mounting the ~5600-line `designSystemReferenceApp`. Same file-loading
  // semantics as the CLI `filePath` arg above; checked BEFORE APP_SCHEMA so
  // fixtures can prefer the file path even when both are set.
  const appSchemaFileEnv = Bun.env.APP_SCHEMA_FILE
  if (appSchemaFileEnv) {
    // No `configFile` — see {@link ResolvedAppSchema.configFile}.
    return { app: await loadSchemaFromFile(appSchemaFileEnv, command) }
  }

  // Try APP_SCHEMA environment variable
  const appSchemaEnv = Bun.env.APP_SCHEMA

  if (appSchemaEnv) {
    try {
      return { app: await parseSchemaFromEnv(appSchemaEnv) }
    } catch (error) {
      return stopCommand(1, `Error: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // Auto-discovery, LAST. Placed after both env vars on purpose: an explicit
  // source always wins, so this step only fires when nothing else named a
  // config and the command would otherwise error and exit.
  //
  // Reusing `loadSchemaFromFile` means a discovered-but-broken config produces
  // the identical `Failed to parse YAML file` / ParseError output as an
  // explicitly named one — no second error vocabulary.
  //
  // The filename is returned alongside the schema, not swallowed: a discovered
  // config has to anchor `public/`, the config hash, `SOVRIUM_CONTENT_DIR` and
  // `--watch` exactly as a named one does. That equivalence IS the acceptance
  // criterion, not an implementation nicety.
  //
  // The root probed is the PROJECT directory, which is the working directory
  // unless a supervisor named another one. Steps 1–3 above are untouched by
  // that variable on purpose: it moves where an IMPLICIT config is looked for,
  // never what an explicit one resolves to.
  const inProject = await resolveConfigInProjectDir()
  if (inProject) {
    return loadAnchoredSchema(inProject, command)
  }

  // No configuration provided
  return showNoConfigError(command)
}

/**
 * Step 4 of the resolution order: find the config inside the project directory.
 *
 * Returns the path to load, or `undefined` when the directory holds none —
 * refusing outright only for a `SOVRIUM_CONFIG_FILE` that escapes the project,
 * which is a stated instruction the engine cannot honour rather than an absence
 * it can report.
 */
const resolveConfigInProjectDir = async (): Promise<string | undefined> => {
  const projectDir = parseProjectDir(process.env)

  // A named config file REPLACES the candidate probe rather than joining it: a
  // supervisor that says `staging.yaml` means that file, and falling back to
  // `app.yaml` would boot something it never asked for.
  const namedConfigFile = parseConfigFileName(process.env)
  if (namedConfigFile) {
    const inProject = resolveInProjectDir(namedConfigFile, process.env)
    if (!inProject) return showConfigFileEscapedError(namedConfigFile, projectDir)
    printStderr(formatDiscoveredConfigNotice(namedConfigFile))
    return inProject
  }

  const discovered = await discoverDefaultConfigFile(projectDir)
  if (!discovered) return undefined

  printStderr(formatDiscoveredConfigNotice(discovered))
  // The BARE filename when the project directory is the working directory —
  // the shape every invocation resolves to today, and what the watch banner,
  // the config hash and the public-dir anchor have always seen. Joined only
  // when a supervisor moved the root, where a bare name would resolve against
  // the wrong directory.
  return projectDir === resolvePath('.') ? discovered : join(projectDir, discovered)
}

/**
 * Parse and validate app schema from file path or environment variable.
 *
 * The schema-only view of {@link resolveAppSchema}, for callers that never
 * anchor anything to the config's directory (`admin create`).
 */
export const parseAppSchema = async (command: string, filePath?: string): Promise<AppEncoded> =>
  (await resolveAppSchema(command, filePath)).app
