/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium bundle [config] [--output <file>]`
 *
 * One gzipped tar a host deploys: the config read and validated exactly as
 * `sovrium validate` does, written RESOLVED as `project/app.json` (every `$ref`
 * inlined, a TypeScript config evaluated, `$env` references kept as
 * references), the static files as `public/` and the seed files as `seed/` —
 * each listed in `manifest.json` with its sha256. The `.env` file and the
 * config sources never travel, and an environment file, a data directory or a
 * version control folder under `public/` or `seed/` is left out and named.
 *
 * This file reads the config and the environment and prints the result; the
 * order of the work and every refusal after validation live in the
 * `createBundle` use-case.
 */

import { dirname, resolve } from 'node:path'
import { Effect } from 'effect'
import { createBundle } from '@/application/use-cases/server/bundle-programs'
import { notCarriedNotices } from '@/cli/runtime/left-out-notice'
import { refuseCommand } from '@/cli/runtime/run-command'
import { serverFilesOf } from '@/cli/runtime/server-files'
import { backupWorkspaceFor } from '@/infrastructure/filesystem/backup-workspace-live'
import { formatBytes, inflect, printLine, printStderr } from '@/infrastructure/logging/cli-output'
import { discoverConfigFile } from './app-prelude'
import { appDatabaseEnv } from './app-prelude-record-counts'
import { isPublicDirOptOut, readPublicDirEnv, resolveDefaultPublicDir } from './option-parsing'
import { getCurrentVersion } from './update'
import {
  loadConfigForValidationWithSources,
  printValidationWarnings,
  validateParsedConfig,
} from './validate'
import type { BundleSummary } from '@/application/use-cases/server/bundle-programs'

/** Everything `sovrium bundle` reads from the command line. */
export interface BundleCommandOptions {
  readonly configFile: string | undefined
  readonly outputPath: string | undefined
}

const fail = (headline: string, guidance: string, detail?: readonly string[]): never =>
  refuseCommand({ headline, guidance, ...(detail === undefined ? {} : { detail }) })

/**
 * The static files to carry, as `sovrium start` would serve them:
 * `SOVRIUM_PUBLIC_DIR` when set, `none` for no static files at all, otherwise
 * `public/` beside the config.
 */
const resolvePublicDirectory = (configPath: string): string | undefined => {
  const fromEnv = readPublicDirEnv()
  if (isPublicDirOptOut(fromEnv)) return undefined
  return fromEnv === undefined || fromEnv === ''
    ? resolveDefaultPublicDir(configPath)
    : resolve(fromEnv)
}

/** What a caller of {@link buildValidatedBundle} asks for. */
export interface BuildBundleRequest {
  readonly configFile: string | undefined
  /** Absolute or relative archive path; `undefined` names a dated file here. */
  readonly outputPath: string | undefined
  /** The verb that is building, for the refusal's "run it again" line. */
  readonly command: string
  /** What did not happen when the build is refused, e.g. `nothing was written`. */
  readonly outcome: string
}

/**
 * Validate the config exactly as `sovrium validate` does and write the
 * archive. Every refusal prints and exits 1; returns only on success. Shared
 * with `sovrium deploy`, which bundles into a temporary file before uploading.
 */
export const buildValidatedBundle = async (request: BuildBundleRequest): Promise<BundleSummary> => {
  const configPath = resolve(request.configFile ?? (await discoverConfigFile()))
  const { parsed, refSources } = await loadConfigForValidationWithSources(configPath)
  const outcome = await validateParsedConfig(parsed, refSources, configPath)
  if (!outcome.valid) {
    // The report `sovrium validate` prints for the same config, word for word.
    printStderr(`Error: Validation failed.\n\n${outcome.report.join('\n')}`)
    return fail(
      `The config does not validate — ${request.outcome}.`,
      `Fix the problems above, then run 'sovrium ${request.command}' again.`
    )
  }
  // The same warnings `sovrium validate` prints: they change nothing the
  // archive holds, but a page that will be served without its body is told.
  printValidationWarnings(outcome)

  // Shared with `sovrium deploy`, which awaits the archive inside its own upload
  // step; the run stays here so both verbs read one Promise contract.
  const result = await Effect.runPromise(
    createBundle({
      configPath,
      document: parsed as Readonly<Record<string, unknown>>,
      outputPath: request.outputPath === undefined ? undefined : resolve(request.outputPath),
      workingDirectory: process.cwd(),
      publicDirectory: resolvePublicDirectory(configPath),
      engineVersion: await getCurrentVersion(),
      env: await appDatabaseEnv(dirname(configPath), process.env),
      serverFiles: await serverFilesOf(dirname(configPath)),
      now: new Date(),
    }).pipe(Effect.provide(backupWorkspaceFor(dirname(configPath))), Effect.result)
  )

  if (result._tag === 'Failure') {
    const { failure } = result
    return failure._tag === 'BundleRefusal'
      ? fail(`${failure.reason} — ${request.outcome}.`, failure.guidance)
      : fail(
          `Sovrium could not ${failure.action} — ${request.outcome}.`,
          'Check that the path exists and is readable, then run the command again.',
          [failure.cause instanceof Error ? failure.cause.message : String(failure.cause)]
        )
  }
  return result.success
}

/** Handle `sovrium bundle`. Exits 1 on any refusal; returns on success. */
export const handleBundleCommand = async (options: BundleCommandOptions): Promise<void> => {
  const { archivePath, archiveBytes, manifest, leftOut } = await buildValidatedBundle({
    configFile: options.configFile,
    outputPath: options.outputPath,
    command: 'bundle',
    outcome: 'nothing was written',
  })
  printLine(
    `Bundle written to ${archivePath} (${inflect(manifest.entries.length, 'file')}, ${formatBytes(archiveBytes)}).`
  )
  notCarriedNotices(leftOut).forEach(printLine)
}
