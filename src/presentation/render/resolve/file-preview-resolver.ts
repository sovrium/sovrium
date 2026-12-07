/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `file-preview` pass: turn what a preview NAMES into the files it draws,
 * each behind an address signed for this caller.
 *
 * Runs last, once the page's record binding has handed each field-bound
 * preview its raw attachment value (`_recordValue`, `_recordTable`), so it
 * sees exactly what the record read admitted. It attaches `_previewFiles` —
 * `{ name, type, url }` per file — and nothing else; the renderer draws from
 * that and never sees a storage key without its signature.
 *
 * A preview whose file cannot be signed (no signer on this render, a bucket
 * that refuses the caller, an attachment with no key) carries no file at all,
 * so the page shows neither the file nor its address.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { inferMimeFromKey, isFramablePreviewKey } from '@/domain/kernel/identity/mime-types'
import { entryAsComponent, rewriteComponent, type ComponentEntry } from './component-rewrite'
import { keyFromUrl } from './row-attachment-addresses'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

/** One file a preview draws. */
export interface PreviewFile {
  readonly name: string
  readonly type: string
  readonly url: string
  /**
   * The address the preview FRAMES, for a type the browser shows in a frame (a
   * PDF): the same object signed with the `inline` display claim, which the
   * signed route serves inline and framable by this origin only. `url` stays
   * the download, untouched, for the toolbar and the plain link.
   */
  readonly frameUrl?: string
}

interface PreviewRoot {
  readonly field?: string
  readonly file?: { readonly bucket: string; readonly key: string }
  readonly props?: Record<string, unknown>
}

interface StoredAttachment {
  readonly key: string
  readonly name: string
  readonly type?: string
}

const baseName = (key: string): string => key.split('/').filter(Boolean).at(-1) ?? key

/** A JSON-encoded attachment, or a bare storage key, as the object it names. */
function parseStoredString(value: string): unknown {
  if (!value.trim().startsWith('{')) return value === '' ? undefined : { key: value }
  return parseJsonText(value)
}

const firstString = (...candidates: readonly unknown[]): string | undefined =>
  candidates.find((candidate): candidate is string => typeof candidate === 'string')

/** One stored attachment value — an object, a bare key, or a JSON string of either. */
function attachmentOf(value: unknown): StoredAttachment | undefined {
  const raw = typeof value === 'string' ? parseStoredString(value) : value
  if (!isRecord(raw)) return undefined
  const record = raw
  // A file a hosted form stored carries no key, only the url it was filed under.
  const key = firstString(record['key']) ?? keyFromUrl(record['url'])
  if (key === undefined || key === '') return undefined
  const type = firstString(record['type'], record['mimeType'])
  return {
    key,
    name: firstString(record['name'], record['filename']) ?? baseName(key),
    ...(type !== undefined && { type }),
  }
}

/** Every attachment a field value holds, in order. */
const attachmentsOf = (value: unknown): readonly StoredAttachment[] =>
  (Array.isArray(value) ? value : [value]).flatMap((entry) => {
    const attachment = attachmentOf(entry)
    return attachment === undefined ? [] : [attachment]
  })

/** The bucket a record's attachment column declares, read off the app's tables. */
function columnBucket(app: App, table: unknown, field: string | undefined): string | undefined {
  const column = app.tables
    ?.find((candidate) => candidate.name === table)
    ?.fields.find((candidate) => candidate.name === field) as
    { readonly bucket?: string } | undefined
  return column?.bucket
}

type Signer = NonNullable<DataSourceDb['signFileUrl']>

/** One file signed for the caller, with its frame address when it has one; none when refused. */
async function signedFile(
  sign: Signer,
  target: { readonly bucket: string; readonly key: string; readonly scope: 'record' | 'bucket' },
  file: { readonly name: string; readonly type: string }
): Promise<PreviewFile | undefined> {
  const { bucket, key, scope } = target
  const url = await sign(bucket, key, scope)
  if (url === undefined) return undefined
  const frameUrl = isFramablePreviewKey(key) ? await sign(bucket, key, scope, 'inline') : undefined
  return { ...file, url, ...(frameUrl === undefined ? {} : { frameUrl }) }
}

/** The files one preview names, each signed for the caller, or none. */
async function previewFilesOf(
  root: PreviewRoot,
  ctx: { readonly app: App; readonly db: DataSourceDb }
): Promise<readonly PreviewFile[]> {
  const sign = ctx.db.signFileUrl
  if (sign === undefined) return []
  if (root.file !== undefined) {
    const { bucket, key } = root.file
    const file = await signedFile(
      sign,
      { bucket, key, scope: 'bucket' },
      { name: baseName(key), type: inferMimeFromKey(key) }
    )
    return file === undefined ? [] : [file]
  }
  const bucket = columnBucket(ctx.app, root.props?.['_recordTable'], root.field)
  if (bucket === undefined) return []
  const signed = await Promise.all(
    attachmentsOf(root.props?.['_recordValue']).map((attachment) =>
      signedFile(
        sign,
        { bucket, key: attachment.key, scope: 'record' },
        { name: attachment.name, type: attachment.type ?? inferMimeFromKey(attachment.key) }
      )
    )
  )
  return signed.filter((file): file is PreviewFile => file !== undefined)
}

async function resolveNode(
  entry: ComponentEntry,
  ctx: { readonly app: App; readonly db: DataSourceDb }
): Promise<ComponentEntry> {
  if (typeof entry === 'string') return entry
  const node = entryAsComponent(entry)
  const { children } = node
  const resolvedChildren =
    children === undefined ? undefined : await Promise.all(children.map((c) => resolveNode(c, ctx)))
  const withChildren =
    resolvedChildren === undefined ? node : rewriteComponent(node, { children: resolvedChildren })
  if (node.type !== 'file-preview') return withChildren
  const files = await previewFilesOf(node as PreviewRoot, ctx)
  return rewriteComponent(withChildren, { props: { ...node.props, _previewFiles: files } })
}

/** Attach the signed files of every `file-preview` on the page. */
export async function resolveFilePreviews(
  page: Page,
  ctx: { readonly app: App; readonly db: DataSourceDb }
): Promise<Page> {
  if (!page.components || page.components.length === 0) return page
  const components = await Promise.all(page.components.map((c) => resolveNode(c, ctx)))
  return { ...page, components: components as Page['components'] }
}
