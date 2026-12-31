/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium design-system import --write` into a config assembled from `$ref`
 * partials: every changed value written in the one file that holds it.
 *
 * ─── DECIDED BEFORE A BYTE IS WRITTEN ──────────────────────────────────────
 *
 * The change is carried from the resolved config back to each file's raw tree
 * (`ref-write-back.ts`), and every refusal is decided first: a file several
 * places include that they would write two ways, a node moved from one file
 * into another, a file outside the config's folder, a file that cannot be
 * rendered without re-laying out what the change does not reach. Then the
 * whole config is judged as `sovrium validate` judges it, each candidate
 * standing in for the file it replaces, and read back to prove it resolves to
 * exactly the change. A dry run runs all of it and writes nothing, so it
 * refuses in the same words.
 *
 * ─── WRITTEN AS ONE CHANGE ─────────────────────────────────────────────────
 *
 * What the config gains (a page, its first design) goes in a file of its own,
 * where the layout says (`config-parts-write.ts`), in the same change. The files
 * land through `mcp-config-write-commit.ts`, which every change of several
 * config files shares: all of them, or none.
 */

import { refuse } from '@/cli/commands/app-prelude'
import { landConfigWrites, overlayOf, planAddedParts } from '@/cli/commands/config-parts-write'
import { indented, judgeConfig } from '@/cli/commands/library/add-config'
import { isRecord, type Raw } from '@/domain/kernel/config-parsing/plain-object'
import {
  firstDifference,
  sameTree,
  treeKey,
  valueAt,
  type Pointer,
} from '@/domain/kernel/config-parsing/ref-tree-compare'
import {
  jsonPointerOf,
  reachableFiles,
  resolveTrees,
  rewriteGraph,
  settleVisits,
  type SharedConflict,
  type Visit,
} from '@/domain/kernel/config-parsing/ref-write-back'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { changedBytes } from './import-pages-write'
import { displayFile, isOutsideFolder, type ConfigFiles } from './import-ref-owners'
import { renderRefFile } from './import-ref-render'
import type { FileWrite } from '@/cli/commands/mcp-config-write-commit'

/** What one write-through asks. */
export interface WriteThrough {
  readonly config: ConfigFiles
  /** The config as it resolves today. */
  readonly old: unknown
  /** The config as it is to resolve, but for the parts it gains. */
  readonly next: unknown
  /** The config with the parts it gains, each written in the file the layout gives it. */
  readonly add: (app: Raw) => Raw
  /** Whether the place of a visit takes part in judging a shared file. */
  readonly counts: (position: Pointer) => boolean
  /** Boards of pages `--page` left out, judged only on files the change reaches. */
  readonly extraVisits?: readonly Visit[] | undefined
  /** How a position is named in a refusal: the page it lies on, say. */
  readonly placeOf: (position: Pointer) => string
  /** The refusal when the result does not validate, its findings appended. */
  readonly invalid: string
}

/** What a write-through came to: the files it writes, and its notes. */
export interface PlannedWrites {
  readonly writes: readonly FileWrite[]
  readonly notes: readonly string[]
}

const quoted = (value: unknown): string => JSON.stringify(value) ?? 'nothing'

/** The refusal of a file several places include and would write two ways. */
const conflictRefusal = (input: WriteThrough, conflict: SharedConflict): never => {
  const [first, second] = conflict.variants
  const at = firstDifference(first?.tree, second?.tree) ?? []
  const lines = conflict.variants.flatMap((variant) =>
    variant.positions.map(
      (position) =>
        `  ${input.placeOf(position)} draws ${jsonPointerOf(at) || 'the file'} as ${quoted(valueAt(variant.tree, at))}`
    )
  )
  return refuse(
    `Error: ${displayFile(input.config.configPath, conflict.file)} is included in more than one place, and they draw it differently, so nothing was written.\n\n` +
      `${lines.join('\n')}\n\n  Draw it the same on every board, then run the import again.`
  )
}

/** Refuse a node moved out of one file into another: two files' structure at once. */
const refuseCrossFileMove = (
  input: WriteThrough,
  rewritten: ReturnType<typeof rewriteGraph>
): void => {
  const moved = rewritten.added.find((addition) =>
    rewritten.removed.some((loss) => loss.value === addition.value && loss.file !== addition.file)
  )
  if (moved === undefined) return
  const from = rewritten.removed.find((loss) => loss.value === moved.value)?.file ?? ''
  const name = (path: string) => displayFile(input.config.configPath, path)
  refuse(
    `Error: A node moves from ${name(from)} into ${name(moved.file)}, which rewrites two files at once and changes every other place including them, so nothing was written.\n\n` +
      '  Move it by hand in both files, then run the import again.'
  )
}

/** Each changed file's new raw tree, every refusal of the rewrite decided. */
const newTrees = (input: WriteThrough) => {
  const { config } = input
  const rewritten = rewriteGraph(config.graph, input.old, input.next)
  refuseCrossFileMove(input, rewritten)
  const counted = rewritten.visits.filter((visit) => input.counts(visit.position))
  // An extra visit only judges a file the change itself reaches: a file no
  // counted place includes, such as the partial of a page `--page` left out,
  // keeps its bytes.
  const reached = new Set(counted.map((visit) => visit.file))
  const extra = (input.extraVisits ?? []).filter((visit) => reached.has(visit.file))
  const settled = settleVisits([...counted, ...extra], () => true)
  const [conflict] = settled.conflicts
  if (conflict !== undefined) conflictRefusal(input, conflict)
  const trees = new Map(settled.trees).set(config.graph.root, rewritten.tree)
  const changed = [...trees].filter(([path, tree]) => !sameTree(config.graph.trees.get(path), tree))
  return { changed, dropped: rewritten.dropped, trees }
}

/** The notes of a write: an include taken out whose file nothing names any more. */
const notesOf = (
  input: WriteThrough,
  dropped: readonly string[],
  trees: ReadonlyMap<string, unknown>
): readonly string[] => {
  const reached = reachableFiles(
    input.config.graph,
    new Map([...input.config.graph.trees, ...trees])
  )
  return [...new Set(dropped)]
    .filter((path) => !reached.has(path))
    .map(
      (path) =>
        `Note: ${displayFile(input.config.configPath, path)} is no longer included anywhere; it was kept, delete it if it is not needed.`
    )
}

/**
 * Decide every file a write-through changes, refusing before anything is
 * written. A dry run calls it too, and writes nothing.
 *
 * @param input - the config, the change, and how to judge and name it.
 */
export const planWriteThrough = async (input: WriteThrough): Promise<PlannedWrites> => {
  const { config } = input
  const { changed, dropped, trees } = newTrees(input)
  const outside = await Promise.all(
    changed.map(async ([path]) =>
      (await isOutsideFolder(config.configPath, path)) ? path : undefined
    )
  )
  const escaped = outside.find((path) => path !== undefined)
  if (escaped !== undefined) {
    const spelled = config.files.get(escaped)?.spelledAs ?? escaped
    refuse(
      `Error: The change writes into ${spelled}, which is outside the config's folder, so nothing was written.\n\n` +
        '  The import writes only inside the folder holding the config. Make the change in that file by hand, or include a copy of it from inside the folder.'
    )
  }
  const edits = changed.map(([path, tree]) => {
    const file = config.files.get(path)
    const after =
      file === undefined ? undefined : renderRefFile(file, tree, path === config.graph.root)
    return file === undefined || after === undefined
      ? refuse(
          `Error: ${displayFile(config.configPath, path)} could not be patched in place, so nothing was written.\n\n` +
            '  Write it as plain block YAML or JSON, or copy the dry-run changes into it by hand.'
        )
      : { path, before: file.text, after }
  })
  const writes = await planAddedParts({
    configPath: config.configPath,
    edited: overlayOf(edits),
    add: input.add,
  })
  const judged = await judgeConfig(config.configPath, overlayOf(writes))
  if (judged.errors.length > 0) refuse(`${input.invalid}\n\n${indented(judged.errors)}`)
  // What the files will resolve to: the change itself, unless boards `--page`
  // left out took part, whose pages then follow the shared files they agreed on.
  const edited =
    (input.extraVisits ?? []).length === 0
      ? input.next
      : resolveTrees(config.graph, new Map([...config.graph.trees, ...trees]))
  const expected = isRecord(edited) ? input.add(edited) : edited
  if (treeKey(judged.parsed) !== treeKey(expected)) {
    refuse(
      `Error: The files of "${config.configPath}" could not be patched in place, so nothing was written.\n\n` +
        '  Copy the dry-run changes into the files the report names.'
    )
  }
  return { writes, notes: notesOf(input, dropped, trees) }
}

/** What a write-through wrote, as the reports record it. */
export interface WrittenThrough {
  readonly config: string
  readonly bytes: number
  readonly files?: readonly { readonly file: string; readonly bytes: number }[]
}

/** What a set of files written comes to: each by its place from the config, and the bytes changed. */
export const writtenThrough = (
  configPath: string,
  writes: readonly FileWrite[]
): WrittenThrough => {
  const files = writes.map(({ path, before, after }) => ({
    file: displayFile(configPath, path),
    bytes: changedBytes(before ?? '', after ?? ''),
  }))
  return {
    config: configPath,
    bytes: files.reduce((sum, file) => sum + file.bytes, 0),
    ...(files.length === 0 ? {} : { files }),
  }
}

/** Land the files a write-through planned, all or none; the notes go to stderr. */
export const landPlanned = async (
  configPath: string,
  planned: PlannedWrites
): Promise<WrittenThrough> => {
  await landConfigWrites(configPath, planned.writes)
  planned.notes.forEach((note) => printStderr(note))
  return writtenThrough(configPath, planned.writes)
}

/**
 * Plan, then (unless `dryRun`) commit, a write-through; the notes go to stderr.
 *
 * @param input - the config, the change, and how to judge and name it.
 * @param dryRun - decide every refusal, write nothing.
 */
export const writeThrough = async (
  input: WriteThrough,
  dryRun: boolean
): Promise<WrittenThrough> => {
  const planned = await planWriteThrough(input)
  const { configPath } = input.config
  return dryRun ? { config: configPath, bytes: 0 } : landPlanned(configPath, planned)
}
