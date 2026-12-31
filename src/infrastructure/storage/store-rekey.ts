/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Re-keying what is recorded under one store's identity to another identity
 * of the SAME store: a local folder that gained its mark (its owed deletes and
 * holds were recorded under its path), or a store an operator says she renamed
 * (`sovrium storage moved`: its file rows too). Run inside the caller's
 * transaction, so the re-key is all or nothing. Nothing here names a key.
 */

import { and, count, eq, inArray, isNotNull } from 'drizzle-orm'
import {
  fileStorageMetadataTable,
  owedObjectDeletesTable,
  replaceHoldsTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import type { LedgerWriter } from './owed-ledger'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** How many keys one statement binds: well under every dialect's parameter limit. */
const REKEY_CHUNK = 500

const chunksOf = (keys: readonly string[]): readonly (readonly string[])[] =>
  Array.from({ length: Math.ceil(keys.length / REKEY_CHUNK) }, (_, n) =>
    keys.slice(n * REKEY_CHUNK, (n + 1) * REKEY_CHUNK)
  )

/** What a re-key carried: file rows and owed deletes. */
export interface RekeyedRecords {
  readonly files: number
  readonly owed: number
}

/** The later of two waits; none on either side is the other. */
const laterWait = (a: Date | null | undefined, b: Date | null | undefined): Date | null =>
  a === null || a === undefined ? (b ?? null) : b === null || b === undefined || a >= b ? a : b

/**
 * Carry the deletes owed on `from` to `to`. A key owed on both is owed once,
 * on `to`, under a fresh token, the later of the two waits and whichever
 * organisation either names: a clearing attempt that read either entry finds its
 * token gone, and the delete stays owed until the next attempt confirms it.
 * Answers how many entries `from` held.
 */
const rekeyOwed = async (writer: LedgerWriter, from: string, to: string): Promise<number> => {
  const owed = owedObjectDeletesTable()
  const moving = await writer
    .select({ key: owed.key, notBefore: owed.notBefore, organizationId: owed.organizationId })
    .from(owed)
    .where(eq(owed.store, from))
  const movingEntry = new Map(moving.map((entry) => [entry.key, entry] as const))
  for (const chunk of chunksOf(moving.map((entry) => entry.key))) {
    const both = await writer
      .select({ key: owed.key, notBefore: owed.notBefore, organizationId: owed.organizationId })
      .from(owed)
      .where(and(eq(owed.store, to), inArray(owed.key, [...chunk])))
    const twice = both.map((entry) => entry.key)
    for (const entry of both) {
      const moved = movingEntry.get(entry.key)
      await writer
        .update(owed)
        .set({
          token: crypto.randomUUID(),
          notBefore: laterWait(entry.notBefore, moved?.notBefore),
          organizationId: entry.organizationId ?? moved?.organizationId ?? null,
        })
        .where(and(eq(owed.store, to), eq(owed.key, entry.key)))
    }
    if (twice.length > 0) {
      await writer.delete(owed).where(and(eq(owed.store, from), inArray(owed.key, twice)))
    }
    const once = chunk.filter((key) => !twice.includes(key))
    if (once.length > 0) {
      await writer
        .update(owed)
        .set({ store: to })
        .where(and(eq(owed.store, from), inArray(owed.key, once)))
    }
  }
  return moving.length
}

/** Which records a re-key carries: owed deletes and replace holds by default, file rows on request. */
export interface RekeyParts {
  readonly owed?: boolean
  readonly holds?: boolean
  readonly files: boolean
}

/**
 * Re-key the owed deletes and the replace holds recorded on `from` to `to`,
 * and the file rows too when `files` says so; a part set to `false` is left
 * alone (its table is not there yet). Run inside a transaction.
 */
export const rekeyStoreRecords = async (
  writer: LedgerWriter,
  move: { readonly from: string; readonly to: string } & RekeyParts
): Promise<RekeyedRecords> => {
  const { from, to } = move
  const owedMoved = move.owed === false ? 0 : await rekeyOwed(writer, from, to)
  if (move.holds !== false) {
    const holds = replaceHoldsTable()
    await writer.update(holds).set({ store: to }).where(eq(holds.store, from))
  }
  if (!move.files) return { files: 0, owed: owedMoved }
  const catalog = fileStorageMetadataTable()
  const filesMoved = await writer
    .update(catalog)
    .set({ store: to })
    .where(eq(catalog.store, from))
    .returning({ key: catalog.key })
  return { files: filesMoved.length, owed: owedMoved }
}

/** What is recorded on one store: file rows and owed deletes. */
export interface StoreRecordCount {
  readonly store: string
  readonly files: number
  readonly owed: number
}

/** How many file rows and owed deletes each store has, by identity. */
export const recordsPerStore = async (
  client: Readonly<PortableDb>
): Promise<readonly StoreRecordCount[]> => {
  const catalog = fileStorageMetadataTable()
  const owed = owedObjectDeletesTable()
  const files = await client
    .select({ store: catalog.store, n: count() })
    .from(catalog)
    .where(isNotNull(catalog.store))
    .groupBy(catalog.store)
  const debts = await client
    .select({ store: owed.store, n: count() })
    .from(owed)
    .groupBy(owed.store)
  const stores = [
    ...new Set([...files.map((row) => row.store ?? ''), ...debts.map((row) => row.store)]),
  ].filter((store) => store !== '')
  return stores
    .map((store) => ({
      store,
      files: Number(files.find((row) => row.store === store)?.n ?? 0),
      owed: Number(debts.find((row) => row.store === store)?.n ?? 0),
    }))
    .toSorted((a, b) => a.store.localeCompare(b.store))
}
