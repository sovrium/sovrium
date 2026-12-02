/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { pageReadsAppData } from '@/domain/models/app/pages/data-plan/page-reads-data-service'
import { admitDataPageAtCeiling } from '@/presentation/api/middleware/api-ip-ceiling'
import { pageReadAppOf } from '@/presentation/api/runtime/page-endpoint-readers'
import type { Context } from 'hono'

/** Whether each declared page reads the app's data, computed once per page. */
const readsDataByPage = new WeakMap<object, boolean>()

/**
 * The refusal of a request for a page that reads the app's data (a table, a
 * view or a system source), when its address is past its request ceiling:
 * such a page counts once there, signed in or not, before anything is read. A
 * page that reads none, or one served from the anonymous page cache (which
 * reads nothing), is not counted here.
 */
export const refusedDataPage = (c: Context, page: object | undefined): Response | undefined => {
  const hono = pageReadAppOf(c)
  if (page === undefined || hono === undefined) return undefined
  const known = readsDataByPage.get(page)
  const reads = known ?? pageReadsAppData(page)
  if (known === undefined) readsDataByPage.set(page, reads)
  return reads ? admitDataPageAtCeiling(c, hono) : undefined
}
