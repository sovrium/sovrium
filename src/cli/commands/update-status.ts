/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { writeStdout } from '@/cli/commands/document-output'
import { versionToCompare } from '@/cli/commands/update-check-flags'
import { renderReleaseStatusJson } from '@/cli/commands/update-status-render'
import { refuseCommand, stopCommand } from '@/cli/runtime/run-command'
import { releaseStatusExitCode } from '@/domain/kernel/identity/release-status'
import { releaseStatusLines } from '@/domain/kernel/identity/release-status-lines'
import { readReleaseStatusAnswer } from '@/infrastructure/egress/release-status-reads'
import type { ValueFlagReading } from '@/cli/runtime/flag-schema'
import type { InstallMethod } from '@/domain/kernel/identity/install-method'

/** The exit code of a check that could not tell, a refused `--latest` included. */
const UNKNOWN_EXIT_CODE = 3

/**
 * `sovrium update --check`: read the release status, print it on stdout, and
 * exit with its code (0 up to date, 1 update available, 2 security update,
 * 3 unknown). Changes nothing under any install method: no download, no
 * package manager, no file written. Only `SOVRIUM_DISABLE_NETWORK=1` keeps it
 * from asking, and the status is then unknown.
 *
 * `--json` prints the status as one document and nothing else on stdout.
 * `--latest` names the version to compare with, and the newest release is then
 * not looked up; a value that is no version is refused before any request,
 * since looking one up instead would answer a question nobody asked.
 */
export const runReleaseStatusCheck = async (
  currentVersion: () => Promise<string>,
  method: InstallMethod,
  flags: { readonly json: boolean; readonly latest: ValueFlagReading },
  env: Readonly<Record<string, string | undefined>> = process.env
): Promise<void> => {
  const compared = versionToCompare(flags.latest)
  if ('refusal' in compared) {
    return refuseCommand({ ...compared.refusal, exitCode: UNKNOWN_EXIT_CODE })
  }
  const answer = await readReleaseStatusAnswer(await currentVersion(), env, compared.version)
  await writeStdout(
    flags.json
      ? renderReleaseStatusJson(answer)
      : `${releaseStatusLines(answer.status, method).join('\n')}\n`
  )
  const code = releaseStatusExitCode(answer.status)
  if (code !== 0) stopCommand(code)
}
