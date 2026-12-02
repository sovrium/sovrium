/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The counts behind the hourly ceilings on what the server sends of its own
 * accord: approval emails (`SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR`) and
 * text messages (`SOVRIUM_AUTOMATION_SMS_PER_HOUR`) per automation, and the
 * copies of their answers respondents ask a form to mail them (100 per form
 * per hour).
 *
 * Held by the server, from its start: the Live layer builds the state with the
 * server's runtime, so the run loop and the reminder sweep read the same
 * counts, and a server started again (or a second one booted in the same
 * process, as the E2E harness does) counts afresh. Two instances each count
 * their own. The rules over the state are `hourly-send-ceiling.ts`'s.
 */

import { Context, type Ref } from 'effect'

/** One minute's sends: the minute (milliseconds / 60000) and how many it reserved. */
export type MinuteCount = readonly [minute: number, count: number]

/** Per automation, the minutes of the past hour that sent something. */
export type SendCounts = ReadonlyMap<string, readonly MinuteCount[]>

/** Per automation: the minute its last held-back warning was logged, and what was held back since. */
export type HeldBackWarnings = ReadonlyMap<string, readonly [minute: number, pending: number]>

export class HourlySendCounts extends Context.Service<
  HourlySendCounts,
  {
    /** The approval emails each automation sent. */
    readonly approvalEmails: Ref.Ref<SendCounts>
    /** The text messages each automation sent. */
    readonly textMessages: Ref.Ref<SendCounts>
    /** The approval emails held back and not warned of yet. */
    readonly approvalWarnings: Ref.Ref<HeldBackWarnings>
    /** The copies of their answers each form mailed its respondents, keyed by form name. */
    readonly answerCopies: Ref.Ref<SendCounts>
    /**
     * The access requests made, each one mailing the approvers: keyed by
     * requester (`requester:<id>`) and by invited address (`address:<email>`).
     */
    readonly accessRequests: Ref.Ref<SendCounts>
    /**
     * The addresses sent through invite links, each one mailing that address:
     * keyed by client address (`client:<key>`) and by link and address
     * (`link:<id>:<email>`).
     */
    readonly inviteLinkAsks: Ref.Ref<SendCounts>
  }
>()('HourlySendCounts') {}
