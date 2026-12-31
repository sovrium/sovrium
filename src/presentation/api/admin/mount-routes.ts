/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Registration of the embedded operator console at the path it is mounted at.
 *
 * RESOLVING where the console sits reads an embedded build artifact and is
 * infrastructure (`infrastructure/server/admin-mounts.ts`), while SERVING it is
 * a route, so the registration sits here beside `mounted-app-routes.ts`, the
 * handlers it chains, and the resolver imports nothing from presentation.
 *
 * Nothing here decides WHETHER the console is served. The mount list arrives on
 * {@link HonoAppConfig.adminMounts}, resolved once at boot by the composition
 * root; an app with the console switched off supplies an empty list and this
 * function registers nothing. That is what lets the file live in presentation
 * without reaching for the preset, the `SOVRIUM_ADMIN` kill switch, or the
 * memo that ties the three together.
 */

import {
  resolveScopedMountApp,
  synthesiseMountSurface,
} from '@/application/use-cases/admin/embedded-app-mount'
import { setupMountedAppRoutes } from './mounted-app-routes'
import type { MountCallerReaders } from './mounted-record-page'
import type { MountedPageDraw } from './mounted-render-options'
import type { HonoAppConfig } from '@/application/ports/contracts/hono-app-config'
import type { Hono } from 'hono'

/**
 * Register the console at the path it is mounted at, if it is served.
 *
 * @param honoApp - the Hono instance to chain the mounts onto.
 * @param config - the page/render config, carrying the resolved mount list.
 * @param callerReaders - the records API's readers for a request's caller, from the page routes.
 * @param drawPage - what draws a mounted page with its lists' first page, from the page routes.
 */
export function setupAdminMountRoutes(
  honoApp: Readonly<Hono>,
  config: HonoAppConfig,
  callerReaders: MountCallerReaders,
  drawPage: MountedPageDraw
): Readonly<Hono> {
  return setupMountedAppRoutes(honoApp, config, {
    mounts: config.adminMounts ?? [],
    resolveScopedMountApp,
    synthesiseMountSurface,
    callerReaders,
    drawPage,
  })
}
