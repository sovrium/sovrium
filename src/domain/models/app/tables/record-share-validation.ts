/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The load-time checks of record sharing, run by `sovrium validate` and the
 * boot:
 *
 *  - `permissions.share` is never `all`: a visitor without an account cannot
 *    share a record;
 *  - it names nobody `permissions.read` does not admit: a person who may not
 *    read the table cannot share one of its records;
 *  - a record sheet drawing the Share button (`share: true`) reads a table that
 *    declares `permissions.share`.
 *
 * Every check is on a key no released config carries, so none refuses a config
 * that started before.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  classifyPermissionRung,
  isAdminRole,
  toPermissionValue,
} from '@/domain/models/app/auth/permission-evaluation'

interface SharingTable {
  readonly name: string
  readonly permissions?: { readonly read?: unknown; readonly share?: unknown } | undefined
}

interface SharingApp {
  readonly tables?: ReadonlyArray<SharingTable> | undefined
  readonly pages?: ReadonlyArray<unknown> | undefined
}

/** Who a share rule names that its table's read rule does not admit, or `undefined`. */
const shareWiderThanRead = (read: unknown, share: unknown): string | undefined => {
  const readValue = toPermissionValue(read)
  const shareValue = toPermissionValue(share)
  if (classifyPermissionRung(readValue) !== 'roles' || shareValue === undefined) return undefined
  if (classifyPermissionRung(shareValue) === 'any-session') return 'authenticated'
  if (!Array.isArray(shareValue)) return undefined
  const readers = new Set(readValue as readonly string[])
  return (shareValue as readonly string[]).find((who) => !isAdminRole(who) && !readers.has(who))
}

/** The refusal of one table's share rule, or `undefined`. */
const shareRuleRefusal = (table: SharingTable): string | undefined => {
  const share = toPermissionValue(table.permissions?.share)
  if (share === undefined) return undefined
  if (classifyPermissionRung(share) === 'everyone') {
    return `Table '${table.name}' permissions.share cannot be 'all': a visitor without an account cannot share a record`
  }
  const wider = shareWiderThanRead(table.permissions?.read, share)
  return wider === undefined
    ? undefined
    : `Table '${table.name}' permissions.share names '${wider}', which permissions.read does not admit`
}

/** Every sheet component under a page's component tree, at any depth. */
const sheetsIn = (node: unknown): ReadonlyArray<Readonly<Record<string, unknown>>> => {
  if (Array.isArray(node)) return node.flatMap(sheetsIn)
  if (!isRecord(node)) return []
  const own = node['type'] === 'sheet' ? [node] : []
  return [
    ...own,
    ...Object.entries(node)
      .filter(([key]) => key === 'components' || key === 'children' || key === 'sections')
      .flatMap(([, child]) => sheetsIn(child)),
  ]
}

/** The table a sheet reads, when it names one. */
const sheetTable = (sheet: Readonly<Record<string, unknown>>): string | undefined => {
  const source = sheet['dataSource']
  return isRecord(source) && typeof source['table'] === 'string' ? source['table'] : undefined
}

/** The refusal of a sheet drawing Share over a table that does not share, or `undefined`. */
const sheetShareRefusal = (app: SharingApp): string | undefined =>
  (app.pages ?? [])
    .flatMap(sheetsIn)
    .filter((sheet) => sheet['share'] === true)
    .flatMap((sheet) => {
      const tableName = sheetTable(sheet)
      const table = app.tables?.find((t) => t.name === tableName)
      if (tableName === undefined || table?.permissions?.share !== undefined) return []
      const name = String(sheet['id'] ?? sheet['name'] ?? 'sheet')
      return [
        `Sheet '${name}' has share: true, but table '${tableName}' declares no permissions.share`,
      ]
    })
    .at(0)

/** The first refusal of the app's record sharing, or `undefined`. */
export const validateRecordSharing = (app: SharingApp): string | undefined =>
  (app.tables ?? []).map(shareRuleRefusal).find((refusal) => refusal !== undefined) ??
  sheetShareRefusal(app)
