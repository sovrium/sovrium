/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { WRITE_UI_STRINGS } from '@/domain/models/app/languages/interpreter-ui-strings-write'

/**
 * What a write answer says it changed (the `X-Sovrium-Wrote` receipt, read in
 * the browser), and what the page says about its own writes, in the page
 * language: the `write.*` words the server wrote on `<html>`, else English.
 * Read by the write entry point (`apply-write.ts`) and by every element that
 * marks a pending record.
 */

/** One table a write changed, and the records when the answer names them. */
export interface WrittenTable {
  readonly table: string
  readonly ids?: readonly string[] | undefined
  /** The written records the writer could read before the write and cannot after it. */
  readonly gone?: readonly string[] | undefined
}

/** What a write answer says it changed (`X-Sovrium-Wrote`). */
export interface Receipt {
  readonly tables: readonly WrittenTable[]
  readonly pending?: boolean
  readonly incomplete?: boolean
}

/** Read a receipt header; anything that is not one reads as none. */
export function parseReceipt(header: string | null | undefined): Receipt | undefined {
  if (!header) return undefined
  try {
    const value = JSON.parse(header) as {
      readonly tables?: unknown
      readonly pending?: unknown
      readonly incomplete?: unknown
    }
    if (!Array.isArray(value.tables)) return undefined
    const tables = (value.tables as readonly unknown[]).flatMap((entry): WrittenTable[] => {
      const { table, ids, gone } = (entry ?? {}) as {
        readonly table?: unknown
        readonly ids?: unknown
        readonly gone?: unknown
      }
      if (typeof table !== 'string') return []
      return [
        {
          table,
          ...(Array.isArray(ids) && { ids: ids.map(String) }),
          ...(Array.isArray(gone) && gone.length > 0 && { gone: gone.map(String) }),
        },
      ]
    })
    return {
      tables,
      ...(value.pending === true && { pending: true }),
      ...(value.incomplete === true && { incomplete: true }),
    }
  } catch {
    return undefined
  }
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** The page's own words for its writes, as the server wrote them on `<html>`. */
export const pageWords = (): Readonly<Record<string, string>> => {
  try {
    const declared = document.documentElement.getAttribute('data-write-words')
    return declared ? (JSON.parse(declared) as Record<string, string>) : {}
  } catch {
    return {}
  }
}

/** A `write.*` word in the page language, `{name}` filled from `values`. */
export function writeWord(key: string, values: Readonly<Record<string, string | number>> = {}) {
  const own = typeof document === 'undefined' ? undefined : pageWords()[key]
  const text = own ?? WRITE_UI_STRINGS[key]?.['en'] ?? key
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match
  )
}

/** What a refusal says, by its status: none at all for a value refused inline. */
export function refusalWord(status: number | undefined, message?: string): string {
  if (status === undefined) return writeWord('write.offline')
  if (status === 404) return writeWord('write.gone')
  if (status === 409) return writeWord('write.conflict')
  if (status === 400 && message) return message
  return writeWord('write.notSaved')
}

/** The request header a write names itself with. */
export const MUTATION_ID_HEADER = 'X-Sovrium-Mutation-Id'

/** The answer header naming what a write changed. */
export const WRITE_RECEIPT_HEADER = 'X-Sovrium-Wrote'

/** What the server answered a write: its status, its receipt and its body; no status when it never did. */
export interface WriteAnswer {
  readonly status: number | undefined
  readonly receipt?: string | null | undefined
  readonly body?: unknown
  /** How long a refusal for too many writes asks to wait (`Retry-After`). */
  readonly retryAfter?: string | null | undefined
}

/** The answer a `fetch` resolved or rejected with, its body read as JSON when it has one. */
export async function answerOf(response: Response | undefined): Promise<WriteAnswer> {
  if (response === undefined) return { status: undefined }
  const body: unknown = await response.json().catch(() => undefined)
  return {
    status: response.status,
    receipt: response.headers.get(WRITE_RECEIPT_HEADER),
    retryAfter: response.headers.get('retry-after'),
    body,
  }
}
