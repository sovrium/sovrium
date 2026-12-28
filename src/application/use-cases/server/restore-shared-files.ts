/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Effect } from 'effect'
import { BackupWorkspace } from '@/application/ports/services/backup-workspace'
import { isDataConfig } from '@/domain/kernel/config-parsing/format-detection'
import { terminalLine, terminalPath } from '@/domain/kernel/sanitize/terminal-text'
import { PROJECT_PREFIX, SHARED_PREFIX } from './backup-manifest'
import { causeLines } from './restore-refusal'
import type { BackupManifest } from './backup-manifest'

/** `shared/<label>/<rest>` split, or `undefined` for any other entry. */
const sharedEntryOf = (path: string) => {
  const [label, ...rest] = path.slice(SHARED_PREFIX.length).split('/')
  return label === undefined || rest.length === 0 ? undefined : { label, rest: rest.join('/') }
}

const LEFT_AS_IT_IS =
  'it was left as it is, since restore never writes into a shared folder. Put it back by hand if the app needs the backed-up copy.'

/** `why` the shared files were not compared, then each of them. */
const notChecked = (
  why: string,
  shared: readonly { readonly path: string }[]
): readonly string[] => [
  `${why}, so the files the backup carries from shared folders were not checked; restore never writes into a shared folder.`,
  ...shared.map((file) => `${terminalPath(file.path)} was not checked; ${LEFT_AS_IT_IS}`),
]

/**
 * What a restore says about the files the backup carries from shared folders.
 *
 * Restore never writes into a shared folder: another app may read it. Once the
 * app's own files are written, each archived shared file is compared with the
 * file the restored config's listed folder holds today, and one that changed
 * or is missing is named. A file that matches says nothing.
 *
 * Which folder holds them is read from the restored config, and a restore runs
 * nothing of the archive: a config that is code is not loaded, and every shared
 * file is named as not checked.
 */
export const sharedFileNotes = Effect.fn('server.restore-shared-files')(function* (
  projectDirectory: string,
  manifest: BackupManifest
) {
  const shared = manifest.files.filter((file) => file.path.startsWith(SHARED_PREFIX))
  if (shared.length === 0) return []
  const config = manifest.app.config.slice(PROJECT_PREFIX.length)
  if (!isDataConfig(config)) {
    return notChecked(
      `The restored config ${terminalPath(config)} is a program, and a restore runs none`,
      shared
    )
  }
  const workspace = yield* BackupWorkspace
  const configPath = join(projectDirectory, config)
  const graph = yield* Effect.result(workspace.loadConfigGraph(configPath))
  if (graph._tag === 'Failure') {
    const { cause } = graph.failure
    const message = terminalLine(cause instanceof Error ? cause.message : String(cause))
    return notChecked(`The restored config does not load (${message})`, shared)
  }
  const notes = yield* Effect.forEach(shared, (file) =>
    Effect.gen(function* () {
      const entry = sharedEntryOf(file.path)
      const folder = graph.success.sharedFolders.find((f) => f.label === entry?.label)
      if (entry === undefined || folder === undefined) {
        return `${terminalPath(file.path)} is from a folder the restored config no longer lists; ${LEFT_AS_IT_IS}`
      }
      const path = join(folder.root, entry.rest)
      const read = yield* Effect.result(workspace.readFileIfExists(path))
      if (read._tag === 'Failure') {
        const why = causeLines(read.failure.cause).join(' ')
        return `${terminalPath(path)} could not be read (${why}), so it was not checked; ${LEFT_AS_IT_IS}`
      }
      const today = read.success
      const todaySha = yield* workspace.sha256(today ?? new Uint8Array())
      if (today !== undefined && todaySha === file.sha256) return undefined
      return today === undefined
        ? `${terminalPath(path)} is missing; ${LEFT_AS_IT_IS}`
        : `${terminalPath(path)} changed since the backup; ${LEFT_AS_IT_IS}`
    })
  )
  return notes.filter((note): note is string => note !== undefined)
})
