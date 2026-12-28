/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which stored files an attachment value names, whatever shape it is written
 * in: a bare key, a download address, or an object carrying either. One reading
 * for the write that names a file, the write that lets one go, and the question
 * of who still names it, so no two of them disagree about one cell.
 *
 * Pure: a value in, keys out.
 */

import { parseJsonArrayCell, parseJsonObjectCell } from '@/domain/kernel/sql/sqlite-json-cell'
import { parseBucketFileUrl } from '@/domain/kernel/url/bucket-file-url'

/** The storage key a bucket download URL (public `files/` or signed form) addresses. */
const keyFromBucketUrl = (url: unknown): string | undefined =>
  typeof url === 'string' ? parseBucketFileUrl(url)?.key : undefined

/**
 * Every key an object-shaped attachment item references: its `key`, and the
 * key inside its `url` and its `signedUrl`. ALL of them, not the first found —
 * each reader picks its own (the record enricher reads `key`, the
 * `ai/transcribe` step reads `key` else the first URL, the purge reads `url`),
 * so a value is admissible only when every address it carries is.
 */
const referencedKeysOfObject = (record: Readonly<Record<string, unknown>>): readonly string[] => {
  // What else the object carries changes nothing: an inline `{ name, content }`
  // payload names no stored file by having neither a key nor an address, and
  // one that has either names that file as any other object does.
  const { key } = record
  return [
    typeof key === 'string' && key.length > 0 ? key : undefined,
    keyFromBucketUrl(record['url']),
    keyFromBucketUrl(record['signedUrl']),
  ].filter((candidate): candidate is string => candidate !== undefined)
}

/** The storage keys one attachment ITEM references (none when it names no stored file). */
const referencedKeys = (item: unknown): readonly string[] => {
  if (typeof item === 'string') {
    return item.length === 0 ? [] : [keyFromBucketUrl(item) ?? item]
  }
  if (typeof item !== 'object' || item === null || Array.isArray(item)) return []
  return referencedKeysOfObject(item as Readonly<Record<string, unknown>>)
}

/**
 * Every EXISTING storage key an attachment value names, de-duplicated.
 *
 * A reference can also arrive as an object carrying `key`,
 * a `url` or a `signedUrl` in either bucket download form (read by
 * `parseBucketFileUrl`, the parser every downstream reader shares) — the shapes
 * the read path and the multipart form path produce, and so the shapes a
 * client can echo back. Inline `{ name, content }` payloads are skipped: they
 * carry bytes, not a reference. So is an object whose URL is external: it
 * names no stored file, and no reader resolves one out of it.
 */
export const extractAttachmentReferences = (value: unknown): readonly string[] => [
  ...new Set((Array.isArray(value) ? value : [value]).flatMap(referencedKeys)),
]

/** Whether one item sends bytes (`{ name, content }`) and names a stored file at once. */
const isTwoFilesAtOnce = (item: unknown): boolean => {
  if (typeof item !== 'object' || item === null) return false
  const { name, content } = item as { readonly name?: unknown; readonly content?: unknown }
  return typeof name === 'string' && typeof content === 'string' && referencedKeys(item).length > 0
}

/**
 * Whether an attachment value holds an object that both carries a file's bytes
 * and names a stored one. It says two different things, so no write takes it,
 * whoever may name that file.
 */
export const mixesContentAndReference = (value: unknown): boolean =>
  (Array.isArray(value) ? value : [value]).some(isTwoFilesAtOnce)

/** A stored attachment cell as its readers see it: SQLite hands a JSON-valued column back as text. */
const decodedCell = (value: unknown): unknown =>
  parseJsonArrayCell(value) ?? parseJsonObjectCell(value) ?? value

/**
 * Every stored file a STORED attachment cell names: {@link extractAttachmentReferences}
 * over the cell as its readers see it, a JSON text decoded first. The one
 * reading of a cell for whoever asks which files a record held before a write.
 */
export const referencesInCell = (value: unknown): readonly string[] =>
  extractAttachmentReferences(decodedCell(value))
