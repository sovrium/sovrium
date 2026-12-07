/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Layer } from 'effect'
import { UploadLedger } from '@/application/ports/services/upload-ledger'
import { uploadSpoolMaxBytes } from '@/domain/models/process-env/upload-spool'
import type {
  UploadHolding,
  UploadLedgerShape,
  UploadOpenRefusal,
} from '@/application/ports/services/upload-ledger'

/**
 * The most uploads one client address may have in progress at once: an engine
 * constant, above the six connections a browser opens to one host, and with
 * room for an office behind one address.
 */
export const MAX_UPLOADS_PER_ADDRESS = 8

/** One upload in progress: who sent it, and what it reserved. */
interface Entry {
  readonly address: string | undefined
  bytes: number
}

/**
 * A ledger whose spool cap is read from `capOf` at each decision, so an
 * operator's value is read where it is used. Holdings are kept in the order
 * they opened: the oldest always proceeds, so the cap never starves every
 * upload at once.
 */
export const makeUploadLedger = (capOf: () => number): UploadLedgerShape => {
  const holdings = new Map<number, Entry>()
  const counter = { next: 0 }
  const reserved = (): number => [...holdings.values()].reduce((sum, entry) => sum + entry.bytes, 0)
  const fromAddress = (address: string | undefined): number =>
    address === undefined
      ? 0
      : [...holdings.values()].filter((entry) => entry.address === address).length
  const oldest = (): number | undefined => holdings.keys().next().value
  const holdingOf = (id: number, entry: Entry): UploadHolding => ({
    reserve: (bytes) => {
      if (!holdings.has(id)) return 'reserved'
      if (reserved() + bytes > capOf() && oldest() !== id) return 'spool-full'
      entry.bytes += bytes
      return 'reserved'
    },
    othersReserved: () => reserved() - (holdings.has(id) ? entry.bytes : 0),
    release: () => {
      holdings.delete(id)
    },
  })
  return {
    open: ({ address, declared }): UploadHolding | UploadOpenRefusal => {
      if (fromAddress(address) >= MAX_UPLOADS_PER_ADDRESS) return 'too-many'
      const held = reserved()
      const cap = capOf()
      if (holdings.size > 0 && (held >= cap || held + (declared ?? 0) > cap)) return 'spool-full'
      const id = counter.next
      counter.next += 1
      const entry: Entry = { address, bytes: 0 }
      holdings.set(id, entry)
      return holdingOf(id, entry)
    },
    reserved,
  }
}

/**
 * The ledger of this process, its spool cap read from `UPLOAD_SPOOL_MAX_BYTES`.
 * One per process by design: every server the process runs spools into the
 * same disk, so they share one budget.
 */
export const processUploadLedger: UploadLedgerShape = makeUploadLedger(() =>
  uploadSpoolMaxBytes(process.env)
)

/**
 * {@link UploadLedger} over {@link processUploadLedger}: every runtime the
 * process builds is handed the same ledger, so the servers it runs share one
 * budget.
 */
export const UploadLedgerLive = Layer.succeed(UploadLedger, processUploadLedger)
