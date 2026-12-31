/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Adding parts to a YAML or JSON config from outside it: a table an import
 * brings, a page a drawing adds, the first design a token file gives.
 *
 * Each part goes to the file the one layout gives it, named on one line where
 * the list of its kind is written (`app-file-placement-service.ts`, the step an
 * edit operation goes through too). This module reads the files the step asks
 * for, and lands what it answers. What the config already holds is changed
 * where it is written, by the caller, whose new texts are taken as `edited`: one
 * set of files comes out, written whole or not at all. An app that is on no disk
 * yet, a bundle opened, has nothing to read: {@link filesOfNewApp} answers its files.
 */

import { basename, dirname, relative, resolve, sep } from 'node:path'
import { refuse } from '@/cli/commands/app-prelude'
import { readIfExists } from '@/cli/commands/library/add-plan'
import { planYamlAppend, refLine } from '@/cli/commands/library/wire'
import { isRecord, type Raw } from '@/domain/kernel/config-parsing/plain-object'
import { rootFileAlone } from '@/domain/kernel/config-parsing/ref-text-write-back'
import { sameTree } from '@/domain/kernel/config-parsing/ref-tree-compare'
import {
  includeOf,
  ownerOf,
  resolveTrees,
  type RefGraph,
} from '@/domain/kernel/config-parsing/ref-write-back'
import { renderDocument } from '@/domain/kernel/config-parsing/yaml-line-edit'
import { readYaml } from '@/domain/kernel/config-parsing/yaml-open-path'
import { placeAppParts } from '@/domain/models/app/app-file-placement-service'
import { displayFile, isOutsideFolder, readConfigFiles } from './design-system/import-ref-owners'
import { commitWrites, inLandingOrder, type FileWrite } from './mcp-config-write-commit'
import { standingPlaces } from './mcp-config-write-placement'

/** The include of a file the root's folder holds, as the list under `key` names it. */
export type IncludeIn = (key: string, file: string) => { readonly $ref: string }

/** What is added to a config. */
export interface AddedParts {
  readonly configPath: string
  /** The texts the same change gives files, by absolute path; every other file is read from disk. */
  readonly edited?: ReadonlyMap<string, string> | undefined
  /**
   * The whole app with the parts in it, from the app those texts hold. An
   * include written in a new part is read from the root's folder.
   */
  readonly add: (app: Raw, includeIn: IncludeIn) => Raw
}

/** `path` as a `$ref` written in a file of `folder` names it. */
const refFrom = (folder: string, path: string): string => {
  const steps = relative(folder, path).split(sep).join('/')
  return steps.startsWith('../') ? steps : `./${steps}`
}

/** `node` with each include read from `rootDir` named from `folder` instead. */
const withIncludesFrom = (node: unknown, rootDir: string, folder: string): unknown => {
  const ref = includeOf(node)
  if (ref !== undefined)
    return /^\.{1,2}\//.test(ref) ? { $ref: refFrom(folder, resolve(rootDir, ref)) } : node
  if (Array.isArray(node)) return node.map((item) => withIncludesFrom(item, rootDir, folder))
  return isRecord(node)
    ? Object.fromEntries(
        Object.entries(node).map(([key, value]) => [key, withIncludesFrom(value, rootDir, folder)])
      )
    : node
}

/** The text of a new file, the includes it holds named from the folder it is written in. */
const asWrittenIn = (rootDir: string, path: string, text: string): string => {
  const tree = readYaml(text)
  const moved = withIncludesFrom(tree, rootDir, dirname(path))
  return (isRecord(moved) || Array.isArray(moved)) && !sameTree(tree, moved)
    ? renderDocument(moved)
    : text
}

/** Refuse a file no line of which can be changed with certainty, naming what stands in the way. */
const refuseUnwritable = (
  configPath: string,
  file: { readonly path: string; readonly text: string },
  keys: readonly string[]
): never => {
  const problems =
    file.path === configPath
      ? keys.flatMap((key) => {
          const plan = planYamlAppend(file.text, key, (indent) => refLine(indent, './part.yaml'))
          return plan.kind === 'unwirable' ? [{ key, ...plan }] : []
        })
      : []
  const [problem] = problems
  const name = displayFile(configPath, file.path)
  return problem === undefined
    ? refuse(
        `Error: The import cannot add to ${name}: it is written in a way no line can be added to. Nothing was written.\n\n` +
          '  Write it one entry per line, then import again.'
      )
    : refuse(
        `Error: The import cannot add to \`${problem.key}\` in ${name}: ${problem.reason}. Nothing was written.\n\n` +
          `  ${problem.fix}, then import again.`
      )
}

const refuseOutside = async (configPath: string, paths: readonly string[]): Promise<void> => {
  const outside = await Promise.all(
    paths.map(async (path) => ((await isOutsideFolder(configPath, path)) ? path : undefined))
  )
  const escaped = outside.find((path) => path !== undefined)
  if (escaped !== undefined)
    refuse(
      `Error: The change writes into ${displayFile(configPath, escaped)}, which is outside the config's folder, so nothing was written.\n\n` +
        '  The import writes only inside the folder holding the config. Make the change in that file by hand, or include a copy of it from inside the folder.'
    )
}

const includeInGraph =
  (graph: RefGraph): IncludeIn =>
  (key, file) => ({
    $ref: refFrom(
      dirname(ownerOf(graph, [key], { whole: true }).file),
      resolve(dirname(graph.root), file)
    ),
  })

/**
 * Every file to write for a config to hold the parts added to it, beside the
 * texts already changed; a refusal when one cannot be written. Nothing is
 * written here.
 *
 * @param parts - the config, the texts changed already, and what is added.
 * @returns each file to create or change, with the bytes it holds on disk.
 */
export const planAddedParts = async ({
  configPath,
  edited = new Map(),
  add,
}: AddedParts): Promise<readonly FileWrite[]> => {
  const { graph, files } = await readConfigFiles(configPath, edited)
  const app = resolveTrees(graph, graph.trees)
  const read = isRecord(app) ? app : {}
  const next = add(read, includeInGraph(graph))
  const rootDir = dirname(graph.root)
  const texts = new Map([...files].map(([path, file]) => [path, file.text] as const))
  const split = placeAppParts({ tree: app, graph, texts }, next, {
    standing: await standingPlaces(rootDir),
  })
  if (split.kind !== 'changes')
    return refuseUnwritable(
      graph.root,
      { path: split.path, text: texts.get(split.path) ?? '' },
      Object.keys(next).filter((key) => !sameTree(read[key], next[key]))
    )
  const after = new Map([
    ...edited,
    ...split.changes.flatMap(({ path, before, after: text }) => {
      // Parts are added: a file nothing names any more is the person's, and stays.
      if (text === undefined) return []
      return [[path, before === undefined ? asWrittenIn(rootDir, path, text) : text] as const]
    }),
  ])
  await refuseOutside(
    graph.root,
    // The root is the file the command was pointed at, wherever a link leads it.
    [...after.keys()].filter((path) => path !== graph.root)
  )
  const writes = await Promise.all(
    [...after].map(async ([path, text]) => ({
      path,
      // The bytes a file was read with, so one changed since is noticed at the write.
      before: edited.has(path) ? await readIfExists(path) : files.get(path)?.text,
      after: text,
    }))
  )
  return writes.filter((write) => write.before !== write.after)
}

/**
 * The files an app that is on no disk yet is written in, each part in the one
 * the layout gives it; `undefined` when they would not hold the same app.
 * Nothing is read or written here.
 *
 * @param rootText - the root file as it begins, holding the name of the app.
 * @param app - the whole app, every part written out.
 * @returns the text of each file, by its path from the folder of `app.yaml`.
 */
export const filesOfNewApp = (
  rootText: string,
  app: unknown
): ReadonlyMap<string, string> | undefined => {
  const root = resolve('/', 'app.yaml')
  const rootDir = dirname(root)
  const target = (from: string, ref: string): string => resolve(dirname(from), ref)
  const split = placeAppParts(rootFileAlone(root, rootText, target), app, { standing: [] })
  if (split.kind !== 'changes') return undefined
  const texts = new Map([
    [root, rootText],
    ...split.changes.map(({ path, after }) => [path, after ?? ''] as const),
  ])
  const trees = new Map([...texts].map(([path, text]) => [path, readYaml(text)] as const))
  if (!sameTree(resolveTrees({ root, target }, trees), app)) return undefined
  return new Map(
    [...texts].map(([path, text]) => [
      displayFile(root, path),
      path === root ? text : asWrittenIn(rootDir, path, text),
    ])
  )
}

/** The bytes a set of writes gives each file, to judge the config with before they land. */
export const overlayOf = (writes: readonly FileWrite[]): ReadonlyMap<string, string> =>
  new Map(writes.flatMap(({ path, after }) => (after === undefined ? [] : [[path, after]])))

/** Throws when a file no longer holds the bytes the change was made from, or stands where none did. */
const requireSameBytes = async ({ path, before }: FileWrite): Promise<void> => {
  if ((await readIfExists(path)) !== before)
    throw new Error(`${basename(path)} changed while the import ran: run it again`)
}

/**
 * Write every file of a change, or none of them, the new ones first and the
 * root last; a file that cannot be written ends the command, naming it.
 *
 * @param configPath - the root file, whose folder every write lies in.
 * @param writes - the files, judged already.
 */
export const landConfigWrites = async (
  configPath: string,
  writes: readonly FileWrite[]
): Promise<void> => {
  const root = resolve(configPath)
  try {
    await commitWrites(inLandingOrder(writes, root), {
      projectDir: dirname(root),
      beforeEach: requireSameBytes,
    })
  } catch (error) {
    const [said, why] =
      error instanceof Error ? [error.message, error.cause] : [String(error), undefined]
    refuse(`Error: ${said}${why instanceof Error ? `\n\n  ${why.message}.` : ''}`)
  }
}
