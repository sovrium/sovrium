/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an outside AI is told once a file it wrote itself has landed: the file
 * each part that is new in it belongs in, as the one layout gives it.
 *
 * A note, never a bound: the file stands as it was sent, and nothing moves. The
 * places are those an edit operation would have written the same parts to
 * (`app-file-placement-service.ts`), so whichever AI goes on finds one layout.
 */

import { readFile } from 'node:fs/promises'
import { dirname, relative, resolve, sep } from 'node:path'
import { detectFormat } from '@/domain/kernel/config-parsing/format-detection'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { rootFileAlone } from '@/domain/kernel/config-parsing/ref-text-write-back'
import { includeOf } from '@/domain/kernel/config-parsing/ref-write-back'
import { renderDocument } from '@/domain/kernel/config-parsing/yaml-line-edit'
import { readYaml } from '@/domain/kernel/config-parsing/yaml-open-path'
import { LAYOUT_MEMBER_KEYS } from '@/domain/models/app/app-file-layout'
import { placeAppParts } from '@/domain/models/app/app-file-placement-service'
import { landingPathOf } from '@/infrastructure/config/shared-folders'
import { displayFile } from './design-system/import-ref-owners'
import { standingPlaces } from './mcp-config-write-placement'
import type { ConfigWriteContext } from './mcp-config-write'
import type { FilesWritten } from './mcp-config-write-files'

/** How many parts one answer names: a model reads a short answer. */
const NAMED_AT_MOST = 20

/** Where the new parts of a written file belong. */
export interface PlacementNote {
  readonly note: string
  readonly parts: readonly { readonly part: string; readonly file: string }[]
}

type Mapping = Readonly<Record<string, unknown>>

/** What `content` says of the app: the whole root, or the one list its file holds. */
const partsSentIn = async (
  root: string,
  written: string,
  content: string
): Promise<Mapping | undefined> => {
  const sent = readYaml(content)
  if (written === (await landingPathOf(root))) return isRecord(sent) ? sent : undefined
  if (!Array.isArray(sent)) return undefined
  const app = readYaml(await readFile(root, 'utf-8').catch(() => ''))
  if (!isRecord(app)) return undefined
  const named = await Promise.all(
    LAYOUT_MEMBER_KEYS.map(async (key) => {
      const ref = includeOf(app[key])
      const file = ref === undefined ? undefined : await landingPathOf(resolve(dirname(root), ref))
      return file === written ? [[key, sent] as const] : []
    })
  )
  return Object.fromEntries(named.flat())
}

/** A part as the note names it: `tables: rooms`, or `design` for a key with one file. */
const partOf = (place: string, text: string): string => {
  const [, key = '', member] = place.replace(/\.yaml$/, '').split('/')
  // `design-2` where another file has the name: the key is `design` all the same.
  if (member === undefined) return key.replace(/-\d+$/, '')
  const part = readYaml(text)
  const name = isRecord(part) ? part['name'] : undefined
  return `${key}: ${typeof name === 'string' ? name : member}`
}

/**
 * Where each part `file` brings into the app belongs; nothing when it brings
 * none, when the app before it could not be read, or when the root is not YAML,
 * which the layout is for.
 *
 * @param context - the project.
 * @param file - the file as the caller sent it.
 * @param written - what came of the write.
 */
export const placementNote = async (
  context: Readonly<ConfigWriteContext>,
  { content }: { readonly content: string },
  { files, appBefore }: Extract<FilesWritten, { kind: 'written' }>
): Promise<PlacementNote | undefined> => {
  const root = resolve(context.configPath)
  const written = files[0]?.absolutePath
  if (written === undefined || !isRecord(appBefore) || detectFormat(root) !== 'yaml')
    return undefined
  const sent = await partsSentIn(root, written, content)
  if (sent === undefined) return undefined
  const before = rootFileAlone(root, renderDocument(appBefore), (from, ref) =>
    resolve(dirname(from), ref)
  )
  const placed = placeAppParts(before, sent, { standing: await standingPlaces(dirname(root)) })
  const parts = (placed.kind === 'changes' ? placed.changes : []).flatMap(
    ({ path, before: was, after }) => {
      if (was !== undefined || after === undefined) return []
      // Named as the file tools name a file: from the project.
      const file = relative(context.projectDir, path).split(sep).join('/')
      return [{ part: partOf(displayFile(root, path), after), file }]
    }
  )
  if (parts.length === 0) return undefined
  const more = parts.length - NAMED_AT_MOST
  return {
    note:
      'The file was written as you sent it. Each new part in it belongs in the file named here, ' +
      'with a `$ref` to that file where the part stands now.' +
      (more > 0
        ? ` The first ${String(NAMED_AT_MOST)} are listed, and ${String(more)} more follow the same rule.`
        : ''),
    parts: parts.slice(0, NAMED_AT_MOST),
  }
}
