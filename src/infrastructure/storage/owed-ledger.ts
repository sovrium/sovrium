/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows of the ledger of owed byte deletes (`owed-deletes.ts` runs them).
 *
 * An entry is a key, the STORE its bytes are owed on (`store-identity.ts`),
 * and a TOKEN. Every owe writes a fresh token; owing a key already owed on the
 * same store replaces its token and keeps its first date, so the oldest debts
 * are still retried first. A clear removes the entry only while it still holds
 * the token the clearing attempt read or wrote: a debt owed again in between
 * is newer than that attempt, and stays owed.
 *
 * An entry also names the customer organisation whose file it was, when it was
 * one's ({@link owedKeysOf}): the row that said so is gone, and that
 * organisation is not erased while bytes of its own are still owed. The bytes
 * at a key are deleted once, whoever owed them, so an entry never loses that
 * name: owed again for nobody it keeps it, and an organisation named later
 * takes its place.
 *
 * An entry may also carry the earliest time a retry may run it (`not_before`;
 * none means now): an upload whose answer timed out owes its key with a wait,
 * since its request may still land. A retry passes over an entry whose time
 * has not come, and keeps it counted. Owing a key already owed keeps the later
 * of the two times, so a wait is never shortened.
 */

import { and, count, eq, gt, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm'
import { owedObjectDeletesTable } from '@/infrastructure/database/drizzle/dialect-schema'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { PortableQueries } from '@/infrastructure/database/drizzle/portable-db'

/** A catalog client or an open transaction: whatever the ledger is written through. */
export type LedgerWriter = Readonly<PortableQueries>

/** One owed delete: the key, the store it is owed on, and the token of its latest owe. */
export interface OwedEntry {
  readonly key: string
  readonly store: string
  readonly token: string
  /** The earliest time a retry may run it, when it waits; read only where a retry decides. */
  readonly notBefore?: Date | null
}

/** Whether `entry` may be retried at `now`: it waits for nothing, or its time has come. */
export const isOwedDeleteDue = (entry: Readonly<OwedEntry>, now: Date): boolean =>
  entry.notBefore === undefined ||
  entry.notBefore === null ||
  entry.notBefore.getTime() <= now.getTime()

/** How many keys one ledger statement binds: well under every dialect's parameter limit. */
const LEDGER_CHUNK = 500

const chunksOf = (keys: readonly string[]): readonly (readonly string[])[] =>
  Array.from({ length: Math.ceil(keys.length / LEDGER_CHUNK) }, (_, n) =>
    keys.slice(n * LEDGER_CHUNK, (n + 1) * LEDGER_CHUNK)
  )

/** Whose files a delete is owed for, and when it may first run. */
export interface OwedFor {
  /** The customer organisation the files were of; `null` says they were of none, or that nobody knows. */
  readonly organizationId: string | null
  readonly notBefore?: Date | undefined
}

/**
 * Record that the bytes of `keys` are owed a delete on `store`, answering each
 * key's fresh token. Call it in the transaction that removes their catalog
 * rows. A key already owed on that store keeps its entry and its first date,
 * and takes the new token. `notBefore` is the earliest time a retry may run
 * the delete (none: now); a key already owed keeps the later of its own time
 * and this one, and the organisation it names unless this one names another.
 */
export const oweByteDeletes = async (
  writer: LedgerWriter,
  store: string,
  keys: readonly string[],
  { notBefore, organizationId }: OwedFor
): Promise<ReadonlyMap<string, string>> => {
  const owed = owedObjectDeletesTable()
  const tokens = new Map([...new Set(keys)].map((key) => [key, crypto.randomUUID()] as const))
  const proposed = sql`excluded.${sql.identifier('not_before')}`
  for (const chunk of chunksOf([...tokens.keys()])) {
    await writer
      .insert(owed)
      .values(
        chunk.map((key) => ({
          store,
          key,
          token: tokens.get(key) ?? '',
          notBefore: notBefore ?? null,
          organizationId,
        }))
      )
      .onConflictDoUpdate({
        target: [owed.store, owed.key],
        set: {
          token: sql`excluded.${sql.identifier('token')}`,
          // The later of the two times; a NULL on either side is the other.
          notBefore: sql`CASE WHEN ${proposed} IS NULL OR ${owed.notBefore} >= ${proposed} THEN ${owed.notBefore} ELSE ${proposed} END`,
          organizationId: sql`coalesce(excluded.${sql.identifier('organization_id')}, ${owed.organizationId})`,
        },
      })
  }
  return tokens
}

/**
 * The delete of `key`'s bytes is no longer owed: the store confirmed it, or
 * found nothing. Removes the entry only while it holds `token`, the token the
 * clearing attempt read or wrote; a newer owe keeps it.
 */
export const clearOwedDelete = async (
  client: Readonly<PortableDb>,
  key: string,
  token: string
): Promise<void> => {
  const owed = owedObjectDeletesTable()
  await client.delete(owed).where(and(eq(owed.key, key), eq(owed.token, token)))
}

/** {@link clearOwedDelete} for each of `entries`, in one statement: a token is one entry's alone. */
export const clearOwedDeletes = async (
  client: Readonly<PortableDb>,
  entries: readonly OwedEntry[]
): Promise<void> => {
  if (entries.length === 0) return
  const owed = owedObjectDeletesTable()
  await client.delete(owed).where(
    and(
      inArray(
        owed.key,
        entries.map((entry) => entry.key)
      ),
      inArray(
        owed.token,
        entries.map((entry) => entry.token)
      )
    )
  )
}

/** The keys among `keys` whose bytes are still owed a delete, on any store. */
export const owedKeysAmong = async (
  client: Readonly<PortableDb>,
  keys: readonly string[]
): Promise<readonly string[]> => [
  ...new Set((await owedEntriesAmong(client, keys)).map((entry) => entry.key)),
]

/** The keys whose bytes are still owed a delete for files of `organizationId`, and where. */
export const owedKeysOf = async (
  client: Readonly<PortableDb>,
  organizationId: string
): Promise<readonly { readonly key: string; readonly store: string }[]> => {
  const owed = owedObjectDeletesTable()
  return client
    .select({ key: owed.key, store: owed.store })
    .from(owed)
    .where(eq(owed.organizationId, organizationId))
}

/** The entries owed for any of `keys`, on every store. */
export const owedEntriesAmong = async (
  client: Readonly<PortableDb>,
  keys: readonly string[]
): Promise<readonly OwedEntry[]> => {
  const owed = owedObjectDeletesTable()
  const found = await Promise.all(
    chunksOf(keys).map((chunk) =>
      client
        .select({ key: owed.key, store: owed.store, token: owed.token, notBefore: owed.notBefore })
        .from(owed)
        .where(inArray(owed.key, [...chunk]))
    )
  )
  return found.flat()
}

/** The oldest `limit` entries owed on `store` whose time has come at `now`. */
export const oldestOwedOn = async (
  client: Readonly<PortableDb>,
  store: string,
  limit: number,
  now: Date
): Promise<readonly OwedEntry[]> => {
  const owed = owedObjectDeletesTable()
  return client
    .select({ key: owed.key, store: owed.store, token: owed.token })
    .from(owed)
    .where(and(eq(owed.store, store), or(isNull(owed.notBefore), lte(owed.notBefore, now))))
    .orderBy(owed.createdAt)
    .limit(limit)
}

/** How many entries owed on `store` wait, at `now`, for a time that has not come. */
export const owedWaitingOn = async (
  client: Readonly<PortableDb>,
  store: string,
  now: Date
): Promise<number> => {
  const owed = owedObjectDeletesTable()
  const rows = await client
    .select({ waiting: count() })
    .from(owed)
    .where(and(eq(owed.store, store), gt(owed.notBefore, now)))
  return Number(rows[0]?.waiting ?? 0)
}

/** How many deletes are owed on each store other than `store`. */
export const owedElsewhere = async (
  client: Readonly<PortableDb>,
  store: string
): Promise<readonly { readonly store: string; readonly owed: number }[]> => {
  const owed = owedObjectDeletesTable()
  const rows = await client
    .select({ store: owed.store, owed: count() })
    .from(owed)
    .where(ne(owed.store, store))
    .groupBy(owed.store)
    .orderBy(owed.store)
  return rows.map((row) => ({ store: row.store, owed: Number(row.owed) }))
}

/** How many deletes are owed on each store, the largest count first. */
export const owedPerStore = async (
  client: Readonly<PortableDb>
): Promise<readonly { readonly store: string; readonly owed: number }[]> => {
  const owed = owedObjectDeletesTable()
  const rows = await client
    .select({ store: owed.store, owed: count() })
    .from(owed)
    .groupBy(owed.store)
    .orderBy(owed.store)
  return rows
    .map((row) => ({ store: row.store, owed: Number(row.owed) }))
    .toSorted((a, b) => b.owed - a.owed)
}

/** Every entry owed on `store`: what a forget reads before it removes anything. */
export const owedEntriesOn = async (
  client: Readonly<PortableDb>,
  store: string
): Promise<readonly OwedEntry[]> => {
  const owed = owedObjectDeletesTable()
  return client
    .select({ key: owed.key, store: owed.store, token: owed.token })
    .from(owed)
    .where(eq(owed.store, store))
}

/**
 * Remove exactly `entries` from the ledger, each only while it still holds the
 * token it was read with: a delete owed again since is newer, and stays.
 * Answers how many it removed. Call it in the transaction that records the
 * forget.
 */
export const removeOwedEntries = async (
  writer: LedgerWriter,
  entries: readonly OwedEntry[]
): Promise<number> => {
  const owed = owedObjectDeletesTable()
  let removed = 0
  for (const entry of entries) {
    const rows = await writer
      .delete(owed)
      .where(and(eq(owed.store, entry.store), eq(owed.key, entry.key), eq(owed.token, entry.token)))
      .returning({ key: owed.key })
    removed += rows.length
  }
  return removed
}
