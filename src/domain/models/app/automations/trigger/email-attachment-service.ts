/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  detectAttachmentType,
  isAcceptedMediaType,
} from '@/domain/kernel/identity/attachment-content-type'
import { canonicalMimeType } from '@/domain/kernel/identity/mime-types'
import type { ReceivedAttachment } from './email-message-service'

/**
 * What becomes of each attachment of a received message.
 *
 * In order: past the number kept (`too-many`), over the size kept
 * (`too-large`), bytes of another type than the one claimed (`type-mismatch`;
 * an unknown claimed type takes the sniffed one), a type the bucket does not
 * accept (`not-accepted`). An attachment that clears all four is stored when
 * the trigger names a bucket, under the type its bytes are; without a bucket,
 * every attachment is only listed.
 */
export type AttachmentSkip = 'too-many' | 'too-large' | 'type-mismatch' | 'not-accepted'

/** The decision for one attachment, in the message's order. */
export type AttachmentPlan =
  | {
      readonly kind: 'store'
      readonly attachment: ReceivedAttachment
      readonly contentType: string
    }
  | { readonly kind: 'list'; readonly attachment: ReceivedAttachment; readonly contentType: string }
  | {
      readonly kind: 'skip'
      readonly attachment: ReceivedAttachment
      readonly contentType: string
      readonly skipped: AttachmentSkip
    }

/** The types a browser runs: never stored unless the bucket's allow-list names them. */
const SCRIPTABLE_TYPES: ReadonlySet<string> = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'text/javascript',
  'application/javascript',
])

/** Whether a bucket with no allow-list would be handed a type a browser runs. */
const isScriptableWithoutAllowList = (
  claimed: string,
  sniffed: string | undefined,
  bounds: AttachmentBounds
): boolean =>
  bounds.bucket?.allowedMimeTypes === undefined &&
  (SCRIPTABLE_TYPES.has(claimed) || SCRIPTABLE_TYPES.has(sniffed ?? ''))

/** The claimed types that say nothing about the bytes. */
const UNKNOWN_TYPES: ReadonlySet<string> = new Set(['', 'application/octet-stream'])

/** What the plan reads of the trigger and of its bucket. */
export interface AttachmentBounds {
  readonly maxCount: number
  readonly maxBytes: number
  /** The bucket the trigger stores in; `undefined` for none. */
  readonly bucket: { readonly allowedMimeTypes?: readonly string[] | undefined } | undefined
}

/** Why one attachment within the count is not stored, or the type it is stored as. */
const judge = (
  attachment: ReceivedAttachment,
  bounds: AttachmentBounds
): { readonly contentType: string; readonly skipped?: AttachmentSkip } => {
  const claimed = canonicalMimeType(attachment.contentType)
  if (attachment.bytes.byteLength > bounds.maxBytes) {
    return { contentType: claimed, skipped: 'too-large' }
  }
  const sniffed = detectAttachmentType(attachment.bytes, {
    name: attachment.name,
    mimeType: attachment.contentType,
  })
  if (isScriptableWithoutAllowList(claimed, sniffed, bounds)) {
    return { contentType: claimed, skipped: 'not-accepted' }
  }
  if (sniffed === undefined || (!UNKNOWN_TYPES.has(claimed) && sniffed !== claimed)) {
    return { contentType: claimed, skipped: 'type-mismatch' }
  }
  const accepted = bounds.bucket?.allowedMimeTypes
  if (accepted !== undefined && !isAcceptedMediaType(sniffed, accepted)) {
    return { contentType: sniffed, skipped: 'not-accepted' }
  }
  return { contentType: sniffed }
}

/** The plan of every attachment, in the message's order. */
export const planAttachments = (
  attachments: readonly ReceivedAttachment[],
  bounds: AttachmentBounds
): readonly AttachmentPlan[] =>
  attachments.map((attachment, index): AttachmentPlan => {
    if (index >= bounds.maxCount) {
      return {
        kind: 'skip',
        attachment,
        contentType: canonicalMimeType(attachment.contentType),
        skipped: 'too-many',
      }
    }
    if (bounds.bucket === undefined) {
      return { kind: 'list', attachment, contentType: canonicalMimeType(attachment.contentType) }
    }
    const verdict = judge(attachment, bounds)
    return verdict.skipped === undefined
      ? { kind: 'store', attachment, contentType: verdict.contentType }
      : { kind: 'skip', attachment, contentType: verdict.contentType, skipped: verdict.skipped }
  })

/** A storage key for a stored attachment: a fresh folder, and the file name made safe. */
export const attachmentStorageKey = (folder: string, name: string): string => {
  const safe = name
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[.-]+/, '')
    .slice(0, 120)
  return `inbound-mail/${folder}/${safe === '' ? 'attachment' : safe}`
}
