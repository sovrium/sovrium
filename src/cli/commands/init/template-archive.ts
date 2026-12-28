/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The files of a downloaded template archive, read in memory.
 *
 * Every header is read before anything is written, so what the archive holds
 * beside regular files is known by name: a link is left out, and what it leads
 * to is never opened. An environment file, a server's own file and a version
 * control folder are left out too (`left-out-path.ts`).
 */

import { posix } from 'node:path'
import { readTarEntries, type TarEntry } from '@/domain/kernel/format/tar-entries'
import { sortOutPaths, type ServerPlaces } from '@/domain/kernel/identity/left-out-path'
import { terminalPath } from '@/domain/kernel/sanitize/terminal-text'
import type { LeftOutEntry } from '@/cli/runtime/left-out-notice'

/** One regular file of the template, by its path in the project. */
export interface TemplateFile {
  readonly path: string
  readonly bytes: Uint8Array
  readonly mode: number
}

/** What the archive gives a project, or why it cannot be read. */
export type TemplateArchive =
  | {
      readonly ok: true
      readonly files: readonly TemplateFile[]
      readonly leftOut: readonly LeftOutEntry[]
    }
  | { readonly ok: false; readonly reason: string }

const refused = (reason: string): TemplateArchive => ({ ok: false, reason })

/** Whether a path stays below the folder it is written in, on any system. */
const staysInside = (path: string): boolean =>
  !path.includes('\0') &&
  !/^[a-z]:/i.test(path) &&
  !path.startsWith('/') &&
  path.split(/[/\\]/).every((step) => step !== '..')

/**
 * Whether an entry is the attributes macOS `tar` packs beside a file or a folder
 * (`._app.yaml` beside `app.yaml`): a note about that one, never a file of the
 * template. A `._` name with nothing beside it is an ordinary file.
 */
const isMacAttributes = (path: string, paths: ReadonlySet<string>): boolean => {
  const { dir, base } = posix.parse(path)
  return base.startsWith('._') && paths.has(posix.join(dir, base.slice(2)))
}

/** The first path that is both a file and a folder: no disk holds the two. */
const fileAndFolder = (
  files: readonly string[],
  folders: readonly string[]
): string | undefined => {
  const held = new Set([
    ...folders,
    ...files.flatMap((path) => {
      const steps = path.split('/').slice(0, -1)
      return steps.map((_, index) => steps.slice(0, index + 1).join('/'))
    }),
  ])
  return files.find((path) => held.has(path))
}

const isRegularFile = (entry: TarEntry): boolean => entry.type === 'file'

/**
 * Read a gzipped tar whose files all sit in one folder, as GitHub packs a
 * repository, and drop that folder. `placesFor` answers where the server's
 * settings put its files inside the project, given the paths the template brings.
 */
export const readTemplateArchive = async (
  archive: Uint8Array<ArrayBuffer>,
  placesFor: (paths: readonly string[]) => Promise<ServerPlaces>
): Promise<TemplateArchive> => {
  const entries = readTarEntries(Bun.gunzipSync(archive))
  if (entries === undefined) return refused('the archive is not a readable tar file')
  const escaping = entries.find((entry) => !staysInside(entry.path))
  if (escaping !== undefined) {
    return refused(`the archive holds a path outside the template: ${terminalPath(escaping.path)}`)
  }
  const named = entries.map((entry) => ({ entry, path: posix.normalize(entry.path) }))
  const paths = new Set(named.map(({ path }) => path))
  const placed = named.filter(
    ({ entry, path }) => entry.type !== 'directory' && !isMacAttributes(path, paths)
  )
  const folder = placed.find(({ path }) => path.includes('/'))?.path.split('/')[0]
  if (folder === undefined) return refused('the archive contains no folder')
  const inFolder = ({ path }: { readonly path: string }): boolean => path.startsWith(`${folder}/`)
  const inProject = placed
    .filter(inFolder)
    .map(({ entry, path }) => ({ entry, path: path.slice(folder.length + 1) }))
  const { kept, leftOut } = sortOutPaths(
    inProject,
    { pathOf: ({ path }) => path, bytesOf: ({ entry }) => entry.bytes },
    await placesFor(inProject.map(({ path }) => path))
  )
  const links = kept.filter(({ entry }) => !isRegularFile(entry))
  const files = kept
    .filter(({ entry }) => isRegularFile(entry))
    .map(({ entry, path }) => ({ path, bytes: entry.bytes, mode: entry.mode }))
  const folders = named
    .filter(({ entry, path }) => entry.type === 'directory' && inFolder({ path }))
    .map(({ path }) => path.slice(folder.length + 1).replace(/\/$/, ''))
  const both = fileAndFolder(
    files.map(({ path }) => path),
    folders
  )
  if (both !== undefined) {
    return refused(`the archive holds a file and a folder of one name: ${terminalPath(both)}`)
  }
  return {
    ok: true,
    files,
    leftOut: [...leftOut, ...links.map(({ path }) => ({ kind: 'link', path }) as const)],
  }
}
