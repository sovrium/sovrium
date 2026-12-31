/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { upgradeInstructionFor, type InstallMethod } from './install-method'
import { NETWORK_DISABLED_REASON, readFailureReason } from './release-read-failure'
import {
  upgradeHelps,
  type ReleaseAdvisory,
  type ReleaseStatus,
  type UnknownCause,
} from './release-status'

/**
 * The release status in words: the lines `sovrium update --check` prints on
 * stdout and a server's notice prints on stderr.
 *
 * Every update or security answer closes with the upgrade command for THIS
 * install, printed and never run. When no release fixes an advisory yet, the
 * advisory pages close the answer instead, since upgrading would not help.
 */

const unknownReason = (cause: UnknownCause, current: string): string => {
  if (cause.kind === 'network-disabled') return NETWORK_DISABLED_REASON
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
 * A server's notice: the lines of an update or a security answer, set apart
 * from the log around them, or undefined for the two levels a log says nothing
 * about (`sovrium update --check` is where a failed check is explained).
 */
export const releaseNoticeText = (
  status: ReleaseStatus,
  method: InstallMethod
): string | undefined =>
  status.level === 'update-available' || status.level === 'security-update'
    ? `\n${releaseStatusLines(status, method).join('\n')}\n\n`
    : undefined
