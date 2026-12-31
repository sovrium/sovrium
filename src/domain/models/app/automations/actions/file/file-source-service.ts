/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which text a file action reads its file from, and whether that text is an
 * address on the web.
 *
 * One reading, shared by the handlers that read the file and by the rule that
 * judges a script's call before it runs (`script-outbound-service.ts`): what is
 * judged is what is read. Each function takes the props filled in, decoded or
 * as a script handed them over, and reads them as the decoded settings do: a
 * number or a boolean as its text, `null` as an empty text.
 */

type Props = Readonly<Record<string, unknown>>

/** Whether `source` is fetched over the network: any other text is a stored key, or its own bytes. */
export const isWebAddress = (source: string): boolean => /^https?:\/\//.test(source)

/** A prop as its decoded text; `undefined` when absent, or when no text can be read from it. */
const textOf = (value: unknown): string | undefined => {
  if (value === null) return ''
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : undefined
}

/** `text`, unless it is empty. */
const filled = (text: string | undefined): string | undefined => (text === '' ? undefined : text)

/** What `file/upload` reads. */
export const uploadSourceOf = (props: Props): string | undefined => filled(textOf(props['source']))

/** What `file/parseCsv` reads its rows from: nothing when it is given their text (`content`). */
export const csvSourceOf = (props: Props): string | undefined =>
  filled(textOf(props['content'])) === undefined
    ? filled(textOf(props['key']) ?? textOf(props['source']))
    : undefined

/** What `file/parseXlsx` reads its workbook from. */
export const workbookSourceOf = (props: Props): string | undefined =>
  filled(textOf(props['source'])) ?? filled(textOf(props['key']))
