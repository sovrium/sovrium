/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The eight-bound write pipeline of ADR-022 A8 surface 10 — the I/O half of the
 * three stdio config tools. The write itself, of one file or of several as one
 * change, is `mcp-config-write-files.ts`.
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
 *    only, no symlink, never `.git/` `.claude/` `.env*` the data directory or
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
 * 5. **Migration pre-flight** — the app's own database, running or not. A
 *    change its records do not fit is refused BEFORE the file changes, rather
 *    than found out by an app that no longer starts.
 * 6. **The person's decisions** — `acknowledgeDataLoss` is required when the
 *    candidate introduces `allowDestructive: true`, or removes a field from a
 *    table carrying it (`mcp-config-write-consent.ts`); a candidate opening
 *    existing records to anyone is held whatever the arguments
 *    (`mcp-config-write-hold.ts`). This module never sets either itself.
 * 7. **Implicit field ids** — a mid-array insert into a table whose ids are
 *    positional renumbers every field after it.
 * 8. **Snapshot, then an atomic write** — the PRE-write state is recorded so
 *    `sovrium history restore` has somewhere to go back to, and the bytes land via temp + rename,
 *    which the config watcher treats as a change.
 *
 * @see docs/user-stories/as-developer/cli/commands/mcp-config-write.md
 * @see docs/architecture/decisions/022-admin-dashboard-operational-data-console.md (A8)
 */

import { createHash } from 'node:crypto'
import { relative } from 'node:path'
import { servedConfigToolName } from '@/application/use-cases/config/config-mcp-tools'
import { inAppEnv } from './app-prelude-record-counts'
import { hashConfigGraph } from './config-graph-hash'
import { graphEnvOf, loadConfigGraph, rootConfigAlone } from './mcp-config-graph'
import * as sharedFolders from './mcp-config-shared-folders'
import { refusal } from './mcp-config-write-boot-checks'
import { isRefusal, locateReadable, writeConfigFiles } from './mcp-config-write-files'
import { refAdmission, refsLeftOut } from './mcp-config-write-guards'
import { placementNote } from './mcp-config-write-placement-note'
import type { TakenByWrite } from './app-prelude-dropped-data'
import type {
  ConfigFileEntry,
  ConfigToolOutcome,
  ConfigWriteOperations,
  ConfigWriteRequest,
} from '@/application/use-cases/config/config-mcp-tool-call'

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
  /**
   * Set when nothing declared the project folder a boundary: a `$ref` that
   * leads out of it is read, as the app reads it once started, never written.
   */
  readonly readsBeyondProject?: true
  /**
   * Where a caller that can give values back keeps those a write takes, with
   * their number: called for every write, one that takes nothing included, and
   * waited for just before the files are written. Absent, none is copied.
   */
  readonly keepTaken?: ((taken: TakenByWrite) => Promise<void>) | undefined
}

// ---------------------------------------------------------------------------
// Small shared pieces
// ---------------------------------------------------------------------------

const digest = (content: string): string =>
  createHash('sha256').update(content, 'utf-8').digest('hex')

const envOf = (context: Readonly<ConfigWriteContext>) => context.env ?? process.env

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
// The write
// ---------------------------------------------------------------------------

const writeConfigFile = async (
  context: Readonly<ConfigWriteContext>,
  request: Readonly<ConfigWriteRequest>
): Promise<ConfigToolOutcome> => {
  const { acknowledgeDataLoss, ...file } = request
  const written = await writeConfigFiles(context, { files: [file], acknowledgeDataLoss })
  if (written.kind === 'stopped') return written.outcome
  const graphHash = await hashConfigGraph(context.configPath, { env: graphEnvOf(context) })
  const { snapshot, notices } = written
  const placement = await placementNote(context, file, written)
  return {
    kind: 'result',
    payload: {
      path: written.files[0]?.relativePath ?? request.path,
      // The `expectedSha` of the caller's NEXT write: what makes bound 2 usable.
      sha256: digest(request.content),
      // The version of the files this write left, as a reload names the one it read.
      graphHash,
      ...(snapshot === undefined ? {} : { snapshot }),
      notices,
      ...(placement === undefined ? {} : { placement }),
      // `lastReload.graphHash`, NOT `seq`, which the reload of an earlier save moves
      // too, nor `configHash`, which hashes the ROOT file alone (`reload-server.ts`),
      // so a partial's edit leaves it identical.
      reloadHint:
        `The bytes are on disk. Whether a running instance TOOK them is a separate question: ` +
        `call \`${servedConfigToolName(context.appName, 'status')}\` until \`lastReload.graphHash\` ` +
        `is the \`graphHash\` above. \`lastReload.outcome\` is then the verdict on this write; any ` +
        `other value is the reload of another save. When no instance reloads on save, run one that ` +
        `does: \`sovrium dev\` (fresh seed data) or \`sovrium start --watch\`.`,
    },
  }
}

// ---------------------------------------------------------------------------

/**
 * Bind the three operations to one project.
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
  writeFile: async (request) => writeConfigFile(context, request),
})
