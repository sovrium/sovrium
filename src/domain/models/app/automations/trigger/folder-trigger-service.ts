/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `folder` trigger's own rules, pure ([internal ref] D7): which files count, when
 * a file has finished arriving, which versions start a run, and when the
 * folder is looked at next.
 *
 * The scan is the truth: the operating system's change events only bring the
 * next look forward ({@link nextLookInMs}), so a file no event announced is
 * still found by the look that follows on its own clock. A file has finished
 * arriving when the same version (size, modification time, identity on disk)
 * has been seen for {@link FOLDER_SETTLE_MS} across looks; a file written in
 * bursts changes version at each burst and settles once, after the last.
 */

import { triggersOfType } from '../trigger-entries-service'
import type { Trigger } from './trigger'

/** One file directly in a folder, as one look saw it. */
export interface FolderFileVersion {
  /** Its name, relative to the folder (no subfolder is watched). */
  readonly path: string
  readonly size: number
  /** Its modification time, in epoch milliseconds. */
  readonly modifiedAtMs: number
  /** Its identity on the disk (device and inode), as text. */
  readonly identity: string
}

/** A version as the record of handled files keeps it: one text per file version. */
export const folderVersionKey = (version: FolderFileVersion): string =>
  `${String(version.size)}:${String(Math.trunc(version.modifiedAtMs))}:${version.identity}`

/** The name endings a file still being written carries, compared without letter case. */
const IN_PROGRESS_SUFFIXES: readonly string[] = [
  '.crdownload',
  '.part',
  '.partial',
  '.download',
  '.tmp',
  '.temp',
]

/**
 * Whether a name is one the system hides: a `.` then anything but another dot
 * (`.DS_Store`, macOS `._` companions, iCloud's `.name.icloud` placeholders).
 * A name opening on `..` is no such file: whoever wrote it chose it, so it is
 * handed to the run as data, and confinement refuses a path built from it.
 * `computer/search` skips the same names, files and folders alike.
 */
export const isHiddenName = (name: string): boolean =>
  name.startsWith('.') && !name.startsWith('..')

/**
 * Whether a file named `name` may start a run: not hidden ({@link isHiddenName}),
 * not an Office lock file (`~$`), and not a download or a copy still in
 * progress. The list is the engine's, never a key.
 */
export const isFolderTriggerName = (name: string): boolean => {
  if (name === '' || isHiddenName(name) || name.startsWith('~$')) return false
  const lower = name.toLowerCase()
  return !IN_PROGRESS_SUFFIXES.some((suffix) => lower.endsWith(suffix))
}

/** The extension of `name` as written, without the dot: empty when it has none. */
export const folderFileExtension = (name: string): string => {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1) : ''
}

/** Whether `name` is of one of `fileTypes` (every type when none is given), letter case ignored. */
export const matchesFileTypes = (
  name: string,
  fileTypes: readonly string[] | undefined
): boolean => {
  if (fileTypes === undefined) return true
  const extension = folderFileExtension(name).toLowerCase()
  return extension !== '' && fileTypes.some((type) => type.toLowerCase() === extension)
}

/** The file a run of the trigger names: `trigger.data.file`. */
export interface FolderTriggerFile {
  readonly folder: string
  readonly path: string
  readonly name: string
  readonly extension: string
  readonly size: number
  /** ISO 8601. */
  readonly modifiedAt: string
}

/** The trigger data of the run started for `version` of a file in `folder`. */
export const folderTriggerFile = (
  folder: string,
  version: FolderFileVersion
): FolderTriggerFile => ({
  folder,
  path: version.path,
  name: version.path,
  extension: folderFileExtension(version.path),
  size: version.size,
  modifiedAt: new Date(version.modifiedAtMs).toISOString(),
})

/** One automation's watch of one folder, as the record of handled files is keyed. */
export interface DeclaredFolderWatch {
  readonly automationName: string
  readonly folder: string
}

/**
 * Every watch the config declares: each automation's `folder` entries, one per
 * folder, switched on or off. A switched-off automation keeps its record, so
 * switching it back on does not start runs for files it already handled.
 */
export const declaredFolderWatches = (
  automations: ReadonlyArray<{ readonly name: string; readonly triggers: ReadonlyArray<Trigger> }>
): readonly DeclaredFolderWatch[] =>
  automations.flatMap((automation) =>
    [...new Set(triggersOfType(automation, 'folder').map((entry) => entry.folder))].map(
      (folder) => ({ automationName: automation.name, folder })
    )
  )

/** How long one version must stay the same, across looks, to count as finished arriving. */
export const FOLDER_SETTLE_MS = 3000

/** One file's version as the looks so far saw it, and since when unchanged. */
export interface FolderSighting {
  readonly version: FolderFileVersion
  /** When this version was first seen, in epoch milliseconds. */
  readonly since: number
}

/** What one look leaves: every file's sighting, and the versions that finished arriving. */
export interface FolderLookResult {
  readonly sightings: ReadonlyMap<string, FolderSighting>
  /** The versions unchanged for {@link FOLDER_SETTLE_MS}, in name order. */
  readonly settled: readonly FolderFileVersion[]
  /** Whether a file is still changing, or has not been seen long enough. */
  readonly unsettled: boolean
}

/**
 * Fold one look into the sightings: a file whose version changed is seen
 * anew, a file gone is forgotten, and a version unchanged for
 * {@link FOLDER_SETTLE_MS} has finished arriving.
 */
export const foldFolderLook = (
  previous: ReadonlyMap<string, FolderSighting>,
  seen: readonly FolderFileVersion[],
  now: number
): FolderLookResult => {
  const sightings = new Map(
    seen.map((version): readonly [string, FolderSighting] => {
      const before = previous.get(version.path)
      const same =
        before !== undefined && folderVersionKey(before.version) === folderVersionKey(version)
      return [version.path, { version, since: same ? before.since : now }]
    })
  )
  const kept = [...sightings.values()]
  const settled = kept
    .filter((sighting) => now - sighting.since >= FOLDER_SETTLE_MS)
    .map((sighting) => sighting.version)
    .toSorted((a, b) => a.path.localeCompare(b.path))
  return { sightings, settled, unsettled: settled.length < kept.length }
}

/**
 * The versions that start a run for one automation: finished arriving, of its
 * file types, and not the version its record of handled files holds for that
 * path.
 */
export const versionsToRun = (
  settled: readonly FolderFileVersion[],
  handled: ReadonlyMap<string, string>,
  fileTypes: readonly string[] | undefined
): readonly FolderFileVersion[] =>
  settled.filter(
    (version) =>
      matchesFileTypes(version.path, fileTypes) &&
      handled.get(version.path) !== folderVersionKey(version)
  )

/** The paths a record holds that a complete look no longer saw: removed files, forgotten. */
export const pathsGone = (
  handled: ReadonlyMap<string, string>,
  seen: readonly FolderFileVersion[]
): readonly string[] => {
  const present = new Set(seen.map((version) => version.path))
  return [...handled.keys()].filter((path) => !present.has(path))
}

/** The look interval while every file has settled: the clock the scan keeps without any event. */
export const FOLDER_IDLE_LOOK_MS = 2000

/** The look interval while a file is still arriving. */
export const FOLDER_SETTLING_LOOK_MS = 1000

/** How long after a change event the folder is looked at, so a burst of events is one look. */
export const FOLDER_HINTED_LOOK_MS = 250

/** The look interval while the folder is unbound, missing or refused. */
export const FOLDER_UNREACHABLE_LOOK_MS = 2000

/** What decides when the folder is looked at next. */
export interface FolderLookSchedule {
  /** The last look reached the folder. */
  readonly reached: boolean
  /** A file is still arriving. */
  readonly unsettled: boolean
  /** A change event arrived since the last look. */
  readonly hinted: boolean
}

/**
 * When the folder is looked at next, in milliseconds. An event brings the
 * look forward; without one the folder is still looked at on the engine's own
 * clock, so a late or missing event delays a run by at most one interval.
 */
export const nextLookInMs = (schedule: FolderLookSchedule): number => {
  if (schedule.hinted) return FOLDER_HINTED_LOOK_MS
  if (!schedule.reached) return FOLDER_UNREACHABLE_LOOK_MS
  return schedule.unsettled ? FOLDER_SETTLING_LOOK_MS : FOLDER_IDLE_LOOK_MS
}

/** The most files one look reads; beyond, only the first ones by name are watched. */
export const FOLDER_LOOK_MAX_FILES = 5000
