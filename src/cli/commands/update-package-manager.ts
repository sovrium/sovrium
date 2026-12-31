/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { refuseCommand } from '@/cli/runtime/run-command'
import { printLine, printProgress } from '@/infrastructure/logging/cli-output'

/**
 * Run the package-manager update command, inheriting stdio so its progress is
 * visible. Honors SOVRIUM_UPDATE_DRY_RUN (prints the command instead of running).
 * Propagates a non-zero exit code so `sovrium update` reflects the manager's result.
 */
export const runPackageManagerUpdate = async (command: readonly string[]): Promise<void> => {
  const display = command.join(' ')

  if (process.env.SOVRIUM_UPDATE_DRY_RUN === '1') {
    printLine(`Dry run: ${display}`)
    return
  }

  printProgress('Updating via your package manager')
  printLine(`  ${display}\n`)
  const proc = Bun.spawn([...command], { stdout: 'inherit', stderr: 'inherit', stdin: 'inherit' })
  const exitCode = await proc.exited
  if (exitCode !== 0) {
    // The package manager's own exit code is propagated verbatim (T33).
    return refuseCommand({
      headline: `${command[0]} exited with code ${exitCode}. Sovrium changed nothing.`,
      guidance: `Re-run '${display}' directly to see what your package manager reported.`,
      exitCode,
    })
  }
}
