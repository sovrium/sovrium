/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { headerValues, type ReceivedEmail } from './email-message-service'
import type { EmailTrigger } from './email'

/**
 * Why a received message starts no run, as far as its own headers say.
 *
 * The order is the trigger's contract, the first that applies names the
 * reason: an automatic reply, a delivery report, the app's own mail, a
 * mailing list, a message not written to a listed address. The first three
 * are skipped whatever the configuration says: there is no key to accept
 * them, since answering any of them is how a mail loop starts. Duplicates and
 * the ceilings need the ledger and are decided beside it.
 */
export type HeaderSkipReason = 'auto-reply' | 'bounce' | 'own' | 'list' | 'not-addressed'

/** How many runs one sender may start per automation in an hour: an engine constant. */
export const EMAIL_RUNS_PER_SENDER_PER_HOUR = 20

/** How many runs an automation may start from mail in a day (UTC): an engine constant. */
export const EMAIL_RUNS_PER_AUTOMATION_PER_DAY = 500

/** The trigger defaults. */
export const DEFAULT_EMAIL_LIMITS = {
  attachments: 10,
} as const

/** How long a received message is remembered when the trigger says nothing. */
export const DEFAULT_EMAIL_RETENTION_DAYS = 30

/** The sizes the operator bounds received mail to, in bytes (read from the environment). */
export interface EmailSizeBounds {
  readonly messageBytes: number
  readonly attachmentBytes: number
}

/** The limits a received message is held to: the operator's sizes, the trigger's count, the engine's ceilings. */
export interface EmailLimits extends EmailSizeBounds {
  readonly attachments: number
  readonly perSenderPerHour: number
  readonly perDay: number
}

/** The limits of one trigger under the operator's size bounds, the count filled with its default. */
export const emailLimitsOf = (
  trigger: Pick<EmailTrigger, 'limits'>,
  bounds: EmailSizeBounds
): EmailLimits => ({
  messageBytes: bounds.messageBytes,
  attachments: trigger.limits?.attachments ?? DEFAULT_EMAIL_LIMITS.attachments,
  attachmentBytes: bounds.attachmentBytes,
  perSenderPerHour: EMAIL_RUNS_PER_SENDER_PER_HOUR,
  perDay: EMAIL_RUNS_PER_AUTOMATION_PER_DAY,
})

/** A header's first token, lower-cased (`auto-replied; owner=…` reads `auto-replied`). */
const firstToken = (value: string): string => (value.split(/[;\s]/)[0] ?? '').trim().toLowerCase()

const hasHeader = (email: Pick<ReceivedEmail, 'headers'>, key: string): boolean =>
  headerValues(email, key).length > 0

const precedenceOf = (email: Pick<ReceivedEmail, 'headers'>): readonly string[] =>
  headerValues(email, 'precedence').map(firstToken)

const isAutoReply = (email: Pick<ReceivedEmail, 'headers'>): boolean =>
  headerValues(email, 'auto-submitted').some((value) => firstToken(value) !== 'no') ||
  precedenceOf(email).includes('auto_reply') ||
  hasHeader(email, 'x-autoreply') ||
  hasHeader(email, 'x-autorespond')

/** Whether the message's own `Content-Type` is a delivery-status report. */
const isDeliveryReport = (email: Pick<ReceivedEmail, 'headers'>): boolean => {
  const type = headerValues(email, 'content-type')[0]?.toLowerCase() ?? ''
  return (
    type.trim().startsWith('multipart/report') && /report-type\s*=\s*"?delivery-status"?/.test(type)
  )
}

const BOUNCE_SENDERS: ReadonlySet<string> = new Set(['mailer-daemon', 'postmaster'])

const isBounce = (email: Pick<ReceivedEmail, 'headers' | 'from'>): boolean =>
  headerValues(email, 'return-path').some((value) => value.trim() === '<>') ||
  isDeliveryReport(email) ||
  BOUNCE_SENDERS.has((email.from.address.split('@')[0] ?? '').toLowerCase())

const LIST_PRECEDENCE: ReadonlySet<string> = new Set(['bulk', 'list', 'junk'])

const isListMail = (email: Pick<ReceivedEmail, 'headers'>): boolean =>
  hasHeader(email, 'list-id') || precedenceOf(email).some((value) => LIST_PRECEDENCE.has(value))

/** An address without the `+tag` of its local part (`support+refunds@x` reads `support@x`). */
const withoutPlusTag = (address: string): string => address.replace(/\+[^@]*(?=@)/, '')

const isAddressedTo = (
  email: Pick<ReceivedEmail, 'to' | 'cc'>,
  addresses: readonly string[]
): boolean => {
  const wanted = addresses.map((address) => address.toLowerCase())
  // A listed address with no `+tag` takes the tagged forms of itself too.
  return [...email.to, ...email.cc].some((mailbox) => {
    const address = mailbox.address.toLowerCase()
    return wanted.some(
      (listed) =>
        listed === address || (!listed.includes('+') && listed === withoutPlusTag(address))
    )
  })
}

/** What the header checks read of the trigger and of the app. */
export interface HeaderSkipContext {
  readonly trigger: Pick<EmailTrigger, 'lists' | 'to'>
  /** The addresses the app sends from: `SMTP_FROM`, and every literal `from` of its `email/send` steps. */
  readonly appSenders: readonly string[]
}

/** The first header reason the message is skipped for, or `undefined` when none applies. */
export const headerSkipReason = (
  email: Pick<ReceivedEmail, 'headers' | 'from' | 'to' | 'cc'>,
  { trigger, appSenders }: HeaderSkipContext
): HeaderSkipReason | undefined => {
  if (isAutoReply(email)) return 'auto-reply'
  if (isBounce(email)) return 'bounce'
  const from = email.from.address.toLowerCase()
  if (appSenders.some((sender) => sender.toLowerCase() === from)) return 'own'
  if (trigger.lists !== 'accept' && isListMail(email)) return 'list'
  if (trigger.to !== undefined && !isAddressedTo(email, trigger.to)) return 'not-addressed'
  return undefined
}

/** The address part of a `from` written literally (`Desk <desk@x>` reads `desk@x`); none for a template. */
const literalAddressOf = (from: unknown): readonly string[] => {
  if (typeof from !== 'string' || /\{\{|\$/.test(from)) return []
  const address = /<([^<>]+)>/.exec(from)?.[1] ?? from
  return address.includes('@') ? [address.trim()] : []
}

/** Every address an `email/send` step of the app writes literally in its `from`. */
export const literalSendersOf = (
  steps: ReadonlyArray<{
    readonly type?: unknown
    readonly operator?: unknown
    readonly props?: unknown
  }>
): readonly string[] =>
  steps
    .filter((step) => step.type === 'email' && step.operator === 'send')
    .flatMap((step) =>
      literalAddressOf((step.props as { readonly from?: unknown } | undefined)?.from)
    )
