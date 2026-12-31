/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The readers a page's render reads its own API's endpoints with, injected per
 * request by the page routes (`presentation/api/runtime/page-endpoint-readers.ts`).
 */

/**
 * Reads one page of rows from a system read ENDPOINT, server-side.
 *
 * Injected rather than implemented here because the presentation layer knows
 * neither the request origin nor the caller's cookies, and both are required:
 * a redirect computed from rows the visitor cannot see would leak the existence
 * of the first object. The live implementation lives beside the Hono context in
 * `presentation/api/runtime/page-endpoint-readers.ts` and reads in process,
 * as the page's own reader.
 *
 * Absent (a caller with no HTTP context — a unit test, a static build) the
 * redirect simply does not fire and the page renders, which is the same
 * degradation as an empty collection.
 */
export type ReadEndpointRows = (
  endpoint: string,
  rowsKey: string
) => Promise<readonly Record<string, unknown>[]>

/**
 * The renderer's server-side single-record reader, injected per request.
 *
 * Mirrors `ReadEndpointRows`: absent means "this render has no HTTP context"
 * (a static build), which degrades to the client marker, never to a 404.
 * `undefined` from the fetcher itself is a caller for whom the record does not
 * exist; a `SystemReadFailedError` rejection, a read that failed.
 */
export type ReadEndpointRecord = (
  endpoint: string,
  recordKey: string | undefined,
  /** The endpoint as configured, placeholders unfilled: what the page timing header names. */
  configuredEndpoint?: string
) => Promise<Readonly<Record<string, unknown>> | undefined>

/**
 * One of this server's own read routes read as the caller, its answer whole:
 * the JSON body of a success, `undefined` for anything else (a refusal, an
 * absence, a failure). A KPI's figure is drawn from its aggregate's answer.
 */
export type ReadEndpointAnswer = (endpoint: string) => Promise<unknown>

/** One of this server's own list routes read as the caller: its rows, and the total it reports. */
export type ReadEndpointPage = (
  endpoint: string,
  rowsKey: string
) => Promise<{
  readonly rows: readonly Readonly<Record<string, unknown>>[]
  readonly total: number
}>

/**
 * THIS server's own API routes read in process as the page's reader
 * (`api/runtime/page-endpoint-readers.ts`): a page of rows with the route's
 * total, and a read's whole answer. A list, a grid and a KPI draw their first
 * answer from the very read their island's planned read names, so the request
 * asks it once. Absent (a unit test), nothing is drawn from them.
 */
export interface InProcessApiReads {
  readonly fetchSystemPage?: ReadEndpointPage
  readonly fetchSystemAnswer?: ReadEndpointAnswer
  readonly plannedReadMade?: PlannedReadMade
}

/**
 * Whether the page data plan makes the planned read `key` for this render: the
 * page's read bound was reserved against its reader's budget before anything
 * was read, and the key is among the first distinct ones the render asks for,
 * up to that bound. One it does not make (a spent budget, a read past the
 * bound) is not read to draw its element, which is drawn in its loading state.
 * Absent (a render outside the page route), every planned read is made.
 */
export type PlannedReadMade = (key: string) => boolean
