/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { StorageService } from '@/application/ports/services/storage-service'
import {
  attachmentStorageKey,
  planAttachments,
  type AttachmentPlan,
} from '@/domain/models/app/automations/trigger/email-attachment-service'
import { emailLimitsOf } from '@/domain/models/app/automations/trigger/email-skip-service'
import { resolveInboundEmailBounds } from '@/domain/models/process-env/inbound-email'
import type { App } from '@/domain/models/app'
import type { EmailTrigger } from '@/domain/models/app/automations/trigger'
import type { ReceivedAttachment } from '@/domain/models/app/automations/trigger/email-message-service'
import type { InboundEmailAttachmentData } from '@/domain/models/app/automations/trigger/email-trigger-data-service'

/** What storing a message's attachments produced: each one's entry, and the keys stored. */
export interface StoredAttachments {
  readonly entries: readonly InboundEmailAttachmentData[]
  readonly fileIds: readonly string[]
}

/** One planned attachment written through the storage layer; a failed write lists it unstored. */
const settle = (
  plan: AttachmentPlan,
  target: { readonly bucket: string; readonly automation: string }
) =>
  Effect.gen(function* () {
    const base = {
      name: plan.attachment.name,
      contentType: plan.contentType,
      size: plan.attachment.bytes.byteLength,
    }
    if (plan.kind === 'skip') return { ...base, skipped: plan.skipped }
    if (plan.kind === 'list') return base
    const key = attachmentStorageKey(crypto.randomUUID(), plan.attachment.name)
    const storage = yield* StorageService
    const wrote = yield* Effect.result(
      storage.upload(key, plan.attachment.bytes, plan.contentType, {
        bucket: target.bucket,
        uploadedById: undefined,
        generatedBy: target.automation,
        mode: 'create-only',
      })
    )
    if (wrote._tag === 'Failure') {
      yield* Effect.logWarning('[inbound-email] an attachment could not be stored', wrote.failure)
      return base
    }
    return { ...base, fileId: key }
  })

/**
 * Judge every attachment of an accepted message — at most the trigger's
 * `limits.attachments`, each within `SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES` —
 * and store those that may be kept, through the storage layer, in the trigger's bucket. Without a bucket
 * nothing is stored and every attachment is listed. A write that fails lists
 * its attachment without a file: the message still starts its run.
 */
export const storeInboundAttachments = Effect.fn('automations.store-inbound-attachments')(
  function* (
    input: {
      readonly app: App
      readonly automation: { readonly name: string }
      readonly trigger: EmailTrigger
    },
    attachments: readonly ReceivedAttachment[]
  ) {
    const bucketName = input.trigger.attachments?.bucket
    const bucket =
      bucketName === undefined
        ? undefined
        : (input.app.buckets ?? []).find((declared) => declared.name === bucketName)
    const limits = emailLimitsOf(input.trigger, resolveInboundEmailBounds(yield* ProcessEnv))
    const plans = planAttachments(attachments, {
      maxCount: limits.attachments,
      maxBytes: limits.attachmentBytes,
      bucket,
    })
    // A plan stores only with a declared bucket: without one, every entry is listed or skipped.
    const entries: readonly InboundEmailAttachmentData[] = yield* Effect.forEach(
      plans,
      (plan) => settle(plan, { bucket: bucketName ?? '', automation: input.automation.name }),
      { concurrency: 1 }
    )
    return {
      entries,
      fileIds: entries.flatMap((entry) => (entry.fileId === undefined ? [] : [entry.fileId])),
    } satisfies StoredAttachments
  }
)
