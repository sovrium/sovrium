/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { toSafeContactAddress } from '@/domain/kernel/url/contact-address-safety'
import { parseUrl } from '@/domain/kernel/url/parse-url'
import { flattenActions } from '../../step-read-service'
import { rawTriggersOf } from '../../trigger-entries-service'
import { COMPUTER_FOLDER_NAME_PATTERN } from './folder'

/**
 * Where a `computer` step may reach ([internal ref] D5, D6), pure.
 *
 *   - a path inside a folder is plain and relative: no leading `/` or `\`,
 *     no drive letter, no `.`, `..` or empty segment, no backslash and no
 *     control character. The engine checks it when the step runs, on the
 *     rendered path, before anything on the disk is touched;
 *   - `open` reaches an address written `http://` or `https://` with a host
 *     and no credentials, or a `mailto:` address in the kernel's contact
 *     grammar, and a file only of a document type on the allowlist. Both
 *     rules are the desktop app's own (the shared vectors hold the two sides
 *     equal), so a target the engine sends is one the desktop opens; the
 *     engine refuses a little more (a backslash, a mailto field beyond to,
 *     cc, bcc, subject and body), never less;
 *   - the folder names a config uses are collected from its steps, its
 *     `folder` triggers and its agents' grants, so the desktop app can offer
 *     each one to grant.
 */

/** Why a path inside a folder is refused, or `undefined` when it is plain and relative. */
export const computerPathRefusal = (path: string): string | undefined => {
  if (path === '') return 'the path is empty'
  if ([...path].some((character) => character < ' ' || character === '\u007f')) {
    return 'the path holds a control character'
  }
  if (path.startsWith('/') || path.startsWith('\\')) {
    return 'the path starts at the root of the disk; write it relative to the folder'
  }
  if (/^[A-Za-z]:/.test(path)) return 'the path starts with a drive letter'
  if (path.includes('\\')) return 'the path holds a backslash; write / between subfolders'
  const segments = path.split('/')
  if (segments.some((segment) => segment === '')) return 'the path holds an empty segment'
  if (segments.some((segment) => segment === '..' || segment === '.')) {
    return 'the path holds a . or .. segment; it must stay inside the folder'
  }
  return undefined
}

/** The subfolders and the name of a path {@link computerPathRefusal} accepted. */
export const computerPathSegments = (path: string): readonly string[] => path.split('/')

/** Whether `name` is a folder name ([internal ref] D5). */
export const isComputerFolderName = (name: unknown): name is string =>
  typeof name === 'string' && COMPUTER_FOLDER_NAME_PATTERN.test(name)

/** The file types `open` opens, by extension, case ignored ([internal ref] D6, the vectors' `openFileTypes`). */
export const COMPUTER_OPEN_FILE_TYPES: readonly string[] = [
  'pdf',
  'doc',
  'docx',
  'odt',
  'rtf',
  'pages',
  'xls',
  'xlsx',
  'ods',
  'numbers',
  'ppt',
  'pptx',
  'odp',
  'key',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'avif',
  'heic',
  'heif',
  'tif',
  'tiff',
  'bmp',
  'mp3',
  'm4a',
  'wav',
  'aac',
  'flac',
  'ogg',
  'mp4',
  'm4v',
  'mov',
  'webm',
  'txt',
  'csv',
  'tsv',
  'md',
  'markdown',
  'text',
]

/** Whether a file named `fileName` is of a type `open` opens: read from the last dot, case ignored. */
export const isComputerOpenFileType = (fileName: string): boolean => {
  const dot = fileName.lastIndexOf('.')
  return dot > 0 && COMPUTER_OPEN_FILE_TYPES.includes(fileName.slice(dot + 1).toLowerCase())
}

/** A web address `open` hands to the browser: `http://` or `https://`, a host, no credentials. */
const isOpenWebAddress = (url: string): boolean => {
  if (!url.startsWith('http://') && !url.startsWith('https://')) return false
  const parsed = parseUrl(url)
  return (
    parsed !== undefined &&
    parsed.username === '' &&
    parsed.password === '' &&
    parsed.hostname !== ''
  )
}

/** The fields a `mailto:` address `open` hands to the mail app may set: never an attachment. */
const MAILTO_FIELDS: ReadonlySet<string> = new Set(['to', 'cc', 'bcc', 'subject', 'body'])

/** Whether every field of a `mailto:` address is one {@link MAILTO_FIELDS} lists. */
const hasOnlyMailtoFields = (url: string): boolean => {
  const query = url.indexOf('?')
  return (
    query === -1 ||
    url
      .slice(query + 1)
      .split('&')
      .every((field) => MAILTO_FIELDS.has((field.split('=', 1)[0] ?? '').toLowerCase()))
  )
}

/**
 * Whether `url` is an address `open` hands to the system: a web address as
 * {@link isOpenWebAddress} reads it, or a `mailto:` address in the kernel's
 * contact grammar setting only {@link MAILTO_FIELDS}. A space, a control
 * character or a backslash anywhere refuses it: the system reads an address
 * with its own parser, which may not split a `\` where this one does.
 */
export const isComputerOpenUrl = (url: string): boolean => {
  if ([...url].some((character) => character <= ' ' || character === '\u007f')) return false
  if (url.includes('\\')) return false
  if (url.startsWith('mailto:')) {
    return toSafeContactAddress(url) !== undefined && hasOnlyMailtoFields(url)
  }
  return isOpenWebAddress(url)
}

/** The props of a step that name a folder. */
const FOLDER_PROPS = ['folder', 'toFolder'] as const

/** The folder names one step names in `folder` and `toFolder`, when it is a `computer` step. */
const folderNamesOfStep = (step: Readonly<Record<string, unknown>>): readonly string[] => {
  if (step['type'] !== 'computer') return []
  const { props } = step
  if (typeof props !== 'object' || props === null) return []
  return FOLDER_PROPS.map((prop) => (props as Readonly<Record<string, unknown>>)[prop]).filter(
    isComputerFolderName
  )
}

/** The folder names an automation's `folder` triggers watch, read under `trigger` and `triggers`. */
const folderNamesOfTriggers = (automation: object): readonly string[] =>
  rawTriggersOf(automation as Readonly<Record<string, unknown>>)
    .filter((trigger) => trigger['type'] === 'folder')
    .map((trigger) => trigger['folder'])
    .filter(isComputerFolderName)

/** The folder names an agent's `tools.computer.folders` grants. */
const folderNamesOfAgent = (agent: object): readonly string[] => {
  const { tools } = agent as { readonly tools?: unknown }
  const computer = isRecord(tools) ? tools['computer'] : undefined
  const folders = isRecord(computer) ? computer['folders'] : undefined
  return Array.isArray(folders) ? folders.filter(isComputerFolderName) : []
}

/**
 * Every folder name a config uses, once each, sorted: its automations' steps
 * at every depth and their `folder` triggers, its action templates' steps, and
 * its agents' `tools.computer` grants. The desktop app offers each one to
 * grant ([internal ref] D4, the `folders` frame).
 */
export const computerFolderNamesOf = (config: {
  readonly automations?: ReadonlyArray<{ readonly actions: ReadonlyArray<object> }> | undefined
  readonly actions?: ReadonlyArray<{ readonly action: object }> | undefined
  readonly agents?: ReadonlyArray<object> | undefined
}): readonly string[] => {
  const steps = [
    ...(config.automations ?? []).flatMap((automation) => flattenActions(automation.actions)),
    ...(config.actions ?? []).flatMap((template) => flattenActions([template.action])),
  ] as ReadonlyArray<Readonly<Record<string, unknown>>>
  return [
    ...new Set([
      ...steps.flatMap(folderNamesOfStep),
      ...(config.automations ?? []).flatMap(folderNamesOfTriggers),
      ...(config.agents ?? []).flatMap(folderNamesOfAgent),
    ]),
  ].toSorted()
}
