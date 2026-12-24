/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lstat, opendir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { Effect } from 'effect'
import {
  SEARCH_MAX_DEPTH,
  SEARCH_MAX_ENTRIES,
  SEARCH_MAX_MS,
  searchAnswer,
  searchFileTypes,
  searchNameMatches,
  searchWords,
  type SearchAnswer,
  type SearchMatch,
  type SearchStop,
} from '@/domain/models/app/automations/actions/computer/computer-search-service'
import { isHiddenName } from '@/domain/models/app/automations/trigger/folder-trigger-service'
import { checkFolder, fsFailure, isWithin, type FolderBinding } from './computer-folder-place'
import type {
  ComputerFailure,
  ComputerSearchQuery,
} from '@/application/ports/services/computer-host'

/**
 * `computer/search`'s walk ([internal ref] D3, D5): the engine's own, confined to the
 * folder, never the system's search index (which does not stop at the
 * folder's edge).
 *
 *   - the folder's root is resolved through its links at the call, as every
 *     file operation does (`computer-folder-place.ts`);
 *   - entries are read as the system lists them, never followed: a link, to a
 *     file or a folder, is skipped, and a subfolder is entered only once it is
 *     seen to be a real folder still inside the root;
 *   - a hidden entry is skipped, file or folder, by the `folder` trigger's
 *     rule (`isHiddenName`: a dot then anything but a second dot);
 *   - only names are compared: no file is opened;
 *   - the walk is bounded in depth, entries read and time, and says which
 *     bound stopped it; it stops at once when the caller is interrupted (the
 *     `AbortSignal` `Effect.tryPromise` hands it, checked between entries),
 *     so a run cancelled mid-walk leaves no work behind.
 */

/** What the walk meets: a matching file, a subfolder past the depth bound, or a bound that stops it. */
type WalkEvent =
  | { readonly kind: 'match'; readonly match: SearchMatch }
  | { readonly kind: 'tooDeep' }
  | { readonly kind: 'stop'; readonly by: 'entries' | 'time' }

/** What every folder of one walk shares: the query, its bounds, and the entries read so far. */
interface WalkContext {
  readonly root: string
  readonly words: readonly string[]
  readonly types: ReadonlySet<string> | undefined
  readonly deadline: number
  readonly signal: AbortSignal
  readonly read: { entries: number }
}

/** A walk interrupted by its caller: thrown out of the walk, never answered. */
class WalkAborted extends Error {}

const relativeTo = (parent: string, name: string): string =>
  parent === '' ? name : `${parent}/${name}`

/** Whether `at` is a real folder still inside `root`: a folder swapped for a link since is skipped. */
const isInsideFolder = async (at: string, root: string): Promise<boolean> => {
  const stats = await lstat(at).catch(() => undefined)
  if (stats === undefined || !stats.isDirectory()) return false
  const real = await realpath(at).catch(() => undefined)
  return real !== undefined && isWithin(real, root)
}

/** Count one more entry read; the bound it passes, if any. Throws once the caller is gone. */
const boundPassed = (context: WalkContext): 'entries' | 'time' | undefined => {
  if (context.signal.aborted) throw new WalkAborted()
  context.read.entries += 1
  if (context.read.entries > SEARCH_MAX_ENTRIES) return 'entries'
  return Date.now() > context.deadline ? 'time' : undefined
}

/** The match for the file `name` in `at`, when it is still a plain file. */
const matchOf = async (
  at: string,
  name: string,
  path: string
): Promise<SearchMatch | undefined> => {
  const stats = await lstat(join(at, name)).catch(() => undefined)
  return stats?.isFile() === true
    ? { path, name, size: stats.size, modifiedAtMs: stats.mtimeMs }
    : undefined
}

/** The events of the folder at `at` (`relative` in the walked folder), depth first. */
async function* walkFolder(
  at: string,
  relative: string,
  depth: number,
  context: WalkContext
): AsyncGenerator<WalkEvent> {
  const directory = await opendir(at).catch(() => undefined)
  if (directory === undefined) return
  try {
    for await (const entry of directory) {
      const passed = boundPassed(context)
      if (passed !== undefined) {
        yield { kind: 'stop', by: passed }
        return
      }
      if (isHiddenName(entry.name) || entry.isSymbolicLink()) continue
      const path = relativeTo(relative, entry.name)
      if (entry.isDirectory()) {
        yield* walkSubfolder(join(at, entry.name), path, depth + 1, context)
      } else if (entry.isFile() && searchNameMatches(entry.name, context.words, context.types)) {
        const match = await matchOf(at, entry.name, path)
        if (match !== undefined) yield { kind: 'match', match }
      }
    }
  } finally {
    await directory.close().catch(() => undefined)
  }
}

/** A subfolder: walked when within the depth bound and still a real folder inside the root. */
async function* walkSubfolder(
  at: string,
  relative: string,
  depth: number,
  context: WalkContext
): AsyncGenerator<WalkEvent> {
  if (depth > SEARCH_MAX_DEPTH) {
    yield { kind: 'tooDeep' }
    return
  }
  if (await isInsideFolder(at, context.root)) yield* walkFolder(at, relative, depth, context)
}

/** The events of a walk, up to and including the first bound that stops it. */
async function* untilStopped(events: AsyncGenerator<WalkEvent>): AsyncGenerator<WalkEvent> {
  for await (const event of events) {
    yield event
    if (event.kind === 'stop') return
  }
}

/** The matches of a walk from `root`, and the bound that stopped it, if one did. */
const walk = async (
  root: string,
  query: ComputerSearchQuery,
  signal: AbortSignal
): Promise<{ readonly matches: readonly SearchMatch[]; readonly stoppedBy?: SearchStop }> => {
  const context: WalkContext = {
    root,
    words: searchWords(query.query),
    types: searchFileTypes(query.fileTypes),
    deadline: Date.now() + SEARCH_MAX_MS,
    signal,
    read: { entries: 0 },
  }
  const events = await Array.fromAsync(untilStopped(walkFolder(root, '', 0, context)))
  const matches = events.flatMap((event) => (event.kind === 'match' ? [event.match] : []))
  const stop = events.find((event) => event.kind === 'stop')
  if (stop?.kind === 'stop') return { matches, stoppedBy: stop.by }
  return events.some((event) => event.kind === 'tooDeep')
    ? { matches, stoppedBy: 'depth' }
    : { matches }
}

/** Search the folder `query` names, through the folders `binding` binds now. */
export const searchFolder = (
  binding: FolderBinding,
  query: ComputerSearchQuery
): Effect.Effect<SearchAnswer, ComputerFailure> =>
  Effect.gen(function* () {
    const root = yield* checkFolder(binding, query.folder)
    const found = yield* Effect.tryPromise({
      try: (signal) => walk(root, query, signal),
      catch: fsFailure(query.folder, ''),
    })
    return searchAnswer(found.matches, found.stoppedBy)
  }).pipe(Effect.withSpan('computer.files.search'))
