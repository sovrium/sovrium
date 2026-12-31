#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Sovrium CLI - Self-update and version checking module
 *
 * Handles:
 * - Fetching latest version from GitHub Releases API
 * - Source-aware update: self-replace for raw binary installs, delegate to the
 *   package manager (Homebrew/Scoop) so its version ledger stays in sync,
 *   instruct for Docker
 * - `--check`: the release status, printed, nothing changed (`update-status.ts`),
 *   as JSON with `--json`, against a given version with `--latest`
 *
 * The check a running server makes, and its notice, are `infrastructure/process/release-check.ts`.
 *
 * Test/advanced seams (env vars):
 * - `SOVRIUM_INSTALL_METHOD`   force the detected install method
 * - `SOVRIUM_DISABLE_NETWORK`  skip all network calls (offline)
 * - `SOVRIUM_UPDATE_API_HOST`  override the GitHub API host (default api.github.com),
 *                              for the release read and the advisory read alike
 * - `SOVRIUM_UPDATE_CHECK`     off, on or auto: the check a server makes, not this command
 * - `SOVRIUM_UPDATE_DOWNLOAD_HOST`  override the release-asset host (default github.com)
 * - `SOVRIUM_UPDATE_INSTALL_PATH`   replace this file instead of the running executable
 * - `SOVRIUM_UPDATE_DRY_RUN`   print the package-manager command instead of running it
 * - `GH_TOKEN` / `GITHUB_TOKEN`  a token for the releases API (see `release-status-reads`)
 */

import { refusalWithoutCheck } from '@/cli/commands/update-check-flags'
import { runPackageManagerUpdate } from '@/cli/commands/update-package-manager'
import { lookupFailure } from '@/cli/commands/update-read-failure'
import {
  binaryToReplace,
  downloadAndReplace,
  nodeSwapFileSystem,
} from '@/cli/commands/update-replace'
import { runReleaseStatusCheck } from '@/cli/commands/update-status'
import { refusalOfUnread } from '@/cli/commands/update-unread'
import { removeLeftoverOldBinary } from '@/cli/commands/update-windows-swap'
import { defineFlags, firstUnreadArgument, flag } from '@/cli/runtime/flag-schema'
import { refuseCommand, withFlagsAsync } from '@/cli/runtime/run-command'
import { UPDATE_HELP_TEXT } from '@/cli/runtime/update-help'
import {
  DOCKER_PULL_COMMAND,
  packageManagerUpdateCommand,
} from '@/domain/kernel/identity/install-method'
import { compareVersions } from '@/domain/kernel/markdown/release-notes-selection'
import { isNetworkDisabled } from '@/domain/models/process-env/update-check'
import { fetchLatestVersion } from '@/infrastructure/egress/release-status-reads'
import { printLine, printProgress } from '@/infrastructure/logging/cli-output'
import { detectInstallMethod } from '@/infrastructure/process/install-method'
import type { UnreadArgument, ValueFlagReading } from '@/cli/runtime/flag-schema'

/**
 * Bundle of optional invocation-side options for the update command.
 *
 * Threaded as a single object so the handler stays open to future flags
 * (e.g. `--check-only`) without churning the call site.
 */
export interface UpdateCommandOptions {
  /** `--help`/`-h` was present in argv, in any spelling. */
  readonly helpRequested?: boolean
  /** The first thing on the command line this command does not read. */
  readonly unread?: UnreadArgument
  /** `--insecure-skip-checksum`: install without verifying the published sha256. */
  readonly insecureSkipChecksum?: boolean
  /** `--check`: print the release status and change nothing. */
  readonly check?: boolean
  /** `--json`: print that status as one JSON document. */
  readonly json: boolean
  /** `--latest <version>`: compare with this version, looking none up. */
  readonly latest: ValueFlagReading
}

const showUpdateHelp = (): void => {
  printLine(UPDATE_HELP_TEXT)
}

/**
 * Handle the 'update' command — update Sovrium regardless of how it was installed.
 *
 * - homebrew/scoop → run the package manager (keeps its version ledger correct)
 * - docker         → print the `docker pull` instruction (a container can't self-update)
 * - desktop        → decline and name the Sovrium app, which owns the update
 * - binary         → self-replace from GitHub Releases; on Windows the running
 *                    `.exe` is renamed to `.exe.old` and the new one written in its place
 */
const runUpdateCommand = async (options: Readonly<UpdateCommandOptions>): Promise<void> => {
  // `sovrium update --help` shows the update-specific help. The global
  // `--help` early-exit in dispatch.ts only fires when no positional precedes
  // the flag, so subcommand-level help survives parsing — it's surfaced here
  // via the `helpRequested` flag forwarded by index.ts.
  if (options.helpRequested) {
    showUpdateHelp()
    return
  }

  // Both refusals come before the install method is looked at, and before any
  // request: an update left to run would install.
  if (options.unread !== undefined) {
    return refuseCommand(refusalOfUnread(options.unread, options.check === true))
  }

  // Neither flag means anything without `--check`.
  const refusal = options.check ? undefined : refusalWithoutCheck(options)
  if (refusal !== undefined) return refuseCommand(refusal)

  const installMethod = detectInstallMethod()

  // `--check` answers under every install method, the desktop sidecar
  // included (only its upgrade line differs), and changes nothing anywhere.
  if (options.check) {
    await runReleaseStatusCheck(getCurrentVersion, installMethod, options)
    return
  }

  // Checked before anything else runs: the desktop branch must reach neither a
  // package manager nor the network, because the app it belongs to is already
  // doing both. Two updaters racing leave a shell and a sidecar on different
  // versions, expecting different command surfaces of each other.
  //
  // Exit 0, the same shape of answer the `docker` branch gives: this install is
  // managed elsewhere, here is where. A non-zero exit would make a wrapper
  // script treat a correct refusal as a failure, and would tell a user their
  // app is broken when it is not.
  if (installMethod === 'desktop') {
    printLine(
      'Sovrium is running inside the Sovrium app, which keeps it up to date for you.\n\n' +
        'Nothing was changed. To update, open the Sovrium app and use its own\n' +
        'update check — it replaces the app and this engine together, so the two\n' +
        'never end up on different versions.'
    )
    return
  }

  const currentVersion = await getCurrentVersion()

  const pmCommand = packageManagerUpdateCommand(installMethod)
  if (pmCommand) {
    await runPackageManagerUpdate(pmCommand)
    return
  }

  if (installMethod === 'docker') {
    printLine(
      'Sovrium is running in Docker — a container cannot replace its own image.\n\n' +
        'Pull the new image, then recreate the container:\n' +
        `  ${DOCKER_PULL_COMMAND}`
    )
    return
  }

  // installMethod === 'binary'. A previous Windows update parked the old binary
  // as `<exe>.old`; it can be deleted once nothing runs from it (best effort).
  if (process.platform === 'win32') {
    await removeLeftoverOldBinary(binaryToReplace(), nodeSwapFileSystem)
  }

  if (isNetworkDisabled(process.env)) {
    printLine(
      `Sovrium v${currentVersion} — network access is disabled, so nothing was checked.\n\n` +
        'Unset SOVRIUM_DISABLE_NETWORK to re-enable the update check.'
    )
    return
  }

  printProgress('Checking for updates', 'times out after 3s')

  const lookup = await fetchLatestVersion()
  if (lookup.kind !== 'ok') {
    return refuseCommand(lookupFailure(lookup))
  }
  const latestVersion = lookup.version
  if (lookup.via === 'download') {
    printLine(`GitHub API rate limit reached — found v${latestVersion} via the latest release.`)
  }

  if (compareVersions(latestVersion, currentVersion) <= 0) {
    printLine(`Already on v${currentVersion} — that is the latest release.`)
    return
  }

  await downloadAndReplace(latestVersion, currentVersion, options.insecureSkipChecksum === true)
}

/**
 * Get the current version (compile-time define or package.json fallback).
 */
// eslint-disable-next-line @typescript-eslint/naming-convention -- build-time define constant
declare const __SOVRIUM_VERSION__: string | undefined
export const getCurrentVersion = async (): Promise<string> =>
  typeof __SOVRIUM_VERSION__ !== 'undefined'
    ? __SOVRIUM_VERSION__
    : (
        (await Bun.file(new URL('../../../package.json', import.meta.url)).json()) as {
          version: string
        }
      ).version

/**
 * Every flag `sovrium update` reads. It reads no shared flag but `--help`:
 * anything else on its command line is refused (`update-unread.ts`).
 */
export const updateFlags = defineFlags({
  // A consent: taken bare, refused with a value.
  insecureSkipChecksum: flag.switch('--insecure-skip-checksum'),
  // These count in any spelling, a value ignored: `--check=true` is `--check`.
  help: flag.occurrence('--help'),
  helpShort: flag.occurrence('-h'),
  check: flag.occurrence('--check'),
  json: flag.occurrence('--json'),
  latest: flag.named('--latest'),
})

/** Handle `sovrium update`. */
export const handleUpdateCommand = withFlagsAsync(updateFlags, (args) =>
  runUpdateCommand({
    helpRequested: args.flags.help.given || args.flags.helpShort.given,
    unread: firstUnreadArgument(updateFlags, args.argv),
    insecureSkipChecksum: args.flags.insecureSkipChecksum,
    check: args.flags.check.given,
    json: args.flags.json.given,
    latest: args.flags.latest,
  })
)
