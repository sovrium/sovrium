/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `$record.<attachment>` in a row template is an ADDRESS a browser can open.
 *
 * On a private bucket it is a download link signed for this render (the one a
 * `file-preview` and the records API mint, valid an hour); on a public bucket,
 * the bucket's plain files address. Its parts read what the column recorded:
 * `.key` the storage key, `.url` the same address, `.name`, `.size` and
 * `.mimeType` what was stored with the file, empty otherwise, and `.raw` the
 * stored value as written. A `multiple-attachments` column answers for its
 * first file. A file a hosted form stored carries no `key`, only the `url` it
 * was filed under: its key is read from that url's files path. A `url` naming
 * another bucket than the column's is the address itself: the column's bucket
 * does not hold the file, and the bucket it names judges who opens it.
 *
 * The same grammar holds wherever `$record.` names ONE record — a page bound
 * in single mode, a collection page, a component bound in single mode — so a
 * token means one thing in every binding.
 *
 * Only the rows the page already read for this reader are addressed — the row
 * read applied the row-level rules and dropped every column she may not read —
 * so a value she could not read is never signed: its token prints nothing.
 *
 * HOW, WITHOUT A SECOND GRAMMAR. The `$record.` grammar names one field per
 * token, so the parts cannot be read off a nested value. Instead, each token
 * naming an attachment column of the bound table is rewritten in the row
 * template to a hidden per-part field, and each row carries those fields
 * beside its stored value. The stored value itself is untouched, so the
 * presence flags and a `record-field` keep reading what the column holds. A
 * nested binding's own template is left alone: its tokens name its own rows.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { parseJsonArrayCell, parseJsonObjectCell } from '@/domain/kernel/sql/sqlite-json-cell'
import { isStoredFilePath } from '@/domain/kernel/url/action-url'
import { parseBucketFileUrl } from '@/domain/kernel/url/bucket-file-url'
import { isPublicAttachmentBucket } from '@/domain/models/app/buckets/bucket-file-access-validation'
import { SYSTEM_BUCKET_NAME } from '@/domain/models/app/buckets/bucket-identity'
import { resolveFieldBucket } from '@/domain/models/app/buckets/field-bucket'
import { linkToAnotherBucket } from '@/domain/models/app/buckets/stored-file-link-service'
import { resolveStoragePublicAccess } from '@/domain/models/process-env/storage/storage-public-access'
import { renderEnv } from '@/presentation/render/page/render-env'
import { componentFields } from './component-rewrite'
import type { SignFileUrl } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'

const ATTACHMENT_TYPES: ReadonlySet<string> = new Set([
  'single-attachment',
  'multiple-attachments',
  'attachment',
])

const PARTS = ['url', 'key', 'name', 'size', 'mimeType', 'raw'] as const
type Part = (typeof PARTS)[number]

/** One `$record.<field>` token, with an optional attachment part. A static literal. */
const ATTACHMENT_TOKEN =
  /(?<!\\)\$record\.([a-zA-Z0-9_]+)(?:\.(key|url|name|size|mimeType|raw)(?![a-zA-Z0-9_]))?/g

/** The hidden field one part of one column is carried under. */
const partField = (field: string, part: Part): string => `_attachment_${part}_${field}`

/** Rewrite every token naming an attachment column to the hidden field of its part. */
const rewriteTokens = (text: string, columns: ReadonlySet<string>): string =>
  text.replace(ATTACHMENT_TOKEN, (match: string, field: string, part: Part | undefined) =>
    columns.has(field) ? `$record.${partField(field, part ?? 'url')}` : match
  )

/** The row template with its attachment tokens rewritten; a nested binding's children are kept. */
const rewriteTemplate = (value: unknown, columns: ReadonlySet<string>): unknown => {
  if (typeof value === 'string') return rewriteTokens(value, columns)
  if (Array.isArray(value)) return value.map((item) => rewriteTemplate(item, columns))
  if (!isRecord(value)) return value
  const node = value
  return Object.fromEntries(
    Object.entries(node).map(([key, child]) => [
      key,
      key === 'children' && node['dataSource'] !== undefined
        ? child
        : rewriteTemplate(child, columns),
    ])
  )
}

interface StoredFile {
  readonly key: string
  readonly name?: unknown
  readonly size?: unknown
  readonly mimeType?: unknown
  /** The address it was stored with. */
  readonly url?: unknown
}

/**
 * The storage key a bucket download address names — how a file a hosted form
 * stored (`{ url, name, size, mimeType }`, no `key`) is found again.
 *
 * Read by `parseBucketFileUrl`, the parser the record write's reference check
 * uses, and by no other: the stored `url` is data a writer shaped, and a key
 * this module signs must be one that check has judged. A looser reading (any
 * `/files/` path, an external host) would sign, for every reader, a key the
 * write never confined to a file its writer may download.
 */
export const keyFromUrl = (url: unknown): string | undefined =>
  typeof url === 'string' ? parseBucketFileUrl(url)?.key : undefined

/** The recorded details of an object-shaped file, or none without a key or a files url. */
const fileFromObject = (file: Readonly<Record<string, unknown>>): StoredFile | undefined => {
  const key =
    typeof file['key'] === 'string' && file['key'] !== '' ? file['key'] : keyFromUrl(file['url'])
  if (key === undefined || key === '') return undefined
  return {
    key,
    name: file['name'] ?? file['filename'],
    size: file['size'],
    mimeType: file['mimeType'] ?? file['type'],
    url: file['url'],
  }
}

/** The first file a stored value names — a bare key, an object, or the JSON text of either. */
const firstFileOf = (value: unknown): StoredFile | undefined => {
  const parsed = parseJsonArrayCell(value) ?? parseJsonObjectCell(value) ?? value
  const first: unknown = Array.isArray(parsed) ? parsed[0] : parsed
  if (typeof first === 'string') return first === '' ? undefined : { key: first }
  return typeof first === 'object' && first !== null
    ? fileFromObject(componentFields(first))
    : undefined
}

interface ColumnAddress {
  readonly field: string
  readonly bucket: string
  readonly isPublic: boolean
}

/** The address one file of a column opens at for this reader, or none. */
const addressOf = async (
  file: StoredFile,
  column: ColumnAddress,
  sign: SignFileUrl
): Promise<string | undefined> => {
  const elsewhere = linkToAnotherBucket(file, column.bucket)
  if (elsewhere !== undefined) return isStoredFilePath(elsewhere) ? elsewhere : undefined
  return column.isPublic
    ? `/api/buckets/${column.bucket}/files/${file.key}`
    : await sign(column.bucket, file.key, 'record')
}

/** The hidden part fields one row carries for one column, or none for an empty cell. */
const rowParts = async (
  row: Readonly<Record<string, unknown>>,
  column: ColumnAddress,
  sign: SignFileUrl
): Promise<Readonly<Record<string, unknown>>> => {
  if (!Object.hasOwn(row, column.field)) return {}
  const file = firstFileOf(row[column.field])
  if (file === undefined) return {}
  const url = await addressOf(file, column, sign)
  const stored = row[column.field]
  const values: Readonly<Record<Part, unknown>> = {
    url: url ?? '',
    key: file.key,
    name: file.name,
    size: file.size,
    mimeType: file.mimeType,
    raw: typeof stored === 'string' ? stored : JSON.stringify(stored),
  }
  return Object.fromEntries(PARTS.map((part) => [partField(column.field, part), values[part]]))
}

/** The attachment columns a row template names: only these are addressed, and signed. */
const namedColumns = (template: unknown, columns: ReadonlySet<string>): ReadonlySet<string> =>
  new Set(
    (JSON.stringify(template ?? null).match(ATTACHMENT_TOKEN) ?? [])
      .map((token) => token.slice('$record.'.length).split('.')[0] ?? '')
      .filter((field) => columns.has(field))
  )

/** How one binding's attachment tokens become addresses: its tree rewritten, its records given the parts. */
interface AttachmentAddressing {
  readonly rewrite: <T>(tree: T) => T
  readonly address: (record: Readonly<Record<string, unknown>>) => Promise<Record<string, unknown>>
}

/**
 * The tree bound to the record with its attachment tokens rewritten. A bound
 * component's own `children` are its template, so only its `dataSource` is
 * left alone; a nested binding's children are, as in a row template.
 */
const rewriteBound = (tree: unknown, columns: ReadonlySet<string>): unknown =>
  typeof tree !== 'object' || tree === null || Array.isArray(tree)
    ? rewriteTemplate(tree, columns)
    : Object.fromEntries(
        Object.entries(tree).map(([key, child]) => [
          key,
          key === 'dataSource' ? child : rewriteTemplate(child, columns),
        ])
      )

/**
 * The addressing of `template`'s tokens over `tableName`'s attachment columns,
 * or `undefined` when it names none or the render carries no signer — then the
 * tree and its records are used as they are.
 */
export function attachmentAddressing(input: {
  readonly template: unknown
  readonly app: App
  readonly tableName: string
  readonly sign: SignFileUrl | undefined
}): AttachmentAddressing | undefined {
  const { template, app, tableName, sign } = input
  const fields = app.tables?.find((table) => table.name === tableName)?.fields ?? []
  const attachments = new Set(fields.filter((f) => ATTACHMENT_TYPES.has(f.type)).map((f) => f.name))
  const names = namedColumns(template, attachments)
  if (sign === undefined || names.size === 0) return undefined
  const { defaultPublic } = resolveStoragePublicAccess(renderEnv())
  const columns: readonly ColumnAddress[] = [...names].map((field) => {
    const bucket = resolveFieldBucket(app, tableName, field) ?? SYSTEM_BUCKET_NAME
    const declared = app.buckets?.find((candidate) => candidate.name === bucket)
    return { field, bucket, isPublic: isPublicAttachmentBucket(declared, defaultPublic) }
  })
  return {
    rewrite: <T>(tree: T): T => rewriteBound(tree, names) as T,
    address: async (row) => {
      const parts = await Promise.all(columns.map((column) => rowParts(row, column, sign)))
      const addressed: Record<string, unknown> = Object.assign({}, row, ...parts)
      return addressed
    },
  }
}

/** A tree bound to ONE record and that record, its attachment tokens addressed. */
export type AddressBoundRecord = <T>(
  tree: T,
  record: Readonly<Record<string, unknown>>,
  tableName: string
) => Promise<{ readonly tree: T; readonly record: Readonly<Record<string, unknown>> }>

/**
 * The addresser of a page bound to one record — a page `dataSource` in single
 * mode, or a component bound in single mode: its tokens rewritten, its record
 * carrying the parts, exactly as a list row does.
 */
export const recordAddresser =
  (app: App, sign: SignFileUrl | undefined): AddressBoundRecord =>
  async (tree, record, tableName) => {
    const addressing = attachmentAddressing({ template: tree, app, tableName, sign })
    if (addressing === undefined) return { tree, record }
    return { tree: addressing.rewrite(tree), record: await addressing.address(record) }
  }

/**
 * The list's row template and rows, each attachment token of the bound table
 * made an address for this reader. Unchanged when the template names no
 * attachment column, or when the render carries no signer.
 */
export async function addressRowAttachments(input: {
  readonly component: Component
  readonly rows: readonly Record<string, unknown>[]
  readonly app: App
  readonly tableName: string
  readonly sign: SignFileUrl | undefined
}): Promise<{ readonly component: Component; readonly rows: readonly Record<string, unknown>[] }> {
  const { component, rows, app, tableName, sign } = input
  const addressing = attachmentAddressing({ template: component.children, app, tableName, sign })
  if (addressing === undefined) return { component, rows }
  return {
    component: { ...component, children: addressing.rewrite(component.children) },
    rows: await Promise.all(rows.map((row) => addressing.address(row))),
  }
}
