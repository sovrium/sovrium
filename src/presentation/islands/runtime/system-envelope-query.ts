/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { fetchCoalesced } from './coalesced-read'
import { seededQueryOptions, takeSeededRefusal } from './seed-page-data'
import { buildSystemQueryUrl } from './system-query-url'
import type { PlannedReads } from './planned-query'

/**
 * ONE cache entry per system read on a page, whoever reads it.
 *
 * A KPI tile and a chart bound to the same endpoint and static query ask the
 * server the same question: the analytics overview's three headline figures
 * and its time series come from one `/api/analytics/overview` envelope, and a
 * form's Insights figures and its per-day series from one aggregate read. They
 * used to be cached under two keys — `kpi-system-value` and
 * `chart-system-records`, the latter also keyed on `rowsKey` — so every
 * dashboard pairing a figure with its trend fetched the envelope twice.
 *
 * The entry holds the RAW envelope, keyed on the endpoint and the static query
 * only; each reader derives its own value with a `select`. The shared page
 * QueryClient's `staleTime` is what lets the reader that mounts second — the
 * chart, whose chunk is the heavier one — find the envelope already there.
 */

/** The static request every system-source binding shapes: an endpoint and its query. */
interface SystemEnvelopeSource {
  readonly endpoint: string
  readonly query?: Readonly<Record<string, string | number | boolean>> | undefined
}

/**
 * A read's cached outcome. A refusal (401 / 403 / 404 — signed out, not
 * allowed, or the anti-enumeration answer) is DATA rather than a throw: asking
 * again returns it again, so it is not retried, and each reader decides what a
 * refusal means for it. The body is kept for the reader that shows it.
 */
export type SystemEnvelopeResult =
  | {
      readonly kind: 'envelope'
      readonly envelope: unknown
      /** The tables the endpoint's answer named as what it read (`X-Sovrium-Read-Set`). */
      readonly reads?: readonly string[]
    }
  | { readonly kind: 'denied'; readonly status: number; readonly body: string }

const REFUSED_STATUSES: ReadonlySet<number> = new Set([401, 403, 404])

/** A failed read that is not a refusal; thrown, so the query retries it. */
export class SystemEnvelopeReadError extends Error {
  constructor(
    readonly status: number,
    readonly body: string
  ) {
    super(`${String(status)} ${body}`)
    this.name = 'SystemEnvelopeReadError'
  }
}

/**
 * What an envelope read reads: whatever its answer names. An endpoint whose
 * answer names nothing is read again after any write of the page.
 */
export const SYSTEM_ENVELOPE_READS: PlannedReads = { reads: 'answer', class: 'derived' }

/** The tables a read set header names, or `undefined` when there is none to read. */
const readSetOf = (header: string | null): readonly string[] | undefined => {
  try {
    const { tables } = JSON.parse(header ?? '') as { readonly tables?: unknown }
    return Array.isArray(tables)
      ? tables.flatMap((entry: unknown) => {
          const { table } = (entry ?? {}) as { readonly table?: unknown }
          return typeof table === 'string' ? [table] : []
        })
      : undefined
  } catch {
    return undefined
  }
}

/** The cache key every reader of one system read shares. */
export const systemEnvelopeQueryKey = (
  system: SystemEnvelopeSource | undefined
): readonly unknown[] => ['system-envelope', system?.endpoint, system?.query]

/**
 * Read the envelope, credentialed: system reads are session-gated. Coalesced
 * with any identical read in flight — a sidebar badge counting from the same
 * envelope as a tile is the same request. `read` is the door: a figure or a
 * chart hands in the one that sends a read model's read with the page's batch
 * (`systemReadDoor`). `signal` is the query's: the read is given up with it.
 */
export async function fetchSystemEnvelope(
  system: SystemEnvelopeSource | undefined,
  signal: AbortSignal | undefined,
  read: (url: string, signal: AbortSignal | undefined) => Promise<Response> = fetchCoalesced
): Promise<SystemEnvelopeResult> {
  if (!system?.endpoint) return { kind: 'denied', status: 0, body: '' }
  // A refusal the page's data block carries is this read's answer: nothing is sent.
  const refused = takeSeededRefusal(buildSystemQueryUrl(system))
  if (refused !== undefined && REFUSED_STATUSES.has(refused.status))
    return { kind: 'denied', ...refused }
  const res = await read(buildSystemQueryUrl(system), signal)
  if (REFUSED_STATUSES.has(res.status))
    return { kind: 'denied', status: res.status, body: await res.text() }
  if (!res.ok) throw new SystemEnvelopeReadError(res.status, await res.text())
  const reads = readSetOf(res.headers.get('x-sovrium-read-set'))
  return {
    kind: 'envelope',
    envelope: (await res.json()) as unknown,
    ...(reads !== undefined && { reads }),
  }
}

/**
 * The options a system read starting from the page's data block adds: the
 * envelope the server read for this reader, as the query's first data, when
 * the block carries one (`seed-page-data.ts`). Nothing otherwise.
 */
export const seededSystemEnvelope = (system: SystemEnvelopeSource | undefined) =>
  seededQueryOptions(
    system?.endpoint ? buildSystemQueryUrl(system) : undefined,
    (envelope: unknown): SystemEnvelopeResult => ({ kind: 'envelope', envelope })
  )
