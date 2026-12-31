/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { toSafeAssetUrl } from '@/domain/kernel/url/asset-url-safety'
import type { CommentAttachment } from './comment-thread-types'
import type { ReactElement } from 'react'

/** The width an attached image's thumbnail is asked at. */
const THUMBNAIL_WIDTH = 480

/** Whether a stored type is an image the server draws a thumbnail of (never an SVG). */
const isRasterImage = (type: string): boolean =>
  type.startsWith('image/') && type !== 'image/svg+xml'

/**
 * A size as the page language writes it: bytes below 1 KB, else KB or MB with
 * one decimal. Kept here rather than importing the kernel's formatter, whose
 * import would split a chunk the other islands share.
 */
const sizeLabel = (bytes: number): string => {
  const french = document.documentElement.lang.startsWith('fr')
  const [unit, kilo, mega] = french ? ['o', 'ko', 'Mo'] : ['B', 'KB', 'MB']
  if (bytes < 1024) return `${bytes} ${unit}`
  const [value, symbol] = bytes < 1024 * 1024 ? [bytes / 1024, kilo] : [bytes / 1024 ** 2, mega]
  return `${new Intl.NumberFormat(french ? 'fr' : 'en', { maximumFractionDigits: 1 }).format(value)} ${symbol}`
}

/** A short name for a media type: `application/pdf` reads `PDF`. */
const typeLabel = (type: string): string =>
  (type.split('/')[1] ?? type)
    .split(/[.+;-]/)
    .at(-1)
    ?.toUpperCase() ?? type

/** One attached file: an image's lazy thumbnail, its name as a link, its type and size. */
function CommentFile({ file }: { readonly file: CommentAttachment }): ReactElement | undefined {
  const href = toSafeAssetUrl(file.url)
  if (href === undefined) return undefined
  return (
    <li className="flex flex-col gap-1">
      {isRasterImage(file.type) && (
        <img
          src={`${href}?width=${THUMBNAIL_WIDTH}`}
          alt={file.name}
          loading="lazy"
          className="max-h-40 w-auto rounded-md"
        />
      )}
      <span className="text-xs">
        <a
          href={href}
          className="underline"
        >
          {file.name}
        </a>{' '}
        <span className="text-muted-foreground">
          {typeLabel(file.type)} · {sizeLabel(file.size)}
        </span>
      </span>
    </li>
  )
}

/**
 * The files attached to a comment, in the order attached, drawn under its
 * text. Loaded by the thread only when a comment it shows has files.
 */
export default function CommentAttachments({
  files,
}: {
  readonly files: ReadonlyArray<CommentAttachment>
}): ReactElement {
  return (
    <ul className="mt-2 flex flex-wrap gap-3">
      {files.map((file) => (
        <CommentFile
          key={file.id}
          file={file}
        />
      ))}
    </ul>
  )
}
