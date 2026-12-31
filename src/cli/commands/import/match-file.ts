/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `import.yaml` beside a YAML config: read before an import is planned, and
 * its `decisions` rewritten once it is. Every byte above them (the author's
 * words and comments) is left as it was.
 */

import { basename } from 'node:path'
import { refuse } from '@/cli/commands/app-prelude'
import { layoutProblemWords, renderYamlFragment } from '@/cli/commands/library/wire'
import { editInAnyLayout } from '@/domain/kernel/config-parsing/yaml-open-path'
import {
  IMPORT_MATCH_FILE,
  type ImportDecision,
  type ImportMatchFile,
} from '@/domain/models/import/import-match-file'
import { readMatchText } from '@/domain/models/import/match-text-service'
import { readBesideConfig } from '@/infrastructure/config/config-sibling-reader-live'
import type { ImportInput } from './input'
import type { MatchRun } from './plan-match'
import type { ConvertRequest } from './request'

/** The app's `import.yaml`, read. */
export interface MatchFile {
  readonly path: string
  readonly text: string
  readonly file: ImportMatchFile
}

/** The `import.yaml` beside a YAML config; nothing for another format, or when there is none. */
const readMatchFile = async (configPath: string): Promise<MatchFile | undefined> => {
  const beside = await readBesideConfig(configPath, IMPORT_MATCH_FILE)
  if (beside === undefined) return undefined
  const read = readMatchText(beside.text, Bun.YAML)
  if ('file' in read) return { ...beside, ...read }
  return refuse(
    `Error: ${IMPORT_MATCH_FILE} is not one the import reads, so nothing was written.\n\n${read.errors.join('\n')}`
  )
}

/** What a decision calls its source: the address a snapshot was fetched from, else the file's name. */
const sourceNameOf = (read: Pick<ImportInput, 'manifest' | 'path'>): string =>
  read.manifest?.source.uri ?? basename(read.path)

/** What an import into the app's own tables runs on; nothing for an app with no `import.yaml`. */
export const matchRunOf = async (
  configPath: string,
  read: Pick<ImportInput, 'manifest' | 'path'>,
  request: Pick<ConvertRequest, 'organization' | 'apply'>
): Promise<MatchRun | undefined> => {
  const file = await readMatchFile(configPath)
  if (file === undefined) return undefined
  const { organization, apply } = request
  return { configPath, file, from: sourceNameOf(read), organization, apply }
}

const DECISIONS_NOTE =
  'Written by the import: where each table went. Change `into`, or a field, and import again.'

/** The lines of the file with `block` in place of the `decisions` they held, or after them all. */
const withBlock = (lines: readonly string[], block: string): readonly string[] => {
  const at = lines.findIndex((line) => /^(?:decisions|"decisions"|'decisions')\s*:/.test(line))
  if (at === -1) {
    const above = lines.at(-1) === '' ? lines.slice(0, -1) : lines
    const isEmpty = above.every((line) => line.trim() === '')
    return [...above, ...(isEmpty ? [] : ['']), `# ${DECISIONS_NOTE}`, ...block.split('\n')]
  }
  const after = lines.findIndex((line, index) => index > at && /^[^\s#-]/.test(line))
  const below = after === -1 ? [''] : lines.slice(after)
  return [...lines.slice(0, at), ...block.trimEnd().split('\n'), ...below]
}

/** The file with `decisions` in place of the ones it held, whatever layout it is written in. */
export const withDecisions = (text: string, decisions: readonly ImportDecision[]): string => {
  const block = renderYamlFragment([], { decisions })
  const edited = editInAnyLayout(
    text,
    () => [{ steps: ['decisions'], last: 'keep' }],
    (lines) => withBlock(lines, block)
  )
  if (edited.ok) return edited.text
  const words = edited.problem === undefined ? undefined : layoutProblemWords(edited.problem)
  return refuse(
    `Error: The import cannot write its decisions in ${IMPORT_MATCH_FILE}${words === undefined ? '' : `: ${words.reason}`}. Nothing was written.\n\n` +
      `  ${words?.fix ?? 'Write the file one key per line'}, then import again.`
  )
}
