/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an export of one organisation writes of the files its records name: the
 * place of each in the archive, said where the record said where to download
 * it. A link is left out: it would stop working within the hour. Pure.
 */

import { parseJsonOr } from '@/domain/kernel/format/json-text'
import { SYSTEM_BUCKET_NAME } from '@/domain/models/app/buckets/bucket-identity'
import { resolveFieldBucket } from '@/domain/models/app/buckets/field-bucket'
import { isAttachmentFieldType } from '@/domain/models/app/tables/field-type-classifier-service'
import type { App, Table } from '@/domain/models/app'

/** A file a record names, and where its bytes are. */
export interface NamedFile {
  readonly key: string
  readonly bucket: string
  readonly name: string
}

type Fields = Readonly<Record<string, unknown>>
type FileValue = Fields & { readonly key: string }

/** The members of a served attachment that say where to download it. */
const LINKS: ReadonlySet<string> = new Set(['url', 'signedUrl', 'signedUrlExpiresAt'])

/** The longest name a file keeps in the archive. */
const LONGEST_NAME = 120

const isObject = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isFile = (value: unknown): value is FileValue =>
  isObject(value) && typeof value['key'] === 'string' && value['key'] !== ''

const lastSegment = (key: string): string => key.slice(key.lastIndexOf('/') + 1)

/** The image a signature cell names, whichever database stored it. */
const signatureOf = (value: unknown): (Fields & { readonly image: string }) | undefined => {
  const cell = typeof value === 'string' ? parseJsonOr(value, undefined) : value
  return isObject(cell) && typeof cell['image'] === 'string' && cell['image'] !== ''
    ? (cell as Fields & { readonly image: string })
    : undefined
}

const typesOf = (table: Table): ReadonlyMap<string, string> =>
  new Map(table.fields.map(({ name, type }) => [name, type]))

/**
 * The files the fields of one record name. An attachment served without its
 * link is one its reader may not download, and is left out, unless `everyFile`
 * says the reader is the operator.
 */
export const filesNamedBy = (
  app: App,
  table: Table,
  fields: Fields,
  everyFile: boolean
): readonly NamedFile[] => {
  const types = typesOf(table)
  return Object.entries(fields).flatMap(([name, value]) => {
    const type = types.get(name)
    if (type === undefined) return []
    const bucket = resolveFieldBucket(app, table.name, name) ?? SYSTEM_BUCKET_NAME
    if (type === 'signature') {
      const image = signatureOf(value)?.image
      return image === undefined ? [] : [{ key: image, bucket, name: lastSegment(image) }]
    }
    if (!isAttachmentFieldType(type)) return []
    return (Array.isArray(value) ? value : [value])
      .filter(isFile)
      .filter((file) => everyFile || 'url' in file || 'signedUrl' in file)
      .map((file) => ({
        key: file.key,
        bucket,
        name:
          typeof file['name'] === 'string' && file['name'] !== ''
            ? file['name']
            : lastSegment(file.key),
      }))
  })
}

/** The place of a file as JSON says it: a file that is not in the archive keeps its name. */
const placeOr = (place: string | undefined): string | null =>
  // eslint-disable-next-line unicorn/no-null -- a JSON value: `undefined` would drop the key
  place ?? null

/**
 * The fields of one record as the archive keeps them: each file says its place
 * in the archive (`file`) instead of its links and its storage key.
 */
export const fieldsWithPlaces = (
  table: Table,
  fields: Fields,
  placeOf: (key: string) => string | undefined
): Fields => {
  const types = typesOf(table)
  const placed = (value: unknown): unknown => {
    if (!isFile(value)) return value
    const kept = Object.entries(value).filter(([name]) => name !== 'key' && !LINKS.has(name))
    return Object.fromEntries([
      ...(kept.some(([name]) => name === 'name') ? [] : [['name', lastSegment(value.key)]]),
      ...kept,
      ['file', placeOr(placeOf(value.key))],
    ])
  }
  return Object.fromEntries(
    Object.entries(fields).map(([name, value]) => {
      const type = types.get(name)
      if (type === 'signature') {
        const cell = signatureOf(value)
        return [name, cell === undefined ? value : { ...cell, image: placeOr(placeOf(cell.image)) }]
      }
      if (type === undefined || !isAttachmentFieldType(type)) return [name, value]
      return [name, Array.isArray(value) ? value.map(placed) : placed(value)]
    })
  )
}

/**
 * The place of a file in the archive: numbered, so two of one name both stay,
 * and named as it was, but for what no folder of a computer takes.
 */
export const placeOfFile = (number: number, name: string): string => {
  const safe = lastSegment(name.replaceAll('\\', '/'))
    .replaceAll(/[\p{Cc}<>:"|?*]/gu, '-')
    .replace(/^\.+/, '')
    .slice(-LONGEST_NAME)
  return `files/${String(number)}-${safe === '' ? 'file' : safe}`
}

/** The name a download of `organization` is saved under. */
export const exportFileName = (organization: string): string => {
  const plain = organization
    .normalize('NFKD')
    .replaceAll(/\p{M}/gu, '')
    .replaceAll(/[^A-Za-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
    .slice(0, 60)
    .toLowerCase()
  return `${plain === '' ? 'organisation' : plain}-export.zip`
}
