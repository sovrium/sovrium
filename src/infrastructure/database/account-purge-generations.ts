/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { publishTableResyncs } from '@/infrastructure/realtime/record-change-publisher'
import { bumpWriteGenerations } from '@/infrastructure/server/cache/write-generations'
import type { PurgeTableAuthorship } from './account-purge-authorship'

/**
 * Once a committed erasure has changed the app's tables, move the write
 * generation of every table it may have changed, then tell every open page
 * reading one of them to read it again.
 *
 * An erasure writes app tables in several ways: it deletes the rows she
 * authored or a required person field names her in (and, by the database's
 * cascades, the rows that go with them), deletes the bookings she made, empties
 * the stamps and person fields naming her on rows that stay (the closing delete
 * of her account sets every one-person field naming her to null), takes her out
 * of every list of people and strips her from the signatures she gave. Which
 * tables a foreign key reached is not reported back, so every table the erasure
 * was handed (all the app's tables, from every caller) is counted, with the
 * tables its rows cascade to. An erasure is rare; an answer cached from before
 * it must never be served after it, and a screen must not keep showing her rows.
 *
 * Each of those tables receives ONE `resync` notice carrying its name and
 * nothing else — no row, no id, no field, no mutation id — delivered to every
 * subscriber whose grant lets her read the table, without judging a row (the
 * rows are gone). No per-row change is published: a change event would carry
 * the erased row's id, tied to the person whose data is being removed
 * (standing rule S5), and a change an automation's run made to one of these
 * tables, still held to be merged with others, is dropped rather than published
 * after it. Called once the erasure's transaction has committed, so
 * no reader can cache the state before it under the moved generation, nor read
 * it again before the commit.
 */
export const announceErasedTables = (
  appId: string,
  appTables: readonly PurgeTableAuthorship[]
): void =>
  announceErasedTableNames(
    appId,
    appTables.flatMap((table) => [
      table.name,
      ...(table.cascadedBy ?? []).map((child) => child.table),
    ])
  )

/**
 * Once a committed erasure changed `tableNames`, move each one's write
 * generation and send it ONE `resync` notice naming the table and nothing
 * else: no row, no id, no field, no mutation id (a table named twice is told
 * once). The one announcement every erasure makes, whatever it erased: an
 * account, or one signer of a signature request (her signature cell redacted
 * on the record, `SignatureEvidenceRepository.eraseSigner`). Called after the
 * erasure's transaction committed, never inside it.
 */
export const announceErasedTableNames = (appId: string, tableNames: readonly string[]): void => {
  const reached = [...new Set(tableNames)]
  bumpWriteGenerations(appId, reached)
  publishTableResyncs({ appId, tableNames: reached, erased: true })
}
