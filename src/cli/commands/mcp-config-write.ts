/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The eight-bound write pipeline of [internal ref] A8 surface 10 — the I/O half of the
 * four stdio config tools.
 *
 * `src/application/use-cases/config/config-mcp-tools.ts` owns the tool
 * DEFINITIONS and the dispatch, and may perform no I/O; everything here opens a
 * file, a `$ref` graph, a snapshot directory or a database, so everything here
 * arrives there injected as {@link ConfigWriteOperations}.
 *
 * ### The gauntlet, and why it runs in this order
 *
 * Every write takes the same ordered path, and each step's refusal names what it
 * refused and why. The cheap structural refusals come first, and the ones that
 * open a database come last — an AI that mistyped a path should not wait on a
 * migration planner to be told so.
 *
 * 1. **The path jail** — inside the project directory, `.yaml`/`.yml`/`.json`
 * only, no symlink, never `.git/` `[internal ref]` `.env*` the data directory or
 *    `.sovrium-template.json`, judged on the file the path opens
 *    (`mcp-config-write-guards.ts`); and no second root config beside the
 *    current one (`mcp-config-write-root.ts`).
 * 2. **`expectedSha`** — the caller states the digest of the bytes it based its
 *    edit on. This is the bound that makes concurrent human editing SAFE rather
 *    than lucky: without it, an operator saving in their own editor loses the
 *    save to whatever the AI was holding. The project's write lock holds from
 *    this check to the rename (`mcp-config-write-lock.ts`).
 * 3. **Decode before write** — the candidate is overlaid in memory onto the
 *    resolved graph and the WHOLE app is decoded. An invalid config never
 *    reaches the disk; the findings come back instead.
 * 4. **No `$ref` out of the jail, nor into a protected location** — asked by the
 *    resolver before the file is read, so such a candidate throws during step 3.
 * 5. **Migration pre-flight** — only where a server is actually running. A
 *    change the live database would refuse is refused BEFORE the file changes,
 *    rather than after the server has already stopped trying to apply it.
 * 6. **The person's decisions** — `acknowledgeDataLoss` is required when the
 *    candidate introduces `allowDestructive: true`, or removes a field from a
 *    table carrying it (`mcp-config-write-consent.ts`); a candidate opening
 *    existing records to anyone is held whatever the arguments
 *    (`mcp-config-write-hold.ts`). This module never sets either itself.
 * 7. **Implicit field ids** — a mid-array insert into a table whose ids are
 *    positional renumbers every field after it.
 * 8. **Snapshot, then an atomic write** — the PRE-write state is recorded so
 *    `_config_undo` has somewhere to go, and the bytes land via temp + rename,
 *    which the config watcher treats as a change.
 *
 * @see [internal ref] (A8)
 */

import { createHash } from 'node:crypto'
import { basename, dirname, relative, resolve } from 'node:path'
import { servedConfigToolName } from '@/application/use-cases/config/config-mcp-tools'
import { landingPathOf } from '@/infrastructure/config/shared-folders'
import { copyBeforeDrop, restoreWithData } from './app-prelude-dropped-data'
import { inAppEnv } from './app-prelude-record-counts'
import { findRestorableSnapshot, snapshotOverlay } from './config-history-undo'
import { historyDir, snapshotConfigGraphIfChanged } from './config-snapshot-history'
import { belongsToAnotherAccount } from './history-restore-write'
import { loadConfigGraph, rootConfigAlone } from './mcp-config-graph'
import * as sharedFolders from './mcp-config-shared-folders'
import { heldAssetRefusal } from './mcp-config-write-assets'
import { writeAtomically } from './mcp-config-write-atomic'
import { postDecodeRefusal, preflightRefusal, refusal } from './mcp-config-write-boot-checks'
import {
  fieldIdShiftRefusal,
  isTargetRefusal,
  locateInProject,
  openedTarget,
  refAdmission,
  RefNotAdmitted,
  refsLeftOut,
  refuseProtectedOrNonConfig,
  refuseSymlink,
} from './mcp-config-write-guards'
import { holdOf } from './mcp-config-write-hold'
import { lockedOr } from './mcp-config-write-lock'
import { secondRootRefusal } from './mcp-config-write-root'
import { candidateOverlay } from './mcp-config-write-target'
import type { RestorableSnapshot } from './config-history-undo'
import type { LoadedMcpGraph } from './mcp-config-graph'
import type { LocatedTarget } from './mcp-config-write-guards'
import type {
  ConfigFileEntry,
  ConfigToolOutcome,
  ConfigWriteOperations,
  ConfigWriteRequest,
} from '@/application/use-cases/config/config-mcp-tool-call'
import type { ConfigGraphOverlay } from '@/infrastructure/config'

/** What the stdio verb knows and this module needs. */
export interface ConfigWriteContext {
  /** Namespaces the tool names the reload hint points at. */
  readonly appName: string
  /** The jail. Always a directory somebody named on purpose — see `mcp.ts`. */
  readonly projectDir: string
  /** The config graph's root file, inside {@link projectDir}. */
  readonly configPath: string
  /** The caller's environment, over the project's `.env`; the process's when absent. */
  readonly env?: Readonly<Record<string, string | undefined>> | undefined
}

// ---------------------------------------------------------------------------
// Small shared pieces
// ---------------------------------------------------------------------------

const digest = (content: string): string =>
  createHash('sha256').update(content, 'utf-8').digest('hex')

const refusalOf = (message: string | undefined): ConfigToolOutcome | undefined =>
  message === undefined ? undefined : refusal(message)

const readOrEmpty = async (path: string): Promise<string> =>
  Bun.file(path)
    .text()
    .catch(() => '')

const describe = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const envOf = (context: Readonly<ConfigWriteContext>) => context.env ?? process.env

/** Bound 1, in the order the guards module explains; the answer is the file really opened. */
const locateReadable = async (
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

const isRefusal = (value: LocatedTarget | ConfigToolOutcome): value is ConfigToolOutcome =>
  'kind' in value

/** A file a write may replace: one it may read, and no second root config of the project. */
const locateWritable = async (
  context: Readonly<ConfigWriteContext>,
  path: string
): Promise<LocatedTarget | ConfigToolOutcome> => {
  const located = await locateReadable(context, path)
  if (isRefusal(located)) return located
  return refusalOf(await secondRootRefusal(context.configPath, located)) ?? located
}

// ---------------------------------------------------------------------------
// The two readers
// ---------------------------------------------------------------------------

/**
 * Every file of the graph, or the root alone when the graph will not load: a
 * config that no longer resolves is exactly the state an AI is asked to repair,
 * and an empty listing would leave it no file to read and no name to write.
 * A file in a protected location is left out, with what it points at.
 */
const graphFiles = async (context: Readonly<ConfigWriteContext>): Promise<ReadonlyArray<string>> =>
  loadConfigGraph(
    context.configPath,
    undefined,
    context.env,
    refsLeftOut(refAdmission(context.projectDir, envOf(context)))
  )
    .then((graph) => graph.files)
    .catch(async () => rootConfigAlone(context.configPath, envOf(context)))

const listConfigFiles = async (
  context: Readonly<ConfigWriteContext>
): Promise<ReadonlyArray<ConfigFileEntry>> => {
  const files = await graphFiles(context)
  const roots = await sharedFolders.listedSharedRoots(context.configPath, envOf(context))
  const admitRef = refAdmission(context.projectDir, envOf(context))
  const entries = await Promise.all(
    files.map(async (file): Promise<ReadonlyArray<ConfigFileEntry>> => {
      // The root, or a module a `.ts` root imports, may sit in a protected location too.
      if (!(await sharedFolders.admittedBy(admitRef, roots, file))) return []
      const content = await Bun.file(file)
        .text()
        .catch(() => undefined)
      if (content === undefined) return []
      return [
        {
          // PROJECT-RELATIVE: an absolute path would leak the operator's home.
          path: relative(context.projectDir, file),
          sha256: digest(content),
          bytes: Buffer.byteLength(content, 'utf-8'),
          ...(await sharedFolders.readOnlyMark(context.projectDir, roots, file)),
        },
      ]
    })
  )
  return entries.flat()
}

const readConfigFile = async (
  context: Readonly<ConfigWriteContext>,
  path: string
): Promise<ConfigToolOutcome> => {
  const located = await locateReadable(context, path)
  if (isRefusal(located)) return located
  const content = await Bun.file(located.absolutePath)
    .text()
    .catch(() => undefined)
  if (content === undefined) {
    return refusal(
      `Refused: ${located.relativePath} could not be read. Call \`_config_list_files\` for the ` +
        `files this config is actually made of.`
    )
  }
  return {
    kind: 'result',
    payload: { path: located.relativePath, content, sha256: digest(content) },
  }
}

// ---------------------------------------------------------------------------
// Bound 2 — the lost-update guard
// ---------------------------------------------------------------------------

const refuseStaleSha = (
  target: Readonly<LocatedTarget>,
  current: string,
  expectedSha: string
): ConfigToolOutcome | undefined => {
  const actual = digest(current)
  if (actual === expectedSha.trim().toLowerCase()) return undefined
  return refusal(
    `Refused: ${target.relativePath} has changed on disk since it was read. Its sha256 is now ` +
      `${actual}, and this write carried ${expectedSha}. Someone — possibly the operator, in ` +
      `their own editor — saved over it. Re-read the file with \`_config_read_file\` and apply ` +
      `the edit to the bytes it returns.`
  )
}

// ---------------------------------------------------------------------------
// Bounds 3 to 7 — everything decided before a byte moves
// ---------------------------------------------------------------------------

/** The verdict on a candidate, plus the graph a snapshot would record. */
interface Judgement {
  readonly refusal?: ConfigToolOutcome
  /** What `sovrium validate` warns about in an accepted candidate, `_config_validate`'s list. */
  readonly notices?: readonly string[]
  /**
   * The graph as it stands on disk, when it loaded. Absent when the config is
   * currently broken: nothing coherent to snapshot or to diff against. The write
   * still goes ahead, since refusing to repair a broken config would be the worst
   * possible moment to withhold the tool.
   */
  readonly before?: LoadedMcpGraph | undefined
}

/** Judge the app as it would read with `overlay`'s bytes in place: a write, or an undo. */
const judgeCandidate = async (
  context: Readonly<ConfigWriteContext>,
  overlay: ConfigGraphOverlay,
  request: Readonly<Pick<ConfigWriteRequest, 'expectedSha' | 'content' | 'acknowledgeDataLoss'>>
): Promise<Judgement> => {
  const before = await loadConfigGraph(context.configPath, undefined, context.env).catch(
    () => undefined
  )

  // Bound 4 arrives here: a `$ref` it refuses throws, and is reported verbatim.
  const admitRef = refAdmission(context.projectDir, envOf(context))
  const candidate = await loadConfigGraph(context.configPath, overlay, context.env, admitRef).catch(
    (error: unknown) => ({
      failure: error instanceof RefNotAdmitted ? error.message : `Refused: ${describe(error)}`,
    })
  )
  if ('failure' in candidate) return { refusal: refusal(candidate.failure), before }

  const { decodeAppConfigObject } = await import('@/application/use-cases/config/decode-app-config')
  const decoded = decodeAppConfigObject(candidate.parsed, { refSources: candidate.refSources })
  if (!decoded.valid) {
    return {
      refusal: refusal(
        `Refused: the candidate does not decode as part of this app — ` +
          `${decoded.errors[0] ?? 'see findings'}`,
        { findings: decoded.findings }
      ),
      before,
    }
  }

  const project = { configPath: context.configPath, env: envOf(context) }
  const blocked =
    // Before the sweeps below, which read every asset.
    refusalOf(await heldAssetRefusal(project, before, candidate)) ??
    (await postDecodeRefusal(decoded, candidate.refSources)) ??
    (await preflightRefusal(decoded.app, decoded.authoredTableIds, envOf(context))) ??
    // Bound 6, and opening records to anyone: the person's decision (`mcp-config-write-hold.ts`).
    (await holdOf(context, request, {
      before,
      candidate: decoded,
      candidateParsed: candidate.parsed,
    })) ??
    refusalOf(fieldIdShiftRefusal(before?.parsed, candidate.parsed))

  if (blocked !== undefined) return { refusal: blocked, before }
  const { validateNoticeList } = await import('./validate')
  return { before, notices: await validateNoticeList(decoded, context.configPath) }
}

// ---------------------------------------------------------------------------
// Bound 8 — the snapshot and the write
// ---------------------------------------------------------------------------

const writeConfigFile = async (
  context: Readonly<ConfigWriteContext>,
  request: Readonly<ConfigWriteRequest>
): Promise<ConfigToolOutcome> => {
  const shared = await sharedFolders.sharedFoldersWriteRefusal(context, request)
  if (shared !== undefined) return refusal(shared)
  const located = await locateWritable(context, request.path)
  if (isRefusal(located)) return located
  const stale = refuseStaleSha(
    located,
    await readOrEmpty(located.absolutePath),
    request.expectedSha
  )
  if (stale !== undefined) return stale

  if (await belongsToAnotherAccount(located.absolutePath)) {
    return refusal(
      `Refused: the write would replace ${located.relativePath}, which belongs to another account. Nothing was written.`
    )
  }
  const overlay = await candidateOverlay(located.absolutePath, request.content)
  const judged = await judgeCandidate(context, overlay, request)
  if (judged.refusal !== undefined) return judged.refusal
  // BEFORE the rename: the snapshot holds the bytes this write replaces.
  const snapshot =
    judged.before === undefined
      ? undefined
      : await snapshotConfigGraphIfChanged(
          context.configPath,
          judged.before.files,
          { source: 'before-write' },
          { dir: historyDir(envOf(context)) }
        )

  await copyBeforeDrop(context, overlay, request)
  const stopped = await writeAtomically(located, request.content)
  if (stopped !== undefined) return refusal(stopped)

  return {
    kind: 'result',
    payload: {
      path: located.relativePath,
      // The `expectedSha` of the caller's NEXT write: what makes bound 2 usable.
      sha256: digest(request.content),
      ...(snapshot === undefined ? {} : { snapshot }),
      notices: judged.notices ?? [],
      // `seq` and `lastReload`, NOT `configHash`, which hashes the ROOT file alone
      // (`reload-server.ts`), so a partial's edit leaves it identical.
      reloadHint:
        `The bytes are on disk. Whether a running instance TOOK them is a separate question: ` +
        `call \`${servedConfigToolName(context.appName, 'status')}\` and watch \`seq\` advance while ` +
        `\`lastReload\` reports the verdict, or run an instance that reloads on save: ` +
        `\`sovrium dev\` (fresh seed data) or \`sovrium start --watch\`.`,
    },
  }
}

// ---------------------------------------------------------------------------
// Undo
// ---------------------------------------------------------------------------

/** Why a file `snapshot` holds may not be put back: the refusal a write of it would meet. */
const heldFileRefusal = async (
  context: Readonly<ConfigWriteContext>,
  rootDir: string,
  snapshot: Readonly<RestorableSnapshot>
): Promise<string | undefined> => {
  for (const file of snapshot.held) {
    const held = locateInProject(context.projectDir, resolve(rootDir, file))
    const opened = isTargetRefusal(held) ? held : await openedTarget(held, envOf(context))
    if (isTargetRefusal(opened)) return opened.refused
    // One already as the snapshot has it is not written, so it adds no root config.
    const second = snapshot.files.includes(file)
      ? await secondRootRefusal(context.configPath, opened)
      : undefined
    if (second !== undefined) return second
  }
  return undefined
}

const undoLastWrite = async (context: Readonly<ConfigWriteContext>): Promise<ConfigToolOutcome> => {
  const rootDir = dirname(resolve(context.configPath))
  const snapshot = await findRestorableSnapshot(
    rootDir,
    basename(context.configPath),
    historyDir(envOf(context))
  )
  if (snapshot === undefined) {
    return refusal(
      `Nothing to undo: no snapshot in the history differs from what is on disk. The config is ` +
        `already the most recent state this project recorded.`
    )
  }

  if (snapshot.refusal !== undefined) return refusal(snapshot.refusal)
  // Every file it holds, then the restored app, meet every bound a write does.
  const held = await heldFileRefusal(context, rootDir, snapshot)
  if (held !== undefined) return refusal(held)
  const restored = await snapshotOverlay(rootDir, snapshot)
  const rootPath = resolve(context.configPath)
  const rootNow = await readOrEmpty(rootPath)
  const content = restored(rootPath, await landingPathOf(rootPath)) ?? rootNow
  const request = { expectedSha: digest(rootNow), content, acknowledgeDataLoss: false }
  const judged = await judgeCandidate(context, restored, request)
  if (judged.refusal !== undefined) return judged.refusal
  const undone = await restoreWithData(context, rootDir, snapshot)
  if (typeof undone === 'string') return refusal(undone)
  return { kind: 'result', payload: undone }
}

// ---------------------------------------------------------------------------

/**
 * Bind the four operations to one project.
 *
 * Called from `src/cli/commands/mcp.ts` and nowhere else, and only when
 * `MCP_CONFIG_WRITE` is set AND the project directory was named explicitly.
 *
 * @public
 */
export const buildConfigWriteOperations = (
  context: Readonly<ConfigWriteContext>
): ConfigWriteOperations => ({
  listFiles: async () => listConfigFiles(await inAppEnv(context)),
  readFile: async (path) => readConfigFile(await inAppEnv(context), path),
  // Under the project's write lock: the digest check and the rename are one step.
  writeFile: async (request) =>
    lockedOr(
      context.configPath,
      async () => writeConfigFile(await inAppEnv(context), request),
      refusal
    ),
  undo: async () =>
    lockedOr(context.configPath, async () => undoLastWrite(await inAppEnv(context)), refusal),
})
