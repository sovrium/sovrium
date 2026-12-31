/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The storage key `sovrium seed` gives a file it uploads (`@asset:file`
 * references). An upload's own key, `<uuid>-<filename>` with a random prefix,
 * is drawn by the `buildUploadStorageKey` use-case
 * (`application/use-cases/buckets/upload-key.ts`); a seeded key keeps the same
 * shape with a DERIVED prefix, so a replay of an unchanged seed is a no-op.
 */

/** What identifies one seeded attachment slot, for {@link buildSeededStorageKey}. */
export interface SeededAssetSlot {
  /** The seeded table. */
  readonly table: string
  /** The seed row's `key:`. */
  readonly key: string
  /** The attachment field. */
  readonly field: string
  /** The customer organisation the row belongs to, in an app serving several. */
  readonly organizationId?: string | undefined
  /** The file's position in the field, 0 for a single attachment. */
  readonly position: number
  /** The file's own name — the suffix every reader recovers by stripping the prefix. */
  readonly filename: string
  /** The file's bytes. */
  readonly bytes: Uint8Array
}

/** The same place, for a file known by the SHA-256 of its bytes, in hexadecimal. */
export type SeededDigestSlot = Omit<SeededAssetSlot, 'bytes'> & { readonly digest: string }

const sha256Hex = (input: string | Uint8Array): string =>
  new Bun.CryptoHasher('sha256').update(input).digest('hex')

/**
 * The storage key of a file `sovrium seed` uploads: `<prefix>-<filename>`, the
 * same shape as an upload's key (`buildUploadStorageKey`), but the prefix is DERIVED rather
 * than drawn — from the row (table and key), the field, the position in it and
 * the SHA-256 of the bytes.
 *
 * A random prefix gave every replay a new key, so an unchanged seed rewrote
 * every attachment column and reported rows as updated. Derived, the same row
 * with the same file gets the same key and stays unchanged; a changed file gets
 * a new key. The row and slot are in the hash, not only the bytes, so two slots
 * holding the same file are still two objects: deleting one record's file never
 * deletes another's. The same folder seeded in two customer organisations makes
 * two objects too, one per organisation.
 *
 * The prefix is shaped as a version-8 UUID (RFC 9562's custom layout), so
 * `stripStorageKeyUuidPrefix` and every reader that recovers the filename keep
 * working unchanged.
 */
export const buildSeededStorageKey = ({ bytes, ...slot }: SeededAssetSlot): string =>
  seededStorageKeyOf({ ...slot, digest: sha256Hex(bytes) })

/** The key {@link buildSeededStorageKey} gives a file, worked out without reading it. */
export const seededStorageKeyOf = (slot: SeededDigestSlot): string => {
  const hex = sha256Hex(
    [
      'sovrium.seed',
      slot.table,
      slot.key,
      slot.field,
      String(slot.position),
      slot.digest,
      ...(slot.organizationId === undefined ? [] : [slot.organizationId]),
    ].join('\0')
  )
  const variant = ((Number.parseInt(hex.charAt(16), 16) & 0x3) | 0x8).toString(16)
  const prefix = [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-')
  return `${prefix}-${slot.filename}`
}
