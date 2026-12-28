/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Presentation-facing entry point for the REQUEST-EDGE seams — the two things a
 * route handler needs from `infrastructure/server` in order to run an Effect:
 * the observability wrapper and the
 * server's domain services.
 *
 * `runRequestEffect` runs a request's Effect on the observability runtime under
 * a root `http.server <method> <route>` span and emits the in-span request log
 * (giving log↔trace correlation) — a cross-cutting observability concern. It
 * lives in `infrastructure/server` (co-located with the page route that batch-1
 * migrated), but presentation route/util files (`presentation-api-route`,
 * `presentation-api-util`) are not permitted to import `infrastructure-server`.
 *
 * This module surfaces the wrapper through the `infrastructure/logging` facade —
 * the same sanctioned cross-cutting seam through which presentation already
 * consumes the unified logger (`logError` / `logDebug`, which internally reach
 * into `infrastructure/telemetry`). Re-exporting the request-edge wrapper here
 * keeps the layer boundary honest (each hop is individually permitted) without
 * widening what presentation may import from `infrastructure-server`.
 *
 * `provideDomain` and `runDomainPromise` ride the same
 * facade for the same reason and with the same cost — none. The alternative was
 * widening the `presentation-api-route` → `infrastructure-server` rule in
 * `[internal ref]`, which would open the WHOLE of the server tree —
 * `createHonoApp`, the Bun listener, the route-setup chain — to every handler,
 * to publish two functions.
 */

export {
  provideDomain,
  publishCallerFacts,
  publishPresentedKey,
  publishedDomainContext,
  runDomainPromise,
  // The no-request spelling. Re-exported alongside its siblings in W5b: the MCP
  // handlers hold a resolved `DomainContext` threaded down from route setup
  // rather than a Hono `Context` — a JSON-RPC dispatch is not a request
  // boundary — so `runDomainPromise` is the wrong shape for them and reaching
  // `server/domain-runtime` directly is the edge this facade exists to avoid.
  runOnDomain,
  // Whose records this request's caller reaches, said once where she is resolved.
  publishedReach,
  publishReach,
  servedAppOf,
} from '@/infrastructure/server/request-services'
export type {
  RequestContext,
  RequestServices,
  ServedApp,
} from '@/infrastructure/server/request-services'
// The scope a page's draw runs in, so its reads of a table reach the request's kept answers.
export { withKeptPageRows } from '@/infrastructure/server/cache/kept-reads-scope'
// What the identity stamp vouched for a page's reader, and the scope her draw reads it in.
export {
  pageReaderFactsOf,
  withPageReaderFacts,
} from '@/infrastructure/server/cache/page-reader-memory'
export { isApiPath } from '@/infrastructure/server/api-error-envelope'
export { runRequestEffect } from '@/infrastructure/server/run-request-effect'
// Whether the reader of the request being served left, its program interrupted for it; the
// stop of its reads at its deadline, which the `/api/*` deadline calls; and the request as its
// page draw reads it (whether anyone still waits for it, whether its reads were abandoned).
export {
  readerLeft,
  servedRequest,
  stopStatementsAtDeadline,
} from '@/infrastructure/server/middleware/statement-abandonment'
