/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The page data plan of a mounted page: the first page of each grid it reads
 * from a system endpoint.
 *
 * A mounted page is drawn by the mount's own route, which is handed this
 * function where it is chained (`page-routes.ts`). It goes through the runner
 * the app's pages go through (`drawWithPlan`): the reads its config can ask are
 * reserved against the operator's read budget, made once, in process, as the
 * session the mount resolved, drawn in the page, and carried in the data block
 * its grids start from. The endpoints a read may name are the ones the MOUNTED
 * app declares, never the operator's.
 *
 * Only a grid's numbered page of a system endpoint is planned
 * (`isSystemPageKey`): a window with its true total. A mounted page's figures,
 * charts and records grids read after load, as they did, and a page holding no
 * such grid is drawn exactly as it was, with no block.
 */

import { pageReadBound } from '@/domain/models/app/pages/data-plan/read-bound-service'
import { isSystemPageKey } from '@/domain/models/app/pages/data-plan/system-read-service'
import { findDeclaredPage } from '@/domain/models/app/pages/page-path-resolvability'
import { ADMIN_CONTENT_REGION_ID } from '@/presentation/api/runtime/content-partial'
import { planReaderOf } from '@/presentation/api/runtime/page-endpoint-readers'
import { drawWithPlan, systemEndpointsOf } from './page-data-plan-run'
import type { HonoAppConfig } from '@/application/ports/contracts/hono-app-config'
import type { PageRenderResult } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Context } from 'hono'

/** One mounted page to draw: the app it is declared in, its address there, and its reader. */
interface MountedPage {
  readonly c: Context
  readonly config: HonoAppConfig
  readonly app: App
  readonly path: string
  readonly session: SessionInfo | undefined
}

/** How many grid pages each mounted page can plan, read off its config once. */
const boundsByPage = new WeakMap<object, number>()

/** The page at `path` of `app`, and how many of its reads this plan may run. */
const plannedReadsAt = (app: App, path: string, endpoints: ReadonlySet<string>): number => {
  const page = findDeclaredPage(app, path)?.page
  if (page === undefined) return 0
  return boundsByPage.getOrInsertComputed(page, () =>
    pageReadBound(page, app, ({ key }) => isSystemPageKey(key, endpoints))
  )
}

/** Draw a mounted page, its grids over a system endpoint starting from the page. */
export const drawMountedPage = async (
  { c, config, app, path, session }: MountedPage,
  options: NonNullable<Parameters<HonoAppConfig['renderPage']>[2]>
): Promise<PageRenderResult> => {
  const endpoints = systemEndpointsOf(app)
  const planned = (key: string): boolean => isSystemPageKey(key, endpoints)
  const bound = plannedReadsAt(app, path, endpoints)
  if (bound === 0) return config.renderPage(app, path, options)
  const drawn = await drawWithPlan(
    c,
    async (made) => {
      // Every other read of the page is the render's own, made as it was.
      const plannedReadMade = (key: string): boolean => !planned(key) || (made?.(key) ?? true)
      const page = await config.renderPage(app, path, { ...options, plannedReadMade })
      return typeof page === 'string' ? { html: page } : page
    },
    {
      reader: planReaderOf(c, config, session),
      systemEndpoints: endpoints,
      bound,
      withheld: (key) => !planned(key),
      region: { id: ADMIN_CONTENT_REGION_ID },
    }
  )
  return drawn !== undefined && 'html' in drawn ? drawn.html : drawn
}
