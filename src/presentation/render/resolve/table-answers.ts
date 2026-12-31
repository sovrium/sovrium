/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a page asks the table API what its reader may see of a table. Every
 * pass that narrows a page to its reader asks here, so they agree on the pages
 * they leave as declared.
 */

import {
  servesMountedOperator,
  servesNoAuthVisitor,
} from '@/domain/models/app/auth/anonymous-grant-service'
import type { DataSourceDb } from './data-source-contracts'
import type { CallerTableView, ReadTableAsCaller } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { Tables } from '@/domain/models/app/tables'

/**
 * How a page of `app` asks what its reader may see of a table, in an app with
 * `auth` or without: a visitor of an app with no `auth` block is answered what
 * its tables, views and fields open to `all`. `undefined` where a page names a
 * table as its author declared it: the operator console mounted in an app,
 * whose reader the host app's sign-in admits, and a render no reader was
 * injected in (one outside the page route funnel).
 */
export const tableAnswersFor = (
  app: App,
  db: Pick<DataSourceDb, 'readTableAsCaller'> | undefined
): ReadTableAsCaller | undefined => (servesMountedOperator(app) ? undefined : db?.readTableAsCaller)

/**
 * Whether the visitor of an app with no `auth` block is answered the whole of
 * `table`, through `view` when it is read through one: every field it declares
 * is one she reads and may write. Her page is then the one its author declared,
 * with nothing about its reader to carry.
 */
export const isAnsweredWhole = (
  app: App,
  table: Tables[number],
  { permissionMap, boundView, refused }: CallerTableView,
  view?: string
): boolean =>
  servesNoAuthVisitor(app) &&
  refused !== true &&
  (view === undefined || boundView !== undefined) &&
  permissionMap?.table.read === true &&
  table.fields.every(({ name }) => {
    const access = permissionMap.fields[name]
    return access?.read === true && access.write
  })
