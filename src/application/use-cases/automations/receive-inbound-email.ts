/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Receive one message an email trigger's relay accepted.
 *
 * The route has already answered every refusal that reads only the request
 * (the token, the pause, the media type, the size). From here the message is
 * read, then judged in the trigger's order, each check before the work it
 * bounds: a duplicate, an automatic reply, a delivery report, the app's own
 * mail, a mailing list, a message not addressed to the inbox, a sender past
 * its hourly ceiling, the automation past its daily one. A skipped message is
 * recorded and starts nothing. An accepted one has its HTML sanitised, its
 * attachments judged and stored, its sender's verification read, and starts
 * one run in the background: its row lands first, so the answer names it, and
 * the ledger line records the run.
 */

import { Data, DateTime, Deferred, Effect } from 'effect'
import { InboundEmailRepository } from '@/application/ports/repositories/automations/inbound-email-repository'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { InboundMailParser } from '@/application/ports/services/inbound-mail-parser'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { flattenActions } from '@/domain/models/app/automations/step-read-service'
import {
  MAX_LEDGER_SUBJECT_CHARACTERS,
  messageIdsFor,
  sanitizeReceivedHtml,
  withoutControlCharacters,
  type MessageIds,
  type ReceivedEmail,
} from '@/domain/models/app/automations/trigger/email-message-service'
import { isSenderVerified } from '@/domain/models/app/automations/trigger/email-sender-verification-service'
import {
  EMAIL_RUNS_PER_AUTOMATION_PER_DAY,
  EMAIL_RUNS_PER_SENDER_PER_HOUR,
  headerSkipReason,
  literalSendersOf,
} from '@/domain/models/app/automations/trigger/email-skip-service'
import {
  buildInboundEmailData,
  senderDomainOf,
} from '@/domain/models/app/automations/trigger/email-trigger-data-service'
import { resolveInboundEmailBounds } from '@/domain/models/process-env/inbound-email'
import { logInfo } from '@/infrastructure/logging/logger'
import { dispatchAutomationOnce } from './dispatch-automation-trigger'
import { storeInboundAttachments } from './inbound-email-attachments'
import type { TriggerData } from './resolve-trigger-data'
import type { InboundEmailSkipReason } from '@/domain/models/api/automations/ingest/inbound-email'
import type { App } from '@/domain/models/app'
import type { EmailTrigger } from '@/domain/models/app/automations/trigger'

type Automation = NonNullable<App['automations']>[number]

/** What the relay answers an accepted message. */
export type InboundEmailOutcome =
  | { readonly status: 'started'; readonly runId: string }
  | { readonly status: 'skipped'; readonly reason: InboundEmailSkipReason }

/** The run of an accepted message could not be recorded: nothing was kept, the relay retries. */
export class InboundEmailRunNotStarted extends Data.TaggedError('InboundEmailRunNotStarted')<{
  readonly automation: string
}> {}

export interface ReceiveInboundEmailInput {
  readonly app: App
  readonly automation: Automation
  readonly trigger: EmailTrigger
  /** The message as the relay posted it, already bounded by `SOVRIUM_EMAIL_INBOUND_MAX_BYTES`. */
  readonly bytes: Uint8Array
}

/** The address the app sends from, as the mail transport reads it. */
const DEFAULT_APP_SENDER = 'noreply@sovrium.com'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

/** The reason the message's own headers skip it for, in the trigger's order; none otherwise. */
const headerReasonOf = (input: ReceiveInboundEmailInput, email: ReceivedEmail) =>
  Effect.gen(function* () {
    const env = yield* ProcessEnv
    const appSenders = [
      env['SMTP_FROM'] ?? DEFAULT_APP_SENDER,
      ...literalSendersOf(
        flattenActions((input.app.automations ?? []).flatMap((automation) => automation.actions))
      ),
    ]
    return headerSkipReason(email, { trigger: input.trigger, appSenders })
  })

/** The engine's ceilings a started message is counted against, as of `now`. */
const ceilingsOf = (now: number) => ({
  perSenderPerHour: EMAIL_RUNS_PER_SENDER_PER_HOUR,
  perDay: EMAIL_RUNS_PER_AUTOMATION_PER_DAY,
  hourSince: new Date(now - HOUR_MS),
  daySince: new Date(now - (now % DAY_MS)),
})

/** The one line an accepted message writes: never a body, a subject, an address or a header. */
const logAccepted = (
  input: ReceiveInboundEmailInput,
  email: ReceivedEmail,
  outcome: InboundEmailOutcome
) =>
  Effect.sync(() =>
    logInfo(
      `[inbound-email] ${input.automation.name}: message ${outcome.status}${
        outcome.status === 'skipped' ? ` (${outcome.reason})` : ''
      }, ${String(input.bytes.byteLength)} bytes, from ${senderDomainOf(email.from.address)}`
    )
  )

/** The ledger row of a message: skipped for its headers, else to be started. */
const ledgerRow = (
  input: ReceiveInboundEmailInput,
  email: ReceivedEmail,
  entry: { readonly ids: MessageIds; readonly reason: InboundEmailSkipReason | undefined }
) => ({
  automationName: input.automation.name,
  source: 'relay' as const,
  messageId: withoutControlCharacters(entry.ids.messageId),
  threadId: withoutControlCharacters(entry.ids.threadId),
  fromAddress: withoutControlCharacters(email.from.address),
  subject: withoutControlCharacters(email.subject).slice(0, MAX_LEDGER_SUBJECT_CHARACTERS),
  sizeBytes: input.bytes.byteLength,
  status: entry.reason === undefined ? ('started' as const) : ('skipped' as const),
  reason: entry.reason,
  runId: undefined,
  fileIds: [],
  senderVerified: isSenderVerified(email, input.trigger.authservId),
})

/** How a message's run is started: `dispatchAutomationOnce`, or a test's stand-in. */
export type InboundRunDispatch<R> = (
  start: Parameters<typeof dispatchAutomationOnce>[0]
) => Effect.Effect<unknown, never, R>

/**
 * Start the run in a background fiber the server tracks, and wait only until
 * its row lands: the answer names the run, which goes on after it.
 */
export const startRunWith =
  <R>(dispatch: InboundRunDispatch<R>) =>
  (
    input: Pick<ReceiveInboundEmailInput, 'automation' | 'trigger' | 'app'>,
    triggerData: TriggerData
  ) =>
    Effect.gen(function* () {
      const persisted = yield* Deferred.make<string | undefined>()
      const bridge = yield* AutomationFiberBridge
      yield* Effect.forkDetach(
        bridge.trackBackground(
          'inbound-email',
          dispatch({
            automation: input.automation,
            trigger: input.trigger,
            app: input.app,
            triggerData,
            userId: undefined,
            onPersisted: (runId) => Deferred.doneUnsafe(persisted, Effect.succeed(runId)),
            // No row, no run: the relay is refused and delivers again, so the run happens once.
            onUnrecorded: () => Deferred.doneUnsafe(persisted, Effect.undefined),
          }).pipe(Effect.ensuring(Deferred.succeed(persisted, undefined)))
        )
      )
      const runId = yield* Deferred.await(persisted)
      return runId === undefined
        ? yield* new InboundEmailRunNotStarted({ automation: input.automation.name })
        : runId
    })

const startRunInBackground = startRunWith(dispatchAutomationOnce)

/** Sanitise, store, verify, start the run and name it on the claimed row. */
const startFromMessage = (
  input: ReceiveInboundEmailInput,
  email: ReceivedEmail,
  claimed: { readonly ids: MessageIds; readonly rowId: string }
) =>
  Effect.gen(function* () {
    const stored = yield* storeInboundAttachments(input, email.attachments)
    const triggerData = buildInboundEmailData(email, {
      ids: claimed.ids,
      verified: isSenderVerified(email, input.trigger.authservId),
      sanitizedHtml: email.html === undefined ? undefined : sanitizeReceivedHtml(email.html),
      attachments: stored.entries,
      acceptedAt: DateTime.toDateUtc(yield* DateTime.now),
    })
    const runId = yield* startRunInBackground(input, triggerData as TriggerData)
    yield* (yield* InboundEmailRepository).attachRun({
      id: claimed.rowId,
      runId,
      fileIds: stored.fileIds,
    })
    return { status: 'started', runId } satisfies InboundEmailOutcome
  }).pipe(
    // A run that could not start leaves no row: the mail server delivers the message again.
    Effect.tapError(() =>
      InboundEmailRepository.use((ledger) => ledger.forget(claimed.rowId)).pipe(
        Effect.tapCause((cause) =>
          Effect.logWarning('[inbound-email] a row whose run did not start stays recorded', cause)
        ),
        // effect-swallow: logged above; the run's own failure is what the relay is answered.
        Effect.ignore
      )
    )
  )

/** Record the message once, judged under the automation's lock, and start its run when it may. */
const claimAndStart = (input: ReceiveInboundEmailInput, email: ReceivedEmail, ids: MessageIds) =>
  Effect.gen(function* () {
    const reason = yield* headerReasonOf(input, email)
    const now = DateTime.toEpochMillis(yield* DateTime.now)
    const claim = yield* (yield* InboundEmailRepository).claim({
      row: ledgerRow(input, email, { ids, reason }),
      ...(reason === undefined ? { ceilings: ceilingsOf(now) } : {}),
    })
    if (claim.kind === 'duplicate') {
      return { status: 'skipped', reason: 'duplicate' } satisfies InboundEmailOutcome
    }
    if (claim.kind === 'unrecorded') {
      return { status: 'skipped', reason: 'too-complex' } satisfies InboundEmailOutcome
    }
    if (claim.status === 'skipped') {
      return {
        status: 'skipped',
        reason: claim.reason as InboundEmailSkipReason,
      } satisfies InboundEmailOutcome
    }
    return yield* startFromMessage(input, email, { ids, rowId: claim.id })
  })

/**
 * A message past the parser's bounds: recorded skipped, with nothing of it
 * the parser could not read, and answered so the mail server does not bounce it.
 * Its row counts against the daily ceiling; once the day's rows are written, a
 * further one is answered the same and writes no row.
 */
const recordTooComplex = (input: ReceiveInboundEmailInput) =>
  Effect.gen(function* () {
    const messageId = `${crypto.randomUUID()}@too-complex.invalid`
    const now = DateTime.toEpochMillis(yield* DateTime.now)
    // Counted against the day: past it, the message is answered the same and leaves no row.
    yield* (yield* InboundEmailRepository).claim({
      ceilings: ceilingsOf(now),
      row: {
        automationName: input.automation.name,
        source: 'relay',
        ...{ messageId, threadId: messageId, fromAddress: '', subject: '' },
        sizeBytes: input.bytes.byteLength,
        ...{ status: 'skipped', reason: 'too-complex', runId: undefined, fileIds: [] },
        senderVerified: false,
      },
    })
    yield* Effect.sync(() =>
      logInfo(
        `[inbound-email] ${input.automation.name}: message skipped (too-complex), ${String(input.bytes.byteLength)} bytes`
      )
    )
    return { status: 'skipped', reason: 'too-complex' } satisfies InboundEmailOutcome
  })

/** Read, judge, and record or start one received message. */
export const receiveInboundEmail = (input: ReceiveInboundEmailInput) =>
  Effect.gen(function* () {
    const parser = yield* InboundMailParser
    const parsed = yield* parser
      .parse(input.bytes, resolveInboundEmailBounds(yield* ProcessEnv).messageBytes)
      .pipe(Effect.catchTag('InboundMailTooComplex', () => Effect.void))
    if (parsed === undefined) return yield* recordTooComplex(input)
    const ids = messageIdsFor(parsed, `${crypto.randomUUID()}@inbound.invalid`)
    const outcome: InboundEmailOutcome = yield* claimAndStart(input, parsed, ids)
    yield* logAccepted(input, parsed, outcome)
    return outcome
  }).pipe(
    Effect.withSpan('automations.receive-inbound-email', {
      attributes: { 'sovrium.automation.name': input.automation.name },
    })
  )
