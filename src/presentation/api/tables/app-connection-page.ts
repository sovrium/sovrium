/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an app connection follows for the page its reader is on: the browser
 * names the page by its address, never its tables, and the server takes the
 * tables from the page itself, as it does when it draws the page
 * (`render/scripts/app-connection-script.ts`, {@link pageReadTables}).
 *
 * A page she may not open follows nothing, exactly as an address that names no
 * page: nothing tells the two apart. Each table found is then admitted or
 * dropped by her own grant (`app-connection-rows.ts`), so a page naming a
 * table she may not read follows it for nobody.
 */

import { checkPageAccess } from '@/domain/models/app/pages/page-access-check'
import { findDeclaredPageAcrossLanguagePasses } from '@/domain/models/app/pages/page-path-resolvability'
import { withDataReads } from '@/presentation/render/page/page-data-reads'
import { expandMatchedPageReferences } from '@/presentation/render/resolve/component-reference-expansion'
import { pageReadTables } from '@/presentation/render/scripts/app-connection-script'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { ComponentEntry } from '@/presentation/render/resolve/component-rewrite'

/** The longest page address a connection takes; a longer one names no page. */
const MAX_PAGE_PATH = 2048

/**
 * The tables the page at `path` reads, for `reader`: none when the address
 * names no page, or a page she may not open.
 */
export const followedPageTables = (
  app: App,
  path: string | undefined,
  reader: SessionInfo
): readonly string[] => {
  if (path === undefined || path === '' || path.length > MAX_PAGE_PATH) return []
  const found = expandMatchedPageReferences(
    findDeclaredPageAcrossLanguagePasses(app, path),
    app.components
  )
  if (found === undefined) return []
  const { page } = found
  if (checkPageAccess(page.access, app, reader, path).allowed !== true) return []
  const components = withDataReads((page.components ?? []) as ReadonlyArray<ComponentEntry>, app, {
    session: reader,
  })
  return pageReadTables({ ...page, components })
}
