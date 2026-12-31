/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The config history entry a boot writes, for `sovrium start`, `restart` and
 * `dev`, with or without `--watch`.
 *
 * The boot is an applied config, so it is kept: a restore after the very first edit
 * has to land HERE, since without this entry the history after one change
 * holds only the state the user is trying to leave. It records the bytes the
 * boot READ, captured just before the config was loaded, never the disk as it
 * stands afterwards: a module evaluated during the boot, or a save made while
 * the server was starting, no longer decides what the boot's version holds.
 * Under `--watch`, the reload that applies a save made meanwhile records its
 * own version. Restarting an unchanged config adds nothing.
 */

import { resolve } from 'node:path'
import { lazyImportSchema } from '@/cli/runtime/lazy-modules'
import { printJournalWarning } from '@/infrastructure/logging/cli-output'
import { HISTORY_SIZE_WARNING } from './config-history-versions'
import { snapshotConfigGraphIfChanged } from './config-snapshot-history'
import type { BootCapture } from '@/cli/runtime/boot-graph-capture'

/**
 * The files of the graph, walked after the boot, when nothing was captured
 * before it. A walk that fails records the root alone, quietly: the server is
 * up, and the history is best-effort.
 */
const walkedGraphFiles = async (configFile: string): Promise<ReadonlyArray<string>> => {
  const { collectConfigGraphFiles } = await lazyImportSchema()
  return collectConfigGraphFiles(configFile).catch(() => [resolve(configFile)])
}

/**
 * Record the config the server booted, from the bytes it read when they were
 * captured, then release them. A graph over 5 MiB was not captured, and is not
 * recorded: it costs the one warning.
 *
 * @param capture - The graph's bytes read before the load, by absolute path
 * @public
 */
export const recordBoot = async (
  configFile: string,
  capture: BootCapture | undefined
): Promise<void> => {
  if (capture?.tooLarge === true) {
    printJournalWarning('history', HISTORY_SIZE_WARNING)
    return
  }
  const bytes = capture?.bytes
  const files =
    bytes !== undefined && bytes.size > 0 ? [...bytes.keys()] : await walkedGraphFiles(configFile)
  try {
    await snapshotConfigGraphIfChanged(configFile, files, { source: 'boot' }, { captured: bytes })
  } finally {
    // The server runs for as long as it runs; the config's bytes need not.
    if (capture !== undefined) capture.bytes = undefined
  }
}
