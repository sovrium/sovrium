/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import type { KeepPageRows } from '@/application/ports/services/read-set-cache'

/**
 * How a page's drawing reaches the answers its server keeps.
 *
 * The page renderer is built once, before any server runtime exists, and reads
 * on the services it was built with: those hold no store of kept answers and
 * no knowledge of what other processes wrote. The answers a server keeps live
 * in ITS runtime, which only a request reaches. So the page route runs its
 * draw inside this scope, handing the way to read a table through the
 * request's own services, and the renderer's reads of a table go through it.
 * Outside the scope (a static build, a feed, a render with no request) there
 * is none, and every read is live.
 *
 * An `AsyncLocalStorage` for the reason the query counter gives
 * (`db-query-counter.ts`): the render is plain promise code with no fiber of
 * its own, and several servers can serve in one process, so the way through
 * can be neither a fiber reference nor a module-wide value.
 */
const storage = new AsyncLocalStorage<KeepPageRows>()

/** Run `draw` with `keep` as the way its reads of a table reach the kept answers. */
export const withKeptPageRows = <A>(keep: KeepPageRows, draw: () => Promise<A>): Promise<A> =>
  storage.run(keep, draw)

/** The way through of the request being drawn, or `undefined` outside one. */
export const keptPageRowsOfRequest = (): KeepPageRows | undefined => storage.getStore()
