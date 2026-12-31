/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Install a `skill` resource: download its pinned archive, check its sha256,
 * and write its files add-only into `.agents/skills/<folder>/` and
 * `.claude/skills/<folder>/`.
 *
 * ─── THE ORDER IS THE SAFETY ────────────────────────────────────────────────
 *
 * 1. The archive is read whole into memory and its sha256 compared with the
 *    catalogue's BEFORE anything else: a mismatch, a refused request or no
 *    network writes nothing.
 * 2. Every file is planned before one is written: a path that leaves its
 *    folder, a link inside the archive, a folder or file on disk that is a
 *    symbolic link, or a file that exists with other content stops the whole
 *    install, still writing nothing. A file the person wrote is never replaced.
 * 3. Files are created exclusively (never opened over an existing one), and a
 *    failure part-way removes every file and folder this run created.
 *
 * Nothing in the archive is run, now or later, by Sovrium: the files are
 * written and that is all. A file the publisher marks as a program keeps its
 * executable mark, as the publisher released it.
 *
 * The network and the file system are passed in, so the refusals are tested
 * without either.
 */

import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, rmdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { withFetchTimeout, type FetchLike } from '@/infrastructure/egress/with-fetch-timeout'
import { SKILL_DESTINATIONS, type SkillDestination, type SkillInstall } from './add-catalogue'
import { readZipEntries } from './update-zip'

const DOWNLOAD_TIMEOUT_MS = 60_000
/** Larger than any pinned archive; a response past it is refused, not buffered. */
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024
const S_IFMT = 0o17_0000
const S_IFLNK = 0o12_0000
const S_IFDIR = 0o04_0000

/** What a path on disk is, without following a link. */
export type PathKind = 'file' | 'directory' | 'symlink' | 'other'

/** The file-system operations an install needs, so a test can fail one of them. */
export interface SkillFileSystem {
  /** What is at `path`, without following a link; `undefined` when nothing is. */
  readonly kindOf: (path: string) => Promise<PathKind | undefined>
  readonly read: (path: string) => Promise<Uint8Array>
  /** Create one folder (its parent exists). */
  readonly makeDirectory: (path: string) => Promise<void>
  /** Create a file that must not exist yet. */
  readonly createFile: (path: string, bytes: Uint8Array, mode: number) => Promise<void>
  /** Remove a file, or an empty folder. */
  readonly remove: (path: string) => Promise<void>
}

/** The real file system. */
export const nodeSkillFileSystem: SkillFileSystem = {
  kindOf: async (path) => {
    const stats = await lstat(path).catch(() => undefined)
    if (stats === undefined) return undefined
    if (stats.isSymbolicLink()) return 'symlink'
    if (stats.isDirectory()) return 'directory'
    return stats.isFile() ? 'file' : 'other'
  },
  read: async (path) => new Uint8Array(await readFile(path)),
  makeDirectory: async (path) => {
    await mkdir(path)
  },
  createFile: async (path, bytes, mode) => writeFile(path, bytes, { flag: 'wx', mode }),
  remove: async (path) => {
    const stats = await lstat(path).catch(() => undefined)
    if (stats === undefined) return
    await (stats.isDirectory() ? rmdir(path) : unlink(path))
  },
}

/** One file to write: its destination folder, its path inside the skill folder, its bytes. */
export interface PlannedFile {
  readonly destination: SkillDestination
  readonly relative: string
  readonly bytes: Uint8Array
  readonly mode: number
}

/** Fetching and checking the archive. */
export type DownloadOutcome =
  | { readonly kind: 'downloaded'; readonly bytes: Uint8Array }
  | { readonly kind: 'unreachable'; readonly detail: string }
  | { readonly kind: 'refused'; readonly status: number }
  | { readonly kind: 'too-large' }
  | { readonly kind: 'checksum-mismatch'; readonly actual: string }

/** Planning the files from the archive. */
export type PlanOutcome =
  | { readonly kind: 'planned'; readonly files: readonly PlannedFile[] }
  | { readonly kind: 'bad-archive'; readonly reason: string }

/** Writing the planned files. */
export type WriteOutcome =
  | { readonly kind: 'installed'; readonly written: readonly string[] }
  | { readonly kind: 'already-there' }
  | { readonly kind: 'kept'; readonly paths: readonly string[] }
  | { readonly kind: 'unsafe-path'; readonly path: string }
  | { readonly kind: 'failed'; readonly detail: string }

const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** Download the pinned archive and check it against its sha256. Writes nothing. */
export const downloadArchive = async (
  install: Pick<SkillInstall, 'url' | 'sha256'>,
  fetchImpl?: FetchLike
): Promise<DownloadOutcome> => {
  // Redirects are followed: a release address answers with a redirect to its
  // storage host, and the checksum, not the host, is what is trusted.
  const response = await withFetchTimeout(
    install.url,
    { redirect: 'follow' },
    DOWNLOAD_TIMEOUT_MS,
    fetchImpl === undefined ? {} : { fetchImpl }
  ).catch((error: unknown) => ({ failed: messageOf(error) }))
  if ('failed' in response) return { kind: 'unreachable', detail: response.failed }
  if (!response.ok) return { kind: 'refused', status: response.status }
  if (Number(response.headers.get('content-length') ?? 0) > MAX_ARCHIVE_BYTES)
    return { kind: 'too-large' }
  const body = await response
    .arrayBuffer()
    .then((buffer) => new Uint8Array(buffer))
    .catch((error: unknown) => ({ failed: messageOf(error) }))
  if ('failed' in body) return { kind: 'unreachable', detail: body.failed }
  if (body.byteLength > MAX_ARCHIVE_BYTES) return { kind: 'too-large' }
  const actual = sha256Of(body)
  return actual === install.sha256.toLowerCase()
    ? { kind: 'downloaded', bytes: body }
    : { kind: 'checksum-mismatch', actual }
}

/** A relative path that stays inside its folder: no `..`, no root, no backslash, no empty part. */
const isContainedPath = (relative: string): boolean =>
  relative !== '' &&
  !relative.startsWith('/') &&
  !relative.includes('\\') &&
  relative.split('/').every((part) => part !== '' && part !== '.' && part !== '..')

const fileModeOf = (unixMode: number | undefined): number =>
  unixMode !== undefined && (unixMode & 0o111) !== 0 ? 0o755 : 0o644

/** The files one destination receives from the archive, or why the archive cannot be used. */
const planDestination = (
  zip: Uint8Array,
  install: Pick<SkillInstall, 'sources' | 'files'>,
  destination: SkillDestination
): PlanOutcome => {
  const prefix = `${install.sources[destination]}/`
  const entries = readZipEntries(
    zip,
    (entry) =>
      entry.name.startsWith(prefix) &&
      !entry.name.endsWith('/') &&
      ((entry.unixMode ?? 0) & S_IFMT) !== S_IFDIR &&
      (install.files === undefined || install.files.includes(entry.name.slice(prefix.length)))
  )
  const link = entries.find((entry) => ((entry.unixMode ?? 0) & S_IFMT) === S_IFLNK)
  if (link !== undefined) return { kind: 'bad-archive', reason: `${link.name} is a link` }
  const escaping = entries.find((entry) => !isContainedPath(entry.name.slice(prefix.length)))
  if (escaping !== undefined)
    return { kind: 'bad-archive', reason: `${escaping.name} leaves the skill folder` }
  const missing = (install.files ?? []).filter(
    (file) => !entries.some((entry) => entry.name === `${prefix}${file}`)
  )
  if (missing.length > 0)
    return {
      kind: 'bad-archive',
      reason: `it has no ${missing.map((file) => prefix + file).join(', ')}`,
    }
  if (entries.length === 0) return { kind: 'bad-archive', reason: `it has no ${prefix} folder` }
  return {
    kind: 'planned',
    files: entries.map((entry) => ({
      destination,
      relative: entry.name.slice(prefix.length),
      bytes: entry.bytes,
      mode: fileModeOf(entry.unixMode),
    })),
  }
}

/** Every file both destinations receive, read from the checked archive. */
export const planSkillFiles = (
  zip: Uint8Array,
  install: Pick<SkillInstall, 'sources' | 'files'>
): PlanOutcome => {
  const plans = (() => {
    try {
      return SKILL_DESTINATIONS.map((destination) => planDestination(zip, install, destination))
    } catch (error) {
      return [{ kind: 'bad-archive', reason: messageOf(error) } as const]
    }
  })()
  const refused = plans.find((plan) => plan.kind === 'bad-archive')
  if (refused !== undefined) return refused
  return {
    kind: 'planned',
    files: plans.flatMap((plan) => (plan.kind === 'planned' ? plan.files : [])),
  }
}

/** The project-relative path of a planned file. */
export const plannedPath = (folder: string, file: Pick<PlannedFile, 'destination' | 'relative'>) =>
  `${file.destination}/${folder}/${file.relative}`

/** Every folder between the project and a file, outermost first, as project-relative paths. */
const foldersOf = (relativeFile: string): readonly string[] => {
  const parts = relativeFile.split('/').slice(0, -1)
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'))
}

const sameBytes = (left: Uint8Array, right: Uint8Array): boolean =>
  left.byteLength === right.byteLength && left.every((byte, index) => byte === right[index])

/** What the disk holds where a file would go: absent, identical, or something else. */
type Existing = 'absent' | 'identical' | 'different'

const existingAt = async (
  fs: SkillFileSystem,
  path: string,
  bytes: Uint8Array
): Promise<Existing> => {
  const kind = await fs.kindOf(path)
  if (kind === undefined) return 'absent'
  if (kind !== 'file') return 'different'
  return sameBytes(await fs.read(path), bytes) ? 'identical' : 'different'
}

/** Create `folders` and `files` in order, recording each, so a failure can undo exactly them. */
const createAll = async (
  fs: SkillFileSystem,
  projectDir: string,
  steps: ReadonlyArray<
    | { readonly folder: string }
    | { readonly file: string; readonly bytes: Uint8Array; readonly mode: number }
  >
): Promise<{ readonly created: readonly string[]; readonly error?: string }> =>
  steps.reduce<Promise<{ readonly created: readonly string[]; readonly error?: string }>>(
    async (pending, step) => {
      const state = await pending
      if (state.error !== undefined) return state
      const path = 'folder' in step ? step.folder : step.file
      const done = await (
        'folder' in step
          ? fs.makeDirectory(join(projectDir, step.folder))
          : fs.createFile(join(projectDir, step.file), step.bytes, step.mode)
      ).then(
        () => undefined,
        (error: unknown) => messageOf(error)
      )
      return done === undefined
        ? { created: [...state.created, path] }
        : { created: state.created, error: `${path}: ${done}` }
    },
    Promise.resolve({ created: [] })
  )

/** Remove what a failed run created, last first, so every folder is empty when it goes. */
const undo = async (fs: SkillFileSystem, projectDir: string, created: readonly string[]) =>
  created
    .toReversed()
    .reduce<Promise<void>>(
      async (pending, path) =>
        pending.then(async () => fs.remove(join(projectDir, path)).catch(() => undefined)),
      Promise.resolve()
    )

/**
 * Write the planned files add-only into the project.
 *
 * Refuses before writing when a folder on the way is a link or not a folder,
 * or when a file exists with other content; says "already there" when every
 * file exists as planned.
 */
export const writeSkillFiles = async (
  projectDir: string,
  folder: string,
  files: readonly PlannedFile[],
  fs: SkillFileSystem = nodeSkillFileSystem
): Promise<WriteOutcome> => {
  const targets = files.map((file) => ({ ...file, path: plannedPath(folder, file) }))
  const folders = [...new Set(targets.flatMap((target) => foldersOf(target.path)))]
  const folderKinds = await Promise.all(
    folders.map(async (path) => ({ path, kind: await fs.kindOf(join(projectDir, path)) }))
  )
  const unsafe = folderKinds.find(({ kind }) => kind !== undefined && kind !== 'directory')
  if (unsafe !== undefined) return { kind: 'unsafe-path', path: unsafe.path }

  const states = await Promise.all(
    targets.map(async (target) => ({
      target,
      existing: await existingAt(fs, join(projectDir, target.path), target.bytes),
    }))
  )
  const kept = states.filter((state) => state.existing === 'different')
  if (kept.length > 0) return { kind: 'kept', paths: kept.map((state) => state.target.path) }
  const toWrite = states.filter((state) => state.existing === 'absent').map((state) => state.target)
  if (toWrite.length === 0) return { kind: 'already-there' }

  const missingFolders = folderKinds
    .filter(({ kind }) => kind === undefined)
    .map(({ path }) => path)
  const { created, error } = await createAll(fs, projectDir, [
    ...missingFolders.map((path) => ({ folder: path })),
    ...toWrite.map((target) => ({ file: target.path, bytes: target.bytes, mode: target.mode })),
  ])
  if (error === undefined)
    return { kind: 'installed', written: toWrite.map((target) => target.path) }
  await undo(fs, projectDir, created)
  return { kind: 'failed', detail: error }
}
