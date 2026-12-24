/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The app name a `sovrium mcp` session serves its config tools under.
 */

import { basename } from 'node:path'
import { detectFormat } from '@/domain/kernel/config-parsing/format-detection'
import { sharedReferenceMessage } from '@/domain/kernel/config-parsing/shared-reference-guard'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { appDatabaseEnv } from './app-prelude-record-counts'
import { rootNamesOf } from './mcp-apps-list'
import { loadConfigGraph } from './mcp-config-graph'
import { refAdmission } from './mcp-config-write-guards'

/**
 * The namespace tools fall back to when no config could be read.
 *
 * A directory holding no config is not a crash: the handshake and `tools/list`
 * still answer, and the tools report the missing config in their results. They
 * need SOME namespace to be named in, and an AI pointed at the wrong folder is
 * better served by four tools that explain the problem than by a protocol
 * error it has to catch.
 */
const FALLBACK_APP_NAME = 'sovrium'

/** How the refusal of a config that is not a tree opens, before the keys it names. */
const NOT_A_TREE = sharedReferenceMessage('').split('`')[0] ?? ''

/**
 * Why the config was not read, without a word of what its files hold: a parser
 * quotes the text it stopped at. Its message is the error itself for the root,
 * and the error's cause for a file the root points at.
 */
const reasonOf = (error: unknown, configPath: string): string => {
  const isCode = detectFormat(configPath) === 'typescript'
  const isError = error instanceof Error && !(error instanceof SyntaxError)
  if (isCode || !isError || error.message.startsWith(NOT_A_TREE)) {
    return `${basename(configPath)} does not load; run \`sovrium validate\` to see why`
  }
  if (error.cause === undefined) return error.message
  const quoted = error.cause instanceof Error ? error.cause.message : String(error.cause)
  return error.message.replace(quoted, '').replace(/[\s:]+$/, '')
}

/**
 * The app name the four tools are namespaced under, read once at startup. A
 * name kept in a protected location is not read, as in every other read.
 */
export const resolveAppName = async (
  configPath: string | undefined,
  projectDir: string
): Promise<string> => {
  if (configPath === undefined) return FALLBACK_APP_NAME
  try {
    const { decodeAppConfigObject } =
      await import('@/application/use-cases/config/decode-app-config')
    const admitRef = refAdmission(projectDir, await appDatabaseEnv(projectDir, process.env))
    const graph = await loadConfigGraph(configPath, undefined, undefined, admitRef)
    const decoded = decodeAppConfigObject(graph.parsed, { refSources: graph.refSources })
    if (decoded.valid) return decoded.app.name
    // An invalid config still has a name on the wire in almost every case —
    // the tools have to be namespaced under SOMETHING, and the name the author
    // typed is the one their client already has configured.
    const named = (graph.parsed as { readonly name?: unknown } | undefined)?.name
    return typeof named === 'string' && named.length > 0 ? named : FALLBACK_APP_NAME
  } catch (error) {
    printStderr(`[mcp] could not read the config: ${reasonOf(error, configPath)}`)
    // The graph did not load, but the root may still name the app: the AI
    // repairing a missing file keeps the tools it was configured with. The root
    // is read alone and judged inside the project, as the app list judges it.
    const { name } = await rootNamesOf(configPath, projectDir)
    return name ?? FALLBACK_APP_NAME
  }
}
