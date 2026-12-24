/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The release status in words: the lines `sovrium update --check` prints on
 * stdout and the startup notice prints on stderr, and the `--check` run itself.
 *
 * Every update or security answer closes with the upgrade command for THIS
 * install, printed and never run. When no release fixes an advisory yet, the
 * advisory pages close the answer instead, since upgrading would not help.
 */

import { upgradeInstructionFor, type InstallMethod } from '@/cli/commands/update-install-method'
import { readFailureReason } from '@/cli/commands/update-read-failure'
import { stopCommand } from '@/cli/runtime/run-command'
import {
  releaseStatusExitCode,
  upgradeHelps,
  type ReleaseAdvisory,
  type ReleaseStatus,
  type UnknownCause,
} from '@/domain/kernel/identity/release-status'
import { readReleaseStatus } from '@/infrastructure/egress/release-status-reads'
import { printLine } from '@/infrastructure/logging/cli-output'

const unknownReason = (cause: UnknownCause, current: string): string => {
  if (cause.kind === 'network-disabled') return 'network access is disabled'
  if (cause.kind === 'latest-unread') {
    return `the newest release could not be read: ${readFailureReason(cause.failure)}`
  }
  return `v${current} is the latest release, but its security advisories could not be checked: ${readFailureReason(cause.failure)}`
}

const advisoryLine = (advisory: ReleaseAdvisory): string =>
  `  ${advisory.id} (${advisory.severity}): ${advisory.summary} — ${
    advisory.fixedIn === undefined ? 'no fixed release yet' : `fixed in v${advisory.fixedIn}`
  }`

const securityLines = (
  status: Extract<ReleaseStatus, { readonly level: 'security-update' }>,
  method: InstallMethod
): readonly string[] => {
  const count = status.advisories.length
  const unfixed = status.advisories.filter((advisory) => advisory.fixedIn === undefined)
  const pages = (unfixed.length > 0 ? unfixed : status.advisories).map(
    (advisory) => `Advisory: ${advisory.url}`
  )
  return [
    `Security update: Sovrium v${status.current} is affected by ${count} published ${
      count === 1 ? 'advisory' : 'advisories'
    }.`,
    ...status.advisories.map(advisoryLine),
    ...(upgradeHelps(status) ? [`To upgrade: ${upgradeInstructionFor(method)}`] : pages),
  ]
}

/** The lines that say `status` to a reader of this kind of install. */
export const releaseStatusLines = (
  status: ReleaseStatus,
  method: InstallMethod
): readonly string[] => {
  if (status.level === 'up-to-date') {
    return [`Up to date: Sovrium v${status.current} is the latest release.`]
  }
  if (status.level === 'update-available') {
    return [
      `Update available: Sovrium v${status.latest} (you run v${status.current}).`,
      ...(status.advisoriesUnread === undefined
        ? []
        : [
            `Security advisories could not be checked: ${readFailureReason(status.advisoriesUnread)}.`,
          ]),
      `To upgrade: ${upgradeInstructionFor(method)}`,
    ]
  }
  if (status.level === 'security-update') return securityLines(status, method)
  return [`Release status unknown: ${unknownReason(status.cause, status.current)}.`]
}

/**
 * `sovrium update --check`: read the release status, print it on stdout, and
 * exit with its code (0 up to date, 1 update available, 2 security update,
 * 3 unknown). Changes nothing under any install method: no download, no
 * package manager, no file written. Only `SOVRIUM_DISABLE_NETWORK=1` keeps it
 * from asking, and the status is then unknown.
 */
export const runReleaseStatusCheck = async (
  current: string,
  method: InstallMethod,
  env: Readonly<Record<string, string | undefined>> = process.env
): Promise<void> => {
  const status = await readReleaseStatus(current, env)
  printLine(releaseStatusLines(status, method).join('\n'))
  const code = releaseStatusExitCode(status)
  if (code !== 0) stopCommand(code)
}
