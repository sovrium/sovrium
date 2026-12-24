/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a folder trigger says in the engine's log when its folder is out of
 * reach or too full: the folder's name and the automations it starts, never
 * its place on the disk.
 */

import { computerFailureMessage } from '@/domain/models/app/automations/actions/computer/computer-failure-service'
import type { FolderLook } from '@/infrastructure/computer/computer-folder-look'

/** What each unreachable state says, after `starts` ("… starts nothing until"). */
const REACH_WARNINGS: Readonly<
  Record<
    Exclude<FolderLook['kind'], 'seen'>,
    {
      readonly code: Parameters<typeof computerFailureMessage>[0]
      readonly detail: (folder: string, starts: string) => string
    }
  >
> = {
  unbound: {
    code: 'folder_not_bound',
    detail: (folder, starts) =>
      `no folder is bound to the name "${folder}": ${starts} it is granted in the desktop app under Folders, or bound on a server with its environment variable.`,
  },
  unavailable: {
    code: 'folder_unavailable',
    detail: (folder, starts) =>
      `the folder "${folder}" is not there now: ${starts} it is back, then catches up on the files that arrived.`,
  },
  denied: {
    code: 'computer_permission_denied',
    detail: (folder, starts) =>
      `the computer refused this app access to the folder "${folder}": ${starts} access is allowed in the system settings (Privacy & Security, Files and Folders).`,
  },
}

/** The log line for a folder found in state `kind`, or `undefined` when it was seen. */
export const folderReachWarning = (
  kind: FolderLook['kind'],
  folder: string,
  automations: readonly string[]
): string | undefined => {
  if (kind === 'seen') return undefined
  const warning = REACH_WARNINGS[kind]
  const names = automations.map((name) => `"${name}"`).join(', ')
  const starts = `the folder trigger of ${names} starts nothing until`
  return `[computer] ${computerFailureMessage(warning.code, warning.detail(folder, starts))}`
}

/** The log line for a folder holding more files than one look reads. */
export const folderOverCapWarning = (folder: string): string =>
  `[computer] the folder "${folder}" holds more files than one look reads; only the first ones it lists start runs.`
