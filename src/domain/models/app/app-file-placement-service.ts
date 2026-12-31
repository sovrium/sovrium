/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Placing the parts a change adds to an app: each new one in the file the
 * layout gives it (`app-file-layout.ts`), named on one line where the list of
 * its kind is written.
 *
 * It runs after whatever decided the change, which hands over the whole app as
 * it is to be and knows nothing of files: an edit operation, an import, a
 * drawing, a bundle opened. What is already there never moves: a part the app
 * has is changed where it is written, and one renamed keeps its file. Nothing
 * is read or written here: the answer is the set of files to write.
 *
 * The layout is for an app whose root file is YAML. One whose root is JSON
 * keeps every part inside it.
 */

import { posix } from 'node:path'
import { detectFormat } from '@/domain/kernel/config-parsing/format-detection'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  splitTree,
  type ConfigFiles,
  type SplitText,
} from '@/domain/kernel/config-parsing/ref-text-write-back'
import { sameTree } from '@/domain/kernel/config-parsing/ref-tree-compare'
import { includeOf, ownerOf } from '@/domain/kernel/config-parsing/ref-write-back'
import { renderDocument } from '@/domain/kernel/config-parsing/yaml-line-edit'
import {
  comparedPlace,
  LAYOUT_MEMBER_KEYS,
  LAYOUT_SINGLE_KEYS,
  memberPlaceOf,
  singlePlaceOf,
} from './app-file-layout'

/** What the placement has to know beside the app: what already stands, and what is written. */
export interface PlacementOptions {
  /** What stands in the layout's folders on disk, from the folder of the root file. */
  readonly standing: readonly string[]
  /** The root file's text as its author already changed it, kept wherever it says what is asked. */
  readonly rootDraft?: string | undefined
}

type Mapping = Readonly<Record<string, unknown>>

/** What a file of the layout holds: a part, or a list read as one. */
type Block = Mapping | readonly unknown[]

/** The new files found so far, by place, and the app whose lists name them. */
interface Placed {
  readonly app: Mapping
  readonly created: ReadonlyMap<string, Block>
}

/** Whether a value fills a file: one that is a word (`analytics: true`) stays where its key is. */
const isBlock = (value: unknown): value is Block => isRecord(value) || Array.isArray(value)

/** What the file of a member is named after: its name, or the id of one that has none. */
const calledOf = (item: Mapping): string =>
  [item['name'], item['id']].find((said) => typeof said === 'string') ?? ''

const listOf = (app: unknown, key: string): readonly unknown[] => {
  const list = isRecord(app) ? app[key] : undefined
  return Array.isArray(list) ? list : []
}

const has = (item: unknown, other: unknown, key: string): boolean =>
  isRecord(item) && isRecord(other) && item[key] !== undefined && item[key] === other[key]

/**
 * Whether `item` is a part the app already had: under its name, or, renamed,
 * under the number or the address of one that is there under no other name.
 */
const isKnown = (item: Mapping, old: readonly unknown[], next: readonly unknown[]): boolean => {
  if (old.some((each) => has(each, item, 'name') || sameTree(each, item))) return true
  const renamed = old.filter((each) => !next.some((other) => has(each, other, 'name')))
  return renamed.some((each) => has(each, item, 'id') || has(each, item, 'path'))
}

/** `place` as a `$ref` written in the file `from` names it, both from the root's folder. */
const includeFrom = (from: string, place: string): Mapping => {
  const path = posix.relative(posix.dirname(from), place)
  return { $ref: path.startsWith('../') ? path : `./${path}` }
}

/** The place of a file of the config, from the folder of its root; none when it is kept elsewhere. */
const placeFromRoot = (root: string, file: string): string | undefined => {
  const folder = root.slice(0, Math.max(root.lastIndexOf('/'), root.lastIndexOf('\\')) + 1)
  return file.startsWith(folder) ? file.slice(folder.length).replaceAll('\\', '/') : undefined
}

/**
 * The files to write for the app to become `next`, each new part in the file
 * the layout gives it, and each file nothing names any more taken away.
 *
 * @param files - the app as its files were read; for an app not on disk yet, a
 *   root file holding its name alone (`rootFileAlone`).
 * @param next - the whole app as it is to be, every part written out.
 * @param options - what stands on disk, and the root's text when it is changed already.
 * @returns each file to create, change or take away, or what stops the change.
 */
export const placeAppParts = (
  files: ConfigFiles,
  next: unknown,
  { standing, rootDraft }: PlacementOptions
): SplitText => {
  const { graph, texts, tree } = files
  if (!isRecord(next) || detectFormat(graph.root) !== 'yaml')
    return splitTree(files, next, { rootDraft })
  const read = [...texts.keys()].flatMap((file) => placeFromRoot(graph.root, file) ?? [])
  const taken = new Set([...standing, ...read].map(comparedPlace))
  const isTakenBeside =
    (created: Placed['created']) =>
    (place: string): boolean =>
      taken.has(comparedPlace(place)) ||
      [...created.keys()].some((other) => comparedPlace(other) === comparedPlace(place))

  const singles = LAYOUT_SINGLE_KEYS.reduce<Placed>(
    (placed, key) => {
      const value = next[key]
      const isNew = isRecord(tree) ? (tree[key] ?? undefined) === undefined : true
      if (!isNew || !isBlock(value) || includeOf(value) !== undefined) return placed
      const place = singlePlaceOf(key, isTakenBeside(placed.created))
      return {
        app: { ...placed.app, [key]: { $ref: `./${place}` } },
        created: new Map([...placed.created, [place, value]]),
      }
    },
    { app: next, created: new Map() }
  )
  const all = LAYOUT_MEMBER_KEYS.reduce<Placed>((before, key) => {
    const old = listOf(tree, key)
    const list = listOf(next, key)
    const holder = placeFromRoot(graph.root, ownerOf(graph, [key], { whole: true }).file)
    // A list kept outside the app's folder is not the app's to add a file to.
    if (holder === undefined) return before
    return list.reduce<Placed>((placed, item, index) => {
      if (!isRecord(item) || includeOf(item) !== undefined || isKnown(item, old, list))
        return placed
      const place = memberPlaceOf(key, calledOf(item), isTakenBeside(placed.created))
      return {
        app: {
          ...placed.app,
          [key]: listOf(placed.app, key).with(index, includeFrom(holder, place)),
        },
        created: new Map([...placed.created, [place, item]]),
      }
    }, before)
  }, singles)
  return splitTree(files, all.app, {
    created: new Map(
      [...all.created].map(([place, part]) => [
        graph.target(graph.root, `./${place}`),
        renderDocument(part),
      ])
    ),
    rootDraft,
  })
}
