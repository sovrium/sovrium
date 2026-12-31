/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An earlier state of the app that lets go of the values the person is asked
 * about: `allowDestructive` on each kind of thing they leave, as removing a
 * detail or a choice writes it. Without it the app's database keeps the values
 * and refuses the state put back.
 *
 * The key goes to the file that declares the kind of thing, whichever it is,
 * and every other line stays as it was. A file a request had created is
 * recorded with the text it now gets, so it is still known as nobody else's.
 */

import { dirname, relative, resolve } from 'node:path'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  rootFileAlone,
  splitTree,
  type ConfigFiles,
} from '@/domain/kernel/config-parsing/ref-text-write-back'
import { graphWith } from './assist-history-app'
import { digestOfText } from './config-history-made'
import { assembledOf } from './mcp-config-write-reading'
import type { PutBack } from './assist-history-created'
import type { AppFiles } from './assist-history-files'
import type { ServedApp } from './mcp-apps-list'

/** The app as `files` make it, with the way back to each of its files. */
const configWith = async (app: ServedApp, files: AppFiles): Promise<ConfigFiles | undefined> => {
  const read = await graphWith(app, files)
  if (read === undefined) return undefined
  const { graph, overlay } = read
  const [root = ''] = graph.files
  return graph.files.length === 1
    ? rootFileAlone(root, graph.rootText, (from, ref) => resolve(dirname(from), ref))
    : assembledOf(graph, true, overlay)
}

/** The whole app `tree`, each kind of thing in `names` letting its values go. */
const withKey = (tree: unknown, names: readonly string[]): unknown => {
  if (!isRecord(tree) || !Array.isArray(tree['tables'])) return tree
  const tables = tree['tables'].map((table: unknown) =>
    isRecord(table) && names.includes(String(table['name']))
      ? { ...table, allowDestructive: true }
      : table
  )
  return { ...tree, tables }
}

/**
 * `back`, letting go of the values of the kinds of thing `names`. It is
 * answered as it was when one of them is written where the key cannot go: the
 * database then keeps the values, and going back is refused.
 */
export const lettingGo = async (
  app: ServedApp,
  back: PutBack,
  names: readonly string[]
): Promise<PutBack> => {
  const config = names.length === 0 ? undefined : await configWith(app, back.files)
  if (config === undefined) return back
  const split = splitTree(config, withKey(config.tree, names))
  if (split.kind !== 'changes') return back
  const written = Object.fromEntries(
    split.changes.map(({ path, after }) => [relative(app.folder, path), after ?? ''])
  )
  // A file that is not the app's own is never written.
  if (Object.keys(written).some((path) => back.files[path] === undefined)) return back
  const made = Object.fromEntries(
    Object.entries(back.made).map(([path, digest]) => {
      const [before, after] = [back.files[path], written[path]]
      const isAsMade = before !== undefined && digestOfText(before) === digest
      return [path, after !== undefined && isAsMade ? digestOfText(after) : digest]
    })
  )
  return { ...back, files: { ...back.files, ...written }, made }
}
