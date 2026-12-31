/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One text for a config kept in many files, and the way back to those files.
 *
 * An edit reads and changes one YAML text. A config assembled from `$ref`
 * includes has none, so {@link assembleTexts} writes the one it stands for,
 * every include replaced by what its file holds. Once the config is changed,
 * {@link splitTree} carries the change back: each value goes to the file it is
 * written in (`ref-write-back.ts`), and that file's own text is changed on the
 * lines that say something else (`yaml-tree-edit.ts`), its comments and its
 * layout kept. A file the caller creates joins the change, and one the config
 * no longer names leaves with it. No file is touched here: the answer is the
 * set of texts to write.
 */

import { parseJsonText } from '../format/json-text'
import { detectFormat } from './format-detection'
import { isRecord } from './plain-object'
import { sameTree, type Pointer } from './ref-tree-compare'
import {
  reachableFiles,
  resolveTrees,
  rewriteGraph,
  settleVisits,
  type RefGraph,
} from './ref-write-back'
import { renderDocument } from './yaml-line-edit'
import { readYaml } from './yaml-open-path'
import { editToTree } from './yaml-tree-edit'

/** The files of a config, one or many, as they were read. */
export interface ConfigFiles {
  /** The config they resolve to. */
  readonly tree: unknown
  readonly graph: RefGraph
  /** Each file's bytes, by the absolute path the config names it by. */
  readonly texts: ReadonlyMap<string, string>
}

/** A config in several files, as the one text its includes stand for. */
export interface AssembledConfig extends ConfigFiles {
  /** The whole config as one YAML text. */
  readonly text: string
}

/** One file a change writes, creates (nothing before) or takes away (nothing after). */
export interface TextChange {
  readonly path: string
  readonly before: string | undefined
  readonly after: string | undefined
}

/** What a changed config comes to: the files to write, or the one that stops it. */
export type SplitText =
  | { readonly kind: 'changes'; readonly changes: readonly TextChange[] }
  /** Several places include the file, and the change would write it two ways. */
  | { readonly kind: 'shared'; readonly path: string; readonly others: readonly Pointer[] }
  /** The file is written in a way no line can be changed with certainty. */
  | { readonly kind: 'unwritable'; readonly path: string }

const readText = (path: string, text: string): unknown =>
  detectFormat(path) === 'json' ? parseJsonText(text) : readYaml(text)

/**
 * The one text of a config in several files, or `undefined` when one of them
 * does not read, or the text does not read back as the whole.
 *
 * @param root - the root file's absolute path.
 * @param texts - the bytes of every file, the root included, by absolute path.
 * @param target - the absolute path a `$ref` written in a file names.
 */
export const assembleTexts = (
  root: string,
  texts: ReadonlyMap<string, string>,
  target: RefGraph['target']
): AssembledConfig | undefined => {
  const trees = new Map([...texts].map(([path, text]) => [path, readText(path, text)] as const))
  if ([...trees.values()].includes(undefined)) return undefined
  const graph: RefGraph = { root, trees, target }
  const tree = resolveTrees(graph, trees)
  if (!isRecord(tree)) return undefined
  const text = renderDocument(tree)
  return sameTree(readYaml(text), tree) ? { text, tree, graph, texts } : undefined
}

/**
 * The config of a root file read alone: an include it holds is a value like any
 * other, kept as it is written.
 */
export const rootFileAlone = (
  root: string,
  text: string,
  target: RefGraph['target']
): ConfigFiles => {
  const tree = readText(root, text)
  return {
    tree,
    graph: { root, trees: new Map([[root, tree]]), target },
    texts: new Map([[root, text]]),
  }
}

/** A JSON text laid out as it was, holding `tree`. */
const renderJson = (text: string, tree: unknown): string => {
  const indent = /\n( +|\t+)\S/.exec(text)?.[1]
  const body = JSON.stringify(tree, undefined, indent)
  const isWindows = text.includes('\r\n')
  return `${isWindows ? body.replaceAll('\n', '\r\n') : body}${/\s*$/.exec(text)?.[0] ?? ''}`
}

const editText = (path: string, text: string, tree: unknown): string | undefined =>
  detectFormat(path) === 'json' ? renderJson(text, tree) : editToTree(text, tree)

/** The places of a file that a change leaves as they are, else every place but the first. */
const untouchedPlaces = (
  was: unknown,
  variants: ReadonlyArray<{ readonly positions: readonly Pointer[]; readonly tree: unknown }>
): readonly Pointer[] => {
  const kept = variants.filter(({ tree }) => sameTree(tree, was))
  return (kept.length > 0 ? kept : variants.slice(1)).flatMap(({ positions }) => positions)
}

/** What a change brings beside the config it is to become. */
export interface SplitOptions {
  /** The text of each new file the changed config names, by its absolute path. */
  readonly created?: ReadonlyMap<string, string> | undefined
  /** The root file's text as its author already changed it, kept wherever it says what is asked. */
  readonly rootDraft?: string | undefined
}

/** In path order. */
const byPath = (one: { readonly path: string }, other: { readonly path: string }): number =>
  one.path < other.path ? -1 : 1

/** The files the config named and names no more, among those that were read. */
const takenAway = (
  { graph, texts }: ConfigFiles,
  trees: ReadonlyMap<string, unknown>
): readonly TextChange[] => {
  const still = reachableFiles(graph, trees)
  return [...reachableFiles(graph, graph.trees)]
    .filter((path) => !still.has(path) && texts.has(path))
    .map((path) => ({ path, before: texts.get(path), after: undefined }))
    .toSorted(byPath)
}

/**
 * The files to write for the config to become `next`.
 *
 * @param config - the config as its files were read.
 * @param next - the config it is to be, a new part standing as the include of
 *   the file it is written in where `created` holds that file.
 * @param options - the new files, and the root's text when it is changed already.
 * @returns each new file, each changed one, the root, then each one nothing
 *   names any more, every group in path order; or what stops the change.
 */
export const splitTree = (
  config: ConfigFiles,
  next: unknown,
  { created = new Map(), rootDraft }: SplitOptions = {}
): SplitText => {
  const { graph, texts, tree } = config
  const rewritten = rewriteGraph(graph, tree, next)
  const settled = settleVisits(rewritten.visits, () => true)
  const [conflict] = settled.conflicts
  if (conflict !== undefined)
    return {
      kind: 'shared',
      path: conflict.file,
      others: untouchedPlaces(graph.trees.get(conflict.file), conflict.variants),
    }
  const written = [...settled.trees, [graph.root, rewritten.tree] as const]
    .filter(([path, to]) => !sameTree(graph.trees.get(path), to))
    .toSorted(([a], [b]) => Number(a === graph.root) - Number(b === graph.root) || (a < b ? -1 : 1))
    .map(([path, to]) => {
      const before = texts.get(path) ?? ''
      const from = path === graph.root ? (rootDraft ?? before) : before
      return { path, before, after: editText(path, from, to) }
    })
  const stopped = written.find(({ after }) => after === undefined)
  if (stopped !== undefined) return { kind: 'unwritable', path: stopped.path }
  const trees = new Map([
    ...graph.trees,
    ...settled.trees,
    [graph.root, rewritten.tree] as const,
    ...[...created].map(([path, text]) => [path, readText(path, text)] as const),
  ])
  return {
    kind: 'changes',
    changes: [
      ...[...created].map(([path, after]) => ({ path, before: undefined, after })).toSorted(byPath),
      ...written,
      ...takenAway(config, trees),
    ],
  }
}
