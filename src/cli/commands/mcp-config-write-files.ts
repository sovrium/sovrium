/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One guarded write, of one file or of a set of them (files created, changed,
 * taken away): the pipeline whose bounds `mcp-config-write.ts` lists.
 *
 * Each file meets the bounds that judge a file (the path jail, its owner, the
 * digest it was read at). The whole set then meets the ones that judge the
 * app, as one candidate: one decode, one migration pre-flight, one question to
 * the person, one snapshot. All of the files are written, or none is, so the
 * app is never left half changed. A file is taken away only once a version of
 * the history holds it: when none does, it is left where it is.
 */

import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { dirname, relative, resolve, sep } from 'node:path'
import { landingPathOf } from '@/infrastructure/config/shared-folders'
import { copyBeforeLoss } from './app-prelude-dropped-data'
import { inAppEnv } from './app-prelude-record-counts'
import { readGraphFiles } from './config-history-copy'
import { madeAfter } from './config-history-made'
import {
  historyDir,
  listVersionNames,
  snapshotConfigGraphIfChanged,
  versionHolds,
} from './config-snapshot-history'
import { belongsToAnotherAccount, DestinationRefused } from './history-restore-write'
import { sharedFoldersWriteRefusal } from './mcp-config-shared-folders'
import { destinationRefusal, requireSamePlace, writeAtomically } from './mcp-config-write-atomic'
import { refusal } from './mcp-config-write-boot-checks'
import { CommitFailed, commitWrites, inLandingOrder } from './mcp-config-write-commit'
import {
  isTargetRefusal,
  locateInProject,
  openedTarget,
  refuseProtectedOrNonConfig,
  refuseSymlink,
  type LocatedTarget,
} from './mcp-config-write-guards'
import { judgeCandidate, type Judgement } from './mcp-config-write-judge'
import { lockedOr } from './mcp-config-write-lock'
import { fromRootFolder, keepMadeFiles, madeFilesIn } from './mcp-config-write-made'
import { plannedText, type PlannedFile } from './mcp-config-write-plan'
import { secondRootRefusal } from './mcp-config-write-root'
import { candidateOverlayOf } from './mcp-config-write-target'
import type { MadeFiles } from './config-history-versions'
import type { ConfigWriteContext } from './mcp-config-write'
import type { ConfigToolOutcome } from '@/application/use-cases/config/config-mcp-tool-call'
import type { ConfigGraphOverlay } from '@/infrastructure/config'

/**
 * One file of a write, by its path from the project as the config names it:
 * what it is to hold (nothing to take it away), and the digest it was read at
 * (nothing to create it where nothing stands).
 */
export type FileCandidate = PlannedFile

/** A change to the config: every file it creates, changes or takes away. */
export interface FilesWriteRequest {
  readonly files: readonly FileCandidate[]
  readonly acknowledgeDataLoss?: boolean | undefined
  /** The files requests created, by path as `files` are, when the write puts an earlier state back. */
  readonly made?: MadeFiles | undefined
}

/** What came of a write: its files, or the refusal or hold it met, and the file that met it. */
export type FilesWritten =
  | {
      readonly kind: 'stopped'
      readonly outcome: ConfigToolOutcome
      /** The file that may not be written, when the refusal is about one. */
      readonly path?: string
    }
  | {
      readonly kind: 'written'
      readonly files: readonly LocatedTarget[]
      readonly snapshot: string | undefined
      readonly notices: readonly string[]
      /** The app as it was before, resolved; none when it did not load. */
      readonly appBefore: unknown
      /** The files requests had created before this write. */
      readonly madeBefore: MadeFiles
    }

type Stopped = Extract<FilesWritten, { kind: 'stopped' }>

const digest = (content: string): string =>
  createHash('sha256').update(content, 'utf-8').digest('hex')

const envOf = (context: Readonly<ConfigWriteContext>) => context.env ?? process.env

/** Bound 1, in the order the guards module explains; the answer is the file really opened. */
export const locateReadable = async (
  context: Readonly<ConfigWriteContext>,
  path: string
): Promise<LocatedTarget | ConfigToolOutcome> => {
  const located = locateInProject(context.projectDir, path)
  if (isTargetRefusal(located)) return refusal(located.refused)
  const opened =
    refuseProtectedOrNonConfig(located, envOf(context)) ??
    (await refuseSymlink(located)) ??
    (await openedTarget(located, envOf(context)))
  return isTargetRefusal(opened) ? refusal(opened.refused) : opened
}

export const isRefusal = (value: LocatedTarget | ConfigToolOutcome): value is ConfigToolOutcome =>
  'kind' in value

/** A file a write may replace: one it may read, and no second root config of the project. */
const locateWritable = async (
  context: Readonly<ConfigWriteContext>,
  path: string
): Promise<LocatedTarget | ConfigToolOutcome> => {
  const located = await locateReadable(context, path)
  if (isRefusal(located)) return located
  const second = await secondRootRefusal(context.configPath, located)
  return second === undefined ? located : refusal(second)
}

/** Bound 2: the bytes a change was based on are still the file's, read with its mark or without. */
const refuseStaleSha = (
  target: Readonly<LocatedTarget>,
  current: string,
  expectedSha: string
): ConfigToolOutcome | undefined => {
  const expected = expectedSha.trim().toLowerCase()
  const actual = digest(current.replace(/^\uFEFF/, ''))
  if (actual === expected || digest(current) === expected) return undefined
  return refusal(
    `Refused: ${target.relativePath} has changed on disk since it was read. Its sha256 is now ` +
      `${actual}, and this write carried ${expectedSha}. Someone — possibly the operator, in ` +
      `their own editor — saved over it. Re-read the file with \`_config_read_file\` and apply ` +
      `the edit to the bytes it returns.`
  )
}

/** One file of a write that passed every bound judging a file, and what it holds now. */
interface JudgedFile {
  readonly located: LocatedTarget
  readonly content: string | undefined
  readonly before: string | undefined
  /** Whether a request creates it, rather than a caller that wrote the file itself. */
  readonly creates: boolean
}

/** Bound 2 of a file to be created: nothing stands in its place. */
const refuseTakenPlace = async (
  target: Readonly<LocatedTarget>
): Promise<ConfigToolOutcome | undefined> => {
  const found = await lstat(target.absolutePath).catch(() => undefined)
  return found === undefined
    ? undefined
    : refusal(
        `Refused: ${target.relativePath} has been put there since the app was read. Nothing was written.`
      )
}

/** Bounds 1 and 2 on one file. */
const judgeFile = async (
  context: Readonly<ConfigWriteContext>,
  file: FileCandidate
): Promise<JudgedFile | ConfigToolOutcome> => {
  const { path, content, expectedSha } = file
  const shared = await sharedFoldersWriteRefusal(context, { path, content: content ?? '' })
  if (shared !== undefined) return refusal(shared)
  const located = await locateWritable(context, path)
  if (isRefusal(located)) return located
  const before = await readFile(located.absolutePath, 'utf-8').catch(() => undefined)
  const stale =
    expectedSha === undefined
      ? await refuseTakenPlace(located)
      : refuseStaleSha(located, before ?? '', expectedSha)
  if (stale !== undefined) return stale
  if (await belongsToAnotherAccount(located.absolutePath))
    return refusal(
      `Refused: the write would replace ${located.relativePath}, which belongs to another account. Nothing was written.`
    )
  return { located, content, before, creates: expectedSha === undefined && content !== undefined }
}

/**
 * Whether the app may take the file at `path` away: one of its own, reached
 * through no link, in no shared folder, of this account. One that is not stays
 * where it is, the change made without it.
 */
export const mayTakeAway = async (
  given: Readonly<ConfigWriteContext>,
  path: string
): Promise<boolean> => {
  const context = await inAppEnv(given)
  if ((await sharedFoldersWriteRefusal(context, { path, content: '' })) !== undefined) return false
  const located = await locateReadable(context, path)
  return !isRefusal(located) && !(await belongsToAnotherAccount(located.absolutePath))
}

/** A write every bound before the last one has let through, or its refusal. */
type JudgedWrite =
  | Stopped
  | {
      readonly kind: 'allowed'
      readonly files: readonly JudgedFile[]
      readonly overlay: ConfigGraphOverlay
      readonly judged: Judgement
    }

const judgeFiles = async (
  context: Readonly<ConfigWriteContext>,
  request: FilesWriteRequest
): Promise<readonly JudgedFile[] | Stopped> => {
  let judged: readonly JudgedFile[] = []
  // One after the other: the first refusal is the one answered.
  for (const file of request.files) {
    const verdict = await judgeFile(context, file)
    if ('kind' in verdict) return { kind: 'stopped', outcome: verdict, path: file.path }
    judged = [...judged, verdict]
  }
  return judged
}

/** Bounds 1 to 7 on one write: nothing is written, whatever the answer. */
const judgeWrite = async (
  context: Readonly<ConfigWriteContext>,
  request: FilesWriteRequest
): Promise<JudgedWrite> => {
  const files = await judgeFiles(context, request)
  if ('kind' in files) return files
  const overlay = await candidateOverlayOf(
    // One taken away has no bytes to stand in: nothing of the candidate names it.
    files.flatMap(({ located, content }) =>
      content === undefined ? [] : [{ target: located.absolutePath, content }]
    )
  )
  const judged = await judgeCandidate(context, overlay, {
    plan: plannedText(request.files),
    acknowledgeDataLoss: request.acknowledgeDataLoss,
    putsBack: request.made !== undefined,
  })
  return judged.refusal === undefined
    ? { kind: 'allowed', files, overlay, judged }
    : { kind: 'stopped', outcome: judged.refusal }
}

/**
 * What the writer would answer `request` with instead of writing it: a refusal
 * or a hold, or nothing when it would be written. Asked before a person is, so
 * a yes is only ever asked for a change that can be made.
 */
export const answerInsteadOfWriting = async (
  context: Readonly<ConfigWriteContext>,
  request: FilesWriteRequest
): Promise<Stopped | undefined> => {
  const verdict = await judgeWrite(await inAppEnv(context), request)
  return verdict.kind === 'stopped' ? verdict : undefined
}

/** Write the files of a judged change, all or none; the refusal when one stopped it. */
const commit = async (files: readonly JudgedFile[], root: string): Promise<string | undefined> => {
  const [only] = files
  if (files.length === 1 && only?.content !== undefined)
    return writeAtomically(only.located, only.content)
  const locatedAt = new Map(files.map(({ located }) => [located.absolutePath, located] as const))
  const writes = files.map(({ located, content, before }) => ({
    path: located.absolutePath,
    before,
    after: content,
  }))
  try {
    await commitWrites(inLandingOrder(writes, root), {
      projectDir: only?.located.projectDir,
      beforeEach: async ({ path }) => {
        const located = locatedAt.get(path)
        if (located !== undefined) await requireSamePlace(located.projectDir, located.relativePath)
      },
    })
    return undefined
  } catch (error) {
    if (error instanceof CommitFailed && error.cause instanceof DestinationRefused)
      return destinationRefusal(error.cause)
    throw error
  }
}

/** Record the version `files` replace, unless the newest holds it: the graph's files, and every other one of them. */
const snapshotBefore = async (
  context: Readonly<ConfigWriteContext>,
  graph: readonly string[],
  files: readonly JudgedFile[]
): Promise<string | undefined> => {
  const known = new Set(await Promise.all(graph.map(async (file) => landingPathOf(file))))
  const others = files.flatMap(({ located: { absolutePath }, before }) =>
    before === undefined || known.has(absolutePath) ? [] : [absolutePath]
  )
  return snapshotConfigGraphIfChanged(
    context.configPath,
    [...graph, ...others],
    { source: 'before-write' },
    { dir: historyDir(envOf(context)) }
  )
}

/** The files of a change, those to take away left out unless the newest version holds every one of them. */
const keptInHistory = async (
  context: Readonly<ConfigWriteContext>,
  files: readonly JudgedFile[]
): Promise<readonly JudgedFile[]> => {
  const gone = files.filter(({ content }) => content === undefined)
  if (gone.length === 0) return files
  const dir = historyDir(envOf(context))
  const newest = (await listVersionNames(dir)).at(-1)
  const graph = await readGraphFiles(
    context.configPath,
    gone.map(({ located }) => located.absolutePath)
  )
  const isHeld =
    newest !== undefined && graph.length === gone.length && (await versionHolds(newest, graph, dir))
  return isHeld ? files : files.filter(({ content }) => content !== undefined)
}

/** Record the files requests created once `files` have landed; answers the record as it was. */
const recordMade = async (
  context: Readonly<ConfigWriteContext>,
  files: readonly JudgedFile[],
  asked: MadeFiles | undefined
): Promise<MadeFiles> => {
  const rootDir = await landingPathOf(dirname(resolve(context.configPath)))
  const before = await madeFilesIn(context)
  const changes = files.map(({ located, content, creates }) => ({
    path: relative(rootDir, located.absolutePath).split(sep).join('/'),
    after: content,
    creates,
  }))
  await keepMadeFiles(
    context,
    asked === undefined ? madeAfter(before, changes, rootDir) : fromRootFolder(context, asked)
  )
  return before
}

/** Judge `request`, then snapshot and write it; the caller holds the project's write lock. */
const writeFiles = async (
  context: Readonly<ConfigWriteContext>,
  request: FilesWriteRequest
): Promise<FilesWritten> => {
  const verdict = await judgeWrite(context, request)
  if (verdict.kind === 'stopped') return verdict
  const { overlay, judged } = verdict
  // BEFORE the renames: the snapshot holds the bytes this write replaces or takes away.
  const snapshot =
    judged.before === undefined
      ? undefined
      : await snapshotBefore(context, judged.before.files, verdict.files)
  await copyBeforeLoss(context, overlay)
  const files = await keptInHistory(context, verdict.files)
  // Before they land too: the version a running app records on its reload names them.
  const madeBefore = await recordMade(context, files, request.made)
  const stopped = await commit(files, await landingPathOf(resolve(context.configPath))).catch(
    async (error: unknown) => {
      await keepMadeFiles(context, madeBefore)
      throw error
    }
  )
  if (stopped !== undefined) {
    await keepMadeFiles(context, madeBefore)
    return { kind: 'stopped', outcome: refusal(stopped) }
  }
  return {
    kind: 'written',
    files: files.map(({ located }) => located),
    snapshot,
    notices: judged.notices ?? [],
    appBefore: judged.before?.parsed,
    madeBefore,
  }
}

/**
 * Write every file of `request` as one change, or none, under the project's
 * write lock: the digest checks and the renames are one step.
 */
export const writeConfigFiles = async (
  context: Readonly<ConfigWriteContext>,
  request: FilesWriteRequest
): Promise<FilesWritten> =>
  lockedOr<FilesWritten>(
    context.configPath,
    async () => writeFiles(await inAppEnv(context), request),
    (message) => ({ kind: 'stopped', outcome: refusal(message) })
  )
