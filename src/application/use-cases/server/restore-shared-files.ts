/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Effect } from 'effect'
import { BackupWorkspace } from '@/application/ports/services/backup-workspace'
import { PROJECT_PREFIX, SHARED_PREFIX } from './backup-manifest'
import type { BackupManifest } from './backup-manifest'

/** `shared/<label>/<rest>` split, or `undefined` for any other entry. */
const sharedEntryOf = (path: string) => {
  const [label, ...rest] = path.slice(SHARED_PREFIX.length).split('/')
  return label === undefined || rest.length === 0 ? undefined : { label, rest: rest.join('/') }
}

const LEFT_AS_IT_IS =
  'it was left as it is, since restore never writes into a shared folder. Put it back by hand if the app needs the backed-up copy.'

/**
 * What a restore says about the files the backup carries from shared folders.
 *
 * Restore never writes into a shared folder: another app may read it. Once the
 * app's own files are written, each archived shared file is compared with the
 * file the restored config's listed folder holds today, and one that changed
 * or is missing is named. A file that matches says nothing.
 */
export const sharedFileNotes = Effect.fn('server.restore-shared-files')(function* (
  projectDirectory: string,
  manifest: BackupManifest
) {
  const shared = manifest.files.filter((file) => file.path.startsWith(SHARED_PREFIX))
  if (shared.length === 0) return []
  const workspace = yield* BackupWorkspace
  const configPath = join(projectDirectory, manifest.app.config.slice(PROJECT_PREFIX.length))
  const graph = yield* Effect.result(workspace.loadConfigGraph(configPath))
  if (graph._tag === 'Failure') {
    const { cause } = graph.failure
    return [
      `The restored config does not load (${cause instanceof Error ? cause.message : String(cause)}), so the files the backup carries from shared folders were not checked; restore never writes into a shared folder.`,
      ...shared.map((file) => `${file.path} was not checked; ${LEFT_AS_IT_IS}`),
    ]
  }
  const notes = yield* Effect.forEach(shared, (file) =>
    Effect.gen(function* () {
      const entry = sharedEntryOf(file.path)
      const folder = graph.success.sharedFolders.find((f) => f.label === entry?.label)
      if (entry === undefined || folder === undefined) {
        return `${file.path} is from a folder the restored config no longer lists; ${LEFT_AS_IT_IS}`
      }
      const path = join(folder.root, entry.rest)
      const today = yield* workspace.readFileIfExists(path)
      const todaySha = yield* workspace.sha256(today ?? new Uint8Array())
      if (today !== undefined && todaySha === file.sha256) return undefined
      return today === undefined
        ? `${path} is missing; ${LEFT_AS_IT_IS}`
        : `${path} changed since the backup; ${LEFT_AS_IT_IS}`
    })
  )
  return notes.filter((note): note is string => note !== undefined)
})
