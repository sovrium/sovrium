/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The app as an edit operation reads it, in one read: its whole configuration,
 * and, when it is kept in several files, the one text they stand for with the
 * way back to each of them (`ref-text-write-back.ts`).
 */

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { detectFormat } from '@/domain/kernel/config-parsing/format-detection'
import {
  assembleTexts,
  type AssembledConfig,
} from '@/domain/kernel/config-parsing/ref-text-write-back'
import { sameTree } from '@/domain/kernel/config-parsing/ref-tree-compare'
import { landingPathOf } from '@/infrastructure/config/shared-folders'
import { inAppEnv } from './app-prelude-record-counts'
import { graphEnvOf, loadConfigGraph, type LoadedMcpGraph } from './mcp-config-graph'
import { refAdmission, RefNotAdmitted, refsLeftOut } from './mcp-config-write-guards'
import type { ConfigWriteContext } from './mcp-config-write'
import type { ConfigEditSnapshot } from '@/application/ports/services/config-edit-workspace'
import type { ConfigGraphOverlay, ConfigRefAdmission } from '@/infrastructure/config'

const digest = (content: string): string =>
  createHash('sha256').update(content, 'utf-8').digest('hex')

/** The text of each file of a graph, by the path the config names it by; none when one is gone. */
const textsOf = async (
  graph: LoadedMcpGraph,
  overlay: ConfigGraphOverlay | undefined
): Promise<ReadonlyMap<string, string> | undefined> => {
  const [root] = graph.files
  const read = await Promise.all(
    graph.files.map(async (file) => {
      // The root's are the bytes the graph was read from.
      if (file === root) return graph.rootText
      const instead = overlay?.(file, await landingPathOf(file))
      return instead ?? readFile(file, 'utf-8').catch(() => undefined)
    })
  )
  return read.includes(undefined)
    ? undefined
    : new Map(graph.files.map((file, index) => [file, read[index] ?? ''] as const))
}

/**
 * How a `$ref` names a file of the graph. One file the config spells two ways
 * is one file: the first spelling stands for both, so a change to it is judged
 * in every place that shows it.
 */
const targetIn = async (files: readonly string[]) => {
  const landings = await Promise.all(files.map(landingPathOf))
  const spelledFirst = new Map(
    files.map((file, index) => [file, files[landings.indexOf(landings[index] ?? '')] ?? file])
  )
  return (from: string, ref: string): string => {
    const named = resolve(dirname(from), ref)
    return spelledFirst.get(named) ?? named
  }
}

/**
 * The one text of an app in several files, or `undefined` for an app in one
 * file, and for one whose files changed while they were read. `whole` is false
 * when a `$ref` was left out: the text then keeps it as it is written. `overlay`
 * is the one `graph` was read with, when one stood in for some of its files.
 */
export const assembledOf = async (
  graph: LoadedMcpGraph,
  whole: boolean,
  overlay?: ConfigGraphOverlay
): Promise<AssembledConfig | undefined> => {
  const [root] = graph.files
  if (root === undefined || graph.files.length < 2) return undefined
  const texts = await textsOf(graph, overlay)
  if (texts === undefined) return undefined
  const assembled = assembleTexts(root, texts, await targetIn(graph.files))
  if (assembled === undefined || (whole && !sameTree(assembled.tree, graph.parsed)))
    return undefined
  return assembled
}

/**
 * The graph as it is on disk. A `$ref` to a protected location is left out of
 * what an operation reads and names, and kept beside it, for the decode alone,
 * so the operation that removes it still has an app to check its change against.
 */
export const readSnapshot = async (
  context: Readonly<ConfigWriteContext>
): Promise<ConfigEditSnapshot> => {
  const { projectDir, configPath, env: appEnv } = await inAppEnv(context)
  const editable = detectFormat(configPath) === 'yaml'
  const load = async (admitRef?: ConfigRefAdmission) =>
    loadConfigGraph(configPath, undefined, graphEnvOf(context), admitRef)
  const snapshotOf = async (graph: LoadedMcpGraph, whole: boolean): Promise<ConfigEditSnapshot> => {
    const assembled = editable ? await assembledOf(graph, whole) : undefined
    return {
      rootText: graph.rootText,
      sha256: digest(graph.rootText),
      parsed: graph.parsed,
      refSources: graph.refSources,
      editable,
      ...(assembled === undefined ? {} : { assembled }),
    }
  }
  const admit = refAdmission(projectDir, appEnv)
  const graph = await load(admit).catch((error: unknown) => {
    if (error instanceof RefNotAdmitted) return undefined
    throw error
  })
  if (graph !== undefined) return snapshotOf(graph, true)
  const leftOut = new Set<string>()
  const readable = await load(refsLeftOut(admit, (path) => leftOut.add(path)))
  const whole = await load().catch(() => undefined)
  return {
    ...(await snapshotOf(readable, false)),
    // Its positions are no longer the root's: a source named by position would be another's.
    refSources: new Map(),
    ...(leftOut.size > 0 ? { leftOut: [...leftOut] } : {}),
    ...(whole?.rootText === readable.rootText ? { whole: whole.parsed } : {}),
  }
}
