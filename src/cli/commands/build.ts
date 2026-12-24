/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Effect } from 'effect'
import { warnDeprecatedKeys } from '@/cli/runtime/config-deprecation-warnings'
import { offerFailureReport } from '@/cli/runtime/failure-report'
import {
  lazyImportIndex,
  lazyImportCli,
  lazyImportLogger,
  lazyImportStartupSummary,
} from '@/cli/runtime/lazy-modules'
import { stopCommand } from '@/cli/runtime/run-command'
import {
  ConfigRejectedError,
  formatConfigRejection,
  isConfigRejectedError,
} from '@/domain/errors/config-rejected'
import { isEngineFailureError } from '@/domain/errors/engine-failure-error'
import { composePublishedOrigin } from '@/domain/kernel/url/published-origin'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { formatPathForDisplay } from '@/infrastructure/logging/format-path'
import { formatRuntimeError } from '@/infrastructure/logging/format-runtime-error'
import {
  isPublicDirOptOut,
  parseBooleanEnv,
  readPublicDirEnv,
  resolveDefaultPublicDir,
} from './option-parsing'
import { collectConfigAttribution } from './validate'
import type { GenerateStaticOptions } from '@/application/use-cases/server/generate-static'
import type { StartupPhase } from '@/infrastructure/logging/startup-summary'

/**
 * Make `SOVRIUM_BASE_URL` the origin the build's own render app advertises.
 *
 * The build renders through an in-process app whose requests arrive at
 * `http://localhost`, and every surface that prints an absolute address reads
 * `BASE_URL` first, then that request: the crawled `/sitemap.xml` and
 * `/robots.txt`, the canonical and `hreflang` alternates, a sharing image. So
 * the published origin is handed to them as `BASE_URL`, and it wins over one
 * the shell happens to carry: a build describes the site where it is
 * published, not the server it was started beside.
 *
 * Under `SOVRIUM_BASE_PATH` the published origin is the base URL followed by
 * that path, so a host-only base URL still yields addresses under the sub-path
 * (`composePublishedOrigin` never doubles a path the URL already carries).
 */
const adoptPublishedOrigin = (): void => {
  const published = Bun.env.SOVRIUM_BASE_URL
  if (published) {
    process.env['BASE_URL'] = composePublishedOrigin(published, Bun.env.SOVRIUM_BASE_PATH)
  }
}

/**
 * Parse build options from environment variables
 */
const parseBuildOptions = (): GenerateStaticOptions => {
  adoptPublishedOrigin()
  // Parse environment variables
  const envVars = {
    outputDir: Bun.env.SOVRIUM_OUTPUT_DIR,
    baseUrl: Bun.env.SOVRIUM_BASE_URL,
    basePath: Bun.env.SOVRIUM_BASE_PATH,
    deployment: Bun.env.SOVRIUM_DEPLOYMENT as 'github-pages' | 'generic' | undefined,
    languages: Bun.env.SOVRIUM_LANGUAGES?.split(',').map((lang) => lang.trim()),
    defaultLanguage: Bun.env.SOVRIUM_DEFAULT_LANGUAGE,
    generateSitemap: parseBooleanEnv(Bun.env.SOVRIUM_GENERATE_SITEMAP),
    generateRobotsTxt: parseBooleanEnv(Bun.env.SOVRIUM_GENERATE_ROBOTS),
    bundleOptimization: Bun.env.SOVRIUM_BUNDLE_OPTIMIZATION as 'split' | 'none' | undefined,
    publicDir: readPublicDirEnv(),
  }

  // Build options object with only defined values
  const options = [
    { key: 'outputDir', value: envVars.outputDir },
    { key: 'baseUrl', value: envVars.baseUrl },
    { key: 'basePath', value: envVars.basePath },
    { key: 'deployment', value: envVars.deployment },
    { key: 'languages', value: envVars.languages },
    { key: 'defaultLanguage', value: envVars.defaultLanguage },
    { key: 'generateSitemap', value: envVars.generateSitemap },
    { key: 'generateRobotsTxt', value: envVars.generateRobotsTxt },
    { key: 'bundleOptimization', value: envVars.bundleOptimization },
    { key: 'publicDir', value: envVars.publicDir },
  ].reduce(
    (acc, { key, value }) =>
      value !== undefined && value !== false ? { ...acc, [key]: value } : acc,
    {} as GenerateStaticOptions
  )

  return options
}

/**
 * Assemble the `✓` success phases shown in the build banner.
 *
 * Mirrors `buildStartupPhases` for `sovrium start` (see
 * `startup-degradation-phases.ts`): a pure function of the resolved build
 * inputs, kept separate from the I/O so it stays trivially testable and so the
 * two banners can evolve in lockstep.
 */
const buildBuildPhases = (summary: {
  readonly mode: 'development' | 'production'
  readonly languages: readonly string[]
  readonly publicDirLabel?: string
  readonly fileCount: number
  readonly durationLabel: string
}): readonly StartupPhase[] => {
  const fileWord = summary.fileCount === 1 ? 'file' : 'files'
  return [
    { label: `Mode: ${summary.mode}`, type: 'success' as const },
    // Single-language sites have no `app.languages` block (empty array) — omit
    // the line entirely rather than printing a hollow "Languages:" default.
    ...(summary.languages.length > 0
      ? [{ label: `Languages: ${summary.languages.join(', ')}`, type: 'success' as const }]
      : []),
    ...(summary.publicDirLabel
      ? [
          {
            label: `Public directory: ${summary.publicDirLabel}`,
            type: 'success' as const,
          },
        ]
      : []),
    { label: 'CSS compiled', type: 'success' as const },
    {
      label: `Generated ${summary.fileCount} ${fileWord} in ${summary.durationLabel}`,
      type: 'success' as const,
    },
  ]
}

/**
 * Resolve the static-assets source directory for `sovrium build` using the
 * same fallback chain as `sovrium start`: opt-out (env `none` or
 * `--no-publicDir`) wins; otherwise `SOVRIUM_PUBLIC_DIR`; otherwise the
 * anchored `./public` next to the config file. Extracted so the dispatcher
 * stays under the complexity / statement caps.
 */
const resolveBuildPublicDir = (
  filePath: string | undefined,
  publicDirFlag: string | false | undefined,
  envPublicDir: string | undefined
): string | undefined => {
  const explicitOptOut = publicDirFlag === false || isPublicDirOptOut(envPublicDir)
  if (explicitOptOut) return undefined
  return envPublicDir ?? resolveDefaultPublicDir(filePath)
}

/**
 * The `public/` folders of the folders the config lists under
 * `sharedFolders`, copied before the app's own; none when static files are
 * switched off (`--no-publicDir`, `SOVRIUM_PUBLIC_DIR=none`), as `sovrium
 * start` serves none of them then.
 *
 * @throws ConfigRejectedError when two listed folders serve one path, naming both files
 */
const resolveSharedPublicDirs = async (
  configFile: string | undefined,
  sharedFolders: ReadonlyArray<string> | undefined,
  publicDirFlag: string | false | undefined,
  envPublicDir: string | undefined
): Promise<readonly string[]> => {
  if (configFile === undefined || publicDirFlag === false || isPublicDirOptOut(envPublicDir)) {
    return []
  }
  const { sharedPublicLayers } = await import('@/infrastructure/config/shared-folders')
  const layers = await sharedPublicLayers(configFile, sharedFolders).catch((error: unknown) => {
    throw new ConfigRejectedError(error instanceof Error ? error.message : String(error))
  })
  return layers.map((layer) => layer.directory)
}

/**
 * Format the `Public directory: <path>` line for the build banner, but ONLY
 * when the resolved dir is a real directory on disk — mirrors
 * `collectPublicDirPhases` in server mode so both banners stay silent on the
 * silent-skip path.
 */
const buildPublicDirLabel = async (
  resolvedPublicDir: string | undefined
): Promise<string | undefined> => {
  if (!resolvedPublicDir) return undefined
  return stat(resolvedPublicDir)
    .then((s) => (s.isDirectory() ? formatPathForDisplay(resolvedPublicDir) : undefined))
    .catch(() => undefined)
}

/**
 * Print why a build did not happen, and exit 1.
 *
 * Same split as `sovrium start`: a refused config prints as prose, because it
 * is the author's mistake to read rather than a Sovrium fault to trace. Routing
 * it through `logError` would also forward the author's typo to error tracking
 * as if the engine had crashed.
 */
const exitOnBuildFailure = (
  error: unknown,
  logError: (message: string, error: unknown) => void
): never => {
  if (isConfigRejectedError(error)) {
    printStderr(formatConfigRejection(error, 'built'))
  } else {
    logError('Failed to build static site', error)
    const failure = isEngineFailureError(error) ? error.failure : error
    printStderr(
      `\n${offerFailureReport({ command: 'build', error: failure, text: formatRuntimeError(failure) })}`
    )
  }
  return stopCommand(1)
}

/**
 * The build's options: the output folder, the app's public folder and the
 * listed shared folders' `public/`.
 *
 * `publicDir === false` is the `--no-publicDir` opt-out from dispatch. For
 * build, that flag does NOT drive the legacy outputDir override (it would be
 * a footgun); fall back to env / default like an unset flag.
 */
const resolveBuildOptions = async (
  envOptions: GenerateStaticOptions,
  config: {
    readonly configFile: string | undefined
    readonly sharedFolders: ReadonlyArray<string> | undefined
  },
  publicDir: string | false | undefined
) => {
  const { configFile } = config
  const defaultOutputDir = configFile ? join(dirname(configFile), 'dist') : './dist'
  const outputOverride = publicDir === false ? undefined : publicDir
  const resolvedPublicDir = resolveBuildPublicDir(configFile, publicDir, envOptions.publicDir)
  const sharedPublicDirs = await resolveSharedPublicDirs(
    configFile,
    config.sharedFolders,
    publicDir,
    envOptions.publicDir
  )
  const options: GenerateStaticOptions = {
    ...envOptions,
    outputDir: outputOverride || envOptions.outputDir || defaultOutputDir,
    ...(resolvedPublicDir && { publicDir: resolvedPublicDir }),
    ...(sharedPublicDirs.length > 0 && { sharedPublicDirs }),
  }
  return { options, resolvedPublicDir }
}

/**
 * Handle the 'build' command.
 *
 * NOTE: the second arg is named `publicDir` because dispatch threads
 * `parsed.publicDir` here, but the build pipeline treats it as an
 * `outputDir` override (the build command has no output-dir flag of its
 * own). The opt-out tri-state `string | false` shows up here too because the
 * dispatcher returns `false` for `--no-publicDir`; for build, `false` simply
 * means "no flag override" — `outputDir` falls back to the env / default.
 */
export const handleBuildCommand = async (
  filePath?: string,
  publicDir?: string | false
): Promise<void> => {
  // First, before the engine loads: it reads the origin this sets.
  const envOptions = parseBuildOptions()
  const { build } = await lazyImportIndex()
  const { resolveAppSchema } = await lazyImportCli()
  const { logError } = await lazyImportLogger()
  const { renderBuildSummary, formatDuration } = await lazyImportStartupSummary()
  const { getSovriumVersion } = await import('@/infrastructure/process/version')

  // `configFile`, not the `filePath` parameter — they differ only under
  // auto-discovery, where the operator named no file but one sits in the
  // working directory. `start` anchors the same way and for the same reason:
  // a discovered config must resolve `public/` and `dist/` exactly as a named
  // one does, or `sovrium build` beside an `app.yaml` silently ships no assets.
  // Deprecated keys still decode, so only a walk of the raw config sees them.
  const { app, configFile } = warnDeprecatedKeys(await resolveAppSchema('build', filePath))
  const { options, resolvedPublicDir } = await resolveBuildOptions(
    envOptions,
    { configFile, sharedFolders: app.sharedFolders },
    publicDir
  ).catch((error: unknown) => exitOnBuildFailure(error, logError))

  // Build the static site, timing it for the "Generated N files in Xs" phase.
  const startedAt = Date.now()
  // The `$ref` source map, so a refusal names the partial each problem lives in
  // exactly as `sovrium validate` does — the report is meant to be the same one.
  const result = await build(app, options, await collectConfigAttribution(configFile)).catch(
    (error: unknown) => exitOnBuildFailure(error, logError)
  )
  const durationMs = Date.now() - startedAt

  // Render the completion banner with the same format as `sovrium start`.
  const version = await getSovriumVersion()
  const mode = process.env['NODE_ENV'] === 'production' ? 'production' : 'development'
  const languages = app.languages?.supported.map((lang) => lang.code) ?? []
  const publicDirLabel = await buildPublicDirLabel(resolvedPublicDir)
  const phases = buildBuildPhases({
    mode,
    languages,
    ...(publicDirLabel !== undefined && { publicDirLabel }),
    fileCount: result.files.length,
    durationLabel: formatDuration(durationMs),
  })

  // Printing, synchronous like `printLine`: the summary is the last thing the build does.
  Effect.runSync(
    renderBuildSummary({
      app: { name: app.name, version: app.version, description: app.description },
      version,
      phases,
      outputDir: result.outputDir,
    })
  )
}
