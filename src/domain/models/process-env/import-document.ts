/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ceilings `sovrium import` holds a document to, when it reads a PDF, a
 * Word file, a Markdown file or a picture into a form.
 *
 * Each is an environment variable read and checked when an import of a
 * document starts: a value that is not a whole number greater than 0 refuses
 * the run naming the variable, before anything is read. An import of any other
 * file does not read them.
 */

/** The largest document read, in bytes: 20 MiB. */
export const DEFAULT_IMPORT_DOCUMENT_MAX_BYTES = 20 * 1024 * 1024

/** The most pages a PDF (or a Word file once converted) may hold. */
export const DEFAULT_IMPORT_DOCUMENT_MAX_PAGES = 50

/** The longest the whole read may take, conversion and the AI provider's answer included. */
export const DEFAULT_IMPORT_DOCUMENT_TIMEOUT_MS = 120_000

/** The most characters of a document's text sent to an AI provider: a fixed limit, not an option. */
export const IMPORT_DOCUMENT_MAX_TEXT_CHARS = 100_000

/** The three ceilings, resolved. */
export interface ImportDocumentCeilings {
  readonly maxBytes: number
  readonly maxPages: number
  readonly timeoutMs: number
}

/** The ceilings, or the sentence refusing the first variable that is not a whole number above 0. */
export type ImportDocumentCeilingsParse =
  | { readonly ok: true; readonly ceilings: ImportDocumentCeilings }
  | { readonly ok: false; readonly error: string }

/** Each variable, its unit and its default, in the order the ceilings are read. */
const VARIABLES: readonly (readonly [string, string, number])[] = [
  ['SOVRIUM_IMPORT_DOCUMENT_MAX_BYTES', 'bytes', DEFAULT_IMPORT_DOCUMENT_MAX_BYTES],
  ['SOVRIUM_IMPORT_DOCUMENT_MAX_PAGES', 'pages', DEFAULT_IMPORT_DOCUMENT_MAX_PAGES],
  ['SOVRIUM_IMPORT_DOCUMENT_TIMEOUT_MS', 'milliseconds', DEFAULT_IMPORT_DOCUMENT_TIMEOUT_MS],
]

const WHOLE_NUMBER = /^\d+$/

/** A set variable's value as a whole number above 0, or `undefined` when it is not one. */
const wholeNumberOf = (raw: string): number | undefined => {
  const trimmed = raw.trim()
  if (!WHOLE_NUMBER.test(trimmed)) return undefined
  const value = Number(trimmed)
  return Number.isSafeInteger(value) && value > 0 ? value : undefined
}

/** One variable's value, its default when unset, or the sentence refusing it. */
const readVariable = (
  env: Readonly<Record<string, string | undefined>>,
  [variable, unit, fallback]: readonly [string, string, number]
): number | string => {
  const raw = env[variable]
  if (raw === undefined || raw.trim() === '') return fallback
  return wholeNumberOf(raw) ?? `${variable} must be a whole number of ${unit} greater than 0.`
}

/** Read the three ceilings from an environment snapshot. */
export const parseImportDocumentCeilings = (
  env: Readonly<Record<string, string | undefined>>
): ImportDocumentCeilingsParse => {
  const [maxBytes, maxPages, timeoutMs] = VARIABLES.map((variable) => readVariable(env, variable))
  const refused = [maxBytes, maxPages, timeoutMs].find((value) => typeof value === 'string')
  if (typeof refused === 'string') return { ok: false, error: refused }
  return typeof maxBytes === 'number' &&
    typeof maxPages === 'number' &&
    typeof timeoutMs === 'number'
    ? { ok: true, ceilings: { maxBytes, maxPages, timeoutMs } }
    : { ok: false, error: 'SOVRIUM_IMPORT_DOCUMENT_* could not be read.' }
}
