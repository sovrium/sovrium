/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a record write hands back: the record as its writer may read it.
 *
 * The create and the update programs (`write-record-programs.ts`) answer the
 * same envelope, built from the same parts kept here: the record less the
 * fields the caller may not read, its attachment fields with their download
 * URLs, and each many-to-many list the write named, read back as a read lists it.
 */

import { Effect } from 'effect'
import { filterReadableFields } from '@/domain/models/app/tables/field-read-filter-service'
import { sheetFieldSetOf } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-service'
import { transformRecord } from '@/domain/models/app/tables/record-transformer-service'
import { enrichRecordWithAttachmentUrls } from './attachment-url-enricher'
import { mergeManyToManyFields } from './record-link-enrichment'
import { toWriteEchoResponse } from './record-read-response'
import { readWrittenLinkLists } from './to-many-link-reads'
import type { LinkReader } from './linked-row-visibility'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { App } from '@/domain/models/app'
import type { TransformedRecord } from '@/domain/models/app/tables/record-transformer-service'

/**
 * Whose read rules judge the rows a write links to: the reader the caller
 * named, else the writing session under `userRole`, else nobody — a write with
 * no reader identity (a seed, an automation nobody started) links as the
 * system, checked for existence only.
 */
export const linkReaderOf = (
  session: Readonly<UserSession>,
  userRole: string | undefined,
  linkReader: LinkReader | undefined
): LinkReader | undefined =>
  linkReader ?? (userRole === undefined ? undefined : { session, role: userRole })

/**
 * The record a write hands back for the caller named by `userRole` and
 * `userGroups`: the record less the fields they may not read, transformed and
 * enriched, its root authorship included. `undefined` when no caller is named
 * — the record is then answered as stored.
 */
const readableEchoRecord = (
  record: Readonly<Record<string, unknown>>,
  ctx: {
    readonly app?: App | undefined
    readonly tableName: string
    readonly userRole?: string | undefined
    readonly userGroups?: readonly string[] | undefined
    readonly enrich?: (record: TransformedRecord) => TransformedRecord
  }
): TransformedRecord | undefined => {
  const { app, tableName, userRole } = ctx
  if (app === undefined || userRole === undefined || userRole === '') return undefined
  const caller = { role: userRole, groups: ctx.userGroups ?? [] }
  const filtered = filterReadableFields({ app, tableName, caller, record })
  const transformed = transformRecord(filtered, { app, tableName })
  return ctx.enrich === undefined ? transformed : ctx.enrich(transformed)
}

/**
 * What a write echoes ({@link toWriteEchoResponse}): the record less what the caller
 * may not read, its root authorship included, then each many-to-many list the
 * write named, read back as a read lists it.
 */
export const echoedRecord = Effect.fn('tables.write-echo')(function* (
  session: Readonly<UserSession>,
  echo: {
    readonly record: Readonly<Record<string, unknown>>
    readonly transformed: TransformedRecord
    readonly written: Readonly<Record<string, unknown>>
    readonly readable: Parameters<typeof readableEchoRecord>[1]
    readonly linkReader?: LinkReader | undefined
  }
) {
  const { app, tableName, userRole } = echo.readable
  const links = yield* readWrittenLinkLists(app, tableName, echo.transformed.id, {
    written: echo.written,
    reader: linkReaderOf(session, userRole, echo.linkReader),
  })
  const root = readableEchoRecord(echo.record, echo.readable) ?? echo.transformed
  const fields = mergeManyToManyFields(root.fields, echo.transformed.id, links)
  const sheets = sheetFieldSetOf(app?.tables, tableName)
  return toWriteEchoResponse(root, fields as TransformedRecord['fields'], sheets)
})

/** A write echo's attachment fields, given the download URLs a read hands out. */
export const attachmentUrlsOf =
  (app: App | undefined, tableName: string, origin: string | undefined, env: ProcessEnvShape) =>
  (rec: TransformedRecord): TransformedRecord =>
    enrichRecordWithAttachmentUrls(rec, { app, tableName, origin: origin ?? '', env })
