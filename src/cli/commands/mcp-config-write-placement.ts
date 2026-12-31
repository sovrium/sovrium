/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The files an edit operation writes: its one changed text, carried back to the
 * files the app is made of, each new part in the file the layout gives it
 * (`app-file-placement-service.ts`). Nothing is written here: what stands on
 * disk is read, and the set of files is answered.
 */

import { readdir } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import {
  rootFileAlone,
  type SplitText,
  type TextChange,
} from '@/domain/kernel/config-parsing/ref-text-write-back'
import { readYaml } from '@/domain/kernel/config-parsing/yaml-open-path'
import { LAYOUT_FOLDERS } from '@/domain/models/app/app-file-layout'
import { placeAppParts } from '@/domain/models/app/app-file-placement-service'
import {
  fileUnwritableWords,
  sharedPartWords,
} from '@/domain/models/app/edit-operation-files-service'
import { mayTakeAway } from './mcp-config-write-files'
import type { ConfigWriteContext } from './mcp-config-write'
import type { ConfigEditSnapshot } from '@/application/ports/services/config-edit-workspace'

/** What stands in the folders of the layout, whatever it is, from the folder of the root file. */
export const standingPlaces = async (rootDir: string): Promise<readonly string[]> =>
  (
    await Promise.all(
      LAYOUT_FOLDERS.map(async (folder) =>
        (await readdir(join(rootDir, folder)).catch(() => [])).map((name) => `${folder}/${name}`)
      )
    )
  ).flat()

/** The files a changed text comes to, or the words saying why it cannot be written. */
export type PlacedChanges =
  | { readonly kind: 'changes'; readonly changes: readonly TextChange[] }
  | { readonly kind: 'refused'; readonly words: string }

/** Every file of `split`, by its path in the project, less those that are not the app's to take away. */
const inProject = async (
  context: Readonly<ConfigWriteContext>,
  { changes }: Extract<SplitText, { kind: 'changes' }>
): Promise<readonly TextChange[]> => {
  const named = changes.map((change) => ({
    ...change,
    path: relative(context.projectDir, change.path),
  }))
  const kept = await Promise.all(
    named.map(async ({ path, after }) => after !== undefined || mayTakeAway(context, path))
  )
  return named.filter((_, index) => kept[index])
}

/**
 * The files `content` writes: the text an operation read, changed.
 *
 * @param context - the project.
 * @param content - the changed text: the root file's, or the one text an app in
 *   several files stands for.
 * @param basedOn - the reading it was changed from.
 */
export const changesOfText = async (
  context: Readonly<ConfigWriteContext>,
  content: string,
  { rootText, assembled }: Pick<ConfigEditSnapshot, 'rootText' | 'assembled'>
): Promise<PlacedChanges> => {
  const files =
    assembled ??
    rootFileAlone(resolve(context.configPath), rootText, (from, ref) => resolve(dirname(from), ref))
  const split = placeAppParts(files, readYaml(content), {
    standing: await standingPlaces(dirname(resolve(context.configPath))),
    // An app in one file was changed in its own text: every other line of it is kept as written.
    rootDraft: assembled === undefined ? content : undefined,
  })
  if (split.kind === 'shared')
    return { kind: 'refused', words: sharedPartWords(files.tree, split.others) }
  if (split.kind === 'unwritable')
    return { kind: 'refused', words: fileUnwritableWords(basename(split.path)) }
  if (split.changes.length > 0) return { kind: 'changes', changes: await inProject(context, split) }
  // The same app: the text goes through the writer as it was asked, a comment changed included.
  const root = relative(context.projectDir, context.configPath)
  const after = assembled === undefined ? content : rootText
  return { kind: 'changes', changes: [{ path: root, before: rootText, after }] }
}
