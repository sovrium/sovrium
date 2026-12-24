/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every answer of the stdio MCP within one ceiling, and never cut silently.
 *
 * A list or a file larger than one answer comes in WINDOWS that carry
 * `partial` (`total`, `next`, `how`); a tree (the schema, the config) comes as
 * an INDEX of the node asked for, naming the paths to ask next. A refusal fits
 * too. The measuring and the windowing are pure and live in the domain
 * (`answer-window`, `json-schema-index`, `config-tree-index`); this module
 * decides which window each tool answers, and words the `how`.
 *
 * @see src/application/use-cases/config/config-mcp-tool-call.ts — the dispatcher that calls it
 */

import { resolveConfigPath, configChildren } from '@/domain/kernel/config-parsing/config-tree-index'
import {
  expandSchemaWithin,
  fitIndexChildren,
  indexSchemaNode,
  searchSchema,
} from '@/domain/kernel/config-parsing/json-schema-index'
import {
  resolveJsonSchemaPath,
  type JsonSchemaNode,
} from '@/domain/kernel/config-parsing/json-schema-path'
import {
  ANSWER_CEILING_BYTES,
  filePartRanges,
  fitsWithin,
  shrinkToFit,
  windowFile,
  windowList,
  type ByteRange,
  type PartialNote,
} from '@/domain/kernel/format/answer-window'
import type {
  ConfigReadPayload,
  ConfigToolOutcome,
  ConfigValidatePayload,
} from '@/application/use-cases/config/config-mcp-tool-call'

/** JSON-RPC `Invalid params`, as the dispatcher refuses an unresolvable argument. */
const INVALID_PARAMS = -32_602

/** The `offset` argument of a windowed tool: where the asked part starts. */
export const readOffset = (args: Readonly<Record<string, unknown>>): number => {
  const { offset } = args
  return typeof offset === 'number' && Number.isFinite(offset) ? Math.max(0, Math.trunc(offset)) : 0
}

/** A string argument, trimmed; `undefined` when absent or blank. */
const readText = (args: Readonly<Record<string, unknown>>, key: string): string | undefined => {
  const value = args[key]
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

const withPartial = (partial: PartialNote | undefined): { readonly partial?: PartialNote } =>
  partial === undefined ? {} : { partial }

const result = (payload: unknown): ConfigToolOutcome => ({ kind: 'result', payload })

// ---------------------------------------------------------------------------
// Lists: findings, files
// ---------------------------------------------------------------------------

const NEXT_PART = 'This is one part: call again with partial.next for the following ones.'

/** `_config_validate`, in windows of findings; the notices kept to half an answer. */
export const answerValidate = (
  payload: ConfigValidatePayload,
  args: Readonly<Record<string, unknown>>
): unknown => {
  const notices = shrinkToFit(payload.notices, ANSWER_CEILING_BYTES / 2)
  return windowList({
    items: payload.findings,
    offset: readOffset(args),
    build: (findings, partial) => ({
      valid: payload.valid,
      findings,
      notices,
      ...withPartial(partial),
    }),
    nextArgs: (offset) => ({ offset }),
    how: `${NEXT_PART} Fixing these first may also clear later ones.`,
  })
}

/** `_config_status`, in windows of the last reload's findings; anything else whole. */
export const answerStatus = (
  status: Readonly<Record<string, unknown>>,
  args: Readonly<Record<string, unknown>>
): unknown => {
  const { lastReload } = status
  const reload =
    typeof lastReload === 'object' && lastReload !== null
      ? (lastReload as Readonly<Record<string, unknown>>)
      : undefined
  const findings = reload?.['findings']
  if (reload === undefined || !Array.isArray(findings))
    return shrinkToFit(status, ANSWER_CEILING_BYTES)
  return windowList({
    items: findings as ReadonlyArray<unknown>,
    offset: readOffset(args),
    build: (items, partial) => ({
      ...status,
      lastReload: { ...reload, findings: items },
      ...withPartial(partial),
    }),
    nextArgs: (offset) => ({ offset }),
    how: `The last reload's findings come in parts. ${NEXT_PART}`,
  })
}

/** `_config_list_files`, in windows of files. */
export const answerListFiles = (
  files: ReadonlyArray<unknown>,
  args: Readonly<Record<string, unknown>>
): unknown =>
  windowList({
    items: files,
    offset: readOffset(args),
    build: (items, partial) => ({ files: items, ...withPartial(partial) }),
    nextArgs: (offset) => ({ offset }),
    how: `The files come in parts. ${NEXT_PART}`,
  })

const READ_FILE_HOW =
  'The file comes in parts of whole lines: call again with partial.next until it is gone, ' +
  'and join the parts in order. sha256 is the whole file’s.'

/** One config file, as `_config_read_file` reads it whole. */
export interface ConfigFileBytes {
  readonly path: string
  readonly content: string
  readonly sha256: string
}

/** The parts `_config_read_file` answers for a file, first to last; none when it fits whole. */
export const readFileParts = (file: ConfigFileBytes): ReadonlyArray<ByteRange> =>
  filePartRanges({ ...file, how: READ_FILE_HOW })

/** `_config_read_file`'s payload in parts of whole lines, each with the whole file's digest. */
export const answerReadFile = (
  outcome: ConfigToolOutcome,
  args: Readonly<Record<string, unknown>>
): ConfigToolOutcome => {
  if (outcome.kind !== 'result') return outcome
  const { path, content, sha256 } = outcome.payload as Readonly<Record<string, unknown>>
  if (typeof path !== 'string' || typeof content !== 'string' || typeof sha256 !== 'string')
    return outcome
  return result(
    windowFile({
      path,
      content,
      sha256,
      offset: readOffset(args),
      how: READ_FILE_HOW,
    })
  )
}

// ---------------------------------------------------------------------------
// Refusals
// ---------------------------------------------------------------------------

/**
 * A refusal within the ceiling, counted over what reaches the client: the
 * code, the message and the data. A write refused with more findings than fit
 * carries the first ones and says how many there are in all.
 */
export const fitRefusal = (outcome: ConfigToolOutcome): ConfigToolOutcome => {
  if (outcome.kind !== 'refused') return outcome
  const message = shrinkToFit(outcome.message, ANSWER_CEILING_BYTES / 2) as string
  const { code } = outcome
  const data = outcome.data as Readonly<Record<string, unknown>> | undefined
  const findings = data?.['findings']
  if (data === undefined || !Array.isArray(findings)) {
    const fitted = shrinkToFit({ code, message, data: outcome.data }, ANSWER_CEILING_BYTES) as {
      readonly data?: unknown
    }
    return { ...outcome, message, ...(fitted.data === undefined ? {} : { data: fitted.data }) }
  }
  const fitted = windowList({
    items: findings as ReadonlyArray<unknown>,
    offset: 0,
    build: (items, partial) => ({
      code,
      message,
      data: { ...data, findings: items, ...withPartial(partial) },
    }),
    how: 'Only the first findings fit one answer: fix these and send the file again.',
  }) as { readonly data: unknown }
  return { ...outcome, message, data: fitted.data }
}

// ---------------------------------------------------------------------------
// Trees: the schema, the config
// ---------------------------------------------------------------------------

const ASK_DEEPER =
  'Ask again with path set to one of these (deeper with dots, as in tables.fields.currency), or with search set to a word.'

/** An index answer for a node of a tree, fitted to the ceiling. */
const indexAnswer = (
  head: Readonly<Record<string, unknown>>,
  entries: ReadonlyArray<{ readonly segment: string; readonly description: string }>,
  how: string
): unknown =>
  fitIndexChildren(
    entries,
    (children) => ({ ...head, children, partial: { total: entries.length, how } }),
    ANSWER_CEILING_BYTES
  )

/** The dotted path refused, naming what does resolve, within the ceiling. */
const unknownSegment = (segment: string, resolved: string, available: ReadonlyArray<string>) => {
  const where = resolved === '' ? 'the config root' : `\`${resolved}\``
  const keys =
    available.length > 0
      ? `Keys that resolve here: ${available.join(', ')}.`
      : 'Nothing resolves below this point — it is not an object in the schema.'
  return fitRefusal({
    kind: 'refused',
    code: INVALID_PARAMS,
    message: `Unknown config path segment '${segment}' under ${where}. ${keys}`,
  })
}

/** `_config_schema` with `search`: the config paths holding a word, in windows. */
const answerSchemaSearch = (
  document: JsonSchemaNode,
  word: string,
  args: Readonly<Record<string, unknown>>
): ConfigToolOutcome => {
  const matches = searchSchema(document, word)
  return result(
    windowList({
      items: matches,
      offset: readOffset(args),
      build: (items, partial) => ({
        search: word,
        total: matches.length,
        matches: Object.fromEntries(items.map((match) => [match.path, match.description])),
        ...withPartial(partial),
      }),
      nextArgs: (offset) => ({ search: word, offset }),
      how: `${NEXT_PART} Ask with path set to one of these paths to read it.`,
    })
  )
}

/**
 * `_config_schema`: with no path, the index of the top-level keys, never the
 * document; with a path, that node whole (every `$ref` written out) when it
 * fits, else its index; with `search`, the paths holding a word.
 */
export const answerSchema = (
  document: JsonSchemaNode,
  args: Readonly<Record<string, unknown>>
): ConfigToolOutcome => {
  const word = readText(args, 'search')
  if (word !== undefined) return answerSchemaSearch(document, word, args)
  const path = readText(args, 'path') ?? ''
  const walked = resolveJsonSchemaPath(document, path)
  if (!walked.found) return unknownSegment(walked.segment, walked.resolved, walked.availableKeys)
  const whole =
    path === '' ? undefined : expandSchemaWithin(walked.schema, document, ANSWER_CEILING_BYTES)
  if (whole !== undefined) return result(whole)
  const index = indexSchemaNode(walked.schema, document, path)
  const how =
    path === ''
      ? `These are the config's top-level keys, not the whole schema. ${ASK_DEEPER} ` +
        'For the whole document, run `sovrium schema` in a shell.'
      : `\`${path}\` is too large for one answer, so this lists what it holds. ${ASK_DEEPER}`
  return result(
    indexAnswer(
      { ...(path === '' ? {} : { path }), kind: index.kind, description: index.description },
      index.entries,
      how
    )
  )
}

/**
 * `_config_read`: the redacted config whole when it fits; otherwise the index
 * of the node asked for. `path` reads one part of it, an entry of a list
 * addressed by its `name` (`tables.invoices`).
 */
export const answerRead = (
  payload: ConfigReadPayload,
  args: Readonly<Record<string, unknown>>
): ConfigToolOutcome => {
  const path = readText(args, 'path')
  const walked = resolveConfigPath(payload.config, path)
  if (!walked.found) return unknownSegment(walked.segment, walked.resolved, walked.available)
  const whole =
    path === undefined ? payload : { path, config: walked.value, configHash: payload.configHash }
  if (fitsWithin(whole)) return result(whole)
  const how =
    `${path === undefined ? 'The config' : `\`${path}\``} is too large for one answer, so this ` +
    'lists what it holds. Ask again with path set to one of these (a list entry by its name, as in tables.invoices).'
  const head = { ...(path === undefined ? {} : { path }), configHash: payload.configHash }
  const entries = configChildren(walked.value)
  // The files ride along when every child still fits beside them.
  const withFiles = indexAnswer({ ...head, files: payload.files }, entries, how) as {
    readonly children: Readonly<Record<string, string>>
  }
  return result(
    Object.keys(withFiles.children).length === entries.length
      ? withFiles
      : indexAnswer(head, entries, how)
  )
}
