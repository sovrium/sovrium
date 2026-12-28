/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `sovrium restore` checks before its first write, in the documented
 * order: a readable backup, taken by this engine or an older one, that agrees
 * with itself on the database, no live server, a folder of their own for the
 * uploads, with the backup out of it, nothing to overwrite unless forced, and
 * every entry intact.
 */

import { join } from 'node:path'
import { Effect } from 'effect'
import { BackupWorkspace } from '@/application/ports/services/backup-workspace'
import { isDataFileName, sortOutPaths } from '@/domain/kernel/identity/left-out-path'
import { compareVersions } from '@/domain/kernel/markdown/release-notes-selection'
import { terminalName, terminalPath } from '@/domain/kernel/sanitize/terminal-text'
import {
  KEY_ENTRY,
  MANIFEST_ENTRY,
  POSTGRES_ENTRY,
  PROJECT_PREFIX,
  SQLITE_ENTRY,
  STORAGE_PREFIX,
  isRestorableEntry,
  parseBackupManifest,
  type BackupManifest,
} from './backup-manifest'
import { causeLines, restoreRefusal } from './restore-refusal'
import { isStoreMarkEntry, type RestoreRequest } from './restore-summary'

// Local on purpose: an exported Effect-returning helper must open a span (Effect Span Census).
const refuse = (reason: string, guidance: string, detail?: readonly string[]) =>
  Effect.fail(restoreRefusal(reason, guidance, detail))

/** Where one manifest entry lands on disk; `undefined` for the PostgreSQL dump. */
export const targetOf = (path: string, request: RestoreRequest): string | undefined => {
  if (path === SQLITE_ENTRY) return join(request.dataDirectory, 'database.db')
  if (path === KEY_ENTRY) return join(request.dataDirectory, KEY_ENTRY)
  if (path.startsWith(PROJECT_PREFIX)) {
    return join(request.projectDirectory, path.slice(PROJECT_PREFIX.length))
  }
  if (path.startsWith(STORAGE_PREFIX)) {
    return join(request.storageDirectory, path.slice(STORAGE_PREFIX.length))
  }
  return undefined
}

const DATABASE_ENTRIES = [SQLITE_ENTRY, POSTGRES_ENTRY] as const

/**
 * Whether the archive holds the one database its manifest names, and no other:
 * the file is there and listed once, its path and its dialect say the same kind,
 * and the other kind is neither there nor listed.
 */
const holdsItsDatabase = (
  { database, files }: BackupManifest,
  entries: ReadonlyMap<string, Uint8Array>
): boolean => {
  const listedOnce = files.filter(({ path }) => path === database.path).length === 1
  const others = DATABASE_ENTRIES.filter((path) => path !== database.path)
  return (
    entries.has(database.path) &&
    listedOnce &&
    database.path === (database.dialect === 'postgres' ? POSTGRES_ENTRY : SQLITE_ENTRY) &&
    others.every((other) => !entries.has(other) && files.every(({ path }) => path !== other))
  )
}

/**
 * Steps 1 and 2: a readable manifest, taken by this engine or an older one, that
 * agrees with the archive on the database. Resolves with the entries it lists,
 * the only ones a restore reads.
 */
export const readManifest = Effect.fn('server.restore-read-manifest')(function* (
  request: Readonly<RestoreRequest>
) {
  const workspace = yield* BackupWorkspace
  const entries = yield* workspace.readArchive(request.archivePath)
  const manifest = parseBackupManifest(entries?.get(MANIFEST_ENTRY))
  if (entries === undefined || manifest === undefined) {
    return yield* refuse(
      `The file ${request.archivePath} is not a Sovrium backup`,
      "Pass a file written by 'sovrium backup'."
    )
  }
  if (compareVersions(manifest.engineVersion, request.engineVersion) > 0) {
    return yield* refuse(
      `The backup was taken by Sovrium v${terminalName(manifest.engineVersion)} and this is Sovrium v${request.engineVersion}`,
      `Restore it with sovrium v${terminalName(manifest.engineVersion)} or later ('sovrium update').`
    )
  }
  // On every road: what reads the config never looks outside the project part.
  const { config } = manifest.app
  if (!config.startsWith(PROJECT_PREFIX) || !isRestorableEntry(config)) {
    return yield* refuse(
      `The entry ${terminalPath(config)} points outside the backup, so the archive is damaged`,
      'Restore from another copy of the backup.'
    )
  }
  if (!holdsItsDatabase(manifest, entries)) {
    return yield* refuse(
      'The manifest and the archive disagree on the database, so the archive is damaged',
      'Restore from another copy of the backup.'
    )
  }
  const listed = new Set(manifest.files.map(({ path }) => path))
  return { entries: new Map([...entries].filter(([path]) => listed.has(path))), manifest }
})

/** Whether the archive holds an upload this restore writes into the uploads folder. */
const writesUploads = (request: Readonly<RestoreRequest>, manifest: BackupManifest): boolean =>
  manifest.files.some(
    (file) => file.path.startsWith(STORAGE_PREFIX) && !isStoreMarkEntry(file.path)
  ) &&
  !(
    manifest.database.path === SQLITE_ENTRY &&
    request.postgresUrl !== undefined &&
    request.storageDestination === 'database'
  )

const OWN_UPLOADS_FOLDER =
  "Set STORAGE_LOCAL_DIRECTORY to a folder of its own, such as ./uploads, then run 'sovrium restore' again."

/**
 * Whether an upload would land among the data directory's own files, by a link:
 * in the data directory when the uploads folder is elsewhere, or, when the
 * uploads folder is in it, as its usual place is, on one of the files that decide
 * something there. Each upload is judged by where it would really be written.
 */
const uploadsReachData = (
  { storageDirectory, dataDirectory }: Readonly<RestoreRequest>,
  manifest: BackupManifest
) =>
  Effect.gen(function* () {
    const workspace = yield* BackupWorkspace
    const isInData = (yield* workspace.placesWithin(dataDirectory, storageDirectory)).length > 0
    const uploads = manifest.files.flatMap(({ path }) =>
      path.startsWith(STORAGE_PREFIX) ? [path.slice(STORAGE_PREFIX.length)] : []
    )
    const landings = yield* Effect.forEach(
      uploads,
      (upload) => workspace.placesWithin(dataDirectory, join(storageDirectory, upload)),
      { concurrency: 16 }
    )
    return landings
      .flat()
      .some((place) => !isInData || isDataFileName(place.split('/')[0] ?? place))
  })

/**
 * The uploads have a folder of their own. In the project folder, or in a folder
 * that holds it, an upload would take the place of a file of the project, and
 * `--force` would remove the project first: refused either way, and the way out
 * is another folder. A folder that is, holds or links to the data directory is
 * refused in the same way: an upload would take the place of one of its files.
 *
 * A folder that cannot be opened (a loop of links) is refused as well: what it
 * holds is not known, and no flag would change that.
 *
 * An archive with no upload writes nothing there, so it is not refused; the
 * answer is whether `--force` may still empty the folder.
 */
const checkUploadsFolder = (request: Readonly<RestoreRequest>, manifest: BackupManifest) =>
  Effect.gen(function* () {
    const workspace = yield* BackupWorkspace
    const { storageDirectory, projectDirectory, dataDirectory, force } = request
    const places = yield* Effect.result(
      Effect.all({
        project: workspace.placesWithin(storageDirectory, projectDirectory),
        data: workspace.placesWithin(storageDirectory, dataDirectory),
        reachesData: uploadsReachData(request, manifest),
      })
    )
    if (places._tag === 'Failure') {
      if (!writesUploads(request, manifest)) return false
      return yield* refuse(
        `The uploads folder ${storageDirectory} cannot be opened`,
        OWN_UPLOADS_FOLDER,
        causeLines(places.failure.cause)
      )
    }
    const holdsProject = places.success.project.length > 0
    const holdsData = places.success.data.length > 0 || places.success.reachesData
    if ((holdsProject || holdsData) && writesUploads(request, manifest)) {
      return yield* refuse(
        holdsProject
          ? `STORAGE_LOCAL_DIRECTORY sends the uploads to ${storageDirectory}, which is the project folder or a folder that holds it`
          : `STORAGE_LOCAL_DIRECTORY sends the uploads to ${storageDirectory}, which is the data directory or a folder that holds it`,
        OWN_UPLOADS_FOLDER
      )
    }
    return force && !holdsProject && !holdsData
  })

/**
 * The backup is not kept in the uploads folder, which a restore replaces: judged
 * by its written and its real place, and whatever this restore would do there,
 * so the answer never depends on what the folder holds. A folder that cannot be
 * opened is never emptied ({@link checkUploadsFolder}).
 */
const checkArchivePlace = ({ archivePath, storageDirectory }: Readonly<RestoreRequest>) =>
  Effect.gen(function* () {
    const workspace = yield* BackupWorkspace
    // effect-swallow: a folder that cannot be opened is refused, or never written, by checkUploadsFolder
    const places = yield* Effect.result(workspace.placesWithin(storageDirectory, archivePath))
    if (places._tag === 'Failure' || places.success.length === 0) return undefined
    return yield* refuse(
      `The backup ${archivePath} is in the uploads folder ${storageDirectory}, which a restore replaces`,
      "Move it out of that folder, then run 'sovrium restore' again with its new path."
    )
  })

/**
 * Steps 3 and 4: no live server on the target, a folder of their own for the
 * uploads, the backup out of it, and nothing to overwrite unless forced. Resolves
 * with whether the uploads folder may be emptied first.
 */
export const checkTarget = Effect.fn('server.restore-check-target')(function* (
  request: Readonly<RestoreRequest>,
  manifest: Readonly<BackupManifest>
) {
  const workspace = yield* BackupWorkspace
  if (yield* workspace.isServerRunning(request.lockDirectory)) {
    return yield* refuse(
      `A server is running on ${request.dataDirectory}`,
      "Stop it with 'sovrium stop', then run 'sovrium restore' again."
    )
  }
  const emptiesUploads = yield* checkUploadsFolder(request, manifest)
  yield* checkArchivePlace(request)
  if (request.force) return emptiesUploads
  if (yield* workspace.isDirectoryOccupied(request.dataDirectory)) {
    return yield* refuse(
      `The data directory ${request.dataDirectory} is not empty`,
      'Pass --force to replace what it holds, or restore into an empty directory with --data-dir.'
    )
  }
  const configTargets = manifest.files
    .filter((file) => file.path.startsWith(PROJECT_PREFIX))
    .flatMap((file) => targetOf(file.path, request) ?? [])
  const existing = yield* Effect.filter(configTargets, (target) => workspace.pathExists(target))
  if (existing[0] !== undefined) {
    return yield* refuse(
      `The config file ${terminalPath(existing[0])} already exists`,
      "Pass --force to replace it, or run 'sovrium restore' from an empty directory."
    )
  }
  return emptiesUploads
})

/** The project path of an entry; one of another part has no place there, so it is always kept. */
const projectPathOf = ({ path }: { readonly path: string }): string =>
  path.startsWith(PROJECT_PREFIX) ? path.slice(PROJECT_PREFIX.length) : ''

/**
 * The manifest without the project files no restore writes, and what they are:
 * an environment file sets the operator's own server, a server's own files come
 * back from the archive's database, key and uploads, and a version control
 * folder holds settings its tool acts on without asking. An upload of such a
 * name is not one of them: it goes to the uploads folder like any other.
 */
export const leaveOutProjectFiles = Effect.fn('server.restore-leave-out-project-files')(function* (
  request: Readonly<RestoreRequest>,
  manifest: Readonly<BackupManifest>,
  entries: ReadonlyMap<string, Uint8Array>
) {
  const workspace = yield* BackupWorkspace
  const { serverFiles, dataDirectory } = request
  const places = yield* workspace.serverPlacesIn(
    request.projectDirectory,
    manifest.files.map(projectPathOf),
    { ...serverFiles, dataFolders: [dataDirectory, ...serverFiles.dataFolders] }
  )
  const { kept, leftOut } = sortOutPaths(
    manifest.files,
    { pathOf: projectPathOf, bytesOf: ({ path }) => entries.get(path) },
    places
  )
  return { written: { ...manifest, files: kept } satisfies BackupManifest, leftOut }
})

/** Step 5: every listed entry present, at its recorded size and sha256. */
export const verifyChecksums = Effect.fn('server.restore-verify-checksums')(function* (
  entries: ReadonlyMap<string, Uint8Array>,
  manifest: Readonly<BackupManifest>
) {
  const workspace = yield* BackupWorkspace
  const verdicts = yield* Effect.forEach(manifest.files, (file) => {
    const bytes = entries.get(file.path)
    if (bytes === undefined) return Effect.succeed({ path: file.path, ok: false })
    return Effect.map(workspace.sha256(bytes), (sha256) => ({
      path: file.path,
      ok: sha256 === file.sha256 && bytes.byteLength === file.size,
    }))
  })
  const damaged = verdicts.find((verdict) => !verdict.ok)
  if (damaged !== undefined) {
    return yield* refuse(
      `The entry ${terminalPath(damaged.path)} does not match its checksum in the manifest, so the archive is damaged`,
      'Restore from another copy of the backup.'
    )
  }
  return verdicts.length
})
